// undo.js
// Change messages point to a specific history entry. A later change replaces
// both the message and its action so Undo never targets an unrelated edit.

import * as store from "./store.js";
import { h } from "./ui.js";

const SHOW_FOR = 10000; // with an Undo button
const SHOW_SHORT = 4000; // just saying what happened

let toast = null;
let timer = null;

export function init() {
  store.onHistory((note) => { hide(); if (note) show(note, true); });

  document.addEventListener("keydown", (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "z") return;
    if (e.target.closest?.("input, textarea") || document.querySelector("dialog[open]")) return;
    e.preventDefault();
    undoLast();
  });
}

export async function undoLast(expected = store.lastChange()) {
  try {
    const note = await store.undo(expected);
    if (!note) return show({message: "Nothing to undo."});
    show({ message: "Undone.", detail: "Taken back: " + note.message });
  } catch (err) { window.alert(err.message); }
}

export function show(note, withUndo = false, actions = []) {
  hide();
  const { message, detail } = note;
  const ms = withUndo ? SHOW_FOR : SHOW_SHORT;
  toast = h("div", { class: "toast", role: "status" },
    h("div", { class: "toast-text" },
      h("p", { class: "toast-message" }, message),
      detail && h("p", { class: "toast-detail" }, detail)),
    h("div", {class:"toast-actions"},
      actions.map(([title,fn]) => h("button",{class:"text-btn",onclick:()=>{hide(); fn();}},title)),
      withUndo && h("button", { class: "btn small", onclick: () => undoLast(note) }, "Undo")),
    h("span", { class: "toast-time", style: `animation-duration: ${ms}ms`, "aria-hidden": "true" }));
  document.body.append(toast);
  timer = setTimeout(hide, ms);
}

function hide() {
  clearTimeout(timer);
  toast?.remove();
  toast = null;
}
