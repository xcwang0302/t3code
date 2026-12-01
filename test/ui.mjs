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
