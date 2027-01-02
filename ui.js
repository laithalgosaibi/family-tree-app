// ui.js
// Small building blocks shared by the screens: making elements and the pop-up sheet.

export const sheet = document.getElementById("sheet");
const sheetBody = document.getElementById("sheet-body");

// h("p", { class: "note" }, "Hello") makes <p class="note">Hello</p>.
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === false || value == null) continue;
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key === "class") el.className = value;
    else el.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    el.append(child.nodeType ? child : document.createTextNode(child));
  }
  return el;
}

export const kicker = (text) => h("p", { class: "kicker" }, text);

let dirty = false;
sheet.addEventListener("input", e => { if (e.target.type !== "search") dirty = true; });
sheet.addEventListener("click", e => {
  if (e.target.closest("[data-clean]")) return;
  if (e.target.closest(".seg,.link-pick,.link-actions button")) dirty = true;
});
export function sheetDismiss() {
  if (!dirty || window.confirm("Discard your unfinished changes?")) closeSheet();
}
sheet.addEventListener("cancel", e => { e.preventDefault(); sheetDismiss(); });

export function openSheet(content) {
  dirty = false;
  sheetBody.replaceChildren(h("div", { class: "grabber", "aria-hidden": "true" }), content);
  if (!sheet.open) sheet.showModal();
  sheetBody.scrollTop = 0;
  // Focus the first visible text/search input instead of Cancel/Close/Back,
  // or focus the sheet container itself when there is no text input.
  const firstInput = [...sheetBody.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([disabled])')]
    .find((el) => !el.closest("[hidden]") && el.offsetParent !== null);
  if (firstInput) {
    firstInput.focus({ preventScroll: true });
  } else {
    sheetBody.setAttribute("tabindex", "-1");
    sheetBody.focus({ preventScroll: true });
  }
}

export function closeSheet() {
  sheet.close();
}

sheet.addEventListener("click", (e) => {
  if (e.target === sheet) sheetDismiss(); // tap outside the card closes it
});

// A small drawing made of lines, used on buttons. `paths` is SVG path data.
export function icon(paths, cls = "icon") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("class", cls);
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = paths;
  return svg;
}

export const plusIcon = (cls = "icon") => icon('<path d="M10 4v12M4 10h12"/>', cls);
export const familyTreeIcon = (cls = "icon") => icon('<rect x="7" y="2" width="6" height="5" rx="1"/><path d="M10 7v3M4 13v-3h12v3M16 10v3"/><rect x="1" y="13" width="6" height="5" rx="1"/><rect x="13" y="13" width="6" height="5" rx="1"/>', cls);
export const branchIcon = (cls = "icon") => icon('<circle cx="5" cy="5" r="2"/><circle cx="15" cy="5" r="2"/><circle cx="5" cy="15" r="2"/><path d="M5 7v6M5 10h7a3 3 0 0 0 3-3"/>', cls);

// A row of two buttons where one is picked, like Son | Daughter.
export function makeSegment(label, options, picked, onPick, disabledValues = []) {
  const buttons = options.map(([value, text]) =>
    h("button", {
      type: "button",
      class: "seg",
      "aria-pressed": String(value === picked),
      disabled: disabledValues.includes(value),
      onclick: () => {
        buttons.forEach((b) => b.setAttribute("aria-pressed", String(b === buttons[options.findIndex(([v]) => v === value)])));
        onPick(value);
      },
    }, text));
  return h("div", { class: "field" },
    label && h("span", { class: "field-label" }, label),
    h("div", { class: "segment" }, buttons));
}

// ---- A small "are you sure?" card in the middle of the screen ----
// It sits on top of everything, even an open sheet.

const confirmBox = document.getElementById("confirm");
confirmBox.addEventListener("click", (e) => {
  if (e.target === confirmBox) confirmBox.close(); // tap outside: same as Keep
});

export const trashIcon = (cls) => icon('<path d="M4 5.5h12M8 5.5V4h4v1.5M5.5 5.5l.8 11h7.4l.8-11M8.5 8.5v5.5M11.5 8.5v5.5"/>', cls);

// content: what to show. yes: the words on the red button. onYes: what it does.
export function askToConfirm({ title, body, yes, keep = "Keep", onYes }) {
  const yesBtn = h("button", { class: "btn small danger-btn with-icon", onclick: () => { confirmBox.close(); onYes(); } },
    trashIcon(), yes);
  confirmBox.replaceChildren(
    h("div", { class: "confirm-icon" }, trashIcon("icon big")),
    h("h2", { class: "confirm-title" }, title),
    ...body.filter(Boolean).map((t) => (typeof t === "string" ? h("p", {}, t) : t)),
    h("div", { class: "confirm-actions" },
      h("button", { class: "btn small keep-btn", onclick: () => confirmBox.close() }, keep),
      yesBtn));
  confirmBox.showModal();
  yesBtn.blur();
}
