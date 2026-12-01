(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const vp = $("#vp"), world = $("#world"), Lf = $("#Lf"), Lg = $("#Lg"), Ln = $("#Ln"), Ll = $("#Ll"), wires = $("#wires");
  const zl = $("#zl"), hint = $("#hint"), statusEl = $("#status"), metaEl = $("#meta"), ctx = $("#ctx");
  const banner = $("#banner"), toastEl = $("#toast"), editBtn = $("#editBtn"), dlg = $("#login");
  const store = (() => {
    try { const s = window.localStorage; s.getItem("x"); return s; } catch { return { getItem: () => null, setItem() {}, removeItem() {} }; }
  })();
  const NS = "http://www.w3.org/2000/svg";
  const COLORS = { def: "--muted-foreground", go: "--info", ok: "--success", loop: "--warning", bad: "--destructive" };
  const COLOR_NAMES = { def: "灰", go: "蓝", ok: "绿", loop: "黄", bad: "红" };
  const STYLES = [["", "卡片"], ["note", "便签"], ["plain", "无框"], ["dim", "虚线"]];
  const FRAME_COLORS = [["var(--chart-1,#e8590c)", "橙"], ["var(--chart-2,#1c7ed6)", "蓝"], ["var(--chart-3,#2f9e44)", "绿"], ["var(--chart-4,#ae3ec9)", "紫"], ["var(--chart-5,#f08c00)", "黄"], ["var(--chart-6,#0c8599)", "青"]];
  const SIDES = ["", "t", "r", "b", "l"], SIDE_NAMES = { "": "自动", t: "上", r: "右", b: "下", l: "左" };
  const WINDOW = 10 * 60 * 1000;

  // ---------- state ----------
  let doc = null, base = null, rev = 0, lastAuthor = "", lastAt = 0, online = false;
  let token = store.getItem("kb.token") || "", tokenExp = +(store.getItem("kb.exp") || 0), myName = store.getItem("kb.name") || "";
  let editing = false, session = "", rowStart = "", rowAt = 0, lastPut = 0;
  let sel = null, connecting = false, preview = null, textEdit = null, dragging = null;
  let dirty = false, saving = false, saveTimer = 0, pollTimer = 0, toastTimer = 0, afterLogin = null;
  let ws = null, live = false, wsFail = 0, wsTimer = 0, lastPong = 0, pendingRemote = null, peers = 0, inl = null, picking = null;
  const undoS = [], redoS = [];
  const R = Object.create(null), LOC = Object.create(null), MID = Object.create(null), els = new Map();
  let cam = { x: 0, y: 0, s: 0.25 }, step = 0, raf = 0, ready = false;

  const shown = () => (preview ? preview.doc : doc);
  const uid = (p) => p + Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 6);
  const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const safeCss = (s) => (typeof s === "string" && /^[-\w\s:;(),.#%]*$/.test(s) ? s : "");
  const okId = (id) => typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id);
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const node = (id) => doc.nodes.find((n) => n.id === id);
  const PLAINTEXT = (() => { const d = document.createElement("div"); try { d.contentEditable = "plaintext-only"; } catch { return false; } return d.contentEditable === "plaintext-only"; })();

  // ---------- sanitizing node HTML (everything else is rendered as plain text) ----------
  const TAGS = new Set("div span b strong i em u s br p h2 h3 h4 ol ul li code a svg g line rect text circle path tspan title".split(" "));
  const DROP = new Set("script style iframe frame object embed template noscript textarea select img video audio source link meta form input button base svg:script foreignobject use image".split(" "));
  const ATTRS = new Set("class style data-go aria-label aria-hidden role viewBox viewbox width height x y x1 y1 x2 y2 cx cy r rx ry d fill stroke stroke-width stroke-dasharray stroke-linecap font-size font-weight text-anchor dominant-baseline href".split(" "));
  function scrub(root) {
    for (const ch of [...root.childNodes]) {
      if (ch.nodeType === 3) continue;
      if (ch.nodeType !== 1) { ch.remove(); continue; }
      const tag = ch.localName.toLowerCase();
      if (!TAGS.has(tag)) {
        if (DROP.has(tag)) ch.remove();
        else { scrub(ch); ch.replaceWith(...ch.childNodes); }
        continue;
      }
      for (const a of [...ch.attributes]) {
        const n = a.name;
        if (!ATTRS.has(n)) ch.removeAttribute(n);
        else if (n === "href" && (tag !== "a" || !/^https?:\/\//i.test(a.value.trim()))) ch.removeAttribute(n);
        else if (n === "style" && /url\s*\(|expression|@import|javascript:|\\/i.test(a.value)) ch.removeAttribute(n);
      }
      if (tag === "a") { ch.setAttribute("target", "_blank"); ch.setAttribute("rel", "noopener noreferrer"); }
      scrub(ch);
    }
  }
  function clean(html) {
    const t = document.createElement("template");
    t.innerHTML = String(html || "");
    scrub(t.content);
    return t.innerHTML;
  }

  // ---------- network ----------
  async function api(method, path, body, auth) {
    const headers = {};
    if (body) headers["content-type"] = "application/json";
    if (auth && token) headers.authorization = "Bearer " + token;
    const r = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
    let data = null;
    try { data = await r.json(); } catch {}
    return { status: r.status, ok: r.ok, data };
  }

  // ---------- rendering ----------
  wires.innerHTML = "<defs>" + Object.entries(COLORS).map(([k, v]) => `<marker id="kbm-${k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse" style="color:var(${v})"><path d="M0,0 L10,5 L0,10 z" fill="currentColor"/></marker>`).join("") + '</defs><g id="wg"></g><path class="tmp" id="tmp"/>';
  const wg = $("#wg"), tmp = $("#tmp");
  const rz = mk("div", "rz");
  rz.hidden = true;
  world.appendChild(rz);

  function nodeClass(n) {
    return String(n.cls || "").split(/\s+/).filter((c) => /^(plain|dim|col|note)$/.test(c)).join(" ");
  }
  function build() {
    const d = shown();
    const title = d.title || "看板功能 · 无限画布";
    document.title = title;
    if (!(textEdit && textEdit.kind === "title")) $("#title").textContent = title;
    const want = new Set();
    for (const f of d.frames) {
      const key = "fr:" + f.id;
      want.add(key);
      let e = els.get(key);
      if (!e) {
        e = mk("div", "fr");
        e.dataset.frame = f.id;
        e.append(mk("div", "fh"));
        e.firstChild.append(mk("span", "no"), mk("h2"), mk("p"));
        Lf.appendChild(e);
        els.set(key, e);
      }
      e.style.setProperty("--fc", safeCss(f.c) || "var(--chart-1)");
      e.className = "fr" + (sel && sel.k === "frame" && sel.id === f.id ? " sel" : "");
      const no = e.querySelector(".no");
      if (!(textEdit && textEdit.el === no)) no.textContent = f.no || "";
      const h2 = e.querySelector("h2"), p = e.querySelector("p");
      if (!(textEdit && textEdit.el === h2)) h2.textContent = f.title || "";
      if (!(textEdit && textEdit.el === p)) p.textContent = f.sub || "";
    }
    for (const n of d.nodes) {
      const isG = n.kind === "group";
      want.add(n.id);
      let e = els.get(n.id);
      if (e && e._g !== isG) { e.remove(); els.delete(n.id); e = null; }
      if (!e) {
        e = mk("div");
        e.dataset.id = n.id;
        e._g = isG;
        if (isG) e.append(mk("span"));
        (isG ? Lg : Ln).appendChild(e);
        els.set(n.id, e);
      }
      const on = !!sel && sel.id === n.id && sel.k === (isG ? "group" : "node");
      if (isG) {
        e.className = "g" + (on ? " sel" : "");
        e.firstChild.textContent = n.label || "";
      } else {
        const ed = textEdit && textEdit.id === n.id;
        e.className = "n " + nodeClass(n) + (on ? " sel" : "") + (ed ? " editing" : "");
        e.style.cssText = safeCss(n.style);
        e.style.width = (n.w || 300) + "px";
        if (!ed && e._html !== n.html) { e.innerHTML = clean(n.html); e._html = n.html; }
      }
    }
    for (const [k, e] of els) if (!want.has(k)) { e.remove(); els.delete(k); }
    markUpdates();
    buildChapters();
    place();
  }

  function wrapRect(rs, n) {
    const pad = n.pad ?? 24, top = n.top ?? 0;
    const x0 = Math.min(...rs.map((r) => r.x)) - pad, y0 = Math.min(...rs.map((r) => r.y)) - pad - top;
    const x1 = Math.max(...rs.map((r) => r.x + r.w)) + pad, y1 = Math.max(...rs.map((r) => r.y + r.h)) + pad;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  function endOf(s) {
    s = String(s || "");
    let f = 0.5;
    const at = s.indexOf("@");
    if (at >= 0) { f = +s.slice(at + 1); if (!Number.isFinite(f)) f = 0.5; s = s.slice(0, at); }
    const i = s.lastIndexOf(".");
    if (i > 0 && /^[tblr]$/.test(s.slice(i + 1))) return { id: s.slice(0, i), side: s.slice(i + 1), f };
    return { id: s, side: "", f };
  }
  function autoSides(a, b) {
    const gx = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w)), gy = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h));
    if (gx >= gy) return b.x + b.w / 2 >= a.x + a.w / 2 ? ["r", "l"] : ["l", "r"];
    return b.y + b.h / 2 >= a.y + a.h / 2 ? ["b", "t"] : ["t", "b"];
  }
  const groupHas = (g, id) => g.kind === "group" && (g.wrap || []).includes(id);

  function place() {
    const d = shown();
    for (const k in R) delete R[k];
    for (const k in LOC) delete LOC[k];
    for (const k in MID) delete MID[k];
    const H = Object.create(null);
    for (const n of d.nodes) if (n.kind !== "group") { const e = els.get(n.id); H[n.id] = e ? e.offsetHeight : 0; }
    const F = Object.create(null);
    for (const f of d.frames) F[f.id] = { loc: Object.create(null), bottom: 140, right: 0 };
    const skip = (n) => dragging && (n.id === dragging || groupHas(n, dragging));
    // A card may sit "after" other cards and a group wraps cards; resolve those in whatever
    // order the list happens to be in (merged edits do not keep the original order).
    const byId = new Map(d.nodes.map((n) => [n.id, n])), seen = new Set();
    const local = (n) => {
      const fr = n.f && F[n.f];
      if (!fr) return null;
      if (seen.has(n.id)) return fr.loc[n.id] || null;
      seen.add(n.id);
      const dep = (ids) => (ids || []).map((id) => { const m = byId.get(id); return m && m.f === n.f ? local(m) : null; }).filter(Boolean);
      let r = null;
      if (n.kind === "group") {
        const rs = dep(n.wrap);
        if (rs.length) r = wrapRect(rs, n);
      } else {
        let y = n.y;
        if (typeof y !== "number") {
          const rs = dep(y && y.after);
          y = rs.length ? Math.max(...rs.map((q) => q.y + q.h)) + ((y && y.gap) || 0) : 140;
        }
        r = { x: n.x || 0, y, w: n.w || 300, h: H[n.id] };
        LOC[n.id] = r;
      }
      if (r) {
        fr.loc[n.id] = r;
        if (!skip(n)) { fr.bottom = Math.max(fr.bottom, r.y + r.h); fr.right = Math.max(fr.right, r.x + r.w); }
      }
      return r;
    };
    for (const n of d.nodes) local(n);
    const rows = [...new Set(d.frames.map((f) => f.row || 0))].sort((a, b) => a - b);
    let y = 0;
    for (const row of rows) {
      let prev = -Infinity, rowH = 0;
      for (const f of d.frames.filter((f) => (f.row || 0) === row).sort((a, b) => (a.x || 0) - (b.x || 0))) {
        const fr = F[f.id];
        const x = Math.max(f.x || 0, prev + 100), w = Math.max(f.w || 400, fr.right + 40), h = fr.bottom + 56;
        R[f.id] = { x, y, w, h };
        prev = x + w;
        rowH = Math.max(rowH, h);
      }
      y += rowH + 110;
    }
    for (const n of d.nodes) {
      if (n.kind === "group") continue;
      const fr = n.f && R[n.f];
      if (fr) { const l = F[n.f].loc[n.id]; R[n.id] = { x: fr.x + l.x, y: fr.y + l.y, w: l.w, h: l.h }; }
      else R[n.id] = { x: n.x || 0, y: typeof n.y === "number" ? n.y : 0, w: n.w || 300, h: H[n.id] };
    }
    for (const n of d.nodes) {
      if (n.kind !== "group") continue;
      const rs = (n.wrap || []).map((id) => R[id]).filter(Boolean);
      const e = els.get(n.id);
      if (e) e.hidden = !rs.length;
      if (rs.length) R[n.id] = wrapRect(rs, n);
    }
    // positions
    for (const f of d.frames) {
      const e = els.get("fr:" + f.id), r = R[f.id];
      Object.assign(e.style, { left: r.x + "px", top: r.y + "px", width: r.w + "px", height: r.h + "px" });
    }
    for (const n of d.nodes) {
      const e = els.get(n.id), r = R[n.id];
      if (!e || !r) continue;
      e.style.left = r.x + "px";
      e.style.top = r.y + "px";
      if (n.kind === "group") { e.style.width = r.w + "px"; e.style.height = r.h + "px"; }
    }
    // edges
    const NV = { t: [0, -1], b: [0, 1], l: [-1, 0], r: [1, 0] };
    const anchor = (r, side, f) => (side === "t" ? [r.x + r.w * f, r.y] : side === "b" ? [r.x + r.w * f, r.y + r.h] : side === "l" ? [r.x, r.y + r.h * f] : [r.x + r.w, r.y + r.h * f]);
    const P = (p) => p[0].toFixed(1) + "," + p[1].toFixed(1);
    wg.textContent = "";
    Ll.textContent = "";
    let maxX = 0, maxY = 0;
    for (const k in R) { maxX = Math.max(maxX, R[k].x + R[k].w); maxY = Math.max(maxY, R[k].y + R[k].h); }
    wires.setAttribute("width", Math.max(1, maxX));
    wires.setAttribute("height", Math.max(1, maxY));
    for (const e of d.edges) {
      const a = endOf(e.from), b = endOf(e.to);
      const ra = R[a.id], rb = R[b.id];
      if (!ra || !rb || a.id === b.id) continue;
      if (!a.side || !b.side) {
        const [sa, sb] = autoSides(ra, rb);
        if (!a.side) { a.side = sa; a.f = 0.5; }
        if (!b.side) { b.side = sb; b.f = 0.5; }
      }
      const n0 = NV[a.side], n3 = NV[b.side], A = anchor(ra, a.side, a.f), B = anchor(rb, b.side, b.f);
      const p0 = [A[0] + n0[0] * 3, A[1] + n0[1] * 3], p3 = [B[0] + n3[0] * 4, B[1] + n3[1] * 4];
      const k = Math.max(46, Math.hypot(p3[0] - p0[0], p3[1] - p0[1]) * 0.38);
      const c1 = [p0[0] + n0[0] * k, p0[1] + n0[1] * k], c2 = [p3[0] + n3[0] * k, p3[1] + n3[1] * k];
      const cls = String(e.cls || "").split(/\s+/).filter((c) => c in COLORS || c === "dash");
      const col = cls.find((c) => c in COLORS && c !== "def") || "def";
      const on = sel && sel.k === "edge" && sel.id === e.id;
      const dd = `M${P(p0)} C${P(c1)} ${P(c2)} ${P(p3)}`;
      const path = document.createElementNS(NS, "path");
      path.setAttribute("class", ["e", ...cls, on ? "sel" : ""].join(" ").trim());
      path.setAttribute("d", dd);
      path.setAttribute("marker-end", `url(#kbm-${col})`);
      const hit = document.createElementNS(NS, "path");
      hit.setAttribute("class", "hit");
      hit.setAttribute("d", dd);
      hit.dataset.edge = e.id;
      wg.append(path, hit);
      MID[e.id] = [(p0[0] + 3 * c1[0] + 3 * c2[0] + p3[0]) / 8, (p0[1] + 3 * c1[1] + 3 * c2[1] + p3[1]) / 8];
      if (e.label) {
        const lb = mk("div", "lb " + col + (on ? " sel" : ""), e.label);
        lb.dataset.edge = e.id;
        lb.style.left = MID[e.id][0] + "px";
        lb.style.top = MID[e.id][1] + "px";
        Ll.appendChild(lb);
      }
    }
    // resize handle
    const r = sel && (sel.k === "node" || sel.k === "frame") && R[sel.id];
    rz.hidden = !(editing && !preview && r && !textEdit);
    if (!rz.hidden) { rz.style.left = r.x + r.w + "px"; rz.style.top = r.y + (sel.k === "frame" ? Math.min(r.h / 2, 160) : r.h / 2) + "px"; }
  }

  // ---------- camera ----------
  function apply() {
    world.style.transform = `translate(${cam.x}px,${cam.y}px) scale(${cam.s})`;
    world.style.setProperty("--inv", Math.max(1, 1 / cam.s).toFixed(3));
    let g = 24 * cam.s;
    while (g < 10) g *= 2;
    while (g > 40) g /= 2;
    vp.style.backgroundSize = `${g}px ${g}px`;
    vp.style.backgroundPosition = `${cam.x}px ${cam.y}px`;
    zl.textContent = Math.round(cam.s * 100) + "%";
  }
  const clampS = (s) => Math.min(3, Math.max(0.05, s));
  function union(ids) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const id of ids) { const r = R[id]; if (!r) continue; x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h); }
    return x0 === Infinity ? { x: 0, y: 0, w: 1000, h: 800 } : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  const pad = (r, p) => ({ x: r.x - p, y: r.y - p, w: r.w + 2 * p, h: r.h + 2 * p });
  function fit(r, max = 1.1, m = 18) {
    const w = vp.clientWidth, h = vp.clientHeight;
    const s = clampS(Math.min((w - 2 * m) / Math.max(1, r.w), (h - 2 * m) / Math.max(1, r.h), max));
    return { s, x: w / 2 - (r.x + r.w / 2) * s, y: h / 2 - (r.y + r.h / 2) * s };
  }
  function flyTo(t, ms = 800) {
    cancelAnimationFrame(raf);
    if (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) ms = 0;
    if (!ms) { cam = { ...t }; apply(); return; }
    const w = vp.clientWidth, h = vp.clientHeight;
    const a = { cx: (w / 2 - cam.x) / cam.s, cy: (h / 2 - cam.y) / cam.s, ls: Math.log(cam.s) };
    const b = { cx: (w / 2 - t.x) / t.s, cy: (h / 2 - t.y) / t.s, ls: Math.log(t.s) };
    const dist = Math.hypot(b.cx - a.cx, b.cy - a.cy) * Math.min(cam.s, t.s);
    const bump = Math.min(1.3, Math.max(0, Math.log(dist / w + 1e-6) + 0.4));
    const t0 = performance.now();
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / ms), e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      const s = Math.exp(a.ls + (b.ls - a.ls) * e - bump * Math.sin(Math.PI * e));
      const cx = a.cx + (b.cx - a.cx) * e, cy = a.cy + (b.cy - a.cy) * e;
      cam = { s, x: w / 2 - cx * s, y: h / 2 - cy * s };
      apply();
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }
  function zoomAt(px, py, f, ms) {
    const s = clampS(cam.s * f), wx = (px - cam.x) / cam.s, wy = (py - cam.y) / cam.s;
    const t = { s, x: px - wx * s, y: py - wy * s };
    if (ms) flyTo(t, ms);
    else { cam = t; apply(); }
  }
  function toWorld(cx, cy) {
    const r = vp.getBoundingClientRect();
    return { x: (cx - r.left - cam.x) / cam.s, y: (cy - r.top - cam.y) / cam.s };
  }
  const currentView = () => ({ x: Math.round(-cam.x / cam.s), y: Math.round(-cam.y / cam.s), w: Math.round(vp.clientWidth / cam.s), h: Math.round(vp.clientHeight / cam.s) });

  // ---------- tour ----------
  function frameOf(id) {
    const d = shown();
    if (d.frames.some((f) => f.id === id)) return id;
    const n = d.nodes.find((n) => n.id === id);
    return n ? n.f : null;
  }
  function frameStep(fid) {
    const i = shown().tour.findIndex((s) => s.chapter && (s.ids || []).length && s.ids.every((id) => frameOf(id) === fid));
    return Math.max(0, i);
  }
  function buildChapters() {
    const box = $("#chapters");
    box.textContent = "";
    shown().tour.forEach((s, i) => {
      if (!s.chapter) return;
      const b = mk("button", "btn", s.chapter);
      b.dataset.step = i;
      b.addEventListener("click", () => show(i));
      box.appendChild(b);
    });
    markChapter();
  }
  function markChapter() {
    const bs = [...document.querySelectorAll("#chapters [data-step]")];
    const T = shown().tour;
    const nums = bs.map((b) => +b.dataset.step);
    const on = T[step] && T[step].home ? nums[0] : Math.max(-1, ...nums.filter((n) => n <= step));
    bs.forEach((b) => b.classList.toggle("on", +b.dataset.step === on));
  }
  function caption() {
    const T = shown().tour, s = T[step];
    $("#capNo").textContent = s ? `${step + 1} / ${T.length} · ` : "";
    if (!(textEdit && textEdit.kind === "capT")) $("#capT").textContent = s ? s.t || "" : "";
    if (!(textEdit && textEdit.kind === "capText")) $("#capText").textContent = s ? s.text || "" : "";
    const ci = $("#sChap");
    if (document.activeElement !== ci) ci.value = s ? s.chapter || "" : "";
    $("#sUp").disabled = step <= 0;
    $("#sDown").disabled = step >= T.length - 1;
    markChapter();
  }
  function show(i, instant) {
    const d = shown(), T = d.tour;
    if (!T.length) { const t = fit(pad(union(d.frames.map((f) => f.id)), 50)); instant ? ((cam = t), apply()) : flyTo(t); caption(); return; }
    step = ((i % T.length) + T.length) % T.length;
    const s = T[step];
    let tgt;
    const v = s.view;
    if (v && [v.x, v.y, v.w, v.h].every(Number.isFinite) && v.w > 0 && v.h > 0) tgt = fit(v, 4, 0);
    else {
      const ids = (s.ids || []).filter((id) => R[id]);
      const all = ids.length ? ids : d.frames.map((f) => f.id);
      let r = union(all);
      if (s.ext) r = { x: r.x, y: r.y - s.ext[0], w: r.w, h: r.h + s.ext[0] + s.ext[1] };
      tgt = fit(pad(r, all.every((id) => d.frames.some((f) => f.id === id)) ? 50 : 28), s.max || 1.1);
    }
    instant ? ((cam = tgt), apply()) : flyTo(tgt);
    caption();
    try { history.replaceState(null, "", "#" + (step + 1)); } catch {}
  }

  // ---------- toast, status, hints ----------
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toastEl.hidden = true), 4000);
  }
  function setStatus(text, warn) {
    statusEl.textContent = text;
    statusEl.classList.toggle("warn", !!warn);
  }
  function fmt(ts) {
    if (!ts) return "";
    const d = new Date(ts), now = new Date(), p = (n) => String(n).padStart(2, "0");
    const hm = `${p(d.getHours())}:${p(d.getMinutes())}`;
    return d.toDateString() === now.toDateString() ? `今天 ${hm}` : `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
  }
  function renderMeta() {
    const parts = [];
    if (!online) parts.push("离线：只能看");
    else {
      if (peers > 1) parts.push(`${peers} 人在线`);
      if (lastAt) parts.push(`${lastAuthor || "有人"} 改于 ${fmt(lastAt)}`);
      if (!live && wsFail > 1) parts.push("实时更新断开，正在重连");
    }
    metaEl.textContent = parts.join(" · ");
  }
  function setHint() {
    hint.textContent = connecting
      ? "点另一张卡片完成连线 · Esc 取消"
      : picking
        ? "点卡片：加进分组或移出分组 · Esc 结束"
      : editing && !preview
        ? "双击任何文字就能改，别人马上看到 · 拖卡片移动 · Delete 删除 · ⌘Z 撤销"
        : "拖动或滚轮平移 · 双指捏合或 ⌘+滚轮缩放 · 点卡片放大 · ←/→ 翻页";
  }

  // ---------- editing: changes, undo, save ----------
  // An undo entry holds the document before (a) and after (b) one change. Undo applies the
  // difference between the two to the current document, so what other people changed since stays.
  function seal() {
    const t = undoS[undoS.length - 1];
    if (t && t.b == null) t.b = JSON.stringify(doc);
  }
  function pushUndo(a) {
    undoS.push({ a, b: null });
    if (undoS.length > 100) undoS.shift();
    redoS.length = 0;
  }
  function snap() {
    seal();
    pushUndo(JSON.stringify(doc));
  }
  function mutate(fn) {
    snap();
    fn();
    markDirty();
    build();
    renderCtx();
  }
  function undo() {
    if (!undoS.length) return;
    seal();
    const u = undoS.pop();
    redoS.push(u);
    keepStep(() => { doc = merge(JSON.parse(u.b), JSON.parse(u.a), doc); });
    markDirty();
    afterChange();
  }
  function redo() {
    if (!redoS.length) return;
    seal();
    const u = redoS.pop();
    undoS.push(u);
    keepStep(() => { doc = merge(JSON.parse(u.a), JSON.parse(u.b), doc); });
    markDirty();
    afterChange();
  }
  // Runs a change that may reorder or drop tour steps, and stays on the step the reader was on.
  function keepStep(fn) {
    const id = !preview && doc.tour[step] ? doc.tour[step].id : null;
    fn();
    if (preview) return;
    const i = id ? doc.tour.findIndex((s) => s.id === id) : -1;
    step = i >= 0 ? i : Math.max(0, Math.min(step, doc.tour.length - 1));
  }
  function afterChange() {
    if (textEdit && !textEdit.alive()) abortText();
    if (sel && !exists(sel)) sel = null;
    if (picking && !node(picking)) stopPick();
    build();
    renderCtx();
    caption();
  }
  function exists(s) {
    return s.k === "edge" ? doc.edges.some((e) => e.id === s.id) : s.k === "frame" ? doc.frames.some((f) => f.id === s.id) : doc.nodes.some((n) => n.id === s.id);
  }
  function markDirty() {
    dirty = true;
    setStatus("有改动…");
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, Math.max(350, lastPut + 1000 - Date.now()));
  }
  const order = (list, keep) => (list || []).filter((x) => keep.has(x.id)).map((x) => x.id).join(" ");
  function summarize(a, b) {
    const parts = [];
    if ((a.title || "") !== (b.title || "")) parts.push("改了标题");
    const count = (k, noun) => {
      const A = new Map((a[k] || []).map((x) => [x.id, JSON.stringify(x)])), B = new Map((b[k] || []).map((x) => [x.id, JSON.stringify(x)]));
      let add = 0, chg = 0, del = 0;
      for (const [id, v] of B) if (!A.has(id)) add++; else if (A.get(id) !== v) chg++;
      for (const id of A.keys()) if (!B.has(id)) del++;
      if (add) parts.push(`加了 ${add} ${noun}`);
      if (chg) parts.push(`改了 ${chg} ${noun}`);
      if (del) parts.push(`删了 ${del} ${noun}`);
    };
    count("nodes", "张卡片");
    count("edges", "条箭头");
    count("frames", "个区块");
    count("tour", "步讲解");
    const A = new Set((a.tour || []).map((x) => x.id)), B = new Set((b.tour || []).map((x) => x.id));
    if (order(a.tour, B) !== order(b.tour, A)) parts.push("调了讲解顺序");
    return parts.join("，") || "没有实质改动";
  }
  // Three-way merge of one list by item id: b is the common ancestor, l is ours, s is theirs.
  // An item we changed, added or removed wins; everything else is taken from s.
  function mergeList(b, l, s) {
    b = b || [];
    const B = new Map(b.map((x) => [x.id, JSON.stringify(x)]));
    const L = new Map(l.map((x, i) => [x.id, i]));
    let out = (s || []).filter((x) => !(B.has(x.id) && !L.has(x.id)));
    l.forEach((x, i) => {
      if (B.get(x.id) === JSON.stringify(x)) return;
      const at = out.findIndex((y) => y.id === x.id);
      if (at >= 0) { out[at] = x; return; }
      // New on our side: put it right after the nearest earlier neighbour that is still there.
      let to = 0;
      for (let k = i - 1; k >= 0; k--) { const p = out.findIndex((y) => y.id === l[k].id); if (p >= 0) { to = p + 1; break; } }
      out.splice(to, 0, x);
    });
    // We reordered items (tour steps): keep our order for the items we know about.
    if (order(l, new Set(B.keys())) !== order(b, new Set(L.keys()))) {
      const mine = out.filter((x) => L.has(x.id)).sort((p, q) => L.get(p.id) - L.get(q.id));
      let k = 0;
      out = out.map((x) => (L.has(x.id) ? mine[k++] : x));
    }
    return out;
  }
  function merge(b, l, s) {
    const KEYS = ["frames", "nodes", "edges", "tour"];
    const m = clone(s);
    for (const k of KEYS) m[k] = clone(mergeList(b && b[k], l[k] || [], s[k]));
    for (const k of Object.keys(l)) if (!KEYS.includes(k) && JSON.stringify(l[k]) !== JSON.stringify(b && b[k])) m[k] = clone(l[k]);
    const frames = new Set(m.frames.map((f) => f.id));
    const ids = new Set(m.nodes.map((n) => n.id).concat([...frames]));
    m.edges = m.edges.filter((e) => ids.has(endOf(e.from).id) && ids.has(endOf(e.to).id));
    for (const g of m.nodes) if (g.kind === "group") g.wrap = (g.wrap || []).filter((id) => ids.has(id));
    return m;
  }
  async function save() {
    clearTimeout(saveTimer);
    if (saving || !dirty || !online) return;
    if (!token || tokenExp < Date.now()) { setStatus("需要重新输入口令", true); afterLogin = save; openLogin("登录过期了，输入口令后会接着保存。"); return; }
    saving = true;
    dirty = false;
    setStatus("保存中…");
    const sent = JSON.stringify(doc);
    const fresh = !rowAt || Date.now() - rowAt > WINDOW;
    if (fresh) rowStart = JSON.stringify(base);
    lastPut = Date.now();
    let r = null;
    try {
      r = await api("PUT", "/api/doc", { base: rev, doc: JSON.parse(sent), session, fresh, name: myName, note: summarize(JSON.parse(rowStart), JSON.parse(sent)) }, true);
    } catch {}
    saving = false;
    if (r && r.ok) {
      rev = r.data.rev;
      base = JSON.parse(sent);
      if (fresh) rowAt = lastPut;
      lastAuthor = myName;
      lastAt = r.data.updatedAt;
      setStatus(dirty ? "有改动…" : "已保存");
      renderMeta();
      if (r.data.upd) updSoon();
    } else if (r && r.status === 409 && r.data && r.data.doc) {
      // Someone saved first: fold their version in and send ours again.
      dirty = true;
      applyRemote({ rev: r.data.rev, doc: r.data.doc, author: r.data.author, updatedAt: r.data.updatedAt }, true);
    } else if (r && r.status === 401) {
      dirty = true;
      token = "";
      store.removeItem("kb.token");
      setStatus("需要重新输入口令", true);
      afterLogin = save;
      drainRemote();
      openLogin("口令换过了，或者登录过期了。输入口令后会接着保存。");
      return;
    } else {
      dirty = true;
      setStatus("没保存上，正在重试", true);
      drainRemote();
      clearTimeout(saveTimer);
      saveTimer = setTimeout(save, 5000);
      return;
    }
    drainRemote();
    if (dirty) { clearTimeout(saveTimer); saveTimer = setTimeout(save, Math.max(300, lastPut + 1000 - Date.now())); }
  }

  // ---------- live updates from other people ----------
  // The server pushes every saved version over a WebSocket. It is merged into what is on screen,
  // so a reader sees it at once and an editor keeps whatever they have not saved yet.
  const moving = () => !!gesture && (gesture.started || gesture.type === "resize" || gesture.type === "fresize");
  function applyRemote(m, force) {
    if (!m || !m.doc || !(force || m.rev > rev)) return;
    const server = normalize(m.doc), old = base;
    seal();
    if (textEdit) textEdit.pre = JSON.stringify(merge(old, JSON.parse(textEdit.pre), server));
    if (inl) inl.pre = JSON.stringify(merge(old, JSON.parse(inl.pre), server));
    keepStep(() => { doc = merge(old, doc, server); });
    base = server;
    rev = m.rev;
    lastAuthor = m.author || "";
    lastAt = m.updatedAt || 0;
    afterChange();
    renderMeta();
  }
  function onRemote(m) {
    if (!m) return;
    if (m.t === "n") { peers = +m.n || 0; renderMeta(); return; }
    if (m.t === "upd" || m.upd) updSoon();
    if (m.t !== "doc" || !(m.rev > rev)) return;
    if (saving || moving()) { pendingRemote = m; return; }
    if (!m.doc) { pull(); return; }
    applyRemote(m);
  }
  function drainRemote() {
    const m = pendingRemote;
    pendingRemote = null;
    if (m) onRemote(m);
  }
  async function pull() {
    try {
      const d = await api("GET", "/api/doc");
      if (d.ok && d.data.doc && d.data.rev > rev) onRemote({ t: "doc", rev: d.data.rev, doc: d.data.doc, author: d.data.author, updatedAt: d.data.updatedAt });
    } catch {}
  }
  function connect() {
    clearTimeout(wsTimer);
    if (!online || ws) return;
    const again = () => { wsTimer = setTimeout(connect, Math.min(30000, 1000 * 2 ** Math.min(wsFail++, 5))); renderMeta(); };
    let s;
    try { s = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/api/ws"); } catch { again(); return; }
    ws = s;
    s.onopen = () => { live = true; wsFail = 0; lastPong = Date.now(); renderMeta(); pull(); };
    s.onmessage = (e) => {
      lastPong = Date.now();
      if (e.data === "pong") return;
      let m = null;
      try { m = JSON.parse(e.data); } catch {}
      onRemote(m);
    };
    s.onclose = s.onerror = () => {
      if (ws !== s) return;
      ws = null;
      live = false;
      try { s.close(); } catch {}
      again();
    };
  }
  setInterval(() => {
    if (!ws || ws.readyState !== 1) return;
    if (Date.now() - lastPong > 70000) { try { ws.close(); } catch {} return; }
    try { ws.send("ping"); } catch {}
  }, 25000);
  // Fallback when the live connection is down, and a slow safety net when it is up.
  function schedulePoll() {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(poll, live ? 60000 : 6000);
  }
  async function poll() {
    try {
      if (online && !document.hidden) {
        const r = await api("GET", "/api/rev");
        if (r.ok && r.data.rev > rev) await pull();
        if (!live && !updEl.hidden) updSoon();
      }
    } catch {}
    schedulePoll();
  }

  // ---------- selection & context toolbar ----------
  const edge = (id) => doc.edges.find((e) => e.id === id);
  const frame = (id) => doc.frames.find((f) => f.id === id);
  function select(k, id) {
    sel = k ? { k, id } : null;
    for (const [key, e] of els) {
      if (key.startsWith("fr:")) e.classList.toggle("sel", !!sel && sel.k === "frame" && "fr:" + sel.id === key);
      else e.classList.toggle("sel", !!sel && sel.id === key && sel.k === (e._g ? "group" : "node"));
    }
    place();
    renderCtx();
  }
  function btn(text, fn, cls, title) {
    const b = mk("button", "btn small" + (cls ? " " + cls : ""), text);
    if (title) b.title = title;
    b.addEventListener("click", fn);
    return b;
  }
  function swatch(color, name, on, fn) {
    const b = mk("button", "sw" + (on ? " on" : ""));
    b.style.setProperty("--c", color);
    b.title = name;
    b.setAttribute("aria-label", name + "色");
    b.addEventListener("click", fn);
    return b;
  }
  function renderCtx() {
    ctx.textContent = "";
    $("#undo").disabled = !undoS.length;
    $("#redo").disabled = !redoS.length;
    if (!editing || preview) return;
    if (!sel) { ctx.append(mk("span", "lbl", "点卡片、箭头、分组或区块标题选中；双击文字直接改")); return; }
    if (sel.k === "node") {
      const n = node(sel.id);
      if (!n) return;
      ctx.append(mk("span", "lbl", "卡片"));
      ctx.append(btn("改文字", () => startText("node", els.get(n.id))));
      if (!/\bcol\b/.test(n.cls || "")) {
        const cur = nodeClass(n);
        for (const [c, label] of STYLES) {
          ctx.append(btn(label, () => mutate(() => { node(n.id).cls = c; }), cur === c ? "on" : ""));
        }
      }
      ctx.append(btn("复制一张", dup));
      ctx.append(btn("圈成分组", makeGroup, "", "先把这张卡片圈起来，再点别的卡片加进去"));
      ctx.append(btn("删除", del, "danger"));
    } else if (sel.k === "edge") {
      const e = edge(sel.id);
      if (!e) return;
      const cls = String(e.cls || "").split(/\s+/);
      const col = cls.find((c) => c in COLORS && c !== "def") || "def", dash = cls.includes("dash");
      const setCls = (c, d) => mutate(() => { const x = edge(e.id); if (x) x.cls = [c === "def" ? "" : c, d ? "dash" : ""].filter(Boolean).join(" "); });
      const turn = (key) => mutate(() => {
        const x = edge(e.id);
        if (!x) return;
        const q = endOf(x[key]), next = SIDES[(SIDES.indexOf(q.side) + 1) % SIDES.length];
        x[key] = q.id + (next ? "." + next : "");
      });
      ctx.append(mk("span", "lbl", "箭头"));
      ctx.append(btn("文字", () => editEdgeLabel(e.id)));
      for (const c of Object.keys(COLORS)) ctx.append(swatch(`var(${COLORS[c]})`, COLOR_NAMES[c], c === col, () => setCls(c, dash)));
      ctx.append(btn("虚线", () => setCls(col, !dash), dash ? "on" : ""));
      ctx.append(btn("反向", () => mutate(() => { const x = edge(e.id); if (x) [x.from, x.to] = [x.to, x.from]; })));
      ctx.append(btn("起点：" + SIDE_NAMES[endOf(e.from).side], () => turn("from"), "", "箭头从卡片的哪一边出发，点一下换一边"));
      ctx.append(btn("终点：" + SIDE_NAMES[endOf(e.to).side], () => turn("to"), "", "箭头指向卡片的哪一边，点一下换一边"));
      ctx.append(btn("删除", del, "danger"));
    } else if (sel.k === "group") {
      ctx.append(mk("span", "lbl", "分组"));
      ctx.append(btn("改名", () => renameGroup(sel.id)));
      ctx.append(btn(picking ? "选好了" : "加减卡片", () => (picking ? stopPick() : startPick(sel.id)), picking ? "on" : "", "点卡片：加进这个分组，或者移出去"));
      ctx.append(btn("拆掉分组", del, "danger", "卡片都会留着"));
    } else if (sel.k === "frame") {
      const f = frame(sel.id);
      if (!f) return;
      ctx.append(mk("span", "lbl", "区块"));
      for (const [c, name] of FRAME_COLORS) ctx.append(swatch(c, name, f.c === c, () => mutate(() => { const x = frame(f.id); if (x) x.c = c; })));
      ctx.append(btn("← 左移", () => moveFrame(f.id, -1, 0)));
      ctx.append(btn("右移 →", () => moveFrame(f.id, 1, 0)));
      ctx.append(btn("↑ 上移", () => moveFrame(f.id, 0, -1)));
      ctx.append(btn("↓ 下移", () => moveFrame(f.id, 0, 1)));
      ctx.append(btn("删除区块", del, "danger"));
    }
  }
  function freezeDependents(ids) {
    for (const n of doc.nodes) {
      if (n.kind === "group" || typeof n.y === "number") continue;
      if (((n.y && n.y.after) || []).some((x) => ids.includes(x)) && LOC[n.id]) n.y = Math.round(LOC[n.id].y);
    }
  }
  // Removes cards (or whole frames) together with everything that pointed at them.
  function dropIds(gone) {
    doc.frames = doc.frames.filter((f) => !gone.has(f.id));
    doc.nodes = doc.nodes.filter((n) => !gone.has(n.id));
    for (const g of doc.nodes) if (g.kind === "group") g.wrap = (g.wrap || []).filter((x) => !gone.has(x));
    doc.nodes = doc.nodes.filter((g) => g.kind !== "group" || g.wrap.length);
    doc.edges = doc.edges.filter((e) => !gone.has(endOf(e.from).id) && !gone.has(endOf(e.to).id));
    for (const t of doc.tour) if (t.ids) t.ids = t.ids.filter((x) => !gone.has(x));
  }
  function del() {
    if (!sel) return;
    const s = sel;
    if (s.k === "frame") {
      const f = frame(s.id);
      if (!f) return;
      const inside = doc.nodes.filter((n) => n.f === s.id);
      const cards = inside.filter((n) => n.kind !== "group").length;
      if (cards && !confirm(`删掉区块「${f.title || ""}」和里面的 ${cards} 张卡片吗？删错了可以点撤销。`)) return;
      sel = null;
      mutate(() => dropIds(new Set(inside.map((n) => n.id).concat(s.id))));
      return;
    }
    sel = null;
    if (picking) stopPick();
    mutate(() => {
      if (s.k === "edge") { doc.edges = doc.edges.filter((e) => e.id !== s.id); return; }
      freezeDependents([s.id]);
      if (s.k === "group") doc.nodes = doc.nodes.filter((n) => n.id !== s.id);
      else dropIds(new Set([s.id]));
    });
  }
  function editEdgeLabel(id) {
    const e = edge(id), at = MID[id];
    if (!e || !at) return;
    inline(at[0], at[1], e.label || "", 80, "箭头上的文字", false, (v) => {
      const x = edge(id);
      if (!x || v === (x.label || "")) return false;
      x.label = v;
      return true;
    });
  }
  function renameGroup(id) {
    const g = node(id), r = R[id];
    if (!g || !r) return;
    inline(r.x + 16, r.y + 24, g.label || "", 80, "分组的名字", true, (v) => {
      const x = node(id);
      if (!x || v === (x.label || "")) return false;
      x.label = v;
      return true;
    });
  }
  function makeGroup() {
    const n = sel && sel.k === "node" && node(sel.id);
    if (!n) return;
    if (!n.f) { toast("区块外面的卡片不能圈成分组，先把它拖进一个区块"); return; }
    const id = uid("g");
    mutate(() => {
      doc.nodes.push({ id, f: n.f, kind: "group", wrap: [n.id], pad: 24, top: 34, label: "新分组" });
      sel = { k: "group", id };
    });
    startPick(id);
  }
  function startPick(id) {
    stopConnect();
    picking = id;
    vp.classList.add("connecting");
    setHint();
    renderCtx();
  }
  function stopPick() {
    if (!picking) return;
    picking = null;
    vp.classList.remove("connecting");
    setHint();
    renderCtx();
  }
  function pick(id) {
    const g = node(picking), n = node(id);
    if (!g || !n || n.kind === "group") return;
    if (n.f !== g.f) { toast("一个分组只能圈同一个区块里的卡片"); return; }
    const has = (g.wrap || []).includes(id), gid = g.id;
    if (has && g.wrap.length === 1) { toast("分组里至少留一张卡片；不要这个分组就点「拆掉分组」"); return; }
    mutate(() => { const x = node(gid); x.wrap = has ? x.wrap.filter((y) => y !== id) : [...(x.wrap || []), id]; });
  }
  function frameAt(x, y) {
    return doc.frames.find((f) => { const r = R[f.id]; return r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h; });
  }
  function addNode(cls, html) {
    const r = vp.getBoundingClientRect();
    const c = toWorld(r.left + r.width / 2, r.top + r.height / 2);
    const id = uid("n"), w = 300;
    mutate(() => {
      const f = frameAt(c.x, c.y), o = f ? R[f.id] : { x: 0, y: 0 };
      doc.nodes.push({ id, f: f ? f.id : null, x: Math.round(c.x - w / 2 - o.x), y: Math.round(c.y - 60 - o.y), w, cls, style: "", html });
      sel = { k: "node", id };
    });
    startText("node", els.get(id), "h3");
  }
  function dup() {
    const n = sel && sel.k === "node" && node(sel.id);
    if (!n) return;
    const id = uid("n");
    mutate(() => {
      const c = clone(n);
      c.id = id;
      c.x = (n.x || 0) + 30;
      c.y = Math.round((LOC[n.id] ? LOC[n.id].y : typeof n.y === "number" ? n.y : 140) + 30);
      doc.nodes.push(c);
      sel = { k: "node", id };
    });
  }
  function addFrame() {
    const id = uid("f"), rows = doc.frames.map((f) => f.row || 0);
    mutate(() => {
      doc.frames.push({ id, no: String(doc.frames.length + 1), row: rows.length ? Math.max(...rows) + 1 : 0, x: 0, w: 900, c: FRAME_COLORS[doc.frames.length % FRAME_COLORS.length][0], title: "新区块", sub: "双击这里写一句说明" });
      sel = { k: "frame", id };
    });
    cam = fit(pad(R[id], 80), 1);
    apply();
    startText("frame", els.get("fr:" + id).querySelector("h2"), true);
  }
  function moveFrame(id, dx, dy) {
    const f = frame(id);
    if (!f) return;
    const row = f.row || 0, inRow = (r) => doc.frames.filter((x) => (x.row || 0) === r);
    if (dx) {
      const line = inRow(row).sort((a, b) => (R[a.id] ? R[a.id].x : 0) - (R[b.id] ? R[b.id].x : 0));
      const o = line[line.indexOf(f) + dx];
      if (!o) { toast(dx < 0 ? "已经在这一行最左边" : "已经在这一行最右边"); return; }
      mutate(() => {
        const [a, b] = dx < 0 ? [o, f] : [f, o];
        const ax = a.x || 0;
        a.x = Math.max(b.x || 0, ax + 1);
        b.x = ax;
      });
      return;
    }
    const rows = [...new Set(doc.frames.map((x) => x.row || 0))].sort((a, b) => a - b);
    const i = rows.indexOf(row) + dy;
    let to;
    if (i >= 0 && i < rows.length) to = rows[i];
    else if (inRow(row).length === 1) { toast(dy < 0 ? "已经在最上面一行" : "已经在最下面一行"); return; }
    else to = dy < 0 ? rows[0] - 1 : rows[rows.length - 1] + 1;
    mutate(() => {
      const right = Math.max(-100, ...inRow(to).map((x) => (R[x.id] ? R[x.id].x + R[x.id].w : 0)));
      f.row = to;
      f.x = right + 100;
    });
  }
  function moveStep(d) {
    const j = step + d;
    if (j < 0 || j >= doc.tour.length) return;
    mutate(() => { const T = doc.tour; [T[step], T[j]] = [T[j], T[step]]; });
    step = j;
    buildChapters();
    caption();
    try { history.replaceState(null, "", "#" + (step + 1)); } catch {}
  }
  function startConnect() {
    if (!sel || sel.k !== "node") { toast("先点一张卡片，再点「连线」，然后点另一张卡片"); return; }
    stopPick();
    connecting = true;
    vp.classList.add("connecting");
    $("#connect").classList.add("on");
    setHint();
  }
  function stopConnect() {
    if (!connecting) return;
    connecting = false;
    vp.classList.remove("connecting");
    $("#connect").classList.remove("on");
    tmp.removeAttribute("d");
    setHint();
  }

  // ---------- text editing ----------
  // What you type goes into the document while you type (and is saved), so other people
  // see it about a second later. Leaving the text adds one undo step for the whole edit.
  function startText(kind, el, focusSel) {
    if (!el || !editing || preview) return;
    if (textEdit) commitText();
    endInline();
    seal();
    const t = { kind, el, pre: JSON.stringify(doc), changed: false, timer: 0, alive: () => true };
    if (kind === "node") {
      t.id = el.dataset.id;
      t.alive = () => !!node(t.id);
    } else if (kind === "frame") {
      t.id = el.closest(".fr").dataset.frame;
      t.key = el.tagName === "H2" ? "title" : el.tagName === "P" ? "sub" : "no";
      t.alive = () => !!frame(t.id);
    } else if (kind === "capT" || kind === "capText") {
      if (!doc.tour[step]) return;
      t.id = doc.tour[step].id;
      t.key = kind === "capT" ? "t" : "text";
      t.alive = () => doc.tour.some((x) => x.id === t.id);
    }
    if (kind === "node") { el.classList.add("editing"); el.contentEditable = "true"; }
    else el.contentEditable = PLAINTEXT ? "plaintext-only" : "true";
    textEdit = t;
    rz.hidden = true;
    el.addEventListener("blur", onBlur);
    el.addEventListener("input", onInput);
    el.addEventListener("compositionend", liveSoon);
    el.addEventListener("keydown", onTextKey);
    el.addEventListener("paste", onPaste);
    el.focus({ preventScroll: true });
    const range = document.createRange();
    const target = (typeof focusSel === "string" && el.querySelector(focusSel)) || el;
    range.selectNodeContents(target);
    if (!focusSel) range.collapse(false);
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(range);
  }
  function onBlur(e) { if (textEdit && textEdit.el === e.target) commitText(); }
  let inputRaf = 0;
  function onInput(e) {
    cancelAnimationFrame(inputRaf);
    inputRaf = requestAnimationFrame(place);
    if (!e.isComposing) liveSoon(); // not in the middle of typing pinyin
  }
  function liveSoon() {
    const t = textEdit;
    if (!t) return;
    clearTimeout(t.timer);
    t.timer = setTimeout(() => { if (textEdit === t && applyText(t)) { t.changed = true; markDirty(); } }, 250);
  }
  // Copies what is in the element into the document. True when that changed something.
  function applyText(t) {
    const el = t.el, plain = (max) => el.textContent.replace(/\s+/g, " ").trim().slice(0, max);
    if (t.kind === "node") {
      const n = node(t.id);
      if (!n) return false;
      const html = clean(el.innerHTML);
      if (html === clean(n.html)) return false;
      n.html = html;
      return true;
    }
    let o = null, key = t.key, max = 200;
    if (t.kind === "frame") { o = frame(t.id); if (key === "no") max = 4; }
    else if (t.kind === "title") { o = doc; key = "title"; max = 80; }
    else { o = doc.tour.find((x) => x.id === t.id); max = key === "t" ? 80 : 2000; }
    if (!o) return false;
    const v = plain(max);
    if (v === (o[key] || "")) return false;
    o[key] = v;
    if (t.kind === "title") document.title = v || "看板功能 · 无限画布";
    return true;
  }
  function onTextKey(e) {
    e.stopPropagation();
    const single = textEdit && textEdit.kind !== "node";
    if (e.key === "Escape" || (single && e.key === "Enter" && !e.shiftKey && !e.isComposing)) { e.preventDefault(); e.currentTarget.blur(); }
  }
  function onPaste(e) {
    e.preventDefault();
    const text = (e.clipboardData || window.clipboardData).getData("text/plain");
    document.execCommand("insertText", false, text);
  }
  function unhook(t) {
    clearTimeout(t.timer);
    const el = t.el;
    el.removeEventListener("blur", onBlur);
    el.removeEventListener("input", onInput);
    el.removeEventListener("compositionend", liveSoon);
    el.removeEventListener("keydown", onTextKey);
    el.removeEventListener("paste", onPaste);
    el.removeAttribute("contenteditable");
    el.classList.remove("editing");
  }
  function commitText() {
    const t = textEdit;
    if (!t) return;
    textEdit = null;
    unhook(t);
    if (t.alive() && applyText(t)) t.changed = true;
    if (t.kind === "node") t.el._html = null;
    if (t.changed) { pushUndo(t.pre); markDirty(); }
    build();
    caption();
    renderCtx();
  }
  // The thing being typed into was deleted by someone else.
  function abortText() {
    const t = textEdit;
    if (!t) return;
    textEdit = null;
    unhook(t);
    toast("你正在改的内容被别人删掉了");
  }
  // A small text box on the canvas, for labels that are not ordinary page text
  // (arrow labels, group names). Saves while typing, like startText.
  function inline(x, y, value, max, placeholder, left, set) {
    if (textEdit) commitText();
    endInline();
    seal();
    const el = mk("input", "inl" + (left ? " left" : ""));
    el.value = value;
    el.maxLength = max;
    el.placeholder = placeholder;
    el.setAttribute("aria-label", placeholder);
    el.style.left = x + "px";
    el.style.top = y + "px";
    world.appendChild(el);
    const t = { el, pre: JSON.stringify(doc), changed: false, set };
    inl = t;
    const liveNow = () => { if (inl === t && t.set(el.value.trim())) { t.changed = true; markDirty(); build(); } };
    el.addEventListener("input", (e) => { if (!e.isComposing) liveNow(); });
    el.addEventListener("compositionend", liveNow);
    el.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if ((e.key === "Enter" && !e.isComposing) || e.key === "Escape") { e.preventDefault(); endInline(); }
    });
    el.addEventListener("pointerdown", (e) => e.stopPropagation());
    el.addEventListener("blur", () => { if (inl === t) endInline(); });
    el.focus({ preventScroll: true });
    el.select();
  }
  function endInline() {
    const t = inl;
    if (!t) return;
    inl = null;
    if (t.set(t.el.value.trim())) t.changed = true;
    t.el.remove();
    if (t.changed) { pushUndo(t.pre); markDirty(); }
    build();
    renderCtx();
  }

  // ---------- pointer & keyboard ----------
  const pts = new Map();
  let gesture = null, downT = null, moved = 0, lastTap = { t: 0, key: "" };
  const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const nodeEl = (t) => t.closest && t.closest(".n[data-id]");
  const groupEl = (t) => t.closest && t.closest(".g[data-id]");
  const edgeEl = (t) => t.closest && t.closest("[data-edge]");

  function startMove(g) {
    snap();
    const ids = g.type === "node" ? [g.id] : (node(g.id).wrap || []).filter((id) => node(id));
    const groups = doc.nodes.filter((x) => x.kind === "group" && ids.some((id) => groupHas(x, id))).map((x) => x.id);
    freezeDependents([...ids, ...groups, g.id]);
    g.items = ids.map((id) => {
      const n = node(id);
      if (typeof n.y !== "number") n.y = Math.round(LOC[id] ? LOC[id].y : R[id].y);
      return { id, x: n.x || 0, y: n.y };
    });
    if (g.type === "node") dragging = g.id;
    g.started = true;
  }
  function finishMove(g) {
    // R still holds the layout from the last move, where the dragged card did not stretch its frame,
    // so "which frame is it over" is judged against the frames as they look without it.
    dragging = null;
    if (g.type === "node") {
      const n = node(g.id), r = R[g.id];
      if (n && r) {
        const f = frameAt(r.x + r.w / 2, r.y + r.h / 2);
        if ((f ? f.id : null) !== (n.f || null)) {
          const o = f ? R[f.id] : { x: 0, y: 0 };
          n.f = f ? f.id : null;
          n.x = Math.round(r.x - o.x);
          n.y = Math.round(r.y - o.y);
        }
      }
    }
    markDirty();
    build();
    renderCtx();
    drainRemote();
  }

  vp.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const t = e.target;
    if (textEdit && textEdit.el.contains(t)) return;
    if (textEdit) commitText();
    if (inl) endInline();
    try { vp.setPointerCapture(e.pointerId); } catch {}
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    cancelAnimationFrame(raf);
    if (pts.size === 2) {
      if (gesture && gesture.started) finishMove(gesture);
      const [p, q] = [...pts.values()];
      gesture = { type: "pinch", d: Math.hypot(p[0] - q[0], p[1] - q[1]), m: mid(p, q), cam: { ...cam } };
      moved = 99;
      return;
    }
    if (pts.size > 2) return;
    downT = t;
    moved = 0;
    if (editing && !preview) {
      if (connecting || picking) { gesture = { type: "tap" }; return; }
      if (t === rz && sel) {
        snap();
        if (sel.k === "frame") gesture = { type: "fresize", id: sel.id, x0: e.clientX, w0: R[sel.id] ? R[sel.id].w : 400 };
        else { const n = node(sel.id); gesture = { type: "resize", id: sel.id, x0: e.clientX, w0: (n && n.w) || 300 }; }
        return;
      }
      const ne = nodeEl(t), ee = !ne && edgeEl(t), ge = !ne && !ee && groupEl(t);
      if (ne) { if (!sel || sel.id !== ne.dataset.id) select("node", ne.dataset.id); gesture = { type: "node", id: ne.dataset.id, x0: e.clientX, y0: e.clientY }; return; }
      if (ee) { select("edge", ee.dataset.edge); gesture = { type: "tap" }; return; }
      if (ge) { if (!sel || sel.id !== ge.dataset.id) select("group", ge.dataset.id); gesture = { type: "group", id: ge.dataset.id, x0: e.clientX, y0: e.clientY }; return; }
      const fh = t.closest && t.closest(".fh");
      if (fh) { const fid = fh.parentElement.dataset.frame; if (!sel || sel.k !== "frame" || sel.id !== fid) select("frame", fid); }
      else if (sel) select(null);
    }
    gesture = { type: "pan", x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y };
    vp.classList.add("drag");
  });
  vp.addEventListener("pointermove", (e) => {
    if (connecting && sel && R[sel.id]) {
      const a = R[sel.id], w = toWorld(e.clientX, e.clientY);
      tmp.setAttribute("d", `M${a.x + a.w / 2},${a.y + a.h / 2} L${w.x},${w.y}`);
    }
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    const g = gesture;
    if (!g) return;
    if (g.type === "pinch" && pts.size >= 2) {
      const [p, q] = [...pts.values()], m = mid(p, q), r = vp.getBoundingClientRect();
      const s = clampS((g.cam.s * Math.hypot(p[0] - q[0], p[1] - q[1])) / g.d);
      const wx = (g.m[0] - r.left - g.cam.x) / g.cam.s, wy = (g.m[1] - r.top - g.cam.y) / g.cam.s;
      cam = { s, x: m[0] - r.left - wx * s, y: m[1] - r.top - wy * s };
      apply();
    } else if (g.type === "pan") {
      const dx = e.clientX - g.x, dy = e.clientY - g.y;
      moved = Math.max(moved, Math.hypot(dx, dy));
      cam.x = g.cx + dx;
      cam.y = g.cy + dy;
      apply();
    } else if (g.type === "node" || g.type === "group") {
      moved = Math.max(moved, Math.hypot(e.clientX - g.x0, e.clientY - g.y0));
      if (!g.started) { if (moved < 4) return; startMove(g); }
      const dx = (e.clientX - g.x0) / cam.s, dy = (e.clientY - g.y0) / cam.s;
      for (const it of g.items) { const n = node(it.id); if (n) { n.x = Math.round(it.x + dx); n.y = Math.round(it.y + dy); } }
      place();
    } else if (g.type === "resize") {
      moved = 99;
      const n = node(g.id);
      if (!n) return;
      n.w = Math.max(140, Math.round(g.w0 + (e.clientX - g.x0) / cam.s));
      els.get(n.id).style.width = n.w + "px";
      place();
    } else if (g.type === "fresize") {
      moved = 99;
      const f = frame(g.id);
      if (!f) return;
      f.w = Math.max(300, Math.round(g.w0 + (e.clientX - g.x0) / cam.s));
      place();
    }
  });
  const up = (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    const g = gesture;
    if (pts.size === 1 && g && g.type === "pinch") {
      const [p] = [...pts.values()];
      gesture = { type: "pan", x: p[0], y: p[1], cx: cam.x, cy: cam.y };
      return;
    }
    if (pts.size) return;
    gesture = null;
    vp.classList.remove("drag");
    if (!g) return;
    if (g.started) return finishMove(g);
    if (g.type === "resize" || g.type === "fresize") { markDirty(); build(); drainRemote(); return; }
    if (e.type === "pointerup" && moved < 5) tap(downT);
  };
  vp.addEventListener("pointerup", up);
  vp.addEventListener("pointercancel", up);

  function tapKey(t) {
    const k = t && t.closest && t.closest("[data-id],[data-edge],.fh h2,.fh p,.fh .no");
    if (!k) return "";
    return k.dataset.id || k.dataset.edge || k.tagName + ":" + (k.closest(".fr") ? k.closest(".fr").dataset.frame : "");
  }
  function tap(t) {
    if (!t || !t.closest) return;
    const now = performance.now(), key = tapKey(t);
    const dbl = !!key && key === lastTap.key && now - lastTap.t < 400;
    lastTap = dbl ? { t: 0, key: "" } : { t: now, key };
    if (editing && !preview) {
      if (connecting) {
        const ne = nodeEl(t);
        if (ne && sel && sel.k === "node" && ne.dataset.id !== sel.id) {
          const id = uid("e"), from = sel.id, to = ne.dataset.id;
          stopConnect();
          mutate(() => { doc.edges.push({ id, from, to, label: "", cls: "" }); sel = { k: "edge", id }; });
        } else stopConnect();
        return;
      }
      if (picking) {
        const ne = nodeEl(t);
        if (ne) pick(ne.dataset.id);
        else stopPick();
        return;
      }
      if (!dbl) return;
      const ne = nodeEl(t);
      if (ne) return startText("node", ne);
      const h = t.closest(".fh h2, .fh p, .fh .no");
      if (h) return startText("frame", h);
      const lb = edgeEl(t);
      if (lb) return editEdgeLabel(lb.dataset.edge);
      const ge = groupEl(t);
      if (ge) return renameGroup(ge.dataset.id);
      return;
    }
    const go = t.closest("[data-go]");
    if (go) return show(frameStep(go.dataset.go));
    const a = t.closest("a[href]");
    if (a && /^https?:\/\//i.test(a.getAttribute("href"))) { window.open(a.href, "_blank", "noopener,noreferrer"); return; }
    const n = nodeEl(t) || groupEl(t);
    if (n && R[n.dataset.id]) return flyTo(fit(pad(R[n.dataset.id], 36), 1.3));
    const fh = t.closest(".fh");
    if (fh && fh.parentElement.dataset.frame) return show(frameStep(fh.parentElement.dataset.frame));
  }

  vp.addEventListener("wheel", (e) => {
    e.preventDefault();
    const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? vp.clientHeight : 1;
    if (e.ctrlKey || e.metaKey) {
      const r = vp.getBoundingClientRect();
      zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * k * 0.01));
    } else {
      cancelAnimationFrame(raf);
      cam.x -= e.deltaX * k;
      cam.y -= e.deltaY * k;
      apply();
    }
  }, { passive: false });

  document.addEventListener("keydown", (e) => {
    if (textEdit || dlg.open || (e.target.closest && e.target.closest("input,textarea,[contenteditable]"))) return;
    const mod = e.metaKey || e.ctrlKey, key = e.key.toLowerCase();
    if (editing && !preview) {
      if (mod && key === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
      if (mod && key === "y") { e.preventDefault(); redo(); return; }
      if ((e.key === "Delete" || e.key === "Backspace") && sel) { e.preventDefault(); del(); return; }
      if (e.key === "Escape") { if (connecting) stopConnect(); else if (picking) stopPick(); else select(null); return; }
      if (e.key === "Enter" && sel && sel.k === "node") { e.preventDefault(); startText("node", els.get(sel.id)); return; }
    }
    if (e.key === "Escape" && preview) { exitPreview(); return; }
    if (mod || e.altKey) return;
    const c = [vp.clientWidth / 2, vp.clientHeight / 2];
    if (e.key === "ArrowRight" || e.key === "PageDown") { e.preventDefault(); show(step + 1); }
    else if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); show(step - 1); }
    else if (e.key === "+" || e.key === "=") zoomAt(c[0], c[1], 1.4, 250);
    else if (e.key === "-") zoomAt(c[0], c[1], 1 / 1.4, 250);
    else if (e.key === "0") show(0);
  });

  // ---------- caption editing ----------
  for (const [id, kind] of [["#capT", "capT"], ["#capText", "capText"]]) {
    $(id).addEventListener("dblclick", (e) => { if (editing && !preview && doc.tour[step]) startText(kind, e.currentTarget); });
  }
  $("#sView").addEventListener("click", () => {
    if (!doc.tour[step]) return;
    const v = currentView();
    mutate(() => { doc.tour[step].view = v; });
    toast("这一步会停在现在这个画面");
  });
  $("#sAdd").addEventListener("click", () => {
    const v = currentView();
    mutate(() => { doc.tour.splice(step + 1, 0, { id: uid("s"), t: "新的一步", text: "双击这里写讲解。", view: v }); });
    show(step + 1, true);
    startText("capT", $("#capT"));
  });
  $("#sDel").addEventListener("click", () => {
    const s = doc.tour[step];
    if (!s || doc.tour.length <= 1) return;
    if (!confirm(`删掉第 ${step + 1} 步「${s.t || ""}」吗？`)) return;
    mutate(() => { doc.tour.splice(step, 1); });
    show(Math.min(step, doc.tour.length - 1), true);
  });
  $("#sUp").addEventListener("click", () => moveStep(-1));
  $("#sDown").addEventListener("click", () => moveStep(1));
  // The name of this step's button in the top bar; empty means no button.
  const chapIn = $("#sChap");
  let chapPre = null, chapChanged = false;
  const chapSet = () => {
    const s = doc.tour[step];
    if (!s || !editing || preview) return;
    const v = chapIn.value.trim().slice(0, 20);
    if (v === (s.chapter || "")) return;
    if (v) s.chapter = v;
    else delete s.chapter;
    chapChanged = true;
    markDirty();
    buildChapters();
  };
  chapIn.addEventListener("focus", () => { seal(); chapPre = JSON.stringify(doc); chapChanged = false; });
  chapIn.addEventListener("input", (e) => { if (!e.isComposing) chapSet(); });
  chapIn.addEventListener("compositionend", chapSet);
  chapIn.addEventListener("blur", () => {
    chapSet();
    if (chapChanged && chapPre) { pushUndo(chapPre); renderCtx(); }
    chapPre = null;
    chapChanged = false;
  });
  chapIn.addEventListener("keydown", (e) => { e.stopPropagation(); if ((e.key === "Enter" && !e.isComposing) || e.key === "Escape") chapIn.blur(); });
  $("#title").addEventListener("dblclick", (e) => { if (editing && !preview) startText("title", e.currentTarget); });

  // ---------- edit mode, sign-in, history ----------
  function openLogin(msg, what) {
    $("#loginTitle").textContent = what || "进入编辑";
    $("#loginGo").textContent = what ? "登录" : "进入编辑";
    $("#nm").value = myName;
    $("#pw").value = "";
    const err = $("#loginErr");
    err.textContent = msg || "";
    err.hidden = !msg;
    dlg.showModal();
    (myName ? $("#pw") : $("#nm")).focus();
  }
  $("#loginForm").addEventListener("submit", async (e) => {
    if (!e.submitter || e.submitter.value !== "go") { afterLogin = null; return; }
    e.preventDefault();
    const pw = $("#pw").value, name = $("#nm").value.trim();
    const err = $("#loginErr");
    if (!pw || !name) { err.textContent = "口令和名字都要填。"; err.hidden = false; return; }
    $("#loginGo").disabled = true;
    let r = null;
    try { r = await api("POST", "/api/login", { password: pw }); } catch {}
    $("#loginGo").disabled = false;
    if (!r || !r.ok) {
      err.textContent = r && r.status === 429 ? "试错太多次了，15 分钟后再试。" : r && r.status === 401 ? "口令不对。" : "连不上服务器，稍后再试。";
      err.hidden = false;
      return;
    }
    token = r.data.token;
    tokenExp = r.data.exp;
    myName = name.slice(0, 40);
    store.setItem("kb.token", token);
    store.setItem("kb.exp", String(tokenExp));
    store.setItem("kb.name", myName);
    dlg.close();
    const next = afterLogin;
    afterLogin = null;
    if (next) next();
  });
  function beginEdit() {
    editing = true;
    session = uid("ss");
    rowAt = 0;
    document.body.classList.add("edit");
    $("#ebar").hidden = false;
    $("#stools").hidden = false;
    editBtn.hidden = true;
    setStatus("已保存");
    setHint();
    renderMeta();
    renderCtx();
    place();
    schedulePoll();
  }
  editBtn.addEventListener("click", () => {
    if (!online) return toast("现在连不上服务器，只能看");
    if (preview) exitPreview();
    if (!token || tokenExp < Date.now() + 60000 || !myName) { afterLogin = beginEdit; openLogin(); return; }
    beginEdit();
  });
  $("#doneBtn").addEventListener("click", async () => {
    if (textEdit) commitText();
    endInline();
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    if (preview) exitPreview();
    stopConnect();
    stopPick();
    if (dirty || saving) {
      setStatus("保存中…");
      for (let i = 0; i < 40 && (dirty || saving); i++) { if (dirty && !saving) await save(); else await new Promise((r) => setTimeout(r, 150)); }
      if (dirty) { toast("还有改动没保存上，先别关页面"); return; }
    }
    editing = false;
    select(null);
    document.body.classList.remove("edit");
    $("#ebar").hidden = true;
    $("#stools").hidden = true;
    $("#hist").hidden = true;
    editBtn.hidden = false;
    setHint();
    renderMeta();
    place();
    schedulePoll();
  });
  $("#addNote").addEventListener("click", () => addNode("note", "<h3>新便签</h3><div>双击这里改文字</div>"));
  $("#addCard").addEventListener("click", () => addNode("", '<h3>新卡片</h3><div class="m">双击这里改文字</div>'));
  $("#addFrame").addEventListener("click", addFrame);
  $("#connect").addEventListener("click", () => (connecting ? stopConnect() : startConnect()));
  $("#undo").addEventListener("click", undo);
  $("#redo").addEventListener("click", redo);
  $("#zin").addEventListener("click", () => zoomAt(vp.clientWidth / 2, vp.clientHeight / 2, 1.4, 250));
  $("#zout").addEventListener("click", () => zoomAt(vp.clientWidth / 2, vp.clientHeight / 2, 1 / 1.4, 250));
  $("#prev").addEventListener("click", () => show(step - 1));
  $("#next").addEventListener("click", () => show(step + 1));

  async function openHistory() {
    const list = $("#histList");
    if (!updEl.hidden) closeUpdates();
    $("#hist").hidden = false;
    list.textContent = "";
    list.append(mk("li", "muted", "加载中…"));
    let r = null;
    try { r = await api("GET", "/api/history", null, true); } catch {}
    list.textContent = "";
    if (!r || !r.ok) { list.append(mk("li", "muted", r && r.status === 401 ? "登录过期了，退出编辑再进来一次。" : "没加载出来，稍后再试。")); return; }
    for (const v of r.data.versions) {
      const li = mk("li"), b = mk("button");
      b.append(mk("div", "when", `${fmt(v.updatedAt)} · ${v.author || "匿名"}`), mk("div", "note", v.note || ""));
      b.addEventListener("click", () => { list.querySelectorAll("button").forEach((x) => x.classList.remove("on")); b.classList.add("on"); previewVersion(v); });
      li.append(b);
      list.append(li);
    }
  }
  async function previewVersion(v) {
    let r = null;
    try { r = await api("GET", "/api/history/" + v.id, null, true); } catch {}
    if (!r || !r.ok || !r.data.doc) { toast("这一版没打开"); return; }
    if (textEdit) commitText();
    endInline();
    stopConnect();
    stopPick();
    sel = null;
    preview = { doc: normalize(r.data.doc), label: `${fmt(v.updatedAt)} · ${v.author || "匿名"}` };
    banner.textContent = "";
    banner.append(mk("span", "", `正在看 ${preview.label} 的版本`), btn("恢复到这一版", restorePreview, "primary"), btn("回到最新", exitPreview));
    banner.hidden = false;
    build();
    renderCtx();
    setHint();
    show(Math.min(step, Math.max(0, preview.doc.tour.length - 1)), true);
  }
  function exitPreview() {
    if (!preview) return;
    preview = null;
    banner.hidden = true;
    document.querySelectorAll("#histList button.on").forEach((x) => x.classList.remove("on"));
    build();
    renderCtx();
    setHint();
    show(Math.min(step, Math.max(0, doc.tour.length - 1)), true);
  }
  function restorePreview() {
    const d = clone(preview.doc), label = preview.label;
    preview = null;
    banner.hidden = true;
    mutate(() => { doc = d; });
    setHint();
    show(Math.min(step, Math.max(0, doc.tour.length - 1)), true);
    toast(`已恢复到 ${label} 的版本；这次恢复本身也会记成一版`);
    $("#hist").hidden = true;
  }
  $("#histBtn").addEventListener("click", () => ($("#hist").hidden ? openHistory() : (($("#hist").hidden = true), exitPreview())));
  $("#histClose").addEventListener("click", () => { $("#hist").hidden = true; exitPreview(); });

  window.addEventListener("beforeunload", (e) => {
    if (dirty || saving || textEdit) { e.preventDefault(); e.returnValue = ""; }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { if (dirty && !saving) save(); }
    else if (ready) { if (!ws) connect(); poll(); }
  });
  window.addEventListener("online", () => { if (ready && !ws) connect(); });

  // ---------- updates and votes ----------
  // The server lists every content change to a card, arrow, frame or tour step as one "update".
  // The proposer counts as the first of three votes; when two more people agree it has passed.
  const U = { list: [], tab: "", on: 0, at: 0, timer: 0, loaded: false, need: 3, drawn: "" };
  const updEl = $("#upd"), updList = $("#updList"), updBtn = $("#updBtn"), updTabs = $("#updTabs");
  const KIND = { node: "卡片", group: "分组", edge: "箭头", frame: "区块", step: "讲解", title: "页面标题" };
  const ACT = { add: "加了", edit: "改了", del: "删了" };
  function plain(html) {
    const t = document.createElement("template");
    t.innerHTML = String(html || "").replace(/<\/(h[1-6]|div|p|li|tr)>|<br\s*\/?>/gi, "$&\n");
    return t.content.textContent.split("\n").map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
  }
  const short = (s, n = 16) => { s = String(s || "").split("\n")[0]; return s.length > n ? s.slice(0, n) + "…" : s; };
  const uKind = (u) => (u.kind === "node" && (u.after || u.before || {}).kind === "group" ? "group" : u.kind);
  function nameOf(id) {
    const n = doc.nodes.find((x) => x.id === id);
    if (n) return short(n.kind === "group" ? n.label : plain(n.html), 12) || "卡片";
    const f = doc.frames.find((x) => x.id === id);
    return f ? short(f.title, 12) || "区块" : "已删除的卡片";
  }
  // What an update's before or after says, as plain text.
  function uText(u, x) {
    if (!x) return "";
    const k = uKind(u), list = (v) => (Array.isArray(v) ? v : []);
    if (k === "node") return plain(x.html);
    if (k === "group") return (x.label || "没有名字") + "：" + (list(x.wrap).map(nameOf).join("、") || "空");
    if (k === "edge") return nameOf(endOf(x.from).id) + " → " + nameOf(endOf(x.to).id) + (x.label ? "：" + x.label : "");
    if (k === "frame") return [[x.no, x.title].filter(Boolean).join(" "), x.sub].filter(Boolean).join("\n");
    if (k === "step") return [x.t, x.text, x.chapter ? "顶部按钮：" + x.chapter : ""].filter(Boolean).join("\n");
    return String(x.title || "");
  }
  function uTitle(u) {
    const k = uKind(u), x = u.after || u.before || {};
    if (k === "title") return "改了页面标题";
    const name = k === "edge" ? uText(u, x).split("：")[0] : short(k === "group" ? x.label : k === "frame" ? x.title : k === "step" ? x.t : plain(x.html));
    return (ACT[u.action] || "改了") + KIND[k] + (name ? `「${name}」` : "");
  }
  const mine = (u) => !!myName && u.author === myName;
  const myVote = (u) => { const v = u.votes.find((v) => v.name === myName); return v ? v.vote : 0; };
  const slotsLeft = (u) => U.need - 1 - u.votes.length;
  const canVote = (u) => u.status === "open" && !mine(u) && (myVote(u) !== 0 || slotsLeft(u) > 0);
  const TABS = [
    ["all", "全部", () => true],
    ["mine", "我提的", mine],
    ["todo", "等我投票", (u) => !!myName && canVote(u) && !myVote(u)],
    ["passed", "已通过", (u) => u.status === "passed"],
  ];
  const tabRows = (id) => U.list.filter(TABS.find((t) => t[0] === id)[2]);
  const signedIn = () => !!token && tokenExp > Date.now() + 60000 && !!myName;

  // Outlines the cards, groups and frames behind the updates in the open list.
  function markUpdates() {
    const marks = new Map();
    if (!updEl.hidden && !preview && U.tab) {
      for (const u of tabRows(U.tab)) {
        const k = uKind(u), key = k === "frame" ? "fr:" + u.target : k === "node" || k === "group" ? u.target : "";
        if (!key || !u.after) continue;
        const c = u.id === U.on ? "upd-on" : u.status === "passed" ? "upd-ok" : mine(u) ? "upd-mine" : "upd-other";
        if (marks.get(key) !== "upd-on" && (c === "upd-on" || !marks.has(key))) marks.set(key, c);
      }
    }
    for (const [k, e] of els) {
      const c = marks.get(k);
      for (const x of ["upd-on", "upd-ok", "upd-mine", "upd-other"]) e.classList.toggle(x, c === x);
    }
  }
  function renderUpdates() {
    const open = U.list.filter((u) => u.status === "open").length;
    updBtn.textContent = open ? `更新 ${open}` : "更新";
    updBtn.classList.toggle("on", !updEl.hidden);
    markUpdates();
    if (updEl.hidden) { U.drawn = ""; return; }
    // Rebuilding the list under the pointer would swallow a click, so only do it when it changed.
    const drawn = JSON.stringify([U.tab, U.on, U.loaded, myName, U.need, U.list]);
    if (drawn === U.drawn) return;
    U.drawn = drawn;
    updTabs.textContent = "";
    for (const [id, label] of TABS) {
      const n = tabRows(id).length, b = mk("button", "btn small" + (U.tab === id ? " on" : ""), n ? `${label} ${n}` : label);
      b.dataset.tab = id;
      b.addEventListener("click", () => { U.tab = id; U.on = 0; renderUpdates(); });
      updTabs.append(b);
    }
    $("#updCopy").hidden = U.tab !== "passed" || !tabRows("passed").length;
    updList.textContent = "";
    if (!U.loaded) { updList.append(mk("li", "muted", "加载中…")); return; }
    if ((U.tab === "mine" || U.tab === "todo") && !myName) {
      const li = mk("li", "muted", "先登录，页面才知道哪些是你提的、哪些等你投票。");
      const d = mk("div");
      d.append(btn("登录", () => { afterLogin = renderUpdates; openLogin("", "登录"); }, "primary"));
      li.append(d);
      updList.append(li);
      return;
    }
    const rows = tabRows(U.tab);
    if (!rows.length) {
      updList.append(mk("li", "muted", { all: "还没有更新。进入编辑后，每改一张卡片就会在这里多一条。", mine: "你还没有提过更新。进入编辑后，每改一张卡片就会在这里多一条。", todo: "没有等你投票的更新。", passed: "还没有通过的更新。" }[U.tab]));
      return;
    }
    for (const u of rows) {
      const li = mk("li", "u" + (u.id === U.on ? " on" : "") + (u.status === "passed" ? " passed" : "") + (mine(u) ? " mine" : ""));
      li.dataset.update = u.id;
      const head = mk("button", "uh");
      head.append(mk("div", "when", uTitle(u)), mk("div", "note", `${u.author}${mine(u) ? "（我）" : ""} 提出 · ${fmt(u.updatedAt)}`));
      head.addEventListener("click", () => focusUpdate(u));
      li.append(head);
      if (u.id === U.on) {
        const d = mk("div", "diff");
        if (u.before) d.append(mk("div", "lbl", "原来"), mk("div", "was", uText(u, u.before) || "（空）"));
        if (u.after) d.append(mk("div", "lbl", u.before ? "现在" : "内容"), mk("div", "now", uText(u, u.after) || "（空）"));
        li.append(d);
      }
      const tally = mk("div", "tally");
      const slots = [{ name: u.author, vote: 1, own: true }, ...u.votes];
      for (let i = 0; i < U.need; i++) {
        const s = slots[i], p = mk("span", "slot" + (s ? (s.vote === 1 ? " yes" : " no") : ""), s ? (s.vote === 1 ? "✓ " : "✕ ") + s.name : "待投");
        if (s) p.title = s.own ? "提出的人算一票同意" : s.vote === 1 ? "同意" : "不同意";
        tally.append(p);
      }
      li.append(tally);
      const act = mk("div", "acts");
      const yes = 1 + u.votes.filter((v) => v.vote === 1).length, no = u.votes.length + 1 - yes;
      if (u.status === "passed") act.append(mk("span", "ok", `${U.need} 票同意，${fmt(u.passedAt)} 通过`));
      else {
        act.append(mk("span", "muted", no ? `${no} 人不同意，改票后才能通过` : `还差 ${U.need - yes} 票同意`));
        if (mine(u)) act.append(btn("撤回", () => withdraw(u), "", "不再征求投票；画布上的内容不会变"));
        else if (canVote(u) || (!myName && slotsLeft(u) > 0)) {
          const v = myName ? myVote(u) : 0;
          act.append(
            btn("同意", () => vote(u, v === 1 ? 0 : 1), v === 1 ? "on" : "", v === 1 ? "再点一下收回这一票" : ""),
            btn("不同意", () => vote(u, v === -1 ? 0 : -1), v === -1 ? "on" : "", v === -1 ? "再点一下收回这一票" : ""),
          );
        }
      }
      li.append(act);
      updList.append(li);
    }
  }
  // Shows what one update changed and moves the canvas to it.
  function focusUpdate(u) {
    U.on = U.on === u.id ? 0 : u.id;
    renderUpdates();
    if (!U.on || preview) return;
    const k = uKind(u), x = u.after || u.before || {};
    if (k === "title") return;
    if (k === "step") { const i = doc.tour.findIndex((s) => s.id === u.target); if (i >= 0) show(i); return; }
    const ids = (k === "edge" ? [endOf(x.from).id, endOf(x.to).id] : [u.target]).filter((id) => R[id]);
    if (!ids.length) { toast("这一项已经不在画布上了，原来的内容在右边"); return; }
    // Fit into the part of the canvas the panel does not cover.
    const r = pad(union(ids), 70), h = vp.clientHeight, side = vp.clientWidth > 760 ? updEl.offsetWidth : 0, w = vp.clientWidth - side;
    const s = clampS(Math.min((w - 36) / Math.max(1, r.w), (h - 36) / Math.max(1, r.h), 1.1));
    flyTo({ s, x: w / 2 - (r.x + r.w / 2) * s, y: h / 2 - (r.y + r.h / 2) * s }, 600);
  }
  async function loadUpdates() {
    clearTimeout(U.timer);
    U.timer = 0;
    U.at = Date.now();
    let r = null;
    try { r = await api("GET", "/api/updates"); } catch {}
    if (!r || !r.ok || !Array.isArray(r.data.updates)) { if (!U.loaded && !updEl.hidden) { U.drawn = ""; updList.textContent = ""; updList.append(mk("li", "muted", "没加载出来，稍后再试。")); } return; }
    const was = new Map(U.list.map((u) => [u.id, u.status]));
    U.need = r.data.need || 3;
    U.list = r.data.updates.filter((u) => u && Array.isArray(u.votes));
    if (U.loaded) for (const u of U.list) if (u.status === "passed" && was.get(u.id) === "open" && mine(u)) toast(`你提的「${uTitle(u)}」拿到 ${U.need} 票同意，通过了`);
    U.loaded = true;
    if (!U.list.some((u) => u.id === U.on)) U.on = 0;
    renderUpdates();
  }
  // Refresh after a change somewhere: quickly while the panel is open, lazily while it is closed.
  function updSoon() {
    if (U.timer) return;
    U.timer = setTimeout(loadUpdates, Math.max(250, U.at + (updEl.hidden ? 20000 : 2000) - Date.now()));
  }
  function openUpdates() {
    $("#hist").hidden = true;
    exitPreview();
    updEl.hidden = false;
    if (!U.tab) U.tab = myName && U.list.some(mine) ? "mine" : "all";
    renderUpdates();
    loadUpdates();
  }
  function closeUpdates() {
    updEl.hidden = true;
    U.on = 0;
    renderUpdates();
  }
  async function vote(u, v) {
    if (!signedIn()) {
      afterLogin = () => { renderUpdates(); if (mine(u)) toast("这条是你自己提的，已经算一票同意"); else vote(u, v); };
      openLogin("", "登录后投票");
      return;
    }
    let r = null;
    try { r = await api("POST", `/api/updates/${u.id}/vote`, { name: myName, vote: v }, true); } catch {}
    if (r && r.status === 401) {
      token = "";
      store.removeItem("kb.token");
      afterLogin = () => vote(u, v);
      openLogin("口令换过了，或者登录过期了。", "登录后投票");
      return;
    }
    const err = r && r.data && r.data.error;
    if (!r || !r.ok) toast(err === "full" ? `这条更新的 ${U.need} 票已经投满了` : err === "closed" ? "这条更新已经通过了，票不能再改" : err === "own" ? "这条是你自己提的，已经算一票同意" : err === "not found" ? "这条更新已经撤回了" : "没投上，稍后再试");
    else if (r.data.passed) toast(`${U.need} 票同意，这条更新通过了`);
    loadUpdates();
  }
  async function withdraw(u) {
    if (!confirm("撤回这条更新？画布上的内容不会变，只是不再征求投票。")) return;
    if (!signedIn()) { afterLogin = () => withdraw(u); openLogin("", "登录"); return; }
    let r = null;
    try { r = await api("POST", `/api/updates/${u.id}/withdraw`, { name: myName }, true); } catch {}
    if (!r || !r.ok) toast("没撤回成功：它可能已经通过了，或者不是你提的");
    loadUpdates();
  }
  function copyPassed() {
    const rows = tabRows("passed");
    const text = rows.map((u) => {
      const body = uText(u, u.after || u.before).split("\n").filter(Boolean).map((s) => "  " + s).join("\n");
      return `- ${uTitle(u)}（${u.author} 提出，${u.votes.map((v) => v.name).join("、")} 同意，${fmt(u.passedAt)} 通过）` + (body ? "\n" + body : "");
    }).join("\n");
    const done = () => toast(`已复制 ${rows.length} 条通过的更新`), fail = () => toast("没复制成功，可以直接选中右边的文字复制");
    try { navigator.clipboard.writeText(text).then(done, fail); } catch { fail(); }
  }
  updBtn.addEventListener("click", () => (updEl.hidden ? openUpdates() : closeUpdates()));
  $("#updClose").addEventListener("click", closeUpdates);
  $("#updCopy").addEventListener("click", copyPassed);

  // ---------- start ----------
  function normalize(d) {
    if (!d || typeof d !== "object") d = {};
    for (const k of ["frames", "nodes", "edges", "tour"]) if (!Array.isArray(d[k])) d[k] = [];
    d.frames = d.frames.filter((f) => f && okId(f.id));
    d.nodes = d.nodes.filter((n) => n && okId(n.id));
    d.edges = d.edges.filter((e) => e && okId(e.id));
    d.tour = d.tour.filter((s) => s && okId(s.id));
    return d;
  }
  async function init() {
    let s = null;
    try { const r = await api("GET", "/api/doc"); if (r.ok) s = r.data; } catch {}
    online = !!s;
    if (s && s.doc) {
      doc = s.doc;
      rev = s.rev;
      lastAuthor = s.author || "";
      lastAt = s.updatedAt || 0;
    } else {
      doc = await (await fetch("/default-doc.json")).json();
      rev = s ? s.rev : 0;
    }
    doc = normalize(doc);
    base = clone(doc);
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    build();
    const h = parseInt(location.hash.slice(1), 10);
    step = h > 0 ? h - 1 : 0;
    show(step, true);
    ready = true;
    setHint();
    renderMeta();
    if (!online) editBtn.disabled = true;
    new ResizeObserver(() => { if (ready && !editing) show(step, true); }).observe(vp);
    window.addEventListener("hashchange", () => {
      const n = parseInt(location.hash.slice(1), 10);
      if (n > 0 && n - 1 !== step) show(n - 1);
    });
    connect();
    schedulePoll();
    loadUpdates();
  }
  init();
})();
