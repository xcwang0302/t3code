// Works out which cards, groups, arrows, frames and tour steps one save changed, so that each
// change can be listed as an "update" and voted on.
// Only content counts: text, what an arrow joins, what a group holds. Position, size, colour and
// order are layout and are ignored.

const LISTS = [["nodes", "node"], ["edges", "edge"], ["frames", "frame"], ["tour", "step"]];
const MAX_ITEM = 40_000; // characters of JSON; bigger items are not tracked

// "card.r@0.3" → "card": the card an arrow end sits on, without the side and offset.
export function endId(s) {
  s = String(s || "");
  const at = s.indexOf("@");
  if (at >= 0) s = s.slice(0, at);
  const i = s.lastIndexOf(".");
  return i > 0 && /^[tblr]$/.test(s.slice(i + 1)) ? s.slice(0, i) : s;
}

const str = (v) => (typeof v === "string" ? v : v == null ? "" : String(v));
const ids = (v, ok) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && ok(x)).sort() : []);

// The part of an item that makes it a different update when it changes. `ok` says which ids
// still exist, so that deleting a card does not also count as editing every group that held it.
export function sig(kind, x, ok = () => true) {
  if (!x) return "";
  if (kind === "node") {
    return x.kind === "group"
      ? JSON.stringify(["g", str(x.label), ids(x.wrap, ok)])
      : JSON.stringify(["n", str(x.html)]);
  }
  if (kind === "edge") return JSON.stringify([endId(x.from), endId(x.to), str(x.label)]);
  if (kind === "frame") return JSON.stringify([str(x.no), str(x.title), str(x.sub)]);
  if (kind === "step") return JSON.stringify([str(x.t), str(x.text), str(x.chapter), ids(x.ids, ok)]);
  return JSON.stringify([str(x.title)]);
}

const items = (list) => {
  const m = new Map();
  for (const x of Array.isArray(list) ? list : []) {
    if (x && typeof x === "object" && typeof x.id === "string" && x.id.length <= 64 && !m.has(x.id)) m.set(x.id, x);
  }
  return m;
};

// Ids that exist in a document; pass the result to sig().
export function alive(doc) {
  const live = new Set([...items(doc.nodes).keys(), ...items(doc.frames).keys()]);
  return (id) => live.has(id);
}

// [{ kind, target, before, after }] — before is null for a new item, after is null for a deleted one.
export function diff(a, b) {
  const ok = alive(b);
  const out = [];
  for (const [list, kind] of LISTS) {
    const A = items(a[list]), B = items(b[list]);
    for (const [id, y] of B) {
      const x = A.get(id);
      if (!x) out.push({ kind, target: id, before: null, after: y });
      else if (sig(kind, x, ok) !== sig(kind, y, ok)) out.push({ kind, target: id, before: x, after: y });
    }
    for (const [id, x] of A) if (!B.has(id)) out.push({ kind, target: id, before: x, after: null });
  }
  if (str(a.title) !== str(b.title)) {
    out.push({ kind: "title", target: "title", before: { title: str(a.title) }, after: { title: str(b.title) } });
  }

  // Deleting a frame takes its cards along, deleting a card takes its arrows and may empty a
  // group. Those follow-on deletions are not updates of their own.
  const gone = (kind) => new Set(out.filter((c) => c.kind === kind && !c.after).map((c) => c.target));
  const goneFrames = gone("frame"), goneNodes = gone("node");
  return out.filter((c) => {
    if (JSON.stringify(c.before || 0).length > MAX_ITEM || JSON.stringify(c.after || 0).length > MAX_ITEM) return false;
    if (c.after) return true;
    const x = c.before;
    if (c.kind === "node" && x.kind === "group") return !(Array.isArray(x.wrap) ? x.wrap : []).every((id) => goneNodes.has(id));
    if (c.kind === "node") return !goneFrames.has(x.f);
    if (c.kind === "edge") return !goneNodes.has(endId(x.from)) && !goneNodes.has(endId(x.to));
    return true;
  });
}

// What to do with one change, given the same person's update on that item that is still open
// for votes (if any). They keep a single update per item: more edits move its "after", and
// putting the content back the way it was removes it.
export function next(change, openBefore, hasOpen, ok) {
  const action = (before, after) => (!before ? "add" : !after ? "del" : "edit");
  if (!hasOpen) return { op: "insert", action: action(change.before, change.after) };
  const before = openBefore, after = change.after;
  if ((!before && !after) || (before && after && sig(change.kind, before, ok) === sig(change.kind, after, ok))) return { op: "delete" };
  return { op: "update", action: action(before, after) };
}
