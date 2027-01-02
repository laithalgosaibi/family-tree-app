// backup.js
// Export the tree to a file, import it back, and remind to make a backup.
//
// Why this matters: the tree is saved only in this browser on this device.
// A ".family" file is the only copy that lives anywhere else, and it is how the
// tree moves between the iPhone and the Mac.

import * as store from "./store.js";
import { h, kicker, openSheet, closeSheet, sheet, icon } from "./ui.js";
import { undoLast } from "./undo.js";

const DAY = 24 * 60 * 60 * 1000;
const touch = window.matchMedia("(hover: none) and (pointer: coarse)");
const wide = window.matchMedia("(min-width: 700px)");

const downloadIcon = () => icon('<path d="M10 3v10M5.5 8.5 10 13l4.5-4.5M3.5 15.5v1.5h13v-1.5"/>');
const treeIcon = () => icon('<circle cx="10" cy="4.5" r="2"/><circle cx="5" cy="15.5" r="2"/><circle cx="15" cy="15.5" r="2"/>'
  + '<path d="M10 6.5v4M5 13.5v-3h10v3"/>', "icon file-icon");

let afterImport = () => {};
let openFinder = () => {};
let startBranch = () => {};

let visit;
export function updateMenuDot() {
  const dot = document.querySelector("#menu-btn .menu-dot");
  const info = store.backupInfo();
  const now = Date.now();
  const since = info.lastBackup || info.firstChange || now;
  const due = store.hasPeople() && info.changes > 0 &&
    (info.changes >= store.CHANGES_BEFORE_REMINDER || now - since >= 7 * DAY);
  if (dot) dot.hidden = !due;
  const btn = document.getElementById("menu-btn");
  if (btn) btn.setAttribute("aria-label", due ? "Menu (backup due)" : "Menu");
}

export function init({ onImported, onFinder, onBranch, onVisit }) {
  visit = onVisit;
  afterImport = onImported;
  openFinder = onFinder;
  startBranch = onBranch;
  // The reminder waits until any open form is closed.
  sheet.addEventListener("close", () => setTimeout(() => { updateMenuDot(); checkReminder(); }, 300));
  store.onChange(() => { updateMenuDot(); setTimeout(checkReminder, 300); });
  updateMenuDot();
  setTimeout(checkReminder, 800);
}

// ---- Words used on several screens ----

function deviceName() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "iPad";
  if (/Macintosh/.test(ua)) return "Mac";
  return "this device";
}
const onThis = () => (deviceName() === "this device" ? "on this device" : "on this " + deviceName());

const longDate = (t) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const shortDate = (t) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const people = (n) => (n === 1 ? "1 person" : `${n} people`);

// The family name for the file name: yours, or the first person's when nobody is you.
function familyName() {
  return (store.getMe() || store.allPeople()[0])?.family || "";
}

function fileName() {
  const family = familyName().replace(/[\\/:*?"<>|]/g, "").trim();
  return `${family ? family + " family" : "Family tree"} ${shortDate(Date.now())}.family`;
}

function lastBackupText() {
  const info = store.backupInfo();
  const changes = info.changes ? ` ${plural(info.changes, "change")} since then.` : " No changes since then.";
  if (info.lastBackup) return `Last backup ${longDate(info.lastBackup)}.${changes}`;
  return `No backup yet. Your tree exists only ${onThis()}.`;
}

// ---- The ··· menu ----

export function showMenu() {
  const hasTree = store.hasPeople();
  const last = store.lastChange();
  const previous = store.recovery();
  const item = (title, sub, onclick, disabled = false) =>
    h("li", {},
      h("button", { type: "button", class: "row", onclick, disabled: !!disabled },
        h("span", { class: "row-text" },
          h("span", { class: "row-name" }, title),
          h("span", { class: "row-sub" }, sub)),
        h("span", { class: "chevron", "aria-hidden": "true" }, "›")));
  openSheet(h("div", { class: "menu-sheet" },
    h("div", { class: "form-bar" },
      h("button", { type: "button", class: "text-btn plain", onclick: closeSheet }, "Close"),
      h("h2", { class: "form-title" }, "Menu"),
      h("span", {})),
    h("p", { class: "label-caps menu-caps" }, "Quick actions"),
    h("ul", { class: "rows menu-undo" },
      item("Undo last change", last ? last.message : "Nothing to undo yet",
        () => { closeSheet(); undoLast(last); }, !last),
      item("Recent changes", "Review or undo changes from this session", showHistory, !last)),
    h("p", { class: "label-caps menu-caps" }, "Tree tools"),
    h("ul", { class: "rows menu-undo" },
      item("Start a new branch", "A family you know but can’t place in your tree yet",
        () => { closeSheet(); setTimeout(startBranch, 50); }, !hasTree),
      item("Relationship finder", "Pick any two people to see how they are related",
        () => { closeSheet(); openFinder(); }, !hasTree),
      item("Check tree", "Possible duplicates, missing parents and family links", checkTree, !hasTree)),
    h("p", { class: "label-caps menu-caps" }, "Backups"),
    hasTree && h("p", { class: "context" }, lastBackupText()),
    h("ul", { class: "rows" },
      item("Export a backup", "Save the whole tree to a file", showExport, !hasTree),
      previous && item("Restore previous tree", people(previous.count) + " saved before import", () => showImportConfirm("Previous tree", previous, true)),
      item("Import a file", "Open a .family backup from this app", pickFile))));
}

// ---- Export ----

function checkTree() {
  const {duplicates, missing, issue} = store.checkTree();
  const openPerson = p => {
    closeSheet();
    visit(p.id);
  };
  const row = p => h("button",{class:"text-btn",dir:"auto",onclick:()=>openPerson(p)},store.fullName(p));
  const group = people => {
    const chosen = new Set();
    const review = h("button",{class:"btn small",disabled:true,onclick:()=>{
      const [a,b] = [...chosen];
      try { store.combined(a,b); }
      catch (e) { return window.alert(e.message); }
      const name = store.fullName(store.getPerson(a));
      if (!window.confirm("Combine these two records for " + name + "? All compatible family links will move to one person.")) return;
      review.disabled = true;
      store.mergePeople(a,b).then(()=>openPerson(store.getPerson(a))).catch(err=>{
        review.disabled = false;
        window.alert(err.message);
      });
    }},"Combine selected records");
    return h("section",{class:"dup"},
      people.map(p=>{
        const names = ids=>ids.map(store.fullName).join(", ");
        const details = [store.parentsLabel(p,{full:true}) || "No parents listed",
          store.spousesOf(p.id).length && "Spouses: " + names(store.spousesOf(p.id)),
          store.childrenOf(p.id).length && "Children: " + names(store.childrenOf(p.id))].filter(Boolean);
        return h("div",{class:"review-person"},
          h("input",{type:"checkbox","aria-label":"Select " + store.fullName(p),onchange:e=>{
            if (e.target.checked) chosen.add(p.id); else chosen.delete(p.id);
            review.disabled = chosen.size !== 2;
          }}),h("div",{},row(p),h("p",{class:"hint"},details.join(" · "))));
      }),review);
  };
  openSheet(h("div",{},
    h("div",{class:"form-bar"},
      h("button",{type:"button",class:"text-btn plain","aria-label":"Back to menu",onclick:showMenu},"‹ Menu"),
      h("h2",{class:"form-title"},"Check tree"),
      h("span",{})),
    issue ? h("p",{class:"error"},issue) : h("p",{class:"hint"},"No conflicting links found."),
    h("h3",{},"Possible duplicates · " + duplicates.length),
    duplicates.length > 0 && h("p",{class:"hint"},"Different people can share a name. Only select two records if you know they describe the same person."),
    duplicates.map(group),
    h("h3",{},"One parent listed · " + missing.length),
    h("p",{class:"hint"},"Open a name to add the other parent if known."),
    h("div",{class:"review-names"},missing.map(row))));
}

function showHistory() {
  const rows = store.recentChanges().map((note,i) =>
    h("li", {}, h("button", {class:"row", onclick:()=>{
      if (!window.confirm("Undo “" + note.message + "”" + (i ? " and all " + i + " newer changes" : "") + "?")) return;
      closeSheet();
      undoLast(note);
    }},h("span",{class:"row-text"},h("span",{class:"row-name"},note.message),
      h("span",{class:"row-sub"},i ? "Undo this and " + i + " newer changes" : "Undo last change")))));
  openSheet(h("div",{},
    h("div",{class:"form-bar"},
      h("button",{type:"button",class:"text-btn plain","aria-label":"Back to menu",onclick:showMenu},"‹ Menu"),
      h("h2",{class:"form-title"},"Recent changes"),
      h("span",{})),
    h("p",{class:"hint"},"Last 30 changes in this tab. A reload or import clears this list."),
    h("ul",{class:"rows"},rows)));
}

export function showExport() {
  if (!store.hasPeople()) return;
  const count = store.allPeople().length;
  const name = fileName();
  const error = h("p", { class: "error", role: "alert" });
  const saveBtn = h("button", { type: "button", class: "btn wide with-icon primary-btn", onclick: () => doExport(name, error) },
    downloadIcon(), touch.matches ? "Save to Files…" : "Download file");

  openSheet(h("div", {},
    h("div", { class: "form-bar" },
      h("button", { type: "button", class: "text-btn plain", onclick: closeSheet }, "Cancel"),
      h("h2", { class: "form-title" }, "Export a backup"),
      h("span", {})),
    kicker(`${familyName() ? familyName() + " family · " : ""}${people(count)}`),
    h("p", { class: "context" }, lastBackupText()),
    h("div", { class: "field" },
      h("span", { class: "field-label" }, "Format"),
      h("div", { class: "format picked" },
        h("span", { class: "radio-dot", "aria-hidden": "true" }),
        h("span", { class: "row-text" },
          h("span", { class: "row-name" }, "Family file ", h("span", { class: "ext" }, ".family")),
          h("span", { class: "row-sub" }, "Everything: people and links. Imports back into this app on any device.")))),
    h("div", { class: "file-name" },
      h("p", { class: "label-caps" }, "File name"),
      h("p", { class: "file-name-text" }, name)),
    saveBtn,
    error,
    h("p", { class: "hint center" }, touch.matches
      ? "Choose “Save to Files” and pick iCloud Drive, so the file is safe even if this phone is lost."
      : "The file goes to your Downloads folder. Keep a copy in iCloud Drive to open it on your iPhone.")));
}

// Saves the file. On iPhone this opens the share sheet (with "Save to Files");
// on the Mac it downloads straight to the Downloads folder.
async function doExport(name, error) {
  if (store.stale()) return window.alert("Reload this tab before export. The saved tree changed or cannot be read.");
  error.textContent = "";
  const text = store.exportText(deviceName());
  const blob = new Blob([text], { type: "application/json" });

  if (touch.matches && navigator.canShare) {
    const file = new File([blob], name, { type: "application/json" });
    if (navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return exported(name, true, text);
      } catch (err) {
        if (err.name === "AbortError") return; // closed the share sheet without saving
        // Anything else: fall through and download it instead.
      }
    }
  }

  try {
    const url = URL.createObjectURL(blob);
    const a = h("a", { href: url, download: name, hidden: true });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    exported(name, false, text);
  } catch {
    error.textContent = "The file could not be saved. Try again.";
  }
}

function exported(name, shared, text) {
  openSheet(h("div", {class:"done"},
    kicker(shared ? "Share complete" : "Download started"),
    h("h2",{class:"done-title"},"Check your file"),
    h("p",{class:"file-name-text"},name),
    h("p",{class:"context"},"Look for this file in Files or Downloads. Confirm only if it is there."),
    h("button",{type:"button",class:"btn wide primary-btn",onclick:()=>{
      if (store.stale() || JSON.stringify(JSON.parse(text).tree) !== JSON.stringify(store.getData()))
        return window.alert("The tree changed. Export the latest version first.");
      store.markBackedUp();
      updateMenuDot();
      hideBar();
      closeSheet();
    }},"I checked the file"),
    h("button",{class:"text-btn center-btn",onclick:showExport},"Try again"),
    h("button",{class:"text-btn center-btn",onclick:closeSheet},"Keep reminder")));
}

export function pickFile() {
  const input = h("input", { type: "file", hidden: true });
  input.addEventListener("change", async () => {
    const file = input.files && input.files[0];
    input.remove();
    if (!file) return;
    let parsed;
    try {
      if (file.size > 20 * 1024 * 1024) throw new Error("This file is too big to be a family tree backup.");
      parsed = store.readFile(await file.text());
    } catch (err) {
      return showImportError(file.name, err.message);
    }
    showImportConfirm(file.name, parsed);
  });
  document.body.append(input); // Safari only opens the picker for inputs on the page
  input.click();
}

function fileCard(name, sub) {
  return h("div", { class: "file-card" },
    h("span", { class: "file-card-icon" }, treeIcon()),
    h("span", { class: "row-text" },
      h("span", { class: "file-card-name" }, name),
      sub && h("span", { class: "row-sub" }, sub)));
}

function showImportError(name, message) {
  openSheet(h("div", {},
    h("div", { class: "form-bar" },
      h("button", { type: "button", class: "text-btn plain", onclick: closeSheet }, "Cancel"),
      h("h2", { class: "form-title" }, "Import a file"),
      h("span", {})),
    fileCard(name),
    h("p", { class: "error big" }, message),
    h("p", { class: "context" }, "Nothing has changed in your tree."),
    h("button", { class: "btn wide", onclick: pickFile }, "Choose another file")));
}

function showImportConfirm(name, parsed, restoring = false) {
  const hereCount = store.allPeople().length;
  const hasTree = hereCount > 0;
  const info = store.backupInfo();
  const from = [parsed.device && `Exported from ${parsed.device === "this device" ? "another device" : (/^i/.test(parsed.device) ? "an " : "a ") + parsed.device}`,
    parsed.exportedAt && shortDate(parsed.exportedAt),
    people(parsed.count)].filter(Boolean).join(" · ");

  const replace = async () => {
    try { await store.replaceTree(parsed.tree, restoring); }
    catch (e) { window.alert(e.message); return; }
    updateMenuDot();
    hideBar();
    closeSheet();
    afterImport();
  };

  if (!hasTree) {
    return openSheet(h("div", {},
      h("div", { class: "form-bar" },
        h("button", { type: "button", class: "text-btn plain", onclick: closeSheet }, "Cancel"),
        h("h2", { class: "form-title" }, "Import a file"),
        h("span", {})),
      fileCard(name, from),
      h("p", { class: "context" }, `The ${people(parsed.count)} in this file will be your tree ${onThis()}.`),
      h("button", { type: "button", class: "btn wide primary-btn", onclick: replace }, "Open this tree")));
  }

  // There is already a tree here. Importing replaces it, so make that very clear
  // and offer to save a copy of it first.
  const copyStatus = h("p", { class: "hint" });
  const copyBtn = h("button", { class: "btn wide with-icon" }, downloadIcon(), "Save a copy of my tree first");
  copyBtn.addEventListener("click", async () => {
    const text = store.exportText(deviceName());
    const blob = new Blob([text], { type: "application/json" });
    const fname = fileName().replace(/\.family$/, " (before import).family");
    try {
      if (touch.matches && navigator.canShare) {
        const file = new File([blob], fname, { type: "application/json" });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file] });
          copyStatus.textContent = "Check the copy in Files before you replace your tree.";

          return;
        }
      }
      const url = URL.createObjectURL(blob);
      const a = h("a", { href: url, download: fname, hidden: true });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      copyStatus.textContent = "Download started. Check your copy before you replace your tree.";

    } catch (err) {
      if (err.name !== "AbortError") copyStatus.textContent = "The copy could not be saved. Try again.";
    }
  });

  const unsaved = info.changes > 0
    ? h("p", { class: "warn" }, `${plural(info.changes, "change")} on this ${deviceName() === "this device" ? "device" : deviceName()} ${info.changes === 1 ? "is" : "are"} not in any backup yet.`)
    : null;

  openSheet(h("div", {},
    h("div", { class: "form-bar" },
      h("button", { type: "button", class: "text-btn plain", onclick: closeSheet }, "Cancel"),
      h("h2", { class: "form-title" }, "Import a file"),
      h("span", {})),
    fileCard(name, from),
    h("div", { class: "replace-box" },
      kicker("This replaces your tree"),
      h("p", {}, `Your ${people(hereCount)} ${onThis()} will be swapped for the ${people(parsed.count)} in this file. The menu keeps one recovery copy of your current tree until the next import.`),
      unsaved),
    copyBtn,
    copyStatus,
    h("button", { class: "btn wide danger", onclick: () => confirmReplace(replace, hereCount) }, "Replace my tree"),
    h("p", { class: "hint center" }, "Joining two trees together, instead of replacing, comes in a later version.")));
}

// One last check, because this cannot be undone.
function confirmReplace(replace, hereCount) {
  const ok = window.confirm(`Replace your ${people(hereCount)} with the tree in this file?`);
  if (ok) replace();
}

// ---- The backup reminder ----
// Once a week (if anything changed) or after 10 changes, whichever comes first.
// On iPhone it slides up as a sheet; on the Mac it is a bar under the title.

const bar = document.getElementById("reminder-bar");

function reminderWords() {
  const info = store.backupInfo();
  const now = Date.now();
  const since = info.lastBackup || info.firstChange || now;
  const days = Math.floor((now - since) / DAY);
  let headline;
  if (!info.lastBackup) headline = "No backup yet";
  else if (days >= 7) headline = `${plural(days, "day")} since the last backup`;
  else headline = `${plural(info.changes, "change")} since the last backup`;
  const body = info.lastBackup
    ? `Since ${longDate(info.lastBackup)} you’ve made ${plural(info.changes, "change")}. They exist only ${onThis()} until you export.`
    : `You’ve made ${plural(info.changes, "change")}. Your tree exists only ${onThis()} until you export.`;
  return { headline, body };
}

function checkReminder() {
  if (sheet.open || !bar.hidden || !store.reminderDue()) return;
  store.snoozeReminder(); // whatever happens next, do not ask again until tomorrow
  const { headline, body } = reminderWords();
  if (wide.matches) return showBar(headline, body);
  openSheet(h("div", { class: "reminder" },
    kicker(headline),
    h("h2", { class: "done-title" }, "Time to save a copy"),
    h("p", { class: "context" }, body),
    h("button", { type: "button", class: "btn wide primary-btn", onclick: showExport }, "Export now"),
    h("button", { type: "button", class: "text-btn plain center-btn", onclick: closeSheet }, "Not now")));
}

function showBar(headline, body) {
  bar.replaceChildren(
    downloadIcon(),
    h("p", { class: "bar-text" }, h("strong", {}, headline + ". "), body),
    h("button", { type: "button", class: "text-btn", onclick: hideBar }, "Not now"),
    h("button", { type: "button", class: "btn small primary-btn", onclick: showExport }, "Export now"));
  bar.hidden = false;
}

function hideBar() {
  bar.hidden = true;
}
