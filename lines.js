// lines.js
// Family lines: the main chart shows one family line at a time.
// A family line starts from one top ancestor (someone with no parents added)
// and shows everyone who came from them, generation by generation, left to right.
// Husbands and wives who married into the line sit just under the person they married.
// Their own parents and family are in their own family line.
//
// It only does arithmetic, like layout.js: family data in, positions out.
// Which line is showing is remembered on this device only, not in the family data.

import { BOX_W, BOX_H, homeId } from "./layout.js";
import { index } from "./store.js";
import { groups } from "./branch.js";

const STORAGE_KEY = "familyTree.view.v1";
const COL = BOX_W + 90; // from one generation to the next
const STACK_GAP = 12; // between a person and the husband or wife under them
const GAP = 28; // between families, room for the − button too
const LINE_GAP = 56; // between intermarried root lineages in Whole tree
const PART_GAP_Y = 104; // vertical gap between disconnected components in Whole tree (room for branch-frame label)
const BRACKET_DX = 10; // right-side couple bracket offset past BOX_W
export const WHOLE = "all"; // everyone at once (left-to-right whole tree)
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

// Emit couple-midpoint bracket arms + child branches for one parent/couple group.
// - For a 1st stacked spouse (`other === firstSpouseId`), draws a right-side couple bracket
//   joining both parents' right edges at `bx = x + BOX_W + BRACKET_DX` and branches children
//   from the exact vertical midpoint `midY = (y0 + BOX_H + y1) / 2`.
// - Each bracket arm is emitted in `childLines` with `child: null, children: kids, bracket: true`
//   so gold `.on-path` highlights continuously from whichever parent is on the active path.
// - For 2nd+ stacked spouses (multi-spouse) or solo parents, stems directly from the source
//   card's right edge using distinct horizontal bus lanes `mx` so lines never cross.
function emitGroupLines(childLines, { id, other, kids, fromNode, parentNode, firstSpouseId, firstSpouseNode, mx, hasFirstBracket, nodes }) {
  if (!kids.length) return;
  const x = parentNode.x;
  const y0 = parentNode.y;
  const isFirstCouple = !!other && other === firstSpouseId && !!firstSpouseNode;
  let ox, oy;
  if (isFirstCouple) {
    const y1 = firstSpouseNode.y;
    const bx = x + BOX_W + BRACKET_DX;
    const midY = (y0 + BOX_H + y1) / 2;
    childLines.push({
      parents: [id],
      child: null,
      children: kids,
      bracket: true,
      points: [[x + BOX_W, y0 + BOX_H / 2], [bx, y0 + BOX_H / 2], [bx, midY]],
    });
    childLines.push({
      parents: [firstSpouseId],
      child: null,
      children: kids,
      bracket: true,
      points: [[x + BOX_W, y1 + BOX_H / 2], [bx, y1 + BOX_H / 2], [bx, midY]],
    });
    ox = bx;
    oy = midY;
  } else {
    ox = fromNode.x + BOX_W;
    // If this is a solo-child group on someone who ALSO has a 1st-spouse right bracket,
    // exit slightly above centre so the solo stem never overlaps the top bracket arm.
    oy = !other && hasFirstBracket ? y0 + 18 : fromNode.y + BOX_H / 2;
  }
  const parents = [id, other].filter(Boolean);
  for (const c of kids) {
    const cn = nodes.get(c);
    if (!cn) continue;
    const ky = cn.y + BOX_H / 2;
    childLines.push({
      parents,
      child: c,
      points: [[ox, oy], [mx, oy], [mx, ky], [cn.x, ky]],
    });
  }
}

// Compute the vertical bus x-coordinate for child group `gi` out of `count` groups.
// Decreasing `mx` for lower groups ensures 2nd+ spouse stems turn downward BEFORE reaching
// earlier groups' vertical buses, guaranteeing zero crossings even with many children.
function busX(x, gi, count) {
  if (count <= 1) return x + BOX_W + (COL - BOX_W) / 2;
  return x + BOX_W + Math.max(22, 58 - gi * 16);
}

// ---- Where everything goes ----
// Returns the same shape as layoutTree in layout.js, so chart.js can draw either:
//   nodes: Map id -> { id, x, y, married?, fold?, bridge? }   (married: joined this line by marriage;
//          fold: where the − button goes; bridge: { lineId, label } when married-in spouse has own line)
//   lines: { childLines: [{ parents, child, children?, bracket?, points }], spouseLines: [{ a, b, former, points }] }
//   width, height, parts (always empty for a single line; populated for layoutWholeTree)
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
    const parentNode = { id, x, y: y0 };
    nodes.set(id, parentNode);
    width = Math.max(width, x + BOX_W);

    // Husbands and wives under them. One who is in this line by blood too
    // (cousins who married) has their own place, so a line joins the two instead.
    const stack = [{ id, x, y: y0 }];
    let firstSpouseId = null;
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
        firstSpouseId = s.id;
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
    parentNode.fold = { x: x + BOX_W / 2, y: last.y + BOX_H + 12 };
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

    const firstSpouseNode = firstSpouseId ? nodes.get(firstSpouseId) : null;
    const hasFirstBracket = !!(firstSpouseId && groups.some((g) => g.other === firstSpouseId));

    let cy = y0;
    for (let gi = 0; gi < groups.length; gi++) {
      const g = groups[gi];
      const placedKids = [];
      for (const c of g.kids) {
        if (placed.has(c)) continue;
        const h = place(c, depth + 1, cy);
        placedKids.push(c);
        cy += h + GAP;
      }
      emitGroupLines(childLines, {
        id,
        other: g.other,
        kids: placedKids,
        fromNode: nodes.get(g.from),
        parentNode,
        firstSpouseId,
        firstSpouseNode,
        mx: busX(x, gi, groups.length),
        hasFirstBracket,
        nodes,
      });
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

// Compute consistent left-to-right generation column indices for one connected component.
// Every child sits strictly to the right of all its parents, and spouses share a column.
function componentGenerations(compIds, ix, seedId) {
  const inComp = new Set(compIds);
  const start = inComp.has(seedId) ? seedId : compIds[0];
  const gen = new Map([[start, 0]]);
  const queue = [start];
  for (let qi = 0; qi < queue.length; qi++) {
    const id = queue[qi];
    const g = gen.get(id);
    const visit = (n, ng) => { if (inComp.has(n) && !gen.has(n)) { gen.set(n, ng); queue.push(n); } };
    for (const p of ix.parentsOf(id)) visit(p, g - 1);
    for (const s of ix.spousesOf(id)) visit(s.id, g);
    for (const c of ix.childrenOf(id)) visit(c, g + 1);
  }
  for (const id of compIds) if (!gen.has(id)) gen.set(id, 0);
  for (let round = 0; round < 60; round++) {
    let changed = false;
    for (const id of compIds) {
      const g = gen.get(id);
      for (const c of ix.childrenOf(id)) {
        if (inComp.has(c) && gen.get(c) <= g) { gen.set(c, g + 1); changed = true; }
      }
      for (const s of ix.spousesOf(id)) {
        if (!inComp.has(s.id)) continue;
        const top = Math.max(gen.get(id), gen.get(s.id));
        if (gen.get(id) !== top) { gen.set(id, top); changed = true; }
        if (gen.get(s.id) !== top) { gen.set(s.id, top); changed = true; }
      }
    }
    if (!changed) break;
  }
  let minGen = Infinity;
  for (const id of compIds) if (gen.get(id) < minGen) minGen = gen.get(id);
  for (const id of compIds) gen.set(id, gen.get(id) - minGen);
  return gen;
}

// Left-to-right whole-tree layout: places every person in `data.people` exactly once,
// with generations running left→right, couple-midpoint brackets, multi-spouse left-gutter
// connectors, and intermarried lineages + disconnected branches stacked cleanly vertically
// so portrait phone screens stay full top-to-bottom without empty horizontal ribbons.
// Returns `{ nodes, width, height, lines: { childLines, spouseLines }, parts }`.
export function layoutWholeTree(data, _collapsed) {
  const ids = Object.keys(data.people || {});
  if (!ids.length) {
    return { nodes: new Map(), width: 0, height: 0, lines: { childLines: [], spouseLines: [] }, parts: [] };
  }
  const ix = index(data);
  const full = data[FULL_DATA] || data;
  const fullIx = full === data ? ix : index(full);
  const g = groups(data, ix);
  const home = homeId(data);

  // Main component first, then disconnected branches biggest first, stacked vertically.
  const comps = [
    ...g.groups.filter((c) => c.isMain),
    ...g.groups.filter((c) => !c.isMain).sort((a, b) => b.ids.length - a.ids.length),
  ];

  const nodes = new Map();
  const childLines = [];
  const spouseLines = [];
  const parts = [];
  const placed = new Set();
  const drawnSpouses = new Set(); // "a|b" sorted pairs already drawn
  const coupleKey = (a, b) => (a < b ? a + "|" + b : b + "|" + a);

  let totalWidth = 0;
  let offsetY = 0;

  for (const comp of comps) {
    const compSet = new Set(comp.ids);
    const seed = comp.isMain && home && compSet.has(home) ? home : comp.ids[0];
    const gen = componentGenerations(comp.ids, ix, seed);

    // Order roots within this component: home's own line first, then remaining top ancestors biggest first.
    const homeRoot = comp.isMain && home && compSet.has(home) ? lineFor(data, home, ix) : null;
    const rootList = [];
    const rootSeen = new Set();
    const pushRoot = (r) => {
      if (r && compSet.has(r) && !rootSeen.has(r)) {
        rootSeen.add(r);
        rootList.push(r);
      }
    };
    if (homeRoot) pushRoot(homeRoot);

    const candidates = [];
    for (const id of comp.ids) {
      if (ix.parentsOf(id).some((p) => compSet.has(p))) continue;
      const couple = topOfCouple(data, id, ix);
      if (couple !== id && compSet.has(couple) && ix.childrenOf(id).every((c) => ix.childrenOf(couple).includes(c))) continue;
      candidates.push({ id, size: membersOf(data, id, ix).all.size });
    }
    candidates.sort((a, b) => b.size - a.size || (isMale(data, b.id) - isMale(data, a.id)));
    for (const c of candidates) pushRoot(c.id);

    let compWidth = 0;
    let curY = offsetY;
    const unionDone = new Set();

    // Place one lineage tree starting at `rootId`.
    const layoutSubtree = (rootId) => {
      if (placed.has(rootId)) return 0;
      const { blood } = membersOf(data, rootId, ix);
      const rank = cousinOrder(data, rootId, ix, blood);
      const byRank = (list) => list
        .map((c, i) => ({ c, r: rank.get(c) ?? i }))
        .sort((a, b) => a.r - b.r)
        .map((e) => e.c);

      function place(id, y0) {
        const x = gen.get(id) * COL;
        placed.add(id);
        const parentNode = { id, x, y: y0 };
        nodes.set(id, parentNode);
        compWidth = Math.max(compWidth, x + BOX_W);

        // Stack unplaced non-blood spouses of `id` underneath `id` (same column since gen matches).
        const stack = [{ id, x, y: y0 }];
        let firstSpouseId = null;
        for (const s of ix.spousesOf(id)) {
          if (!compSet.has(s.id) || blood.has(s.id) || placed.has(s.id)) continue;
          const spouseIdx = stack.length;
          const y = y0 + spouseIdx * (BOX_H + STACK_GAP);
          placed.add(s.id);
          const node = { id: s.id, x, y, married: true };
          const bridgeId = ownLineOf(full, rootId, s.id, fullIx);
          if (bridgeId && bridgeId !== rootId) {
            const target = full.people[bridgeId];
            if (target) node.bridge = { lineId: bridgeId, label: target.family || target.first };
          }
          nodes.set(s.id, node);
          drawnSpouses.add(coupleKey(id, s.id));
          if (spouseIdx === 1) {
            firstSpouseId = s.id;
            spouseLines.push({ a: id, b: s.id, former: s.former,
              points: [[x + 24, y0 + BOX_H], [x + 24, y]] });
          } else {
            const gutter = x - 10 - (spouseIdx - 2) * 6;
            const startY = y0 + BOX_H - 12;
            spouseLines.push({ a: id, b: s.id, former: s.former,
              points: [[x, startY], [gutter, startY], [gutter, y + BOX_H / 2], [x, y + BOX_H / 2]] });
          }
          stack.push({ id: s.id, x, y, former: s.former });
        }
        const last = stack[stack.length - 1];
        parentNode.fold = { x: x + BOX_W / 2, y: last.y + BOX_H + 12 };
        const stackH = last.y + BOX_H - y0;

        // Children of `id`: both unplaced children (laid out here) and cross-lineage children
        // (already placed in an earlier lineage, connected via the card-free vertical corridor).
        const allKids = ix.childrenOf(id).filter((c) => compSet.has(c));
        const groupsLocal = [];
        for (const s of ix.spousesOf(id)) {
          if (!compSet.has(s.id)) continue;
          const key = coupleKey(id, s.id);
          if (unionDone.has(key)) continue;
          if (blood.has(s.id) && !placed.has(s.id)) continue;
          const own = byRank(allKids.filter((c) => ix.parentsOf(c).includes(s.id)));
          if (!own.length) continue;
          unionDone.add(key);
          const fromId = nodes.has(s.id) && nodes.get(s.id).married && nodes.get(s.id).x === x && nodes.get(s.id).y > y0 ? s.id : id;
          groupsLocal.push({ from: fromId, other: s.id, kids: own });
        }
        const grouped = new Set(groupsLocal.flatMap((gr) => gr.kids));
        const waiting = (c) => ix.parentsOf(c).some((p) => p !== id && blood.has(p) && !placed.has(p));
        const solo = byRank(allKids.filter((c) => !grouped.has(c) && !waiting(c)));
        if (solo.length) groupsLocal.unshift({ from: id, other: null, kids: solo });

        const firstSpouseNode = firstSpouseId ? nodes.get(firstSpouseId) : null;
        const hasFirstBracket = !!(firstSpouseId && groupsLocal.some((gr) => gr.other === firstSpouseId));

        let cy = y0;
        for (let gi = 0; gi < groupsLocal.length; gi++) {
          const gr = groupsLocal[gi];
          const localKids = [];
          const crossKids = [];
          for (const c of gr.kids) {
            if (placed.has(c)) {
              // Child was already placed in an earlier lineage (e.g. married into s1):
              // connect cleanly from this parent/couple along the card-free corridor.
              if (nodes.has(c)) crossKids.push(c);
              continue;
            }
            const h = place(c, cy);
            localKids.push(c);
            cy += h + GAP;
          }
          const allConnected = [...localKids, ...crossKids];
          if (!allConnected.length) continue;
          // Emit couple bracket once covering both local and cross-lineage children,
          // routing local kids on the standard bus and cross-lineage kids on the outer corridor lane.
          if (localKids.length && !crossKids.length) {
            emitGroupLines(childLines, {
              id,
              other: gr.other,
              kids: localKids,
              fromNode: nodes.get(gr.from),
              parentNode,
              firstSpouseId,
              firstSpouseNode,
              mx: busX(x, gi, groupsLocal.length),
              hasFirstBracket,
              nodes,
            });
          } else {
            const isFirstCouple = !!gr.other && gr.other === firstSpouseId && !!firstSpouseNode;
            let ox, oy;
            if (isFirstCouple) {
              const y1 = firstSpouseNode.y;
              const bx = x + BOX_W + BRACKET_DX;
              const midY = (y0 + BOX_H + y1) / 2;
              childLines.push({
                parents: [id], child: null, children: allConnected, bracket: true,
                points: [[x + BOX_W, y0 + BOX_H / 2], [bx, y0 + BOX_H / 2], [bx, midY]],
              });
              childLines.push({
                parents: [firstSpouseId], child: null, children: allConnected, bracket: true,
                points: [[x + BOX_W, y1 + BOX_H / 2], [bx, y1 + BOX_H / 2], [bx, midY]],
              });
              ox = bx;
              oy = midY;
            } else {
              ox = nodes.get(gr.from).x + BOX_W;
              oy = !gr.other && hasFirstBracket ? y0 + 18 : nodes.get(gr.from).y + BOX_H / 2;
            }
            const parents = [id, gr.other].filter(Boolean);
            const localMx = busX(x, gi, groupsLocal.length);
            for (const c of localKids) {
              const cn = nodes.get(c);
              const ky = cn.y + BOX_H / 2;
              childLines.push({ parents, child: c, points: [[ox, oy], [localMx, oy], [localMx, ky], [cn.x, ky]] });
            }
            const crossMx = x + BOX_W + 72; // outer edge of the 90px card-free corridor
            for (const c of crossKids) {
              const cn = nodes.get(c);
              const ky = cn.y + BOX_H / 2;
              const lane = cn.x === x + COL ? crossMx : cn.x - 18;
              childLines.push({ parents, child: c, points: [[ox, oy], [lane, oy], [lane, ky], [cn.x, ky]] });
            }
          }
        }
        const kidsH = cy > y0 ? cy - y0 - GAP : 0;
        return Math.max(stackH, kidsH);
      }

      return place(rootId, curY);
    };

    let firstRoot = true;
    for (const r of rootList) {
      if (placed.has(r)) continue;
      if (!firstRoot) curY += LINE_GAP;
      const h = layoutSubtree(r);
      curY += h;
      firstRoot = false;
    }
    // Sweep any remaining unplaced people in this component so every person appears exactly once.
    for (const id of comp.ids) {
      if (placed.has(id)) continue;
      if (!firstRoot) curY += LINE_GAP;
      const h = layoutSubtree(id);
      curY += h;
      firstRoot = false;
    }

    // Add any remaining spouse lines within this component (e.g., cousins who married or
    // two spouses who were each placed in separate lineages).
    for (const l of data.spouses) {
      if (!compSet.has(l.a) || !compSet.has(l.b)) continue;
      const key = coupleKey(l.a, l.b);
      if (drawnSpouses.has(key)) continue;
      const a = nodes.get(l.a);
      const b = nodes.get(l.b);
      if (!a || !b) continue;
      drawnSpouses.add(key);
      const lane = Math.min(a.x, b.x) - 14;
      spouseLines.push({
        a: l.a,
        b: l.b,
        former: !!l.former,
        points: [[a.x, a.y + BOX_H / 2], [lane, a.y + BOX_H / 2], [lane, b.y + BOX_H / 2], [b.x, b.y + BOX_H / 2]],
      });
    }

    const compHeight = Math.max(BOX_H, curY - offsetY);
    parts.push({ ids: comp.ids, x: 0, y: offsetY, width: compWidth, height: compHeight });
    totalWidth = Math.max(totalWidth, compWidth);
    offsetY += compHeight + PART_GAP_Y;
  }

  const totalHeight = Math.max(0, offsetY - PART_GAP_Y);
  return { nodes, width: totalWidth, height: totalHeight, lines: { childLines, spouseLines }, parts };
}
