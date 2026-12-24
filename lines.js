// lines.js
// Family lines: the main chart shows one family line at a time.
// A family line starts from one top ancestor (someone with no parents added)
// and shows everyone who came from them, generation by generation, left to right.
// Husbands and wives who married into the line sit just under the person they married.
// Their own parents and family are in their own family line.
//
// It only does arithmetic, like layout.js: family data in, positions out.
// Which line is showing is remembered on this device only, not in the family data.

import { BOX_W, BOX_H } from "./layout.js";

const STORAGE_KEY = "familyTree.view.v1";
const COL = BOX_W + 90; // from one generation to the next
const STACK_GAP = 12; // between a person and the husband or wife under them
const GAP = 28; // between families, room for the − button too
export const WHOLE = "all"; // the old chart: everyone at once

// ---- Which line is showing (this device only) ----

let saved = load();
function load() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") || {}; } catch { return {}; }
}
export function savedLine() { return saved.line ?? null; }
export function saveLine(line) {
  saved = { line };
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(saved)); } catch { /* not important enough to stop the app */ }
}

// ---- Who is linked to whom ----

function index(data) {
  const parents = new Map();
  const children = new Map();
  const spouses = new Map();
  const add = (map, k, v) => { if (!map.has(k)) map.set(k, []); map.get(k).push(v); };
  for (const l of data.parents) {
    if (!data.people[l.parent] || !data.people[l.child]) continue;
    add(parents, l.child, l.parent);
    add(children, l.parent, l.child);
  }
  for (const l of data.spouses) {
    if (!data.people[l.a] || !data.people[l.b]) continue;
    add(spouses, l.a, { id: l.b, former: !!l.former });
    add(spouses, l.b, { id: l.a, former: !!l.former });
  }
  const get = (map, k) => map.get(k) || [];
  return {
    parentsOf: (id) => get(parents, id),
    childrenOf: (id) => get(children, id),
    spousesOf: (id) => get(spouses, id),
  };
}

const isMale = (data, id) => data.people[id]?.gender === "m";
const isFemale = (data, id) => data.people[id]?.gender === "f";

// The top of someone's family line: go up through the father (or the mother when
// no father is added) until there is nobody above.
// When a top couple both have no parents, the line is named after the husband.
export function lineFor(data, id, ix = index(data)) {
  if (!data.people[id]) return null;
  const seen = new Set();
  let cur = id;
  while (!seen.has(cur)) {
    seen.add(cur);
    const ps = ix.parentsOf(cur);
    if (!ps.length) break;
    cur = ps.find((p) => isMale(data, p)) || ps.find((p) => !isFemale(data, p)) || ps[0];
  }
  return topOfCouple(data, cur, ix);
}

function topOfCouple(data, id, ix) {
  if (!isFemale(data, id)) return id;
  const husband = ix.spousesOf(id).map((s) => s.id)
    .find((s) => !ix.parentsOf(s).length && isMale(data, s) && ix.childrenOf(s).some((c) => ix.childrenOf(id).includes(c)));
  return husband || id;
}

// Everyone in a family line: the top ancestor, everyone descended from them,
// and the husbands and wives of all of those.
export function membersOf(data, root, ix = index(data)) {
  const blood = new Set();
  const queue = [root];
  while (queue.length) {
    const id = queue.shift();
    if (blood.has(id) || !data.people[id]) continue;
    blood.add(id);
    queue.push(...ix.childrenOf(id));
  }
  const all = new Set(blood);
  for (const id of blood) for (const s of ix.spousesOf(id)) all.add(s.id);
  return { blood, all };
}

// The family data cut down to one family line, ready for fold.js and the layout.
export function lineData(data, root) {
  const { all } = membersOf(data, root);
  const people = {};
  for (const id of all) people[id] = data.people[id];
  return {
    ...data,
    people,
    parents: data.parents.filter((l) => people[l.parent] && people[l.child]),
    spouses: data.spouses.filter((l) => people[l.a] && people[l.b]),
  };
}

// Is this person in that family line (by blood or by marriage)?
export function inLine(data, root, id) {
  return membersOf(data, root).all.has(id);
}

// Someone who married into this line and has a family line of their own to see.
export function ownLineOf(data, root, id) {
  const ix = index(data);
  const { blood, all } = membersOf(data, root, ix);
  if (!all.has(id) || blood.has(id) || !ix.parentsOf(id).length) return null;
  return lineFor(data, id, ix);
}

// The smallest family line that has all these people in it, or null.
export function lineWithAll(data, ids) {
  const ix = index(data);
  let best = null;
  const tops = new Set();
  for (const id of ids) {
    // Every top ancestor of each person is a candidate.
    const stack = [id];
    const seen = new Set();
    while (stack.length) {
      const cur = stack.pop();
      if (seen.has(cur)) continue;
      seen.add(cur);
      const ps = ix.parentsOf(cur);
      if (!ps.length) tops.add(topOfCouple(data, cur, ix));
      stack.push(...ps);
    }
  }
  for (const top of tops) {
    const { all } = membersOf(data, top, ix);
    if (ids.every((id) => all.has(id)) && (!best || all.size < best.size)) best = { top, size: all.size };
  }
  return best?.top ?? null;
}

// The family lines to choose from: every top ancestor with someone below them.
// Each comes with how many people are in it. Biggest first.
// A line that sits wholly inside a bigger one (a man who married in, with his children)
// is left out, unless it is in `keep` (such as your own line).
export function allLines(data, keep = []) {
  const ix = index(data);
  const all = [];
  for (const id of Object.keys(data.people)) {
    if (ix.parentsOf(id).length || !ix.childrenOf(id).length) continue;
    if (topOfCouple(data, id, ix) !== id) continue; // the couple is listed under the husband
    all.push({ id, members: membersOf(data, id, ix).all });
  }
  all.sort((a, b) => b.members.size - a.members.size);
  const out = [];
  for (const l of all) {
    const inside = out.some((big) => [...l.members].every((m) => big.members.has(m)));
    if (!inside || keep.includes(l.id)) out.push(l);
  }
  return out.map((l) => ({ id: l.id, size: l.members.size }));
}

// ---- Where everything goes ----
// Returns the same shape as layoutTree in layout.js, so chart.js can draw either:
//   nodes: Map id -> { id, x, y, married?, fold? }   (married: joined this line by marriage;
//          fold: where the − button goes)
//   lines: { childLines: [{ parents, child, points }], spouseLines: [{ a, b, former, points }] }
//   width, height, parts (always empty: separate branches are their own lines)
export function layoutLine(data, root) {
  const ix = index(data);
  const nodes = new Map();
  const childLines = [];
  const spouseLines = [];
  const { blood } = membersOf(data, root, ix);
  const placed = new Set();
  const unionDone = new Set(); // couples whose children are already placed
  let width = 0;

  // Place a person, the husbands and wives under them, and then their children
  // in the next column. Returns how tall the whole family is.
  function place(id, depth, y0) {
    const x = depth * COL;
    placed.add(id);
    nodes.set(id, { id, x, y: y0 });
    width = Math.max(width, x + BOX_W);

    // Husbands and wives under them. One who is in this line by blood too
    // (cousins who married) has their own place, so a line joins the two instead.
    const stack = [{ id, x, y: y0 }];
    for (const s of ix.spousesOf(id)) {
      if (blood.has(s.id) || placed.has(s.id)) continue;
      const y = y0 + stack.length * (BOX_H + STACK_GAP);
      placed.add(s.id);
      nodes.set(s.id, { id: s.id, x, y, married: true });
      spouseLines.push({ a: id, b: s.id, former: s.former,
        points: [[x + 24, y0 + BOX_H], [x + 24, y]] });
      stack.push({ id: s.id, x, y, former: s.former });
    }
    const last = stack[stack.length - 1];
    nodes.get(id).fold = { x: x + BOX_W / 2, y: last.y + BOX_H };
    const stackH = last.y + BOX_H - y0;

    // Children, grouped by their other parent, in the order the marriages were added.
    const kids = ix.childrenOf(id).filter((c) => !placed.has(c));
    const groups = [];
    for (const s of ix.spousesOf(id)) {
      const key = [id, s.id].sort().join("|");
      if (unionDone.has(key)) continue;
      unionDone.add(key);
      const own = kids.filter((c) => ix.parentsOf(c).includes(s.id));
      if (own.length) groups.push({ from: nodes.has(s.id) && !blood.has(s.id) ? s.id : id, other: s.id, kids: own });
    }
    const grouped = new Set(groups.flatMap((g) => g.kids));
    const solo = kids.filter((c) => !grouped.has(c));
    if (solo.length) groups.unshift({ from: id, other: null, kids: solo });

    let cy = y0;
    for (const g of groups) {
      const from = nodes.get(g.from);
      const ox = from.x + BOX_W;
      const oy = from.y + BOX_H / 2;
      const mx = x + BOX_W + (COL - BOX_W) / 2;
      for (const c of g.kids) {
        if (placed.has(c)) continue;
        const h = place(c, depth + 1, cy);
        const ky = nodes.get(c).y + BOX_H / 2;
        childLines.push({ parents: [id, g.other].filter(Boolean), child: c,
          points: [[ox, oy], [mx, oy], [mx, ky], [(depth + 1) * COL, ky]] });
        cy += h + GAP;
      }
    }
    const kidsH = cy > y0 ? cy - y0 - GAP : 0;
    return Math.max(stackH, kidsH);
  }

  const height = data.people[root] ? place(root, 0, 0) : 0;

  // Cousins who married: both are in the line by blood, so join their two boxes
  // with a line down the left side.
  for (const l of data.spouses) {
    if (!(blood.has(l.a) && blood.has(l.b))) continue;
    const a = nodes.get(l.a);
    const b = nodes.get(l.b);
    if (!a || !b) continue;
    const lane = Math.min(a.x, b.x) - 14;
    spouseLines.push({ a: l.a, b: l.b, former: !!l.former,
      points: [[a.x, a.y + BOX_H / 2], [lane, a.y + BOX_H / 2], [lane, b.y + BOX_H / 2], [b.x, b.y + BOX_H / 2]] });
  }

  return { nodes, width, height, lines: { childLines, spouseLines }, parts: [] };
}
