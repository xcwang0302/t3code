// Turns the data block of the original board-canvas.html into the editable document
// (public/default-doc.json) and the SQL that seeds the database with it (seed.sql).
// Usage: node scripts/make-default-doc.mjs <path to board-canvas.html>
import { readFileSync, writeFileSync } from "node:fs";

const src = readFileSync(process.argv[2], "utf8");
const start = src.indexOf("const AI =");
const end = src.indexOf("const R = {};");
if (start < 0 || end < 0) throw new Error("data block not found");
const { FR, NODES, EDGES, T } = new Function(src.slice(start, end) + "\nreturn { FR, NODES, EDGES, T };")();

const tidy = (html) => html.replace(/\n\s+/g, "\n").trim();
const CHAPTERS = { 0: "全貌", 1: "① 结构", 4: "② 流程", 9: "③ 列", 11: "④ 自动推进", 13: "⑤ 外围" };

const doc = {
  v: 1,
  title: "看板功能 · 无限画布",
  frames: FR.map(({ id, no, row, x, w, c, title, sub }) => ({ id, no, row, x, w, c, title, sub })),
  nodes: NODES.map((n) =>
    n.wrap
      ? { id: n.id, f: n.f, kind: "group", wrap: n.wrap, pad: n.pad, top: n.top || 0, label: n.label }
      : { id: n.id, f: n.f, x: n.x, y: n.y, w: n.w, cls: n.cls || "", style: n.style || "", html: tidy(n.html) },
  ),
  edges: EDGES.map((e, i) => ({ id: "e" + (i + 1), from: e.from, to: e.to, label: e.label || "", cls: e.cls || "" })),
  tour: T.map((s, i) => {
    const o = { id: "s" + (i + 1), t: s.t, text: s.text, ids: s.ids };
    if (CHAPTERS[i]) o.chapter = CHAPTERS[i];
    if (s.ext) o.ext = s.ext;
    if (s.home) o.home = true;
    return o;
  }),
};

const json = JSON.stringify(doc);
writeFileSync(new URL("../public/default-doc.json", import.meta.url), JSON.stringify(doc, null, 1) + "\n");
const q = (s) => "'" + s.replace(/'/g, "''") + "'";
const now = Date.now();
writeFileSync(
  new URL("../seed.sql", import.meta.url),
  `UPDATE meta SET rev = 1, doc = ${q(json)}, author = '初始版本', updated_at = ${now} WHERE id = 1 AND rev = 0;\n` +
    `INSERT INTO versions (rev, doc, author, note, session, created_at, updated_at) SELECT 1, ${q(json)}, '初始版本', '从对话里的画布导入', 'seed', ${now}, ${now} WHERE NOT EXISTS (SELECT 1 FROM versions);\n`,
);
console.log(`frames ${doc.frames.length}, nodes ${doc.nodes.length}, edges ${doc.edges.length}, tour ${doc.tour.length}, ${json.length} bytes`);
