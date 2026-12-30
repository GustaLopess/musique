/* Musique DAW Non-Destructive Track Automation Engine (UMD: browser + Node.js) */
(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.MusiqueDawAutomation = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this), function () {
  "use strict";

  const AUTOMATION_PARAMS = {
    volume: { label: "Volume", min: 0, max: 1.5, defaultVal: 0.5, format: (v) => `${Math.round(v * 100)}%` },
    pan: { label: "Pan", min: -1, max: 1, defaultVal: 0, format: (v) => (Math.abs(v) < 0.04 ? "C" : (v < 0 ? `L${Math.round(-v * 100)}` : `R${Math.round(v * 100)}`)) },
    "fx.filter": { label: "FX Filtro", min: 0.05, max: 1, defaultVal: 1, format: (v) => `${Math.round(300 * Math.pow(20000 / 300, Math.max(0.05, Math.min(1, v))))} Hz` },
    "fx.drive": { label: "FX Drive", min: 0, max: 1, defaultVal: 0, format: (v) => `${Math.round(v * 100)}%` },
    "fx.delay": { label: "FX Delay", min: 0, max: 0.65, defaultVal: 0, format: (v) => `${Math.round((v / 0.65) * 100)}%` },
    "fx.reverb": { label: "FX Reverb", min: 0, max: 0.85, defaultVal: 0, format: (v) => `${Math.round((v / 0.85) * 100)}%` },
    "fx.comp": { label: "FX Comp", min: 0, max: 1, defaultVal: 0, format: (v) => `${Math.round(v * 100)}%` },
  };

  function getParamSpec(param) {
    return AUTOMATION_PARAMS[param] || AUTOMATION_PARAMS.volume;
  }

  function clampVal(param, value) {
    const spec = getParamSpec(param);
    const n = Number(value);
    if (!Number.isFinite(n)) return spec.defaultVal;
    return Math.max(spec.min, Math.min(spec.max, n));
  }

  function round3(n) {
    return Math.round((Number(n) || 0) * 1000) / 1000;
  }

  function makePtId() {
    return `ap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function normalizePoints(param, rawPts) {
    if (!Array.isArray(rawPts)) return [];
    const out = [];
    for (const p of rawPts.slice(0, 500)) {
      if (!p || typeof p !== "object") continue;
      const t = Math.max(0, Math.min(3600, Number(p.time)));
      if (!Number.isFinite(t)) continue;
      out.push({
        id: String(p.id || makePtId()).slice(0, 32),
        time: round3(t),
        value: round3(clampVal(param, p.value)),
      });
    }
    out.sort((a, b) => a.time - b.time);
    return out;
  }

  function normalizeAutomation(raw) {
    const src = (raw && typeof raw === "object") ? raw : {};
    const activeParam = AUTOMATION_PARAMS[src.activeParam] ? src.activeParam : "volume";
    const lanes = {};
    const srcLanes = (src.lanes && typeof src.lanes === "object") ? src.lanes : {};
    for (const key of Object.keys(AUTOMATION_PARAMS)) {
      if (Array.isArray(srcLanes[key]) && srcLanes[key].length) {
        lanes[key] = normalizePoints(key, srcLanes[key]);
      }
    }
    return {
      enabled: src.enabled !== false,
      activeParam,
      expanded: Boolean(src.expanded),
      lanes,
    };
  }

  function evaluateAutomation(points, timeSec) {
    if (!Array.isArray(points) || !points.length) return null;
    const t = Math.max(0, Number(timeSec) || 0);
    if (points.length === 1) return Number(points[0].value);
    if (t <= points[0].time) return Number(points[0].value);
    const last = points[points.length - 1];
    if (t >= last.time) return Number(last.value);
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      if (t >= a.time && t <= b.time) {
        const span = b.time - a.time;
        if (span <= 1e-6) return Number(b.value);
        const f = (t - a.time) / span;
        return Number(a.value) + (Number(b.value) - Number(a.value)) * f;
      }
    }
    return Number(last.value);
  }

  function upsertPoint(points, timeSec, value, param, idOverride) {
    const list = Array.isArray(points) ? points.slice() : [];
    const t = round3(Math.max(0, Math.min(3600, Number(timeSec) || 0)));
    const v = round3(clampVal(param || "volume", value));
    const existing = list.find((p) => (idOverride && p.id === idOverride) || Math.abs(p.time - t) < 0.02);
    if (existing) {
      existing.time = t;
      existing.value = v;
      list.sort((a, b) => a.time - b.time);
      return { points: list, point: existing };
    }
    const pt = { id: String(idOverride || makePtId()), time: t, value: v };
    list.push(pt);
    list.sort((a, b) => a.time - b.time);
    return { points: list, point: pt };
  }

  function movePoint(points, id, nextTime, nextValue, param) {
    const list = Array.isArray(points) ? points.slice() : [];
    const pt = list.find((p) => p.id === id);
    if (!pt) return list;
    pt.time = round3(Math.max(0, Math.min(3600, Number(nextTime) || 0)));
    pt.value = round3(clampVal(param || "volume", nextValue));
    list.sort((a, b) => a.time - b.time);
    return list;
  }

  function removePoint(points, id) {
    if (!Array.isArray(points)) return [];
    return points.filter((p) => p.id !== id);
  }

  return {
    AUTOMATION_PARAMS,
    getParamSpec,
    normalizeAutomation,
    evaluateAutomation,
    upsertPoint,
    movePoint,
    removePoint,
  };
});
