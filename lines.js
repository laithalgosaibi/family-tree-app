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
import { index, shortName } from "./store.js";
import { groups } from "./branch.js";
import { norm } from "./find.js";
import { relationship } from "./kin.js";

export { shortName };

const STORAGE_KEY = "familyTree.view.v1";
const COL = BOX_W + 90; // from one generation to the next
const STACK_GAP = 12; // between a person and the husband or wife under them
const GAP = 28; // between families, room for the − button too
const LINE_GAP = 56; // between intermarried root lineages in Whole tree
const PART_GAP_Y = 104; // vertical gap between disconnected components in Whole tree (room for branch-frame label)
const BRACKET_DX = 10; // right-side couple bracket offset past BOX_W
const PORTAL_H = 28; // height of a clickable jump-portal pill
const PORTAL_GAP = 8; // gap between a card's bottom and a below-card jump-portal pill
const MAX_CROSS_DY = 420; // cross-lineage edges taller than this become paired jump portals
const SMALL_INLAW_MAX = 12; // max unplaced people in a spouse's parent lineage to inline directly beside them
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

// Concise relation label for Family Bridge Hub subtitles (skip verbose multi-hop chains).
function shortBridgeRel(data, meId, targetId, kinIx) {
  if (!meId || !data.people[meId] || !data.people[targetId]) return "";
  if (meId === targetId) return "you";
  const rel = relationship(data, meId, targetId, kinIx);
  if (rel.kind === "none" || !rel.words) return "";
  // Keep clean 1-2 word relations (mother, grandmother, wife, aunt, uncle, first cousin) and skip "'s" chains.
  if (rel.words.includes("'s") || rel.words.length > 22) return "";
  return rel.words;
}

// The family lines to choose from: every top ancestor with someone below them,
// plus separate branches (including 1-person branches). Each comes with its size,
// grouping flags (`isHome`, `connected`, `unconnected`), and marriage bridge metadata
// (`bridges`, `marriageCount`, `bridgeSummary`) for the Family Bridge Hub. Biggest first.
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
    const mem = membersOf(data, id, ix);
    all.push({ id, blood: mem.blood, members: mem.all, unconnected });
  }
  all.sort((a, b) => b.members.size - a.members.size || (isMale(data, b.id) - isMale(data, a.id)));
  const out = [];
  for (const l of all) {
    const inside = out.some((big) => [...l.members].every((m) => big.members.has(m)));
    if (!inside || keep.includes(l.id)) out.push(l);
  }

  const home = homeId(data);
  const homeRoot = home ? lineFor(data, home, ix) : (out[0]?.id ?? null);
  const homeEntry = out.find((l) => l.id === homeRoot) || null;
  const kinIx = {
    data,
    gender: (id) => data.people[id]?.gender || null,
    parents: (id) => ix.parentsOf(id),
    children: (id) => ix.childrenOf(id),
    spouse: (a, b) => ix.spouse(a, b),
    spouses: (id) => ix.spousesOf(id).map((s) => s.id),
  };

  return out.map((l) => {
    const isHome = l.id === homeRoot;
    const connected = !l.unconnected;
    const bridges = [];
    let marriageCount = 0;
    if (connected) {
      const seenVia = new Set();
      for (const sp of data.spouses) {
        if (!data.people[sp.a] || !data.people[sp.b]) continue;
        const aIn = l.blood.has(sp.a);
        const bIn = l.blood.has(sp.b);
        if (aIn === bIn) continue; // both inside or both outside this line's blood
        const insideId = aIn ? sp.a : sp.b;
        const outsideId = aIn ? sp.b : sp.a;
        const otherLine = out.find((o) => o.id !== l.id && o.blood.has(outsideId));
        if (!otherLine) continue;
        marriageCount++;
        if (seenVia.has(insideId)) continue;
        seenVia.add(insideId);
        const viaRel = shortBridgeRel(data, data.meId, insideId, kinIx);
        const relObj = data.meId ? relationship(data, data.meId, insideId, kinIx) : null;
        const hops = relObj && relObj.kind !== "none" ? relObj.path.length : 99;
        const touchesHome = !!(homeEntry && homeEntry.id !== l.id && homeEntry.blood.has(outsideId));
        bridges.push({
          viaId: insideId,
          viaName: data.people[insideId].first,
          viaRelation: viaRel,
          otherLineId: touchesHome ? homeEntry.id : otherLine.id,
          _home: touchesHome ? 0 : 1,
          _hops: hops,
        });
      }
      // Prefer bridges directly linking to the home line, then closest relation to meId (e.g. mother before grandfather).
      bridges.sort((a, b) => a._home - b._home || a._hops - b._hops || (a.viaRelation ? 0 : 1) - (b.viaRelation ? 0 : 1));
      for (const b of bridges) { delete b._home; delete b._hops; }
    }
    let bridgeSummary = "";
    if (!isHome && connected) {
      const b0 = bridges[0];
      const countText = marriageCount === 1 ? "1 marriage" : marriageCount > 1 ? `${marriageCount} marriages` : "";
      if (b0) {
        const viaText = b0.viaRelation ? `via ${b0.viaRelation} ${b0.viaName}` : `via ${b0.viaName}`;
        bridgeSummary = countText ? `${viaText} · ${countText}` : viaText;
      } else if (countText) {
        bridgeSummary = countText;
      }
    }
    return {
      id: l.id,
      size: l.members.size,
      isHome,
      connected,
      unconnected: l.unconnected,
      bridges,
      marriageCount,
      bridgeSummary,
    };
  });
}

// Fast live lineage context for any person (used in Whole tree `.line-bar` and portal origin chips).
// Returns `{ lineId, familyName, shortFamily, trail: [{ id, married }] }` or null.
export function lineageFor(data, personId) {
  if (!personId || !data?.people?.[personId]) return null;
  const ix = index(data);
  const p = data.people[personId];
  const hasOwnBlood = ix.parentsOf(personId).length > 0 || ix.childrenOf(personId).length > 0;
  let walkStart = personId;
  let isMarriedLeaf = false;
  if (!hasOwnBlood) {
    const sp = ix.spousesOf(personId).find((s) => ix.parentsOf(s.id).length > 0 || ix.childrenOf(s.id).length > 0);
    if (sp) { walkStart = sp.id; isMarriedLeaf = true; }
  }
  const trail = [];
  const seen = new Set();
  let cur = walkStart;
  while (cur && !seen.has(cur) && data.people[cur]) {
    seen.add(cur);
    trail.unshift({ id: cur, married: false });
    const ps = ix.parentsOf(cur);
    if (!ps.length) break;
    cur = ps.find((pid) => isMale(data, pid)) || ps.find((pid) => !isFemale(data, pid)) || ps[0];
  }
  if (isMarriedLeaf) trail.push({ id: personId, married: true });
  const topId = trail[0]?.id || personId;
  const lineId = topOfCouple(data, topId, ix);
  if (lineId !== topId && data.people[lineId] && trail[0]?.id === topId) {
    // Top couple is listed under the husband; mark root person as married-in to husband's line.
    trail[0] = { id: topId, married: true };
    trail.unshift({ id: lineId, married: false });
  }
  const rootPerson = data.people[lineId] || p;
  const familyName = [rootPerson.first, rootPerson.family].filter(Boolean).join(" ") || rootPerson.first || "";
  const shortFamily = rootPerson.family || rootPerson.first || "";
  return { lineId, familyName, shortFamily, trail };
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
// Distributes lanes evenly across [x + BOX_W + 20, x + BOX_W + 66] in decreasing order
// so even 4-6+ spouse child groups never collide on the same vertical bus.
function busX(x, gi, count) {
  if (count <= 1) return x + BOX_W + (COL - BOX_W) / 2;
  const hi = 66;
  const lo = 20;
  const step = Math.min(16, (hi - lo) / Math.max(1, count - 1));
  return Math.round(x + BOX_W + hi - gi * step);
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
      if (s.former) node.former = true;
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
  // cleanly without slashing across intervening boxes (even for cross-generation marriages).
  for (const l of data.spouses) {
    if (!(blood.has(l.a) && blood.has(l.b))) continue;
    const a = nodes.get(l.a);
    const b = nodes.get(l.b);
    if (!a || !b) continue;
    if (a.x === b.x) {
      const lane = a.x - 14;
      spouseLines.push({ a: l.a, b: l.b, former: !!l.former,
        points: [[a.x, a.y + BOX_H / 2], [lane, a.y + BOX_H / 2], [lane, b.y + BOX_H / 2], [b.x, b.y + BOX_H / 2]] });
    } else {
      // Different generations (e.g. first cousins once removed or Gen-2 x Gen-4):
      // route along the empty gap above the deeper box to avoid cutting intervening columns.
      const [leftN, rightN] = a.x < b.x ? [a, b] : [b, a];
      const leftLane = leftN.x - 14;
      const rightLane = rightN.x - 14;
      const gapY = rightN.y - 12;
      spouseLines.push({ a: l.a, b: l.b, former: !!l.former,
        points: [
          [leftN.x, leftN.y + BOX_H / 2],
          [leftLane, leftN.y + BOX_H / 2],
          [leftLane, gapY],
          [rightLane, gapY],
          [rightLane, rightN.y + BOX_H / 2],
          [rightN.x, rightN.y + BOX_H / 2],
        ] });
    }
  }

  return { nodes, width, height, lines: { childLines, spouseLines }, parts: [], portals: [] };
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

function shortLabel(data, id, allIds) {
  const p = data.people[id];
  if (!p) return "";
  const base = [p.first, p.family].filter(Boolean).join(" ") || p.first || "";
  const nBase = norm(base);
  const same = allIds.filter((oid) => oid !== id && norm([data.people[oid]?.first, data.people[oid]?.family].filter(Boolean).join(" ")) === nBase);
  if (!same.length) return base;
  return shortName(data, id, same);
}

function parentsPortalLabel(data, parentIds, allIds) {
  const ps = parentIds.map((id) => data.people[id]).filter(Boolean);
  if (ps.length >= 2) {
    const a = ps[0], b = ps[1];
    const base = a.first + " & " + b.first;
    // If another couple or person makes this ambiguous, include family/father via shortName.
    return base;
  }
  return ps[0] ? shortLabel(data, ps[0].id, allIds) : "";
}

// Left-to-right whole-tree layout: places every person in `data.people` exactly once,
// with generations running left→right, couple-midpoint brackets, multi-spouse left-gutter
// connectors, proximity-first placement of intermarried families (inlining small in-law
// parent families directly beside the spouse they connect to, and ordering secondary
// lineages by vertical proximity to their bridge), and paired clickable Jump Portals
// for any remaining cross-lineage connection taller than MAX_CROSS_DY (420px).
// Returns `{ nodes, width, height, lines: { childLines, spouseLines }, parts, portals }`.
//
// Whether two people end up far apart is only known once everyone has a place, so a jump
// portal can turn out to be needed where no room was kept for it. When that happens the
// tree is laid out again with room kept under those people, so a portal never covers a
// husband's or wife's card or a fold button.
export function layoutWholeTree(data, _collapsed) {
  const room = new Map(); // person id -> how many more portals to keep room for
  let result;
  for (let pass = 0; pass < 8; pass++) {
    const missing = new Map(); // person id -> portals that had no room this time
    result = layoutWholePass(data, room, missing);
    if (!missing.size) break;
    for (const [id, n] of missing) room.set(id, (room.get(id) || 0) + n);
  }
  return result;
}

function layoutWholePass(data, room, missing) {
  const ids = Object.keys(data.people || {});
  if (!ids.length) {
    return { nodes: new Map(), width: 0, height: 0, lines: { childLines: [], spouseLines: [] }, parts: [], portals: [] };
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
  const portals = [];
  const placed = new Set();
  const drawnSpouses = new Set(); // "a|b" sorted pairs already drawn
  const coupleKey = (a, b) => (a < b ? a + "|" + b : b + "|" + a);

  let totalWidth = 0;
  let offsetY = 0;

  for (const comp of comps) {
    const compSet = new Set(comp.ids);
    const seed = comp.isMain && home && compSet.has(home) ? home : comp.ids[0];
    const gen = componentGenerations(comp.ids, ix, seed);

    // Candidate top-level roots within this component.
    const homeRoot = comp.isMain && home && compSet.has(home) ? lineFor(data, home, ix) : null;
    const candidateRoots = [];
    const rootSeen = new Set();
    const addCandidate = (r) => {
      if (r && compSet.has(r) && !rootSeen.has(r)) {
        rootSeen.add(r);
        candidateRoots.push({ id: r, members: membersOf(data, r, ix).all });
      }
    };
    if (homeRoot) addCandidate(homeRoot);
    for (const id of comp.ids) {
      if (ix.parentsOf(id).some((p) => compSet.has(p))) continue;
      const couple = topOfCouple(data, id, ix);
      if (couple !== id && compSet.has(couple) && ix.childrenOf(id).every((c) => ix.childrenOf(couple).includes(c))) continue;
      addCandidate(id);
    }

    let compWidth = 0;
    let curY = offsetY;
    const unionDone = new Set();
    const colBottom = new Map(); // col -> lowest y occupied (including fold / below-card portal clearance)
    const reservedSlots = new Map(); // nodeId -> Array<{ x, y, width, height, used }>
    const markCol = (col, bottomY) => {
      colBottom.set(col, Math.max(colBottom.get(col) ?? -Infinity, bottomY));
    };
    const reserveSlot = (nodeId, x, y) => {
      let list = reservedSlots.get(nodeId);
      if (!list) { list = []; reservedSlots.set(nodeId, list); }
      const slot = { x, y, width: BOX_W, height: PORTAL_H, used: false };
      list.push(slot);
      markCol(Math.round(x / COL), y + PORTAL_H + 16);
      return slot;
    };
    // Line from a person's card to a portal below it: straight down, or around the left
    // side when husbands or wives are stacked in between.
    const stubGutter = new Map(); // nodeId -> x of the free lane on the left
    const stubTo = (n, slot) => {
      const gutter = stubGutter.get(n.id);
      if (gutter === undefined) return [[n.x + 24, n.y + BOX_H], [n.x + 24, slot.y]];
      const midY = slot.y + slot.height / 2;
      const startY = n.y + BOX_H - 6;
      return [[n.x, startY], [gutter, startY], [gutter, midY], [slot.x, midY]];
    };
    const claimSlot = (nodeId) => {
      let list = reservedSlots.get(nodeId);
      if (list) {
        const free = list.find((s) => !s.used);
        if (free) { free.used = true; return free; }
      }
      const n = nodes.get(nodeId);
      if (!n) return null;
      missing.set(nodeId, (missing.get(nodeId) || 0) + 1);
      // Stack cleanly below any already-claimed slot on this card so 2+ portals never collide.
      const last = list?.length ? list[list.length - 1] : null;
      const slotY = last ? last.y + last.height + 6 : n.y + BOX_H + PORTAL_GAP;
      const slot = { x: n.x, y: slotY, width: BOX_W, height: PORTAL_H, used: true };
      if (!list) { list = []; reservedSlots.set(nodeId, list); }
      list.push(slot);
      markCol(Math.round(n.x / COL), slotY + PORTAL_H + 16);
      return slot;
    };

    // Count unplaced descendants of `startId` (bounded) to judge whether a person's subtree
    // is compact enough to inline a small in-law family directly underneath within MAX_CROSS_DY.
    const countUnplacedDescendants = (startId, limit = 10) => {
      const seen = new Set([startId]);
      const q = [startId];
      for (let qi = 0; qi < q.length && seen.size <= limit; qi++) {
        for (const c of ix.childrenOf(q[qi])) {
          if (compSet.has(c) && !placed.has(c) && !seen.has(c)) { seen.add(c); q.push(c); }
        }
      }
      return seen.size - 1;
    };

    // Check if married-in spouse `spouseId` has a small unplaced parent lineage (<= SMALL_INLAW_MAX)
    // that can be placed directly underneath `hostId`'s subtree.
    const findSmallInlaw = (spouseId, hostBlood) => {
      const unplacedParents = ix.parentsOf(spouseId).filter((p) => compSet.has(p) && !placed.has(p) && !hostBlood.has(p));
      if (!unplacedParents.length) return null;
      const inlawRoot = lineFor(data, spouseId, ix);
      if (!inlawRoot || !compSet.has(inlawRoot) || placed.has(inlawRoot) || inlawRoot === spouseId || hostBlood.has(inlawRoot)) return null;
      const mems = [...membersOf(data, inlawRoot, ix).all].filter((m) => compSet.has(m) && !placed.has(m) && !hostBlood.has(m));
      if (!mems.length || mems.length > SMALL_INLAW_MAX) return null;
      return { root: inlawRoot, members: mems, cols: new Set(mems.map((m) => gen.get(m))) };
    };

    // Place one lineage tree starting at `rootId` at vertical coordinate `startY`.
    const layoutSubtree = (rootId, startY) => {
      if (placed.has(rootId)) return 0;
      const { blood } = membersOf(data, rootId, ix);
      const rank = cousinOrder(data, rootId, ix, blood);
      // Inside a secondary lineage, check which nodes have a descendant already placed earlier
      // so the branch closest to the preceding lineage sits at the top of its sibling group.
      const hasBridgeToPlaced = new Set();
      if (placed.size > 0) {
        for (const m of blood) {
          if (placed.has(m)) continue;
          const touchesPlaced =
            ix.childrenOf(m).some((c) => placed.has(c)) ||
            ix.spousesOf(m).some((s) => placed.has(s.id));
          if (!touchesPlaced) continue;
          // Propagate up blood ancestors within this lineage.
          const q = [m];
          while (q.length) {
            const cur = q.pop();
            if (hasBridgeToPlaced.has(cur)) continue;
            hasBridgeToPlaced.add(cur);
            for (const p of ix.parentsOf(cur)) if (blood.has(p) && !placed.has(p)) q.push(p);
          }
        }
      }
      const byRank = (list) => list
        .map((c, i) => ({ c, bridge: hasBridgeToPlaced.has(c) ? 0 : 1, r: rank.get(c) ?? i }))
        .sort((a, b) => a.bridge - b.bridge || a.r - b.r)
        .map((e) => e.c);

      function place(id, y0) {
        const col = gen.get(id);
        const x = col * COL;
        placed.add(id);
        const parentNode = { id, x, y: y0 };
        nodes.set(id, parentNode);
        compWidth = Math.max(compWidth, x + BOX_W);
        markCol(col, y0 + BOX_H + 16);

        // Stack unplaced non-blood spouses of `id` underneath `id` (same column since gen matches).
        const stack = [{ id, x, y: y0 }];
        let stackBottom = y0 + BOX_H;
        let firstSpouseId = null;
        const inlineInlaws = [];
        const hostDescCount = countUnplacedDescendants(id, 10);

        for (const s of ix.spousesOf(id)) {
          if (!compSet.has(s.id) || blood.has(s.id) || placed.has(s.id)) continue;
          const spouseIdx = stack.length;
          const y = stackBottom + STACK_GAP;
          placed.add(s.id);
          const node = { id: s.id, x, y, married: true };
          if (s.former) node.former = true;
          const bridgeId = ownLineOf(full, rootId, s.id, fullIx);
          if (bridgeId && bridgeId !== rootId) {
            const target = full.people[bridgeId];
            if (target) node.bridge = { lineId: bridgeId, label: target.family || target.first };
          }
          nodes.set(s.id, node);
          drawnSpouses.add(coupleKey(id, s.id));
          stackBottom = y + BOX_H;
          markCol(col, stackBottom + 16);

          if (spouseIdx === 1) {
            firstSpouseId = s.id;
            spouseLines.push({ a: id, b: s.id, former: s.former,
              points: [[x + 24, y0 + BOX_H], [x + 24, y]] });
          } else {
            const gutter = x - 10 - (spouseIdx - 2) * 6;
            const startYLine = y0 + BOX_H - 12;
            spouseLines.push({ a: id, b: s.id, former: s.former,
              points: [[x, startYLine], [gutter, startYLine], [gutter, y + BOX_H / 2], [x, y + BOX_H / 2]] });
          }
          stack.push({ id: s.id, x, y, former: s.former });

          // Check whether this stacked spouse has parents in this component:
          // - If their unplaced parent lineage is small (<= 12 people) AND host subtree is compact,
          //   inline it right below host's subtree so parent & child sit adjacent on one screen!
          // - Otherwise reserve a clean 28px portal slot directly under this spouse card so the
          //   child-side parent portal ("↙ Kareem & Rima") never overlaps any card or fold button.
          const hasUnplacedParents = ix.parentsOf(s.id).some((p) => compSet.has(p) && !placed.has(p));
          const hasFarPlacedParents = ix.parentsOf(s.id).some((p) => nodes.has(p) && Math.abs((nodes.get(p).y + BOX_H / 2) - (y + BOX_H / 2)) > MAX_CROSS_DY);
          if (hasUnplacedParents) {
            const small = hostDescCount <= 6 ? findSmallInlaw(s.id, blood) : null;
            if (small) {
              inlineInlaws.push({ ...small, spouseId: s.id, spouseY: y });
            } else {
              const slotY = stackBottom + PORTAL_GAP;
              reserveSlot(s.id, x, slotY);
              stackBottom = slotY + PORTAL_H;
            }
          } else if (hasFarPlacedParents) {
            const slotY = stackBottom + PORTAL_GAP;
            reserveSlot(s.id, x, slotY);
            stackBottom = slotY + PORTAL_H;
          }
          // If this stacked spouse ALSO has another spouse outside this stack (e.g., dense intermarriage web),
          // pre-reserve an extra below-card slot so parent portal and spouse portal never collide.
          const extraSpouses = ix.spousesOf(s.id).filter((os) => os.id !== id && compSet.has(os.id) && !drawnSpouses.has(coupleKey(s.id, os.id)));
          const extraRoom = extraSpouses.length + (room.get(s.id) || 0);
          for (let ei = 0; ei < extraRoom; ei++) {
            const slotY = stackBottom + 6;
            reserveSlot(s.id, x, slotY);
            stackBottom = slotY + PORTAL_H;
          }
        }

        // If `id` itself has any already-placed spouse far away or an unplaced cross-lineage spouse
        // not stacked here (rare), reserve a below-card slot on `id` if stack has only `id`.
        const hasFarSpouse = ix.spousesOf(id).some((s) => compSet.has(s.id) && !drawnSpouses.has(coupleKey(id, s.id)) && !blood.has(s.id));
        if (hasFarSpouse) {
          const slotY = stackBottom + PORTAL_GAP;
          reserveSlot(id, x, slotY);
          stackBottom = slotY + PORTAL_H;
        }
        for (let ei = 0; ei < (room.get(id) || 0); ei++) {
          const slotY = stackBottom + PORTAL_GAP;
          reserveSlot(id, x, slotY);
          stackBottom = slotY + PORTAL_H;
        }
        // Husbands and wives stacked in between: portals of `id` reach around them on the left.
        if (stack.length > 1) stubGutter.set(id, x - 10 - (stack.length - 2) * 6);

        parentNode.fold = { x: x + BOX_W / 2, y: stackBottom + 12 };
        markCol(col, stackBottom + 24);
        const stackH = stackBottom - y0;

        // Children of `id`: both unplaced children (laid out here) and cross-lineage children
        // (already placed in an earlier lineage).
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
          const isFirstCouple = !!gr.other && gr.other === firstSpouseId && !!firstSpouseNode;
          const anchorY = isFirstCouple
            ? (y0 + BOX_H + firstSpouseNode.y) / 2
            : (!gr.other && hasFirstBracket ? y0 + 18 : nodes.get(gr.from).y + BOX_H / 2);

          const localKids = [];
          const shortCrossKids = [];
          const portalKids = [];

          // Place portal rows for far cross-lineage children FIRST so they sit neatly at the top
          // of the parent's children column without overlapping local children.
          for (const c of gr.kids) {
            if (!placed.has(c)) continue;
            const cn = nodes.get(c);
            if (!cn) continue;
            const dy = Math.abs((cn.y + BOX_H / 2) - anchorY);
            if (dy <= MAX_CROSS_DY) {
              shortCrossKids.push(c);
            } else {
              const px = x + COL;
              const py = Math.max(cy, (colBottom.get(col + 1) ?? -Infinity) + GAP);
              portalKids.push({ childId: c, px, py });
              cy = py + PORTAL_H + GAP;
              markCol(col + 1, py + PORTAL_H + 16);
              compWidth = Math.max(compWidth, px + BOX_W);
            }
          }

          for (const c of gr.kids) {
            if (placed.has(c)) continue;
            const startC = Math.max(cy, (colBottom.get(gen.get(c)) ?? -Infinity) + GAP);
            const h = place(c, startC);
            localKids.push(c);
            cy = startC + h + GAP;
          }

          const allConnected = [...localKids, ...shortCrossKids, ...portalKids.map((pk) => pk.childId)];
          if (!allConnected.length) continue;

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

          // Short cross-lineage links (<= MAX_CROSS_DY): draw a clean direct wire along the corridor.
          const crossMx = x + BOX_W + 26;
          for (const c of shortCrossKids) {
            const cn = nodes.get(c);
            const ky = cn.y + BOX_H / 2;
            const lane = cn.x === x + COL ? crossMx : cn.x - 18;
            childLines.push({ parents, child: c, points: [[ox, oy], [lane, oy], [lane, ky], [cn.x, ky]] });
          }

          // Far cross-lineage links (> MAX_CROSS_DY): emit paired Jump Portals at BOTH ends!
          for (const { childId, px, py } of portalKids) {
            const cn = nodes.get(childId);
            const pathPairs = parents.map((p) => [p, childId]);
            const pMidY = py + PORTAL_H / 2;
            // 1) Parent-side portal in this parent's children column: "↗ Child Name"
            portals.push({
              id: `p:${id}>${childId}:out`,
              fromId: id,
              toId: childId,
              pathPairs,
              kind: "child",
              side: "right",
              x: px,
              y: py,
              width: BOX_W,
              maxWidth: BOX_W,
              height: PORTAL_H,
              label: shortLabel(data, childId, ids),
              arrow: "↗",
              stubPoints: [[ox, oy], [localMx, oy], [localMx, pMidY], [px, pMidY]],
            });
            // 2) Child-side portal tucked directly below the child card: "↙ Parent & Parent"
            const slot = claimSlot(childId);
            if (slot && cn) {
              portals.push({
                id: `p:${id}>${childId}:in`,
                fromId: childId,
                toId: id,
                pathPairs,
                kind: "parent",
                side: "below",
                x: slot.x,
                y: slot.y,
                width: slot.width,
                maxWidth: slot.width,
                height: slot.height,
                label: parentsPortalLabel(data, parents, ids),
                arrow: "↙",
                stubPoints: stubTo(cn, slot),
              });
            }
          }
        }

        const kidsH = cy > y0 ? cy - y0 - GAP : 0;
        let totalH = Math.max(stackH, kidsH);

        // Part A: Inline small in-law parent families directly underneath this host's subtree
        // so directly connected parents & married-in child sit adjacent on the same screen!
        for (const inlaw of inlineInlaws) {
          if (placed.has(inlaw.root)) continue;
          let minSafeY = y0 + totalH + GAP;
          for (const c of inlaw.cols) {
            const bot = colBottom.get(c);
            if (bot !== undefined) minSafeY = Math.max(minSafeY, bot + GAP);
          }
          if (minSafeY - inlaw.spouseY <= MAX_CROSS_DY - 40) {
            const ih = layoutSubtree(inlaw.root, minSafeY);
            if (ih > 0) totalH = Math.max(totalH, (minSafeY + ih) - y0);
          }
        }

        return totalH;
      }

      return place(rootId, startY);
    };

    // Order roots by proximity: homeRoot first, then repeatedly choose the unplaced root
    // with the closest vertical bridge to the bottom of the already-placed tree.
    let firstRoot = true;
    const placeNextRoot = (rootId) => {
      if (placed.has(rootId)) return;
      if (!firstRoot) curY += LINE_GAP;
      // Ensure we start below every column already occupied.
      for (const bot of colBottom.values()) curY = Math.max(curY, bot + GAP);
      const h = layoutSubtree(rootId, curY);
      curY += h;
      firstRoot = false;
    };

    if (homeRoot) placeNextRoot(homeRoot);
    while (true) {
      const remaining = candidateRoots.filter((c) => !placed.has(c.id));
      if (!remaining.length) break;
      let best = null;
      let bestScore = -Infinity;
      for (const cand of remaining) {
        // Find the largest `y` among already-placed nodes directly connected to this candidate's unplaced members.
        let closestY = -Infinity;
        let unplacedCount = 0;
        for (const m of cand.members) {
          if (placed.has(m)) {
            const n = nodes.get(m);
            if (n && n.y > closestY) closestY = n.y;
          } else {
            unplacedCount++;
            for (const c of ix.childrenOf(m)) {
              const n = nodes.get(c);
              if (n && n.y > closestY) closestY = n.y;
            }
            for (const p of ix.parentsOf(m)) {
              const n = nodes.get(p);
              if (n && n.y > closestY) closestY = n.y;
            }
            for (const s of ix.spousesOf(m)) {
              const n = nodes.get(s.id);
              if (n && n.y > closestY) closestY = n.y;
            }
          }
        }
        // Prefer directly connected lineages closest to current bottom `curY`, breaking ties by size.
        const score = closestY > -Infinity ? closestY * 1000 + unplacedCount : -1e12 + unplacedCount;
        if (score > bestScore) { bestScore = score; best = cand; }
      }
      if (!best) break;
      placeNextRoot(best.id);
    }

    // Sweep any remaining unplaced people in this component so every person appears exactly once.
    for (const id of comp.ids) {
      if (placed.has(id)) continue;
      placeNextRoot(id);
    }

    // Add any remaining spouse links within this component:
    // - Short (<= MAX_CROSS_DY): draw clean left-lane spouse connector (cousin marriages, etc.).
    // - Far (> MAX_CROSS_DY): emit paired spouse Jump Portals instead of a giant vertical wire!
    for (const l of data.spouses) {
      if (!compSet.has(l.a) || !compSet.has(l.b)) continue;
      const key = coupleKey(l.a, l.b);
      if (drawnSpouses.has(key)) continue;
      const a = nodes.get(l.a);
      const b = nodes.get(l.b);
      if (!a || !b) continue;
      drawnSpouses.add(key);
      if (Math.abs(b.y - a.y) <= MAX_CROSS_DY) {
        const lane = Math.min(a.x, b.x) - 14;
        spouseLines.push({
          a: l.a,
          b: l.b,
          former: !!l.former,
          points: [[a.x, a.y + BOX_H / 2], [lane, a.y + BOX_H / 2], [lane, b.y + BOX_H / 2], [b.x, b.y + BOX_H / 2]],
        });
      } else {
        const pathPairs = [[l.a, l.b]];
        for (const [srcId, dstId, srcNode] of [[l.a, l.b, a], [l.b, l.a, b]]) {
          const slot = claimSlot(srcId);
          if (!slot) continue;
          portals.push({
            id: `p:${srcId}<>${dstId}`,
            fromId: srcId,
            toId: dstId,
            pathPairs,
            kind: "spouse",
            side: "below",
            x: slot.x,
            y: slot.y,
            width: slot.width,
            maxWidth: slot.width,
            height: slot.height,
            label: shortLabel(data, dstId, ids),
            arrow: "↔",
            former: !!l.former,
            stubPoints: stubTo(srcNode, slot),
          });
        }
      }
    }

    let maxCompY = curY;
    for (const id of comp.ids) {
      const n = nodes.get(id);
      if (n) maxCompY = Math.max(maxCompY, n.y + BOX_H);
    }
    for (const p of portals) {
      if (compSet.has(p.fromId)) maxCompY = Math.max(maxCompY, p.y + p.height);
    }
    const compHeight = Math.max(BOX_H, maxCompY - offsetY);
    parts.push({ ids: comp.ids, x: 0, y: offsetY, width: compWidth, height: compHeight });
    totalWidth = Math.max(totalWidth, compWidth);
    offsetY += compHeight + PART_GAP_Y;
  }

  const totalHeight = Math.max(0, offsetY - PART_GAP_Y);
  return { nodes, width: totalWidth, height: totalHeight, lines: { childLines, spouseLines }, parts, portals };
}
