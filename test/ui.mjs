// End-to-end check of the canvas against a running `wrangler dev` (default http://127.0.0.1:8787).
// Usage: node test/ui.mjs [base url] [password]
import puppeteer from "puppeteer-core";
import { mkdirSync } from "node:fs";

const BASE = process.argv[2] || "http://127.0.0.1:8787";
const PW = process.argv[3] || "test-pass-123";
const SHOTS = new URL("./shots/", import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });

const results = [];
const check = (name, ok, extra = "") => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let last = "start";
const mark = (s) => { last = s; console.log(`  ..  ${s}`); };
setTimeout(() => { console.log(`TIMEOUT after 400 s, last step: ${last}`); process.exit(2); }, 400000);

const browser = await puppeteer.launch({
  executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
  args: ["--no-first-run", "--no-default-browser-check"],
});
const errors = [];
async function open(width = 1440, height = 900, dark = false, ctx = null) {
  const page = await (ctx || browser).newPage();
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }]);
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
  page.on("dialog", (d) => d.accept());
  await page.goto(BASE + "/", { waitUntil: "networkidle0" });
  await page.waitForFunction(() => document.querySelectorAll(".n[data-id]").length > 40);
  await sleep(300);
  return page;
}
const serverDoc = async () => (await (await fetch(BASE + "/api/doc")).json()).doc;
async function center(page, sel) {
  const r = await page.$eval(sel, (e) => { const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width, h: b.height }; });
  return r;
}
async function waitSaved(page) {
  await page.waitForFunction(() => document.querySelector("#status").textContent === "已保存", { timeout: 15000 });
}
async function login(page, name) {
  await page.click("#editBtn");
  await page.waitForSelector("dialog[open]");
  await page.$eval("#nm", (e) => (e.value = ""));
  await page.type("#nm", name);
  await page.type("#pw", PW);
  await page.click("#loginGo");
  await page.waitForFunction(() => !document.querySelector("#ebar").hidden, { timeout: 10000 });
}

// ---- view mode ----
const page = await open();
await page.screenshot({ path: SHOTS + "01-overview.png" });
check("overview caption", (await page.$eval("#capT", (e) => e.textContent)) === "全貌");
check("chapter buttons", (await page.$$eval("#chapters .btn", (b) => b.map((x) => x.textContent))).join("|") === "全貌|① 结构|② 流程|③ 列|④ 自动推进|⑤ 外围");
await page.click("#next");
await sleep(1000);
check("step 2 caption", (await page.$eval("#capT", (e) => e.textContent)) === "① 需求");
check("hash follows step", page.url().endsWith("#2"));
await page.screenshot({ path: SHOTS + "02-step2.png" });
await page.click('#chapters .btn:nth-child(3)');
await sleep(1000);
await page.screenshot({ path: SHOTS + "03-flow.png" });
const dark = await open(1280, 800, true);
await dark.click('#chapters .btn:nth-child(4)');
await sleep(1000);
await dark.screenshot({ path: SHOTS + "04-columns-dark.png" });
const phone = await open(390, 780);
await phone.screenshot({ path: SHOTS + "05-phone.png" });
await phone.close();
check("edit bar hidden in view mode", await page.$eval("#ebar", (e) => e.hidden));
await page.evaluate(() => { location.hash = "#10"; });
await sleep(1100);
check("changing #N jumps to step N", (await page.$eval("#capNo", (e) => e.textContent)).startsWith("10 / "));

// ---- edit mode ----
mark("edit mode: reload page");
await page.bringToFront();
await page.goto("about:blank");
await page.goto(BASE + "/#2", { waitUntil: "networkidle0" });
await page.waitForFunction(() => document.querySelectorAll(".n[data-id]").length > 40);
await sleep(500);
mark("login 甲");
await login(page, "测试员甲");
check("edit bar shown after login", !(await page.$eval("#ebar", (e) => e.hidden)));

mark("text edit req");
let c = await center(page, '.n[data-id="req"]');
await page.mouse.click(c.x, c.y);
check("click selects card", await page.$eval('.n[data-id="req"]', (e) => e.classList.contains("sel")));
await page.mouse.click(c.x, c.y);
await page.waitForFunction(() => document.querySelector('.n[data-id="req"]').isContentEditable);
await page.keyboard.type("（已改）");
await page.keyboard.press("Escape");
await waitSaved(page);
let d = await serverDoc();
check("text edit saved", d.nodes.find((n) => n.id === "req").html.includes("（已改）"));

mark("drag t4");
await page.click('#chapters .btn:nth-child(2)');
await sleep(1000);
const before = (await serverDoc()).nodes.find((n) => n.id === "t4");
c = await center(page, '.n[data-id="t4"]');
await page.mouse.move(c.x, c.y);
await page.mouse.down();
for (let i = 1; i <= 10; i++) await page.mouse.move(c.x + i * 6, c.y + i * 3);
await page.mouse.up();
await waitSaved(page);
d = await serverDoc();
const after = d.nodes.find((n) => n.id === "t4");
check("drag moved card", after.x > before.x && typeof after.y === "number", `x ${before.x} → ${after.x}, y → ${after.y}, frame ${after.f}`);
check("dragged card stayed in its frame", after.f === "f1");

mark("add note");
await page.click("#addNote");
await page.waitForFunction(() => document.querySelector(".n.note.editing"));
await page.keyboard.type("测试便签");
await page.keyboard.press("Escape");
await waitSaved(page);
d = await serverDoc();
const note = d.nodes.find((n) => n.cls === "note");
check("note saved", !!note && note.html.includes("测试便签"), note ? `in frame ${note.f}` : "");
await page.screenshot({ path: SHOTS + "06-edit-note.png" });

mark("connect");
await page.click("#connect");
c = await center(page, '.n[data-id="t1"]');
await page.mouse.click(c.x, c.y);
await waitSaved(page);
d = await serverDoc();
const edge = d.edges.find((e) => e.from === note.id && e.to === "t1");
check("connect made an arrow", !!edge);
check("new arrow is selected", await page.$$eval("path.e.sel", (p) => p.length === 1));
await page.screenshot({ path: SHOTS + "07-connected.png" });

// delete arrow, then undo
await page.keyboard.press("Delete");
await waitSaved(page);
d = await serverDoc();
check("delete removed arrow", !d.edges.some((e) => e.id === edge.id));
await page.keyboard.down("Meta");
await page.keyboard.press("z");
await page.keyboard.up("Meta");
await waitSaved(page);
d = await serverDoc();
check("undo brought arrow back", d.edges.some((e) => e.id === edge.id));

mark("frame title");
c = await center(page, '.fr[data-frame="f1"] h2');
await page.mouse.click(c.x, c.y);
await page.mouse.click(c.x, c.y);
await page.waitForFunction(() => document.querySelector('.fr[data-frame="f1"] h2').isContentEditable);
await page.keyboard.type("！");
await page.keyboard.press("Enter");
await waitSaved(page);
d = await serverDoc();
check("frame title edit saved", d.frames[0].title.endsWith("！"), d.frames[0].title);

mark("caption");
await page.click("#capText", { count: 2 });
await page.waitForFunction(() => document.querySelector("#capText").isContentEditable);
await page.keyboard.type("（讲解改过）");
await page.keyboard.press("Enter");
await waitSaved(page);
d = await serverDoc();
check("caption edit saved", d.tour[1].text.endsWith("（讲解改过）"));

// ---- everything on the page can be edited ----
const ctxBtn = async (pg, text) => {
  const ok = await pg.evaluate((t) => { const b = [...document.querySelectorAll("#ctx button")].find((x) => x.textContent.startsWith(t)); if (b) b.click(); return !!b; }, text);
  if (!ok) throw new Error("no toolbar button: " + text);
};
const undoKey = async (pg) => { await pg.keyboard.down("Meta"); await pg.keyboard.press("z"); await pg.keyboard.up("Meta"); };

mark("page title");
await page.click("#title", { count: 2 });
await page.waitForFunction(() => document.querySelector("#title").isContentEditable);
await page.keyboard.type("（团队版）");
await page.keyboard.press("Enter");
await waitSaved(page);
d = await serverDoc();
check("page title edit saved", (d.title || "").endsWith("（团队版）"), d.title);

mark("frame number and colour");
c = await center(page, '.fr[data-frame="f1"] .no');
await page.mouse.click(c.x, c.y);
check("clicking a frame header selects the frame", await page.$eval('.fr[data-frame="f1"]', (e) => e.classList.contains("sel")));
await page.mouse.click(c.x, c.y);
await page.waitForFunction(() => document.querySelector('.fr[data-frame="f1"] .no').isContentEditable);
await page.keyboard.type("A");
await page.keyboard.press("Enter");
await page.click('#ctx .sw[aria-label="青色"]');
await waitSaved(page);
d = await serverDoc();
check("frame number edit saved", d.frames.find((f) => f.id === "f1").no === "1A", d.frames.find((f) => f.id === "f1").no);
check("frame colour saved", d.frames.find((f) => f.id === "f1").c.includes("chart-6"));

mark("add and delete a frame");
await page.click("#addFrame");
await page.waitForFunction(() => { const e = document.activeElement; return e && e.tagName === "H2" && e.isContentEditable; });
await page.keyboard.type("测试区块");
await page.keyboard.press("Enter");
await waitSaved(page);
d = await serverDoc();
const nf = d.frames.find((f) => f.title === "测试区块");
check("new frame saved", d.frames.length === 6 && !!nf, d.frames.map((f) => f.title).join("|"));
await page.keyboard.press("Delete");
await waitSaved(page);
check("empty frame deleted", (await serverDoc()).frames.length === 5);
await undoKey(page);
await waitSaved(page);
check("undo brought the frame back", (await serverDoc()).frames.some((f) => f.id === nf.id));
await page.screenshot({ path: SHOTS + "09-new-frame.png" });
c = await center(page, `.fr[data-frame="${nf.id}"] h2`);
await page.mouse.click(c.x, c.y);
await ctxBtn(page, "删除区块");
await waitSaved(page);

mark("group");
await page.click('#chapters .btn:nth-child(2)');
await sleep(1000);
c = await center(page, '.n[data-id="t1"]');
await page.mouse.click(c.x, c.y);
await ctxBtn(page, "圈成分组");
c = await center(page, '.n[data-id="t3"]'); // t2 sits below the fold at this step
await page.mouse.click(c.x, c.y);
await page.keyboard.press("Escape");
await ctxBtn(page, "改名");
await page.waitForSelector("input.inl");
await page.keyboard.type("测试组");
await page.keyboard.press("Enter");
await waitSaved(page);
d = await serverDoc();
const grp = d.nodes.find((n) => n.kind === "group" && n.label === "测试组");
check("new group wraps both cards", !!grp && grp.wrap.join() === "t1,t3", grp ? grp.wrap.join() : "no group");
await page.screenshot({ path: SHOTS + "10-group.png" });
await ctxBtn(page, "拆掉分组");
await waitSaved(page);
check("group removed, cards kept", await (async () => { const x = await serverDoc(); return !x.nodes.some((n) => n.id === grp.id) && x.nodes.some((n) => n.id === "t1"); })());

mark("arrow label");
const mid = await page.evaluate((id) => {
  const h = document.querySelector(`path.hit[data-edge="${id}"]`), q = h.getPointAtLength(h.getTotalLength() / 2), m = h.getScreenCTM();
  return { x: q.x * m.a + m.e, y: q.y * m.d + m.f };
}, edge.id);
await page.mouse.click(mid.x, mid.y);
check("click selects arrow", await page.$$eval("path.e.sel", (x) => x.length === 1));
await ctxBtn(page, "文字");
await page.waitForSelector("input.inl");
await page.keyboard.type("走这边");
await page.keyboard.press("Enter");
await ctxBtn(page, "终点：");
await waitSaved(page);
d = await serverDoc();
const e2 = d.edges.find((e) => e.id === edge.id);
check("arrow label typed in place", e2.label === "走这边", e2.label);
check("arrow end side changed", e2.to === "t1.t", e2.to);
await page.keyboard.press("Escape");

mark("tour order and top button name");
const order0 = (await serverDoc()).tour.map((x) => x.id);
await page.click("#sDown");
await waitSaved(page);
d = await serverDoc();
check("step moved later", d.tour[2].id === order0[1] && d.tour[1].id === order0[2] && (await page.$eval("#capNo", (e) => e.textContent)).startsWith("3 / "));
await page.click("#sUp");
await waitSaved(page);
check("step moved back", (await serverDoc()).tour.map((x) => x.id).join() === order0.join());
await page.click("#sChap");
await page.keyboard.press("End");
await page.keyboard.type("改");
await page.waitForFunction(() => [...document.querySelectorAll("#chapters .btn")].some((b) => b.textContent === "① 结构改"));
await waitSaved(page);
check("top button name saved while typing", (await serverDoc()).tour[1].chapter === "① 结构改");
await page.keyboard.press("Backspace");
await page.keyboard.press("Enter");
await waitSaved(page);
check("top button name restored", (await serverDoc()).tour[1].chapter === "① 结构");

// ---- two editors at once ----
mark("open second editor");
const other = await open(1440, 900, false, await browser.createBrowserContext());
await other.goto(BASE + "/#2", { waitUntil: "networkidle0" });
await other.waitForFunction(() => document.querySelectorAll(".n[data-id]").length > 40);
await sleep(400);
await login(other, "测试员乙");
const reader = await open(1440, 900, false, await browser.createBrowserContext());
await reader.goto(BASE + "/#2", { waitUntil: "networkidle0" });
await reader.waitForFunction(() => document.querySelectorAll(".n[data-id]").length > 40);
for (const p of [page, other, reader]) await p.emulateFocusedPage(true);
await page.bringToFront();
await page.click('#chapters .btn:nth-child(2)');
await other.bringToFront();
await other.click('#chapters .btn:nth-child(2)');
await sleep(1000);
const openText = async (p, id) => {
  await p.bringToFront();
  const q = await center(p, `.n[data-id="${id}"]`);
  await p.mouse.click(q.x, q.y);
  await p.mouse.click(q.x, q.y);
  await p.waitForFunction((i) => document.querySelector(`.n[data-id="${i}"]`).isContentEditable, {}, id);
};
const sees = (p, id, txt) => p.waitForFunction((i, t) => document.querySelector(`.n[data-id="${i}"]`).textContent.includes(t), { timeout: 6000 }, id, txt).then(() => true, () => false);
const typing = (p, id) => p.$eval(`.n[data-id="${id}"]`, (e) => e.isContentEditable);

mark("live typing 甲 → 乙, reader");
await openText(page, "t1");
await page.keyboard.type("甲改的");
const t0 = Date.now();
check("other editor sees the text while it is still being typed", (await sees(other, "t1", "甲改的")) && (await typing(page, "t1")), `${Date.now() - t0} ms`);
check("reader sees it without reloading", await sees(reader, "t1", "甲改的"));
check("reader is told how many people are here", /\d 人在线/.test(await reader.$eval("#meta", (e) => e.textContent)), await reader.$eval("#meta", (e) => e.textContent));
mark("live typing 乙 → 甲");
await openText(other, "t3");
await other.keyboard.type("乙改的");
check("first editor sees the other's text and keeps typing", (await sees(page, "t3", "乙改的")) && (await typing(page, "t1")));
await page.bringToFront();
await page.keyboard.type("甲再改");
await page.keyboard.press("Escape");
await other.bringToFront();
await other.keyboard.press("Escape");
await Promise.all([waitSaved(page), waitSaved(other)]);
await sleep(1500);
await Promise.all([waitSaved(page), waitSaved(other)]);
d = await serverDoc();
const t1 = d.nodes.find((n) => n.id === "t1").html, t3 = d.nodes.find((n) => n.id === "t3").html;
check("concurrent edits both kept", t1.includes("甲改的") && t1.includes("甲再改") && t3.includes("乙改的"), `t1 ${t1.includes("甲改的")}/${t1.includes("甲再改")}, t3 ${t3.includes("乙改的")}`);
check("reader ends up with both", (await sees(reader, "t1", "甲再改")) && (await sees(reader, "t3", "乙改的")));
mark("undo after someone else's edit");
await page.bringToFront();
await undoKey(page);
await waitSaved(page);
d = await serverDoc();
check("undo takes back only my own edit", !d.nodes.find((n) => n.id === "t1").html.includes("甲改的") && d.nodes.find((n) => n.id === "t3").html.includes("乙改的"));
const hist = await (await fetch(BASE + "/api/history", { headers: { authorization: "Bearer " + (await page.evaluate(() => localStorage.getItem("kb.token"))) } })).json();
check("typing does not flood the history", hist.versions.length <= 3, `${hist.versions.length} rows`);

// ---- updates and votes ----
mark("updates: what the server recorded");
const jget = async (path) => (await fetch(BASE + path)).json();
const tokA = await page.evaluate(() => localStorage.getItem("kb.token"));
const send = async (method, path, body, auth = true) => {
  const r = await fetch(BASE + path, { method, headers: { "content-type": "application/json", ...(auth ? { authorization: "Bearer " + tokA } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, data: await r.json() };
};
const putDoc = async (name, change) => {
  const cur = await jget("/api/doc");
  change(cur.doc);
  return send("PUT", "/api/doc", { base: cur.rev, doc: cur.doc, session: "api-" + name, fresh: true, name });
};
const ups = async () => (await jget("/api/updates")).updates;
const voteApi = (id, name, vote) => send("POST", `/api/updates/${id}/vote`, { name, vote });
const li = (id) => `#updList li[data-update="${id}"]`;
const actBtn = (pg, id, text) => pg.evaluate((i, t) => { const b = [...document.querySelectorAll(`#updList li[data-update="${i}"] .acts button`)].find((x) => x.textContent === t); if (b) b.click(); return !!b; }, id, text);
const slot = (pg, id, txt) => pg.waitForFunction((i, t) => [...document.querySelectorAll(`#updList li[data-update="${i}"] .slot`)].some((s) => s.textContent === t), { timeout: 8000, polling: 300 }, id, txt).then(() => true, () => false);
// The list redraws when fresh data arrives, which can replace a button between puppeteer finding
// it and clicking it ("Node is either not clickable"). Finding and clicking inside the page cannot.
const press = (pg, sel) => pg.$eval(sel, (b) => b.click());
const appears = (pg, sel) => pg.waitForSelector(sel, { timeout: 8000 }).then(() => true, () => false);

let us = await ups();
const isOpen = (u) => u.status === "open";
const u3 = us.find((u) => u.kind === "node" && u.target === "t3" && u.author === "测试员乙" && isOpen(u));
check("someone's edit to a card is listed as one update", !!u3 && u3.action === "edit" && u3.after.html.includes("乙改的") && !u3.before.html.includes("乙改的"), u3 ? u3.action : `none of ${us.length}`);
check("a person has one open update per item, however many saves", new Set(us.filter(isOpen).map((u) => [u.author, u.kind, u.target].join())).size === us.filter(isOpen).length);

mark("updates: a reader looks");
await reader.bringToFront();
await reader.click("#updBtn");
check("a reader can open the list without signing in", await appears(reader, li(u3.id)));

mark("updates: mine in one click");
await page.bringToFront();
await page.click("#updBtn");
await page.waitForSelector("#updList li.u");
const tabOn = await page.$eval("#updTabs .btn.on", (e) => e.dataset.tab);
const who = await page.$$eval("#updList li.u .note", (n) => n.map((x) => x.textContent));
check("one click shows the updates I proposed", tabOn === "mine" && who.length > 0 && who.every((t) => t.startsWith("测试员甲（我）")), `${tabOn}, ${who.length} rows`);
check("the cards I changed are outlined on the canvas", (await page.$$(".upd-mine")).length > 0);
await press(page, '#updTabs [data-tab="all"]');
// The panel first shows the list it already had; 测试员乙's update arrives with the fresh load.
await page.waitForSelector(li(u3.id) + " .uh");
await press(page, li(u3.id) + " .uh");
await page.waitForSelector(li(u3.id) + " .diff");
check("opening an update shows before and after, and marks the card",
  (await page.$eval(li(u3.id) + " .now", (e) => e.textContent)).includes("乙改的") && !(await page.$eval(li(u3.id) + " .was", (e) => e.textContent)).includes("乙改的") &&
  (await page.$eval('.n[data-id="t3"]', (e) => e.classList.contains("upd-on"))));
await sleep(800);
const t3box = await center(page, '.n[data-id="t3"]');
check("the canvas moved to the card, clear of the panel", t3box.x > 0 && t3box.x + t3box.w / 2 < 1440 - 360 && t3box.y > 0 && t3box.y < 900, `${Math.round(t3box.x)},${Math.round(t3box.y)}`);
await page.screenshot({ path: SHOTS + "11-updates.png" });

mark("updates: voting");
await other.bringToFront();
await other.click("#updBtn");
await other.waitForSelector(li(u3.id));
check("the proposer gets no vote buttons, only 撤回", !(await actBtn(other, u3.id, "同意")) && (await other.$$eval(li(u3.id) + " .acts button", (b) => b.map((x) => x.textContent).join())) === "撤回");
await page.bringToFront();
await actBtn(page, u3.id, "同意");
check("my vote takes the second of three places", (await slot(page, u3.id, "✓ 测试员乙")) && (await slot(page, u3.id, "✓ 测试员甲")));
check("the proposer sees the vote arrive without reloading", await slot(other, u3.id, "✓ 测试员甲"));
check("voting needs sign-in", (await send("POST", `/api/updates/${u3.id}/vote`, { name: "路人", vote: 1 }, false)).status === 401);
check("the proposer cannot add a vote of their own", (await voteApi(u3.id, "测试员乙", 1)).status === 400);
let vr = await voteApi(u3.id, "测试员丙", -1);
let cur3 = (await ups()).find((u) => u.id === u3.id);
check("a vote against keeps the update open", vr.status === 200 && vr.data.passed === false && cur3.status === "open" && cur3.votes.length === 2);
vr = await voteApi(u3.id, "测试员丁", 1);
check("there is no fourth vote", vr.status === 409 && vr.data.error === "full");
vr = await voteApi(u3.id, "测试员丙", 1);
cur3 = (await ups()).find((u) => u.id === u3.id);
check("a changed vote counts: three in favour passes the update", vr.data.passed === true && cur3.status === "passed" && cur3.passedAt > 0);
check("a passed update is final", (await voteApi(u3.id, "测试员丙", -1)).status === 409);
check("the proposer is told it passed", await other.waitForFunction(() => /通过了/.test(document.querySelector("#toast").textContent), { timeout: 8000, polling: 300 }).then(() => true, () => false));
await press(page, '#updTabs [data-tab="passed"]');
check("it is kept under 已通过", (await appears(page, li(u3.id) + ".passed")) && (await page.$eval(li(u3.id) + " .acts", (e) => e.textContent)).includes("3 票同意"));
await page.screenshot({ path: SHOTS + "12-passed.png" });
await page.click("#updClose");
check("closing the panel removes the outlines", (await page.$$(".upd-mine, .upd-other, .upd-on, .upd-ok")).length === 0);

mark("updates: a new one, live");
await reader.bringToFront();
await press(reader, '#updTabs [data-tab="all"]');
await page.bringToFront();
await page.click('#chapters .btn:nth-child(2)');
await sleep(1000);
await openText(page, "t4");
await page.keyboard.type("投票测试");
await page.keyboard.press("Escape");
await waitSaved(page);
let u4 = (await ups()).find((u) => u.target === "t4" && u.author === "测试员甲" && isOpen(u));
check("editing a card makes an update", !!u4 && u4.after.html.includes("投票测试"));
check("it shows up in an open list without reloading", await appears(reader, li(u4.id)));
mark("updates: sign in to vote");
await reader.bringToFront();
await actBtn(reader, u4.id, "同意");
await reader.waitForSelector("dialog[open]");
check("voting from a reader asks to sign in first", (await reader.$eval("#loginTitle", (e) => e.textContent)) === "登录后投票");
await reader.type("#nm", "测试员丙");
await reader.type("#pw", PW);
await reader.click("#loginGo");
check("after signing in the vote is cast, without entering edit mode", (await slot(reader, u4.id, "✓ 测试员丙")) && (await reader.$eval("#ebar", (e) => e.hidden)));
mark("updates: editing again");
await page.bringToFront();
await openText(page, "t4");
await page.keyboard.type("再改");
await page.keyboard.press("Escape");
await waitSaved(page);
let again = (await ups()).find((u) => u.target === "t4" && u.author === "测试员甲" && isOpen(u));
check("editing again changes the same update and clears votes on the old text", !!again && again.id === u4.id && again.votes.length === 0 && again.after.html.includes("再改"), again ? `${again.id}/${u4.id}, ${again.votes.length} votes` : "gone");
await undoKey(page);
await waitSaved(page);
await undoKey(page);
await waitSaved(page);
check("putting the text back removes the update", !(await ups()).some((u) => u.id === u4.id), (await serverDoc()).nodes.find((n) => n.id === "t4").html.slice(0, 80));

mark("updates: layout, cascade, withdraw");
const count0 = (await ups()).length;
let pr = await putDoc("测试员丁", (d) => { d.nodes.find((n) => n.id === "t2").x += 40; d.frames[0].c = "var(--chart-3,#2f9e44)"; d.frames[0].w += 10; });
check("moving, resizing and recolouring are not updates", pr.status === 200 && pr.data.upd === false && (await ups()).length === count0, `status ${pr.status}`);
const endId = (s) => String(s).split("@")[0].replace(/\.[tblr]$/, "");
let victim = "";
pr = await putDoc("测试员丁", (d) => {
  const keep = new Set(["req", "t1", "t2", "t3", "t4"]);
  victim = d.edges.map((e) => endId(e.from)).find((id) => !keep.has(id) && d.nodes.some((n) => n.id === id && n.kind !== "group"));
  d.nodes = d.nodes.filter((n) => n.id !== victim);
  d.edges = d.edges.filter((e) => endId(e.from) !== victim && endId(e.to) !== victim);
  for (const g of d.nodes) if (g.wrap) g.wrap = g.wrap.filter((id) => id !== victim);
  for (const s of d.tour) if (s.ids) s.ids = s.ids.filter((id) => id !== victim);
});
const byD = (await ups()).filter((u) => u.author === "测试员丁");
check("deleting a card is one update; its arrows, group and tour steps are not counted", pr.data.upd === true && byD.length === 1 && byD[0].action === "del" && byD[0].target === victim, byD.map((u) => u.kind + ":" + u.action).join());
check("only the proposer can withdraw", (await send("POST", `/api/updates/${byD[0].id}/withdraw`, { name: "测试员甲" })).status === 409);
check("a withdrawn update leaves the list", (await send("POST", `/api/updates/${byD[0].id}/withdraw`, { name: "测试员丁" })).status === 200 && !(await ups()).some((u) => u.id === byD[0].id));
await sleep(1500);
await page.bringToFront();
await reader.close();
await other.close();

// ---- history ----
mark("history");
await page.bringToFront();
await page.click("#histBtn");
await page.waitForFunction(() => document.querySelectorAll("#histList button").length >= 2, { timeout: 10000 });
const rows = await page.$$eval("#histList button", (b) => b.map((x) => x.innerText.replace(/\n/g, " / ")));
console.log("      history:", rows.slice(0, 4).join("  |  "));
await page.click("#histList li:last-child button");
await page.waitForFunction(() => !document.querySelector("#banner").hidden);
check("old version preview hides the new note", !(await page.$(".n.note")));
await page.screenshot({ path: SHOTS + "08-history-preview.png" });
await page.click("#histClose");
check("back to latest shows the note again", !!(await page.$(".n.note")));
await page.click("#doneBtn");
await page.waitForFunction(() => document.querySelector("#ebar").hidden);
check("exit edit", true);

// Before the hostile document, the only acceptable console error is the 409 from the deliberate conflict.
const unexpected = (list) => list.filter((m) => !/status of 409 \(Conflict\)/.test(m));
check("no page errors before the hostile doc", unexpected(errors).length === 0, unexpected(errors).slice(0, 3).join(" | "));
errors.length = 0;
// ---- sanitizer ----
mark("sanitizer");
const tok = await page.evaluate(() => localStorage.getItem("kb.token"));
const cur = await (await fetch(BASE + "/api/doc")).json();
cur.doc.nodes.find((n) => n.id === "req").html =
  '<h3 onclick="window.__a=1">坏东西</h3><img src=x onerror="window.__b=1"><script>window.__c=1</script>' +
  '<a href="javascript:window.__d=1">链接</a><a href="https://example.com" onmouseover="window.__e=1">好链接</a>' +
  '<svg><script>window.__f=1</script><foreignObject><img src=x onerror="window.__g=1"></foreignObject></svg>' +
  '<div style="background:url(https://example.com/x.png)">样式</div><iframe src="https://example.com"></iframe>';
const put = await fetch(BASE + "/api/doc", { method: "PUT", headers: { "content-type": "application/json", authorization: "Bearer " + tok }, body: JSON.stringify({ base: cur.rev, doc: cur.doc, session: "xss", fresh: true, name: "测试", note: "xss" }) });
check("server accepted the hostile doc (sanitizing happens on display)", put.ok);
const v = await open();
await sleep(500);
const leaks = await v.evaluate(() => ["__a", "__b", "__c", "__d", "__e", "__f", "__g"].filter((k) => window[k]));
const html = await v.$eval('.n[data-id="req"]', (e) => e.innerHTML);
check("no script ran", leaks.length === 0, leaks.join(","));
check("dangerous markup stripped", !/onclick|onerror|onmouseover|<script|<img|<iframe|javascript:|url\(|foreignobject/i.test(html), html.slice(0, 300));
check("safe link kept", html.includes('href="https://example.com"'));
await v.close();

await page.close();
await dark.close();
await browser.close();
// Chrome reports (and blocks) inline handlers as soon as markup containing them is parsed, even into an inert
// <template>; those reports are expected here. Anything else is not.
const leftover = errors.filter((m) => !/inline event handler violates the following Content Security Policy/.test(m));
check("hostile doc caused only blocked-handler reports", leftover.length === 0, leftover.slice(0, 3).join(" | "));
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
