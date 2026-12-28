// fold.js
// Collapse and expand branches ("folding").
// Folding a person hides everyone below them on the chart: their children,
// grandchildren and so on, plus husbands and wives who married into that branch.
// Nothing is deleted. Which people are folded is remembered on this device only,
// separately from the family data, so it is not part of undo or export.

import { index } from "./store.js";

const STORAGE_KEY = "familyTree.folded.v1";
export const FOCUS_MIN = 25;

let folded = load();

function load() {
  try {
    const list = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    return new Set(Array.isArray(list) ? list : []);
  } catch {
    return new Set();
  }
}

function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify([...folded])); } catch { /* not important enough to stop the app */ }
}

export function snapshot() { return [...folded]; }
export function restore(ids) { folded = new Set(ids); save(); }

export function isFolded(id) {
  return folded.has(id);
}

export function toggle(id) {
  if (folded.has(id)) folded.delete(id);
  else folded.add(id);
  save();
}

export function expandAll() {
  if (!folded.size) return;
  folded.clear();
  save();
}

// Open every folded branch that hides this person. Returns true if anything opened.
export function reveal(data, id) {
  let opened = false;
  for (const root of [...folded]) {
    if (data.people[root] && hiddenBelow(data, [root]).has(id)) {
      folded.delete(root);
      opened = true;
    }
  }
  if (opened) save();
  return opened;
}

// Who is linked to whom, using the shared cached adjacency index from store.js.
function links(data) {
  const ix = index(data);
  return {
    parentsOf: (id) => ix.parentsOf(id),
    childrenOf: (id) => ix.childrenOf(id),
    spousesOf: (id) => ix.spousesOf(id).map((s) => s.id),
  };
}

// Everyone hidden when the people in `roots` are folded, plus max generation depth hidden.
// 1. A child is hidden when at least one parent is folded/hidden AND every recorded parent
//    is owned by the fold (folded, hidden, or a parentless married-in spouse of folded/hidden).
//    This prevents folding one cousin-parent from hiding children whose other blood parent
//    is still visible on the chart.
// 2. A married-in spouse is hidden when all their marriages are to hidden people and they have
//    no visible parents of their own.
function hiddenInfo(data, roots, cached) {
  const { parentsOf, childrenOf, spousesOf } = cached || links(data);
  const rootSet = new Set(roots);
  const hidden = new Set();
  const depth = new Map();
  for (const r of roots) depth.set(r, 0);

  const isOwned = (id) => {
    if (rootSet.has(id) || hidden.has(id)) return true;
    const ps = parentsOf(id);
    if (ps.length > 0) return false;
    const sp = spousesOf(id);
    return sp.length > 0 && sp.every((s) => rootSet.has(s) || hidden.has(s));
  };

  const allIds = Object.keys(data.people);
  for (let round = 0; round < 60; round++) {
    let changed = false;
    // Pass 1: hide children whose parents are all owned by the fold.
    for (const id of allIds) {
      if (hidden.has(id) || rootSet.has(id)) continue;
      const ps = parentsOf(id);
      if (!ps.length) continue;
      if (!ps.some((p) => rootSet.has(p) || hidden.has(p))) continue;
      if (!ps.every(isOwned)) continue;
      hidden.add(id);
      let d = 1;
      for (const p of ps) if (depth.has(p)) d = Math.max(d, depth.get(p) + 1);
      depth.set(id, d);
      changed = true;
    }
    // Pass 2: hide married-in spouses whose spouses are all hidden and who have no visible parents.
    for (const id of allIds) {
      if (hidden.has(id) || rootSet.has(id)) continue;
      const sp = spousesOf(id);
      if (!sp.length || !sp.every((s) => hidden.has(s))) continue;
      const ps = parentsOf(id);
      if (!ps.every((p) => hidden.has(p))) continue;
      hidden.add(id);
      let d = 1;
      for (const s of sp) if (depth.has(s)) d = Math.max(d, depth.get(s));
      depth.set(id, d);
      changed = true;
    }
    if (!changed) break;
  }

  let gens = 0;
  for (const id of hidden) {
    const d = depth.get(id) || 1;
    if (d > gens) gens = d;
  }
  return { hidden, gens };
}

function hiddenBelow(data, roots, cached) {
  return hiddenInfo(data, roots, cached).hidden;
}

// Compute active ancestor spine for `focusId` in `data`.
function activeSpine(data, focusId, cached) {
  const { parentsOf, spousesOf } = cached || links(data);
  const spine = new Set();
  if (!focusId || !data.people[focusId]) return spine;
  const walkUp = (start) => {
    const q = [start];
    while (q.length) {
      const cur = q.pop();
      if (spine.has(cur)) continue;
      spine.add(cur);
      for (const p of parentsOf(cur)) q.push(p);
    }
  };
  walkUp(focusId);
  // If `focusId` is a married-in spouse with no parents in this line, keep their spouse's spine open too.
  if (!parentsOf(focusId).length) {
    for (const sp of spousesOf(focusId)) {
      if (parentsOf(sp).length) walkUp(sp);
    }
  }
  return spine;
}

// Focused Auto-Fold for large trees (>= FOCUS_MIN people):
// Keeps ONLY the active spine expanded (Top Ancestor -> ... -> Parents -> focusId -> Spouse(s) -> Children)
// plus focusId's immediate siblings, while folding collateral branches into summary pills.
export function focusFold(data, focusId, { persist = false } = {}) {
  const allIds = Object.keys(data.people || {});
  if (allIds.length < FOCUS_MIN) {
    folded.clear();
    if (persist) save();
    return [];
  }
  const cached = links(data);
  const { childrenOf } = cached;
  const target = focusId && data.people[focusId] ? focusId : (data.meId && data.people[data.meId] ? data.meId : allIds[0]);
  const spine = activeSpine(data, target, cached);
  const next = new Set();
  for (const s of spine) {
    for (const child of childrenOf(s)) {
      if (spine.has(child)) continue;
      if (childrenOf(child).length > 0) next.add(child);
    }
  }
  folded = next;
  if (persist) save();
  return [...folded];
}

// Phone Single-Branch Accordion: opens `id`, folds collateral sibling branches of `id`,
// and if `id` itself hides a big multi-generation subtree (>= 12 people), opens its immediate
// children while keeping grandchildren neatly folded into summary pills.
export function accordionExpand(data, id, { focusId = null } = {}) {
  const cached = links(data);
  const { parentsOf, childrenOf } = cached;
  const newlyFolded = [];
  const before = hiddenInfo(data, [id], cached).hidden;
  folded.delete(id);
  // Collapse collateral siblings (children of the same parent(s)) that have children of their own.
  const ps = parentsOf(id);
  const sibs = new Set();
  for (const p of ps) for (const c of childrenOf(p)) if (c !== id) sibs.add(c);
  for (const sib of sibs) {
    if (childrenOf(sib).length > 0 && !folded.has(sib)) {
      folded.add(sib);
      newlyFolded.push(sib);
    }
  }
  // If the opened branch is large (>= 12 hidden descendants), fold its direct children that
  // have children of their own so 1 tap reveals 1 crisp generation without a giant wall.
  if (before.size >= 12) {
    const keepSpine = focusId ? activeSpine(data, focusId, cached) : new Set();
    for (const c of childrenOf(id)) {
      if (keepSpine.has(c)) continue;
      if (childrenOf(c).length > 0 && !folded.has(c)) {
        folded.add(c);
        newlyFolded.push(c);
      }
    }
  }
  save();
  return { opened: id, folded: newlyFolded };
}

// What the chart should show right now.
// Returns:
//   data:     the family with the hidden people left out (for drawing)
//   hidden:   Set of hidden ids
//   branches: Map of folded person id -> { count, gens, hasMe, includesMe } for each fold that is showing
//   canFold:  Set of shown people who have shown children (they get a − button)
export function view(data) {
  const cached = links(data);
  const roots = [...folded].filter((id) => data.people[id]);
  const hidden = hiddenBelow(data, roots, cached);

  const branches = new Map();
  for (const root of roots) {
    if (hidden.has(root)) continue; // inside another folded branch
    const info = hiddenInfo(data, [root], cached);
    if (!info.hidden.size) continue; // nobody below them any more
    const includesMe = info.hidden.has(data.meId);
    branches.set(root, { count: info.hidden.size, gens: Math.max(1, info.gens), hasMe: includesMe, includesMe });
  }

  const people = {};
  for (const [id, p] of Object.entries(data.people)) if (!hidden.has(id)) people[id] = p;
  const shown = {
    ...data,
    people,
    parents: data.parents.filter((l) => people[l.parent] && people[l.child]),
    spouses: data.spouses.filter((l) => people[l.a] && people[l.b]),
  };

  const canFold = new Set();
  for (const l of shown.parents) if (!branches.has(l.parent)) canFold.add(l.parent);

  return { data: shown, hidden, branches, canFold };
}

// The folded person whose branch holds this hidden person (to centre on instead).
export function shownFoldFor(data, id) {
  const v = view(data);
  if (!v.hidden.has(id)) return id;
  for (const root of v.branches.keys()) {
    if (hiddenBelow(data, [root]).has(id)) return root;
  }
  return null;
}
