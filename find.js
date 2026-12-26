// find.js
// Search by name: which people match what is typed, and how to tell apart people with the same name.
// No screens here, so it can be checked on its own. The search screen is in search.js.

import { relationship } from "./kin.js";
import { index } from "./store.js";

export const fullName = (p) => [p.first, p.father, p.family].filter(Boolean).join(" ");

const FILLER = new Set(["bin", "bint", "ibn", "بن", "بنت"]);
const AL_PREFIX = new Set(["al", "el", "ال"]);
const NONE_REL = Object.freeze({ kind: "none", words: "", path: [], common: [], also: [], via: null });
const REL_EAGER = 30;

// "Al-Hasan’s" becomes "al hasans": small letters, no accents, no apostrophes, dashes become spaces.
// Normalizes Bahraini Arabic variants: ة→ه, ى→ي, ئ→ي, ٱ→ا, plus NFD diacritics & tatweel.
export function norm(text = "") {
  return text.normalize("NFD").replace(/[\p{M}ـ]/gu, "")
    .replace(/ٱ/g, "ا").replace(/ة/g, "ه").replace(/[ىئ]/g, "ي")
    .toLowerCase()
    .replace(/[’'`ʼ]/g, "")
    .replace(/[^a-z0-9\u0600-\u06FF]+/g, " ")
    .trim();
}

// Strip leading attached al/el/ال when the remaining stem has at least 3 chars,
// so "Gosaibi" matches "Algosaibi" and "قصيبي" matches "القصيبي", while "Ali" stays "ali".
function stripAl(w) {
  if ((w.startsWith("al") || w.startsWith("el")) && w.length >= 5) return w.slice(2);
  if (w.startsWith("ال") && w.length >= 5) return w.slice(2);
  return w;
}

// The shape of a name with each run of vowels made the same, so different English spellings
// of the same Arabic name look alike: Yousef, Yusuf, Youssef and Yousif all become "j*s*f",
// Mohammed and Muhammad become "m*h*m*d" (but Mahmoud stays "m*hm*d"),
// Abdulla and Abdullah become "abdl*", Ebrahim and Ibrahim become "ibr*h*m",
// Qosaibi/Gosaibi/Kosaibi become "k*s*b*", Jasim/Yasim become "j*s*m",
// Abu/Bu become "b*", Abd Al/Abdul become "abdl".
export function skeleton(word) {
  if (!word) return "";
  let w = word.toLowerCase().replace(/\s+/g, "");
  if (!w) return "";
  w = w.replace(/^abd(?:ul|al|el|il)/, "abdl").replace(/^abu/, "bu");
  if (w[0] === "e") w = "i" + w.slice(1);
  else if (w[0] === "o") w = "u" + w.slice(1);
  else if (w[0] === "y") w = "j" + w.slice(1);
  w = w.replace(/[qg]/g, "k");
  let s = w[0] + w.slice(1).replace(/[aeiouy]+/g, "*");
  s = s.replace(/(.)\1+/g, "$1");
  return s.replace(/\*h$/, "*");
}

// Merge "abd" + "al"/"el"/"ul" and standalone "al"/"el"/"ال" + next word, and drop filler tokens
// (bin, bint, ibn, بن, بنت) unless every token is a filler.
function normalizeTokens(items) {
  const nonFiller = items.filter((t) => !FILLER.has(t.w));
  const base = nonFiller.length ? nonFiller : items;
  const merged = [];
  for (let i = 0; i < base.length; i++) {
    const cur = base[i];
    const next = base[i + 1];
    if (next && cur.part === next.part && cur.w === "abd" && (next.w === "al" || next.w === "el" || next.w === "ul")) {
      merged.push({ w: "abd" + next.w, raw: cur.raw + " " + next.raw, part: cur.part });
      i++;
      continue;
    }
    if (next && cur.part === next.part && AL_PREFIX.has(cur.w)) {
      merged.push({ w: cur.w + next.w, raw: cur.raw + " " + next.raw, part: cur.part });
      i++;
      continue;
    }
    merged.push(cur);
  }
  return merged;
}

function parseQuery(query) {
  const rawParts = norm(query).split(" ").filter(Boolean).map((w) => ({ w, raw: w, part: 0 }));
  return normalizeTokens(rawParts).map((t) => t.w);
}

// Does one typed word match one word of a name?
// "exact" when the name word starts with it directly,
// "prefix" when it matches after stripping attached al/ال (no "Spelled" tag, slightly below literal exact),
// "spelled" when it is another spelling/phonetic variant, otherwise null.
function wordMatch(typed, word) {
  if (word.startsWith(typed)) return "exact";
  const st = stripAl(typed);
  const sw = stripAl(word);
  if ((st !== typed || sw !== word) && st.length >= 2 && sw.startsWith(st)) return "prefix";
  if (typed.length < 3 && !(typed === "bu" && word === "abu")) return null;
  const a = skeleton(typed);
  const b = skeleton(word);
  if (a === b) return "spelled";
  if (typed.length >= 4 && a.length >= 3 && b.startsWith(a)) return "spelled";
  if (st !== typed || sw !== word) {
    const sa = skeleton(st);
    const sb = skeleton(sw);
    if (sa === sb || (st.length >= 4 && sa.length >= 3 && sb.startsWith(sa))) return "spelled";
  }
  // Medial Gulf J/Y equivalence (e.g. Majid / Mayid) only when one has j and the other has y.
  if ((typed.includes("j") && word.includes("y")) || (typed.includes("y") && word.includes("j"))) {
    const ja = skeleton(typed.replace(/j/g, "y"));
    const jb = skeleton(word.replace(/j/g, "y"));
    if (ja === jb) return "spelled";
  }
  return null;
}

// The words of a person's name parts, each tagged with which part it came from.
function buildWords(parts) {
  const out = [];
  parts.forEach((part, i) => {
    for (const raw of (part || "").split(/[\s\-–]+/)) {
      const w = norm(raw).replace(/ /g, "");
      if (w) out.push({ w, raw, part: i });
    }
  });
  return normalizeTokens(out);
}

function matchWords(words, typed, partCount) {
  let best = null;
  for (let start = 0; start + typed.length <= words.length; start++) {
    const spelled = [];
    let prefixHits = 0;
    let ok = true;
    for (let k = 0; k < typed.length && ok; k++) {
      const m = wordMatch(typed[k], words[start + k].w);
      if (!m) ok = false;
      else if (m === "spelled") spelled.push(words[start + k].raw);
      else if (m === "prefix") prefixHits++;
    }
    if (!ok) continue;
    const found = { part: words[start].part, spelled, prefixHits };
    if (!best
      || found.spelled.length < best.spelled.length
      || (found.spelled.length === best.spelled.length && found.prefixHits < best.prefixHits)
      || (found.spelled.length === best.spelled.length && found.prefixHits === best.prefixHits && found.part < best.part)) {
      best = found;
    }
  }
  if (best) return best;

  // Spaces typed differently: "Algosaibi" finds "Al Gosaibi", "Abdulrahman" finds "Abd Al Rahman", "Buali" finds "Abu Ali".
  const compact = typed.join("");
  if (compact.length >= 3) {
    const sc = stripAl(compact);
    const skCompact = skeleton(compact);
    for (let part = 0; part < partCount; part++) {
      const fromPart = words.filter((x) => x.part >= part);
      if (!fromPart.length || fromPart[0].part !== part) continue;
      const joined = fromPart.map((x) => x.w).join("");
      if (joined.startsWith(compact)) return { part, spelled: [], prefixHits: 0 };
      const sj = stripAl(joined);
      if ((sc !== compact || sj !== joined) && sc.length >= 2 && sj.startsWith(sc)) return { part, spelled: [], prefixHits: 1 };
      const partOnly = words.filter((x) => x.part === part);
      const partJoined = partOnly.map((x) => x.w).join("");
      if (partJoined.length >= 3 && skeleton(partJoined) === skCompact) {
        return { part, spelled: [partOnly.map((x) => x.raw).join(" ")], prefixHits: 0 };
      }
      if (fromPart.length > partOnly.length && skeleton(joined) === skCompact) {
        return { part, spelled: [fromPart.map((x) => x.raw).join(" ")], prefixHits: 0 };
      }
    }
  }
  return null;
}

function betterMatch(a, b) {
  if (!b) return a;
  if (!a) return b;
  if (a.spelled.length !== b.spelled.length) return a.spelled.length < b.spelled.length ? a : b;
  if ((a.prefixHits || 0) !== (b.prefixHits || 0)) return (a.prefixHits || 0) < (b.prefixHits || 0) ? a : b;
  return a.part <= b.part ? a : b;
}

function matchWithTyped(p, typed, grandfather = "") {
  if (!typed.length) return null;
  let best = matchWords(buildWords([p.first, p.father, p.family]), typed, 3);
  // A family search often omits the father's name.
  if (p.father && typed.length > 1 && (!best || best.part !== 0 || best.spelled.length > 0)) {
    const shorter = matchWords(buildWords([p.first, "", p.family]), typed, 3);
    if (shorter?.part === 0) best = betterMatch(best, shorter);
  }
  // Include grandfather name for disambiguating repeated Bahraini names
  // (e.g. "Mohammed Ahmed Khalid", "Mohammed bin Ahmed bin Khalid", "Mohammed Khalid").
  if (grandfather && (!best || best.part !== 0 || best.spelled.length > 0)) {
    const withGrand = matchWords(buildWords([p.first, p.father, grandfather, p.family]), typed, 4);
    if (withGrand) best = betterMatch(best, withGrand);
    if (p.father && typed.length > 1 && (!best || best.part !== 0 || best.spelled.length > 0)) {
      const skipFather = matchWords(buildWords([p.first, "", grandfather, p.family]), typed, 4);
      if (skipFather?.part === 0) best = betterMatch(best, skipFather);
    }
  }
  return best;
}

// How a person matches what is typed: { part, spelled } or null.
// part is where the match starts (0 means their own first name). spelled lists the words
// in their name that matched only as another spelling, for the "Spelled Yusuf" tag.
export function matchPerson(p, query, grandfather = "") {
  const typed = parseQuery(query);
  const m = matchWithTyped(p, typed, grandfather);
  return m ? { part: m.part, spelled: m.spelled } : null;
}

function grandfatherName(data, ix, p) {
  const dadId = ix.parentsOf(p.id).find((id) => data.people[id]?.gender === "m");
  if (!dadId) return "";
  const dad = data.people[dadId];
  if (!dad) return "";
  if (dad.father) return dad.father;
  const grandId = ix.parentsOf(dadId).find((id) => data.people[id]?.gender === "m");
  return grandId ? data.people[grandId]?.first || "" : "";
}

// Single-source unweighted BFS from `meId` over the shared index for O(V + E) distance ranking.
function distancesFrom(data, ix, meId) {
  const dist = new Map();
  if (!meId || !data.people[meId]) return dist;
  dist.set(meId, 0);
  const queue = [meId];
  for (let qi = 0; qi < queue.length; qi++) {
    const cur = queue[qi];
    const next = dist.get(cur) + 1;
    const ps = ix.parentsOf(cur);
    for (let i = 0; i < ps.length; i++) if (!dist.has(ps[i])) { dist.set(ps[i], next); queue.push(ps[i]); }
    const cs = ix.childrenOf(cur);
    for (let i = 0; i < cs.length; i++) if (!dist.has(cs[i])) { dist.set(cs[i], next); queue.push(cs[i]); }
    const ss = ix.spousesOf(cur);
    for (let i = 0; i < ss.length; i++) if (!dist.has(ss[i].id)) { dist.set(ss[i].id, next); queue.push(ss[i].id); }
  }
  return dist;
}

// Adapter from store.index(data) to kin.js's relationship(..., ix) signature.
function kinAdapter(data, ix) {
  return {
    data,
    gender: (id) => data.people[id]?.gender || null,
    parents: (id) => ix.parentsOf(id),
    children: (id) => ix.childrenOf(id),
    spouse: (a, b) => ix.spouse(a, b),
    spouses: (id) => ix.spousesOf(id).map((s) => s.id),
  };
}

function attachRel(item, data, kinIx, eager) {
  if (!data.meId || !data.people[data.meId]) {
    item.rel = NONE_REL;
    return;
  }
  if (eager) {
    item.rel = relationship(data, data.meId, item.id, kinIx);
    return;
  }
  Object.defineProperty(item, "rel", {
    enumerable: true,
    configurable: true,
    get() {
      const val = relationship(data, data.meId, item.id, kinIx);
      Object.defineProperty(this, "rel", { value: val, enumerable: true, writable: true, configurable: true });
      return val;
    },
  });
}

// Everyone who matches, in two groups like the design:
//   named: their own first name matches ("Named Yousef")
//   other: their father's or family name matches ("Father or family named Yousef")
// Closest relatives come first. People with exactly the same full name are put together
// as one entry { same: true, name, items } so they can be told apart side by side.
export function search(data, query) {
  const typed = parseQuery(query);
  if (!typed.length) return { named: [], other: [], count: 0 };
  const ix = index(data);
  const named = [];
  const other = [];
  for (const p of Object.values(data.people)) {
    const grand = grandfatherName(data, ix, p);
    let m = matchWithTyped(p, typed, grand);
    if (!m && p.nickname) {
      m = matchWithTyped({ ...p, first: p.nickname }, typed, grand);
      if (m) m.spelled = [p.nickname];
    }
    if (!m) continue;
    (m.part === 0 ? named : other).push({ id: p.id, person: p, spelled: m.spelled, _p: m.prefixHits || 0 });
  }
  const total = named.length + other.length;
  if (!total) return { named: [], other: [], count: 0 };

  const dist = distancesFrom(data, ix, data.meId);
  const hops = (x) => (dist.has(x.id) ? dist.get(x.id) : 1e6);
  const order = (a, b) =>
    a.spelled.length - b.spelled.length
    || a._p - b._p
    || hops(a) - hops(b)
    || fullName(a.person).localeCompare(fullName(b.person));

  named.sort(order);
  other.sort(order);

  // Compute full relationship strings eagerly for the top rendered slice, lazily for the rest.
  const kinIx = data.meId && data.people[data.meId] ? kinAdapter(data, ix) : null;
  let budget = REL_EAGER;
  for (const it of named) {
    delete it._p;
    attachRel(it, data, kinIx, budget-- > 0);
  }
  for (const it of other) {
    delete it._p;
    attachRel(it, data, kinIx, budget-- > 0);
  }

  return { named: cluster(named), other: cluster(other), count: total };
}

// Puts people with the same full name together, where the first of them would be.
function cluster(items) {
  const byName = new Map();
  for (const it of items) {
    const key = norm(fullName(it.person));
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(it);
  }
  const out = [];
  const done = new Set();
  for (const it of items) {
    const key = norm(fullName(it.person));
    if (done.has(key)) continue;
    done.add(key);
    const all = byName.get(key);
    out.push(all.length > 1 ? { same: true, name: fullName(it.person), items: all } : it);
  }
  return out;
}

// For names that should be compared, marks the words that are not the same in all of them.
// diffWords(["Mahmoud Saleh Haddad", "Mahmoud Yousef Haddad"]) marks Saleh and Yousef.
// A missing name (null) stays null.
export function diffWords(names) {
  const split = names.map((n) => (n ? n.split(/\s+/).filter(Boolean) : null));
  const present = split.filter(Boolean);
  return split.map((words) => words && words.map((word, i) => ({
    word,
    differs: present.length < split.length || present.some((o) => norm(o[i] || "") !== norm(word)),
  })));
}
