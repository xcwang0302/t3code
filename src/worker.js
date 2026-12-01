// kanban.lumioi.com — serves the canvas (static assets) and a small JSON API.
// Anyone can read the document; saving needs a token from POST /api/login (the team password).
// The password is the EDIT_PASSWORD secret; changing it signs everyone out.

import { diff, next, alive } from "./updates.js";

const MAX_DOC = 1_500_000; // characters
const MAX_TRACK = 30; // a save that changes more items than this is a restore or an import, not a set of updates
const VOTES_NEEDED = 2; // besides the proposer, who counts as the first of the three votes
const SESSION_WINDOW = 15 * 60 * 1000; // upper bound; the page itself starts a new history row every 10 minutes
const TOKEN_DAYS = 30;
const FAIL_WINDOW = 15 * 60 * 1000;
const FAIL_LIMIT = 8;

const enc = new TextEncoder();

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex",
    },
  });
}

const b64url = (buf) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function hmacKey(env) {
  const raw = await crypto.subtle.digest("SHA-256", enc.encode("kanban-lumioi:" + (env.EDIT_PASSWORD || "")));
  return crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}
async function sign(env, text) {
  return new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(env), enc.encode(text)));
}
function same(a, b) {
  if (a.length !== b.length) return false;
  if (crypto.subtle.timingSafeEqual) return crypto.subtle.timingSafeEqual(a, b);
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

async function makeToken(env) {
  const exp = Date.now() + TOKEN_DAYS * 86400_000;
  const body = "v1." + exp;
  return { token: body + "." + b64url(await sign(env, body)), exp };
}
async function authed(req, env) {
  if (!env.EDIT_PASSWORD) return false;
  const m = /^Bearer (v1\.(\d+))\.([A-Za-z0-9_-]+)$/.exec(req.headers.get("authorization") || "");
  if (!m || +m[2] < Date.now()) return false;
  const want = b64url(await sign(env, m[1]));
  return same(enc.encode(want), enc.encode(m[3]));
}

async function readJson(req) {
  const len = +(req.headers.get("content-length") || 0);
  if (len > MAX_DOC * 4) return null;
  const text = await req.text();
  if (text.length > MAX_DOC + 10_000) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function validDoc(d) {
  return (
    d && typeof d === "object" && !Array.isArray(d) &&
    ["frames", "nodes", "edges", "tour"].every((k) => Array.isArray(d[k]))
  );
}

const clip = (s, n) => String(s ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n);

async function head(env) {
  return env.DB.prepare("SELECT rev, doc, author, updated_at FROM meta WHERE id = 1").first();
}

async function login(req, env) {
  if (!env.EDIT_PASSWORD) return json({ error: "editing is not set up" }, 503);
  const ip = req.headers.get("cf-connecting-ip") || "local";
  const now = Date.now();
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM login_fail WHERE ip = ?1 AND ts > ?2")
    .bind(ip, now - FAIL_WINDOW)
    .first();
  if (n >= FAIL_LIMIT) return json({ error: "too many attempts" }, 429);
  const body = await readJson(req);
  const given = String(body?.password ?? "");
  const ok = given.length > 0 && same(await sign(env, "pw:" + given), await sign(env, "pw:" + env.EDIT_PASSWORD));
  if (!ok) {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO login_fail (ip, ts) VALUES (?1, ?2)").bind(ip, now),
      env.DB.prepare("DELETE FROM login_fail WHERE ts < ?1").bind(now - 86400_000),
    ]);
    return json({ error: "wrong password" }, 401);
  }
  return json(await makeToken(env));
}

async function save(req, env, ctx) {
  const body = await readJson(req);
  if (!body || !validDoc(body.doc) || !Number.isInteger(body.base)) return json({ error: "bad request" }, 400);
  const text = JSON.stringify(body.doc);
  if (text.length > MAX_DOC) return json({ error: "document too large" }, 413);
  const author = clip(body.name, 40) || "匿名";
  const note = clip(body.note, 200);
  const session = clip(body.session, 64);
  const now = Date.now();

  const conflict = (cur) =>
    json({ rev: cur.rev, doc: cur.doc ? JSON.parse(cur.doc) : null, author: cur.author, updatedAt: cur.updated_at }, 409);
  // The version this save was made from. The UPDATE below only goes through if it is still the
  // newest one, so comparing it with the new document gives exactly what this person changed.
  const prev = await head(env);
  if (prev.rev !== body.base) return conflict(prev);
  const r = await env.DB.prepare(
    "UPDATE meta SET rev = rev + 1, doc = ?1, author = ?2, updated_at = ?3 WHERE id = 1 AND rev = ?4",
  )
    .bind(text, author, now, body.base)
    .run();
  if (!r.meta.changes) return conflict(await head(env));
  const rev = body.base + 1;

  // The page saves about once a second while someone types. It sends fresh=false within its
  // 10-minute window; those saves update that editing session's newest history row instead of
  // adding a row each. The row is looked up per session, so two people editing at the same
  // time each keep one row.
  const last = session
    ? await env.DB.prepare("SELECT id, created_at FROM versions WHERE session = ?1 ORDER BY id DESC LIMIT 1").bind(session).first()
    : null;
  let newRow = true;
  if (body.fresh === false && last && now - last.created_at < SESSION_WINDOW) {
    await env.DB.prepare("UPDATE versions SET rev = ?1, doc = ?2, author = ?3, note = ?4, updated_at = ?5 WHERE id = ?6")
      .bind(rev, text, author, note, now, last.id)
      .run();
    newRow = false;
  } else {
    await env.DB.prepare(
      "INSERT INTO versions (rev, doc, author, note, session, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
    )
      .bind(rev, text, author, note, session, now)
      .run();
  }
  let upd = false;
  try {
    if (prev.doc) upd = await track(env, JSON.parse(prev.doc), body.doc, author, now);
  } catch (e) {
    console.error("track", e); // the save itself went through; a missed update must not fail it
  }
  announce(env, ctx, rev, author, now, text, upd);
  return json({ rev, newRow, updatedAt: now, upd });
}

// ---------- updates and votes ----------
// Each content change to one card, arrow, frame or tour step is an "update" that the team votes
// on. The proposer counts as one vote in favour; when two more people agree it has passed.

// Records what one save changed. Returns true when the list of updates changed.
async function track(env, oldDoc, newDoc, author, now) {
  const changes = diff(oldDoc, newDoc);
  if (!changes.length || changes.length > MAX_TRACK) return false;
  const { results } = await env.DB.prepare("SELECT id, kind, target, before FROM updates WHERE status = 'open' AND author = ?1")
    .bind(author)
    .all();
  const open = new Map(results.map((u) => [u.kind + ":" + u.target, u]));
  const ok = alive(newDoc);
  const st = [];
  for (const c of changes) {
    const row = open.get(c.kind + ":" + c.target);
    const after = c.after ? JSON.stringify(c.after) : null;
    const todo = next(c, row && row.before ? JSON.parse(row.before) : null, !!row, ok);
    if (todo.op === "insert") {
      st.push(
        env.DB.prepare(
          "INSERT OR IGNORE INTO updates (kind, target, action, author, before, after, status, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'open', ?7, ?7)",
        ).bind(c.kind, c.target, todo.action, author, c.before ? JSON.stringify(c.before) : null, after, now),
      );
    } else {
      // The content people voted on is no longer what is there, so their votes are dropped.
      st.push(env.DB.prepare("DELETE FROM votes WHERE update_id = ?1").bind(row.id));
      st.push(
        todo.op === "delete"
          ? env.DB.prepare("DELETE FROM updates WHERE id = ?1 AND status = 'open'").bind(row.id)
          : env.DB.prepare("UPDATE updates SET action = ?1, after = ?2, updated_at = ?3 WHERE id = ?4 AND status = 'open'").bind(todo.action, after, now, row.id),
      );
    }
  }
  await env.DB.batch(st);
  return true;
}

async function listUpdates(env) {
  const [u, v] = await env.DB.batch([
    env.DB.prepare(
      "SELECT id, kind, target, action, author, before, after, status, created_at AS createdAt, updated_at AS updatedAt, passed_at AS passedAt FROM updates WHERE status IN ('open', 'passed') ORDER BY updated_at DESC, id DESC LIMIT 300",
    ),
    env.DB.prepare(
      "SELECT v.update_id AS u, v.name, v.vote FROM votes v JOIN updates x ON x.id = v.update_id WHERE x.status IN ('open', 'passed') ORDER BY v.ts, v.name",
    ),
  ]);
  const votes = new Map();
  for (const x of v.results) {
    if (!votes.has(x.u)) votes.set(x.u, []);
    votes.get(x.u).push({ name: x.name, vote: x.vote });
  }
  const parse = (t) => {
    try { return t ? JSON.parse(t) : null; } catch { return null; }
  };
  return json({
    need: VOTES_NEEDED + 1,
    updates: u.results.map((x) => ({ ...x, before: parse(x.before), after: parse(x.after), votes: votes.get(x.id) || [] })),
  });
}

const nudge = (env, ctx) =>
  ctx.waitUntil(room(env).fetch("https://room/notify", { method: "POST", body: '{"t":"upd"}' }).catch(() => {}));

// vote: 1 agrees, -1 disagrees, 0 takes the vote back. Votes can change until the update passes.
async function vote(req, env, ctx, id) {
  const body = await readJson(req);
  const name = clip(body?.name, 40);
  const v = body?.vote;
  if (!name || ![1, -1, 0].includes(v)) return json({ error: "bad request" }, 400);
  const row = await env.DB.prepare("SELECT author, status FROM updates WHERE id = ?1").bind(id).first();
  if (!row || row.status === "withdrawn") return json({ error: "not found" }, 404);
  if (row.status !== "open") return json({ error: "closed" }, 409);
  if (row.author === name) return json({ error: "own" }, 400);
  const now = Date.now();
  let passed = false;
  if (v === 0) {
    await env.DB.prepare("DELETE FROM votes WHERE update_id = ?1 AND name = ?2").bind(id, name).run();
  } else {
    // One statement, so two people voting at the same moment cannot both take the last place.
    const r = await env.DB.prepare(
      `INSERT INTO votes (update_id, name, vote, ts)
       SELECT ?1, ?2, ?3, ?4
       WHERE (SELECT COUNT(*) FROM votes WHERE update_id = ?1 AND name <> ?2) < ${VOTES_NEEDED}
         AND (SELECT status FROM updates WHERE id = ?1) = 'open'
       ON CONFLICT (update_id, name) DO UPDATE SET vote = excluded.vote, ts = excluded.ts`,
    )
      .bind(id, name, v, now)
      .run();
    if (!r.meta.changes) return json({ error: "full" }, 409);
    const p = await env.DB.prepare(
      `UPDATE updates SET status = 'passed', passed_at = ?2, updated_at = ?2
       WHERE id = ?1 AND status = 'open'
         AND (SELECT COUNT(*) FROM votes WHERE update_id = ?1 AND vote = 1) >= ${VOTES_NEEDED}`,
    )
      .bind(id, now)
      .run();
    passed = !!p.meta.changes;
  }
  nudge(env, ctx);
  return json({ ok: true, passed });
}

// The proposer takes an update back: it leaves the list, the canvas stays as it is.
async function withdraw(req, env, ctx, id) {
  const body = await readJson(req);
  const name = clip(body?.name, 40);
  const r = await env.DB.prepare("UPDATE updates SET status = 'withdrawn', updated_at = ?3 WHERE id = ?1 AND author = ?2 AND status = 'open'")
    .bind(id, name, Date.now())
    .run();
  if (!r.meta.changes) return json({ error: "not yours or not open" }, 409);
  nudge(env, ctx);
  return json({ ok: true });
}

async function api(req, env, url, ctx) {
  const p = url.pathname;
  const m = req.method;

  if (p === "/api/doc" && m === "GET") {
    const cur = await head(env);
    return json({ rev: cur.rev, doc: cur.doc ? JSON.parse(cur.doc) : null, author: cur.author, updatedAt: cur.updated_at });
  }
  if (p === "/api/rev" && m === "GET") {
    const cur = await env.DB.prepare("SELECT rev, author, updated_at FROM meta WHERE id = 1").first();
    return json({ rev: cur.rev, author: cur.author, updatedAt: cur.updated_at });
  }
  if (p === "/api/login" && m === "POST") return login(req, env);
  if (p === "/api/updates" && m === "GET") return listUpdates(env);
  if (p === "/api/ws" && m === "GET") {
    // Read-only live channel: the server pushes each saved version to every open page.
    if (req.headers.get("upgrade") !== "websocket") return json({ error: "expected websocket" }, 426);
    const origin = req.headers.get("origin");
    if (origin && origin.replace(/^https?:\/\//, "") !== url.host) return json({ error: "forbidden" }, 403);
    return room(env).fetch(req);
  }

  if (!(await authed(req, env))) return json({ error: "sign in first" }, 401);

  if (p === "/api/doc" && m === "PUT") return save(req, env, ctx);
  if (p === "/api/history" && m === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT id, rev, author, note, created_at AS createdAt, updated_at AS updatedAt FROM versions ORDER BY updated_at DESC, id DESC LIMIT 200",
    ).all();
    return json({ versions: results });
  }
  const uv = /^\/api\/updates\/(\d+)\/(vote|withdraw)$/.exec(p);
  if (uv && m === "POST") return (uv[2] === "vote" ? vote : withdraw)(req, env, ctx, +uv[1]);
  const hv = /^\/api\/history\/(\d+)$/.exec(p);
  if (hv && m === "GET") {
    const row = await env.DB.prepare("SELECT id, rev, author, note, doc, updated_at AS updatedAt FROM versions WHERE id = ?1")
      .bind(+hv[1])
      .first();
    if (!row) return json({ error: "not found" }, 404);
    return json({ ...row, doc: JSON.parse(row.doc) });
  }
  return json({ error: "not found" }, 404);
}

const room = (env) => env.ROOM.get(env.ROOM.idFromName("main"));

// Tells every open page about a save. The document rides along unless it is very large,
// in which case pages fetch it themselves. `upd` says the list of updates changed too.
function announce(env, ctx, rev, author, now, text, upd) {
  const msg =
    `{"t":"doc","rev":${rev},"author":${JSON.stringify(author)},"updatedAt":${now}` + (upd ? ',"upd":1' : "") +
    (text.length < 900_000 ? `,"doc":${text}` : "") + "}";
  ctx.waitUntil(room(env).fetch("https://room/notify", { method: "POST", body: msg }).catch(() => {}));
}

// One Durable Object holds the WebSockets of all open pages and relays saves to them.
// Pages never send anything but "ping"; the object ignores every other message.
export class Room {
  constructor(state) {
    this.state = state;
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }
  async fetch(req) {
    if (new URL(req.url).pathname === "/notify") {
      this.send(await req.text());
      return new Response("ok");
    }
    if (this.state.getWebSockets().length >= 300) return new Response("busy", { status: 503 });
    const pair = new WebSocketPair();
    this.state.acceptWebSocket(pair[1]);
    this.count();
    return new Response(null, { status: 101, webSocket: pair[0] });
  }
  send(text, except) {
    for (const ws of this.state.getWebSockets()) {
      if (ws === except) continue;
      try { ws.send(text); } catch {}
    }
  }
  count(gone) {
    const n = this.state.getWebSockets().filter((ws) => ws !== gone).length;
    this.send(JSON.stringify({ t: "n", n }), gone);
  }
  webSocketMessage() {}
  webSocketClose(ws) {
    try { ws.close(1000); } catch {}
    this.count(ws);
  }
  webSocketError(ws) {
    this.count(ws);
  }
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    try {
      return await api(req, env, url, ctx);
    } catch (e) {
      console.error(e);
      return json({ error: "server error" }, 500);
    }
  },
};
