// finder.js
// The relationship finder: pick any two people and see how they are related,
// said both ways round, with the side of the family, the ancestors they share,
// and every person on the line between them.
// On a phone it fills the screen, with a button to see the line on the chart.
// On a Mac it sits down the right of the chart: click one box for From, then another for To.
// The words come from kin.js and the name matching from find.js.

import * as store from "./store.js";
import { relationship, pathWithWords, sideWords, whose, sharedAncestors } from "./kin.js";
import { search, fullName } from "./find.js";
import { h, icon, kicker } from "./ui.js";
import { branchOf, groups, suggestLinks, question } from "./branch.js";
import { showLink, linkIcon } from "./link.js";

const wide = window.matchMedia("(min-width: 700px)");
const mouse = window.matchMedia("(hover: hover) and (pointer: fine)");

export const finderIcon = (cls) => icon('<path d="M3 7h12.5M12.5 4l3 3-3 3M17 13H4.5M7.5 10l-3 3 3 3"/>', cls);
const swapIcon = () => icon('<path d="M7 16V4M4 7l3-3 3 3M13 4v12M10 13l3 3 3-3"/>');
const searchIcon = () => icon('<circle cx="8.5" cy="8.5" r="5.5"/><path d="M12.6 12.6 17 17"/>');
const targetIcon = () => icon('<circle cx="10" cy="10" r="5.5"/><circle cx="10" cy="10" r="1.6" fill="currentColor" stroke="none"/>'
  + '<path d="M10 1.5v3M10 15.5v3M1.5 10h3M15.5 10h3"/>');
const shareIcon = () => icon('<path d="M10 3v9M6.5 6.5 10 3l3.5 3.5M4 11.5v4.5h12v-4.5"/>');

const cap = (text) => text.charAt(0).toUpperCase() + text.slice(1);

let panel = null;
let hooks = null; // { chart(), reveal(ids), onClose() }
let previous = null;
let state = null; // { from, to, picking: null | "from" | "to", query, mini, next, chosen }
let routeBackBtn = null;
let boundWide = false;
// next: which box the next click on the chart fills ("from" first, then "to").
// chosen: the box the person clicked themselves, which a chart click then fills instead.

function syncRouteBackBtn() {
  if (!routeBackBtn) return;
  const show = !!(state && wide.matches && document.body.classList.contains("route-view"));
  routeBackBtn.hidden = !show;
}

// panel: the element the finder draws into (the same one as the person card).
export function init(panelEl, options) {
  panel = panelEl;
  hooks = options;
  routeBackBtn?.remove();
  routeBackBtn = h("button", {
    type: "button",
    class: "route-back-btn",
    hidden: true,
    onclick: () => hooks.onClose(),
  }, "← Back to family tree");
  panel.parentElement?.append(routeBackBtn);
  if (!boundWide) {
    boundWide = true;
    wide.addEventListener("change", () => {
      if (!state) return;
      state.mini = false;
      draw();
      follow();
      syncRouteBackBtn();
    });
  }
}

export const isOpen = () => !!state;

// Opens the finder. With no `to`, it starts by asking who to compare with.
export function open({ from, to } = {}) {
  if (!store.hasPeople()) return;
  previous = hooks.chart().snapshot();
  const me = store.getMe()?.id;
  if (!me && !from && to) [from, to] = [to, null]; // nobody is you: the open card's person starts in From
  from = from && store.getPerson(from) ? from : me || null;
  to = to && to !== from && store.getPerson(to) ? to : null;
  state = { from, to, picking: !from ? "from" : to ? null : "to", query: "", mini: false, stepIndex: 0, pathMode: "primary", next: "from", chosen: null };
  document.body.classList.add("finder-on");
  panel.hidden = false;
  draw();
  panel.scrollTop = 0;
  follow();
}

// Closes it and puts the chart back to normal. The caller hides the panel.
export function close({ restore = true } = {}) {
  if (!state) return;
  state = null;
  document.body.classList.remove("finder-on");
  panel.classList.remove("finder", "full", "mini");
  hooks.chart()?.setPair(null);
  syncRouteBackBtn();
  if (restore && previous && hooks.chart()) hooks.restore(previous);
  previous = null;
}

// The tree changed (an edit, undo or import): draw again, dropping anyone who was deleted.
export function refresh() {
  if (!state) return;
  if (!store.getPerson(state.from)) state.from = store.getMe()?.id;
  if (state.to && !store.getPerson(state.to)) state.to = null;
  if (!state.from || !state.to) state.mini = false;
  if (!state.from && !store.hasPeople()) return hooks.onClose();
  draw();
  follow({ move: false });
}

// Chart clicks fill the active slot. Option-click starts with a new From person.
export function pickFromChart(id, alt) {
  if (!state) return;
  const slot = alt ? "from" : state.chosen || state.picking || state.next;
  if (slot === "from" && !state.chosen) {
    // A new pair: this person is From and To waits for the next click.
    state.from = id;
    state.to = null;
    state.picking = null;
    state.query = "";
    state.next = "to";
    draw();
    panel.scrollTop = 0;
    follow();
    return;
  }
  if (slot === "to" && id === state.from && !state.chosen) return; // the same person again
  set(slot, id);
  state.next = slot === "to" ? "from" : "to";
}

// ---- Choosing people ----

function set(slot, id) {
  const other = slot === "from" ? state.to : state.from;
  // Picking the person already in the other slot swaps them round.
  if (id === other && (!state.to || !state.from)) return;
  if (id === other) {
    [state.from, state.to] = [state.to || state.from, state.from];
  } else {
    state[slot] = id;
  }
  state.picking = null;
  state.chosen = null;
  state.query = "";
  state.pathMode = "primary";
  state.stepIndex = 0;
  draw();
  panel.scrollTop = 0;
  follow();
}

function swap() {
  if (!state.to || !state.from) return;
  [state.from, state.to] = [state.to, state.from];
  state.pathMode = "primary";
  state.stepIndex = 0;
  draw();
  follow({ move: false });
}

function activeRoute(rel) {
  if (state?.pathMode === "alt" && rel.altPath?.length > 1) {
    return {
      path: rel.altPath,
      common: rel.altCommon || [],
      words: rel.altWords || rel.words,
      kind: rel.altKind || rel.kind,
    };
  }
  return { path: rel.path, common: rel.common || [], words: rel.words, kind: rel.kind };
}

// The chart draws the gold line between the two, and on a Mac moves so the whole line shows.
function follow({ move = true, focusStepId = null } = {}) {
  const chart = hooks.chart();
  if (!chart || !state) return;
  const { from, to } = state;
  if (!from || !to || from === to) {
    const leavingPath = document.body.classList.contains("route-view");
    chart.setPair(null);
    syncRouteBackBtn();
    if (leavingPath && previous) hooks.restore(previous);
    return;
  }
  const rel = relationship(store.getData(), from, to);
  const active = activeRoute(rel);
  const ids = active.path.length ? active.path : [from, to];
  const compact = active.path.length && !state.fullTree;
  if (!compact) hooks.reveal(ids);
  chart.setPair(from, to, compact ? ids : null);
  syncRouteBackBtn();
  if (focusStepId) chart.focusRouteStep?.(focusStepId);
  if (move && (wide.matches || state.mini)) {
    // Wait a moment so the panel has its final size before fitting the chart around it.
    requestAnimationFrame(() => {
      if (state?.from === from && state.to === to) {
        chart.fitTo(ids, {floor:compact ? 0.72 : 0.25,focus: focusStepId || from});
        if (focusStepId) chart.centreOn(focusStepId, { animate: true });
      }
    });
  }
}

// ---- Drawing ----

function draw() {
  const data = store.getData();
  const { from, to } = state;
  const full = !wide.matches && !state.mini;
  panel.classList.add("finder");
  panel.classList.toggle("full", full);
  panel.classList.toggle("mini", !wide.matches && state.mini);

  if (!wide.matches && state.mini) return drawMini(data);

  const header = wide.matches
    ? h("div", { class: "finder-head" },
      kicker("Relationship finder"),
      h("button", { class: "icon-btn", "aria-label": "Close the relationship finder", onclick: hooks.onClose }, "×"))
    : h("div", { class: "finder-bar" },
      h("button", { class: "text-btn back-btn", onclick: hooks.onClose }, "‹ Chart"),
      h("h2", { class: "finder-title" }, "Relationship"),
      h("span", {}));

  const body = state.picking ? picker(data) : answer(data);
  panel.replaceChildren(header, h("div", { class: "finder-body" }, pairCard(data), body));

  if (state.picking) {
    const input = panel.querySelector(".finder-search input");
    // On a phone the keyboard only opens if the tap itself focuses the box,
    // which it does here because draw() runs inside the tap.
    input?.focus({ preventScroll: true });
    if (input) input.setSelectionRange(input.value.length, input.value.length);
  }
}

// The From and To boxes, with the swap button between them.
function pairCard(data) {
  const slot = (name, id) => {
    const p = id && data.people[id];
    const isMe = id === data.meId;
    const picking = state.picking === name;
    return h("button", {
      type: "button",
      class: "pair-slot" + (picking ? " picking" : ""),
      "aria-label": `${cap(name)}: ${p ? fullName(p) : "nobody yet"}. Change`,
      onclick: () => {
        state.picking = picking ? null : name;
        state.chosen = state.picking;
        state.query = "";
        draw();
      },
    },
    h("span", { class: "pair-label" }, cap(name)),
    h("span", { class: "pair-text" },
      p
        ? [h("span", { class: "pair-name", dir: "auto" }, isMe ? "You" : fullName(p)),
          h("span", { class: "pair-sub", dir: "auto" }, isMe ? fullName(p) : store.parentsLabel(p) || "Parents not added yet")]
        : [h("span", { class: "pair-name empty-name" }, "Choose someone"),
          h("span", { class: "pair-sub" }, "Tap to search by name")]));
  };
  return h("div", {},
    h("div", { class: "pair" },
      slot("from", state.from),
      h("span", { class: "pair-rule", "aria-hidden": "true" }),
      slot("to", state.to),
      h("button", { type: "button", class: "swap", "aria-label": "Swap From and To", disabled: !state.to || !state.from, onclick: swap }, swapIcon())),
    wide.matches && mouse.matches && h("p", { class: "pair-hint" }, "Select From or To, then choose a person on the chart."));
}

// ---- Choosing someone by name ----

function picker(data) {
  const input = h("input", {
    type: "search",
    class: "search-input",
    dir: "auto",
    value: state.query,
    placeholder: state.picking === "from" ? "Search for From" : "Search for To",
    "aria-label": "Search by name",
    autocomplete: "off",
    autocapitalize: "words",
    spellcheck: "false",
    enterkeyhint: "search",
  });
  const list = h("div", { class: "finder-results" });
  const drawList = () => {
    state.query = input.value;
    list.replaceChildren(...results(data));
  };
  input.addEventListener("input", drawList);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelPick(); }
    if (e.key === "Enter") {
      e.preventDefault();
      list.querySelector(".result")?.click();
    }
  });
  list.replaceChildren(...results(data));
  return h("div", { class: "finder-pick" },
    h("div", { class: "finder-search" },
      h("label", { class: "search-box" }, searchIcon(), input),
      h("button", { type: "button", class: "text-btn plain", onclick: cancelPick }, "Cancel")),
    list);
}

function cancelPick() {
  state.picking = null;
  state.chosen = null;
  state.query = "";
  draw();
}

// Everyone whose name matches, each with whose child they are and what they are to you.
function results(data) {
  const query = state.query.trim();
  const row = (id, extraSub) => {
    const p = data.people[id];
    const rel = relationship(data, data.meId, id);
    const relText = rel.kind === "self" ? "You" : rel.kind === "none" ? "Not connected" : cap(rel.words);
    return h("button", { type: "button", class: "result", onclick: () => set(state.picking, id) },
      h("span", { class: "result-top" },
        h("span", { class: "result-name", dir: "auto" }, fullName(p)),
        data.meId && h("span", { class: "result-rel" + (rel.kind === "none" ? " none" : "") }, relText)),
      h("span", { class: "result-sub", dir: "auto" }, extraSub || store.parentsLabel(p) || "Parents not added yet"));
  };
  if (!query) {
    const quick = [];
    // A short cut back to you, when you are not already in the other box.
    const other = state.picking === "from" ? state.to : state.from;
    if (data.meId && data.meId !== other) quick.push(row(data.meId));
    return [h("p", { class: "search-empty" }, "Type a first name, father’s name or family name."), ...quick];
  }
  const found = search(data, query);
  const other = state.picking === "from" ? state.to : state.from;
  const ids = [...found.named, ...found.other].flatMap((e) => (e.same ? e.items : [e])).map((e) => e.id).filter(id=>id !== other);
  if (found.count && !ids.length) return [h("p",{class:"hint"},"Already selected. Choose a different person.")];
  if (!ids.length) {
    return [h("div", { class: "search-empty" },
      h("p", {}, `No one in the tree is called “${query}”.`),
      h("p", { class: "hint" }, "Try fewer letters, or another way of spelling it."))];
  }
  return [kicker(ids.length === 1 ? "1 match" : `${ids.length} matches`), ...ids.map((id) => row(id, store.parentsLabel(data.people[id], {full:true}) || "Parents not added yet"))];
}

// ---- The answer ----

// "his", "her" or "their", for the second person.
const theirWord = (p) => (p.gender === "m" ? "his" : p.gender === "f" ? "her" : "their");

function answer(data) {
  const { from, to } = state;
  if (!from) return h("p", { class: "empty finder-empty" }, "Choose the first person, in the From box.");
  if (!to) return h("p", { class: "empty finder-empty" },
    wide.matches && mouse.matches ? "Now click who to compare with on the chart, or search in the To box." : "Choose who to compare with, in the To box.");
  if (from === to) return h("p", { class: "empty finder-empty" }, "From and To are the same person. Choose someone else for one of them.");

  const pFrom = data.people[from];
  const pTo = data.people[to];
  const rel = relationship(data, from, to);

  if (rel.kind === "none") {
    return h("section", { class: "finder-answer" },
      kicker("Not connected yet"),
      h("h2", { class: "finder-words" }, "No line between them yet"),
      ...notConnected(data, from, to));
  }

  const back = relationship(data, to, from);
  const toIsMe = to === data.meId;
  const fromIsMe = from === data.meId;
  // "Dana is your", "Dana is Khalid’s", "You are Khalid’s".
  const lead = `${toIsMe ? "You are" : pTo.first + " is"} ${whose(data, from)}`;
  // Said the other way round: "You are her first cousin once removed."
  const backLine = `${fromIsMe ? "You are" : pFrom.first + " is"} ${toIsMe ? "your" : theirWord(pTo)} ${back.words}.`;
  const side = sideWords(data, rel.via, from);
  const also = rel.also.map((o) => {
    const s = sideWords(data, o.via, from);
    return `Also ${whose(data, from)} ${o.words}` + (s ? ", " + s.charAt(0).toLowerCase() + s.slice(1) : "");
  });

  const hasAlt = !!(rel.altPath && rel.altPath.length > 1);
  if (!hasAlt) state.pathMode = "primary";
  const active = activeRoute(rel);
  const pathToggle = hasAlt && h("div", { class: "path-toggle", role: "group", "aria-label": "Choose relationship path" },
    h("button", {
      type: "button",
      class: "seg",
      "aria-pressed": String(state.pathMode !== "alt"),
      onclick: () => { state.pathMode = "primary"; state.stepIndex = 0; draw(); follow(); },
    }, rel.kind === "marriage" ? "Marriage path" : "Direct path"),
    h("button", {
      type: "button",
      class: "seg",
      "aria-pressed": String(state.pathMode === "alt"),
      onclick: () => { state.pathMode = "alt"; state.stepIndex = 0; draw(); follow(); },
    }, rel.altKind === "blood" ? "Blood path" : "Other path"));

  const shareStatus = h("p", { class: "hint finder-share-status", role: "status" });
  const shareBtn = h("button", {
    type: "button",
    class: "btn small with-icon finder-share",
    onclick: () => shareConnectionCard(data, from, to, rel, { lead, backLine, side, active }, shareStatus),
  }, shareIcon(), "Share connection");

  return h("div", {},
    h("section", { class: "finder-answer" },
      kicker(lead),
      h("h2", { class: "finder-words" }, cap(rel.words)),
      h("p", { class: "finder-back" }, backLine),
      side && h("p", { class: "person-side" }, side),
      also.map((t) => h("p", { class: "person-side" }, t))),
    h("div", { class: "finder-actions" },
      !wide.matches && h("button", { type: "button", class: "btn small with-icon primary-btn finder-show", onclick: () => showOnChart(0) },
        targetIcon(), "See path on chart"),
      shareBtn),
    shareStatus,
    pathToggle,
    wide.matches && h("button",{type:"button",class:"text-btn",onclick:()=>{
      state.fullTree = !state.fullTree; draw(); follow();
    }},state.fullTree ? "Show connection only" : "Show in family tree"),
    chain(data, rel, active));
}

// Not connected: which of them is in a separate branch, and a possible link between the two groups.
function notConnected(data, from, to) {
  const g = groups(data);
  const bTo = branchOf(data, to, g);
  const bFrom = branchOf(data, from, g);
  const inBranch = bTo ? to : bFrom ? from : null;
  const branch = bTo || bFrom;
  if (!branch) {
    return [h("p", { class: "finder-back" },
      `There is no line in the tree between ${nameOf(data, from)} and ${nameOf(data, to)} yet. `
      + "Link one of them to a relative of the other, and the answer appears here.")];
  }
  const other = inBranch === to ? from : to;
  const otherIds = g.groupOf.get(other).ids;
  const s = suggestLinks(data, branch.ids, otherIds)[0];
  const out = [h("p", { class: "finder-back" },
    `${fullName(data.people[inBranch])} is in a separate branch, which isn’t joined to your tree yet.`)];
  if (s) {
    out.push(h("div", { class: "branch-suggest finder-suggest" },
      kicker("Possible connection"),
      h("p", { class: "branch-question" }, question(data, s)),
      h("p", { class: "row-sub" }, s.reason),
      h("button", { type: "button", class: "btn small with-icon primary-btn", onclick: () => showLink(s.id, { role: s.role, otherId: s.otherId }) },
        linkIcon(), "Connect them")));
  } else {
    out.push(h("button", { type: "button", class: "btn small with-icon primary-btn finder-show", onclick: () => showLink(inBranch) },
      linkIcon(), `Connect ${data.people[inBranch].first} to tree`));
  }
  return out;
}

// "You" for you, otherwise their full name.
const nameOf = (data, id) => (id === data.meId ? "you" : fullName(data.people[id]));

// "How you’re connected": every step from From to To, each with what they are to From.
function chain(data, rel, active = activeRoute(rel)) {
  const { from } = state;
  const fromIsMe = from === data.meId;
  const steps = pathWithWords(data, from, active.path);
  const common = new Set(active.common);
  const shared = sharedAncestors(data, active.kind === "blood" ? { ...rel, kind: "blood", path: active.path, common: active.common } : rel)
    .map((id) => fullName(data.people[id]));
  const chart = hooks.chart();
  return h("section", { class: "group" },
    h("h3", { class: "group-title" }, fromIsMe ? "How you’re connected" : "How they’re connected"),
    shared.length > 0 && h("p", { class: "finder-shared" },
      (shared.length === 1 ? "Shared ancestor: " : "Shared ancestors: ") + shared.join(" and ")),
    h("ol", { class: "chain plain" }, steps.map((step, i) => {
      const p = data.people[step.id];
      const end = i === 0 || i === steps.length - 1;
      const sub = i === 0 ? (fromIsMe ? "You" : "From")
        : step.id === data.meId && !fromIsMe ? `You, ${whose(data, from)} ${step.words}`
        : fromIsMe ? cap(step.words) : `${cap(whose(data, from))} ${step.words}`;
      const inner = [
        h("span", { class: "chain-dot", "aria-hidden": "true" }),
        h("span", { class: "row-text" },
          h("span", { class: "chain-name", dir: "auto" }, fullName(p)),
          h("span", { class: "row-sub" },
            sub,
            common.has(step.id) && h("span", { class: "tag" }, "Common ancestor"))),
      ];
      return h("li", { class: "chain-step" + (end ? " end" : "") },
        h("div", { class: "chain-row" },
          h("button", {
            type: "button",
            class: "chain-btn",
            onclick: () => {
              if (wide.matches && chart) {
                chart.focusRouteStep?.(step.id);
                chart.centreOn(step.id);
              } else {
                showOnChart(i, step.id);
              }
            },
          }, inner),
          hooks.onJumpToPerson && h("button", {
            type: "button",
            class: "chain-jump",
            "aria-label": `Open ${fullName(p)} in tree`,
            title: `Open ${fullName(p)} in tree`,
            onclick: () => hooks.onJumpToPerson(step.id),
          }, "Open")));
    })));
}

// ---- Phone: the line on the chart, with a small bar to go back to the answer ----

function showOnChart(stepIndex = 0, focusStepId = null) {
  state.mini = true;
  state.stepIndex = stepIndex;
  draw();
  follow({ focusStepId });
}

function drawMini(data) {
  const { from, to } = state;
  const rel = relationship(data, from, to);
  const active = activeRoute(rel);
  const pTo = data.people[to];
  const words = rel.kind === "none" ? "Not connected yet"
    : `${to === data.meId ? "You are" : pTo.first + " is"} ${whose(data, from)} ${active.words}`;
  const ids = active.path;
  let position = Math.max(0, Math.min(state.stepIndex || 0, Math.max(0, ids.length - 1)));
  const posLabel = h("span", { class: "mini-pos", dir: "auto" });
  const prevBtn = h("button", { type: "button", class: "mini-step", "aria-label": "Previous step" }, "‹");
  const nextBtn = h("button", { type: "button", class: "mini-step", "aria-label": "Next step" }, "›");
  const openBtn = hooks.onJumpToPerson && h("button", {
    type: "button",
    class: "text-btn mini-open",
    onclick: () => { if (ids[position]) hooks.onJumpToPerson(ids[position]); },
  }, "Open");
  const updatePos = (focus = false) => {
    state.stepIndex = position;
    const person = data.people[ids[position]];
    posLabel.textContent = `${position + 1} of ${ids.length}` + (person ? ` · ${person.first}` : "");
    if (openBtn) openBtn.textContent = person ? `Open ${person.first}` : "Open";
    prevBtn.disabled = position <= 0;
    nextBtn.disabled = position >= ids.length - 1;
    if (focus && ids[position]) {
      hooks.chart().focusRouteStep?.(ids[position]);
      hooks.chart().centreOn(ids[position]);
    }
  };
  prevBtn.addEventListener("click", () => {
    if (position > 0) { position--; updatePos(true); }
  });
  nextBtn.addEventListener("click", () => {
    if (position < ids.length - 1) { position++; updatePos(true); }
  });
  if (ids.length > 1) updatePos(false);
  panel.replaceChildren(
    h("div", { class: "mini-bar" },
      h("div", { class: "mini-top" },
        h("button", { type: "button", class: "mini-text", onclick: backToAnswer },
          kicker("Relationship"),
          h("span", { class: "mini-words" }, words)),
        h("button", { type: "button", class: "text-btn", onclick: backToAnswer }, "Answer"),
        h("button", { type: "button", class: "icon-btn", "aria-label": "Close the relationship finder", onclick: hooks.onClose }, "×")),
      ids.length > 1 && h("div", { class: "mini-nav" }, prevBtn, posLabel, openBtn, nextBtn)));
}

function backToAnswer() {
  state.mini = false;
  draw();
  panel.scrollTop = 0;
}

// ---- WhatsApp "Share connection" PNG card ----

function wrapCanvasText(ctx, text, maxWidth) {
  const words = String(text || "").split(/\s+/).filter(Boolean);
  if (!words.length) return [""];
  const lines = [];
  let line = words[0];
  for (let i = 1; i < words.length; i++) {
    const test = line + " " + words[i];
    if (ctx.measureText(test).width <= maxWidth) line = test;
    else { lines.push(line); line = words[i]; }
  }
  lines.push(line);
  return lines;
}

function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function renderConnectionCard(data, from, to, rel, { lead, backLine, side, active } = {}) {
  const fromIsMe = from === data.meId;
  const routePath = active?.path?.length ? active.path : rel.path;
  const routeCommon = active?.common || rel.common || [];
  const steps = pathWithWords(data, from, routePath);
  const common = new Set(routeCommon);
  const W = 900;
  const PAD = 48;
  const SERIF = 'Georgia, "Cormorant Garamond", "Iowan Old Style", serif';
  const SANS = '-apple-system, "Source Sans 3", "Helvetica Neue", Arial, sans-serif';

  // Measure pass using an offscreen canvas.
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");

  const headline = `${lead} ${active?.words || rel.words}`;
  ctx.font = `600 44px ${SERIF}`;
  const headlineLines = wrapCanvasText(ctx, headline, W - PAD * 2);
  ctx.font = `italic 24px ${SANS}`;
  const subParts = [backLine, side].filter(Boolean);
  const subLines = subParts.flatMap((t) => wrapCanvasText(ctx, t, W - PAD * 2));

  const headerH = 92 + headlineLines.length * 54 + (subLines.length ? 16 + subLines.length * 32 : 0) + 34;
  const stepH = 82;
  const cardTop = headerH + 36;
  const cardPadY = 34;
  const cardH = cardPadY * 2 + 40 + steps.length * stepH;
  const H = cardTop + cardH + 74;

  const dpr = 2;
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  ctx.scale(dpr, dpr);

  // Warm cream paper background (#f6f1e7).
  ctx.fillStyle = "#f6f1e7";
  ctx.fillRect(0, 0, W, H);

  // Heritage green header (#193c2e).
  ctx.fillStyle = "#193c2e";
  ctx.fillRect(0, 0, W, headerH);

  // Gold accent hairline under the header (#a67c37).
  ctx.fillStyle = "#a67c37";
  ctx.fillRect(0, headerH - 4, W, 4);

  // Header kicker.
  ctx.fillStyle = "#e9c98a";
  ctx.font = `600 18px ${SANS}`;
  ctx.textBaseline = "top";
  ctx.fillText("FAMILY TREE  ·  CONNECTION", PAD, 38);

  // Relationship headline.
  ctx.fillStyle = "#f6f1e7";
  ctx.font = `600 44px ${SERIF}`;
  let y = 78;
  for (const line of headlineLines) {
    ctx.fillText(line, PAD, y);
    y += 54;
  }

  // Reciprocal / side subtitle.
  if (subLines.length) {
    y += 10;
    ctx.fillStyle = "#e9c98a";
    ctx.font = `italic 23px ${SANS}`;
    for (const line of subLines) {
      ctx.fillText(line, PAD, y);
      y += 32;
    }
  }

  // Connection chain card.
  const cardX = PAD;
  const cardW = W - PAD * 2;
  roundRectPath(ctx, cardX, cardTop, cardW, cardH, 16);
  ctx.fillStyle = "#fffdf8";
  ctx.fill();
  ctx.strokeStyle = "#e2d8c4";
  ctx.lineWidth = 2;
  ctx.stroke();

  // Section heading inside card.
  ctx.fillStyle = "#8f6420";
  ctx.font = `600 17px ${SANS}`;
  ctx.fillText(fromIsMe ? "HOW YOU’RE CONNECTED" : "HOW THEY’RE CONNECTED", cardX + 34, cardTop + cardPadY);

  const spineX = cardX + 46;
  const firstStepY = cardTop + cardPadY + 56;

  // Vertical gold spine.
  if (steps.length > 1) {
    ctx.strokeStyle = "#a67c37";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(spineX, firstStepY + 12);
    ctx.lineTo(spineX, firstStepY + (steps.length - 1) * stepH + 12);
    ctx.stroke();
  }

  // Each step in the connection chain.
  steps.forEach((step, i) => {
    const p = data.people[step.id];
    const sy = firstStepY + i * stepH;
    const isEnd = i === 0 || i === steps.length - 1;
    const sub = i === 0 ? (fromIsMe ? "You" : "From")
      : step.id === data.meId && !fromIsMe ? `You, ${whose(data, from)} ${step.words}`
      : fromIsMe ? cap(step.words) : `${cap(whose(data, from))} ${step.words}`;

    // Gold dot.
    ctx.beginPath();
    ctx.arc(spineX, sy + 12, 9, 0, Math.PI * 2);
    ctx.fillStyle = isEnd ? "#a67c37" : "#fffdf8";
    ctx.fill();
    ctx.strokeStyle = "#a67c37";
    ctx.lineWidth = 3;
    ctx.stroke();

    // Person name.
    const textX = spineX + 28;
    const name = fullName(p);
    ctx.fillStyle = "#1e1d1b";
    ctx.font = `600 28px ${SERIF}`;
    ctx.fillText(name, textX, sy - 4, cardW - 108);

    // Role subtitle + Common ancestor tag.
    ctx.fillStyle = "#6d6a64";
    ctx.font = `400 21px ${SANS}`;
    const roleW = ctx.measureText(sub).width;
    ctx.fillText(sub, textX, sy + 32, cardW - 108);

    if (common.has(step.id)) {
      const tagText = "Common ancestor";
      ctx.font = `600 16px ${SANS}`;
      const tagW = ctx.measureText(tagText).width + 20;
      const tagX = Math.min(textX + roleW + 14, cardX + cardW - tagW - 24);
      roundRectPath(ctx, tagX, sy + 31, tagW, 26, 8);
      ctx.fillStyle = "#fbf0dc";
      ctx.fill();
      ctx.fillStyle = "#8f6420";
      ctx.fillText(tagText, tagX + 10, sy + 35);
    }
  });

  // Subtle footer with deep-link cue.
  ctx.fillStyle = "#8f6420";
  ctx.font = `italic 19px ${SERIF}`;
  ctx.textAlign = "center";
  ctx.fillText("Family Tree · Open link to explore your connection", W / 2, H - 46);
  ctx.textAlign = "left";

  return canvas;
}

function connectionShareUrl(from, to) {
  try {
    const u = new URL(location.href);
    u.searchParams.set("from", from);
    u.searchParams.set("to", to);
    return u.toString();
  } catch {
    return "";
  }
}

async function shareConnectionCard(data, from, to, rel, meta, statusEl) {
  statusEl.textContent = "";
  const pFrom = data.people[from];
  const pTo = data.people[to];
  const safe = (s) => String(s || "person").replace(/[\\/:*?"<>|]/g, "").trim() || "person";
  const fname = `${safe(pFrom?.first)} and ${safe(pTo?.first)} connection.png`;
  const title = `${meta.lead} ${meta.active?.words || rel.words}`;
  const shareUrl = connectionShareUrl(from, to);
  const shareText = [title + ".", meta.backLine || "", /^https?:/i.test(shareUrl) ? shareUrl : ""].filter(Boolean).join(" ");
  try {
    const canvas = renderConnectionCard(data, from, to, rel, meta);
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not create image"))), "image/png");
    });
    if (navigator.canShare) {
      const file = new File([blob], fname, { type: "image/png" });
      const payload = { files: [file], title, text: shareText };
      if (/^https?:/i.test(shareUrl)) payload.url = shareUrl;
      if (navigator.canShare({ files: [file] })) {
        try {
          await navigator.share(payload);
          return;
        } catch (err) {
          if (err.name === "AbortError") return;
          // Fall through to PNG download.
        }
      }
    }
    const url = URL.createObjectURL(blob);
    const a = h("a", { href: url, download: fname, hidden: true });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    statusEl.textContent = "Connection card saved as PNG.";
  } catch {
    statusEl.textContent = "Could not create the connection card. Try again.";
  }
}
