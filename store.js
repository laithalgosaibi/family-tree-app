// store.js
// Holds the family tree data and saves it on this device (in the browser).
//
// The tree is stored as:
//   people:  { id: { id, first, father, family, gender } }   gender is "m" or "f"
//   parents: [ { parent, child } ]           one entry per parent-child link
//   spouses: [ { a, b, former } ]            one entry per marriage, in the order added;
//                                            former is true after a divorce or a death
//   meId:    the id of the person who is "you", or null when nobody has said which one they are.
//            It can be set or changed from anyone's card.
// Every other relationship (sibling, cousin, uncle) is worked out from these.

import { norm } from "./find.js";
import { homeId } from "./layout.js";

const STORAGE_KEY = "familyTree.v1";

function emptyTree() {
  return { version: 1, people: {}, parents: [], spouses: [], meId: null };
}

const RECOVERY_KEY = "familyTree.beforeImport.v1";
let persisted;
let readError = false;
let tree = load();
let treeRev = 0;
const listeners = new Set();

const EMPTY = Object.freeze([]);
const indexCache = new WeakMap();

function bumpRev() {
  treeRev++;
}

// Cached graph adjacency index for any tree data object.
// Validates against the store revision (for `tree`) and array refs/lengths/endpoints
// (for arbitrary/external data objects) so it never goes stale on mutation.
export function index(data) {
  if (!data || !data.people) {
    return {
      parents: new Map(),
      children: new Map(),
      spouses: new Map(),
      parentsOf: () => EMPTY,
      childrenOf: () => EMPTY,
      spousesOf: () => EMPTY,
      spouse: () => null,
    };
  }
  const isTree = data === tree;
  const parentsArr = data.parents || EMPTY;
  const spousesArr = data.spouses || EMPTY;
  const pLen = parentsArr.length;
  const sLen = spousesArr.length;
  const lastP = pLen ? parentsArr[pLen - 1] : null;
  const lastS = sLen ? spousesArr[sLen - 1] : null;

  const cached = indexCache.get(data);
  if (cached) {
    const sameLinks =
      cached.people === data.people &&
      cached.parentsArr === parentsArr &&
      cached.pLen === pLen &&
      cached.lastP === lastP &&
      cached.spousesArr === spousesArr &&
      cached.sLen === sLen &&
      cached.lastS === lastS;
    if (sameLinks && (isTree ? cached.isTree && cached.rev === treeRev : cached.peopleCount === Object.keys(data.people).length)) {
      return cached.ix;
    }
  }

  const parents = new Map();
  const children = new Map();
  const spouses = new Map();
  const people = data.people;
  const add = (map, k, v) => {
    let list = map.get(k);
    if (!list) { list = []; map.set(k, list); }
    list.push(v);
  };
  for (let i = 0; i < pLen; i++) {
    const l = parentsArr[i];
    if (!people[l.parent] || !people[l.child]) continue;
    add(parents, l.child, l.parent);
    add(children, l.parent, l.child);
  }
  for (let i = 0; i < sLen; i++) {
    const l = spousesArr[i];
    if (!people[l.a] || !people[l.b]) continue;
    add(spouses, l.a, { id: l.b, former: !!l.former });
    add(spouses, l.b, { id: l.a, former: !!l.former });
  }

  const ix = {
    parents,
    children,
    spouses,
    parentsOf: (id) => parents.get(id) || EMPTY,
    childrenOf: (id) => children.get(id) || EMPTY,
    spousesOf: (id) => spouses.get(id) || EMPTY,
    spouse: (a, b) => (spouses.get(a) || EMPTY).find((s) => s.id === b) || null,
  };

  indexCache.set(data, {
    isTree,
    rev: isTree ? treeRev : -1,
    people: data.people,
    peopleCount: isTree ? -1 : Object.keys(data.people).length,
    parentsArr,
    pLen,
    lastP,
    spousesArr,
    sLen,
    lastS,
    ix,
  });
  return ix;
}

function load() {
  try {
    persisted = localStorage.getItem(STORAGE_KEY);
    if (persisted === null) return emptyTree();
    const data = JSON.parse(persisted);
    if (!data?.people || !Array.isArray(data.parents) || !Array.isArray(data.spouses)) throw Error();
    return { ...emptyTree(), ...data };
  } catch {
    readError = true;
    return emptyTree();
  }
}

export function stale() {
  try { return readError || localStorage.getItem(STORAGE_KEY) !== persisted; }
  catch { return true; }
}

// The lock covers the check and the write. A tab with an old copy must never
// overwrite a newer save, including an import or undo in another tab.
function exclusive(fn) {
  const run = () => {
    if (readError) throw Error("Cannot read the saved tree. Keep the original browser data and check your backups.");
    if (stale()) throw Error("Another tab changed the tree. Copy any new text, then reload before you try again.");
    return fn();
  };
  return navigator.locks?.request ? navigator.locks.request(STORAGE_KEY, run) : Promise.resolve().then(run);
}

function write(next, key = STORAGE_KEY) {
  const raw = JSON.stringify(next);
  try { localStorage.setItem(key, raw); }
  catch { throw Error("Could not save. Check the space and storage permissions on this device. The current tree is unchanged."); }
  if (key === STORAGE_KEY) persisted = raw;
}

function notify(note) {
  listeners.forEach((fn) => fn());
  historyListeners.forEach((fn) => fn(note));
}

export function onChange(fn) {
  listeners.add(fn);
}

function newId() {
  return "p_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function clean(text) {
  return (text || "").trim().replace(/\s+/g, " ");
}

// ---- Reading ----

export function getMe() {
  return tree.meId ? tree.people[tree.meId] || null : null;
}

// True when there is at least one person in the tree.
export function hasPeople() {
  return Object.keys(tree.people).length > 0;
}

// The whole tree, for drawing the chart. Read it, do not change it.
export function getData() {
  return tree;
}

export function getPerson(id) {
  return tree.people[id] || null;
}

export function allPeople() {
  return Object.values(tree.people);
}

export function parentsOf(id) {
  return index(tree).parentsOf(id).map((pid) => tree.people[pid]).filter(Boolean);
}

export function childrenOf(id) {
  return index(tree).childrenOf(id).map((cid) => tree.people[cid]).filter(Boolean);
}

export function spousesOf(id) {
  return index(tree).spousesOf(id).map((s) => tree.people[s.id]).filter(Boolean);
}

// Children of `parentId` who have no other parent added yet and could be linked
// to `otherId` as well, leaving out any already answered "No" (see notParent).
export function onlyParentChildren(parentId, otherId) {
  return childrenOf(parentId).filter((c) =>
    parentsOf(c.id).length === 1 && (!otherId || (!isNotParent(otherId, c.id) && !checkParentLink(otherId, c.id))));
}

// "No, they are not this child's parent" answers, kept on this device so the
// question on the card is not asked again. Not part of the tree, export or undo.
const NOT_PARENT_KEY = "familyTree.notParent.v1";
function loadNotParent() {
  try { return new Set(JSON.parse(localStorage.getItem(NOT_PARENT_KEY) || "[]")); } catch { return new Set(); }
}
const notParent = loadNotParent();
export function isNotParent(parentId, childId) {
  return notParent.has(parentId + ">" + childId);
}
export function markNotParent(parentId, childIds) {
  for (const c of childIds) notParent.add(parentId + ">" + c);
  try { localStorage.setItem(NOT_PARENT_KEY, JSON.stringify([...notParent])); } catch { /* not important enough to stop the app */ }
  listeners.forEach((fn) => fn());
}

// Words for how `otherId` is linked to `id` as a spouse: "Wife", "Former husband".
export function spouseWord(id, otherId) {
  const link = index(tree).spouse(id, otherId);
  const other = tree.people[otherId];
  const word = other?.gender === "m" ? "husband" : other?.gender === "f" ? "wife" : "spouse";
  return link?.former ? "Former " + word : word.charAt(0).toUpperCase() + word.slice(1);
}

// People whose name matches what is being typed, so a copy is not added by mistake.
export function findMatches({ first, father, family }) {
  const same = (a, b) => norm(clean(a)) === norm(clean(b));
  if (!clean(first)) return [];
  return allPeople().filter((p) =>
    same(p.first, first) && same(p.family, family) && (!clean(father) || !p.father || same(p.father, father)));
}

export function fullName(p) {
  return [p.first, p.father, p.family].filter(Boolean).join(" ");
}

// Disambiguates a person's display name against a set of peer IDs:
// returns first name when unique among `peerIds`, otherwise `First Father`,
// or `First Father Grandfather` when fathers also collide (common in Bahraini clans).
export function shortName(data, personId, peerIds = []) {
  const d = data && data.people ? data : tree;
  const p = d.people[personId];
  if (!p) return "";
  const ix = index(d);
  const fatherOf = (x) => {
    if (x.father) return x.father;
    const dadId = ix.parentsOf(x.id).find((pid) => d.people[pid]?.gender === "m");
    return dadId ? d.people[dadId]?.first || "" : "";
  };
  const grandOf = (x) => {
    const dadId = ix.parentsOf(x.id).find((pid) => d.people[pid]?.gender === "m");
    const dad = dadId ? d.people[dadId] : null;
    if (!dad) return "";
    if (dad.father) return dad.father;
    const gId = ix.parentsOf(dadId).find((pid) => d.people[pid]?.gender === "m");
    return gId ? d.people[gId]?.first || "" : "";
  };

  const peers = peerIds.filter((id) => id !== personId && d.people[id]).map((id) => d.people[id]);
  const nf = norm(p.first);
  const sameFirst = peers.filter((o) => norm(o.first) === nf);
  if (!sameFirst.length) return p.first;

  const fat = fatherOf(p);
  const nfat = norm(fat);
  const sameFather = sameFirst.filter((o) => norm(fatherOf(o)) === nfat);
  if (fat && !sameFather.length) return `${p.first} ${fat}`;

  const gf = grandOf(p);
  if (fat && gf) {
    const ngf = norm(gf);
    const sameGrand = sameFather.filter((o) => norm(grandOf(o)) === ngf);
    if (!sameGrand.length) return `${p.first} ${fat} ${gf}`;
  }
  if (fat && gf) return `${p.first} ${fat} ${gf}`;
  if (fat && p.family) return `${p.first} ${fat} ${p.family}`;
  if (p.family) return `${p.first} ${p.family}`;
  return p.first;
}

// "Son of X and Y", used wherever names could repeat.
export function parentsLabel(p, { full = false } = {}) {
  const names = parentsOf(p.id).map((x) => (full ? fullName(x) : x.first));
  if (!names.length) return "";
  const word = p.gender === "m" ? "Son" : p.gender === "f" ? "Daughter" : "Child";
  return word + " of " + names.join(full ? " and " : " & ");
}

// "Fahad bin Hamad bin Rashid": first names up the father's line, up to five
// names. Only returned when it adds something, so a grandfather must be known.
export function lineageLabel(p) {
  const names = [p.first];
  const seen = new Set([p.id]);
  let cur = p;
  while (names.length < 5) {
    const dad = parentsOf(cur.id).find((x) => x.gender === "m" && !seen.has(x.id));
    if (!dad) break;
    seen.add(dad.id);
    names.push(dad.first);
    cur = dad;
  }
  if (names.length < 3) return "";
  const arabic = /[\u0600-\u06FF]/.test(fullName(p)) || /[\u0600-\u06FF]/.test(names.join(" "));
  const son = arabic ? "بن " : "bin ";
  const daughter = arabic ? "بنت " : "bint ";
  return names.map((n, i) => (i === 0 ? n : (i === 1 && p.gender === "f" ? daughter : son) + n)).join(" ");
}

// ---- Rules for links ----

// True if `ancestorId` is `id` or appears above `id` in the tree.
// Apply the same checks to a draft, an imported file and the active tree.
function ancestors(data, id) {
  const seen = new Set(), todo = [id];
  while (todo.length) {
    const cur = todo.pop();
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const l of data.parents) if (l.child === cur) todo.push(l.parent);
  }
  return seen;
}

function parentProblem(data, parent, child) {
  if (parent === child) return "A person cannot be their own parent.";
  const ps = data.parents.filter(l => l.child === child);
  if (ps.some(l => l.parent === parent)) return "They are already linked as parent and child.";
  if (ps.length >= 2) return "This person already has two parents.";
  const above = ancestors(data,parent);
  if (above.has(child)) return "That would make someone their own ancestor.";
  // New conflicts must cross this link. Avoid scanning the entire family
  // again for every existing marriage on each search result.
  const siblings = data.parents.filter(l=>l.parent===parent).map(l=>l.child);
  for (const {a,b} of data.spouses) {
    if ((a === child && siblings.includes(b)) || (b === child && siblings.includes(a)))
      return "This link would make spouses siblings.";
    if ((above.has(a) && ancestors(data,b).has(child)) || (above.has(b) && ancestors(data,a).has(child)))
      return "This link would make a spouse a direct ancestor.";
  }
  return null;
}

function spouseProblem(data, a, b, existing = false) {
  if (a === b) return "A person cannot be their own spouse.";
  if (!existing && data.spouses.some(l => isCouple(l,a,b))) return "They are already linked as spouses.";
  const ps = new Set(data.parents.filter(l => l.child === a).map(l => l.parent));
  if (data.parents.some(l => l.child === b && ps.has(l.parent))) return "Siblings cannot be linked as spouses.";
  if (ancestors(data,a).has(b) || ancestors(data,b).has(a)) return "A person cannot marry a direct ancestor or descendant.";
  return null;
}

export const checkParentLink = (p,c) => parentProblem(tree,p,c);
export const checkSpouseLink = (a,b) => spouseProblem(tree,a,b);

export function addPerson({ first, father, family, gender }) {
  const person = {
    id: newId(),
    first: clean(first),
    father: clean(father),
    family: clean(family),
    gender: gender === "m" || gender === "f" ? gender : null,
  };
  if (!person.first) throw new Error("First name is needed.");
  tree.people[person.id] = person;
  bumpRev();
  return person;
}

// Says which person is you. null means nobody is. Use inside change(), which saves.
export function setMe(id) {
  if (id && !tree.people[id]) throw new Error("This person is no longer in the tree.");
  tree.meId = id || null;
  bumpRev();
}

export function linkParent(parentId, childId) {
  const problem = checkParentLink(parentId, childId);
  if (problem) throw new Error(problem);
  tree.parents.push({ parent: parentId, child: childId });
  bumpRev();
}

export function linkSpouse(aId, bId, former = false) {
  const problem = checkSpouseLink(aId, bId);
  if (problem) throw new Error(problem);
  tree.spouses.push({ a: aId, b: bId, former: !!former });
  bumpRev();
}

// ---- Fixing mistakes ----

export function updatePerson(id, { first, father, family, gender, nickname }) {
  const p = tree.people[id];
  if (!p) throw new Error("This person is no longer in the tree.");
  if (!clean(first)) throw new Error("First name is needed.");
  if (nickname !== undefined) {
    if (clean(nickname)) p.nickname = clean(nickname);
    else delete p.nickname;
  }
  p.first = clean(first);
  p.father = clean(father);
  p.family = clean(family);
  p.gender = gender === "m" || gender === "f" ? gender : null;
  bumpRev();
}

export function unlinkParent(parentId, childId) {
  tree.parents = tree.parents.filter((l) => !(l.parent === parentId && l.child === childId));
  bumpRev();
}

const isCouple = (l, a, b) => (l.a === a && l.b === b) || (l.a === b && l.b === a);

export function unlinkSpouse(aId, bId) {
  tree.spouses = tree.spouses.filter((l) => !isCouple(l, aId, bId));
  bumpRev();
}

export function isFormerSpouse(aId, bId) {
  return !!index(tree).spouse(aId, bId)?.former;
}

// former: true after a divorce or a death, false for a current marriage.
export function setFormer(aId, bId, former) {
  const link = tree.spouses.find((l) => isCouple(l, aId, bId));
  if (link) {
    link.former = !!former;
    bumpRev();
  }
}

// How many links a person has, for the warning before deleting them.
export function linkCounts(id) {
  return { parents: parentsOf(id).length, spouses: spousesOf(id).length, children: childrenOf(id).length };
}

// Everyone joined to the main tree (you, or the first person when nobody is you)
// through any chain of links, leaving out `withoutId`.
function connectedToMe(withoutId) {
  const seen = new Set();
  const home = homeId(tree);
  if (!home || home === withoutId) return seen;
  const queue = [home];
  seen.add(home);
  while (queue.length) {
    const id = queue.shift();
    for (const n of [...parentsOf(id), ...childrenOf(id), ...spousesOf(id)]) {
      if (n.id === withoutId || seen.has(n.id)) continue;
      seen.add(n.id);
      queue.push(n.id);
    }
  }
  return seen;
}

// The people who are joined to "me" now, but would not be if `id` was deleted.
export function cutOffBy(id) {
  if (id === homeId(tree)) return []; // only happens when nobody is you: the next person becomes the centre
  const now = connectedToMe(null);
  const after = connectedToMe(id);
  return [...now].filter((x) => x !== id && !after.has(x)).map((x) => tree.people[x]);
}

// Removes a person and every link to them. The people they were linked to stay.
export function deletePerson(id) {
  if (id === tree.meId) throw new Error("You cannot delete yourself. If this is not you, use This isn’t me on the card first.");
  if (!tree.people[id]) throw new Error("This person is no longer in the tree.");
  delete tree.people[id];
  tree.parents = tree.parents.filter((l) => l.parent !== id && l.child !== id);
  tree.spouses = tree.spouses.filter((l) => l.a !== id && l.b !== id);
  bumpRev();
}

// Runs several changes as one step: either all of them are saved, or none.
// `note` says what changed, for the undo message: { message, detail },
// or a function that gets what `fn` returned and gives that back.
export function change(fn, note) {
  return exclusive(() => {
    const before = JSON.stringify(tree);
    let result, words;
    try {
      result = fn();
      if (JSON.stringify(tree) === before) return result;
      words = (typeof note === "function" ? note(result) : note) || { message: "Change saved." };
      write(tree);
    } catch (err) {
      tree = JSON.parse(before);
      bumpRev();
      throw err;
    }
    history.push({ before, note: words });
    if (history.length > MAX_UNDO) history.shift();
    countChange();
    notify(words);
    return result;
  });
}

const MAX_UNDO = 30;
const history = [];
const historyListeners = new Set();

// fn(note) runs after every change, with the words for what changed.
export function onHistory(fn) {
  historyListeners.add(fn);
}

// What the next undo would take back, or null if there is nothing to undo.
export function lastChange() {
  return history.length ? history[history.length - 1].note : null;
}

// Takes back the last change. Returns the words for it, or null if there was nothing.
// Undoing counts as a change for the backup reminder, because the tree is different again.
export function recentChanges() {
  return history.map((entry) => entry.note).reverse();
}

// Rewind through the selected change, never through an unrelated newer save.
export function undo(expected = lastChange()) {
  return exclusive(() => {
    const i = history.findIndex((entry) => entry.note === expected);
    if (i < 0) return null;
    const restored = JSON.parse(history[i].before);
    write(restored);
    tree = restored;
    bumpRev();
    history.length = i;
    countChange();
    notify(null);
    return expected;
  });
}

export function askToKeepData() {
  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(() => {});
  }
}

// ---- Backups: export, import and the reminder ----
//
// A backup is a ".family" file. Inside it is plain text (JSON) holding the whole tree,
// so it can be opened on any device with this app.
// How many changes were made since the last backup is kept separately, under BACKUP_KEY:
//   lastBackup:   when the tree was last exported or imported (a time in ms), or null
//   changes:      how many changes were saved since then
//   firstChange:  when the first of those changes was made
//   snoozeUntil:  "Not now" was pressed, so stay quiet until this time

const BACKUP_KEY = "familyTree.backup.v1";
const FILE_KIND = "family-tree";

function readBackupInfo() {
  try {
    return { lastBackup: null, changes: 0, firstChange: null, snoozeUntil: 0,
      ...JSON.parse(localStorage.getItem(BACKUP_KEY) || "{}") };
  } catch {
    return { lastBackup: null, changes: 0, firstChange: null, snoozeUntil: 0 };
  }
}

function writeBackupInfo(info) {
  try { localStorage.setItem(BACKUP_KEY, JSON.stringify(info)); } catch { /* not important enough to stop the app */ }
}

function countChange() {
  const info = readBackupInfo();
  info.changes += 1;
  if (!info.firstChange) info.firstChange = Date.now();
  writeBackupInfo(info);
}

export function backupInfo() {
  return readBackupInfo();
}

// Call this once the file has been saved, so the counting starts again.
export function markBackedUp() {
  writeBackupInfo({ lastBackup: Date.now(), changes: 0, firstChange: null, snoozeUntil: 0 });
}

// "Not now": ask again tomorrow.
export function snoozeReminder() {
  const info = readBackupInfo();
  info.snoozeUntil = Date.now() + 24 * 60 * 60 * 1000;
  writeBackupInfo(info);
}

const WEEK = 7 * 24 * 60 * 60 * 1000;
export const CHANGES_BEFORE_REMINDER = 10;

// True when it is time to remind: 10 changes since the last backup,
// or a week has passed and something changed in that time. Whichever comes first.
export function reminderDue(now = Date.now()) {
  const info = readBackupInfo();
  if (!hasPeople() || info.changes === 0 || now < info.snoozeUntil) return false;
  if (info.changes >= CHANGES_BEFORE_REMINDER) return true;
  const since = info.lastBackup || info.firstChange || now;
  return now - since >= WEEK;
}

// The whole tree as the text that goes inside a ".family" file.
export function exportText(device) {
  return JSON.stringify({
    kind: FILE_KIND,
    format: 1,
    exportedAt: new Date().toISOString(),
    device: device || null,
    tree,
  }, null, 2);
}

// Reads the text of a file and checks it is a family tree from this app.
// Returns { tree, exportedAt, device, count } or throws an error that says what is wrong.
export function readFile(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("This file is not a family tree backup. Choose a .family file exported from this app.");
  }
  if (!data || data.kind !== FILE_KIND || !data.tree || typeof data.tree !== "object")
    throw new Error("This file is not a family tree backup. Choose a .family file exported from this app.");
  if (data.format > 1)
    throw new Error("This backup was made by a newer version of the app. Reload the app and try again.");

  const src = data.tree;
  if (!src.people || Array.isArray(src.people) || typeof src.people !== "object" ||
      !Array.isArray(src.parents) || !Array.isArray(src.spouses))
    throw Error("The file lacks a valid list of people, parents or spouses.");
  const people = {};
  for (const [id, p] of Object.entries(src.people)) {
    if (!id || id in Object.prototype || ["all","immediate","new-person"].includes(id) || !p || (p.id != null && p.id !== id) ||
        typeof p.first !== "string" || !p.first.trim() ||
        [p.father,p.family,p.nickname].some(v => v != null && typeof v !== "string") ||
        ![undefined,null,"m","f"].includes(p.gender)) throw Error("Invalid name or record for person " + id + ".");
    people[id] = { id, ...(p.nickname ? {nickname:clean(p.nickname)} : {}), first: clean(p.first), father: clean(p.father), family: clean(p.family), gender: p.gender || null };
  }
  const known = id => typeof id === "string" && Object.hasOwn(people,id);
  if (src.meId != null && !known(src.meId)) throw Error("The person marked as you is missing.");
  const parents = [], spouses = [];
  const safe = { version: 1, people, parents, spouses, meId: src.meId ?? null };
  for (const l of src.parents) {
    if (!known(l?.parent) || !known(l?.child)) throw Error("A parent link refers to a missing person.");
    const why = parentProblem(safe, l.parent, l.child);
    if (why) throw Error(fullName(people[l.child]) + ": " + why);
    parents.push({parent:l.parent, child:l.child});
  }
  for (const l of src.spouses) {
    if (!known(l?.a) || !known(l?.b) || (l.former != null && typeof l.former !== "boolean"))
      throw Error("A marriage has an invalid status or a missing person.");
    const why = spouseProblem(safe,l.a,l.b);
    if (why) throw Error(fullName(people[l.a]) + " and " + fullName(people[l.b]) + ": " + why);
    spouses.push({a:l.a,b:l.b,former:!!l.former});
  }
  const count = Object.keys(people).length;
  if (!count) throw new Error("This backup has nobody in it, so there is nothing to import.");
  return { tree: safe, exportedAt: data.exportedAt || null, device: data.device || null, count };
}

// Build the combined record in isolation. Never discard conflicting facts.
export function combined(keep, other) {
  const draft = JSON.parse(JSON.stringify(tree));
  const a = draft.people[keep], b = draft.people[other];
  if (!a || !b || keep === other || norm(fullName(a)) !== norm(fullName(b)))
    throw Error("Choose two matching records.");
  for (const key of ["first","father","family","gender","nickname"]) {
    if (a[key] && b[key] && a[key] !== b[key]) throw Error("The records disagree. Check the " + key + " field first.");
    if (!a[key] && b[key]) a[key] = b[key];
  }
  delete draft.people[other];
  const redirect = id => id === other ? keep : id;
  draft.meId = redirect(draft.meId);
  const parents = new Map(), spouses = new Map();
  for (const link of draft.parents) {
    const pair = {parent:redirect(link.parent),child:redirect(link.child)};
    parents.set(JSON.stringify(pair),pair);
  }
  for (const l of draft.spouses) {
    const x = redirect(l.a), y = redirect(l.b);
    const key = JSON.stringify([x,y].sort());
    if (spouses.has(key) && spouses.get(key).former !== !!l.former)
      throw Error("The marriage status differs. Check both records first.");
    spouses.set(key,{a:x,b:y,former:!!l.former});
  }
  draft.parents = [...parents.values()];
  draft.spouses = [...spouses.values()];
  return readFile(JSON.stringify({kind:FILE_KIND,format:1,tree:draft})).tree;
}

export function mergePeople(keep,other) {
  return change(()=>{tree = combined(keep,other); bumpRev();},
    {message:"Combined two records for " + fullName(tree.people[keep]) + "."});
}

export function checkTree() {
  const byName = new Map(), missing = [];
  for (const p of allPeople()) {
    const key = norm(fullName(p));
    if (!byName.has(key)) byName.set(key,[]);
    byName.get(key).push(p);
    if (parentsOf(p.id).length === 1) missing.push(p);
  }
  let issue = "";
  try { readFile(exportText()); } catch(e) { issue = e.message; }
  return { duplicates:[...byName.values()].filter(group=>group.length > 1), missing, issue };
}

export function recovery() {
  try {
    const raw = localStorage.getItem(RECOVERY_KEY);
    return raw ? readFile(raw) : null;
  } catch { return null; }
}

export function replaceTree(newTree, restoring = false) {
  return exclusive(() => {
    const next = JSON.parse(JSON.stringify(newTree));
    if (hasPeople()) {
      const snapshot = exportText("this device");
      try { readFile(snapshot); }
      catch (e) { throw Error("Fix the current tree before replacing it. " + e.message); }
      write(JSON.parse(snapshot), RECOVERY_KEY);
    }
    write(next);
    tree = next;
    bumpRev();
    history.length = 0;
    if (restoring) countChange();
    else markBackedUp();
    notify(null);
  });
}
