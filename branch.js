// branch.js
// Separate branches: a family you know but cannot place in your tree yet.
// A branch is not saved as anything special. It is simply a group of people who are
// linked to each other but have no line to you. Once one of them is linked to someone
// in your tree, the whole group joins and the branch is gone.
// This file also suggests likely links from the names, using the Arab naming pattern:
// Salma Hasan Azar's father is probably called Hasan, with the family name Azar.
// No screens here, so it can be checked on its own. The linking screen is in link.js.

import { norm, skeleton } from "./find.js";
import { homeId } from "./layout.js";
import { index } from "./store.js";

// Everyone joined to each other by any chain of links, as groups.
// Returns { groupOf: Map(id -> group), groups: [{ ids, isMain }] }.
// isMain marks the main tree: the group you are in (see homeId when nobody is you).
export function groups(data, ix = index(data)) {
  const ids = Object.keys(data.people);
  const groupOf = new Map();
  const list = [];
  const home = homeId(data);
  const starts = home ? [home, ...ids] : ids;
  for (const start of starts) {
    if (groupOf.has(start)) continue;
    const group = { ids: [], isMain: false };
    groupOf.set(start, group);
    const queue = [start];
    for (let qi = 0; qi < queue.length; qi++) {
      const id = queue[qi];
      group.ids.push(id);
      if (id === home) group.isMain = true;
      for (const p of ix.parentsOf(id)) if (!groupOf.has(p)) { groupOf.set(p, group); queue.push(p); }
      for (const c of ix.childrenOf(id)) if (!groupOf.has(c)) { groupOf.set(c, group); queue.push(c); }
      for (const s of ix.spousesOf(id)) if (!groupOf.has(s.id)) { groupOf.set(s.id, group); queue.push(s.id); }
    }
    list.push(group);
  }
  return { groupOf, groups: list };
}

// The separate branch a person is in, or null when they are joined to you.
// { ids, count }
export function branchOf(data, id, g = groups(data)) {
  const group = g.groupOf.get(id);
  if (!group || group.isMain) return null;
  return { ids: group.ids, count: group.ids.length };
}

// Every separate branch, biggest first.
export function allBranches(data) {
  return groups(data).groups.filter((x) => !x.isMain)
    .map((x) => ({ ids: x.ids, count: x.ids.length }))
    .sort((a, b) => b.count - a.count);
}

// ---- Suggested links, from the names ----

// Two names are the same when they match, or are another English spelling (Hasan, Hassan).
function sameName(a, b) {
  const x = norm(a).replace(/ /g, "");
  const y = norm(b).replace(/ /g, "");
  if (!x || !y) return false;
  return x === y || skeleton(x) === skeleton(y);
}
function exactName(a, b) {
  return norm(a) === norm(b);
}

const possessive = (p) => p.first + "’s";
const his = (p) => (p.gender === "m" ? "his" : p.gender === "f" ? "her" : "their");

// Could `dad` be `child`'s father? Only when the child has no father yet,
// and has room for another parent.
function couldBeFather(data, ix, dad, child) {
  if (dad.gender === "f" || !child.father || !child.family || !dad.family) return null;
  if (!sameName(dad.first, child.father) || !sameName(dad.family, child.family)) return null;
  const ps = ix.parentsOf(child.id).map((pid) => data.people[pid]).filter(Boolean);
  if (ps.length >= 2 || ps.some((p) => p.gender === "m" || p.gender == null)) return null;
  const exact = exactName(dad.first, child.father) && exactName(dad.family, child.family);
  return {
    exact,
    reason: `${possessive(child)} father’s name is ${child.father}, and ${his(child)} family name is ${child.family}.`,
  };
}

function familyKey(name) {
  const n = norm(name).replace(/ /g, "");
  return n ? skeleton(n) : "";
}

// Likely links between the people in `fromIds` (a separate branch) and the people in `toIds`.
// Each one: { id, otherId, role, reason } where role says what `id` would be to `otherId`:
// "parent" (id is otherId's father) or "child" (otherId is id's father).
// People in your tree come first, then exact spellings before other spellings.
export function suggestLinks(data, fromIds, toIds) {
  const ix = index(data);
  const g = groups(data, ix);
  const byFamily = new Map();
  for (const b of toIds) {
    const pb = data.people[b];
    if (!pb || !pb.family) continue;
    const key = familyKey(pb.family);
    if (!key) continue;
    let bucket = byFamily.get(key);
    if (!bucket) { bucket = []; byFamily.set(key, bucket); }
    bucket.push(b);
  }
  const out = [];
  for (const a of fromIds) {
    const pa = data.people[a];
    if (!pa || !pa.family) continue;
    const bucket = byFamily.get(familyKey(pa.family));
    if (!bucket) continue;
    const ga = g.groupOf.get(a);
    for (const b of bucket) {
      const pb = data.people[b];
      if (!pb || ga === g.groupOf.get(b)) continue;
      const down = couldBeFather(data, ix, pa, pb);
      if (down) out.push({ id: a, otherId: b, role: "parent", reason: down.reason, exact: down.exact, mine: !!g.groupOf.get(b)?.isMain });
      const up = couldBeFather(data, ix, pb, pa);
      if (up) out.push({ id: a, otherId: b, role: "child", reason: up.reason, exact: up.exact, mine: !!g.groupOf.get(b)?.isMain });
    }
  }
  return out.sort((x, y) => (y.mine - x.mine) || (y.exact - x.exact));
}

// Suggestions for one person in a branch, linking them to anyone outside it.
export function suggestFor(data, id) {
  const branch = branchOf(data, id);
  if (!branch) return [];
  const inside = new Set(branch.ids);
  const outside = Object.keys(data.people).filter((x) => !inside.has(x));
  return suggestLinks(data, [id], outside);
}

// The best suggestion for a whole branch, trying `firstId` before everyone else in it.
export function suggestForBranch(data, firstId) {
  const own = suggestFor(data, firstId);
  if (own.length) return own[0];
  const branch = branchOf(data, firstId);
  if (!branch) return null;
  const inside = new Set(branch.ids);
  const outside = Object.keys(data.people).filter((x) => !inside.has(x));
  return suggestLinks(data, branch.ids.filter((x) => x !== firstId), outside)[0] || null;
}

// "father", "mother", "son", "wife": what `p` would be, said for the link `role`.
export function roleWord(p, role) {
  const m = p.gender === "m";
  const f = p.gender === "f";
  if (role === "parent") return m ? "father" : f ? "mother" : "parent";
  if (role === "child") return m ? "son" : f ? "daughter" : "child";
  return m ? "husband" : f ? "wife" : "spouse";
}

// "Could Hasan be Salma’s father?" for a suggestion.
export function question(data, s) {
  const p = data.people[s.id];
  const o = data.people[s.otherId];
  if (s.role === "parent") return `Could ${p.first} be ${possessive(o)} ${roleWord(p, "parent")}?`;
  return `Could ${o.first} be ${possessive(p)} ${roleWord(o, "parent")}?`;
}
