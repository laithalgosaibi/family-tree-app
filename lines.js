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
import { index } from "./store.js";
import { groups } from "./branch.js";

const STORAGE_KEY = "familyTree.view.v1";
const COL = BOX_W + 90; // from one generation to the next
const STACK_GAP = 12; // between a person and the husband or wife under them
const GAP = 28; // between families, room for the − button too
export const WHOLE = "all"; // the old chart: everyone at once
const FULL_DATA = Symbol("fullData");

// ---- Which line is showing (this device only) ----

let saved = load();
function load() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") || {}; } catch { return {}; }
}
export function savedLine() { return saved.line ?? null; }
export function savedPerson() { return saved.person ?? null; }
export function saveLine(line, person) {
  saved = { line, person };
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(saved)); } catch { /* not important enough to stop the app */ }
}

// ---- Who is linked to whom (uses cached index from store.js) ----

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
  const top = topOfCouple(data, cur, ix);
  // A child's only recorded parent may have other children from a different union.
  return top === cur || membersOf(data, top, ix).all.has(id) ? top : cur;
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
// Preserves a non-JSON Symbol reference to the full tree so layoutLine can attach
// cross-line bridge metadata even after fold.view() spreads the object.
export function lineData(data, root) {
  const { all } = membersOf(data, root);
  const people = {};
  for (const id of all) people[id] = data.people[id];
  return {
    ...data,
    [FULL_DATA]: data[FULL_DATA] || data,
    people,
    parents: data.parents.filter((l) => people[l.parent] && people[l.child]),
    spouses: data.spouses.filter((l) => people[l.a] && people[l.b]),
  };
}

// Is this person in that family line (by blood or by marriage)?
export function inLine(data, root, id) {
  return membersOf(data, root).all.has(id);
}

// Someone who married into this line and has a family line of their own to see
// (either parents in the tree, or children from another union not shown on this line).
export function ownLineOf(data, root, id, ix = index(data)) {
  const { blood, all } = membersOf(data, root, ix);
  if (!all.has(id) || blood.has(id)) return null;
  if (ix.parentsOf(id).length) {
    const target = lineFor(data, id, ix);
    return target && target !== root ? target : null;
  }
  if (!ix.childrenOf(id).some((c) => !blood.has(c))) return null;
  const target = lineFor(data, id, ix);
  return target && target !== root ? target : id;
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

// The family lines to choose from: every top ancestor with someone below them,
// plus separate branches (including 1-person branches). Each comes with its size
// and `unconnected` (true when disconnected from `data.meId` / main component). Biggest first.
// A line that sits wholly inside a bigger one (a man who married in, with his children)
// is left out, unless it is in `keep` (such as your own line).
export function allLines(data, keep = []) {
  const ix = index(data);
  const g = groups(data, ix);
  const all = [];
  for (const id of Object.keys(data.people)) {
    if (ix.parentsOf(id).length) continue;
    const grp = g.groupOf.get(id);
    const unconnected = !grp?.isMain;
    if (!ix.childrenOf(id).length && !unconnected) continue;
    const couple = topOfCouple(data, id, ix);
    if (couple !== id && ix.childrenOf(id).every((c) => ix.childrenOf(couple).includes(c))) continue; // the couple is listed under the husband
    all.push({ id, members: membersOf(data, id, ix).all, unconnected });
  }
  all.sort((a, b) => b.members.size - a.members.size || (isMale(data, b.id) - isMale(data, a.id)));
  const out = [];
  for (const l of all) {
    const inside = out.some((big) => [...l.members].every((m) => big.members.has(m)));
    if (!inside || keep.includes(l.id)) out.push(l);
  }
  return out.map((l) => ({ id: l.id, size: l.members.size, unconnected: l.unconnected }));
}

// ---- Cousins who married ----
// When two people in the same line married (cousins, for example), their branches
// can end up far apart with a long line between them. To bring them together,
// brothers and sisters are put in a different order:
//   - where the two branches split, the second branch moves up to sit just after the first;
//   - in the first branch, the path down to the first spouse goes last (bottom);
//   - in the second branch, the path down to the second spouse goes first (top).
// So one spouse ends up at the very bottom of their branch and the other at the very
// top of the next branch, right below.
// Returns a Map id -> sort number for brothers and sisters. Anyone not in it keeps
// the order they were added in.
function cousinOrder(data, root, ix, blood) {
  // How each person is reached from the top: the parent they are drawn under.
  const up = new Map([[root, null]]);
  const queue = [root];
  while (queue.length) {
    const id = queue.shift();
    for (const c of ix.childrenOf(id)) {
      if (up.has(c) || !blood.has(c)) continue;
      up.set(c, id);
      queue.push(c);
    }
  }
  const pathTo = (id) => {
    const out = [];
    for (let cur = id; cur != null; cur = up.get(cur)) out.unshift(cur);
    return out;
  };

  // Each family's children, in the order they were added. Changed below as needed.
  const order = new Map();
  const kidsOf = (id) => {
    if (!order.has(id)) order.set(id, ix.childrenOf(id).filter((c) => up.get(c) === id));
    return order.get(id);
  };
  const move = (parent, child, where) => {
    const list = kidsOf(parent).filter((c) => c !== child);
    if (where === "first") list.unshift(child);
    else if (where === "last") list.push(child);
    else list.splice(list.indexOf(where) + 1, 0, child); // just after that one
    order.set(parent, list);
  };

  const seen = new Set();
  for (const l of data.spouses) {
    if (!(blood.has(l.a) && blood.has(l.b) && up.has(l.a) && up.has(l.b))) continue;
    const key = [l.a, l.b].sort().join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    const pa = pathTo(l.a);
    const pb = pathTo(l.b);
    let k = 0;
    while (k < pa.length && k < pb.length && pa[k] === pb[k]) k++;
    if (k === 0 || k >= pa.length || k >= pb.length) continue; // one is the other's ancestor
    const top = pa[k - 1];
    // Keep whichever branch already came first in front.
    const sibs = kidsOf(top);
    const [first, second] = sibs.indexOf(pa[k]) <= sibs.indexOf(pb[k]) ? [pa, pb] : [pb, pa];
    move(top, second[k], first[k]);
    for (let j = k + 1; j < first.length; j++) move(first[j - 1], first[j], "last");
    for (let j = k + 1; j < second.length; j++) move(second[j - 1], second[j], "first");
  }

  const rank = new Map();
  for (const list of order.values()) list.forEach((c, i) => rank.set(c, i));
  return rank;
}

// ---- Where everything goes ----
// Returns the same shape as layoutTree in layout.js, so chart.js can draw either:
//   nodes: Map id -> { id, x, y, married?, fold?, bridge? }   (married: joined this line by marriage;
//          fold: where the − button goes; bridge: { lineId, label } when married-in spouse has own line)
//   lines: { childLines: [{ parents, child, points }], spouseLines: [{ a, b, former, points }] }
//   width, height, parts (always empty: separate branches are their own lines)
export function layoutLine(data, root, full = data[FULL_DATA] || data) {
  const ix = index(data);
  const fullIx = full === data ? ix : index(full);
  const nodes = new Map();
  const childLines = [];
  const spouseLines = [];
  const { blood } = membersOf(data, root, ix);
  const placed = new Set();
  const unionDone = new Set(); // couples whose children are already placed
  const rank = cousinOrder(data, root, ix, blood);
  const byRank = (list) => list
    .map((c, i) => ({ c, r: rank.get(c) ?? i }))
    .sort((a, b) => a.r - b.r)
    .map((e) => e.c);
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
      const spouseIdx = stack.length; // 1 for 1st spouse, 2+ for subsequent stacked spouses
      const y = y0 + spouseIdx * (BOX_H + STACK_GAP);
      placed.add(s.id);
      const node = { id: s.id, x, y, married: true };
      const bridgeId = ownLineOf(full, root, s.id, fullIx);
      if (bridgeId && bridgeId !== root) {
        const target = full.people[bridgeId];
        if (target) node.bridge = { lineId: bridgeId, label: target.family || target.first };
      }
      nodes.set(s.id, node);
      if (spouseIdx === 1) {
        // 1st spouse: clean short vertical segment in the gap between the two cards.
        spouseLines.push({ a: id, b: s.id, former: s.former,
          points: [[x + 24, y0 + BOX_H], [x + 24, y]] });
      } else {
        // 2nd+ spouse: route around the left gutter so the connector never crosses the 1st spouse's card.
        const gutter = x - 10 - (spouseIdx - 2) * 6;
        const startY = y0 + BOX_H - 12;
        spouseLines.push({ a: id, b: s.id, former: s.former,
          points: [[x, startY], [gutter, startY], [gutter, y + BOX_H / 2], [x, y + BOX_H / 2]] });
      }
      stack.push({ id: s.id, x, y, former: s.former });
    }
    const last = stack[stack.length - 1];
    nodes.get(id).fold = { x: x + BOX_W / 2, y: last.y + BOX_H + 12 };
    const stackH = last.y + BOX_H - y0;

    // Children, grouped by their other parent, in the order the marriages were added.
    const kids = ix.childrenOf(id).filter((c) => !placed.has(c));
    const groups = [];
    for (const s of ix.spousesOf(id)) {
      const key = [id, s.id].sort().join("|");
      if (unionDone.has(key)) continue;
      // Cousins who married: their children go with whichever of the two comes
      // second, so the couple's boxes can sit right next to each other.
      if (blood.has(s.id) && !placed.has(s.id)) continue;
      unionDone.add(key);
      const own = byRank(kids.filter((c) => ix.parentsOf(c).includes(s.id)));
      if (own.length) groups.push({ from: nodes.has(s.id) && !blood.has(s.id) ? s.id : id, other: s.id, kids: own });
    }
    const grouped = new Set(groups.flatMap((g) => g.kids));
    // A child whose other parent is also in this line by blood, and not placed yet,
    // is placed with that parent instead.
    const waiting = (c) => ix.parentsOf(c).some((p) => p !== id && blood.has(p) && !placed.has(p));
    const solo = byRank(kids.filter((c) => !grouped.has(c) && !waiting(c)));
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
