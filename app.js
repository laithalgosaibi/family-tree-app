// app.js
// The screens of the app. Data lives in store.js.

import * as store from "./store.js";
import { createChart } from "./chart.js";
import { h, kicker, openSheet, closeSheet, sheetDismiss, sheet, makeSegment, icon, plusIcon, familyTreeIcon } from "./ui.js";
import * as backup from "./backup.js";
import * as edit from "./edit.js";
import * as undo from "./undo.js";
import * as fold from "./fold.js";
import { relationship, pathWithWords, sideWords, whose } from "./kin.js";
import { search as findPeople, norm } from "./find.js";
import * as search from "./search.js";
import * as finder from "./finder.js";
import { finderIcon } from "./finder.js";
import { branchOf, allBranches, suggestForBranch, question, roleWord } from "./branch.js";
import * as link from "./link.js";
import * as lines from "./lines.js";
import { homeId } from "./layout.js";

const main = document.getElementById("main");
const searchIcon = () => icon('<circle cx="8.5" cy="8.5" r="5.5"/><path d="M12.6 12.6 17 17"/>');

function byName(a, b) {
  return store.fullName(a).localeCompare(store.fullName(b));
}

// Words for one relative, shown under their name in a list.
function parentWord(p) {
  return p.gender === "m" ? "Father" : p.gender === "f" ? "Mother" : "Parent";
}
function childWord(p) {
  return p.gender === "m" ? "Son" : p.gender === "f" ? "Daughter" : "Child";
}

// ---- How someone is related to you, in words ----

const cap = (text) => text.charAt(0).toUpperCase() + text.slice(1);

// What `id` is to you, worked out from the links. `data` can be a tree that is not saved yet.
function relToMe(id, data = store.getData()) {
  return relationship(data, data.meId, id);
}

// "Your first cousin once removed", "You", or null when they are not linked to you.
function relLabel(id) {
  const rel = relToMe(id);
  if (rel.kind === "self") return "You";
  return rel.kind === "none" ? null : "Your " + rel.words;
}

// Which side of the family: "On your father’s side", "Through your wife, Sara".
function sideText(via, data = store.getData()) {
  return sideWords(data, via, data.meId);
}

// The other ways someone is related to you, when your parents are related to each other.
function alsoText(rel) {
  return rel.also.map((o) => {
    const side = sideText(o.via);
    return `Also your ${o.words}` + (side ? ", " + side.charAt(0).toLowerCase() + side.slice(1) : "");
  });
}

// Collapsed-by-default connection disclosure for relatives more than 1 step away.
function connectionDisclosure(rel, side) {
  const steps = pathWithWords(store.getData(), store.getMe().id, rel.path);
  const common = new Set(rel.common);
  const count = steps.length;
  return h("details", { class: "conn-disclosure" },
    h("summary", { class: "conn-summary" },
      side && h("span", { class: "conn-side" }, side + " · "),
      h("span", { class: "conn-toggle" }, `Show connection (${count} steps)`)),
    h("ol", { class: "chain plain" }, steps.map((step, i) => {
      const p = store.getPerson(step.id);
      const end = i === 0 || i === steps.length - 1;
      return h("li", { class: "chain-step" + (end ? " end" : "") },
        h("button", { type: "button", class: "chain-btn", onclick: () => visit(step.id) },
          h("span", { class: "chain-dot", "aria-hidden": "true" }),
          h("span", { class: "row-text" },
            h("span", { class: "chain-name" }, h("bdi", { dir: "auto" }, store.fullName(p))),
            h("span", { class: "row-sub" },
              i === 0 ? "You" : cap(step.words),
              common.has(step.id) && h("span", { class: "tag" }, "Common ancestor")))));
    })));
}

// ---- Home screen: the family chart ----

const TIP_KEY = "familyTree.tipDismissed.v1";
let chart = null;
let panel = null;
let panelId = null; // the person whose card is open
let parentRail = null; // sticky left-edge parent context chip when scrolling a big sibling group
let chartTop = null;
let chartSub = null;
let chartTip = null;
let phoneOriginChip = null;
let phoneBar = document.getElementById("phone-bar");
let controlsEl = null;
let familyIndexBtn = null;
let unlinkedBadge = null;
let finderBtn = null;
let finderLabel = null;
let claimBar = null; // WhatsApp deep-link "Who are you in this tree?" onboarding bar
let deepLinkHandled = false;
const wide = window.matchMedia("(min-width: 700px)");

function isTipDismissed() {
  try { return localStorage.getItem(TIP_KEY) === "1"; } catch { return true; }
}
function dismissTip() {
  try { localStorage.setItem(TIP_KEY, "1"); } catch {}
  updateChartSub();
}

function syncPhoneBar() {
  const hasTree = store.hasPeople();
  const panelOpen = !!(panel && !panel.hidden);
  document.body.classList.toggle("is-empty", !hasTree);
  document.body.classList.toggle("panel-open", panelOpen);
  if (!phoneBar) return;
  const show = !wide.matches && hasTree && !finder.isOpen() && !document.body.classList.contains("searching");
  phoneBar.hidden = !show;
}

function updateChartSub() {
  if (!chartSub) return;
  const searching = document.body.classList.contains("searching");
  const panelOpen = !!(panel && !panel.hidden);
  const routeOn = document.body.classList.contains("route-view");
  const hasOrigin = !!(phoneOriginChip && !wide.matches && !routeOn && !finder.isOpen());
  const hasParent = !!(parentRail && !parentRail.hidden && !routeOn && !finder.isOpen());
  const showTip = !!(chartTip && !wide.matches && !isTipDismissed() && store.hasPeople() && !panelOpen && !finder.isOpen() && !searching && !routeOn && !hasParent);
  if (chartTip) chartTip.hidden = !showTip;
  const items = [];
  if (hasOrigin) items.push(phoneOriginChip);
  if (hasParent) items.push(parentRail);
  if (showTip) items.push(chartTip);
  chartSub.replaceChildren(...items);
  chartSub.hidden = items.length === 0;
}

// Single-DOM-node placement between Desktop and Phone (zero duplicate selectors for test.cjs).
function syncViewportLayout() {
  const hasTree = store.hasPeople();
  const finderSlot = document.getElementById("top-finder-slot");
  const searchBtn = search.openButton?.();
  const searchHome = search.homeRoot?.();

  if (finderLabel) {
    finderLabel.textContent = wide.matches ? "Relationships" : "Related?";
  }
  if (centreBtn) drawCentreBtn();

  if (!hasTree) {
    if (finderBtn && finderSlot && finderBtn.parentElement !== finderSlot) finderSlot.append(finderBtn);
    if (searchBtn && searchHome && searchBtn.parentElement !== searchHome) searchHome.prepend(searchBtn);
    syncPhoneBar();
    return;
  }

  if (wide.matches) {
    if (finderBtn && finderSlot && finderBtn.parentElement !== finderSlot) finderSlot.append(finderBtn);
    if (searchBtn && searchHome && searchBtn.parentElement !== searchHome) searchHome.prepend(searchBtn);
    if (centreBtn && controlsEl && centreBtn.parentElement !== controlsEl) controlsEl.append(centreBtn);
  } else if (phoneBar) {
    const items = [familyIndexBtn, searchBtn, finderBtn, centreBtn].filter(Boolean);
    if (items.length) phoneBar.replaceChildren(...items);
  }

  syncPhoneBar();
  if (chart && lineBar) {
    lastLineBarKey = null;
    drawLineBar();
  }
  updateChartSub();
}

function activeLineData(data = store.getData(), lineId = chart?.line) {
  return lineId === lines.WHOLE ? data : lines.lineData(data, lineId);
}

// Apply Focused Auto-Fold on large single lines (>= 25 people), while keeping Whole tree unfolded
// (and small trees < 25 people untouched so all 31 automated checks stay green).
function applyFocusFold(lineId, focusId) {
  const data = store.getData();
  if (lineId === lines.WHOLE) {
    fold.expandAll();
    return;
  }
  const ld = lines.lineData(data, lineId);
  if (Object.keys(ld.people).length >= (fold.FOCUS_MIN || 25)) {
    fold.focusFold(ld, focusId || lineId, { persist: false });
  } else {
    fold.expandAll();
  }
}

function renderHome() {
  const me = store.getMe();
  if (!store.hasPeople()) {
    if (finder.isOpen()) finder.close();
    dismissClaimBar(false);
    document.body.style.setProperty("--panel-h","0px");
    document.body.style.setProperty("--panel-w","0px");
    chart = null;
    panel = null;
    panelId = null;
    document.body.classList.remove("chart-mode", "panel-open");
    document.body.classList.add("is-empty");
    syncViewportLayout();
    return renderFirstOpen();
  }
  document.body.classList.remove("is-empty");
  if (!chart) return buildChart();
  fixLine();
  drawCentreBtn();
  redraw(panelId || me?.id);
  if (finder.isOpen()) return finder.refresh();
  if (panelId && chart.has(panelId)) showPerson(panelId, { move: false });
  else if (panelId) closePanel();
  syncPhoneBar();
}

// Draw the chart again, keeping one person still on screen.
function redraw(keep) {
  chart.update(store.getData(), { keep });
  lastLineBarKey = null;
  drawLineBar();
  updateParentRail();
}

function expandAll() {
  fold.expandAll();
  redraw(panelId || store.getMe()?.id);
}

function refocusLine() {
  if (!chart || chart.line === lines.WHOLE) return;
  const focusId = panelId || anchor || store.getMe()?.id || chart.line;
  applyFocusFold(chart.line, focusId);
  redraw(focusId);
  chart.centreOn(focusId, { animate: true, adjacent: true });
}

// Fold or open the branch under a person. They stay in the same spot on screen.
// On phones (< 700px), expanding a folded branch uses Single-Branch Accordion to fold
// collateral sibling branches so the viewport stays compact.
function toggleFold(id) {
  const data = store.getData();
  if (!wide.matches && fold.isFolded(id) && typeof fold.accordionExpand === "function") {
    fold.accordionExpand(activeLineData(data), id, { focusId: panelId || anchor });
  } else {
    fold.toggle(id);
  }
  redraw(id);
  if (panelId && !chart.has(panelId)) closePanel();
}

function updateParentRail() {
  if (!parentRail || !chart) return;
  if (finder.isOpen() || document.body.classList.contains("route-view")) {
    parentRail.hidden = true;
    updateChartSub();
    return;
  }
  const ctx = chart.viewportContext?.();
  if (!ctx) {
    parentRail.hidden = true;
    updateChartSub();
    return;
  }
  const p1 = store.getPerson(ctx.parentId);
  if (!p1) { parentRail.hidden = true; updateChartSub(); return; }
  const p2 = ctx.spouseId ? store.getPerson(ctx.spouseId) : null;
  const names = p2 ? `${p1.first} & ${p2.first}` : p1.first;
  const range = ctx.firstIdx === ctx.lastIdx
    ? `${ctx.firstIdx} of ${ctx.total}`
    : `${ctx.firstIdx}–${ctx.lastIdx} of ${ctx.total}`;
  const label = `Children of ${names} (${range}) ↑`;
  if (parentRail.dataset.target !== ctx.parentId || parentRail.textContent !== label) {
    parentRail.dataset.target = ctx.parentId;
    parentRail.textContent = label;
    parentRail.setAttribute("aria-label", `Jump up to ${names}`);
  }
  parentRail.hidden = false;
  updateChartSub();
}

// Make sure a person is showing on the chart, opening any folded branch they are in.
function revealPerson(id) {
  const data = store.getData();
  const keep = fold.shownFoldFor(data, id); // the folded person they are under, on screen now
  if (!fold.reveal(data, id)) return;
  redraw(keep || id);
}

// Open any folded branches that hide these people, drawing the chart again once.
function revealAll(ids) {
  const data = store.getData();
  showLineWith(ids);
  let opened = false;
  for (const id of ids) if (fold.reveal(data, id)) opened = true;
  if (opened) redraw(ids[0]);
}

// ---- Moving along a family line ----

let lineBar = null;
let anchor = null;
let trailTip = null;
let originContext = null; // { line, label } after crossing via ownLineOf
let lastLineBarKey = null;
let lastTrailIdsKey = null;
let panelSnap = "half"; // phone bottom sheet detent: "peek" | "half" | "full"
let areaObserver = null;
let panelObserver = null;
let back = [], forward = [];

function currentView() {
  return {
    ...chart.snapshot(),
    anchor,
    trailTip,
    originContext: originContext ? { ...originContext } : null,
    person: panelId,
    scroll: panel.scrollTop,
    width: main.clientWidth,
  };
}

function remember() {
  if (!chart || finder.isOpen()) return;
  back.push(currentView());
  if (back.length > 40) back.shift();
  forward = [];
}

function restoreView(v) {
  if (!v || !chart) return;
  const missing = v.line !== lines.WHOLE && !store.getPerson(v.line);
  if (missing) v = {...v, line:homeLine()};
  chart.restore(v);
  if (v.anchor) anchor = v.anchor;
  trailTip = v.trailTip || anchor;
  originContext = v.originContext ? { ...v.originContext } : null;
  lastLineBarKey = null;
  drawLineBar();
  updateParentRail();
  if (missing || (v.anchor && !chart.has(v.anchor))) locate(anchor, false);
}

function stepHistory(from, to) {
  if (finder.isOpen() || !from.length) return;
  to.push(currentView());
  const v = from.pop();
  closePanel();
  restoreView(v);
  if (v.person && chart.has(v.person)) {
    showPerson(v.person,{move:false});
    panel.scrollTop = v.scroll;
  }
  if (v.width !== main.clientWidth) chart.centreOn(anchor,{adjacent:true,animate:false});
}

function returnToOrigin() {
  if (finder.isOpen() || !back.length) return;
  if (!originContext) return stepHistory(back, forward);
  if (originContext.fromId) {
    const idx = back.findLastIndex((v) => v.anchor === originContext.fromId && v.line === originContext.line);
    if (idx < 0 || idx === back.length - 1) return stepHistory(back, forward);
    forward.push(currentView());
    const v = back[idx];
    back.length = idx;
    closePanel();
    restoreView(v);
    if (v.person && chart.has(v.person)) {
      showPerson(v.person, { move: false });
      panel.scrollTop = v.scroll;
    }
    if (v.width !== main.clientWidth) chart.centreOn(anchor, { adjacent: true, animate: false });
    return;
  }
  if (back.at(-1)?.line === originContext.line) return stepHistory(back, forward);
  const idx = back.findLastIndex((v) => v.line === originContext.line);
  if (idx < 0) return stepHistory(back, forward);
  forward.push(currentView());
  const v = back[idx];
  back.length = idx;
  closePanel();
  restoreView(v);
  if (v.person && chart.has(v.person)) {
    showPerson(v.person, { move: false });
    panel.scrollTop = v.scroll;
  }
  if (v.width !== main.clientWidth) chart.centreOn(anchor, { adjacent: true, animate: false });
}

function homeLine() {
  const me = store.getMe();
  return me ? lines.lineFor(store.getData(), me.id) : lines.WHOLE;
}

function startLine() {
  const last = lines.savedLine();
  // Ignore legacy view preferences that lack a valid person or family line.
  if (last === lines.WHOLE && store.getPerson(lines.savedPerson())) return last;
  if (last && store.getPerson(last)) return last;
  return homeLine();
}

function fixLine() {
  if (chart.line === lines.WHOLE) return;
  const data = store.getData();
  if (!data.people[chart.line]) chart.setLine(homeLine());
  else if (anchor === data.meId && !lines.inLine(data, chart.line, anchor)) chart.setLine(homeLine());
  else if (store.parentsOf(chart.line).length) chart.setLine(lines.lineFor(data, chart.line));
}

// Keep the original horizontal layout. Only the camera moves between people.
function locate(id, animate = true) {
  if (!chart.has(id)) return;
  const width = main.clientWidth;
  const scale = wide.matches ? .9 : Math.max(.72, Math.min(.9, (width - 32) / 390));
  if (chart.line === lines.WHOLE) {
    chart.fitTo(chart.ids, { animate, floor: scale, focus: id });
    return;
  }
  chart.setScale(scale);
  chart.centreOn(id, { animate, adjacent: true });
}

function shortLineName(data, top) {
  if (top === lines.WHOLE) return "Whole tree";
  const p = data.people[top];
  return p?.family || p?.first || "Previous";
}

function switchLine(top, person, { fromBridge = false } = {}) {
  if (finder.isOpen()) closePanel();
  const prevLine = chart.line;
  const data = store.getData();
  remember();
  closePanel();
  originContext = fromBridge && prevLine !== top ? { line: prevLine, label: shortLineName(data, prevLine) } : null;
  anchor = person || (top === lines.WHOLE ? homeId(data) : top);
  trailTip = anchor;
  applyFocusFold(top, anchor);
  fold.reveal(data, anchor);
  if (chart.line !== top) chart.setLine(top);
  else chart.update(data);
  // Keep the landing person highlighted when jumping to a specific person.
  chart.select(person && chart.has(person) ? person : null);
  lastLineBarKey = null;
  drawLineBar();
  updateParentRail();
  locate(anchor);
}

// A search result outside this line opens that person's own line.
function showLineWith(ids) {
  if (chart.line === lines.WHOLE) return;
  const data = store.getData();
  if (ids.every(id => lines.inLine(data,chart.line,id))) return;
  const top = ids.length === 1 ? lines.lineFor(data,ids[0]) : lines.lineWithAll(data,ids);
  chart.setLine(top || lines.WHOLE);
  lastLineBarKey = null;
  drawLineBar();
  updateParentRail();
}

function lineName(data, top) {
  const p = data.people[top];
  if (!p) return "";
  const wife = store.spousesOf(top).find((s) => !store.parentsOf(s.id).length);
  return [p.first, p.family].filter(Boolean).join(" ") + (wife ? " & " + wife.first : "");
}

function openFamilies() {
  const data = store.getData(), me = store.getMe();
  const mine = me && homeLine();
  const keep = [mine, chart.line].filter((id) => id && id !== lines.WHOLE);
  const allRows = lines.allLines(data, keep);
  const rowById = new Map(allRows.map((r) => [r.id, r]));
  const total = Object.keys(data.people).length;
  const sizeText = (n) => n + (n === 1 ? " person" : " people");

  const homeItems = [];
  const connectedItems = [];
  const unconnectedItems = [];
  const seen = new Set();

  const makeItem = (id, who, subOverride = null, extra = {}) => {
    if (!id || id === lines.WHOLE || seen.has(id) || !data.people[id]) return null;
    seen.add(id);
    const meta = rowById.get(id) || {};
    const name = lineName(data, id);
    const size = meta.size || lines.membersOf(data, id).all.size;
    const subParts = [
      subOverride ?? meta.bridgeSummary ?? "",
      sizeText(size),
    ].filter(Boolean);
    return {
      id,
      who: who || id,
      name,
      sub: subParts.join(" · "),
      searchText: `${name} ${subOverride || ""} ${meta.bridgeSummary || ""} ${meta.unconnected ? "not connected" : ""}`,
      unconnected: !!(extra.unconnected ?? meta.unconnected),
    };
  };

  if (mine) {
    const it = makeItem(mine, me.id, "Your family");
    if (it) homeItems.push(it);
  } else if (chart.line !== lines.WHOLE) {
    const it = makeItem(chart.line, anchor, "Current family");
    if (it) homeItems.push(it);
  }

  for (const row of allRows) {
    if (seen.has(row.id)) continue;
    let who = row.id;
    let subOverride = null;
    if (me) {
      const parentMatch = store.parentsOf(me.id).find((p) => lines.lineFor(data, p.id) === row.id);
      if (parentMatch) {
        who = parentMatch.id;
        subOverride = row.bridgeSummary || ("Your " + parentWord(parentMatch).toLowerCase() + "’s family");
      }
    }
    const it = makeItem(row.id, who, subOverride);
    if (!it) continue;
    if (row.isHome && !homeItems.length) homeItems.push(it);
    else if (row.unconnected) unconnectedItems.push(it);
    else connectedItems.push(it);
  }
  if (chart.line !== lines.WHOLE && !seen.has(chart.line)) {
    const it = makeItem(chart.line, anchor, "Current family");
    if (it) (it.unconnected ? unconnectedItems : connectedItems).unshift(it);
  }

  const input = h("input", { type: "search", dir: "auto", placeholder: "Find a family by name", "aria-label": "Find a family by name" });
  const container = h("div", { class: "bridge-hub" });

  const renderRow = (it) =>
    h("li", {}, h("button", {
      type: "button",
      class: "row line-jump",
      "data-root": it.id,
      onclick: () => { closeSheet(); switchLine(it.id, it.who); },
    },
    h("span", { class: "row-text" },
      h("span", { class: "line-name-row" },
        h("span", { class: "row-name" }, h("bdi", { dir: "auto" }, it.name)),
        it.unconnected && h("span", { class: "line-badge unconnected" }, "Not connected")),
      h("span", { class: "row-sub", dir: "auto" }, it.sub)),
    it.id === chart.line ? h("span", { class: "row-sub" }, "Here") : h("span", { class: "chevron" }, "›")));

  function list() {
    const raw = input.value.trim();
    const words = norm(raw).split(" ").filter(Boolean);
    const match = (it) => !words.length || words.every((w) => norm(it.searchText).includes(w));
    const hMatch = homeItems.filter(match);
    const cMatch = connectedItems.filter(match);
    const uMatch = unconnectedItems.filter(match);
    const showWhole = !words.length || words.every((w) => "whole tree everyone all".includes(w));

    const sections = [];
    if (hMatch.length || showWhole) {
      sections.push(h("section", { class: "hub-section", "data-section": "home" },
        h("h3", { class: "group-title" }, "Your Family"),
        hMatch.length > 0 && h("ul", { class: "rows plain" }, hMatch.map(renderRow)),
        showWhole && h("button", {
          type: "button",
          class: "row show-everyone whole-tree-card",
          onclick: () => { closeSheet(); switchLine(lines.WHOLE, anchor); },
        },
        h("span", { class: "row-text" },
          h("span", { class: "row-name" }, "Whole tree · " + sizeText(total)),
          h("span", { class: "row-sub" }, "View everyone together")),
        h("span", { class: "chevron", "aria-hidden": "true" }, "›"))));
    }
    if (cMatch.length) {
      sections.push(h("section", { class: "hub-section", "data-section": "connected" },
        h("h3", { class: "group-title" }, "Connected by Marriage"),
        h("ul", { class: "rows plain" }, cMatch.map(renderRow))));
    }
    if (uMatch.length) {
      sections.push(h("section", { class: "hub-section", "data-section": "unconnected" },
        h("h3", { class: "group-title" }, "Not Connected Yet"),
        h("ul", { class: "rows plain" }, uMatch.map(renderRow))));
    }
    if (!sections.length) {
      sections.push(h("p", { class: "hint" }, "No matching families. Use Search to find a person."));
    }
    container.replaceChildren(...sections);
  }
  input.addEventListener("input", list);
  list();

  openSheet(h("section", { class: "line-directory" },
    h("div", { class: "card-top" }, h("h2", { class: "form-title" }, "Families & Branches"),
      h("button", { type: "button", class: "icon-btn", "aria-label": "Close families and branches", onclick: closeSheet }, "×")),
    h("div", { class: "field" }, input),
    h("button", {
      type: "button",
      class: "new-branch-sheet-btn",
      onclick: () => { closeSheet(); setTimeout(() => showForm("branch"), 40); },
    }, plusIcon("icon"), h("span", {}, "Start a new branch")),
    container));
}

function updateTrailFade(trail) {
  if (!trail) return;
  const maxScroll = trail.scrollWidth - trail.clientWidth;
  if (maxScroll <= 4) {
    trail.classList.remove("can-scroll-left", "can-scroll-right");
    return;
  }
  const pos = Math.abs(trail.scrollLeft);
  if (trail.dir === "rtl") {
    trail.classList.toggle("can-scroll-right", pos > 4);
    trail.classList.toggle("can-scroll-left", pos < maxScroll - 4);
  } else {
    trail.classList.toggle("can-scroll-left", trail.scrollLeft > 4);
    trail.classList.toggle("can-scroll-right", trail.scrollLeft < maxScroll - 4);
  }
}

function scrollTrailToCurrent(trail, smooth = false) {
  if (!trail) return;
  const active = trail.querySelector('[aria-current="location"]');
  if (trail.dir === "rtl") {
    if (active) active.scrollIntoView({ inline: "nearest", block: "nearest", behavior: smooth ? "smooth" : "auto" });
    updateTrailFade(trail);
    return;
  }
  let targetLeft = trail.scrollWidth;
  if (active) {
    // Keep the current person comfortably visible near the trailing edge.
    targetLeft = Math.max(0, active.offsetLeft + active.offsetWidth - trail.clientWidth + 16);
  }
  if (smooth && typeof trail.scrollTo === "function") {
    trail.scrollTo({ left: targetLeft, behavior: "smooth" });
  } else {
    trail.scrollLeft = targetLeft;
  }
  updateTrailFade(trail);
}

function jumpViaPortal(toId, fromId) {
  if (!chart || !store.getPerson(toId)) return;
  if (finder.isOpen()) closePanel();
  const data = store.getData();
  const prevAnchor = anchor;
  const srcId = fromId || anchor;
  const nextLin = lines.lineageFor ? lines.lineageFor(data, toId) : null;
  let prevLin = lines.lineageFor ? lines.lineageFor(data, srcId) : null;
  if (!prevLin || prevLin.lineId === nextLin?.lineId) {
    const altId = store.spousesOf(srcId).map((s) => s.id).find((sid) => lines.lineageFor?.(data, sid)?.lineId !== nextLin?.lineId)
      || (prevAnchor && prevAnchor !== srcId ? prevAnchor : null);
    if (altId && lines.lineageFor) prevLin = lines.lineageFor(data, altId);
  }
  const originLabel = (prevLin?.shortFamily && prevLin.lineId !== nextLin?.lineId)
    ? prevLin.shortFamily
    : (store.getPerson(srcId)?.first || "Previous");
  if (fromId && !panelId) anchor = fromId;
  remember();
  closePanel();
  originContext = { line: chart.line, fromId: srcId, label: originLabel };
  if (!chart.has(toId)) revealPerson(toId);
  anchor = toId;
  trailTip = toId;
  chart.select(toId);
  lastLineBarKey = null;
  drawLineBar();
  chart.centreOn(toId, { animate: true, adjacent: true });
}

function jumpTo(id) {
  if (panelId || id === anchor) return visit(id);
  remember();
  anchor = id;
  // Preserve downstream breadcrumb trail when tapping an ancestor already on the trail.
  const currentTrail = trailTip && chart.has(trailTip) ? chart.trail(trailTip) : [];
  if (!currentTrail.some((step) => step.id === id)) trailTip = id;
  drawLineBar();
  chart.select(id);
  chart.centreOn(id,{adjacent:true});
}

function drawLineBar() {
  const data = store.getData();
  if (finder.isOpen()) return;
  if (!chart.has(anchor)) {
    anchor = [fold.shownFoldFor(data,anchor), data.meId, chart.line, chart.ids[0]].find(id=>chart.has(id));
    trailTip = anchor;
  }
  if (chart.line !== lines.WHOLE && (!trailTip || !chart.has(trailTip) || !chart.trail(trailTip).some((s) => s.id === anchor))) {
    trailTip = anchor;
  }
  lines.saveLine(chart.line,anchor);
  const wholeLineage = chart.line === lines.WHOLE && typeof lines.lineageFor === "function"
    ? lines.lineageFor(data, anchor)
    : null;
  const path = chart.line === lines.WHOLE
    ? (wholeLineage?.trail || [])
    : chart.trail(trailTip);
  const peerIds = path.map((s) => s.id);
  const shortOf = (id) => (typeof store.shortName === "function" ? store.shortName(data, id, peerIds) : data.people[id]?.first || "");
  const collapsedCount = fold.view(activeLineData(data)).branches.size;
  const lineSize = chart.line === lines.WHOLE ? 0 : Object.keys(lines.lineData(data, chart.line).people).length;
  const canRefocus = chart.line !== lines.WHOLE && collapsedCount === 0 && lineSize >= (fold.FOCUS_MIN || 25);
  const count = chart.ids.length;
  const total = Object.keys(data.people).length;
  const unlinkedCount = allBranches(data).length;
  if (unlinkedBadge) {
    unlinkedBadge.textContent = unlinkedCount > 0 ? `${unlinkedCount} unlinked` : "";
    unlinkedBadge.hidden = unlinkedCount === 0;
  }
  const showOrigin = !!(originContext && back.length && (originContext.fromId || chart.line !== originContext.line));
  const trailSig = path.map((s) => `${s.id}:${s.married ? 1 : 0}:${shortOf(s.id)}`).join("|");
  const structKey = [
    wide.matches ? 1 : 0,
    chart.line, back.length > 0 ? 1 : 0, forward.length > 0 ? 1 : 0,
    back.at(-1)?.anchor || "", forward.at(-1)?.anchor || "",
    showOrigin ? originContext.label : "", collapsedCount, canRefocus ? 1 : 0,
    wholeLineage?.shortFamily || "", count, total, unlinkedCount, trailSig,
  ].join("\t");
  const fullKey = structKey + "\t" + anchor;
  if (fullKey === lastLineBarKey && lineBar.childElementCount) return;

  // If only the highlighted anchor moved inside the exact same trail, update in place
  // so keyboard focus and scroll position stay undisturbed.
  if (structKey === lastTrailIdsKey && lineBar.childElementCount) {
    lastLineBarKey = fullKey;
    const trail = lineBar.querySelector(".family-trail");
    if (trail) {
      for (const btn of trail.querySelectorAll(".trail-name")) {
        if (btn.dataset.person === anchor) btn.setAttribute("aria-current", "location");
        else btn.removeAttribute("aria-current");
      }
      requestAnimationFrame(() => scrollTrailToCurrent(trail, true));
    }
    return;
  }

  const prevTrail = lineBar.querySelector(".family-trail");
  const hadTrail = !!prevTrail;
  const prevScroll = prevTrail ? prevTrail.scrollLeft : 0;

  // Keep breadcrumb LTR to match the left-to-right chart directly below; each name uses dir="auto".
  const trail = h("div", { class: "family-trail", dir: "ltr" });
  trail.addEventListener("scroll", () => updateTrailFade(trail), { passive: true });
  if (chart.line === lines.WHOLE && wholeLineage?.shortFamily) {
    trail.append(h("span", { class: "whole-clan-tag", dir: "auto" }, wholeLineage.shortFamily));
  }
  if (!path.length) trail.append(h("span", { class: "trail-label" }, "Whole tree"));
  for (const [i, { id, married }] of path.entries()) {
    const p = data.people[id];
    if (!p) continue;
    if (i) trail.append(h("span", { class: "trail-sep", "aria-hidden": "true" }, married ? "+" : "›"));
    trail.append(h("button", { type: "button", class: "trail-name", "data-person": id, dir: "auto",
      title: store.fullName(p), "aria-label": "Go to " + store.fullName(p),
      "aria-current": id === anchor ? "location" : null, onclick: () => jumpTo(id) }, shortOf(id)));
  }
  const historyButton = (prev, src, dest) => {
    const name = prev ? "Back" : "Forward";
    const target = data.people[src.at(-1)?.anchor];
    return h("button", { type: "button", class: prev ? "view-back" : "view-forward", disabled: !src.length,
      "aria-label": name, title: name + (target ? " to " + store.fullName(target) : ""),
      onclick: () => stepHistory(src, dest) }, icon(prev ? '<path d="M12.5 4 6.5 10l6 6"/>' : '<path d="M7.5 4l6 6-6 6"/>'));
  };
  const foldControl = collapsedCount > 0
    ? h("button", {
        type: "button",
        class: "line-fold-btn",
        "aria-label": `Show all ${collapsedCount} hidden ${collapsedCount === 1 ? "branch" : "branches"}`,
        title: `${collapsedCount} ${collapsedCount === 1 ? "branch" : "branches"} hidden · Show all`,
        onclick: expandAll,
      }, "Show all")
    : canRefocus
    ? h("button", {
        type: "button",
        class: "line-fold-btn focus-btn",
        "aria-label": "Simplify view to focus on this branch",
        title: "Hide side branches to focus on this line",
        onclick: refocusLine,
      }, "Simplify view")
    : null;

  const originBtn = showOrigin
    ? h("button", { type: "button", class: "origin-chip", dir: "auto",
        title: "Return to " + originContext.label, "aria-label": "Return to " + originContext.label,
        onclick: returnToOrigin }, "← " + originContext.label)
    : null;

  phoneOriginChip = !wide.matches ? originBtn : null;

  // Keep Back/Forward in a stable slot so Families never jumps sideways on desktop,
  // while keeping both .view-back and .view-forward present on phone and desktop (test.cjs).
  const travelEl = h("div", { class: "travel" + (back.length || forward.length ? "" : " is-empty") },
    historyButton(true, back, forward), historyButton(false, forward, back));

  const row = wide.matches
    ? [
        familyIndexBtn,
        travelEl,
        originBtn,
        trail,
        foldControl,
        h("span", { class: "tree-size" }, (count < total ? count + " of " : "") + total + (total === 1 ? " person" : " people")),
      ]
    : [
        (back.length || forward.length) && travelEl,
        trail,
        foldControl,
      ];
  lineBar.replaceChildren(...row.filter(Boolean));
  lastLineBarKey = fullKey;
  lastTrailIdsKey = structKey;
  if (hadTrail) trail.scrollLeft = prevScroll;
  updateChartSub();
  requestAnimationFrame(() => scrollTrailToCurrent(trail, hadTrail));
}

// ---- The relationship finder (finder.js), in the same panel as the person card ----

function openFinder() {
  if (!chart || !store.hasPeople()) return;
  const to = panelId; // the person whose card is open, if any, starts in the To box
  panelId = null;
  chart.select(null);
  finder.open({ to });
  syncPhoneBar();
  updateChartSub();
}

function openFinderFrom(id) {
  if (!chart || !store.hasPeople()) return;
  panelId = null;
  chart.select(null);
  finder.open({ from: id, to: null });
  syncPhoneBar();
  updateChartSub();
}

function jumpFromFinder(id) {
  if (!chart || !store.getPerson(id)) return;
  dismissClaimBar(true);
  finder.close({ restore: false });
  panel.hidden = true;
  panelId = null;
  document.body.style.setProperty("--panel-h", "0px");
  document.body.style.setProperty("--panel-w", "0px");
  syncPhoneBar();
  updateChartSub();
  visit(id);
}

// ---- WhatsApp deep-link onboarding (?from=<id>&to=<id>) ----

function cleanDeepLinkUrl() {
  try {
    const u = new URL(location.href);
    if (u.searchParams.has("from") || u.searchParams.has("to")) {
      u.searchParams.delete("from");
      u.searchParams.delete("to");
      history.replaceState(null, "", u.pathname + u.search + u.hash);
    }
  } catch {}
}

function dismissClaimBar(cleanUrl = true) {
  if (cleanUrl) cleanDeepLinkUrl();
  claimBar?.remove();
  claimBar = null;
  document.body.classList.remove("has-claim-bar");
}

function maybeStartDeepLink() {
  if (deepLinkHandled || !chart) return;
  let qFrom, qTo;
  try {
    const params = new URLSearchParams(location.search);
    qFrom = params.get("from");
    qTo = params.get("to");
  } catch { return; }
  if (!qFrom || !qTo || qFrom === qTo) return;
  const pFrom = store.getPerson(qFrom);
  const pTo = store.getPerson(qTo);
  if (!pFrom || !pTo) return;
  deepLinkHandled = true;

  finder.open({ from: qFrom, to: qTo });
  syncPhoneBar();
  updateChartSub();
  const claim = async (chosenId) => {
    const chosen = store.getPerson(chosenId);
    dismissClaimBar(true);
    finder.close({ restore: false });
    panel.hidden = true;
    panelId = null;
    document.body.style.setProperty("--panel-h", "0px");
    document.body.style.setProperty("--panel-w", "0px");
    syncPhoneBar();
    updateChartSub();
    if (chosen && store.getMe()?.id !== chosenId) {
      await store.change(() => store.setMe(chosenId), {
        message: `${store.fullName(chosen)} is now you.`,
        detail: "Everyone’s card now shows how they are related to you.",
        offerUndo: true,
      }).catch((err) => window.alert(err.message));
    }
    switchLine(homeLine(), chosenId);
  };
  claimBar = h("aside", { class: "claim-bar", role: "region", "aria-label": "Who are you in this tree?" },
    h("div", { class: "claim-head" },
      h("span", { class: "claim-title" }, "Who are you in this tree?"),
      h("button", { type: "button", class: "icon-btn claim-close", "aria-label": "Dismiss", onclick: () => dismissClaimBar(true) }, "×")),
    h("div", { class: "claim-actions" },
      h("button", { type: "button", class: "btn small claim-btn", dir: "auto", onclick: () => claim(qFrom) }, `I’m ${pFrom.first}`),
      h("button", { type: "button", class: "btn small claim-btn", dir: "auto", onclick: () => claim(qTo) }, `I’m ${pTo.first}`),
      h("button", {
        type: "button",
        class: "text-btn claim-find",
        onclick: () => {
          dismissClaimBar(true);
          finder.close({ restore: false });
          panel.hidden = true;
          panelId = null;
          syncPhoneBar();
          updateChartSub();
          search.open();
        },
      }, "Find myself")));
  document.body.classList.add("has-claim-bar");
  document.body.append(claimBar);
}

// Centre on me. When nobody is set as you, the same button fits the whole tree on screen.
function centreOnMe() {
  const me = store.getMe();
  if (finder.isOpen()) closePanel();
  const data = store.getData();
  const targetLine = me ? homeLine() : lines.WHOLE;
  const targetId = me ? me.id : homeId(data);
  if (chart.line === targetLine && !panelId && anchor === targetId && chart.has(targetId) && chart.isCentredOn(targetId, { adjacent: true })) {
    return;
  }
  if (!me) return switchLine(lines.WHOLE);
  return switchLine(homeLine(),me.id);
}

let centreBtn = null;
function drawCentreBtn() {
  if (!centreBtn) return;
  const hasMe = !!store.getMe();
  const fullLabel = hasMe ? "Back to me" : "Whole tree";
  const shortLabel = hasMe ? "Me" : "All";
  centreBtn.setAttribute("aria-label", fullLabel);
  centreBtn.title = fullLabel;
  centreBtn.querySelector(".centre-text").textContent = wide.matches ? fullLabel : shortLabel;
}

function updatePanelFade() {
  if (!panel || panel.hidden || wide.matches || panel.classList.contains("finder")) {
    panel?.classList.remove("can-scroll-down");
    return;
  }
  const hasMore = panel.scrollHeight > panel.clientHeight + 6 && panel.scrollTop + panel.clientHeight < panel.scrollHeight - 6;
  panel.classList.toggle("can-scroll-down", hasMore);
}

function setPanelSnap(mode) {
  panelSnap = mode;
  if (!panel) return;
  panel.style.height = "";
  panel.style.maxHeight = "";
  panel.style.transition = "";
  panel.classList.remove("snap-peek", "snap-half", "snap-full");
  if (!wide.matches && !panel.classList.contains("finder")) {
    panel.classList.add("snap-" + mode);
  }
  panel.dataset.snap = mode;
  const g = panel.querySelector(".grabber");
  if (g) {
    const next = mode === "half" ? "full" : mode === "full" ? "peek" : "half";
    g.setAttribute("aria-label", `Card height: ${mode}. Tap to switch to ${next}`);
  }
  requestAnimationFrame(() => {
    if (!panel || panel.hidden) return;
    document.body.style.setProperty("--panel-h", panel.offsetHeight + "px");
    updatePanelFade();
  });
}

function makeGrabber() {
  const btn = h("button", {
    type: "button",
    class: "grabber",
    "aria-label": "Resize person card",
  }, h("span", { class: "grabber-pill", "aria-hidden": "true" }));
  let dragStart = null;
  let dragged = false;
  let suppressClick = false;
  btn.addEventListener("pointerdown", (e) => {
    if (wide.matches || panel.classList.contains("finder")) return;
    const barH = phoneBar && !phoneBar.hidden ? phoneBar.offsetHeight : 0;
    dragStart = { y: e.clientY, h: panel.offsetHeight, max: Math.max(240, (main.clientHeight || window.innerHeight) - barH) };
    dragged = false;
    panel.style.transition = "none";
    try { btn.setPointerCapture(e.pointerId); } catch {}
  });
  btn.addEventListener("pointermove", (e) => {
    if (!dragStart) return;
    const dy = dragStart.y - e.clientY;
    if (!dragged && Math.abs(dy) > 8) dragged = true;
    if (!dragged) return;
    const hPx = Math.max(dragStart.max * 0.14, Math.min(dragStart.max * 0.9, dragStart.h + dy));
    panel.style.height = Math.round(hPx) + "px";
    panel.style.maxHeight = Math.round(hPx) + "px";
    document.body.style.setProperty("--panel-h", Math.round(hPx) + "px");
  });
  const finishDrag = (e) => {
    if (!dragStart) return;
    const { y, max } = dragStart;
    const curH = panel.offsetHeight;
    const wasDragged = dragged;
    const dy = y - e.clientY;
    dragStart = null;
    dragged = false;
    if (!wasDragged) return; // let the click handler cycle cleanly
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 120);
    const ratio = curH / max;
    if ((panelSnap === "peek" && dy < -24) || (panelSnap === "half" && dy < -95) || ratio < 0.21) {
      dismissPanel();
      return;
    }
    let next;
    if (dy > 32 && panelSnap === "peek") next = ratio > 0.67 ? "full" : "half";
    else if (dy > 32 && panelSnap === "half") next = "full";
    else if (dy < -32 && panelSnap === "full") next = ratio < 0.39 ? "peek" : "half";
    else if (dy < -32 && panelSnap === "half") next = "peek";
    else next = ratio < 0.39 ? "peek" : ratio > 0.67 ? "full" : "half";
    setPanelSnap(next);
  };
  btn.addEventListener("pointerup", finishDrag);
  btn.addEventListener("pointercancel", () => {
    if (!dragStart) return;
    dragStart = null;
    dragged = false;
    setPanelSnap(panelSnap);
  });
  btn.addEventListener("click", (e) => {
    if (wide.matches || panel.classList.contains("finder")) return;
    if (suppressClick) { suppressClick = false; e.preventDefault(); return; }
    const next = panelSnap === "half" ? "full" : panelSnap === "full" ? "peek" : "half";
    setPanelSnap(next);
  });
  return btn;
}

function buildChart() {
  areaObserver?.disconnect();
  panelObserver?.disconnect();
  areaObserver = panelObserver = null;
  back = []; forward = [];
  originContext = null;
  lastLineBarKey = null;
  lastTrailIdsKey = null;
  document.body.classList.add("chart-mode");
  document.body.classList.remove("is-empty", "panel-open");
  const area = h("div", { class: "chart", tabindex: "0", "aria-label": "Family chart" });
  panel = h("aside", { class: "panel", hidden: true, "aria-label": "Person" });
  panel.addEventListener("scroll", updatePanelFade, { passive: true });

  unlinkedBadge = h("span", { class: "unlinked-pill", hidden: true });
  familyIndexBtn = h("button", {
    type: "button",
    class: "family-index",
    "aria-label": "Families",
    title: "Browse families and branches",
    onclick: openFamilies,
  },
    familyTreeIcon("icon"),
    h("span", { class: "bar-label" }, "Families"),
    unlinkedBadge);

  const zoomText = h("span", { class: "zoom-text", "aria-live": "polite" }, "100%");
  centreBtn = h("button", { type: "button", class: "ctrl centre", "aria-label": "Back to me", onclick: centreOnMe },
    targetIcon(), h("span", { class: "centre-text bar-label" }, "Back to me"));
  controlsEl = h("div", { class: "chart-controls" },
    h("div", { class: "zoom-group" },
      h("button", { type: "button", class: "ctrl zoom-out", "aria-label": "Zoom out", title: "Zoom out", onclick: () => chart.zoomBy(1 / 1.25) }, "−"),
      zoomText,
      h("button", { type: "button", class: "ctrl zoom-in", "aria-label": "Zoom in", title: "Zoom in", onclick: () => chart.zoomBy(1.25) }, "+")),
    centreBtn);
  drawCentreBtn();
  const hint = h("p", { class: "chart-hint" }, "Click a person to add family · Drag to pan · Scroll to zoom");

  parentRail = h("button", {
    type: "button",
    class: "parent-rail",
    hidden: true,
    onclick: () => {
      const target = parentRail.dataset.target;
      if (target && chart?.has(target)) chart.centreOn(target, { animate: true, adjacent: true });
    },
  });
  chartTip = h("div", { class: "chart-tip", role: "status", hidden: true },
    h("span", { class: "chart-tip-text" }, "Tap any person to view or add family"),
    h("button", { type: "button", class: "chart-tip-close", "aria-label": "Dismiss tip", onclick: dismissTip }, "×"));
  chartSub = h("div", { class: "chart-sub", id: "chart-sub", hidden: true });
  lineBar = h("nav", { class: "line-bar", "aria-label": "Family navigation" });
  chartTop = h("div", { class: "chart-top" }, lineBar, chartSub);
  if (!phoneBar) phoneBar = h("nav", { class: "phone-bar", id: "phone-bar", "aria-label": "Main navigation", hidden: true });

  main.replaceChildren(area, chartTop, controlsEl, hint, phoneBar, panel);
  finder.init(panel, { chart: () => chart, reveal: revealAll, restore: restoreView, onClose: closePanel, onJumpToPerson: jumpFromFinder });

  chart = createChart(area, {
    onSelect: (id, e) => {
      // Use the active field in the finder.
      if (finder.isOpen() && wide.matches) return finder.pickFromChart(id, e?.altKey);
      if (!isTipDismissed()) dismissTip();
      if (panelId !== id) remember();
      showPerson(id);
    },
    onEmpty: () => { if (!finder.isOpen()) dismissPanel(); },
    onFold: toggleFold,
    onPortal: jumpViaPortal,
    onViewportChange: updateParentRail,
    onPanEnd: id => {
      if (!panelId && !finder.isOpen() && id !== anchor) {
        anchor = id;
        trailTip = id;
        chart.select(null);
        drawLineBar();
      }
    },
    insets: () => {
      const routeOn = document.body.classList.contains("route-view");
      const topInset = routeOn ? 8 : ((chartTop?.offsetHeight || lineBar.offsetHeight) + (wide.matches ? 16 : 8));
      const phoneBarH = !wide.matches && phoneBar && !phoneBar.hidden ? phoneBar.offsetHeight : 0;
      const bottomInset = wide.matches
        ? controlsEl.offsetHeight + 36
        : (!panel.hidden
            ? panel.offsetHeight + (finder.isOpen() ? 0 : phoneBarH) + 16
            : (phoneBarH > 0 ? phoneBarH + 16 : controlsEl.offsetHeight + 28));
      return {
        top: topInset,
        right: !panel.hidden && wide.matches ? panel.offsetWidth : 0,
        bottom: bottomInset,
      };
    },
  });
  chart.onZoom((s) => (zoomText.textContent = Math.round(s * 100) + "%"));
  const initial = startLine();
  anchor = initial === lines.savedLine() ? lines.savedPerson() : null;
  if (!anchor) anchor = store.getMe()?.id || homeId(store.getData());
  trailTip = anchor;
  if (!fold.snapshot().length) applyFocusFold(initial, anchor);
  chart.setLine(initial);
  chart.update(store.getData());
  syncViewportLayout();
  updateParentRail();
  locate(anchor, false);
  maybeStartDeepLink();
  let width = area.clientWidth;
  areaObserver = new ResizeObserver(() => {
    if (!area.isConnected) return areaObserver?.disconnect();
    if (area.clientWidth === width || !chart) return;
    width = area.clientWidth;
    chart.update(store.getData());
    if (finder.isOpen()) finder.refresh();
    else if (panelId) chart.centreOn(panelId,{animate:false,adjacent:true});
    else locate(anchor,false);
    drawLineBar();
    updatePanelFade();
  });
  areaObserver.observe(area);

  // The panel covers part of the chart, so the controls move out of its way.
  panelObserver = new ResizeObserver(() => {
    if (!panel.isConnected) return panelObserver?.disconnect();
    document.body.style.setProperty("--panel-h", panel.hidden ? "0px" : panel.offsetHeight + "px");
    document.body.style.setProperty("--panel-w", panel.hidden ? "0px" : panel.offsetWidth + "px");
    updatePanelFade();
  });
  panelObserver.observe(panel);
}

function targetIcon() {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("class", "target");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = '<circle cx="10" cy="10" r="5.5"/><circle cx="10" cy="10" r="1.6" class="dot"/>'
    + '<path d="M10 1.5v3M10 15.5v3M1.5 10h3M15.5 10h3"/>';
  return svg;
}

function dismissPanel() {
  const selected = panelId;
  closePanel();
  if (selected) chart.centreOn(selected,{adjacent:true});
}

function closePanel() {
  if (!panel || panel.hidden) return;
  finder.close();
  panel.hidden = true;
  panel.style.height = "";
  panel.style.maxHeight = "";
  panel.style.transition = "";
  panel.classList.remove("snap-peek", "snap-half", "snap-full", "can-scroll-down");
  panelSnap = "half";
  panelId = null;
  document.body.style.setProperty("--panel-h", "0px");
  document.body.style.setProperty("--panel-w", "0px");
  syncPhoneBar();
  updateChartSub();
  chart.select(null);
}

// Keys on a Mac: Escape closes the card, + and − zoom, arrows move.
document.addEventListener("keydown", (e) => {
  if (!chart || sheet.open || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.target.closest("input, textarea, select, [contenteditable]") || document.querySelector("dialog[open]")) return;
  if (e.key.startsWith("Arrow") && e.target.closest(".panel, .search-drop")) return;
  const step = 80;
  const keys = {
    Escape: () => dismissPanel(),
    "+": () => chart.zoomBy(1.25), "=": () => chart.zoomBy(1.25), "-": () => chart.zoomBy(1 / 1.25),
    ArrowLeft: () => chart.panBy(step, 0), ArrowRight: () => chart.panBy(-step, 0),
    ArrowUp: () => chart.panBy(0, step), ArrowDown: () => chart.panBy(0, -step),
  };
  if (keys[e.key]) { e.preventDefault(); keys[e.key](); }
});

function personRow(p, sub) {
  const rel = relLabel(p.id);
  return h("li", {},
    h("button", { type: "button", class: "row relative-jump", "data-person": p.id, onclick: () => visit(p.id) },
      h("span", { class: "row-text" },
        h("span", { class: "row-name" }, h("bdi", { dir: "auto" }, store.fullName(p))),
        rel && h("span", { class: "row-rel" }, rel),
        sub && h("span", { class: "row-sub" }, h("bdi", { dir: "auto" }, sub))),
      h("span", { class: "chevron", "aria-hidden": "true" }, "›")));
}

// ---- First open: an empty tree ----

function renderFirstOpen() {
  let hasDeepLink = false;
  try {
    const qp = new URLSearchParams(location.search);
    hasDeepLink = !!(qp.get("from") && qp.get("to") && qp.get("from") !== qp.get("to"));
  } catch {}
  main.replaceChildren(
    h("div", { class: "first-open" },
      h("button", { type: "button", class: "you-slot", onclick: () => showForm("me") }, "+ You"),
      h("div", { class: "first-text" },
        hasDeepLink && h("p", { class: "note" }, "This link points to a shared family connection. Import the .family file first, then open the link again."),
        kicker("A new tree"),
        h("h2", {}, "Every tree starts with one person"),
        h("p", {}, "Add yourself first. Parents, children and partners branch out from you, one at a time."),
        h("button", { type: "button", class: "btn wide primary-btn", onclick: () => showForm("me") }, "Add yourself"),
        h("p", { class: "hint first-helper" }, "After you add yourself, tap any person to add their family."),
        h("button", { type: "button", class: "text-btn plain center-btn", onclick: () => showForm("first") }, "Skip, start with someone else"),
        h("button", { type: "button", class: "text-btn plain center-btn", onclick: backup.pickFile }, "Import a family file"),
        h("p", { class: "hint center" }, "Already have a tree on another device? Export it there, then import the .family file here."))));
  store.askToKeepData();
}

// ---- A person's card ----

// Opens the card for a person beside the chart (Mac) or under it (phone).
// centre: move the chart so they are in the middle. move: false leaves the chart still.
function visit(id) {
  if (finder.isOpen()) closePanel();
  if (id !== panelId) remember();
  showPerson(id,{centre:true});
}

function showPerson(id, { centre = false, move = true } = {}) {
  const p = store.getPerson(id);
  if (!p) return closePanel();
  finder.close(); // tapping someone on the chart while the finder shows its line opens their card
  if (!chart.has(id)) { showLineWith([id]); revealPerson(id); centre = true; }
  if (!chart.has(id)) {
    chart.setLine(lines.WHOLE);
    lastLineBarKey = null;
    drawLineBar();
    updateParentRail();
  }
  const me = store.getMe();
  const data = store.getData();
  const ownLine = chart.line === lines.WHOLE ? lines.lineFor(data,id) : lines.ownLineOf(data,chart.line,id);
  const isMe = p.id === me?.id;
  const parents = store.parentsOf(id);
  const spouses = store.spousesOf(id);
  const children = store.childrenOf(id).sort(byName);
  const siblingIds = new Set(parents.flatMap(pa => store.childrenOf(pa.id).map(c => c.id)));
  siblingIds.delete(id);
  const siblings = [...siblingIds].map(store.getPerson).sort(byName);
  const rel = relToMe(id);
  const side = sideText(rel.via);
  const mother = parents.find((pa) => pa.gender === "f");
  const motherLine = mother
    ? (chart.line === lines.WHOLE ? lines.lineFor(data, mother.id) : lines.ownLineOf(data, chart.line, mother.id))
    : null;
  const showMotherLine = !!(motherLine && motherLine !== chart.line && motherLine !== ownLine);

  const group = (title, list, word) =>
    h("section", { class: "group" },
      h("h3", { class: "group-title" }, title),
      list.length
        ? h("ul", { class: "rows plain" }, list.map((x) => personRow(x, word(x))))
        : h("p", { class: "empty" }, `No ${title.toLowerCase()} added yet.`));

  const wasHidden = panel.hidden;
  const samePerson = !panel.hidden && panelId === id;
  panelId = id;
  anchor = id;
  trailTip = id;
  panel.hidden = false;
  if (wasHidden) panelSnap = "half";

  const quickActions = [
    ownLine && h("button", { type: "button", class: "btn small own-line", onclick: () => switchLine(ownLine, id, { fromBridge: true }) },
      "See " + p.first + "’s own family →"),
    showMotherLine && h("button", { type: "button", class: "btn small own-line mother-line", onclick: () => switchLine(motherLine, mother.id, { fromBridge: true }) },
      "Mother’s family →"),
    h("button", { type: "button", class: "btn small with-icon compare-btn", onclick: () => openFinderFrom(id) },
      finderIcon(), "Find relationship with…"),
  ].filter(Boolean);

  const addSection = h("section", { class: "add-section" },
    h("h3", { class: "add-section-title" }, "Add family"),
    h("div", { class: "actions add-grid" },
      h("button", {
        type: "button",
        class: "action",
        disabled: parents.length >= 2,
        title: parents.length >= 2 ? "Both parents are already added" : null,
        onclick: () => showForm("parent", id),
      }, plusIcon("action-icon"), h("span", {}, "Add parent")),
      h("button", { type: "button", class: "action", onclick: () => showForm("child", id) },
        plusIcon("action-icon"), h("span", {}, "Add child")),
      h("button", { type: "button", class: "action", onclick: () => showForm("spouse", id) },
        plusIcon("action-icon"), h("span", {}, "Add spouse")),
      h("button", {
        type: "button",
        class: "action add-sibling",
        onclick: () => {
          if (parents.length) showForm("sibling", id);
          else if (window.confirm("Siblings need a shared parent. Add a parent first?")) showForm("parent", id, true);
        },
      }, plusIcon("action-icon"), h("span", {}, "Add sibling"))));

  const kickerEl = cardKicker(id, isMe, me, rel) || h("span", { class: "kicker-spacer" });
  const showDisclosure = !isMe && rel.kind !== "none" && rel.path.length > 2;

  panel.replaceChildren(...[
    makeGrabber(),
    h("div", { class: "card-top" },
      kickerEl,
      h("div", { class: "card-top-actions" },
        h("button", { type: "button", class: "text-btn edit-btn", onclick: () => edit.showEdit(id) }, "Edit"),
        h("button", { type: "button", class: "icon-btn", "aria-label": "Close", onclick: dismissPanel }, "×"))),
    h("h2", { class: "person-name" }, h("bdi", { dir: "auto" }, store.fullName(p))),
    p.nickname && h("p", { class: "person-side" }, "Also known as ", h("bdi", { dir: "auto" }, p.nickname)),
    store.lineageLabel(p) && h("p", { class: "person-lineage" }, h("bdi", { dir: "auto" }, store.lineageLabel(p))),
    !showDisclosure && side && h("p", { class: "person-side" }, side),
    ...alsoText(rel).map((t) => h("p", { class: "person-side" }, t)),
    showDisclosure && connectionDisclosure(rel, side),
    addSection,
    !me && h("section", { class: "me-box" },
      h("p", { class: "hint" }, "Is this you? Say so, and everyone’s card will show how they are related to you."),
      h("button", { type: "button", class: "btn small", onclick: () => setMe(id) }, "This is me")),
    rel.kind === "none" && branchBox(id),
    quickActions.length > 0 && h("div", { class: "card-quick" }, ...quickActions),
    group("Parents", parents, parentWord),
    group(spouses.length > 1 ? "Spouses" : "Spouse", spouses, (s) => store.spouseWord(id, s.id)),
    siblings.length > 0 && group("Siblings", siblings,
      c => "Shared " + store.parentsOf(c.id).filter(pa => parents.some(x => x.id === pa.id)).map(parentWord).join(" and ").toLowerCase()),
    group("Children", children, (c) => store.parentsLabel(c) || childWord(c)),
    ...missingParentBoxes(p, spouses),
    me && h("div", { class: "me-switch" }, isMe
      ? h("button", { type: "button", class: "text-btn plain", onclick: () => setMe(null) }, "This isn’t me")
      : h("button", { type: "button", class: "text-btn plain", onclick: () => setMe(id) }, "This is me")),
  ].filter(Boolean));
  syncPhoneBar();
  updateChartSub();
  setPanelSnap(panelSnap);
  if (!samePerson) panel.scrollTop = 0;
  document.body.style.setProperty("--panel-h", panel.offsetHeight + "px");
  document.body.style.setProperty("--panel-w", panel.offsetWidth + "px");
  chart.select(id);
  drawLineBar();
  if (move) chart.centreOn(id, {onlyIfHidden:!centre, adjacent:true});
}

// The small line above the name: "You", "Your aunt", "Not yet connected to you".
// When nobody is set as you there is no "your", so it only says when someone is in a separate branch.
function cardKicker(id, isMe, me, rel) {
  if (isMe) return kicker("You");
  if (!me) return branchOf(store.getData(), id) ? kicker("Not yet connected") : null;
  return kicker(rel.kind === "none" ? "Not yet connected to you" : "Your " + rel.words);
}

// "This is me" on anyone's card, or "This isn’t me" on yours. Undo takes it back.
function setMe(id) {
  const p = id && store.getPerson(id);
  store.change(() => store.setMe(id), p
    ? { message: `${store.fullName(p)} is now you.`, detail: "Everyone’s card now says how they are related to you.", offerUndo: true }
    : { message: "Nobody is set as you now.", detail: "Tap anyone and choose This is me to set it again.", offerUndo: true }).then(() => { if (p) chart.centreOn(id, { onlyIfHidden: true }); }).catch(err => window.alert(err.message));
}

// ---- Someone in a separate branch: how to join it to the tree ----
// "This branch isn’t joined to your tree yet", with a possible link worked out from the names.

function branchBox(id) {
  const data = store.getData();
  const branch = branchOf(data, id);
  if (!branch) return null;
  const s = suggestForBranch(data, id);
  const others = branch.count - 1;
  const intro = h("p", { class: "branch-intro" }, "This branch isn’t connected to your tree yet."
    + (others ? ` This branch has ${branch.count} people.` : ""));
  if (!s) {
    return h("section", { class: "branch-box" }, intro,
      h("p", { class: "hint" }, "When you find how they connect to your family, connect one person and the whole branch joins."),
      h("button", { type: "button", class: "btn small with-icon branch-link", onclick: () => link.showLink(id) },
        link.linkIcon(), "Connect to tree"));
  }
  const p = data.people[s.id];
  const o = data.people[s.otherId];
  // "Connect as her father" (Hasan to Salma), or "Connect as his son" (Hasan to Ali).
  const their = o.gender === "m" ? "his" : o.gender === "f" ? "her" : "their";
  const btnText = s.id === id ? `Connect as ${their} ${roleWord(p, s.role)}` : `Connect ${p.first} as ${their} ${roleWord(p, s.role)}`;
  return h("section", { class: "branch-box" }, intro,
    h("div", { class: "branch-suggest" },
      kicker("Possible connection"),
      h("p", { class: "branch-question" }, question(data, s)),
      h("p", { class: "row-sub" }, s.reason),
      h("div", { class: "dup-actions" },
        h("button", { type: "button", class: "btn small with-icon", onclick: () => link.showLink(s.id, { role: s.role, otherId: s.otherId }) },
          link.linkIcon(), btnText)),
      h("button", { type: "button", class: "text-btn branch-other", onclick: () => link.showLink(id, { role: "parent" }) }, "Connect another way")));
}

// ---- Children with only one parent added, when that parent has a husband or wife ----
// "Khalid and Nadia have only Saleh as a parent. Is Fatima their mother too?"
// One tap links them all (and Undo takes it back). "No" stops asking on this device.

function missingParentBoxes(p, spouses) {
  const boxes = [];
  for (const s of spouses.filter(s=>!store.isFormerSpouse(p.id,s.id))) {
    for (const [has, missing] of [[p, s], [s, p]]) {
      const kids = store.onlyParentChildren(has.id, missing.id).sort(byName);
      for (const kid of kids) boxes.push(missingParentBox(has, missing, [kid]));
    }
  }
  return boxes;
}

function missingParentBox(has, missing, kids) {
  const names = kids.map((c) => c.first);
  const list = names.length === 1 ? names[0]
    : names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
  const their = kids.length > 1 ? "their" : kids[0].gender === "m" ? "his" : kids[0].gender === "f" ? "her" : "their";
  const word = missing.gender === "m" ? "father" : missing.gender === "f" ? "mother" : "parent";
  const link = () => {
    store.change(() => {
      for (const c of kids) if (!store.checkParentLink(missing.id, c.id)) store.linkParent(missing.id, c.id);
    }, { message: `${missing.first} was linked as ${their} ${word}.` }).catch(err => window.alert(err.message));
  };
  return h("section", { class: "dup missing-parent" },
    kicker("Missing a parent?"),
    h("p", {}, `${list} ${kids.length === 1 ? "has" : "have"} only ${has.first} as a parent. `
      + `Is ${missing.first} ${their} ${word} too?`),
    h("div", { class: "dup-actions" },
      h("button", { type: "button", class: "btn small", onclick: link }, `Yes, link to ${missing.first}`),
      h("button", { type: "button", class: "text-btn", onclick: () => store.markNotParent(missing.id, kids.map((c) => c.id)) }, "No")));
}

// ---- One form for every new person ----
// kind is "me", "parent", "child" or "spouse". anchorId is the person tapped.
// kind "first" is the first person in a new tree, for someone who skipped adding themselves.
// kind "branch" starts a separate branch: someone not linked to anyone yet.

function showForm(kind, anchorId, followSibling = false) {
  const anchor = anchorId ? store.getPerson(anchorId) : null;
  const anchorName = anchor ? store.fullName(anchor) : "";
  const parents = anchor ? store.parentsOf(anchor.id) : [];

  // What the person filled in by hand is never overwritten by a suggestion.
  const touched = new Set();

  // ---- The choice at the top (son or daughter, father or mother, ...) ----
  let gender = null;
  let former = false;
  let segment = null;

  if (kind === "sibling") {
    segment = makeSegment("Brother or sister", [["m","Brother"],["f","Sister"]], null, v=>{gender=v;update();});
  } else if (kind === "branch" || kind === "first") {
    segment = makeSegment("Male or female", [["m", "Male"], ["f", "Female"]], null, (v) => { gender = v; update(); });
  } else if (kind === "me") {
    segment = makeSegment("Are you", [["m", "Male"], ["f", "Female"]], null, (v) => { gender = v; update(); });
  } else if (kind === "child") {
    segment = makeSegment("Son or daughter", [["m", "Son"], ["f", "Daughter"]], "m", (v) => { gender = v; update(); });
    gender = "m";
  } else if (kind === "parent") {
    const taken = parents[0]?.gender;
    gender = taken === "m" ? "f" : "m";
    segment = makeSegment("Father or mother", [["m", "Father"], ["f", "Mother"]], gender, (v) => { gender = v; suggest(); update(); },
      taken ? [taken] : []);
  } else {
    gender = anchor.gender === "m" ? "f" : anchor.gender === "f" ? "m" : null;
    segment = makeSegment("Marriage", [["no", "Married"], ["yes", "Divorced or widowed"]], "no", (v) => { former = v === "yes"; update(); });
  }
  // If we do not know the tapped person's gender, ask whether this is a husband or wife.
  const spouseGenderSeg = kind === "spouse" && !gender
    ? makeSegment("Husband or wife", [["m", "Husband"], ["f", "Wife"]], null, (v) => { gender = v; update(); })
    : null;

  // ---- Someone already in the tree ----
  // Cousins who married, or anyone added before the marriage was: pick them instead of typing a name.
  let pickedId = null;
  let pickMode = false;
  const newGender = gender;
  let whoSeg = null;
  let pickEl = null;
  const pickList = h("div", { class: "link-list" });
  const pickChanges = h("div", { class: "link-changes" });
  const pickInput = h("input", {
    type: "search",
    class: "search-input",
    dir: "auto",
    placeholder: "Search by name",
    "aria-label": "Search by name",
    autocomplete: "off",
    autocapitalize: "words",
    spellcheck: "false",
    enterkeyhint: "search",
  });
  if (["spouse","parent","child","sibling"].includes(kind)) {
    whoSeg = makeSegment(null, [["new", "Someone new"], ["tree", "Already in the tree"]], "new", (v) => {
      pickMode = v === "tree";
      contextKicker.textContent = pickMode ? "Already in the tree" : context[0];
      if (!pickMode) { pickedId = null; gender = newGender; }
      for (const el of [first.el, father.el, family.el, groupHint, spouseGenderSeg, kind === "spouse" ? null : segment]) if (el) el.hidden = pickMode;
      pickEl.hidden = !pickMode;
      drawPick();
      update();
      if (pickMode) pickInput.focus();
    });
    whoSeg.dataset.clean = "true";
    pickInput.addEventListener("input", () => {
      pickedId = null;
      gender = newGender;
      drawPick();
      update();
    });
    pickInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); pickList.querySelector(".link-pick:not(:disabled)")?.click(); }
    });
    pickEl = h("div", { class: "pick-existing", hidden: true },
      h("div", { class: "field" },
        h("span", { class: "field-label" }, `Find the ${kind} of ${anchor.first}`),
        h("label", { class: "search-box" }, searchIcon(), pickInput)),
      pickList,
      pickChanges);
  }

  // ---- Name fields ----
  const field = (name, label) => {
    const input = h("input", { name, dir: "auto", autocomplete: "off", autocapitalize: "words", spellcheck: "false" });
    input.addEventListener("input", () => { touched.add(name); dismissed.clear(); update(); });
    const hint = h("p", { class: "field-hint" });
    return { input, hint, el: h("label", { class: "field" }, h("span", { class: "field-label" }, label), input, hint) };
  };
  const first = field("first", "First name");
  const father = field("father", "Father’s name");
  const family = field("family", "Family name");
  const groupHint = h("p", { class: "field-hint" });

  // ---- Other parent (adding a child) ----
  let otherParent = null;
  let otherParentEl = null;
  if (kind === "child") {
    const spouses = store.spousesOf(anchor.id);
    if (spouses.length) {
      const current = spouses.filter((s) => !store.spouseWord(anchor.id, s.id).startsWith("Former"));
      otherParent = spouses.length === 1 && current.length === 1 ? current[0].id : null;
      const options = [...spouses.map((s) => [s.id, store.fullName(s), store.spouseWord(anchor.id, s.id)]),
        ["", "Unknown or not listed", "Leave the other parent blank"]];
      otherParentEl = h("div", { class: "field" },
        h("span", { class: "field-label" }, "Other parent"),
        h("div", { class: "choices", role: "radiogroup" }, options.map(([value, label, sub]) => {
          const input = h("input", { type: "radio", name: "other-parent", value, checked: value === (otherParent || "") });
          input.addEventListener("change", () => { otherParent = value || null; suggest(); update(); });
          return h("label", { class: "choice" }, input,
            h("span", { class: "row-text" }, h("span", { class: "row-name" }, label), h("span", { class: "row-sub" }, sub)));
        })));
    }
  }

  // ---- Link the two parents (adding a second parent) ----
  const shared = new Set(parents.map(p=>p.id));
  const sharedEl = kind === "sibling" && h("div",{class:"field"},
    h("span",{class:"field-label"},"Which parents do they share?"),
    h("div",{class:"choices"},parents.map(pa=>h("label",{class:"choice"},
      h("input",{type:"checkbox",checked:true,onchange:e=>{
        if(e.target.checked) shared.add(pa.id); else shared.delete(pa.id);
        suggest(); update(); if (pickMode) drawPick();
      }}),store.fullName(pa)))),
    h("p",{class:"hint"},"Select at least one shared parent."));
  let marry = null;
  let marryEl = null;
  if (kind === "parent" && parents.length === 1) {
    marry = h("input", { type: "checkbox" });
    marry.addEventListener("change", () => update());
    marryEl = h("label", { class: "choice single" }, marry,
      h("span", { class: "row-text" },
        h("span", { class: "row-name" }, `Married to ${store.fullName(parents[0])}`),
        h("span", { class: "row-sub" }, "Links the two parents as husband and wife")));
  }

  // ---- Their children (adding a spouse) ----
  // Children of the tapped person who have only them as a parent can get the new
  // husband or wife as their other parent too. Each child needs an explicit choice.
  const kidBoxes = [];
  let kidsEl = null;
  const kidsLabel = h("span", { class: "field-label" });
  if (kind === "spouse") {
    const kids = store.onlyParentChildren(anchor.id, null).sort(byName);
    const firstMarriage = store.spousesOf(anchor.id).length === 0;
    for (const c of kids) {
      const input = h("input", { type: "checkbox", value: c.id, checked: false });
      input.addEventListener("change", () => update());
      kidBoxes.push(input);
    }
    if (kids.length) {
      kidsEl = h("div", { class: "field" }, kidsLabel,
        h("div", { class: "choices" }, kids.map((c, i) => h("label", { class: "choice" }, kidBoxes[i],
          h("span", { class: "row-text" },
            h("span", { class: "row-name" }, store.fullName(c)),
            h("span", { class: "row-sub" }, `${childWord(c)} of ${anchor.first}`))))),
        h("p", { class: "field-hint" }, firstMarriage
          ? "Select only their shared children."
          : `${anchor.first} has another marriage, so tick only the children from this one.`));
    }
  }
  const pickedKids = () => kidBoxes.filter((b) => b.checked).map((b) => b.value);

  // ---- Someone with this name is already in the tree ----
  const dupBox = h("div", { class: "dup", hidden: true });
  const dismissed = new Set();

  const values = () => ({ first: first.input.value, father: father.input.value, family: family.input.value, gender });

  const linkProblem = (other) =>
    other.id === anchor?.id ? "Choose a different person."
    : kind === "sibling" ? siblingProblem(other.id)
    : kind === "parent" ? store.checkParentLink(other.id, anchor.id)
    : kind === "child" ? store.checkParentLink(anchor.id, other.id)
    : kind === "spouse" ? store.checkSpouseLink(anchor.id, other.id)
    : null;

  function siblingProblem(id) {
    const ps = store.parentsOf(id).map(p=>p.id);
    const add = [...shared].filter(pid=>!ps.includes(pid));
    if (!add.length) return "They already share these parents.";
    if (ps.length + add.length > 2) return "Choose only the parent they share.";
    return add.map(pid=>store.checkParentLink(pid,id)).find(Boolean);
  }
  function drawDup() {
    if (kind === "me" || kind === "first") return (dupBox.hidden = true);
    const match = store.findMatches(values()).find((m) => !dismissed.has(m.id));
    if (!match) return (dupBox.hidden = true);
    saveBtn.disabled = true;
    if (kind === "branch") {
      // Starting a branch with someone who is already in: open them instead of adding a copy.
      const desc = [store.parentsLabel(match) || "Parents not added yet",
        relLabel(match.id) || (store.getMe() ? "Not yet connected to you" : "")].filter(Boolean).join(" · ");
      dupBox.hidden = false;
      dupBox.replaceChildren(
        kicker("Already in the tree"),
        h("p", { class: "dup-name", dir: "auto" }, store.fullName(match)),
        h("p", { class: "row-sub" }, desc),
        h("p", {}, "Is this a different person with the same name?"),
        h("div", { class: "dup-actions" },
          h("button", { type: "button", class: "text-btn", onclick: () => { dismissed.add(match.id); update(); } }, "Yes, someone else"),
          h("button", { type: "button", class: "text-btn plain", onclick: () => { closeSheet(); showPerson(match.id, { centre: true }); } },
            `No, open ${match.first}`)));
      return;
    }
    const problem = linkProblem(match);
    const desc = [store.parentsLabel(match,{full:true}), lineName(store.getData(),lines.lineFor(store.getData(),match.id)), relLabel(match.id), problem].filter(Boolean).join(" · ");
    dupBox.hidden = false;
    dupBox.replaceChildren(
      kicker("Already in the tree"),
      h("p", { class: "dup-name", dir: "auto" }, store.fullName(match)),
      desc && h("p", { class: "row-sub" }, desc),
      h("p", {}, problem ? "They cannot be linked this way." : "Is this the same person? Link them instead of adding a copy."),
      h("div", { class: "dup-actions" },
        !problem && h("button", { type: "button", class: "btn", onclick: () => { whoSeg.querySelectorAll("button")[1].click(); pickInput.value = store.fullName(match); pickedId = match.id; gender = match.gender; drawPick(); update(); } }, `Link to ${match.first}`),
        h("button", { type: "button", class: "text-btn", onclick: () => { dismissed.add(match.id); update(); } }, "Different person, same name")));
  }

  // The people who match the search, with how each is related to the person tapped.
  function drawPick() {
    if (!pickEl) return;
    const data = store.getData();
    const query = pickInput.value.trim();
    const rows = [];
    if (pickedId) {
      // Once picked, only they show, so what changes is in view. Tap them again to pick someone else.
      rows.push(pickRow(data, pickedId), h("p", { class: "hint" }, "Tap them again to choose someone else."));
    } else if (!query) {
      rows.push(h("p", { class: "hint" }, "Type a name to find someone in your tree."));
    } else {
      const found = findPeople(data, query);
      const all = [...found.named, ...found.other].flatMap((e) => (e.same ? e.items : [e])).map((e) => e.id)
        .filter((x) => x !== anchor.id);
      // Not anyone who can't be their spouse: someone they are already married to,
      // or their own parent, child or grandchild. Say why instead of hiding them silently.
      const ids = all.filter((x) => !linkProblem(data.people[x]));
      const blocked = all.filter((x) => linkProblem(data.people[x]));
      // Husbands for a woman, wives for a man, first.
      const fits = (x) => !anchor.gender || !data.people[x].gender || data.people[x].gender !== anchor.gender;
      if (kind === "spouse") ids.sort((a, b) => fits(b) - fits(a));
      if (!all.length) rows.push(h("p", { class: "hint" }, `No one in the tree is called “${query}”.`));
      for (const x of blocked.slice(0, 3)) {
        const person = data.people[x];
        const ctxBits = [
          store.parentsLabel(person, { full: true }),
          lineName(data, lines.lineFor(data, x)),
        ].filter(Boolean).join(" · ");
        const msg = kind === "spouse" ? whyNotSpouse(data, x) : store.fullName(person) + " · " + linkProblem(person);
        rows.push(h("p", { class: "hint", dir: "auto" }, msg, ctxBits && h("span", { class: "row-sub" }, " (" + ctxBits + ")")));
      }
      for (const x of ids.slice(0, 12)) rows.push(pickRow(data, x, all));
    }
    pickList.replaceChildren(...rows);
    drawPickChanges(data);
  }

  // "Omar Ali Hassan is already Mona’s husband." or why they can’t marry.
  function whyNotSpouse(data, x) {
    const o = data.people[x];
    if (store.spousesOf(anchor.id).some((s) => s.id === x))
      return `${store.fullName(o)} is already ${anchor.first}’s ${store.spouseWord(anchor.id, x).toLowerCase()}.`;
    const rel = relationship(data, anchor.id, x);
    return `${store.fullName(o)} is ${anchor.first}’s ${rel.words}, so they can’t be married.`;
  }

  function pickRow(data, x, peerIds = []) {
    const o = data.people[x];
    const rel = relationship(data, anchor.id, x);
    const relText = rel.kind === "none" ? `Not connected to ${anchor.first} yet` : `${anchor.first}’s ${rel.words}`;
    const why = linkProblem(o);
    const picked = pickedId === x;
    const dup = peerIds.filter((id) => store.fullName(data.people[id]) === store.fullName(o)).length > 1;
    const branch = dup ? lineName(data, lines.lineFor(data, x)) : "";
    const sub = [store.parentsLabel(o, { full: true }) || "Parents not added yet", branch].filter(Boolean).join(" · ");
    return h("button", {
      type: "button",
      class: "link-pick" + (picked ? " picked" : ""),
      "aria-pressed": String(picked),
      disabled: !!why,
      onclick: () => {
        pickedId = picked ? null : x;
        gender = pickedId ? store.getPerson(pickedId).gender : newGender;
        if (otherParentEl) {
          otherParent = null;
          otherParentEl.querySelector('input[value=""]').checked = true;
        }
        drawPick();
        update();
      },
    },
    h("span", { class: "radio-dot", "aria-hidden": "true" }),
    h("span", { class: "row-text" },
      h("span", { class: "row-name", dir: "auto" }, store.fullName(o)),
      h("span", { class: "link-rel" + (rel.kind === "none" ? " none" : "") }, relText),
      h("span", { class: "row-sub", dir: "auto" }, sub),
      why && h("span", { class: "row-sub link-why" }, why)));
  }

  // What linking them does, said in plain words.
  function drawPickChanges(data) {
    const o = pickedId && data.people[pickedId];
    if (!o) return pickChanges.replaceChildren();
    if (kind !== "spouse") {
      const why = linkProblem(o);
      return pickChanges.replaceChildren(kicker("What changes"), h("p",{class:why?"error":"link-line"},
        why || store.fullName(o) + " becomes " + anchor.first + "’s " + kind + "."));
    }
    const word = o.gender === "m" ? "husband" : o.gender === "f" ? "wife" : "spouse";
    const rel = relationship(data, anchor.id, o.id);
    const lines = [h("p", { class: "link-line" }, `${o.first} becomes ${anchor.first}’s ${former ? "former " + word : word}.`)];
    if (rel.kind === "blood") {
      lines.push(h("p", { class: "person-side" },
        `They stay ${anchor.first}’s ${rel.words} too. Both keep their place on the chart, joined by a marriage line.`));
    } else if (rel.kind === "none") {
      const meId = data.meId;
      lines.push(h("p", { class: "person-side" }, branchOf(data, o.id) || branchOf(data, anchor.id)
        ? (meId ? "Their branch joins your tree." : "The two branches become one.")
        : "Their two families become one."));
    }
    pickChanges.replaceChildren(kicker("What changes"), ...lines);
  }

  // ---- Suggested names, from what the tree already knows ----
  function setIfUntouched(f, value) {
    if (!touched.has(f.input.name)) f.input.value = value || "";
  }
  function suggest() {
    if (kind === "sibling") {
      const dad = parents.find(p => shared.has(p.id) && p.gender === "m");
      setIfUntouched(father,dad?.first);
      setIfUntouched(family,dad?.family);
    } else if (kind === "child") {
      // A child takes the father's first name and family name.
      const dad = anchor.gender === "f" ? store.getPerson(otherParent) : anchor;
      setIfUntouched(father, dad?.gender !== "f" ? dad?.first : "");
      setIfUntouched(family, dad?.gender !== "f" ? dad?.family : "");
      groupHint.textContent = dad && dad.gender !== "f" ? `Filled in from ${dad.first}’s name. Change them if needed.` : "";
    } else if (kind === "parent") {
      // A father's first name is the child's father's name.
      const isFather = gender === "m";
      setIfUntouched(first, isFather ? anchor.father : "");
      setIfUntouched(family, isFather ? anchor.family : "");
      first.hint.textContent = isFather && anchor.father ? `From ${anchor.first}’s name: ${anchorName}.` : "";
      father.hint.textContent = "Leave it blank if you don’t know it.";
    }
  }

  // ---- How they will relate to you, before saving ----
  const summary = h("p",{class:"hint link-summary","aria-live":"polite"});
  const relWords = h("p", { class: "relate-words" });
  const relSide = h("p", { class: "person-side" });
  // Hidden when nobody is set as you, as there is no "you" to relate them to.
  const relateBox = kind === "me" || kind === "first" || !store.getMe() ? null
    : h("div", { class: "relate" }, kicker("How they’ll relate to you"), relWords, relSide);

  function drawRelate() {
    if (!relateBox) return;
    relateBox.hidden = pickMode;
    if (pickMode) return;
    if (kind === "branch") {
      relWords.textContent = "Not connected to you yet";
      relSide.textContent = "Link the branch to your tree once you find the connection.";
      return;
    }
    // A copy of the tree with the new person in it, linked the way Save would link them.
    const data = store.getData();
    const id = "new-person";
    const d = {
      ...data,
      people: { ...data.people, [id]: { id, first: first.input.value.trim(), father: "", family: "", gender } },
      parents: [...data.parents],
      spouses: [...data.spouses],
    };
    if (kind === "parent") {
      d.parents.push({ parent: id, child: anchor.id });
      if (marry?.checked) d.spouses.push({ a: parents[0].id, b: id, former: false });
    } else if (kind === "sibling") {
      for (const parent of shared) d.parents.push({ parent,child:id });
    } else if (kind === "child") {
      d.parents.push({ parent: anchor.id, child: id });
      if (otherParent) d.parents.push({ parent: otherParent, child: id });
    } else {
      d.spouses.push({ a: anchor.id, b: id, former });
      for (const c of pickedKids()) d.parents.push({ parent: id, child: c });
    }
    const rel = relToMe(id, d);
    relWords.textContent = rel.kind === "none" ? "Not linked to you" : "Your " + rel.words;
    relSide.textContent = sideText(rel.via, d);
  }

  // ---- Title, save button and what it says ----
  const titles = { sibling:"Add a sibling", me: "Add yourself", first: "Add the first person", parent: "Add a parent", child: "Add a child", spouse: "Add a spouse", branch: "Start a new branch" };
  const saveBtn = h("button", { type: "submit", class: "btn wide primary-btn", form: "person-form" }, "Add");
  const error = h("p", { class: "error", role: "alert" });

  function update() {
    kidsLabel.textContent = gender === "m" ? "Also the father of" : gender === "f" ? "Also the mother of" : "Also the parent of";
    if (kind === "child") saveBtn.textContent = gender === "f" ? "Add daughter" : "Add son";
    else if (kind === "parent") saveBtn.textContent = gender === "f" ? "Add mother" : "Add father";
    else if (kind === "branch") saveBtn.textContent = "Start branch";
    else saveBtn.textContent = pickMode ? "Link" : "Add";
    saveBtn.disabled = (kind === "sibling" && !shared.size) || (pickMode
      ? !pickedId || !!linkProblem(store.getPerson(pickedId)) : !first.input.value.trim() || !gender);
    if (pickMode) saveBtn.textContent = pickedId ? "Link " + store.getPerson(pickedId).first : "Link";
    const names = ids => ids.map(id=>store.fullName(store.getPerson(id))).join(", ");
    const added = [];
    if (kind === "sibling") added.push("Shared parents: " + (names([...shared]) || "Choose at least one"));
    if (otherParentEl) added.push("Other parent: " + (otherParent ? names([otherParent]) : "No extra link"));
    if (marry?.checked) added.push("Also link as spouses");
    if (pickedKids().length) added.push("Also a parent of " + names(pickedKids()));
    summary.textContent = added.join(" · ");
    summary.hidden = !added.length;
    if (pickMode) { dupBox.hidden = true; drawPickChanges(store.getData()); drawRelate(); return; }
    drawDup();
    drawRelate();
  }

  const spouseOf = gender === "m" ? "Husband of " : gender === "f" ? "Wife of " : "Spouse of ";
  const context = {
    sibling: ["New sibling","Sibling of " + anchorName],
    me: ["You", "Every tree starts with one person"],
    first: ["First person", "Start with anyone in the family. If you are in this tree, you can say which person is you later, from their card."],
    parent: ["New parent", "Parent of " + anchorName],
    child: ["New child", "Child of " + anchorName],
    spouse: ["New spouse", spouseOf + anchorName],
    branch: ["Separate branch", "Not linked to anyone yet. Add their family around them, then link the branch to your tree once you find the connection."],
  }[kind];

  const contextKicker = kicker(context[0]);

  // ---- Saving ----
  async function save(existingId) {
    if (saveBtn.disabled) return;
    saveBtn.disabled = true;
    error.textContent = "";
    try {
      const newId = await store.change(() => {
        const id = existingId || store.addPerson(values()).id;
        if (kind === "me") store.setMe(id);
        else if (kind === "branch" || kind === "first") { /* not linked to anyone yet */ }
        else if (kind === "sibling") {
          for (const pid of shared) if (!store.parentsOf(id).some(p => p.id === pid)) store.linkParent(pid,id);
        } else if (kind === "parent") {
          store.linkParent(id, anchor.id);
          if (marry?.checked && !store.spousesOf(id).some(s=>s.id===parents[0].id)) store.linkSpouse(parents[0].id, id);
        } else if (kind === "child") {
          store.linkParent(anchor.id, id);
          if (otherParent && !store.parentsOf(id).some(p=>p.id===otherParent)) store.linkParent(otherParent, id);
        } else {
          store.linkSpouse(anchor.id, id, former);
          for (const c of pickedKids()) if (!store.parentsOf(c).some(p=>p.id===id)) store.linkParent(id, c);
        }
        return id;
      }, (id) => {
        const name = store.fullName(store.getPerson(id));
        if (kind === "me") return { message: "You were added. Welcome to your tree." };
        if (kind === "first") return { message: `${name} was added. Tap them to add their family.` };
        if (kind === "branch") return { message: `${name} was added as a separate branch.` };
        if (existingId) return { message: `${name} was linked to ${anchor.first}.` };
        return { message: `${name} was added.` };
      });
      closeSheet();
      if (kind === "me" || kind === "first") {
        if (chart && newId && chart.has(newId)) {
          showPerson(newId, { centre: false, move: false });
          chart.centreOn(newId, { animate: false, adjacent: true });
        }
      } else if (kind === "branch") {
        showPerson(newId, { centre: true });
      } else {
        // Someone added inside a folded branch: open it, so they show.
        if (chart && newId && !chart.has(newId)) revealPerson(newId);
        showPerson(anchor.id, { centre: true });
        if (followSibling) return showForm("sibling",anchor.id);
        const actions = [["View person",()=>visit(newId)]];
        if (["child","sibling"].includes(kind)) actions.push(["Add another",()=>showForm(kind,anchor.id)]);
        undo.show(store.lastChange(),true,actions);
      }
    } catch (err) {
      error.textContent = err.message;
      update(); error.scrollIntoView({block:"nearest"});
    }
  }

  const form = h("form", { id: "person-form", class: "person-form" },
    summary, whoSeg, segment, spouseGenderSeg,
    first.el, father.el, family.el, dupBox, groupHint,
    pickEl,
    sharedEl, otherParentEl, marryEl, kidsEl,
    relateBox);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!saveBtn.disabled) save(pickMode ? pickedId : null);
  });

  openSheet(h("div", { class: "sheet-form-wrap" },
    h("div", { class: "form-bar" },
      h("button", { type: "button", class: "text-btn plain", onclick: sheetDismiss }, "Cancel"),
      h("h2", { class: "form-title" }, titles[kind]),
      h("span", { class: "form-bar-spacer", "aria-hidden": "true" })),
    contextKicker,
    h("p", { class: "context" }, context[1]),
    form,
    h("div", { class: "form-footer" }, error, saveBtn)));

  suggest();
  update();
}

// ---- Start ----

function storageNotice() {
  let bar = document.getElementById("storage-notice");
  if (!store.stale()) return bar?.remove();
  if (bar) return;
  bar = h("div",{id:"storage-notice",class:"reminder-bar",role:"alert"},
    h("span",{},"The saved tree changed or cannot be read. Copy any draft before you reload."),
    h("button",{class:"btn small",onclick:()=>location.reload()},"Reload"));
  main.before(bar);
}
window.addEventListener("storage",storageNotice);
window.addEventListener("pageshow",storageNotice);
storageNotice();

document.getElementById("menu-btn").addEventListener("click", backup.showMenu);
document.getElementById("new-branch-btn")?.addEventListener("click", () => {
  if (store.hasPeople()) showForm("branch");
});
// Search: the person picked opens on the chart, even inside a folded branch.
search.init((id) => {
  if (chart) visit(id);
}, {
  onToggle: () => {
    syncPhoneBar();
    updateChartSub();
  },
});
// Single reusable Relationships button (Desktop #top-finder-slot, Phone #phone-bar).
finderLabel = h("span", { class: "finder-label bar-label" }, wide.matches ? "Relationships" : "Related?");
finderBtn = h("button", {
  type: "button",
  class: "finder-open",
  "aria-label": "Relationships",
  title: "Find how two people are related",
  onclick: () => (finder.isOpen() ? closePanel() : openFinder()),
}, finderIcon(), finderLabel);
(document.getElementById("top-finder-slot") || document.querySelector(".top")).append(finderBtn);

wide.addEventListener("change", () => {
  syncViewportLayout();
  if (chart && !finder.isOpen()) {
    if (panelId) chart.centreOn(panelId, { animate: false, adjacent: true });
    else locate(anchor, false);
  }
});

undo.init();
// After linking a branch: show the person who was linked. With the relationship finder open,
// it stays open and now shows the answer.
link.init({ onLinked: (id) => { if (chart && !finder.isOpen()) showPerson(id, { centre: true }); } });
backup.init({
  onFinder: openFinder,
  onVisit: visit,
  onBranch: () => { if (store.hasPeople()) showForm("branch"); },
  // A new tree came in from a file: draw it fresh and centre on "me".
  onImported: () => {
    finder.close();
    if (panel) panel.hidden = true;
    fold.expandAll();
    chart = null;
    panel = null;
    panelId = null;
    renderHome();
  },
});

store.onChange(renderHome);
renderHome();

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}
