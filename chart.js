// chart.js
// Draws the family chart and lets you move around it:
// drag to move, pinch or Cmd/Ctrl-scroll to zoom, and the + / − / centre buttons.
// Where things go is worked out in layout.js.

import { layoutTree, BOX_W, BOX_H } from "./layout.js";
import { pathTo } from "./kin.js";
import * as fold from "./fold.js";
import { groups } from "./branch.js";
import { lineData, layoutLine, WHOLE } from "./lines.js";

const MIN_SCALE = 0.25;
const MAX_SCALE = 2;
const SVG_NS = "http://www.w3.org/2000/svg";
const FRAME_TOP = 40; // room above a separate branch for its label

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// container: the element the chart fills.
// options.onSelect(id, event): a box was tapped. options.onEmpty(): empty space was tapped.
// options.onFold(id): the − or +N button under a box was tapped.
// options.insets(): how much of the chart is covered by the person panel { right, bottom }.
export function createChart(container, { onSelect, onEmpty, onFold, onPanEnd, insets }) {
  const world = document.createElement("div");
  world.className = "chart-world";
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.classList.add("chart-lines");
  const boxes = document.createElement("div");
  world.append(svg, boxes);
  container.append(world);

  let scale = 1;
  let tx = 0;
  let ty = 0;
  let layout = null;
  let layoutKey = null;
  let data = null;
  let meId = null;
  let selectedId = null;
  let route = null;
  let pair = null; // { from, to } while the relationship finder is open
  let line = WHOLE; // the top ancestor of the family line showing, or WHOLE for everyone at once
  const listeners = new Set();

  function apply({ animate = false } = {}) {
    world.classList.toggle("animate", animate);
    world.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
    listeners.forEach((fn) => fn(scale));
  }

  // The part of the chart that is not covered by the panel.
  function visibleArea() {
    const r = container.getBoundingClientRect();
    const cover = insets ? insets() : { right: 0, bottom: 0 };
    const top = cover.top || 0;
    return { w: Math.max(1,r.width - cover.right), top, h: Math.max(1,r.height - cover.bottom - top) };
  }

  function zoomAt(px, py, newScale, opts) {
    newScale = clamp(newScale, MIN_SCALE, MAX_SCALE);
    const wx = (px - tx) / scale;
    const wy = (py - ty) / scale;
    scale = newScale;
    tx = px - wx * scale;
    ty = py - wy * scale;
    apply(opts);
  }

  function zoomBy(factor) {
    const v = visibleArea();
    zoomAt(v.w / 2, v.top + v.h / 2, scale * factor, { animate: true });
  }

  // Box position on screen, or null.
  function boxOnScreen(id) {
    const n = layout?.nodes.get(id);
    if (!n) return null;
    return { x: tx + n.x * scale, y: ty + n.y * scale, w: BOX_W * scale, h: BOX_H * scale };
  }

  function centreOn(id, { animate = true, onlyIfHidden = false, adjacent = false } = {}) {
    clearTimeout(panTimer);
    const n = layout?.nodes.get(id);
    if (!n) return;
    const v = visibleArea();
    if (onlyIfHidden) {
      const b = boxOnScreen(id);
      const m = 16;
      if (b.x >= m && b.y >= m + v.top && b.x + b.w <= v.w - m && b.y + b.h <= v.top + v.h - m) return;
    }
    tx = v.w / 2 - (n.x + BOX_W / 2) * scale;
    // On a narrow screen, show the next full column alongside the person.
    // Move the camera only. The family layout and the user's zoom stay intact.
    if (adjacent && !route && line !== WHOLE && v.w < 700) {
      const edge = layout.lines.childLines.find(l => l.parents.includes(id));
      const other = edge?.child || layout.lines.childLines.find(l => l.child === id)?.parents[0];
      const next = layout.nodes.get(other);
      if (next && (Math.abs(next.x - n.x) + BOX_W) * scale <= v.w - 18)
        tx -= (next.x - n.x) / 2 * scale;
    }
    ty = v.top + v.h / 2 - (n.y + BOX_H / 2) * scale;
    if (adjacent && !route && line !== WHOLE) {
      // When a jump lands near the edge, use spare space for relatives.
      const width = layout.width * scale, height = layout.height * scale;
      const pad = Math.min(40, v.h * .1);
      if (width <= v.w - 24) tx = (v.w - width)/2;
      else tx = clamp(tx, v.w - width - 12, 12);
      if (height <= v.h - 2*pad) ty = v.top + (v.h - height)/2;
      else ty = clamp(ty, v.top + v.h - height - pad, v.top + pad);
    }
    apply({ animate });
  }

  // ---- Drawing ----

  function draw() {
    // Only the family line showing is drawn. Folded branches are left out too,
    // before working out positions.
    const byLine = line !== WHOLE && data.people[line];
    const shown = route ? {branches:new Map(),canFold:new Set()} :
      fold.view(byLine ? lineData(data, line) : data);
    if (route) {
      // The path length depends on generations, not tree size.
      const nodes = new Map(), childLines = [];
      route.forEach((id,i) => {
        const y = i * (BOX_H + 20);
        nodes.set(id,{id,x:0,y});
        if (i) childLines.push({parents:[route[i-1]],child:id,points:[[BOX_W/2,y-20],[BOX_W/2,y]]});
      });
      layout = { nodes, lines:{childLines,spouseLines:[]}, parts:[], width:BOX_W,height:route.length*(BOX_H+20) };
      layoutKey = null;
    } else {
      const key = line + "|" + JSON.stringify(shown.data);
      if (key !== layoutKey) {
        layout = byLine ? layoutLine(shown.data,line) : layoutTree(shown.data);
        layoutKey = key;
      }
    }
    const pad = 40;
    svg.setAttribute("width", layout.width + pad * 2);
    svg.setAttribute("height", layout.height + pad * 2);
    svg.style.left = -pad + "px";
    svg.style.top = -pad + "px";
    svg.setAttribute("viewBox", `${-pad} ${-pad} ${layout.width + pad * 2} ${layout.height + pad * 2}`);

    // The chain of people between you and the person tapped is drawn in gold.
    // While the relationship finder is open, it is the chain between its two people instead.
    const path = pair ? pathTo(data, pair.from, pair.to) : selectedId ? pathTo(data, meId, selectedId) : [];
    const onPath = new Set(path);
    const linked = (a, b) => path.some((id, i) => (id === a && path[i + 1] === b) || (id === b && path[i + 1] === a));

    const grey = [];
    const gold = [];
    const badges = [];
    for (const line of layout.lines.childLines) {
      const isGold = line.parents.some((p) => linked(p, line.child));
      (isGold ? gold : grey).push(polyline(line.points, isGold ? "gold" : "plain"));
    }
    for (const line of layout.lines.spouseLines) {
      const isGold = linked(line.a, line.b);
      const cls = (isGold ? "gold" : "plain") + (line.former ? " former" : "");
      (isGold ? gold : grey).push(polyline(line.points, cls));
      if (line.number) badges.push(badge(line.badge, line.number, cls));
    }
    svg.replaceChildren(...grey, ...gold, ...badges);

    const els = branchFrames();
    for (const n of layout.nodes.values()) {
      const p = data.people[n.id];
      const rest = [p.father, p.family].filter(Boolean).join(" ");
      const box = document.createElement("button");
      box.type = "button";
      box.className = "box";
      if (n.id === meId) box.classList.add("me");
      if (n.married) box.classList.add("married-in");
      if (onPath.has(n.id)) box.classList.add("on-path");
      if (n.id === selectedId) box.classList.add("selected");
      const end = pair ? (n.id === pair.from ? "From" : n.id === pair.to ? "To" : null) : null;
      if (end) box.classList.add("selected", "pair-end");
      const branch = shown.branches.get(n.id);
      if (branch) box.classList.add("folded");
      box.dataset.id = n.id;
      if (route) box.style.width = "238px";
      box.style.left = (n.x - (route ? (238 - BOX_W) / 2 : 0)) + "px";
      box.style.top = n.y + "px";
      box.setAttribute("aria-label", [p.first, rest].filter(Boolean).join(" ") + (n.id === meId ? ", you" : ""));
      const first = document.createElement("span");
      first.className = "box-first";
      first.textContent = p.first;
      box.title = [p.first, rest].filter(Boolean).join(" ");
      box.append(first);
      if (rest) {
        const sub = document.createElement("span");
        sub.className = "box-rest";
        sub.textContent = rest;
        box.append(sub);
      }
      if (end || n.id === meId) {
        const tag = document.createElement("span");
        tag.className = "box-you";
        tag.textContent = end || "You";
        box.append(tag);
      }
      els.push(box);

      // The small button under anyone with children: − folds them away, +N opens them again.
      // In a family line, the − sits with the person who is in the line by blood, not under their husband or wife.
      if (branch || (shown.canFold.has(n.id) && !n.married)) {
        const name = p.first;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = branch ? "fold open-btn" : "fold";
        btn.dataset.fold = n.id;
        btn.style.left = (n.fold ? n.fold.x : n.x + BOX_W / 2) + "px";
        btn.style.top = (n.fold ? n.fold.y : n.y + BOX_H) + "px";
        if (branch) {
          btn.classList.toggle("has-me", branch.hasMe);
          btn.textContent = "+" + branch.count + (branch.hasMe ? " · you" : "");
          btn.setAttribute("aria-label", `Open ${name}’s branch, ${branch.count} ${branch.count === 1 ? "person" : "people"}`
            + (branch.hasMe ? ", including you" : ""));
        } else {
          btn.textContent = "−";
          btn.setAttribute("aria-label", `Fold away ${name}’s branch`);
        }
        els.push(btn);
      }
    }
    boxes.replaceChildren(...els);
  }

  // A dashed frame around each separate branch, saying how many people are in it.
  function branchFrames() {
    const g = groups(data);
    const frames = [];
    for (const part of layout.parts) {
      const group = g.groupOf.get(part.ids[0]);
      if (!group || group.isMain) continue;
      const pad = 22;
      const count = group.ids.length;
      const frame = document.createElement("div");
      frame.className = "branch-frame";
      frame.style.left = part.x - pad + "px";
      frame.style.top = -FRAME_TOP + "px";
      frame.style.width = part.width + pad * 2 + "px";
      frame.style.height = part.height + FRAME_TOP + pad + 4 + "px";
      const label = document.createElement("span");
      label.className = "branch-label";
      label.textContent = `Not yet connected · ${count === 1 ? "1 person" : count + " people"}`;
      frame.append(label);
      frames.push(frame);
    }
    return frames;
  }

  function polyline(points, cls) {
    const el = document.createElementNS(SVG_NS, "polyline");
    el.setAttribute("points", points.map((p) => p.join(",")).join(" "));
    el.setAttribute("class", cls);
    return el;
  }

  function badge(at, number, cls) {
    const g = document.createElementNS(SVG_NS, "g");
    g.setAttribute("class", "badge " + cls);
    const c = document.createElementNS(SVG_NS, "circle");
    c.setAttribute("cx", at.x);
    c.setAttribute("cy", at.y);
    c.setAttribute("r", 8);
    const t = document.createElementNS(SVG_NS, "text");
    t.setAttribute("x", at.x);
    t.setAttribute("y", at.y);
    t.textContent = number;
    g.append(c, t);
    return g;
  }

  // ---- Moving and zooming ----

  const pointers = new Map();
  let drag = null; // { x, y, tx, ty } where a one-finger drag started
  let pinch = null; // { dist, mx, my, scale, tx, ty }
  let moved = false;
  let swallowClick = false;

  const local = (e) => {
    const r = container.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  function startPinch() {
    const [a, b] = [...pointers.values()];
    pinch = {
      dist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
      mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, scale, tx, ty,
    };
  }

  container.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    pointers.set(e.pointerId, local(e));
    if (pointers.size === 1) {
      const p = local(e);
      drag = { x: p.x, y: p.y, tx, ty };
      moved = false;
      swallowClick = false;
    } else if (pointers.size === 2) {
      moved = true;
      swallowClick = true;
      startPinch();
      for (const id of pointers.keys()) {
        try { container.setPointerCapture(id); } catch {}
      }
    }
  });

  container.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId)) return;
    const p = local(e);
    pointers.set(e.pointerId, p);
    if (pointers.size >= 2 && pinch) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const s = clamp(pinch.scale * (dist / pinch.dist), MIN_SCALE, MAX_SCALE);
      const wx = (pinch.mx - pinch.tx) / pinch.scale;
      const wy = (pinch.my - pinch.ty) / pinch.scale;
      scale = s;
      tx = mx - wx * s;
      ty = my - wy * s;
      apply();
      return;
    }
    if (!drag) return;
    const dx = p.x - drag.x;
    const dy = p.y - drag.y;
    if (!moved && Math.hypot(dx, dy) > 6) {
      moved = true;
      swallowClick = true;
      container.classList.add("dragging");
      try { container.setPointerCapture(e.pointerId); } catch {}
    }
    if (moved) {
      tx = drag.tx + dx;
      ty = drag.ty + dy;
      apply();
    }
  });

  // Update the trail after a gesture. If a very long drag leaves only
  // empty space, bring the nearest card back within reach.
  let panTimer;
  function endPan() {
    clearTimeout(panTimer);
    panTimer = setTimeout(() => {
      if (!container.isConnected || pointers.size || !layout || route || pair) return;
      const v = visibleArea();
      let nearest, distance = Infinity, visible;
      for (const id of layout.nodes.keys()) {
        const b = boxOnScreen(id);
        const x = b.x + b.w/2, y = b.y + b.h/2;
        const d = Math.hypot(x - v.w/2, y - v.top - v.h/2);
        if (d < distance) { nearest = id; distance = d; }
        if (x >= 0 && x <= v.w && y >= v.top && y <= v.top+v.h &&
            (!visible || d < visible.distance)) visible = {id, distance:d};
      }
      if (!visible && nearest) centreOn(nearest);
      if (nearest) onPanEnd?.(visible?.id || nearest);
    }, 160);
  }

  const release = (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pointers.size === 1) {
      // One finger lifted after a pinch: carry on dragging with the other.
      const [p] = pointers.values();
      drag = { x: p.x, y: p.y, tx, ty };
      pinch = null;
    } else if (pointers.size === 0) {
      drag = null;
      pinch = null;
      container.classList.remove("dragging");
      if (moved) endPan();
    }
  };
  container.addEventListener("pointerup", release);
  container.addEventListener("pointercancel", release);

  // A drag should not count as a tap.
  container.addEventListener("click", (e) => {
    if (swallowClick) {
      swallowClick = false;
      e.stopPropagation();
      e.preventDefault();
      return;
    }
    const foldBtn = e.target.closest(".fold");
    const box = e.target.closest(".box");
    if (foldBtn) { e.stopPropagation(); onFold?.(foldBtn.dataset.fold); }
    else if (box) onSelect(box.dataset.id, e);
    else if (!e.target.closest(".chart-controls")) onEmpty();
  }, true);

  // Mouse wheel and Mac trackpad: scroll moves, pinch or Cmd/Ctrl-scroll zooms.
  container.addEventListener("wheel", (e) => {
    if (e.target.closest(".chart-controls")) return;
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    if (e.ctrlKey || e.metaKey) {
      const p = local(e);
      zoomAt(p.x, p.y, scale * Math.exp(-clamp(e.deltaY * unit, -30, 30) * 0.01));
    } else {
      tx -= e.deltaX * unit;
      ty -= e.deltaY * unit;
      apply();
      endPan();
    }
  }, { passive: false });

  // Safari on Mac sends trackpad pinches as "gesture" events.
  let gestureStart = null;
  container.addEventListener("gesturestart", (e) => {
    e.preventDefault();
    gestureStart = pointers.size ? null : scale; // on iPhone the finger events already handle it
  });
  container.addEventListener("gesturechange", (e) => {
    e.preventDefault();
    if (gestureStart == null) return;
    const p = local(e);
    zoomAt(p.x, p.y, gestureStart * e.scale);
  });
  container.addEventListener("gestureend", (e) => e.preventDefault());

  return {
    // Draw the tree. Keeps the person in `keep` at the same spot on screen.
    update(newData, { keep } = {}) {
      const before = keep ? boxOnScreen(keep) : null;
      data = newData;
      meId = newData.meId;
      if (route?.some(id => !newData.people[id])) route = null;
      if (selectedId && !newData.people[selectedId]) selectedId = null;
      draw();
      const after = keep ? layout.nodes.get(keep) : null;
      if (before && after) {
        tx = before.x - after.x * scale;
        ty = before.y - after.y * scale;
        apply();
      }
    },
    // Show one family line (its top ancestor's id), or WHOLE for the whole tree.
    setLine(id, { keep } = {}) {
      clearTimeout(panTimer);
      if (id === line) return;
      line = id;
      if (data) this.update(data, { keep });
    },
    get line() { return line; },
    // Walk the connections actually drawn here, including a spouse who
    // married into this line. Cousins can have more than one path by blood.
    trail(id) {
      if (!layout.nodes.has(id) || line === WHOLE || route) return [];
      const path = [], seen = new Set();
      while (id && !seen.has(id)) {
        seen.add(id);
        const married = !!layout.nodes.get(id)?.married;
        path.unshift({id, married});
        if (id === line) break;
        id = married ? layout.lines.spouseLines.find(l => l.b === id)?.a
          : layout.lines.childLines.find(l => l.child === id)?.parents[0];
      }
      return path;
    },
    get ids() { return [...layout.nodes.keys()]; },
    select(id) {
      if (selectedId === id) return;
      selectedId = id;
      draw();
    },
    // The two people the relationship finder is comparing, or null to go back to normal.
    snapshot() { return {scale, tx, ty, line, selectedId, folded:fold.snapshot()}; },
    restore(v) {
      clearTimeout(panTimer);
      fold.restore(v.folded);
      line = v.line;
      selectedId = data.people[v.selectedId] ? v.selectedId : null;
      scale = v.scale; tx = v.tx; ty = v.ty;
      route = pair = null;
      draw();
      apply();
    },
    setPair(from, to, path = null) {
      route = path?.length ? path : null;
      document.body.classList.toggle("route-view",!!route);
      pair = from && to ? { from, to } : null;
      draw();
    },
    // Move and zoom so all these people fit in the part of the chart you can see.
    fitTo(ids, { animate = true, floor = MIN_SCALE, focus } = {}) {
      const ns = ids.map((id) => layout?.nodes.get(id)).filter(Boolean);
      if (!ns.length) return;
      const x0 = Math.min(...ns.map((n) => n.x));
      const y0 = Math.min(...ns.map((n) => n.y));
      const x1 = Math.max(...ns.map((n) => n.x + BOX_W));
      const y1 = Math.max(...ns.map((n) => n.y + BOX_H));
      const v = visibleArea();
      const m = 16;
      const fit = Math.min((v.w - m * 2) / (route ? 238 : x1 - x0), (v.h - m * 2) / (y1 - y0));
      scale = clamp(Math.min(fit, 1), floor, MAX_SCALE);
      if (scale > fit && focus && layout.nodes.has(focus)) {
        const n = layout.nodes.get(focus);
        if (x1 - x0 > (v.w - 2*m)/scale) {
          tx = clamp(v.w/2 - (n.x + BOX_W/2)*scale, v.w - m - x1*scale, m - x0*scale);
        } else tx = v.w/2 - ((x0 + x1)/2)*scale;
        ty = v.top + v.h/2 - ((y1-y0)*scale > v.h - 2*m ? n.y + BOX_H/2 : (y0+y1)/2)*scale;
        return apply({animate});
      }
      tx = v.w / 2 - ((x0 + x1) / 2) * scale;
      ty = v.top + v.h / 2 - ((y0 + y1) / 2) * scale;
      apply({ animate });
    },
    centreOn,
    has(id) { return !!layout?.nodes.has(id); },
    zoomBy,
    setScale(s) { scale = clamp(s, MIN_SCALE, MAX_SCALE); apply(); },
    panBy(dx, dy) { tx += dx; ty += dy; apply({ animate: true }); endPan(); },
    get scale() { return scale; },
    onZoom(fn) { listeners.add(fn); fn(scale); },
  };
}
