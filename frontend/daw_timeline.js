/* Musique DAW Timeline Core (UMD: browser + Node.js) */
(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.MusiqueDawTimeline = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this), function () {
  "use strict";

  function deepClone(obj) {
    if (obj === null || obj === undefined) return obj;
    return JSON.parse(JSON.stringify(obj));
  }

  function round3(n) {
    return Math.round((Number(n) || 0) * 1000) / 1000;
  }

  /* ---------- DawHistory (bounded Undo/Redo stack with deep-clone isolation) ---------- */
  class DawHistory {
    constructor(maxSize) {
      const m = Math.round(Number(maxSize) || 80);
      this.maxSize = Math.max(5, Math.min(500, m));
      this.undoStack = [];
      this.redoStack = [];
    }

    push(label, snapshot) {
      this.undoStack.push({
        label: String(label || "Edição"),
        state: deepClone(snapshot),
      });
      if (this.undoStack.length > this.maxSize) {
        this.undoStack.shift();
      }
      this.redoStack.length = 0;
    }

    undo(currentSnapshot) {
      if (!this.undoStack.length) return null;
      const entry = this.undoStack.pop();
      this.redoStack.push({
        label: entry.label,
        state: deepClone(currentSnapshot),
      });
      return {
        label: entry.label,
        state: deepClone(entry.state),
      };
    }

    redo(currentSnapshot) {
      if (!this.redoStack.length) return null;
      const entry = this.redoStack.pop();
      this.undoStack.push({
        label: entry.label,
        state: deepClone(currentSnapshot),
      });
      return {
        label: entry.label,
        state: deepClone(entry.state),
      };
    }

    canUndo() {
      return this.undoStack.length > 0;
    }

    canRedo() {
      return this.redoStack.length > 0;
    }

    peekUndoLabel() {
      return this.undoStack.length ? this.undoStack[this.undoStack.length - 1].label : "";
    }

    peekRedoLabel() {
      return this.redoStack.length ? this.redoStack[this.redoStack.length - 1].label : "";
    }

    clear() {
      this.undoStack.length = 0;
      this.redoStack.length = 0;
    }
  }

  /* ---------- SelectionManager (single, multi, range, marquee) ---------- */
  class SelectionManager {
    constructor() {
      this.items = [];
    }

    _indexOf(trackKey, clipId) {
      return this.items.findIndex((it) => it.trackKey === trackKey && it.clipId === clipId);
    }

    selectSingle(trackKey, clipId) {
      if (!trackKey || !clipId) {
        this.items = [];
        return this.getAll();
      }
      this.items = [{ trackKey: String(trackKey), clipId: String(clipId) }];
      return this.getAll();
    }

    toggle(trackKey, clipId) {
      if (!trackKey || !clipId) return this.getAll();
      const tk = String(trackKey);
      const cid = String(clipId);
      const idx = this._indexOf(tk, cid);
      if (idx >= 0) this.items.splice(idx, 1);
      else this.items.push({ trackKey: tk, clipId: cid });
      return this.getAll();
    }

    selectRange(trackKey, orderedClipIds, fromClipId, toClipId) {
      const tk = String(trackKey || "");
      const ids = Array.isArray(orderedClipIds) ? orderedClipIds.map(String) : [];
      const i0 = ids.indexOf(String(fromClipId || ""));
      const i1 = ids.indexOf(String(toClipId || ""));
      if (!tk || i0 < 0 || i1 < 0) {
        return this.selectSingle(trackKey, toClipId);
      }
      const lo = Math.min(i0, i1);
      const hi = Math.max(i0, i1);
      this.items = ids.slice(lo, hi + 1).map((id) => ({ trackKey: tk, clipId: id }));
      return this.getAll();
    }

    selectAll(entries) {
      const seen = new Set();
      const out = [];
      for (const e of Array.isArray(entries) ? entries : []) {
        if (!e || !e.trackKey || !e.clipId) continue;
        const tk = String(e.trackKey);
        const cid = String(e.clipId);
        const k = `${tk}::${cid}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({ trackKey: tk, clipId: cid });
      }
      this.items = out;
      return this.getAll();
    }

    clear() {
      this.items = [];
    }

    has(trackKey, clipId) {
      return this._indexOf(String(trackKey || ""), String(clipId || "")) >= 0;
    }

    getPrimary() {
      if (!this.items.length) return null;
      const last = this.items[this.items.length - 1];
      return { trackKey: last.trackKey, clipId: last.clipId };
    }

    getAll() {
      return this.items.map((it) => ({ trackKey: it.trackKey, clipId: it.clipId }));
    }

    size() {
      return this.items.length;
    }

    marqueeFilter(clipRects, boxRect) {
      if (!boxRect || !Array.isArray(clipRects)) return [];
      const bLeft = Math.min(Number(boxRect.left) || 0, Number(boxRect.right) || 0);
      const bRight = Math.max(Number(boxRect.left) || 0, Number(boxRect.right) || 0);
      const bTop = Math.min(Number(boxRect.top) || 0, Number(boxRect.bottom) || 0);
      const bBottom = Math.max(Number(boxRect.top) || 0, Number(boxRect.bottom) || 0);
      const matched = [];
      for (const r of clipRects) {
        if (!r || !r.trackKey || !r.clipId) continue;
        const overlaps =
          Number(r.right) >= bLeft &&
          Number(r.left) <= bRight &&
          Number(r.bottom) >= bTop &&
          Number(r.top) <= bBottom;
        if (overlaps) {
          matched.push({ trackKey: String(r.trackKey), clipId: String(r.clipId) });
        }
      }
      return matched;
    }
  }

  /* ---------- Non-Destructive Auto Crossfades ---------- */
  function clipDurFor(clip, rawDur) {
    const ts = Math.max(0, Number(clip.trimStart ?? clip.trim_start ?? 0) || 0);
    const rawTe = clip.trimEnd ?? clip.trim_end;
    const effEnd = (rawTe !== null && rawTe !== undefined && Number(rawTe) > ts + 0.05)
      ? (rawDur > 0 ? Math.min(rawDur, Number(rawTe)) : Number(rawTe))
      : rawDur;
    return Math.max(0, effEnd - ts);
  }

  function computeAutoCrossfades(clips, rawDur) {
    const zones = [];
    if (!Array.isArray(clips) || clips.length < 2) return zones;
    const safeRaw = Math.max(0, Number(rawDur) || 0);
    const sorted = clips
      .filter((c) => c && !c.muted)
      .slice()
      .sort((a, b) => (Number(a.offset) || 0) - (Number(b.offset) || 0));

    for (let i = 0; i < sorted.length - 1; i++) {
      const prev = sorted[i];
      const next = sorted[i + 1];
      const prevStart = Math.max(0, Number(prev.offset) || 0);
      const nextStart = Math.max(0, Number(next.offset) || 0);
      const prevDur = clipDurFor(prev, safeRaw);
      const nextDur = clipDurFor(next, safeRaw);
      if (prevDur <= 0.01 || nextDur <= 0.01) continue;
      const prevEnd = prevStart + prevDur;
      if (prevEnd > nextStart + 0.005) {
        const ov = round3(Math.min(prevEnd - nextStart, prevDur * 0.5, nextDur * 0.5));
        if (ov > 0.005) {
          prev.fadeOut = round3(Math.max(Number(prev.fadeOut ?? prev.fade_out ?? 0) || 0, ov));
          next.fadeIn = round3(Math.max(Number(next.fadeIn ?? next.fade_in ?? 0) || 0, ov));
          zones.push({
            trackOverlapStart: round3(nextStart),
            trackOverlapEnd: round3(nextStart + ov),
            duration: ov,
            prevId: prev.id,
            nextId: next.id,
          });
        }
      }
    }
    return zones;
  }

  /* ---------- Viewport Culling & Cursor-Anchored Scroll ---------- */
  function computeViewportTimeWindow(scrollLeft, clientWidth, totalLaneWidth, viewDur, overscanRatio) {
    const dur = Math.max(0, Number(viewDur) || 0);
    const laneW = Number(totalLaneWidth) || 0;
    const visW = Math.max(0, Number(clientWidth) || 0);
    if (dur <= 0 || laneW <= 0 || visW <= 0) {
      return { startSec: 0, endSec: dur };
    }
    const sLeft = Math.max(0, Number(scrollLeft) || 0);
    const overscan = Math.max(0, Number(overscanRatio ?? 0.25));
    const pxPerSec = laneW / dur;
    const rawStart = sLeft / pxPerSec;
    const rawEnd = (sLeft + visW) / pxPerSec;
    const pad = Math.max(0, (rawEnd - rawStart) * overscan);
    return {
      startSec: Math.max(0, rawStart - pad),
      endSec: Math.min(dur, rawEnd + pad),
    };
  }

  function isClipInWindow(startSec, endSec, win) {
    if (!win) return true;
    return Number(endSec) >= Number(win.startSec) && Number(startSec) <= Number(win.endSec);
  }

  function computeCursorAnchoredScroll(scrollPos, cursorOffsetInViewport, oldContentSize, newContentSize) {
    const oldSize = Math.max(1, Number(oldContentSize) || 1);
    const newSize = Math.max(1, Number(newContentSize) || 1);
    const sPos = Math.max(0, Number(scrollPos) || 0);
    const curOff = Number(cursorOffsetInViewport) || 0;
    const ratio = (sPos + curOff) / oldSize;
    return Math.max(0, ratio * newSize - curOff);
  }

  return {
    DawHistory,
    SelectionManager,
    computeAutoCrossfades,
    computeViewportTimeWindow,
    isClipInWindow,
    computeCursorAnchoredScroll,
  };
});
