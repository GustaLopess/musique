"use strict";

const STEM_COLORS = {
  vocals: "#a78bfa",
  drums: "#f97316",
  bass: "#22d3ee",
  piano: "#facc15",
  guitar: "#4ade80",
  other: "#94a3b8",
  no_vocals: "#38bdf8",
  no_drums: "#fb923c",
  no_bass: "#67e8f9",
  no_guitar: "#86efac",
  no_piano: "#fde047",
};

const MODE_SHORT = {
  "6stems": "6 Faixas",
  "4stems": "4 Faixas",
  "4stems_ft": "4 Faixas Pro",
  "4stems_mdx": "4 Faixas MDX",
  "bs_roformer_sw": "BS-RoFormer SW (6 Faixas)",
  "daw_project": "Projeto DAW",
  "2stems": "2 Faixas (Voz)",
  "2stems_guitar": "2 Faixas (Guitarra/Violão)",
  "2stems_piano": "2 Faixas (Piano)",
  "2stems_drums": "2 Faixas (Bateria)",
  "2stems_bass": "2 Faixas (Baixo)",
};

const STEM_MODE_OPTIONS = [
  ["bs_roformer_sw", "BS-RoFormer SW (6 Faixas Multi)"],
  ["4stems_ft", "4 Faixas Pro (Mais limpo)"],
  ["6stems", "6 Faixas (c/ Violão/Piano)"],
  ["4stems", "4 Faixas"],
  ["4stems_mdx", "4 Faixas MDX"],
  ["2stems", "2 Faixas (Voz)"],
  ["2stems_guitar", "2 Faixas (Guitarra/Violão)"],
  ["2stems_piano", "2 Faixas (Piano)"],
  ["2stems_drums", "2 Faixas (Bateria)"],
  ["2stems_bass", "2 Faixas (Baixo)"],
];

const ZOOM_STORAGE_KEY = "musique_ui_zoom";
let uiZoom = 1.0;

let _appearanceSaveTimer = null;
let _appearancePendingPatch = {};

function saveAppearanceToBackend(patch) {
  Object.assign(_appearancePendingPatch, patch);
  clearTimeout(_appearanceSaveTimer);
  _appearanceSaveTimer = setTimeout(() => {
    const body = { ..._appearancePendingPatch };
    _appearancePendingPatch = {};
    fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => {});
  }, 220);
}

function isMobileViewport() {
  return Boolean(window.matchMedia && window.matchMedia("(max-width: 860px)").matches);
}

function applyZoom(nextZoom, skipSave = false) {
  uiZoom = Math.max(0.7, Math.min(1.5, Math.round(nextZoom * 20) / 20));
  if (isMobileViewport()) {
    // Keep mobile at native 1:1 scale so desktop ui_zoom never overflows phone screens
    document.documentElement.style.zoom = "1";
    const label = $("btn-zoom-reset");
    if (label) label.textContent = "100%";
    if (!skipSave) {
      showToast("No celular a tela já fica em 100% para não cortar.", "info");
    }
    return;
  }
  document.documentElement.style.zoom = String(uiZoom);
  const label = $("btn-zoom-reset");
  if (label) label.textContent = `${Math.round(uiZoom * 100)}%`;
  try {
    localStorage.setItem(ZOOM_STORAGE_KEY, String(uiZoom));
  } catch {
    // ignore
  }
  if (!skipSave) saveAppearanceToBackend({ ui_zoom: uiZoom });
}

function initZoom() {
  try {
    const saved = Number(localStorage.getItem(ZOOM_STORAGE_KEY));
    if (saved >= 0.7 && saved <= 1.5) {
      applyZoom(saved, true);
    }
  } catch {
    // ignore
  }
  window.addEventListener("resize", () => {
    if (isMobileViewport()) {
      document.documentElement.style.zoom = "1";
      if ($("btn-zoom-reset")) $("btn-zoom-reset").textContent = "100%";
    } else {
      document.documentElement.style.zoom = String(uiZoom);
      if ($("btn-zoom-reset")) $("btn-zoom-reset").textContent = `${Math.round(uiZoom * 100)}%`;
    }
  });
}

const PLATFORM_LABELS = {
  youtube: "YouTube",
  instagram: "Instagram",
};

const state = {
  activeJobId: null,
  jobStartedAt: 0,
  pollTimer: null,
  selectedLocalFile: null,
  libraryFilter: "all",
  librarySearch: "",
  librarySort: "recent",
  communityFilter: "all",
  communitySearch: "",
  communityTracks: [],
  auth: { loggedIn: false, user: null },
  aiStatus: null,
  library: { downloads: [], stems: [] },
  mixer: {
    folder: null,
    playing: false,
    master: 1.0,
    speed: 1.0,
    baseBpm: 120,
    targetBpm: 120,
    pitch: 0,
    appliedPitch: 0,
    pitchReqSeq: 0,
    pitchDebounceTimer: null,
    keyInfo: null, // { root, mode, note, note_pt, label }
    audioCtx: null,
    masterInput: null,
    masterGain: null,
    masterAnalyserL: null,
    masterAnalyserR: null,
    masterBufL: null,
    masterBufR: null,
    eqEnabled: true,
    eqGains: [0, 0, 0, 0, 0],
    eqNodes: [],
    loopA: null,
    loopB: null,
    markers: [],
    currentTime: 0,
    playOriginPerf: 0,
    playOriginTime: 0,
    pitchPreviewUrl: null,
    tracks: [],
    rafId: null,
    seeking: false,
    timelineZoom: 1.0,
    trackHeight: 96,
    tcpWidth: 296,
    gridOffset: 0.0,
    snapEnabled: true,
    gridDiv: 0.25,
    autoScroll: true,
    _manualScrollUntil: 0,
    selectedTrackKey: "",
    selectedClip: null,
    selectedClips: [],
    buses: {
      bus_a: { label: "AUX A • Rev", volume: 0.65, muted: false, kind: "reverb" },
      bus_b: { label: "AUX B • Dly", volume: 0.55, muted: false, kind: "delay" },
    },
    auxBusNodes: null,
    metronomeEnabled: false,
    metronomeTimer: null,
    metronomeBeat: 0,
    recording: false,
    mediaRecorder: null,
    recChunks: [],
    recStream: null,
  },
  vstHostInstalled: false,
  vstHostVersion: null,
  vstDirs: [],
  vstPlugins: [],
  vstiFilterKind: "all",
};

function getMasterAudioTrack() {
  return state.mixer.tracks.find((t) => !t.empty && t.audio) || null;
}

function makeClipId() {
  return `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function normalizeTrackClips(rawClips, fallbackOff = 0, fallbackTs = 0, fallbackTe = null) {
  const out = [];
  if (Array.isArray(rawClips)) {
    for (const c of rawClips.slice(0, 64)) {
      if (!c || typeof c !== "object") continue;
      const off = Math.max(0, Math.min(600, Number(c.offset ?? 0) || 0));
      const ts = Math.max(0, Math.min(3600, Number(c.trim_start ?? c.trimStart ?? 0) || 0));
      const rawTe = c.trim_end ?? c.trimEnd;
      const te = (rawTe !== null && rawTe !== undefined && Number(rawTe) > ts + 0.05) ? Number(rawTe) : null;
      const gain = Math.max(0, Math.min(2, Number(c.gain ?? 1) || (c.gain === 0 ? 0 : 1)));
      const fadeIn = Math.max(0, Math.min(60, Number(c.fade_in ?? c.fadeIn ?? 0) || 0));
      const fadeOut = Math.max(0, Math.min(60, Number(c.fade_out ?? c.fadeOut ?? 0) || 0));
      out.push({
        id: String(c.id || makeClipId()).slice(0, 32),
        offset: Math.round(off * 1000) / 1000,
        trimStart: Math.round(ts * 1000) / 1000,
        trimEnd: te !== null ? Math.round(te * 1000) / 1000 : null,
        gain: Math.round(gain * 1000) / 1000,
        fadeIn: Math.round(fadeIn * 1000) / 1000,
        fadeOut: Math.round(fadeOut * 1000) / 1000,
        muted: Boolean(c.muted),
      });
    }
  }
  if (!out.length) {
    const ts = Math.max(0, Number(fallbackTs || 0));
    const te = (fallbackTe !== null && fallbackTe !== undefined && Number(fallbackTe) > ts + 0.05) ? Number(fallbackTe) : null;
    out.push({
      id: makeClipId(),
      offset: Math.max(0, Math.round(Number(fallbackOff || 0) * 1000) / 1000),
      trimStart: Math.round(ts * 1000) / 1000,
      trimEnd: te !== null ? Math.round(te * 1000) / 1000 : null,
      gain: 1,
      fadeIn: 0,
      fadeOut: 0,
      muted: false,
    });
  }
  return out;
}

function serializeTrackClips(track) {
  if (!Array.isArray(track.clips) || !track.clips.length) return undefined;
  return track.clips.slice(0, 64).map((c) => ({
    id: c.id,
    offset: Math.max(0, Math.round(Number(c.offset || 0) * 1000) / 1000),
    trim_start: Math.max(0, Math.round(Number(c.trimStart || 0) * 1000) / 1000),
    trim_end: (c.trimEnd != null && Number(c.trimEnd) > Number(c.trimStart || 0) + 0.05) ? Math.round(Number(c.trimEnd) * 1000) / 1000 : null,
    gain: Math.max(0, Math.min(2, Math.round(Number(c.gain ?? 1) * 1000) / 1000)),
    fade_in: Math.max(0, Math.min(60, Math.round(Number(c.fadeIn ?? c.fade_in ?? 0) * 1000) / 1000)),
    fade_out: Math.max(0, Math.min(60, Math.round(Number(c.fadeOut ?? c.fade_out ?? 0) * 1000) / 1000)),
    muted: Boolean(c.muted),
  }));
}

function syncLegacyClipProps(track) {
  if (!Array.isArray(track.clips) || !track.clips.length) return;
  const first = [...track.clips].sort((a, b) => Number(a.offset || 0) - Number(b.offset || 0))[0];
  if (first) {
    track.offset = Number(first.offset || 0);
    track.trimStart = Number(first.trimStart || 0);
    track.trimEnd = first.trimEnd ?? null;
  }
}

function getClipBounds(track, clip) {
  const rawDur = track.audio && Number.isFinite(track.audio.duration) && track.audio.duration > 0
    ? track.audio.duration
    : 0;
  const src = clip || track;
  const trimStart = Math.max(0, Number(src.trimStart || 0));
  const effEnd = (src.trimEnd != null && Number(src.trimEnd) > trimStart + 0.05)
    ? (rawDur > 0 ? Math.min(rawDur, Number(src.trimEnd)) : Number(src.trimEnd))
    : rawDur;
  const clipDur = Math.max(0, effEnd - trimStart);
  const startOnTimeline = Math.max(0, Number(src.offset || 0));
  const endOnTimeline = startOnTimeline + clipDur;
  return { rawDur, trimStart, effEnd, clipDur, startOnTimeline, endOnTimeline };
}

function getTrackClipBounds(track) {
  if (Array.isArray(track.clips) && track.clips.length) {
    let minStart = Infinity;
    let maxEnd = 0;
    const rawDur = track.audio && Number.isFinite(track.audio.duration) && track.audio.duration > 0 ? track.audio.duration : 0;
    for (const c of track.clips) {
      const b = getClipBounds(track, c);
      if (b.startOnTimeline < minStart) minStart = b.startOnTimeline;
      if (b.endOnTimeline > maxEnd) maxEnd = b.endOnTimeline;
    }
    const c0 = getClipBounds(track, track.clips[0]);
    return {
      rawDur,
      trimStart: c0.trimStart,
      effEnd: c0.effEnd,
      clipDur: Math.max(0, maxEnd - (Number.isFinite(minStart) ? minStart : 0)),
      startOnTimeline: Number.isFinite(minStart) ? minStart : 0,
      endOnTimeline: maxEnd,
    };
  }
  return getClipBounds(track, track);
}

function findActiveClipAt(track, globalTime) {
  if (!Array.isArray(track.clips) || !track.clips.length) {
    const b = getClipBounds(track, track);
    if (globalTime >= b.startOnTimeline && (b.rawDur <= 0 || globalTime < b.endOnTimeline)) {
      return { offset: b.startOnTimeline, trimStart: b.trimStart, trimEnd: track.trimEnd, gain: 1, muted: false };
    }
    return null;
  }
  for (const c of track.clips) {
    if (c.muted) continue;
    const b = getClipBounds(track, c);
    if (globalTime >= b.startOnTimeline && (b.rawDur <= 0 || globalTime < b.endOnTimeline)) {
      return c;
    }
  }
  return null;
}

const _dawEngine = window.MusiqueDawEngine || null;
const _dawTimebase = _dawEngine?.Timebase || null;
const _dawTimeline = window.MusiqueDawTimeline || null;
const _dawAuto = window.MusiqueDawAutomation || null;
const _dawSelection = _dawTimeline ? new _dawTimeline.SelectionManager() : null;
const _dawHistory = _dawTimeline ? new _dawTimeline.DawHistory(80) : null;
const _dawTransport = _dawEngine ? new _dawEngine.DawTransport(() => state.mixer.audioCtx) : null;
const _dawPlayback = _dawEngine ? new _dawEngine.DawBufferPlayback() : null;

function applyTrackAutomationAt(t, curSec, anySolo, master) {
  if (!_dawAuto || !t?.automation || t.automation.enabled === false) return;
  const lanes = t.automation.lanes || {};
  const keys = Object.keys(lanes);
  if (!keys.length) return;
  const audible = anySolo ? (t.solo && !t.muted) : !t.muted;
  for (const param of keys) {
    const pts = lanes[param];
    if (!Array.isArray(pts) || !pts.length) continue;
    const val = _dawAuto.evaluateAutomation(pts, curSec);
    if (val === null || !Number.isFinite(val)) continue;
    if (param === "volume" && t.gainNode) {
      const clipGain = (!t._usingBuffer && t._activeClip) ? Math.max(0, Math.min(2, Number(t._activeClip.gain ?? 1))) : 1;
      smoothParam(t.gainNode.gain, audible ? Math.max(0, Math.min(2, val * master * clipGain)) : 0, 0.02);
    } else if (param === "pan" && t.panNode) {
      smoothParam(t.panNode.pan, Math.max(-1, Math.min(1, val)), 0.02);
    } else if (t.fxNodes) {
      if (param === "fx.filter" && t.fxNodes.lpFilter) {
        const fNorm = Math.max(0.05, Math.min(1, val));
        smoothParam(t.fxNodes.lpFilter.frequency, 300 * Math.pow(20000 / 300, fNorm), 0.025);
      } else if (param === "fx.drive" && t.fxNodes.driveNode) {
        if (Math.abs(val - (t._lastAutoDrive ?? -1)) > 0.02) {
          t._lastAutoDrive = val;
          t.fxNodes.driveNode.curve = makeDriveCurve(val);
        }
      } else if (param === "fx.delay" && t.fxNodes.delayWet) {
        smoothParam(t.fxNodes.delayWet.gain, Math.max(0, Math.min(0.65, val)), 0.025);
        if (t.fxNodes.delayFeedback) smoothParam(t.fxNodes.delayFeedback.gain, val > 0.01 ? 0.34 : 0, 0.03);
      } else if (param === "fx.reverb") {
        if (val > 0.01 && !t.fxNodes.reverbWet) ensureTrackReverb(t.fxNodes, val);
        if (t.fxNodes.reverbWet) smoothParam(t.fxNodes.reverbWet.gain, Math.max(0, Math.min(0.85, val)), 0.025);
      } else if (param === "fx.comp" && t.fxNodes.compNode) {
        const amt = Math.max(0, Math.min(1, val));
        smoothParam(t.fxNodes.compNode.threshold, -amt * 30, 0.025);
        smoothParam(t.fxNodes.compNode.ratio, 1 + amt * 11, 0.025);
      }
    }
  }
}

function drawAutomationCanvas(track) {
  if (!_dawAuto || !track?.autoCanvasEl) return;
  const canvas = track.autoCanvasEl;
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(80, Math.floor(rect.width || canvas.clientWidth || 400));
  const h = Math.max(36, Math.floor(rect.height || canvas.clientHeight || 50));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, w, h);

  const auto = track.automation || _dawAuto.normalizeAutomation(null);
  const param = auto.activeParam || "volume";
  const spec = _dawAuto.getParamSpec(param);
  const pts = Array.isArray(auto.lanes[param]) ? auto.lanes[param] : [];
  const dur = Math.max(1, getTimelineViewDuration());
  const padY = 6;
  const usableH = Math.max(10, h - padY * 2);
  const valToY = (v) => padY + (1 - (Math.max(spec.min, Math.min(spec.max, v)) - spec.min) / Math.max(1e-6, spec.max - spec.min)) * usableH;

  // Center guide line
  const defY = valToY(spec.defaultVal);
  ctx.strokeStyle = "rgba(255,255,255,0.1)";
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(0, defY);
  ctx.lineTo(w, defY);
  ctx.stroke();
  ctx.setLineDash([]);

  if (!pts.length) {
    ctx.fillStyle = "rgba(255,255,255,0.38)";
    ctx.font = "11px monospace";
    ctx.fillText(`Clique para criar pontos de automação (${spec.label})`, 10, h / 2 + 4);
    return;
  }

  ctx.strokeStyle = auto.enabled !== false ? "#22d3ee" : "rgba(148,163,184,0.5)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  const y0 = valToY(pts[0].value);
  ctx.moveTo(0, y0);
  for (const p of pts) {
    ctx.lineTo((p.time / dur) * w, valToY(p.value));
  }
  ctx.lineTo(w, valToY(pts[pts.length - 1].value));
  ctx.stroke();

  // Fill subtly beneath curve
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fillStyle = auto.enabled !== false ? "rgba(34,211,238,0.11)" : "rgba(148,163,184,0.06)";
  ctx.fill();

  for (const p of pts) {
    const px = (p.time / dur) * w;
    const py = valToY(p.value);
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(px, py, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#0891b2";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}

function toggleTrackAutomationLane(track) {
  if (!_dawAuto || !track) return;
  if (!track.automation) track.automation = _dawAuto.normalizeAutomation(null);
  track.automation.expanded = !track.automation.expanded;
  if (track.autoLaneEl) {
    track.autoLaneEl.classList.toggle("hidden", !track.automation.expanded);
  }
  track.stripEl?.classList.toggle("has-auto-expanded", track.automation.expanded);
  if (track.autoBtn) {
    track.autoBtn.classList.toggle("is-active", track.automation.expanded);
  }
  if (track.automation.expanded) {
    requestAnimationFrame(() => drawAutomationCanvas(track));
  }
}

function captureTimelineSnapshot() {
  return {
    loopA: state.mixer.loopA,
    loopB: state.mixer.loopB,
    gridOffset: Math.max(0, Number(state.mixer.gridOffset || 0)),
    markers: (state.mixer.markers || []).map((m) => Object.assign({}, m)),
    tracks: (state.mixer.tracks || []).map((t) => ({
      key: t.key,
      kind: t.kind || (t.empty ? "empty" : "audio"),
      label: t.label || t.key,
      filename: (t.empty || t.kind === "midi" || t.kind === "drums") ? "" : (t.filename || ""),
      empty: Boolean(t.empty && t.kind !== "midi" && t.kind !== "drums"),
      offset: Number(t.offset || 0),
      trimStart: Number(t.trimStart || 0),
      trimEnd: t.trimEnd == null ? null : Number(t.trimEnd),
      clips: Array.isArray(t.clips) ? t.clips.map((c) => ({
        id: c.id,
        offset: Number(c.offset || 0),
        trimStart: Number(c.trimStart || 0),
        trimEnd: c.trimEnd == null ? null : Number(c.trimEnd),
        gain: Number(c.gain ?? 1),
        fadeIn: Number(c.fadeIn || 0),
        fadeOut: Number(c.fadeOut || 0),
        muted: Boolean(c.muted),
      })) : [],
      volume: Number(t.volume ?? 0.5),
      pan: Number(t.pan ?? 0),
      muted: Boolean(t.muted),
      solo: Boolean(t.solo),
      bars: Number(t.bars || 1),
      loopReps: Number(t.loopReps || 1),
      eqGains: Array.isArray(t.eqGains) ? t.eqGains.slice() : [0, 0, 0],
      fx: Object.assign({ drive: 0, comp: 0, delay: 0, reverb: 0, filter: 1, chorus: 0 }, t.fx || {}),
      vstChain: Array.isArray(t.vstChain) ? JSON.parse(JSON.stringify(t.vstChain)) : [],
      automation: t.automation ? JSON.parse(JSON.stringify(t.automation)) : null,
    })),
  };
}

function syncUndoRedoButtons() {
  const uBtn = $("btn-daw-undo");
  const rBtn = $("btn-daw-redo");
  if (uBtn) {
    const can = Boolean(_dawHistory && _dawHistory.canUndo());
    uBtn.disabled = !can;
    const lbl = can ? _dawHistory.peekUndoLabel() : "";
    uBtn.setAttribute("data-tip", lbl ? `Desfazer: ${lbl} • Ctrl+Z` : "Desfazer • Ctrl+Z");
  }
  if (rBtn) {
    const can = Boolean(_dawHistory && _dawHistory.canRedo());
    rBtn.disabled = !can;
    const lbl = can ? _dawHistory.peekRedoLabel() : "";
    rBtn.setAttribute("data-tip", lbl ? `Refazer: ${lbl} • Ctrl+Y` : "Refazer • Ctrl+Y");
  }
}

function pushTimelineUndo(label) {
  if (!_dawHistory || !state.mixer.folder) return;
  _dawHistory.push(label, captureTimelineSnapshot());
  syncUndoRedoButtons();
  markDawDirty();
}

function restoreTimelineSnapshot(snap) {
  if (!snap || typeof snap !== "object") return;
  state.mixer.loopA = typeof snap.loopA === "number" ? snap.loopA : null;
  state.mixer.loopB = typeof snap.loopB === "number" ? snap.loopB : null;
  state.mixer.gridOffset = Math.max(0, Number(snap.gridOffset || 0));
  state.mixer.markers = Array.isArray(snap.markers) ? snap.markers.map((m) => Object.assign({}, m)) : [];

  const byKey = new Map((snap.tracks || []).map((s) => [s.key, s]));
  for (const t of state.mixer.tracks) {
    const st = byKey.get(t.key);
    if (!st) continue;
    t.label = st.label || t.label;
    t.volume = Number(st.volume ?? t.volume);
    t.pan = Number(st.pan ?? t.pan);
    t.muted = Boolean(st.muted);
    t.solo = Boolean(st.solo);
    t.bars = Number(st.bars || t.bars || 1);
    t.loopReps = Number(st.loopReps || t.loopReps || 1);
    if (Array.isArray(st.eqGains)) t.eqGains = st.eqGains.slice();
    if (st.fx) t.fx = Object.assign({}, st.fx);
    if (Array.isArray(st.vstChain)) t.vstChain = JSON.parse(JSON.stringify(st.vstChain));
    if (st.automation && _dawAuto) {
      t.automation = _dawAuto.normalizeAutomation(st.automation);
      if (t.autoLaneEl) t.autoLaneEl.classList.toggle("hidden", !t.automation.expanded);
      t.stripEl?.classList.toggle("has-auto-expanded", Boolean(t.automation.expanded));
      if (t.autoBtn) t.autoBtn.classList.toggle("is-active", Boolean(t.automation.expanded));
      drawAutomationCanvas(t);
    }

    const isVirtual = t.kind === "midi" || t.kind === "drums";
    if (isVirtual) {
      t.offset = Number(st.offset || 0);
      if (t.offsetValEl) t.offsetValEl.textContent = `${t.offset > 0 ? "+" : ""}${t.offset.toFixed(2)}s`;
      positionVirtualClip(t, getMasterDuration());
    } else if (st.empty || !st.filename) {
      if (!t.empty) clearTrackMedia(t, true);
    } else if (t.empty || t.filename !== st.filename) {
      hydrateEmptyTrackWithAudio(t, st.filename, st.clips, t.peaks);
    } else {
      t.clips = normalizeTrackClips(st.clips, st.offset, st.trimStart, st.trimEnd);
      syncLegacyClipProps(t);
      if (t.offsetValEl) t.offsetValEl.textContent = `${t.offset > 0 ? "+" : ""}${t.offset.toFixed(2)}s`;
      renderTrackClips(t);
    }
    t.syncTcpControls?.();
  }
  updateLoopButtons();
  applyMixerVolumes();
  const dur = getMasterDuration();
  if (dur > 0) buildDawRuler(dur);
  renderDawMarkers();
  if (state.mixer.playing) syncTracksToGlobalTime(getCurrentMixerTime(), true);
  saveDawStateToServer(true);
  syncUndoRedoButtons();
}

function undoTimeline() {
  if (!_dawHistory || !_dawHistory.canUndo()) return false;
  const res = _dawHistory.undo(captureTimelineSnapshot());
  if (!res) return false;
  restoreTimelineSnapshot(res.state);
  showToast(`Desfeito: ${res.label}`, "info");
  return true;
}

function redoTimeline() {
  if (!_dawHistory || !_dawHistory.canRedo()) return false;
  const res = _dawHistory.redo(captureTimelineSnapshot());
  if (!res) return false;
  restoreTimelineSnapshot(res.state);
  showToast(`Refeito: ${res.label}`, "info");
  return true;
}

function getDawTimeSig() {
  return String(
    window.MusiqueStudioPro?.getTimeSig?.()
    || window.MusiqueStudioPro?.getProjectConfig?.()?.time_sig
    || "4/4"
  );
}

function syncTransportLoop() {
  if (!_dawTransport) return;
  const hasLoop = state.mixer.loopA !== null && state.mixer.loopB !== null && state.mixer.loopB > state.mixer.loopA + 0.05;
  _dawTransport.setLoop(state.mixer.loopA, state.mixer.loopB, hasLoop);
}

function rescheduleDawBuffers(songSecOverride) {
  if (!_dawPlayback || !state.mixer.audioCtx || !state.mixer.folder) {
    for (const t of state.mixer.tracks) t._usingBuffer = false;
    return new Set();
  }
  const curSec = typeof songSecOverride === "number" && Number.isFinite(songSecOverride)
    ? Math.max(0, songSecOverride)
    : Math.max(0, Number(_dawTransport ? _dawTransport.getPosition() : state.mixer.currentTime || 0));
  const scheduled = _dawPlayback.scheduleTracks(
    state.mixer.audioCtx,
    state.mixer.folder,
    state.mixer.tracks,
    curSec,
    state.mixer.speed || 1.0,
    0.015
  );
  for (const t of state.mixer.tracks) {
    t._usingBuffer = scheduled.has(t.key);
  }
  return scheduled;
}

function getCurrentMixerTime() {
  if (state.mixer.playing) {
    if (_dawTransport && _dawTransport.playing) {
      return _dawTransport.getPosition();
    }
    if (state.mixer.playOriginPerf > 0) {
      const elapsed = ((performance.now() - state.mixer.playOriginPerf) / 1000) * (state.mixer.speed || 1.0);
      return Math.max(0, state.mixer.playOriginTime + elapsed);
    }
  }
  return Math.max(0, Number(state.mixer.currentTime || 0));
}

function $(id) {
  return document.getElementById(id);
}

function formatTime(seconds) {
  const s = Math.max(0, Math.floor(seconds || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(0)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}

function encodeSegment(str) {
  return encodeURIComponent(str);
}

function showToastCard({ title = "Musique", message = "", type = "info", duration = 4200 } = {}) {
  const stack = $("toast-stack");
  if (!stack) return;
  const icons = {
    success: "✓",
    error: "✕",
    warning: "!",
    info: "♫",
  };
  const card = document.createElement("div");
  card.className = `toast-card ${type}`;

  const iconEl = document.createElement("div");
  iconEl.className = "toast-icon";
  iconEl.textContent = icons[type] || "♫";

  const body = document.createElement("div");
  body.className = "toast-body";
  const tEl = document.createElement("div");
  tEl.className = "toast-title";
  tEl.textContent = title;
  const mEl = document.createElement("div");
  mEl.className = "toast-msg";
  mEl.textContent = message;
  body.append(tEl, mEl);

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "toast-close";
  closeBtn.innerHTML = "&times;";
  closeBtn.addEventListener("click", () => card.remove());

  card.append(iconEl, body, closeBtn);
  stack.appendChild(card);

  if (duration > 0) {
    setTimeout(() => card.remove(), duration);
  }
}

function showToast(msg, type = "info") {
  showToastCard({ title: type === "error" ? "Atenção" : "Musique", message: msg, type, duration: 3600 });
}

function setBusy(busy) {
  $("btn-download").disabled = busy;
  $("btn-analyze").disabled = busy;
  $("btn-separate-local").disabled = busy || !state.selectedLocalFile;
  if ($("btn-update-ytdlp")) $("btn-update-ytdlp").disabled = busy;
  if ($("btn-ver-update-ytdlp")) {
    $("btn-ver-update-ytdlp").disabled = busy;
  }
  syncAiButtons();
}

function syncAiButtons() {
  const ai = state.aiStatus || {};
  const gpu = state.gpuInfo || {};
  const busy = Boolean(state.activeJobId);
  const cpuBox = $("ai-check-cpu");
  const cudaBox = $("ai-check-cuda");
  const rofBox = $("ai-check-roformer");
  const descCpu = $("ai-desc-cpu");
  const descCuda = $("ai-desc-cuda");
  const descRof = $("ai-desc-roformer");
  const btnCpu = $("btn-install-ai-cpu");
  const btnCuda = $("btn-install-ai-cuda");
  const btnRof = $("btn-install-roformer");

  const hasCpu = Boolean(ai.installed && ai.engine_type === "cpu");
  const hasCuda = Boolean(ai.installed && ai.engine_type === "cuda");
  const hasRof = Boolean(ai.has_roformer);
  const gpuAvail = Boolean(gpu.available || ai.gpu_available);
  const gpuName = gpu.name || ai.gpu_name || "NVIDIA";

  if (cpuBox) {
    cpuBox.classList.toggle("checked", hasCpu || hasCuda);
    cpuBox.textContent = (hasCpu || hasCuda) ? "✓" : "";
  }
  if (descCpu) {
    descCpu.textContent = hasCuda
      ? "Coberto pelo motor GPU (CUDA) já ativo."
      : hasCpu
        ? "Instalado e pronto para uso."
        : "Funciona em qualquer PC sem placa de vídeo dedicada.";
  }

  if (cudaBox) {
    cudaBox.classList.toggle("checked", hasCuda);
    cudaBox.textContent = hasCuda ? "✓" : "";
  }
  if (descCuda) {
    if (hasCuda) {
      descCuda.textContent = `Ativo na sua ${gpuName}${ai.cuda_build ? ` (${ai.cuda_build})` : ""}.`;
    } else if (gpuAvail) {
      const freeHint = typeof ai.ai_free_gb === "number" && ai.ai_free_gb < 7 ? ` Espaço livre baixo (${ai.ai_free_gb} GB) — use Trocar Disco.` : "";
      descCuda.textContent = `${gpuName} detectada! Falta instalar o pacote PyTorch CUDA.${freeHint}`;
    } else {
      descCuda.textContent = "Nenhuma placa NVIDIA detectada neste PC.";
    }
  }

  if (rofBox) {
    rofBox.classList.toggle("checked", hasRof);
    rofBox.textContent = hasRof ? "✓" : "";
  }
  if (descRof) {
    descRof.textContent = hasRof
      ? "Instalado — separação máxima em 6 faixas."
      : "Qualidade máxima de separação (opcional).";
  }

  if (btnCpu) {
    if (hasCpu || hasCuda) {
      btnCpu.disabled = true;
      btnCpu.textContent = "Instalado";
    } else {
      btnCpu.disabled = busy;
      btnCpu.textContent = "Instalar CPU";
    }
  }
  if (btnCuda) {
    btnCuda.disabled = busy;
    if (hasCuda) btnCuda.textContent = "Reinstalar GPU";
    else btnCuda.textContent = hasCpu ? "Ativar GPU (CUDA)" : "Instalar GPU";
  }
  const btnUninstall = $("btn-uninstall-ai");
  if (btnUninstall) {
    btnUninstall.classList.toggle("hidden", !ai.installed);
    btnUninstall.disabled = busy;
  }
  if (btnRof) {
    btnRof.disabled = busy;
    btnRof.textContent = hasRof ? "Reinstalar" : "Instalar";
  }
}

async function installRoformerEngine(force = false) {
  setBusy(true);
  updateProgressUI({
    message: force ? "Reinstalando BS-RoFormer SW..." : "Instalando motor Estúdio (BS-RoFormer SW)...",
    progress: 5,
    status: "downloading",
  });
  try {
    const { job_id } = await apiJson("/api/ai/install-roformer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ force }),
    });
    pollJob(job_id);
  } catch (err) {
    setBusy(false);
    updateProgressUI({ message: "Erro ao instalar BS-RoFormer", progress: 0, status: "error", error: err.message });
    showToast(err.message, "error");
  }
}

async function uninstallAiEngine() {
  if (!(await appConfirm("Desinstalar o Motor de IA (PyTorch e Demucs)? Você poderá instalá-lo novamente em outro disco quando quiser.", { title: "Desinstalar IA", okText: "Desinstalar" }))) return;
  setBusy(true);
  try {
    await apiJson("/api/ai/uninstall", { method: "POST" });
    await loadHealth();
    showToastCard({
      title: "Motor de IA desinstalado",
      message: "Espaço liberado! Agora você pode escolher outro disco se quiser.",
      type: "success",
      duration: 5000,
    });
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    setBusy(false);
  }
}

function showAppDialog({ title = "Musique", message = "", mode = "alert", defaultValue = "", placeholder = "", okText = "OK", cancelText = "Cancelar" } = {}) {
  const modal = $("app-dialog-modal");
  if (!modal) {
    return Promise.resolve(mode === "prompt" ? null : mode === "confirm" ? false : true);
  }
  return new Promise((resolve) => {
    const titleEl = $("app-dialog-title");
    const msgEl = $("app-dialog-message");
    const inputEl = $("app-dialog-input");
    const okBtn = $("btn-app-dialog-ok");
    const cancelBtn = $("btn-app-dialog-cancel");

    if (titleEl) titleEl.textContent = title;
    if (msgEl) msgEl.textContent = message;
    if (okBtn) okBtn.textContent = okText;
    if (cancelBtn) {
      cancelBtn.textContent = cancelText;
      cancelBtn.classList.toggle("hidden", mode === "alert");
    }
    if (inputEl) {
      const isPrompt = mode === "prompt";
      inputEl.classList.toggle("hidden", !isPrompt);
      inputEl.value = isPrompt ? String(defaultValue || "") : "";
      inputEl.placeholder = isPrompt ? placeholder : "";
    }

    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      modal.classList.add("hidden");
      okBtn?.removeEventListener("click", onOk);
      cancelBtn?.removeEventListener("click", onCancel);
      modal.removeEventListener("click", onBackdrop);
      document.removeEventListener("keydown", onKey, true);
      resolve(val);
    };
    const onOk = () => finish(mode === "prompt" ? (inputEl?.value ?? "") : true);
    const onCancel = () => finish(mode === "prompt" ? null : false);
    const onBackdrop = (e) => { if (e.target === modal) onCancel(); };
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      } else if (e.key === "Enter" && (mode !== "prompt" || document.activeElement === inputEl)) {
        e.preventDefault();
        e.stopPropagation();
        onOk();
      }
    };

    okBtn?.addEventListener("click", onOk);
    cancelBtn?.addEventListener("click", onCancel);
    modal.addEventListener("click", onBackdrop);
    document.addEventListener("keydown", onKey, true);

    modal.classList.remove("hidden");
    requestAnimationFrame(() => {
      if (mode === "prompt" && inputEl) {
        inputEl.focus();
        inputEl.select();
      } else {
        okBtn?.focus();
      }
    });
  });
}

function appConfirm(message, opts = {}) {
  return showAppDialog({ title: opts.title || "Confirmação", message, mode: "confirm", okText: opts.okText || "Confirmar", cancelText: opts.cancelText || "Cancelar" });
}

function appPrompt(message, defaultValue = "", opts = {}) {
  return showAppDialog({ title: opts.title || "Musique", message, mode: "prompt", defaultValue, placeholder: opts.placeholder || "", okText: opts.okText || "Salvar", cancelText: opts.cancelText || "Cancelar" });
}

function appAlert(message, opts = {}) {
  return showAppDialog({ title: opts.title || "Aviso", message, mode: "alert", okText: opts.okText || "OK" });
}

function applyTheme(theme, skipSave = false) {
  const mode = theme === "light" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", mode);
  const btn = $("btn-theme-toggle");
  if (btn) btn.textContent = mode === "light" ? "Escuro" : "Claro";
  const settingsBtn = $("btn-settings-theme");
  if (settingsBtn) settingsBtn.textContent = mode === "light" ? "Mudar para Escuro" : "Mudar para Claro";
  const lightToggle = $("toggle-light-theme");
  if (lightToggle) lightToggle.checked = mode === "light";
  try {
    localStorage.setItem("musique_theme", mode);
  } catch {
    // ignore
  }
  if (!skipSave) saveAppearanceToBackend({ theme: mode });
}

/* ---------- Slider Dynamic Fill (--range-pct) ---------- */
function syncRangeFill(input) {
  if (!input || input.type !== "range") return;
  const min = Number(input.min || 0);
  const max = Number(input.max || 100);
  const val = Number(input.value || 0);
  const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;
  input.style.setProperty("--range-pct", `${pct.toFixed(2)}%`);
}

function syncAllRangeFills(root = document) {
  root.querySelectorAll('input[type="range"]').forEach(syncRangeFill);
}

/* ---------- Splash Minimalista (apenas a logo ficando transparente) ---------- */
function initSplash() {
  const splash = $("app-splash");
  if (!splash) return;
  const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const delay = reduceMotion ? 0 : 80;
  setTimeout(() => {
    splash.classList.add("splash-exit");
    setTimeout(() => splash.remove(), 220);
  }, delay);
}

/* ---------- Tema Natalino Opcional + Neve Leve ---------- */
const snowState = { raf: null, flakes: [], canvas: null, ctx: null, running: false };

function resizeSnowCanvas() {
  if (!snowState.canvas) return;
  snowState.canvas.width = window.innerWidth;
  snowState.canvas.height = window.innerHeight;
}

function initSnowFlakes() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  snowState.flakes = Array.from({ length: 34 }, () => ({
    x: Math.random() * w,
    y: Math.random() * h,
    r: 1.2 + Math.random() * 2.4,
    speed: 0.4 + Math.random() * 0.9,
    drift: (Math.random() - 0.5) * 0.4,
    alpha: 0.25 + Math.random() * 0.45,
  }));
}

function tickSnow() {
  if (!snowState.running || !snowState.ctx || !snowState.canvas) {
    snowState.raf = null;
    return;
  }
  if (document.hidden) {
    snowState.raf = null;
    return;
  }
  const { ctx, canvas, flakes } = snowState;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  for (const f of flakes) {
    f.y += f.speed;
    f.x += f.drift + Math.sin(f.y * 0.015) * 0.2;
    if (f.y > h + 6) {
      f.y = -6;
      f.x = Math.random() * w;
    }
    if (f.x > w + 6) f.x = -6;
    if (f.x < -6) f.x = w + 6;
    ctx.beginPath();
    ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255, 250, 240, ${f.alpha})`;
    ctx.fill();
  }
  snowState.raf = requestAnimationFrame(tickSnow);
}

function startSnow() {
  const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const canvas = $("snow-canvas");
  if (!canvas || reduceMotion) return;
  snowState.canvas = canvas;
  snowState.ctx = canvas.getContext("2d");
  canvas.classList.remove("hidden");
  resizeSnowCanvas();
  if (!snowState.flakes.length) initSnowFlakes();
  if (!snowState.running) {
    snowState.running = true;
    snowState.raf = requestAnimationFrame(tickSnow);
  }
}

function stopSnow() {
  snowState.running = false;
  if (snowState.raf) {
    cancelAnimationFrame(snowState.raf);
    snowState.raf = null;
  }
  const canvas = $("snow-canvas");
  if (canvas) {
    const ctx = canvas.getContext("2d");
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    canvas.classList.add("hidden");
  }
}

function applyChristmasTheme(enabled, skipSave = false) {
  const on = Boolean(enabled);
  if (on) {
    document.documentElement.setAttribute("data-holiday", "christmas");
    startSnow();
  } else {
    document.documentElement.removeAttribute("data-holiday");
    stopSnow();
  }
  const toggle = $("toggle-christmas");
  if (toggle) toggle.checked = on;
  try {
    localStorage.setItem("musique_christmas", on ? "1" : "0");
  } catch {
    // ignore
  }
  syncAllRangeFills();
  if (!skipSave) saveAppearanceToBackend({ christmas: on });
}

const VALID_PALETTES = new Set(["mono", "graphite", "amber", "emerald", "sapphire", "ruby"]);

function applyPalette(name, skipSave = false) {
  const p = VALID_PALETTES.has(name) ? name : "mono";
  document.documentElement.setAttribute("data-palette", p);
  document.querySelectorAll(".palette-chip").forEach((chip) => {
    chip.classList.toggle("active", chip.dataset.palette === p);
  });
  try {
    localStorage.setItem("musique_palette", p);
  } catch {
    // ignore
  }
  syncAllRangeFills();
  if (typeof drawEqCurve === "function") drawEqCurve();
  if (!skipSave) saveAppearanceToBackend({ palette: p });
}

function initAppearance() {
  try {
    applyTheme(localStorage.getItem("musique_theme") || "dark", true);
    applyPalette(localStorage.getItem("musique_palette") || "mono", true);
    applyChristmasTheme(localStorage.getItem("musique_christmas") === "1", true);
  } catch {
    applyTheme("dark", true);
    applyPalette("mono", true);
    applyChristmasTheme(false, true);
  }
}

/* Warm synthesized ambient studio pad (zero external downloads, copyright-free) */
const ambient = {
  ctx: null,
  masterGain: null,
  filter: null,
  playing: false,
  timer: null,
  chordIdx: 0,
  volume: 0.18,
  // Warm lo-fi maj7/min7 chord progression: Fmaj7 -> Em7 -> Dm7 -> Cmaj7
  chords: [
    [174.61, 220.0, 261.63, 329.63],
    [164.81, 196.0, 246.94, 293.66],
    [146.83, 174.61, 220.0, 261.63],
    [130.81, 164.81, 196.0, 246.94],
  ],
};

function ensureAmbientGraph() {
  if (!ambient.ctx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return false;
    ambient.ctx = new Ctx();
    ambient.filter = ambient.ctx.createBiquadFilter();
    ambient.filter.type = "lowpass";
    ambient.filter.frequency.value = 620;
    ambient.filter.Q.value = 0.7;
    ambient.masterGain = ambient.ctx.createGain();
    ambient.masterGain.gain.value = 0.0001;
    ambient.filter.connect(ambient.masterGain);
    ambient.masterGain.connect(ambient.ctx.destination);
  }
  if (ambient.ctx.state === "suspended") {
    ambient.ctx.resume().catch(() => {});
  }
  return true;
}

function playAmbientChord() {
  if (!ambient.playing || !ambient.ctx || !ambient.filter) return;
  const now = ambient.ctx.currentTime;
  const freqs = ambient.chords[ambient.chordIdx % ambient.chords.length];
  ambient.chordIdx += 1;
  const dur = 7.2;

  for (const f of freqs) {
    const osc = ambient.ctx.createOscillator();
    const g = ambient.ctx.createGain();
    osc.type = f < 200 ? "sine" : "triangle";
    osc.frequency.setValueAtTime(f, now);
    osc.detune.setValueAtTime((Math.random() - 0.5) * 6, now);

    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.09, now + 1.8);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(g);
    g.connect(ambient.filter);
    osc.start(now);
    osc.stop(now + dur + 0.1);
  }
}

function syncAmbientUI() {
  const btn = $("btn-ambient-toggle");
  const lbl = $("ambient-label");
  if (btn) {
    btn.classList.toggle("playing", ambient.playing);
    btn.setAttribute("aria-pressed", String(ambient.playing));
  }
  if (lbl) lbl.textContent = ambient.playing ? "Tocando" : "Ambiente";
}

function startAmbient() {
  if (!ensureAmbientGraph()) return;
  ambient.playing = true;
  const now = ambient.ctx.currentTime;
  ambient.masterGain.gain.cancelScheduledValues(now);
  ambient.masterGain.gain.setTargetAtTime(Math.max(0.0001, ambient.volume), now, 0.4);
  playAmbientChord();
  clearInterval(ambient.timer);
  ambient.timer = setInterval(playAmbientChord, 6400);
  syncAmbientUI();
  try {
    localStorage.setItem("musique_ambient_on", "1");
  } catch {
    // ignore
  }
}

function stopAmbient(persist = true) {
  ambient.playing = false;
  clearInterval(ambient.timer);
  ambient.timer = null;
  if (ambient.ctx && ambient.masterGain) {
    const now = ambient.ctx.currentTime;
    ambient.masterGain.gain.cancelScheduledValues(now);
    ambient.masterGain.gain.setTargetAtTime(0.0001, now, 0.25);
  }
  syncAmbientUI();
  if (persist) {
    try {
      localStorage.setItem("musique_ambient_on", "0");
    } catch {
      // ignore
    }
  }
}

function toggleAmbient() {
  if (ambient.playing) stopAmbient(true);
  else startAmbient();
}

function initAmbient() {
  try {
    const savedVol = Number(localStorage.getItem("musique_ambient_vol"));
    if (Number.isFinite(savedVol) && savedVol >= 0 && savedVol <= 0.4) {
      ambient.volume = savedVol;
    }
  } catch {
    // ignore
  }
  const slider = $("ambient-vol");
  if (slider) {
    slider.value = String(ambient.volume);
    slider.addEventListener("input", (e) => {
      ambient.volume = Number(e.target.value);
      if (ambient.ctx && ambient.masterGain && ambient.playing) {
        ambient.masterGain.gain.setTargetAtTime(Math.max(0.0001, ambient.volume), ambient.ctx.currentTime, 0.12);
      }
      try {
        localStorage.setItem("musique_ambient_vol", String(ambient.volume));
      } catch {
        // ignore
      }
    });
  }
  const btn = $("btn-ambient-toggle");
  if (btn) btn.addEventListener("click", toggleAmbient);
  syncAmbientUI();
}

function maybeNotify(title, body) {
  if (!("Notification" in window)) return;
  if (document.hasFocus()) return;
  if (Notification.permission === "granted") {
    try {
      new Notification(title, { body });
    } catch {
      // ignore
    }
  } else if (Notification.permission === "default") {
    Notification.requestPermission().catch(() => {});
  }
}

function initOnboarding() {
  const modal = $("onboarding-modal");
  if (!modal) return;
  try {
    if (!localStorage.getItem("musique_onboarding_done")) {
      modal.classList.remove("hidden");
    }
  } catch {
    // ignore
  }
}

function isLocalDesktopClient() {
  return ["127.0.0.1", "localhost"].includes(window.location.hostname);
}

function syncExportDestPath() {
  const el = $("export-dest-path");
  if (!el) return;
  if (isLocalDesktopClient()) {
    el.textContent = state.downloadsDir || $("settings-downloads-dir")?.textContent || "Pasta de Downloads do Musique";
  } else {
    el.textContent = "Download direto no navegador do celular";
  }
}

async function loadSettings() {
  try {
    const data = await apiJson("/api/settings");
    if (data.downloads_dir) {
      state.downloadsDir = data.downloads_dir;
      if ($("settings-downloads-dir")) $("settings-downloads-dir").textContent = data.downloads_dir;
    }
    syncExportDestPath();
    if (data.theme) applyTheme(data.theme, true);
    if (data.palette) applyPalette(data.palette, true);
    if (typeof data.christmas === "boolean") applyChristmasTheme(data.christmas, true);
    if (typeof data.ui_zoom === "number" && Number.isFinite(data.ui_zoom)) {
      applyZoom(data.ui_zoom, true);
    }
  } catch {
    // ignore
  }
}

let pendingUpdateUrl = "";
let pendingUpdateVersion = "";
let lastAlertedUpdateVersion = "";
let currentTab = "hub";

function showUpdateAlertModal(version, notes) {
  const modal = $("update-alert-modal");
  if (!modal) return;
  if ($("upd-modal-title")) {
    $("upd-modal-title").textContent = `Nova versão disponível: v${version}!`;
  }
  if ($("upd-modal-notes")) {
    $("upd-modal-notes").textContent = notes || "Uma nova atualização oficial do Musique está pronta para instalar.";
  }
  if ($("btn-upd-modal-install")) {
    $("btn-upd-modal-install").classList.toggle("hidden", !pendingUpdateUrl);
  }
  modal.classList.remove("hidden");
}

async function checkForUpdates(silent = false) {
  const btn = $("btn-upd-check");
  const titleEl = $("upd-status-title");
  const notesEl = $("upd-notes");
  const installBtn = $("btn-upd-install");
  const badgeBtn = $("btn-update-badge");
  if (btn) btn.disabled = true;
  try {
    const data = await apiJson(silent ? "/api/updates/check" : "/api/updates/check?force=true");
    if (!data.configured) {
      if (titleEl) titleEl.textContent = "Repositório oficial indisponível";
      if (installBtn) installBtn.classList.add("hidden");
      return;
    }
    if (data.rate_limited && !data.update_available) {
      if (!silent) {
        if (titleEl) titleEl.textContent = "Limite temporário de consultas atingido — tente em alguns minutos";
        showToastCard({
          title: "Limite temporário do GitHub",
          message: "Tente verificar novamente em alguns minutos.",
          type: "info",
          duration: 5000,
        });
      }
      return;
    }
    if (data.update_available) {
      pendingUpdateUrl = data.download_url || "";
      pendingUpdateVersion = data.latest_version || "";
      if (titleEl) titleEl.textContent = `Nova versão disponível: v${data.latest_version}!`;
      if (notesEl) notesEl.textContent = data.notes || `Atualize de v${data.current_version} para v${data.latest_version}.`;
      if (installBtn && pendingUpdateUrl) installBtn.classList.remove("hidden");
      if (badgeBtn) {
        badgeBtn.textContent = `v${data.latest_version} disponível!`;
        badgeBtn.classList.remove("hidden");
      }
      if (data.latest_version && data.latest_version !== lastAlertedUpdateVersion) {
        lastAlertedUpdateVersion = data.latest_version;
        const splash = $("app-splash");
        const splashVisible = splash && !splash.classList.contains("is-hidden") && !splash.classList.contains("hidden");
        const openModal = () => showUpdateAlertModal(data.latest_version, data.notes || "");
        if (splashVisible) {
          setTimeout(openModal, 900);
        } else {
          openModal();
        }
        showToastCard({
          title: `Atualização disponível: v${data.latest_version}`,
          message: "Clique em 'Atualizar Agora' para instalar automaticamente.",
          type: "info",
          duration: 8000,
        });
        maybeNotify("Nova versão do Musique!", `v${data.latest_version} disponível para instalar.`);
      }
    } else {
      pendingUpdateUrl = "";
      pendingUpdateVersion = "";
      if (titleEl) titleEl.textContent = `Você já está na versão mais recente (v${data.current_version})`;
      if (installBtn) installBtn.classList.add("hidden");
      if (badgeBtn) badgeBtn.classList.add("hidden");
      if (!silent) showToast("O Musique já está atualizado!", "success");
    }
  } catch (err) {
    if (titleEl && !silent) titleEl.textContent = "Erro ao verificar atualizações";
    if (!silent) showToast(err.message);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function installCloudUpdate(skipConfirm = false) {
  if (!pendingUpdateUrl) return;
  if (!skipConfirm && !(await appConfirm("Atualizar o Musique agora? O app será atualizado internamente e reiniciado na hora.", { title: "Atualizar Musique", okText: "Atualizar Agora" }))) return;
  const updModal = $("update-alert-modal");
  if (updModal) updModal.classList.add("hidden");
  setBusy(true);
  updateProgressUI({ message: "Iniciando download da atualização...", progress: 2, status: "downloading" });
  try {
    const { job_id } = await apiJson("/api/updates/install", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ download_url: pendingUpdateUrl }),
    });
    pollJob(job_id);
  } catch (err) {
    setBusy(false);
    updateProgressUI({ message: "Erro ao atualizar", progress: 0, status: "error", error: err.message });
  }
}

async function pickDownloadsFolder() {
  const btn = $("btn-pick-folder");
  btn.disabled = true;
  try {
    const data = await apiJson("/api/settings/pick-folder", { method: "POST" });
    if (data.downloads_dir) {
      state.downloadsDir = data.downloads_dir;
      if ($("settings-downloads-dir")) $("settings-downloads-dir").textContent = data.downloads_dir;
      syncExportDestPath();
    }
    if (!data.cancelled) {
      await loadLibrary();
      if (currentTab === "community") loadCommunity();
      showToast("Pasta de downloads atualizada!");
    }
  } catch (err) {
    showToast(err.message);
  } finally {
    btn.disabled = false;
  }
}

async function cancelActiveJob() {
  if (!state.activeJobId) return;
  try {
    await apiJson(`/api/jobs/${encodeSegment(state.activeJobId)}/cancel`, { method: "POST" });
    showToast("Cancelando tarefa...");
  } catch (err) {
    showToast(err.message);
  }
}

async function pasteUrlFromClipboard() {
  try {
    const text = (await navigator.clipboard.readText()).trim();
    if (!text) {
      showToast("Área de transferência vazia.");
      return;
    }
    const ta = $("yt-url");
    ta.value = ta.value.trim() ? `${ta.value.trim()}\n${text}` : text;
    syncDownloadButtonLabel();
    const urls = getUrlsList();
    if (urls.length === 1 && isSupportedUrl(urls[0])) {
      analyzeYouTube();
    }
  } catch {
    showToast("Não foi possível ler a área de transferência. Use Ctrl+V.");
  }
}

function updateFloatingJobBar(message, pct, running) {
  const bar = $("floating-job-bar");
  if (!bar) return;
  const shouldShow = running && currentTab !== "home";
  bar.classList.toggle("hidden", !shouldShow);
  if ($("floating-job-msg")) $("floating-job-msg").textContent = message || "Processando...";
  if ($("floating-job-pct")) $("floating-job-pct").textContent = `${Math.round(pct)}%`;
  if ($("floating-job-fill")) $("floating-job-fill").style.width = `${pct.toFixed(1)}%`;
}

function updateProgressUI({ message, progress, status, error }) {
  const banner = $("progress-banner");
  const fill = $("progress-fill");
  const msgEl = $("progress-message");
  const pctEl = $("progress-pct");
  const etaEl = $("progress-eta");
  const cancelBtn = $("btn-cancel-job");
  const errEl = $("progress-error");

  banner.classList.remove("hidden", "error", "done", "is-idle");
  errEl.classList.add("hidden");

  const pct = Math.max(0, Math.min(100, Number(progress || 0)));
  fill.style.width = `${pct.toFixed(1)}%`;
  pctEl.textContent = `${Math.round(pct)}%`;
  msgEl.textContent = message || "Processando...";

  const running = status !== "done" && status !== "error" && status !== "cancelled";
  updateFloatingJobBar(message, pct, running);
  if (cancelBtn) {
    cancelBtn.classList.toggle("hidden", !running || !state.activeJobId);
  }
  if (etaEl) {
    if (running && state.jobStartedAt > 0 && pct >= 4 && pct < 99) {
      const elapsed = (Date.now() - state.jobStartedAt) / 1000;
      const totalEst = elapsed / (pct / 100);
      const rem = Math.max(1, Math.round(totalEst - elapsed));
      etaEl.textContent = `~${rem}s restantes`;
    } else {
      etaEl.textContent = "";
    }
  }

  if (status === "error" || status === "cancelled") {
    banner.classList.add("error");
    errEl.textContent = error || (status === "cancelled" ? "Tarefa cancelada." : "Erro desconhecido.");
    errEl.classList.remove("hidden");
  } else if (status === "done") {
    banner.classList.add("done");
  }
}

async function apiJson(url, options = {}) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.detail || `Erro HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    err.quarantined = Boolean(data.quarantined);
    throw err;
  }
  return data;
}

/* Health */
async function loadHealth() {
  try {
    const data = await apiJson("/api/health");
    state.gpuInfo = data.gpu || null;
    const gpuBadge = $("gpu-badge");
    if (gpuBadge) {
      if (data.gpu && data.gpu.available) {
        gpuBadge.textContent = `GPU: ${data.gpu.name}`;
        gpuBadge.className = "badge badge-ok";
      } else {
        gpuBadge.textContent = "Modo CPU";
        gpuBadge.className = "badge badge-warn";
      }
    }
    const ffBadge = $("ffmpeg-badge");
    if (ffBadge) {
      if (data.ffmpeg) {
        ffBadge.textContent = "FFmpeg OK";
        ffBadge.className = "badge badge-ok";
      } else {
        ffBadge.textContent = "FFmpeg Ausente";
        ffBadge.className = "badge badge-warn";
      }
    }
    if (data.yt_dlp_version && $("btn-update-ytdlp")) {
      $("btn-update-ytdlp").title = `yt-dlp atual: ${data.yt_dlp_version}. Clique para atualizar.`;
    }
    if ($("ver-app") && data.app_version) {
      $("ver-app").textContent = `v${data.app_version}`;
    }
    // Auto-update mobile / web clients when backend deployed a newer version
    if (
      data.app_version &&
      typeof window.__MUSIQUE_VERSION__ === "string" &&
      window.__MUSIQUE_VERSION__ &&
      data.app_version !== window.__MUSIQUE_VERSION__
    ) {
      const guardKey = `musique_reloaded_for_${data.app_version}`;
      if (!sessionStorage.getItem(guardKey)) {
        sessionStorage.setItem(guardKey, "1");
        try {
          if ("caches" in window) {
            const keys = await caches.keys();
            await Promise.all(keys.map((k) => caches.delete(k)));
          }
          if ("serviceWorker" in navigator) {
            const regs = await navigator.serviceWorker.getRegistrations();
            await Promise.all(regs.map((r) => r.update().catch(() => {})));
          }
        } catch {}
        window.location.reload();
        return;
      }
    }
    if ($("ver-ytdlp")) {
      $("ver-ytdlp").textContent = data.yt_dlp_version ? `v${data.yt_dlp_version}` : "Instalado";
    }
    if ($("ver-ffmpeg")) {
      $("ver-ffmpeg").textContent = data.ffmpeg ? "Disponível (OK)" : "Ausente";
    }
    if ($("ver-gpu")) {
      $("ver-gpu").textContent =
        data.gpu && data.gpu.available ? `GPU: ${data.gpu.name}` : "Modo CPU";
    }
    if ($("ai-status-title")) {
      state.aiStatus = data.ai || null;
      renderHub();
      const ai = state.aiStatus || {};
      if (ai.installed && ai.engine_type === "cuda") {
        $("ai-status-title").textContent = `✓ GPU NVIDIA (CUDA${ai.cuda_build ? ` ${ai.cuda_build}` : ""}) pronto`;
      } else if (ai.installed && ai.engine_type === "cpu") {
        $("ai-status-title").textContent = "✓ Motor CPU pronto";
      } else {
        $("ai-status-title").textContent = "Nenhum motor de IA instalado (modo leve)";
      }
      if ($("settings-ai-dir")) {
        $("settings-ai-dir").textContent = ai.ai_dir || "Padrão do aplicativo";
      }
      if ($("settings-ai-free") && ai.ai_free_gb != null) {
        $("settings-ai-free").textContent = `Espaço livre no disco de IA: ${ai.ai_free_gb.toFixed(1)} GB`;
      }
      if ($("settings-downloads-free") && ai.downloads_free_gb != null) {
        $("settings-downloads-free").textContent = `Espaço livre neste disco: ${ai.downloads_free_gb.toFixed(1)} GB`;
      }
      syncAiButtons();
    }
  } catch {
    if ($("gpu-badge")) {
      $("gpu-badge").textContent = "Servidor offline";
      $("gpu-badge").className = "badge badge-warn";
    }
    if ($("ver-ytdlp")) $("ver-ytdlp").textContent = "Offline";
    if ($("ver-ffmpeg")) $("ver-ffmpeg").textContent = "Offline";
    if ($("ver-gpu")) $("ver-gpu").textContent = "Offline";
  }
}

async function updateYtDlp() {
  const btn = $("btn-ver-update-ytdlp") || $("btn-update-ytdlp");
  const prev = btn ? btn.textContent : "";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Atualizando...";
  }
  try {
    const data = await apiJson("/api/update-ytdlp", { method: "POST" });
    showToast(`yt-dlp atualizado!${data.version ? ` (v${data.version})` : ""}`);
    loadHealth();
  } catch (err) {
    showToast(err.message);
  } finally {
    if (btn) {
      btn.disabled = Boolean(state.activeJobId);
      btn.textContent = prev;
    }
  }
}

async function installAiEngine(mode = "cpu", force = false) {
  setBusy(true);
  const label = mode === "cuda" ? "GPU NVIDIA (CUDA compatível)" : "CPU leve";
  updateProgressUI({ message: `Iniciando instalação do motor ${label}...`, progress: 2, status: "downloading" });
  try {
    const { job_id } = await apiJson("/api/ai/install", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode, force }),
    });
    pollJob(job_id);
  } catch (err) {
    setBusy(false);
    updateProgressUI({ message: "Erro ao instalar IA", progress: 0, status: "error", error: err.message });
    showToastCard({ title: "Não foi possível instalar IA", message: err.message, type: "error", duration: 6000 });
  }
}

async function pickAiFolder() {
  const btn = $("btn-pick-ai-folder");
  btn.disabled = true;
  try {
    const data = await apiJson("/api/settings/pick-ai-folder", { method: "POST" });
    if (!data.cancelled) {
      await loadHealth();
      showToastCard({
        title: "Pasta de IA atualizada",
        message: data.ai_dir || "Salvo!",
        type: "success",
      });
    }
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    btn.disabled = false;
  }
}

async function clearTempCache() {
  try {
    const data = await apiJson("/api/cache/clear", { method: "POST" });
    showToastCard({
      title: "Cache limpo",
      message: `Liberados ${formatBytes(data.freed_bytes || 0)}.`,
      type: "success",
    });
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function copyText(text, label = "Caminho") {
  try {
    await navigator.clipboard.writeText(text || "");
    showToastCard({ title: `${label} copiado`, message: text || "", type: "success", duration: 2500 });
  } catch {
    showToast("Não foi possível copiar.", "warning");
  }
}

function clearDownloadForm() {
  $("yt-url").value = "";
  $("yt-start-time").value = "";
  $("yt-end-time").value = "";
  $("video-preview").classList.add("hidden");
  syncDownloadButtonLabel();
}

async function shutdownApp() {
  if (!(await appConfirm("Encerrar o servidor local do Musique?", { title: "Encerrar Musique", okText: "Encerrar" }))) return;
  try {
    await apiJson("/api/shutdown", { method: "POST" });
  } catch {
    // ignore if connection closes immediately
  }
  stopMixerAudio();
  document.body.innerHTML =
    '<div style="display:grid;place-items:center;min-height:100vh;color:#eef1f7;font-family:sans-serif;text-align:center;padding:24px;"><div><h2>Musique encerrado</h2><p style="color:#93a0b8;margin-top:8px;">Você já pode fechar esta janela.</p></div></div>';
}

function syncDawFloatingBar() {
  const bar = $("daw-floating-bar");
  const show = currentTab === "daw" && Boolean(state.mixer.folder);
  if (bar) bar.classList.toggle("hidden", !show);
  document.body.classList.toggle("has-daw-floating-bar", show);
  if (show) {
    const spBar = $("spotify-player");
    const spAudio = $("sp-audio");
    if (spAudio && !spAudio.paused) spAudio.pause();
    if (spBar) spBar.classList.add("hidden");
    document.body.classList.remove("has-spotify-player");
  }
}

/* Tabs */
function switchTab(target) {
  currentTab = target || "home";
  document.querySelectorAll(".tab").forEach((b) => {
    const active = b.dataset.tab === currentTab;
    b.classList.toggle("active", active);
    b.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll(".tab-content").forEach((pane) => {
    pane.classList.toggle("active", pane.id === `tab-${currentTab}`);
  });
  syncDawFloatingBar();
  const bar = $("floating-job-bar");
  if (bar) {
    bar.classList.toggle("hidden", !state.activeJobId || currentTab === "home");
  }
  if (currentTab === "hub") {
    renderHub();
  }
  syncDawFullscreenMode();
  if (currentTab === "community") {
    loadCommunity();
    loadCommunityChat();
  }
  sendHeartbeat();
  if (currentTab === "daw" && state.mixer.tracks.length) {
    requestAnimationFrame(() => {
      const dur = getMasterDuration();
      const cur = getCurrentMixerTime();
      const ratio = dur > 0 ? cur / dur : 0;
      for (const t of state.mixer.tracks) {
        if (!t.empty) {
          syncWaveformCanvasSize(t);
          drawWaveform(t, ratio, true);
        }
      }
      drawEqCurve();
      syncAllRangeFills($("mixer-panel") || document);
      if ($("daw-floating-bar")) syncAllRangeFills($("daw-floating-bar"));
    });
  }
}

function initTabs() {
  document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
}

/* YouTube / Instagram */
function getUrlsList() {
  return $("yt-url")
    .value.split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function isSupportedUrl(url) {
  return /^https?:\/\/(www\.|m\.|music\.)?(youtube\.com|youtu\.be|instagram\.com|instagr\.am)\//i.test(
    (url || "").trim()
  );
}

async function analyzeYouTube() {
  const urls = getUrlsList();
  if (!urls.length) {
    showToast("Cole um link do YouTube ou Instagram primeiro.");
    return;
  }
  const url = urls[0];
  $("btn-analyze").disabled = true;
  $("btn-analyze").textContent = "Analisando...";
  try {
    const info = await apiJson("/api/info", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    const thumb = $("preview-thumb");
    if (info.thumbnail) {
      thumb.src = info.thumbnail;
      thumb.style.display = "";
      thumb.onerror = () => {
        thumb.style.display = "none";
      };
    } else {
      thumb.src = "";
      thumb.style.display = "none";
    }
    $("preview-title").textContent = info.title;
    $("preview-uploader").textContent = info.uploader;
    const platEl = $("preview-platform");
    const platLabel = PLATFORM_LABELS[info.platform];
    if (platLabel) {
      platEl.textContent = platLabel;
      platEl.classList.remove("hidden");
    } else {
      platEl.classList.add("hidden");
    }
    $("preview-duration").textContent = formatTime(info.duration);
    $("video-preview").classList.remove("hidden");
  } catch (err) {
    $("video-preview").classList.add("hidden");
    showToast(err.message);
  } finally {
    $("btn-analyze").disabled = false;
    $("btn-analyze").textContent = "Analisar";
  }
}

function syncDownloadButtonLabel() {
  const isMp4 = $("yt-format").value === "mp4";
  const urlsCount = getUrlsList().length;
  $("yt-bitrate-group").classList.toggle("hidden", isMp4);
  $("yt-video-quality-group").classList.toggle("hidden", !isMp4);
  $("yt-separate-card").classList.toggle("hidden", isMp4);
  $("yt-embed-meta-wrap").classList.toggle("hidden", isMp4);

  if (isMp4) {
    $("btn-download").textContent = urlsCount > 1 ? `Baixar ${urlsCount} MP4s` : "Baixar MP4";
    return;
  }
  const sep = $("yt-separate-toggle").checked && urlsCount <= 1;
  $("yt-stem-options").classList.toggle("hidden", !$("yt-separate-toggle").checked);
  if (urlsCount > 1) {
    $("btn-download").textContent = `Baixar ${urlsCount} MP3s`;
  } else {
    $("btn-download").textContent = sep ? "Baixar MP3 + Separar Faixas" : "Baixar MP3";
  }
}

async function startYouTubeDownload() {
  const urls = getUrlsList();
  if (!urls.length) {
    showToast("Informe pelo menos um link do YouTube ou Instagram.");
    return;
  }
  const format = $("yt-format").value;
  const separate = format === "mp3" && $("yt-separate-toggle").checked && urls.length === 1;
  const payload = {
    url: urls[0],
    urls,
    format,
    bitrate: $("yt-bitrate").value,
    video_quality: $("yt-video-quality").value,
    start_time: $("yt-start-time").value.trim() || null,
    end_time: $("yt-end-time").value.trim() || null,
    embed_metadata: $("yt-embed-meta").checked,
    expand_playlist: $("yt-expand-playlist").checked,
    separate,
    stem_mode: $("yt-stem-mode").value,
    stem_format: $("yt-stem-format").value,
    stem_quality: $("yt-stem-quality")?.value || "high",
    device: $("yt-device").value,
  };

  setBusy(true);
  updateProgressUI({ message: "Iniciando tarefa...", progress: 1, status: "queued" });
  try {
    const { job_id } = await apiJson("/api/download", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    pollJob(job_id);
  } catch (err) {
    setBusy(false);
    updateProgressUI({ message: "Erro ao iniciar", progress: 0, status: "error", error: err.message });
  }
}

/* Local File */
function setLocalFile(file) {
  state.selectedLocalFile = file || null;
  const label = $("selected-file-label");
  if (file) {
    label.textContent = `${file.name} (${formatBytes(file.size)})`;
    label.classList.remove("hidden");
    $("btn-separate-local").disabled = Boolean(state.activeJobId);
  } else {
    label.classList.add("hidden");
    $("btn-separate-local").disabled = true;
  }
}

async function startLocalSeparation() {
  if (!state.selectedLocalFile) return;
  const form = new FormData();
  form.append("file", state.selectedLocalFile);
  form.append("stem_mode", $("local-stem-mode").value);
  form.append("stem_format", $("local-stem-format").value);
  form.append("stem_quality", $("local-stem-quality")?.value || "high");
  form.append("device", $("local-device").value);

  setBusy(true);
  updateProgressUI({ message: "Enviando arquivo...", progress: 1, status: "queued" });
  try {
    const { job_id } = await apiJson("/api/separate/local", {
      method: "POST",
      body: form,
    });
    pollJob(job_id);
  } catch (err) {
    setBusy(false);
    updateProgressUI({ message: "Erro ao enviar", progress: 0, status: "error", error: err.message });
  }
}

/* Existing MP3 Separation */
async function separateExisting(filename, mode) {
  setBusy(true);
  updateProgressUI({ message: "Iniciando separação...", progress: 1, status: "queued" });
  try {
    const { job_id } = await apiJson("/api/separate/existing", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename,
        stem_mode: mode,
        stem_format: $("yt-stem-format").value || "mp3",
        stem_quality: $("yt-stem-quality")?.value || "high",
        device: $("yt-device").value || "auto",
      }),
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
    pollJob(job_id);
  } catch (err) {
    setBusy(false);
    updateProgressUI({ message: "Erro ao separar", progress: 0, status: "error", error: err.message });
  }
}

/* Job Polling */
function pollJob(jobId) {
  state.activeJobId = jobId;
  state.jobStartedAt = Date.now();
  clearInterval(state.pollTimer);

  const scheduleNext = (delayMs) => {
    clearTimeout(state.pollTimer);
    state.pollTimer = setTimeout(tick, delayMs);
  };

  const tick = async () => {
    try {
      const job = await apiJson(`/api/jobs/${encodeSegment(jobId)}`);
      updateProgressUI(job);
      if (job.kind === "vst_install") {
        const pf = $("fx-win-vst-prog");
        const pfill = $("fx-win-vst-prog-fill");
        const stEl = $("fx-win-vst-status");
        const mpf = $("vst-modal-prog");
        const mpfill = $("vst-modal-prog-fill");
        const pct = Math.max(4, Math.min(100, Number(job.progress || 0)));
        if (pf) pf.classList.remove("hidden");
        if (pfill) pfill.style.width = `${pct}%`;
        if (mpf) mpf.classList.remove("hidden");
        if (mpfill) mpfill.style.width = `${pct}%`;
        if (stEl) stEl.textContent = job.message || "Instalando Host VST3...";
        const mSt = $("vst-host-status");
        if (mSt) mSt.textContent = job.message || "Instalando Host VST3...";
      }
      if (job.status === "done") {
        clearTimeout(state.pollTimer);
        state.activeJobId = null;
        state.jobStartedAt = 0;
        setBusy(false);
        await loadLibrary();
        if (job.result && job.result.in_app_restart) {
          showToastCard({ title: "Atualização concluída!", message: "Reiniciando o Musique...", type: "success", duration: 6000 });
          let tries = 0;
          const waitBack = setInterval(async () => {
            tries += 1;
            if (tries > 25) {
              clearInterval(waitBack);
              return;
            }
            try {
              const r = await fetch("/api/health", { cache: "no-store" });
              if (r.ok && tries >= 2) {
                clearInterval(waitBack);
                window.location.reload();
              }
            } catch {
              // still restarting
            }
          }, 700);
          return;
        }
        if (job.result && job.result.stems) {
          openMixer(job.result.stems);
          const songTitle = job.result.stems.source_name || "Música";
          const modeLabel = MODE_SHORT[job.result.stems.mode] || "";
          const msg = job.result.stems.fallback_to_cpu
            ? `${songTitle} (${modeLabel} • modo CPU automático)`
            : `${songTitle} (${modeLabel})`;
          showToastCard({ title: "Separação concluída!", message: msg, type: "success", duration: 6000 });
          maybeNotify("Musique — Separação pronta!", msg);
        } else if (job.result && job.result.ai) {
          await loadHealth();
          showToastCard({ title: "Motor de IA instalado!", message: job.message || "Pronto para separar faixas.", type: "success", duration: 6000 });
          maybeNotify("Musique", "Motor de IA instalado!");
        } else if (job.kind === "vst_install") {
          $("vst-modal-prog")?.classList.add("hidden");
          $("fx-win-vst-prog")?.classList.add("hidden");
          await loadVstStatus();
          await scanVstPlugins(false);
          updateFxWinVstHostBanner();
          window.MusiqueStudioPro?.populateVstiSelects?.();
          showToastCard({ title: "Host VST3 instalado!", message: job.message || "Plugins .vst3 liberados!", type: "success", duration: 6000 });
        } else {
          const dlTitle = job.result?.download?.title || job.message || "Arquivo pronto!";
          showToastCard({ title: "Download concluído!", message: dlTitle, type: "success", duration: 5000 });
          maybeNotify("Musique — Download pronto!", dlTitle);
        }
      } else if (job.status === "error" || job.status === "cancelled") {
        if (job.kind === "vst_install") {
          const stEl = $("fx-win-vst-status");
          if (stEl) stEl.textContent = job.message || "Falha ao instalar Host VST3.";
          $("fx-win-vst-prog")?.classList.add("hidden");
          $("vst-modal-prog")?.classList.add("hidden");
          showToast(job.message || "Falha ao instalar Host VST3.", "error");
        }
        clearTimeout(state.pollTimer);
        state.activeJobId = null;
        state.jobStartedAt = 0;
        setBusy(false);
      } else {
        // Adaptive polling: snappy for downloads, lighter for long AI/CUDA jobs
        scheduleNext(job.status === "separating" || job.kind === "install_ai" ? 1300 : 700);
      }
    } catch (err) {
      clearTimeout(state.pollTimer);
      state.activeJobId = null;
      state.jobStartedAt = 0;
      setBusy(false);
      updateProgressUI({ message: "Falha ao acompanhar tarefa", progress: 0, status: "error", error: err.message });
    }
  };

  tick();
}

/* Library */
async function openFolder(target, folder = null, revealFile = null) {
  try {
    const body = { target };
    if (folder) body.folder = folder;
    if (revealFile) body.reveal_file = revealFile;
    await apiJson("/api/open-folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (err) {
    showToast(err.message);
  }
}

async function loadLibrary() {
  try {
    const data = await apiJson("/api/library");
    state.library = data;
    renderDownloads(data.downloads || []);
    renderStemsLibrary(data.stems || []);
    renderHub();
  } catch (err) {
    showToast(`Erro ao carregar biblioteca: ${err.message}`);
  }
}

function renderDownloads(items) {
  const container = $("downloads-list");
  container.innerHTML = "";
  if ($("downloads-count")) $("downloads-count").textContent = String((items || []).length);
  const query = (state.librarySearch || "").toLowerCase().trim();
  const filtered = (items || []).filter((item) => {
    const isMp4 = (item.type || "").toLowerCase() === "mp4" || item.filename.toLowerCase().endsWith(".mp4");
    if (state.libraryFilter === "mp3" && isMp4) return false;
    if (state.libraryFilter === "mp4" && !isMp4) return false;
    if (query && !item.title.toLowerCase().includes(query) && !item.filename.toLowerCase().includes(query)) {
      return false;
    }
    return true;
  });

  if (state.librarySort === "name") {
    filtered.sort((a, b) => a.title.localeCompare(b.title, "pt-BR"));
  } else if (state.librarySort === "size") {
    filtered.sort((a, b) => (b.size_bytes || 0) - (a.size_bytes || 0));
  } else {
    filtered.sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  }

  if (!filtered.length) {
    const p = document.createElement("p");
    p.className = "empty-state";
    p.textContent = items.length ? "Nenhum resultado para o filtro." : "Nenhum arquivo baixado ainda.";
    container.appendChild(p);
    return;
  }

  for (const item of filtered) {
    const isMp4 = (item.type || "").toLowerCase() === "mp4" || item.filename.toLowerCase().endsWith(".mp4");
    const card = document.createElement("div");
    card.className = "library-item";

    const left = document.createElement("div");
    left.className = "dl-h-left";

    if (isMp4) {
      const vid = document.createElement("video");
      vid.className = "lib-video";
      vid.controls = true;
      vid.preload = "none";
      vid.src = `/api/files/download/${encodeSegment(item.filename)}`;
      left.appendChild(vid);
    } else {
      const playBtn = document.createElement("button");
      playBtn.type = "button";
      playBtn.className = "dl-h-play";
      playBtn.title = "Ouvir no player";
      playBtn.setAttribute("aria-label", `Ouvir ${item.title}`);
      playBtn.innerHTML = SP_ICON_PLAY;
      playBtn.addEventListener("click", () => {
        const mp3Items = filtered.filter((it) => {
          const mp4 = (it.type || "").toLowerCase() === "mp4" || it.filename.toLowerCase().endsWith(".mp4");
          return !mp4;
        });
        const queue = mp3Items.map((it) => ({
          src: `/api/files/download/${encodeSegment(it.filename)}`,
          title: it.title || it.filename,
          subtitle: `Download • ${formatBytes(it.size_bytes)}`,
        }));
        const idx = mp3Items.findIndex((it) => it.filename === item.filename);
        playInSpotifyBar(
          `/api/files/download/${encodeSegment(item.filename)}`,
          item.title,
          `Download • ${formatBytes(item.size_bytes)}`,
          queue,
          idx >= 0 ? idx : 0
        );
      });
      left.appendChild(playBtn);
    }

    const info = document.createElement("div");
    info.className = "dl-h-info";
    const title = document.createElement("div");
    title.className = "lib-title";
    title.title = item.title;
    title.textContent = item.title;
    const normTitle = (s) => String(s || "").toLowerCase().replace(/\s*\[s\]\s*$/i, "").replace(/[^a-z0-9]+/g, "");
    const itemNorm = normTitle(item.title || item.filename.replace(/\.[^.]+$/, ""));
    const hasSplit = (state.library.stems || []).some((st) => {
      const sNorm = normTitle(st.source_name || st.folder);
      return sNorm && itemNorm && (sNorm === itemNorm || sNorm.includes(itemNorm) || itemNorm.includes(sNorm));
    });
    if (hasSplit) {
      const sTag = document.createElement("span");
      sTag.className = "split-tag";
      sTag.textContent = "[S]";
      sTag.title = "Já possui faixas separadas na aba DAW";
      title.appendChild(sTag);
    }
    const meta = document.createElement("div");
    meta.className = "lib-meta";
    meta.textContent = `${isMp4 ? "MP4" : "MP3"} • ${formatBytes(item.size_bytes)}`;
    info.append(title, meta);
    left.appendChild(info);

    const actions = document.createElement("div");
    actions.className = "dl-h-right";

    const runKeyAnalysis = async () => {
      try {
        showToast(`Analisando tom e BPM de "${item.title}"...`);
        const res = await apiJson(`/api/files/download-analysis/${encodeSegment(item.filename)}`);
        const parts = [];
        if (res.key?.label) {
          parts.push(`Tom: ${res.key.label}`);
          if (res.key.confidence) parts.push(`${res.key.confidence}%`);
          if (res.key.relative_label) parts.push(`Rel.: ${res.key.relative_label}`);
        }
        if (res.bpm) parts.push(`~${res.bpm} BPM`);
        const summary = parts.length ? parts.join(" • ") : "Não foi possível detectar.";
        meta.textContent = `${isMp4 ? "MP4" : "MP3"} • ${formatBytes(item.size_bytes)} • ${summary}`;
        showToastCard({ title: item.title, message: summary, type: "info", duration: 6500 });
      } catch (err) {
        showToast(err.message, "error");
      }
    };

    const runRename = async () => {
      const next = await appPrompt("Novo nome para o arquivo:", item.title, { title: "Renomear Download" });
      if (!next || next.trim() === item.title) return;
      try {
        await apiJson("/api/library/download/rename", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ filename: item.filename, new_title: next.trim() }),
        });
        await loadLibrary();
        showToast("Arquivo renomeado!");
      } catch (err) {
        showToast(err.message);
      }
    };

    const runDelete = async () => {
      if (!(await appConfirm(`Excluir "${item.filename}"?`, { title: "Excluir arquivo", okText: "Excluir" }))) return;
      try {
        await apiJson(`/api/library/download/${encodeSegment(item.filename)}`, { method: "DELETE" });
        await loadLibrary();
        showToast(isMp4 ? "MP4 removido." : "MP3 removido.");
      } catch (err) {
        showToast(err.message);
      }
    };

    const buildDownloadCtxItems = () => {
      const menu = [];
      if (!isMp4) {
        menu.push({
          icon: "▶",
          label: "Ouvir no Player",
          primary: true,
          onClick: () => {
            const mp3Items = filtered.filter((it) => {
              const mp4 = (it.type || "").toLowerCase() === "mp4" || it.filename.toLowerCase().endsWith(".mp4");
              return !mp4;
            });
            const queue = mp3Items.map((it) => ({
              src: `/api/files/download/${encodeSegment(it.filename)}`,
              title: it.title || it.filename,
              subtitle: `Download • ${formatBytes(it.size_bytes)}`,
            }));
            const idx = mp3Items.findIndex((it) => it.filename === item.filename);
            playInSpotifyBar(
              `/api/files/download/${encodeSegment(item.filename)}`,
              item.title,
              `Download • ${formatBytes(item.size_bytes)}`,
              queue,
              idx >= 0 ? idx : 0
            );
          },
        });
        menu.push({
          icon: "✦",
          label: "Separar Faixas",
          submenu: STEM_MODE_OPTIONS.map(([val, text]) => ({
            label: text,
            onClick: () => {
              if (state.activeJobId) {
                showToast("Aguarde a tarefa atual terminar.");
                return;
              }
              separateExisting(item.filename, val);
            },
          })),
        });
      }
      menu.push({ icon: "♪", label: "Detectar Tom e BPM", onClick: runKeyAnalysis });
      menu.push({ sep: true });
      if (!isMp4) {
        menu.push({ icon: "☁", label: "Enviar para Nuvem", onClick: () => shareDownloadFromMenu(item) });
      }
      menu.push({
        icon: "↓",
        label: "Baixar Arquivo",
        onClick: () => triggerFileDownload(`/api/files/download/${encodeSegment(item.filename)}`, item.filename),
      });
      if (isLocalDesktopClient()) {
        menu.push({
          icon: "📁",
          label: "Mostrar na Pasta (Explorer)",
          onClick: () => openFolder("downloads", null, item.filename),
        });
      }
      menu.push({ icon: "✎", label: "Renomear", onClick: runRename });
      menu.push({
        icon: "ℹ",
        label: "Propriedades",
        onClick: () => openPropertiesModal({
          badge: isMp4 ? "VÍDEO MP4" : "ÁUDIO MP3",
          title: item.title,
          rows: [
            ["Arquivo", item.filename],
            ["Tipo", isMp4 ? "Vídeo MP4" : "Áudio MP3"],
            ["Tamanho", formatBytes(item.size_bytes || 0)],
            ["Modificado em", item.created_at ? new Date(item.created_at * 1000).toLocaleString("pt-BR") : "—"],
            ["Faixas separadas", hasSplit ? "Sim (aba DAW)" : "Ainda não"],
          ],
          path: item.full_path || "",
          reveal: isLocalDesktopClient() ? () => openFolder("downloads", null, item.filename) : null,
        }),
      });
      menu.push({ sep: true });
      menu.push({ icon: "×", label: "Excluir", danger: true, onClick: runDelete });
      return menu;
    };

    if (!isMp4) {
      const sepBtn = document.createElement("button");
      sepBtn.type = "button";
      sepBtn.className = "btn btn-primary btn-xs";
      sepBtn.textContent = "Separar";
      sepBtn.title = "Separar faixas (clique direito ou ⋯ para escolher o modo)";
      sepBtn.addEventListener("click", () => {
        if (state.activeJobId) {
          showToast("Aguarde a tarefa atual terminar.");
          return;
        }
        separateExisting(item.filename, "4stems_ft");
      });
      actions.appendChild(sepBtn);
    }

    const moreBtn = document.createElement("button");
    moreBtn.type = "button";
    moreBtn.className = "btn btn-ghost btn-xs btn-more-dots";
    moreBtn.textContent = "⋯";
    moreBtn.title = "Mais opções (ou clique com o botão direito)";
    moreBtn.setAttribute("aria-label", `Mais opções para ${item.title}`);
    moreBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const r = moreBtn.getBoundingClientRect();
      openContextMenu(r.right, r.bottom + 4, buildDownloadCtxItems());
    });
    actions.appendChild(moreBtn);

    card.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openContextMenu(e.clientX, e.clientY, buildDownloadCtxItems());
    });

    card.append(left, actions);
    container.appendChild(card);
  }
}

function syncDawSelectors(items) {
  const sel = $("daw-project-select");
  if (sel) {
    const prev = state.mixer.folder || sel.value || "";
    sel.innerHTML = '<option value="">Selecionar sessão...</option>';
    for (const item of items || []) {
      const opt = document.createElement("option");
      opt.value = item.folder;
      opt.textContent = `${item.source_name || item.folder} (${MODE_SHORT[item.mode] || item.mode})`;
      sel.appendChild(opt);
    }
    if (prev && (items || []).some((x) => x.folder === prev)) {
      sel.value = prev;
    }
  }
}

function renderStemsLibrary(items) {
  const list = items || [];
  if ($("stems-count")) $("stems-count").textContent = String(list.length);
  syncDawSelectors(list);
  const container = $("daw-quick-list");
  if (!container) return;
  container.innerHTML = "";
  if (!list.length) {
    const p = document.createElement("p");
    p.className = "empty-state";
    p.textContent = "Nenhuma faixa separada ainda. Separe uma música na aba Início.";
    container.appendChild(p);
    return;
  }

  for (const item of list) {
    const card = document.createElement("div");
    card.className = "daw-stem-card";

    const title = document.createElement("div");
    title.className = "lib-title";
    title.textContent = (item.source_name || item.folder).endsWith("[S]")
      ? (item.source_name || item.folder)
      : `${item.source_name || item.folder} [S]`;

    const meta = document.createElement("div");
    meta.className = "lib-meta";
    const badge = document.createElement("span");
    badge.className = "mode-badge";
    badge.textContent = MODE_SHORT[item.mode] || item.mode;
    const fmt = document.createElement("span");
    const devLabel = item.fallback_to_cpu ? " • CPU (auto)" : item.device === "cpu" ? " • CPU" : "";
    fmt.textContent = `${(item.format || "mp3").toUpperCase()} • ${item.stems.length} faixas${devLabel}`;
    meta.append(badge, fmt);

    const actions = document.createElement("div");
    actions.className = "lib-actions";

    const runRenameStem = async () => {
      const next = await appPrompt("Novo nome para estas faixas:", item.source_name || item.folder, { title: "Renomear Faixas" });
      if (!next || next.trim() === (item.source_name || item.folder)) return;
      try {
        await apiJson("/api/library/stems/rename", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ folder: item.folder, new_title: next.trim() }),
        });
        await loadLibrary();
        showToast("Nome atualizado!");
      } catch (err) {
        showToast(err.message);
      }
    };

    const runDeleteStem = async () => {
      if (!(await appConfirm(`Excluir as faixas separadas de "${item.source_name}"?`, { title: "Excluir Faixas", okText: "Excluir" }))) return;
      try {
        await apiJson(`/api/library/stems/${encodeSegment(item.folder)}`, { method: "DELETE" });
        if (state.mixer.folder === item.folder) closeMixer();
        await loadLibrary();
        showToast("Pasta de faixas removida.");
      } catch (err) {
        showToast(err.message);
      }
    };

    const runSaveZip = async () => {
      if (!isLocalDesktopClient()) {
        window.location.href = `/api/files/stem-zip/${encodeSegment(item.folder)}`;
        return;
      }
      try {
        const info = await apiJson(`/api/files/stem-zip-save/${encodeSegment(item.folder)}`, { method: "POST" });
        showToastCard({ title: "ZIP de faixas salvo!", message: `Salvo em: ${info.saved_path}`, type: "success", duration: 7500 });
      } catch (err) {
        showToast(err.message || "Erro ao salvar ZIP.", "error");
      }
    };

    const buildStemCtxItems = () => {
      const menu = [
        { icon: "♫", label: "Abrir na DAW", primary: true, onClick: () => openMixer(item) },
        { sep: true },
        {
          icon: "↗",
          label: "Exportar para DAW",
          submenu: Object.entries(DAW_EXPORT_META).map(([dawId, info]) => ({
            label: info.short,
            onClick: () => exportDawProject(dawId, item),
          })),
        },
        { icon: "🗜", label: "Salvar Faixas (ZIP)", onClick: runSaveZip },
        { sep: true },
        { icon: "☁", label: "Enviar para Nuvem", onClick: () => shareStemsFromMenu(item) },
      ];
      if (isLocalDesktopClient()) {
        menu.push({ icon: "📁", label: "Abrir Pasta no Explorer", onClick: () => openFolder("stems", item.folder) });
      }
      menu.push({ icon: "✎", label: "Renomear", onClick: runRenameStem });
      menu.push({
        icon: "ℹ",
        label: "Propriedades",
        onClick: () => openPropertiesModal({
          badge: "PROJETO DAW",
          title: item.source_name || item.folder,
          rows: [
            ["Modo", MODE_SHORT[item.mode] || item.mode],
            ["Formato", (item.format || "mp3").toUpperCase()],
            ["Faixas", `${(item.stems || []).length} arquivos`],
            ["Tamanho total", item.total_size_bytes ? formatBytes(item.total_size_bytes) : "—"],
            ["Criado em", item.created_at ? new Date(item.created_at * 1000).toLocaleString("pt-BR") : "—"],
          ],
          path: item.full_path || "",
          stems: (item.stems || []).map((s) => ({
            label: s.label || s.key,
            size: s.size_bytes ? formatBytes(s.size_bytes) : s.filename,
          })),
          reveal: isLocalDesktopClient() ? () => openFolder("stems", item.folder) : null,
        }),
      });
      menu.push({ sep: true });
      menu.push({ icon: "×", label: "Excluir Projeto", danger: true, onClick: runDeleteStem });
      return menu;
    };

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "btn btn-primary btn-sm";
    openBtn.textContent = "Abrir na DAW";
    openBtn.addEventListener("click", () => openMixer(item));

    const moreBtn = document.createElement("button");
    moreBtn.type = "button";
    moreBtn.className = "btn btn-ghost btn-sm btn-more-dots";
    moreBtn.textContent = "⋯";
    moreBtn.title = "Mais opções (ou clique com o botão direito)";
    moreBtn.setAttribute("aria-label", `Mais opções para ${item.source_name || item.folder}`);
    moreBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const r = moreBtn.getBoundingClientRect();
      openContextMenu(r.right, r.bottom + 4, buildStemCtxItems());
    });

    card.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openContextMenu(e.clientX, e.clientY, buildStemCtxItems());
    });

    actions.append(openBtn, moreBtn);
    card.append(title, meta, actions);
    container.appendChild(card);
  }
}

/* Smooth AudioParam helper (eliminates clicks/pops/zipper noise) */
function smoothParam(param, val, tc = 0.015) {
  if (!param) return;
  const ctx = state.mixer.audioCtx;
  if (ctx && typeof param.setTargetAtTime === "function") {
    try {
      param.setTargetAtTime(val, ctx.currentTime, tc);
      return;
    } catch {}
  }
  try { param.value = val; } catch {}
}

/* Multitrack Mixer */
function syncWaveformCanvasSize(track) {
  const canvas = track.canvas;
  if (!canvas) return 0;
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(120, Math.floor(rect.width || 600));
  const h = window.innerWidth <= 860
    ? 58
    : Math.max(46, Math.min(240, Math.floor(rect.height || track.customHeight || state.mixer.trackHeight || 84)));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    track.waveW = w;
    track.waveH = h;
    track.lastPlayX = -1;
  }
  return track.waveW || w;
}

function positionTrimHandles(track, startX, clipW, totalW) {
  if (!track.trimLeftEl || !track.trimRightEl) return;
  const lx = Math.max(0, Math.min(totalW - 10, startX + 8));
  const rx = Math.max(lx + 10, Math.min(totalW - 9, startX + clipW + 8 - 9));
  track.trimLeftEl.style.left = `${lx.toFixed(1)}px`;
  track.trimRightEl.style.left = `${rx.toFixed(1)}px`;
  track.trimLeftEl.style.display = clipW > 14 ? "block" : "none";
  track.trimRightEl.style.display = clipW > 14 ? "block" : "none";
}

function drawOrganicWaveform(canvas, peaks, color, rawDur, trimStart, effEnd, gain = 1.0, fadeIn = 0, fadeOut = 0) {
  if (!canvas || !peaks || !peaks.length) return;
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(24, Math.floor(rect.width || canvas.clientWidth || 180));
  const h = Math.max(24, Math.floor(rect.height || canvas.clientHeight || 64));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const fi = Math.max(0, Number(fadeIn) || 0);
  const fo = Math.max(0, Number(fadeOut) || 0);
  const sig = `${w}|${h}|${Number(trimStart || 0).toFixed(2)}|${Number(effEnd || 0).toFixed(2)}|${Number(gain ?? 1).toFixed(2)}|${fi.toFixed(2)}|${fo.toFixed(2)}|${color || ""}`;
  if (canvas.dataset.sig === sig && canvas.dataset.dirty !== "1") return;
  canvas.dataset.sig = sig;
  canvas.dataset.dirty = "0";
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, w, h);

  const n = peaks.length;
  const startFrac = rawDur > 0 ? Math.max(0, Math.min(1, trimStart / rawDur)) : 0;
  const endFrac = rawDur > 0 && effEnd > 0 ? Math.max(startFrac + 0.001, Math.min(1, effEnd / rawDur)) : 1;
  const clipDur = (rawDur > 0 && effEnd > trimStart) ? (effEnd - trimStart) : 0;
  const i0 = Math.floor(startFrac * n);
  const i1 = Math.max(i0 + 2, Math.ceil(endFrac * n));
  const sliceLen = i1 - i0;
  const gainScale = Math.max(0.12, Math.min(1.45, Number(gain ?? 1)));

  // Downsample into smooth organic control points (1 point per ~4px, min 18, max 240)
  const targetPts = Math.max(18, Math.min(240, Math.round(w / 4)));
  const topPts = [];
  const botPts = [];
  const mid = h / 2 + 6; // slight downward offset to leave room for top clip bar
  const maxAmp = Math.max(8, (h - 24) * 0.48);

  for (let p = 0; p < targetPts; p++) {
    const f0 = p / targetPts;
    const f1 = (p + 1) / targetPts;
    const s0 = i0 + Math.floor(f0 * sliceLen);
    const s1 = Math.max(s0 + 1, i0 + Math.ceil(f1 * sliceLen));
    let pk = 0;
    let sum = 0;
    let cnt = 0;
    for (let j = s0; j < Math.min(n, s1); j++) {
      const v = Number(peaks[j] || 0);
      if (v > pk) pk = v;
      sum += v;
      cnt++;
    }
    const blended = cnt ? (pk * 0.65 + (sum / cnt) * 0.35) : 0;
    let env = 1.0;
    if (clipDur > 0.05) {
      const tLocal = f0 * clipDur;
      if (fi > 0.005 && tLocal < fi) env = Math.min(env, Math.max(0.02, tLocal / fi));
      if (fo > 0.005 && (clipDur - tLocal) < fo) env = Math.min(env, Math.max(0.02, (clipDur - tLocal) / fo));
    }
    const amp = Math.min(maxAmp, Math.max(1.5, blended * gainScale * env * maxAmp));
    const x = (p / (targetPts - 1)) * w;
    topPts.push([x, mid - amp]);
    botPts.push([x, mid + amp]);
  }

  // Smooth filled envelope path using quadratic curves (organic sound wave!)
  ctx.beginPath();
  ctx.moveTo(topPts[0][0], mid);
  ctx.lineTo(topPts[0][0], topPts[0][1]);
  for (let p = 1; p < topPts.length - 1; p++) {
    const mx = (topPts[p][0] + topPts[p + 1][0]) * 0.5;
    const my = (topPts[p][1] + topPts[p + 1][1]) * 0.5;
    ctx.quadraticCurveTo(topPts[p][0], topPts[p][1], mx, my);
  }
  const lastTop = topPts[topPts.length - 1];
  ctx.lineTo(lastTop[0], lastTop[1]);
  ctx.lineTo(lastTop[0], mid);

  for (let p = botPts.length - 1; p > 1; p--) {
    const mx = (botPts[p][0] + botPts[p - 1][0]) * 0.5;
    const my = (botPts[p][1] + botPts[p - 1][1]) * 0.5;
    ctx.quadraticCurveTo(botPts[p][0], botPts[p][1], mx, my);
  }
  ctx.lineTo(botPts[0][0], botPts[0][1]);
  ctx.closePath();

  const baseColor = color || "#e89c4f";
  const grad = ctx.createLinearGradient(0, mid - maxAmp, 0, mid + maxAmp);
  grad.addColorStop(0, baseColor);
  grad.addColorStop(0.5, baseColor);
  grad.addColorStop(1, baseColor);
  ctx.globalAlpha = 0.72;
  ctx.fillStyle = grad;
  ctx.fill();

  // Crisp luminous outer wave contour + gentle center spine
  ctx.globalAlpha = 0.95;
  ctx.strokeStyle = baseColor;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.globalAlpha = 0.25;
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, mid);
  ctx.lineTo(w, mid);
  ctx.stroke();

  // Draw non-destructive fade-in / fade-out curved shade overlays
  if (clipDur > 0.05 && fi > 0.005) {
    const fw = Math.min(w * 0.9, (fi / clipDur) * w);
    ctx.globalAlpha = 0.34;
    ctx.fillStyle = "#000000";
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(fw, 0);
    ctx.quadraticCurveTo(fw * 0.35, h * 0.25, 0, h);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.quadraticCurveTo(fw * 0.35, h * 0.25, fw, 0);
    ctx.stroke();
  }
  if (clipDur > 0.05 && fo > 0.005) {
    const fw = Math.min(w * 0.9, (fo / clipDur) * w);
    ctx.globalAlpha = 0.34;
    ctx.fillStyle = "#000000";
    ctx.beginPath();
    ctx.moveTo(w, 0);
    ctx.lineTo(w - fw, 0);
    ctx.quadraticCurveTo(w - fw * 0.35, h * 0.25, w, h);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(w - fw, 0);
    ctx.quadraticCurveTo(w - fw * 0.35, h * 0.25, w, h);
    ctx.stroke();
  }
  ctx.globalAlpha = 1.0;
}

function getVisibleTimelineWindow() {
  const viewDur = Math.max(1, getTimelineViewDuration());
  const tlScroll = $("daw-timeline-scroll");
  if (!tlScroll || !_dawTimeline) return { startSec: 0, endSec: viewDur };
  const headW = state.mixer.tcpWidth || 296;
  const visW = Math.max(100, tlScroll.clientWidth - headW);
  const totalLaneW = Math.max(visW, tlScroll.scrollWidth - headW);
  return _dawTimeline.computeViewportTimeWindow(tlScroll.scrollLeft, visW, totalLaneW, viewDur, 0.25);
}

function isTrackNearVerticalViewport(track) {
  const tlScroll = $("daw-timeline-scroll");
  if (!tlScroll || !track?.stripEl) return true;
  const sr = tlScroll.getBoundingClientRect();
  const tr = track.stripEl.getBoundingClientRect();
  return tr.bottom >= sr.top - 300 && tr.top <= sr.bottom + 300;
}

function paintVisibleDirtyClipCanvases() {
  const visWin = getVisibleTimelineWindow();
  for (const t of state.mixer.tracks) {
    if (!t.clipsLayerEl || !t.peaks?.length) continue;
    if (!isTrackNearVerticalViewport(t)) continue;
    t.clipsLayerEl.querySelectorAll("canvas.daw-clip-wave[data-dirty='1']").forEach((wave) => {
      const a = wave._drawArgs;
      if (!a) return;
      if (_dawTimeline && !_dawTimeline.isClipInWindow(a.startSec, a.endSec, visWin)) return;
      drawOrganicWaveform(wave, t.peaks, t.color, a.rawDur, a.trimStart, a.effEnd, a.gain, a.fadeIn, a.fadeOut);
    });
  }
}

function syncSelectionDom() {
  if (_dawSelection) {
    state.mixer.selectedClips = _dawSelection.getAll();
    state.mixer.selectedClip = _dawSelection.getPrimary();
  } else {
    state.mixer.selectedClips = state.mixer.selectedClip ? [state.mixer.selectedClip] : [];
  }
  const selSet = new Set(state.mixer.selectedClips.map((s) => `${s.trackKey}::${s.clipId}`));
  document.querySelectorAll(".daw-audio-clip").forEach((el) => {
    const tk = el.dataset.trackKey || "";
    const cid = el.dataset.clipId || "";
    el.classList.toggle("is-selected", selSet.has(`${tk}::${cid}`));
  });
  document.querySelectorAll(".stem-strip.is-selected-track").forEach((el) => el.classList.remove("is-selected-track"));
  const primaryTr = state.mixer.tracks.find((t) => t.key === state.mixer.selectedTrackKey);
  primaryTr?.stripEl?.classList.add("is-selected-track");
}

function selectDawClip(track, clip, opts = {}) {
  if (!track) return;
  state.mixer.selectedTrackKey = track.key;
  if (!clip) {
    if (_dawSelection) _dawSelection.clear();
    else state.mixer.selectedClip = null;
  } else if (_dawSelection) {
    if (opts.toggle) {
      _dawSelection.toggle(track.key, clip.id);
    } else if (opts.range && state.mixer.selectedClip?.trackKey === track.key) {
      const ordered = (track.clips || []).slice().sort((a, b) => (Number(a.offset) || 0) - (Number(b.offset) || 0)).map((c) => c.id);
      _dawSelection.selectRange(track.key, ordered, state.mixer.selectedClip.clipId, clip.id);
    } else {
      _dawSelection.selectSingle(track.key, clip.id);
    }
  } else {
    state.mixer.selectedClip = { trackKey: track.key, clipId: clip.id };
  }
  syncSelectionDom();
}

function selectAllTimelineClips() {
  const all = [];
  for (const t of state.mixer.tracks) {
    if (t.empty || t.kind === "midi" || t.kind === "drums" || !Array.isArray(t.clips)) continue;
    for (const c of t.clips) all.push({ trackKey: t.key, clipId: c.id });
  }
  if (!all.length) return;
  if (_dawSelection) _dawSelection.selectAll(all);
  else state.mixer.selectedClip = all[0];
  syncSelectionDom();
  showToast(`${all.length} clipe(s) selecionado(s).`, "info");
}

function ensureAuxBuses() {
  const ctx = ensureAudioContext();
  if (!ctx) return null;
  if (state.mixer.auxBusNodes) return state.mixer.auxBusNodes;
  const master = ensureMasterBus() || ctx.destination;
  const buses = state.mixer.buses || {
    bus_a: { label: "AUX A • Rev", volume: 0.65, muted: false, kind: "reverb" },
    bus_b: { label: "AUX B • Dly", volume: 0.55, muted: false, kind: "delay" },
  };
  state.mixer.buses = buses;

  // Bus A: Stereo Reverb Hall (synthesized 1.8s impulse)
  const revIn = ctx.createGain();
  const revConv = ctx.createConvolver();
  try {
    const sr = ctx.sampleRate || 44100;
    const len = Math.floor(sr * 1.8);
    const imp = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = imp.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
      }
    }
    revConv.buffer = imp;
  } catch {}
  const revRet = ctx.createGain();
  revRet.gain.value = buses.bus_a?.muted ? 0 : Number(buses.bus_a?.volume ?? 0.65);
  const revAn = ctx.createAnalyser();
  revAn.fftSize = 256;
  revIn.connect(revConv);
  revConv.connect(revRet);
  revRet.connect(revAn);
  revAn.connect(master);

  // Bus B: Stereo Feedback Delay
  const dlyIn = ctx.createGain();
  const dlyNode = ctx.createDelay(1.5);
  dlyNode.delayTime.value = 0.32;
  const dlyFb = ctx.createGain();
  dlyFb.gain.value = 0.34;
  const dlyRet = ctx.createGain();
  dlyRet.gain.value = buses.bus_b?.muted ? 0 : Number(buses.bus_b?.volume ?? 0.55);
  const dlyAn = ctx.createAnalyser();
  dlyAn.fftSize = 256;
  dlyIn.connect(dlyNode);
  dlyNode.connect(dlyFb);
  dlyFb.connect(dlyNode);
  dlyNode.connect(dlyRet);
  dlyRet.connect(dlyAn);
  dlyAn.connect(master);

  state.mixer.auxBusNodes = {
    bus_a: { input: revIn, effect: revConv, returnGain: revRet, analyser: revAn, vuBuf: null },
    bus_b: { input: dlyIn, effect: dlyNode, feedback: dlyFb, returnGain: dlyRet, analyser: dlyAn, vuBuf: null },
  };
  return state.mixer.auxBusNodes;
}

function connectTrackAuxSends(track) {
  if (!track || !track.analyser) return;
  const ctx = ensureAudioContext();
  const aux = ensureAuxBuses();
  if (!ctx || !aux) return;
  if (track.sendNodes) {
    Object.values(track.sendNodes).forEach((nd) => { try { nd?.disconnect?.(); } catch {} });
  }
  const sends = Object.assign({ bus_a: 0, bus_b: 0 }, track.sends || {});
  track.sends = sends;
  const sendA = ctx.createGain();
  sendA.gain.value = Math.max(0, Math.min(1, Number(sends.bus_a || 0)));
  const sendB = ctx.createGain();
  sendB.gain.value = Math.max(0, Math.min(1, Number(sends.bus_b || 0)));
  track.analyser.connect(sendA);
  sendA.connect(aux.bus_a.input);
  track.analyser.connect(sendB);
  sendB.connect(aux.bus_b.input);
  track.sendNodes = { bus_a: sendA, bus_b: sendB };
}

function getAuxBuses() {
  return state.mixer.buses || {
    bus_a: { label: "AUX A • Rev", volume: 0.65, muted: false, kind: "reverb" },
    bus_b: { label: "AUX B • Dly", volume: 0.55, muted: false, kind: "delay" },
  };
}

function setTrackSend(trackKey, busId, value) {
  const tr = state.mixer.tracks.find((t) => t.key === trackKey);
  if (!tr) return;
  if (!tr.sends) tr.sends = { bus_a: 0, bus_b: 0 };
  tr.sends[busId] = Math.max(0, Math.min(1, Number(value) || 0));
  applyMixerVolumes();
  markDawDirty();
}

function setAuxBusParam(busId, patch = {}) {
  const buses = getAuxBuses();
  if (!buses[busId]) return;
  Object.assign(buses[busId], patch);
  state.mixer.buses = buses;
  applyMixerVolumes();
  markDawDirty();
}

function hydrateEmptyTrackWithAudio(targetTrack, filename, initialClips, peaksCopy) {
  if (!targetTrack || !filename || !state.mixer.folder) return false;
  const folderRef = state.mixer.folder;
  const url = `/api/files/stem/${encodeSegment(folderRef)}/${encodeSegment(filename)}`;
  try {
    if (targetTrack.audio) {
      targetTrack.audio.pause();
      targetTrack.audio.removeAttribute("src");
    }
  } catch {}
  const audio = new Audio(url);
  audio.preload = "auto";
  audio.preservesPitch = true;
  audio.addEventListener("loadedmetadata", () => {
    const dur = getMasterDuration();
    if (dur > 0) {
      if ($("seek-bar")) $("seek-bar").max = String(dur);
      if ($("time-total")) $("time-total").textContent = formatTimeDaw(dur);
      buildDawRuler(dur);
    }
    renderTrackClips(targetTrack);
  });

  // Wire WebAudio graph onto the target track (preserving its existing EQ/FX/volume/pan settings!)
  const ctx = ensureAudioContext();
  if (ctx && typeof ctx.createMediaElementSource === "function") {
    try {
      if (targetTrack.fxNodes) {
        try { targetTrack.fxNodes.chorusLfo?.stop?.(); } catch {}
        Object.values(targetTrack.fxNodes).forEach((nd) => { try { nd?.disconnect?.(); } catch {} });
      }
      for (const node of [targetTrack.srcNode, targetTrack.gainNode, targetTrack.panNode, targetTrack.analyser, ...(targetTrack.eqNodes || [])]) {
        try { node?.disconnect?.(); } catch {}
      }
      const eqVals = Array.isArray(targetTrack.eqGains) && targetTrack.eqGains.length === 3 ? targetTrack.eqGains : [0, 0, 0];
      const fxVals = Object.assign({ drive: 0, comp: 0, delay: 0, reverb: 0, filter: 1, chorus: 0 }, targetTrack.fx || {});
      const srcNode = ctx.createMediaElementSource(audio);
      const gainNode = ctx.createGain();
      const eqLow = ctx.createBiquadFilter(); eqLow.type = "lowshelf"; eqLow.frequency.value = 100; eqLow.gain.value = eqVals[0];
      const eqMid = ctx.createBiquadFilter(); eqMid.type = "peaking"; eqMid.frequency.value = 1000; eqMid.Q.value = 1.0; eqMid.gain.value = eqVals[1];
      const eqHigh = ctx.createBiquadFilter(); eqHigh.type = "highshelf"; eqHigh.frequency.value = 6000; eqHigh.gain.value = eqVals[2];
      const panNode = typeof ctx.createStereoPanner === "function" ? ctx.createStereoPanner() : null;
      const analyser = ctx.createAnalyser(); analyser.fftSize = 256;
      srcNode.connect(gainNode);
      gainNode.connect(eqLow); eqLow.connect(eqMid); eqMid.connect(eqHigh);
      let lastNode = eqHigh;
      let fxNodes = null;
      try {
        const driveNode = ctx.createWaveShaper();
        const initDrive = Number(fxVals.drive || 0);
        driveNode.curve = makeDriveCurve(initDrive);
        driveNode.oversample = initDrive > 0.01 ? "2x" : "none";
        const compNode = ctx.createDynamicsCompressor();
        const compAmt = Math.max(0, Math.min(1, Number(fxVals.comp || 0)));
        compNode.threshold.value = -compAmt * 30;
        compNode.ratio.value = 1 + compAmt * 11;
        compNode.attack.value = 0.01;
        compNode.release.value = 0.18;
        const fxSum = ctx.createGain();
        const dryGain = ctx.createGain(); dryGain.gain.value = 1.0;
        const delayNode = ctx.createDelay(1.0); delayNode.delayTime.value = 0.28;
        const delayFeedback = ctx.createGain(); delayFeedback.gain.value = Number(fxVals.delay || 0) > 0.01 ? 0.34 : 0;
        const delayWet = ctx.createGain(); delayWet.gain.value = Math.max(0, Math.min(0.65, Number(fxVals.delay || 0)));
        eqHigh.connect(driveNode); driveNode.connect(compNode);
        compNode.connect(dryGain); dryGain.connect(fxSum);
        compNode.connect(delayNode); delayNode.connect(delayFeedback); delayFeedback.connect(delayNode);
        delayNode.connect(delayWet); delayWet.connect(fxSum);
        const lpFilter = ctx.createBiquadFilter(); lpFilter.type = "lowpass";
        const fNorm = Math.max(0.05, Math.min(1, Number(fxVals.filter ?? 1)));
        lpFilter.frequency.value = 300 * Math.pow(20000 / 300, fNorm);
        fxSum.connect(lpFilter);
        fxNodes = { ctx, compNode, fxSum, driveNode, delayNode, delayFeedback, delayWet, lpFilter, convolver: null, reverbWet: null, chorusDelay: null, chorusLfo: null, chorusDepth: null, chorusWet: null };
        if (Number(fxVals.reverb || 0) > 0.01) ensureTrackReverb(fxNodes, Number(fxVals.reverb));
        if (Number(fxVals.chorus || 0) > 0.01) ensureTrackChorus(fxNodes, Number(fxVals.chorus));
        lastNode = lpFilter;
      } catch { lastNode = eqHigh; }
      if (panNode) { lastNode.connect(panNode); panNode.connect(analyser); } else lastNode.connect(analyser);
      analyser.connect(ensureMasterBus() || ctx.destination);
      targetTrack.srcNode = srcNode;
      targetTrack.gainNode = gainNode;
      targetTrack.panNode = panNode;
      targetTrack.analyser = analyser;
      targetTrack.eqNodes = [eqLow, eqMid, eqHigh];
      targetTrack.fxNodes = fxNodes;
    } catch {}
  }

  targetTrack.audio = audio;
  targetTrack.audioBuffer = null;
  targetTrack._usingBuffer = false;
  targetTrack.filename = filename;
  targetTrack.empty = false;
  targetTrack.kind = "audio";
  targetTrack.clips = normalizeTrackClips(initialClips);
  syncLegacyClipProps(targetTrack);
  targetTrack.peaks = Array.isArray(peaksCopy) && peaksCopy.length ? peaksCopy.slice() : [];
  targetTrack.stripEl?.classList.remove("is-empty-track");
  if (targetTrack.analyser) {
    try { connectTrackAuxSends(targetTrack); } catch {}
  }

  if (targetTrack.waveColEl) {
    const clipsLayer = document.createElement("div");
    clipsLayer.className = "track-clips-layer";
    clipsLayer.addEventListener("pointerdown", (e) => {
      if (e.target !== clipsLayer) return;
      selectDawClip(targetTrack, null);
      const dur = getTimelineViewDuration();
      if (dur > 0) {
        const r = clipsLayer.getBoundingClientRect();
        seekMixerTo(Math.max(0, Math.min(1, (e.clientX - r.left) / (r.width || 1))) * dur);
      }
    });
    const badge = targetTrack.offsetBadgeEl || document.createElement("span");
    badge.className = "track-offset-badge hidden";
    targetTrack.offsetBadgeEl = badge;
    targetTrack.clipsLayerEl = clipsLayer;
    targetTrack.waveColEl.replaceChildren(clipsLayer, badge);
  }
  if (!targetTrack.peaks.length) loadTrackPeaks(folderRef, targetTrack);
  renderTrackClips(targetTrack);
  applyMixerVolumes();

  if (_dawPlayback && ctx) {
    _dawPlayback.decodeTrack(ctx, folderRef, filename, url).then((buf) => {
      if (!buf || state.mixer.folder !== folderRef || targetTrack.filename !== filename) return;
      targetTrack.audioBuffer = buf;
      renderTrackClips(targetTrack);
      if (state.mixer.playing && Math.abs((state.mixer.speed || 1.0) - 1.0) <= 0.001) {
        rescheduleDawBuffers(getCurrentMixerTime());
        applyMixerVolumes();
      }
    }).catch(() => {});
  }
  return true;
}

function renderTrackClips(track) {
  const layer = track.clipsLayerEl;
  if (!layer || track.empty || track.kind === "midi" || track.kind === "drums") return;
  const dur = Math.max(1, getTimelineViewDuration());
  const rawDur = track.audioBuffer?.duration || (track.audio && Number.isFinite(track.audio.duration) && track.audio.duration > 0 ? track.audio.duration : 0);
  layer.innerHTML = "";
  const clips = Array.isArray(track.clips) && track.clips.length
    ? track.clips
    : normalizeTrackClips(null, track.offset, track.trimStart, track.trimEnd);
  track.clips = clips;

  // Non-destructive auto-crossfades across overlapping adjacent clips on this track
  const crossfades = _dawTimeline ? _dawTimeline.computeAutoCrossfades(clips, rawDur) : [];
  const visWin = getVisibleTimelineWindow();
  const trackNearY = isTrackNearVerticalViewport(track);
  const selSet = new Set((state.mixer.selectedClips || []).map((s) => `${s.trackKey}::${s.clipId}`));

  clips.forEach((clip, ci) => {
    const b = getClipBounds(track, clip);
    const clipDur = b.clipDur > 0 ? b.clipDur : (rawDur || dur);
    const leftPct = Math.max(0, Math.min(99, (b.startOnTimeline / dur) * 100));
    const widthPct = Math.max(0.6, Math.min(100 - leftPct, (clipDur / dur) * 100));

    const el = document.createElement("div");
    el.className = "daw-audio-clip";
    if (clip.muted) el.classList.add("is-muted");
    if (selSet.has(`${track.key}::${clip.id}`) || (state.mixer.selectedClip?.trackKey === track.key && state.mixer.selectedClip?.clipId === clip.id)) {
      el.classList.add("is-selected");
    }
    el.dataset.clipId = clip.id;
    el.dataset.trackKey = track.key;
    el.style.left = `${leftPct.toFixed(3)}%`;
    el.style.width = `${widthPct.toFixed(3)}%`;
    el.style.setProperty("--track-color", track.color || "#e89c4f");
    el.title = "Clique seleciona • Ctrl/Shift multi-seleciona • Arraste move • Bordas: Trim • Cantos sup.: Fade • S corta • Del exclui";

    const wave = document.createElement("canvas");
    wave.className = "daw-clip-wave";
    el.appendChild(wave);

    const top = document.createElement("div");
    top.className = "daw-clip-top";
    const title = document.createElement("span");
    title.className = "daw-clip-title";
    title.textContent = clips.length > 1 ? `${track.label} #${ci + 1}` : (track.label || track.key);

    const actions = document.createElement("div");
    actions.className = "daw-clip-actions";
    const gainInp = document.createElement("input");
    gainInp.type = "range";
    gainInp.className = "daw-clip-gain";
    gainInp.min = "0";
    gainInp.max = "1.5";
    gainInp.step = "0.05";
    gainInp.value = String(clip.gain ?? 1);
    gainInp.title = `Volume deste clipe: ${Math.round((clip.gain ?? 1) * 100)}%`;
    gainInp.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      if (typeof pushTimelineUndo === "function") pushTimelineUndo("Ajustar volume do clipe");
    });
    gainInp.addEventListener("input", (e) => {
      e.stopPropagation();
      clip.gain = Number(gainInp.value);
      gainInp.title = `Volume deste clipe: ${Math.round(clip.gain * 100)}%`;
      applyMixerVolumes();
      if (track.peaks?.length) drawOrganicWaveform(wave, track.peaks, track.color, b.rawDur, b.trimStart, b.effEnd, clip.gain, clip.fadeIn || 0, clip.fadeOut || 0);
    });
    gainInp.addEventListener("change", () => saveDawStateToServer(true));

    const cutBtn = document.createElement("button");
    cutBtn.type = "button";
    cutBtn.className = "daw-clip-mini-btn";
    cutBtn.textContent = "✂";
    cutBtn.title = "Cortar este clipe na agulha (S)";
    cutBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
    cutBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      selectDawClip(track, clip);
      splitSelectedTrackAtPlayhead(track);
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "daw-clip-mini-btn danger";
    delBtn.textContent = "×";
    delBtn.title = clips.length > 1
      ? "Excluir este clipe (Del)"
      : "Remover mídia desta faixa (mantém a faixa vazia) • Del";
    delBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
    delBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      selectDawClip(track, clip);
      deleteSelectedClip();
    });

    actions.append(gainInp, cutBtn, delBtn);
    top.append(title, actions);
    el.appendChild(top);

    const trimL = document.createElement("div");
    trimL.className = "clip-trim-handle clip-trim-left";
    trimL.title = "Aparar início deste clipe (Trim Esquerdo)";
    const trimR = document.createElement("div");
    trimR.className = "clip-trim-handle clip-trim-right";
    trimR.title = "Aparar fim deste clipe (Trim Direito)";
    const fadeL = document.createElement("div");
    fadeL.className = "clip-fade-handle clip-fade-in";
    fadeL.title = `Fade In: ${(clip.fadeIn || 0).toFixed(2)}s (arraste horizontalmente)`;
    const fadeR = document.createElement("div");
    fadeR.className = "clip-fade-handle clip-fade-out";
    fadeR.title = `Fade Out: ${(clip.fadeOut || 0).toFixed(2)}s (arraste horizontalmente)`;
    el.append(trimL, trimR, fadeL, fadeR);

    // Fade handle dragging (non-destructive)
    const wireFade = (handle, side) => {
      let fd = null;
      let rafP = false;
      handle.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        selectDawClip(track, clip);
        if (typeof pushTimelineUndo === "function") pushTimelineUndo(side === "in" ? "Ajustar Fade In" : "Ajustar Fade Out");
        const cb = getClipBounds(track, clip);
        const cDur = cb.clipDur > 0 ? cb.clipDur : (rawDur || 10);
        fd = {
          id: e.pointerId,
          startX: e.clientX,
          origVal: Number(side === "in" ? (clip.fadeIn || 0) : (clip.fadeOut || 0)),
          layerW: Math.max(100, layer.getBoundingClientRect().width || layer.clientWidth || 600),
          dur: Math.max(1, getTimelineViewDuration()),
          clipDur: cDur,
        };
        handle.classList.add("is-fading");
        handle.setPointerCapture?.(e.pointerId);
      });
      handle.addEventListener("pointermove", (e) => {
        if (!fd || e.pointerId !== fd.id) return;
        const dSec = ((e.clientX - fd.startX) / fd.layerW) * fd.dur;
        const maxFade = Math.max(0, fd.clipDur * 0.9);
        const nextVal = side === "in"
          ? Math.max(0, Math.min(maxFade, fd.origVal + dSec))
          : Math.max(0, Math.min(maxFade, fd.origVal - dSec));
        if (side === "in") clip.fadeIn = Math.round(nextVal * 1000) / 1000;
        else clip.fadeOut = Math.round(nextVal * 1000) / 1000;
        handle.title = `${side === "in" ? "Fade In" : "Fade Out"}: ${nextVal.toFixed(2)}s`;
        if (track.offsetBadgeEl) {
          track.offsetBadgeEl.textContent = `${side === "in" ? "Fade In" : "Fade Out"} ${nextVal.toFixed(2)}s`;
          track.offsetBadgeEl.classList.remove("hidden");
        }
        if (track.peaks?.length && !rafP) {
          rafP = true;
          requestAnimationFrame(() => {
            rafP = false;
            const b2 = getClipBounds(track, clip);
            drawOrganicWaveform(wave, track.peaks, track.color, b2.rawDur, b2.trimStart, b2.effEnd, clip.gain, clip.fadeIn || 0, clip.fadeOut || 0);
          });
        }
      });
      const endFade = (e) => {
        if (!fd || (e && e.pointerId !== fd.id)) return;
        fd = null;
        handle.classList.remove("is-fading");
        if (track.offsetBadgeEl) track.offsetBadgeEl.classList.add("hidden");
        if (state.mixer.playing) syncTracksToGlobalTime(getCurrentMixerTime(), true);
        saveDawStateToServer(true);
      };
      handle.addEventListener("pointerup", endFade);
      handle.addEventListener("pointercancel", endFade);
    };
    wireFade(fadeL, "in");
    wireFade(fadeR, "out");

    // Clip body click / multi-select / group drag / reload-free cross-track drop
    let drag = null;
    el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.target.closest(".clip-trim-handle, .clip-fade-handle, .daw-clip-actions, input, button")) return;
      e.stopPropagation();
      const isAlreadySel = _dawSelection ? _dawSelection.has(track.key, clip.id) : false;
      if (e.ctrlKey || e.metaKey) {
        selectDawClip(track, clip, { toggle: true });
        return;
      }
      if (e.shiftKey) {
        selectDawClip(track, clip, { range: true });
        return;
      }
      if (!isAlreadySel) selectDawClip(track, clip);

      const groupRefs = (_dawSelection && _dawSelection.size() > 1)
        ? _dawSelection.getAll().map((ref) => {
          const gt = state.mixer.tracks.find((x) => x.key === ref.trackKey);
          const gc = gt?.clips?.find((x) => x.id === ref.clipId);
          const gel = gt?.clipsLayerEl?.querySelector(`.daw-audio-clip[data-clip-id="${ref.clipId}"]`);
          return (gt && gc) ? { track: gt, clip: gc, el: gel, startOff: Number(gc.offset || 0) } : null;
        }).filter(Boolean)
        : [{ track, clip, el, startOff: Number(clip.offset || 0) }];

      const minStartOff = Math.min(...groupRefs.map((g) => g.startOff));
      const dragDur = Math.max(1, getTimelineViewDuration());
      const layerW = Math.max(100, layer.getBoundingClientRect().width || layer.clientWidth || 600);
      drag = {
        id: e.pointerId,
        startX: e.clientX,
        startOff: Number(clip.offset || 0),
        minStartOff,
        groupRefs,
        moved: false,
        layerW,
        dur: dragDur,
      };
      el.setPointerCapture?.(e.pointerId);
    });
    el.addEventListener("pointermove", (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.startX;
      if (!drag.moved && Math.abs(dx) > 4) {
        drag.moved = true;
        if (typeof pushTimelineUndo === "function") pushTimelineUndo(drag.groupRefs.length > 1 ? "Mover clipes" : "Mover clipe");
        for (const g of drag.groupRefs) g.el?.classList.add("is-dragging");
      }
      if (drag.moved) {
        const rawDelta = (dx / drag.layerW) * drag.dur;
        const snappedAnchor = snapTimeToGrid(Math.max(0, Math.min(600, drag.startOff + rawDelta)), e.altKey);
        const appliedDelta = Math.max(-drag.minStartOff, snappedAnchor - drag.startOff);
        for (const g of drag.groupRefs) {
          g.clip.offset = Math.max(0, Math.min(600, Math.round((g.startOff + appliedDelta) * 1000) / 1000));
          if (g.el) g.el.style.left = `${((g.clip.offset / drag.dur) * 100).toFixed(3)}%`;
          syncLegacyClipProps(g.track);
          if (g.track.offsetValEl) g.track.offsetValEl.textContent = `${g.track.offset > 0 ? "+" : ""}${g.track.offset.toFixed(2)}s`;
        }
        if (track.offsetBadgeEl) {
          track.offsetBadgeEl.textContent = drag.groupRefs.length > 1
            ? `${drag.groupRefs.length} clipes • +${clip.offset.toFixed(2)}s`
            : `+${clip.offset.toFixed(2)}s`;
          track.offsetBadgeEl.classList.remove("hidden");
        }
        if (drag.groupRefs.length === 1) {
          document.querySelectorAll(".stem-strip.is-drop-target").forEach((s) => s.classList.remove("is-drop-target"));
          const under = document.elementFromPoint(e.clientX, e.clientY)?.closest?.(".stem-strip");
          if (under && under !== track.stripEl) under.classList.add("is-drop-target");
        }
      }
    });
    const endClipDrag = async (e) => {
      if (!drag || (e && e.pointerId !== drag.id)) return;
      const wasMoved = drag.moved;
      const clientX = drag.startX;
      const prevDur = drag.dur;
      const groupRefs = drag.groupRefs;
      const dropX = e?.clientX ?? clientX;
      const dropY = e?.clientY ?? 0;
      drag = null;
      for (const g of groupRefs) g.el?.classList.remove("is-dragging");
      document.querySelectorAll(".stem-strip.is-drop-target").forEach((s) => s.classList.remove("is-drop-target"));
      if (track.offsetBadgeEl) track.offsetBadgeEl.classList.add("hidden");
      if (wasMoved) {
        // Reload-free cross-track drop for single clip!
        if (groupRefs.length === 1) {
          const underStrip = document.elementFromPoint(dropX, dropY)?.closest?.(".stem-strip");
          const targetTrack = underStrip && underStrip !== track.stripEl
            ? state.mixer.tracks.find((t) => t.stripEl === underStrip)
            : null;
          if (targetTrack && state.mixer.folder) {
            const movedClip = {
              id: makeClipId(),
              offset: Number(clip.offset || 0),
              trimStart: Number(clip.trimStart || 0),
              trimEnd: clip.trimEnd == null ? null : Number(clip.trimEnd),
              gain: Number(clip.gain ?? 1),
              fadeIn: Number(clip.fadeIn || 0),
              fadeOut: Number(clip.fadeOut || 0),
              muted: Boolean(clip.muted),
            };
            const srcFilename = track.filename;
            const srcPeaks = Array.isArray(track.peaks) ? track.peaks.slice() : [];
            if (targetTrack.empty || (!targetTrack.empty && targetTrack.filename === srcFilename && Array.isArray(targetTrack.clips))) {
              if (track.clips.length <= 1) clearTrackMedia(track, true);
              else {
                const idx = track.clips.findIndex((c) => c.id === clip.id);
                if (idx >= 0) track.clips.splice(idx, 1);
                syncLegacyClipProps(track);
                renderTrackClips(track);
              }
              if (targetTrack.empty) {
                hydrateEmptyTrackWithAudio(targetTrack, srcFilename, [movedClip], srcPeaks);
              } else {
                targetTrack.clips.push(movedClip);
                syncLegacyClipProps(targetTrack);
                renderTrackClips(targetTrack);
              }
              selectDawClip(targetTrack, targetTrack.clips.find((c) => c.id === movedClip.id) || targetTrack.clips[targetTrack.clips.length - 1]);
              if (state.mixer.playing) syncTracksToGlobalTime(getCurrentMixerTime(), true);
              const nextDur = getMasterDuration();
              if (nextDur > 0) buildDawRuler(nextDur);
              saveDawStateToServer(true);
              showToast(`Clipe movido para "${targetTrack.label}" (sem recarregar)!`);
              return;
            }
            // Different non-empty track -> fall back to clipboard new-track flow
            state.mixer.copiedClip = {
              sourceTrackKey: track.key,
              filename: srcFilename,
              label: track.label,
              clips: [Object.assign({}, movedClip, { relOffset: 0 })],
              peaks: srcPeaks,
            };
            if (track.clips.length <= 1) clearTrackMedia(track, true);
            else {
              const idx = track.clips.findIndex((c) => c.id === clip.id);
              if (idx >= 0) track.clips.splice(idx, 1);
              syncLegacyClipProps(track);
            }
            state.mixer.selectedTrackKey = targetTrack.key;
            await seekMixerTo(movedClip.offset);
            await pasteCopiedClip();
            return;
          }
        }
        const nextDur = getMasterDuration();
        if (nextDur > 0) {
          if ($("seek-bar")) $("seek-bar").max = String(nextDur);
          if ($("time-total")) $("time-total").textContent = formatTimeDaw(nextDur);
          buildDawRuler(nextDur);
        }
        const touchedTracks = new Set(groupRefs.map((g) => g.track));
        if (Math.abs(nextDur - prevDur) > 0.05) {
          refreshAllTrackWaveforms();
        } else {
          touchedTracks.forEach((tr2) => renderTrackClips(tr2));
        }
        if (state.mixer.playing) syncTracksToGlobalTime(getCurrentMixerTime(), true);
        saveDawStateToServer(true);
      } else {
        const r = layer.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (clientX - r.left) / (r.width || 1)));
        seekMixerTo(ratio * getTimelineViewDuration());
      }
    };
    el.addEventListener("pointerup", endClipDrag);
    el.addEventListener("pointercancel", endClipDrag);

    // Trim Left / Right per clip (zoom-accurate + snap unless Alt + live readout)
    const wireClipTrim = (handle, side) => {
      let td = null;
      let rafPending = false;
      handle.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        selectDawClip(track, clip);
        const cb = getClipBounds(track, clip);
        if (cb.rawDur <= 0) return;
        if (typeof pushTimelineUndo === "function") pushTimelineUndo("Aparar clipe (Trim)");
        td = {
          id: e.pointerId, startX: e.clientX,
          layerW: Math.max(100, layer.getBoundingClientRect().width || layer.clientWidth || 600),
          dur: Math.max(1, getTimelineViewDuration()),
          origStart: cb.trimStart, origEnd: cb.effEnd, origOff: cb.startOnTimeline, rawDur: cb.rawDur,
        };
        handle.classList.add("is-trimming");
        el.classList.add("is-trimming");
        handle.setPointerCapture?.(e.pointerId);
      });
      handle.addEventListener("pointermove", (e) => {
        if (!td || e.pointerId !== td.id) return;
        const dSec = ((e.clientX - td.startX) / td.layerW) * td.dur;
        if (side === "left") {
          const candOff = snapTimeToGrid(Math.max(0, td.origOff + dSec), e.altKey);
          const snappedDelta = candOff - td.origOff;
          const nextTrim = Math.max(0, Math.min(td.origEnd - 0.12, td.origStart + snappedDelta));
          clip.trimStart = Math.round(nextTrim * 1000) / 1000;
          clip.offset = Math.max(0, Math.round((td.origOff + (nextTrim - td.origStart)) * 1000) / 1000);
        } else {
          const candTimelineEnd = snapTimeToGrid(Math.max(td.origOff + 0.12, td.origOff + (td.origEnd - td.origStart) + dSec), e.altKey);
          const nextEnd = Math.max(td.origStart + 0.12, Math.min(td.rawDur, td.origStart + (candTimelineEnd - td.origOff)));
          clip.trimEnd = Math.round(nextEnd * 1000) / 1000;
        }
        const nb = getClipBounds(track, clip);
        el.style.left = `${Math.max(0, Math.min(99, (nb.startOnTimeline / td.dur) * 100)).toFixed(3)}%`;
        el.style.width = `${Math.max(0.6, (nb.clipDur / td.dur) * 100).toFixed(3)}%`;
        if (track.offsetBadgeEl) {
          track.offsetBadgeEl.textContent = side === "left"
            ? `Início ${nb.trimStart.toFixed(2)}s • ${nb.clipDur.toFixed(2)}s`
            : `Fim ${nb.effEnd.toFixed(2)}s • ${nb.clipDur.toFixed(2)}s`;
          track.offsetBadgeEl.classList.remove("hidden");
        }
        if (track.peaks?.length && !rafPending) {
          rafPending = true;
          requestAnimationFrame(() => {
            rafPending = false;
            const b2 = getClipBounds(track, clip);
            drawOrganicWaveform(wave, track.peaks, track.color, b2.rawDur, b2.trimStart, b2.effEnd, clip.gain, clip.fadeIn || 0, clip.fadeOut || 0);
          });
        }
        syncLegacyClipProps(track);
      });
      const endT = (e) => {
        if (!td || (e && e.pointerId !== td.id)) return;
        const prevDur = td.dur;
        td = null;
        handle.classList.remove("is-trimming");
        el.classList.remove("is-trimming");
        if (track.offsetBadgeEl) track.offsetBadgeEl.classList.add("hidden");
        const nextDur = getTimelineViewDuration();
        if (Math.abs(nextDur - prevDur) > 0.05) {
          buildDawRuler(getMasterDuration());
          refreshAllTrackWaveforms();
        } else {
          renderTrackClips(track);
        }
        if (state.mixer.playing) syncTracksToGlobalTime(getCurrentMixerTime(), true);
        saveDawStateToServer(true);
      };
      handle.addEventListener("pointerup", endT);
      handle.addEventListener("pointercancel", endT);
    };
    wireClipTrim(trimL, "left");
    wireClipTrim(trimR, "right");

    // Right-click menu on individual clip
    el.addEventListener("contextmenu", (e) => {
      e.preventDefault(); e.stopPropagation();
      if (!_dawSelection || !_dawSelection.has(track.key, clip.id)) selectDawClip(track, clip);
      openContextMenu(e.clientX, e.clientY, [
        { icon: "✂", label: "Cortar clipe na agulha (S)", primary: true, onClick: () => splitSelectedTrackAtPlayhead(track) },
        { icon: "✁", label: "Recortar clipe(s) (Ctrl+X)", onClick: () => cutSelectedClip() },
        { icon: "⧉", label: "Copiar clipe(s) (Ctrl+C)", onClick: () => copySelectedClip() },
        { icon: "📋", label: "Colar na agulha (Ctrl+V)", onClick: () => pasteCopiedClip() },
        { icon: "⊕", label: "Duplicar clipe(s) (Ctrl+D)", onClick: () => duplicateSelectedClip() },
        { icon: clip.muted ? "🔊" : "🔇", label: clip.muted ? "Ativar som deste clipe" : "Silenciar este clipe", onClick: () => { if (typeof pushTimelineUndo === "function") pushTimelineUndo("Silenciar clipe"); clip.muted = !clip.muted; renderTrackClips(track); applyMixerVolumes(); saveDawStateToServer(true); } },
        { icon: "↺", label: "Restaurar Trim e Fades", onClick: () => { if (typeof pushTimelineUndo === "function") pushTimelineUndo("Restaurar Trim/Fades"); clip.trimStart = 0; clip.trimEnd = null; clip.fadeIn = 0; clip.fadeOut = 0; syncLegacyClipProps(track); renderTrackClips(track); saveDawStateToServer(true); } },
        { sep: true },
        { icon: "×", label: clips.length > 1 ? "Excluir selecionado(s) (Del)" : "Remover mídia desta faixa (Del)", danger: true, onClick: () => deleteSelectedClip() },
      ]);
    });

    layer.appendChild(el);
    if (track.peaks?.length) {
      const drawArgs = {
        startSec: b.startOnTimeline,
        endSec: b.startOnTimeline + clipDur,
        rawDur: b.rawDur,
        trimStart: b.trimStart,
        effEnd: b.effEnd,
        gain: clip.gain,
        fadeIn: clip.fadeIn || 0,
        fadeOut: clip.fadeOut || 0,
      };
      wave._drawArgs = drawArgs;
      const inWin = trackNearY && (!_dawTimeline || _dawTimeline.isClipInWindow(drawArgs.startSec, drawArgs.endSec, visWin));
      if (inWin) {
        wave.dataset.dirty = "0";
        requestAnimationFrame(() => drawOrganicWaveform(wave, track.peaks, track.color, drawArgs.rawDur, drawArgs.trimStart, drawArgs.effEnd, drawArgs.gain, drawArgs.fadeIn, drawArgs.fadeOut));
      } else {
        wave.dataset.dirty = "1";
      }
    }
  });

  // Render visual X-curve overlays for auto-crossfades
  for (const cf of crossfades) {
    const ov = document.createElement("div");
    ov.className = "clip-crossfade-overlay";
    ov.style.left = `${Math.max(0, (cf.trackOverlapStart / dur) * 100).toFixed(3)}%`;
    ov.style.width = `${Math.max(0.25, (cf.duration / dur) * 100).toFixed(3)}%`;
    ov.title = `Crossfade automático (${cf.duration.toFixed(2)}s)`;
    ov.innerHTML = `<svg viewBox="0 0 100 100" preserveAspectRatio="none"><line x1="0" y1="0" x2="100" y2="100" stroke="rgba(255,255,255,0.75)" stroke-width="2"/><line x1="0" y1="100" x2="100" y2="0" stroke="rgba(255,255,255,0.75)" stroke-width="2"/></svg>`;
    layer.appendChild(ov);
  }
}

function drawWaveform(track, progressRatio = 0, force = false) {
  if (track.clipsLayerEl) {
    if (force) renderTrackClips(track);
    return;
  }
  const canvas = track.canvas;
  if (!canvas || !track.peaks || !track.peaks.length) return;
  const { rawDur, trimStart, effEnd } = getTrackClipBounds(track);
  drawOrganicWaveform(canvas, track.peaks, track.color, rawDur, trimStart, effEnd, 1.0);
}

async function loadTrackPeaks(folder, track) {
  if (track.empty || !track.filename) return;
  try {
    const data = await apiJson(`/api/files/stem-peaks/${encodeSegment(folder)}/${encodeSegment(track.filename)}`);
    if (data && Array.isArray(data.peaks) && data.peaks.length) {
      track.peaks = data.peaks;
      if (track.clipsLayerEl) {
        renderTrackClips(track);
      } else {
        syncWaveformCanvasSize(track);
        const dur = getMasterDuration();
        const cur = getCurrentMixerTime();
        drawWaveform(track, dur > 0 ? cur / dur : 0, true);
      }
    }
  } catch {
    // waveform is optional
  }
}

function stopMixerAudio() {
  state.mixer.playing = false;
  if (_dawTransport) {
    state.mixer.currentTime = _dawTransport.pause();
  }
  if (_dawPlayback) {
    _dawPlayback.stopAll(state.mixer.audioCtx, 0.004);
  }
  if (state.mixer.rafId) {
    cancelAnimationFrame(state.mixer.rafId);
    state.mixer.rafId = null;
  }
  // Micro-fade master bus before pausing legacy <audio> tracks to avoid cut clicks
  const hasLegacyPlaying = state.mixer.tracks.some((t) => !t._usingBuffer && t.audio && !t.audio.paused);
  if (hasLegacyPlaying && state.mixer.masterGain) smoothParam(state.mixer.masterGain.gain, 0.0001, 0.004);
  for (const t of state.mixer.tracks) {
    t._usingBuffer = false;
    if (t.audio) {
      try { t.audio.pause(); } catch {}
    }
  }
  if (hasLegacyPlaying && state.mixer.masterGain) {
    setTimeout(() => {
      if (!state.mixer.playing && state.mixer.masterGain) smoothParam(state.mixer.masterGain.gain, 1.0, 0.01);
    }, 30);
  }
  window.MusiqueStudioPro?.onPlaybackStop?.();
  if ($("btn-play-pause")) $("btn-play-pause").innerHTML = SP_ICON_PLAY;
  if ($("daw-playing-dot")) $("daw-playing-dot").classList.add("hidden");
  if ($("master-vu-l")) $("master-vu-l").style.width = "0%";
  if ($("master-vu-r")) $("master-vu-r").style.width = "0%";
  if ($("reaper-master-vu")) $("reaper-master-vu").style.height = "0%";
}

function closePitchPreview() {
  const wrap = $("pitch-preview-wrap");
  const audio = $("pitch-preview-audio");
  if (audio) {
    audio.pause();
    audio.src = "";
  }
  if (state.mixer.pitchPreviewUrl) {
    URL.revokeObjectURL(state.mixer.pitchPreviewUrl);
    state.mixer.pitchPreviewUrl = null;
  }
  if (wrap) wrap.classList.add("hidden");
}

function renderDawLoopRegion() {
  const ruler = $("daw-ruler");
  if (ruler) ruler.querySelectorAll(".daw-loop-region").forEach((el) => el.remove());
  const tracksWrap = document.querySelector(".daw-tracks-wrap");
  if (tracksWrap) tracksWrap.querySelectorAll(".daw-loop-lane-tint").forEach((el) => el.remove());
  const a = state.mixer.loopA;
  const b = state.mixer.loopB;
  if (a === null || b === null || b <= a + 0.05) return;
  const dur = Math.max(0.1, getTimelineViewDuration());
  const leftPct = Math.max(0, Math.min(100, (a / dur) * 100));
  const widthPct = Math.max(0.4, Math.min(100 - leftPct, ((b - a) / dur) * 100));

  if (ruler) {
    const reg = document.createElement("div");
    reg.className = "daw-loop-region";
    reg.style.left = `${leftPct.toFixed(3)}%`;
    reg.style.width = `${widthPct.toFixed(3)}%`;
    reg.title = `Loop ${formatTimeDaw(a)} → ${formatTimeDaw(b)} (Arraste para mover • Bordas ajustam • Duplo clique limpa)`;

    const hL = document.createElement("div");
    hL.className = "daw-loop-handle daw-loop-handle-l";
    const hR = document.createElement("div");
    hR.className = "daw-loop-handle daw-loop-handle-r";
    reg.append(hL, hR);

    const startLoopDrag = (e, mode) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const origA = state.mixer.loopA;
      const origB = state.mixer.loopB;
      const lane = getTimelineLaneRect();
      const viewDur = Math.max(0.1, getTimelineViewDuration());
      const startX = e.clientX;
      const capEl = mode === "left" ? hL : (mode === "right" ? hR : reg);
      let pushed = false;
      capEl.setPointerCapture?.(e.pointerId);
      const onMove = (ev) => {
        if (ev.pointerId !== e.pointerId) return;
        const dSec = ((ev.clientX - startX) / Math.max(1, lane.width)) * viewDur;
        if (!pushed && Math.abs(ev.clientX - startX) > 3) {
          pushed = true;
          if (typeof pushTimelineUndo === "function") pushTimelineUndo("Ajustar loop");
        }
        const span = origB - origA;
        if (mode === "move") {
          const nextA = Math.max(0, Math.min(viewDur - span, snapTimeToGrid(origA + dSec, ev.altKey)));
          state.mixer.loopA = Math.round(nextA * 1000) / 1000;
          state.mixer.loopB = Math.round((nextA + span) * 1000) / 1000;
        } else if (mode === "left") {
          const nextA = Math.max(0, Math.min(origB - 0.2, snapTimeToGrid(origA + dSec, ev.altKey)));
          state.mixer.loopA = Math.round(nextA * 1000) / 1000;
        } else {
          const nextB = Math.max(origA + 0.2, Math.min(viewDur, snapTimeToGrid(origB + dSec, ev.altKey)));
          state.mixer.loopB = Math.round(nextB * 1000) / 1000;
        }
        updateLoopButtons();
      };
      const onEnd = (ev) => {
        if (ev && ev.pointerId !== e.pointerId) return;
        capEl.removeEventListener("pointermove", onMove);
        capEl.removeEventListener("pointerup", onEnd);
        capEl.removeEventListener("pointercancel", onEnd);
        if (pushed) saveDawStateToServer(true);
      };
      capEl.addEventListener("pointermove", onMove);
      capEl.addEventListener("pointerup", onEnd);
      capEl.addEventListener("pointercancel", onEnd);
    };

    reg.addEventListener("pointerdown", (e) => {
      if (e.target === hL || e.target === hR) return;
      startLoopDrag(e, "move");
    });
    hL.addEventListener("pointerdown", (e) => startLoopDrag(e, "left"));
    hR.addEventListener("pointerdown", (e) => startLoopDrag(e, "right"));
    reg.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      if (typeof pushTimelineUndo === "function") pushTimelineUndo("Limpar loop");
      clearLoop();
    });
    ruler.appendChild(reg);
  }

  if (tracksWrap && window.innerWidth > 640) {
    const lane = getTimelineLaneRect();
    const tint = document.createElement("div");
    tint.className = "daw-loop-lane-tint";
    tint.style.left = `${(lane.left + lane.width * (leftPct / 100)).toFixed(2)}px`;
    tint.style.width = `${(lane.width * (widthPct / 100)).toFixed(2)}px`;
    tracksWrap.appendChild(tint);
  }
}

function updateLoopButtons() {
  const btnA = $("btn-loop-a");
  const btnB = $("btn-loop-b");
  const btnClear = $("btn-loop-clear");
  if (btnA && btnB && btnClear) {
    const hasA = state.mixer.loopA !== null;
    const hasB = state.mixer.loopB !== null;
    btnA.textContent = hasA ? `A ${formatTime(state.mixer.loopA)}` : "A";
    btnB.textContent = hasB ? `B ${formatTime(state.mixer.loopB)}` : "B";
    btnA.classList.toggle("loop-active", hasA);
    btnB.classList.toggle("loop-active", hasB);
    btnClear.classList.toggle("hidden", !hasA && !hasB);
  }
  syncTransportLoop();
  renderDawLoopRegion();
}

function clearLoop() {
  state.mixer.loopA = null;
  state.mixer.loopB = null;
  updateLoopButtons();
  syncTransportLoop();
}

const EQ_BANDS = [
  { freq: 60, type: "lowshelf", q: 0.7 },
  { freq: 250, type: "peaking", q: 1.1 },
  { freq: 1000, type: "peaking", q: 1.1 },
  { freq: 4000, type: "peaking", q: 1.2 },
  { freq: 12000, type: "highshelf", q: 0.7 },
];

/* ---------- Instant Phase-Aligned WSOLA Stereo Pitch Shifter (0 ms, Worklet + Fallback) ---------- */
function createWsolaEngine() {
  const GRAIN = 2048;
  const HOP = 1024; // 50% overlap -> Hann(k) + Hann(k+HOP) === 1.0 exactly
  const BUF = 16384;
  const MASK = BUF - 1;
  const SEARCH = 160;
  const CORR_LEN = 256;

  const inL = new Float32Array(BUF);
  const inR = new Float32Array(BUF);
  const inM = new Float32Array(BUF);
  const hann = new Float32Array(GRAIN);
  for (let i = 0; i < GRAIN; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / GRAIN));
  }

  let writePos = 0;
  let ratio = 1.0;
  let targetRatio = 1.0;
  let aStart = 0;
  let bStart = 0;
  let aPhase = 0;
  let bPhase = HOP;
  let initialized = false;

  function findBestStart(nomStart, refPos) {
    const minStart = writePos - BUF + CORR_LEN + 64;
    const maxStart = writePos - Math.ceil(GRAIN * ratio) - 16;
    let center = Math.floor(nomStart);
    if (center < minStart) center = minStart;
    if (center > maxStart) center = maxStart;

    let bestPos = center;
    let bestCorr = -1e30;
    const refBase = Math.floor(refPos);
    for (let d = -SEARCH; d <= SEARCH; d += 4) {
      const cand = center + d;
      if (cand < minStart || cand > maxStart) continue;
      let corr = 0;
      for (let j = 0; j < CORR_LEN; j += 4) {
        corr += inM[(refBase + j) & MASK] * inM[(cand + j) & MASK];
      }
      if (corr > bestCorr) {
        bestCorr = corr;
        bestPos = cand;
      }
    }
    return bestPos;
  }

  return {
    setSemitones(st) {
      const s = Math.max(-12, Math.min(12, Number(st) || 0));
      targetRatio = Math.abs(s) < 0.05 ? 1.0 : Math.pow(2, s / 12);
    },
    process(srcL, srcR, outL, outR) {
      const n = outL.length;
      // Smooth ratio changes to avoid zipper clicks
      ratio += (targetRatio - ratio) * 0.25;
      if (Math.abs(targetRatio - ratio) < 0.0005) ratio = targetRatio;
      const bypass = Math.abs(ratio - 1.0) < 0.002 && Math.abs(targetRatio - 1.0) < 0.002;

      for (let i = 0; i < n; i++) {
        const xL = srcL ? srcL[i] : 0;
        const xR = srcR ? srcR[i] : xL;
        const wIdx = writePos & MASK;
        inL[wIdx] = xL;
        inR[wIdx] = xR;
        inM[wIdx] = 0.5 * (xL + xR);
        writePos++;

        if (bypass) {
          outL[i] = xL;
          outR[i] = xR;
          aPhase = 0;
          bPhase = HOP;
          initialized = false;
          continue;
        }

        const safeOffset = Math.max(GRAIN + 512, Math.ceil(GRAIN * ratio) + 512);
        if (!initialized) {
          if (writePos < safeOffset + SEARCH + 64) {
            outL[i] = xL;
            outR[i] = xR;
            continue;
          }
          aStart = writePos - safeOffset;
          bStart = aStart;
          aPhase = 0;
          bPhase = HOP;
          initialized = true;
        }

        if (aPhase === 0) {
          const nom = writePos - safeOffset;
          const refPos = bStart + bPhase * ratio;
          aStart = findBestStart(nom, refPos);
        }
        if (bPhase === 0) {
          const nom = writePos - safeOffset;
          const refPos = aStart + aPhase * ratio;
          bStart = findBestStart(nom, refPos);
        }

        const wA = hann[aPhase];
        const pA = aStart + aPhase * ratio;
        const iA = Math.floor(pA);
        const fA = pA - iA;
        const a0 = iA & MASK;
        const a1 = (iA + 1) & MASK;
        const sAL = inL[a0] + (inL[a1] - inL[a0]) * fA;
        const sAR = inR[a0] + (inR[a1] - inR[a0]) * fA;

        const wB = hann[bPhase];
        const pB = bStart + bPhase * ratio;
        const iB = Math.floor(pB);
        const fB = pB - iB;
        const b0 = iB & MASK;
        const b1 = (iB + 1) & MASK;
        const sBL = inL[b0] + (inL[b1] - inL[b0]) * fB;
        const sBR = inR[b0] + (inR[b1] - inR[b0]) * fB;

        outL[i] = sAL * wA + sBL * wB;
        outR[i] = sAR * wA + sBR * wB;

        aPhase++;
        if (aPhase >= GRAIN) aPhase = 0;
        bPhase++;
        if (bPhase >= GRAIN) bPhase = 0;
      }
    },
  };
}

function createRealtimePitchShifter(ctx) {
  const input = ctx.createGain();
  const output = ctx.createGain();
  let curSt = 0;
  let activeNode = null;
  let fallbackEng = null;
  let workletPort = null;

  const useScriptProcessor = () => {
    if (typeof ctx.createScriptProcessor !== "function") {
      input.connect(output);
      return;
    }
    fallbackEng = createWsolaEngine();
    fallbackEng.setSemitones(curSt);
    const sp = ctx.createScriptProcessor(2048, 2, 2);
    sp.onaudioprocess = (ev) => {
      const iBuf = ev.inputBuffer;
      const oBuf = ev.outputBuffer;
      const sL = iBuf.getChannelData(0);
      const sR = iBuf.numberOfChannels > 1 ? iBuf.getChannelData(1) : sL;
      const dL = oBuf.getChannelData(0);
      const dR = oBuf.numberOfChannels > 1 ? oBuf.getChannelData(1) : dL;
      fallbackEng.process(sL, sR, dL, dR);
    };
    input.connect(sp);
    sp.connect(output);
    activeNode = sp;
  };

  if (ctx.audioWorklet && typeof AudioWorkletNode === "function" && typeof Blob === "function") {
    try {
      const procSrc = `
        const createWsolaEngine = ${createWsolaEngine.toString()};
        class MusiqueWsolaProcessor extends AudioWorkletProcessor {
          constructor() {
            super();
            this.eng = createWsolaEngine();
            this.port.onmessage = (e) => {
              if (e.data && typeof e.data.semitones === "number") {
                this.eng.setSemitones(e.data.semitones);
              }
            };
          }
          process(inputs, outputs) {
            const inp = inputs[0];
            const out = outputs[0];
            if (!out || !out[0]) return true;
            const oL = out[0];
            const oR = out[1] || oL;
            const sL = inp && inp[0] ? inp[0] : null;
            const sR = inp && inp[1] ? inp[1] : sL;
            if (!sL) {
              oL.fill(0);
              if (oR !== oL) oR.fill(0);
              return true;
            }
            this.eng.process(sL, sR, oL, oR);
            return true;
          }
        }
        registerProcessor("musique-wsola", MusiqueWsolaProcessor);
      `;
      const blobUrl = URL.createObjectURL(new Blob([procSrc], { type: "application/javascript" }));
      // Temporary passthrough until worklet module resolves
      input.connect(output);
      ctx.audioWorklet
        .addModule(blobUrl)
        .then(() => {
          URL.revokeObjectURL(blobUrl);
          try { input.disconnect(output); } catch {}
          const node = new AudioWorkletNode(ctx, "musique-wsola", {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [2],
          });
          workletPort = node.port;
          workletPort.postMessage({ semitones: curSt });
          input.connect(node);
          node.connect(output);
          activeNode = node;
        })
        .catch(() => {
          URL.revokeObjectURL(blobUrl);
          try { input.disconnect(output); } catch {}
          useScriptProcessor();
        });
    } catch {
      useScriptProcessor();
    }
  } else {
    useScriptProcessor();
  }

  return {
    input,
    output,
    setSemitones(st) {
      curSt = Math.max(-12, Math.min(12, Number(st) || 0));
      if (workletPort) workletPort.postMessage({ semitones: curSt });
      if (fallbackEng) fallbackEng.setSemitones(curSt);
    },
    get activeNode() { return activeNode; },
  };
}

function updatePitchBypassRouting(semitones) {
  const st = Math.round(Number(semitones) || 0);
  const lastEq = state.mixer.eqNodes?.[state.mixer.eqNodes.length - 1];
  const ps = state.mixer.pitchShifter;
  const mg = state.mixer.masterGain;
  if (!lastEq || !ps || !mg) return;
  try { lastEq.disconnect(mg); } catch {}
  try { lastEq.disconnect(ps.input); } catch {}
  try { ps.output.disconnect(mg); } catch {}
  if (st === 0) {
    lastEq.connect(mg);
    state.mixer._pitchBypassed = true;
  } else {
    lastEq.connect(ps.input);
    ps.output.connect(mg);
    state.mixer._pitchBypassed = false;
  }
}

function ensureMasterBus() {
  const ctx = ensureAudioContext();
  if (!ctx) return null;
  if (state.mixer.masterInput) return state.mixer.masterInput;
  const masterInput = ctx.createGain();
  const eqNodes = EQ_BANDS.map((band, i) => {
    const f = ctx.createBiquadFilter();
    f.type = band.type;
    f.frequency.value = band.freq;
    if (band.type === "peaking") f.Q.value = band.q;
    f.gain.value = state.mixer.eqEnabled ? (state.mixer.eqGains[i] || 0) : 0;
    return f;
  });
  const pitchShifter = createRealtimePitchShifter(ctx);
  pitchShifter.setSemitones(state.mixer.pitch || 0);
  const masterGain = ctx.createGain();
  masterGain.gain.value = 1.0;

  let prev = masterInput;
  for (const node of eqNodes) {
    prev.connect(node);
    prev = node;
  }
  masterGain.connect(ctx.destination);

  let analyserL = null;
  let analyserR = null;
  if (typeof ctx.createChannelSplitter === "function") {
    const splitter = ctx.createChannelSplitter(2);
    analyserL = ctx.createAnalyser();
    analyserR = ctx.createAnalyser();
    analyserL.fftSize = 256;
    analyserR.fftSize = 256;
    masterGain.connect(splitter);
    splitter.connect(analyserL, 0);
    splitter.connect(analyserR, 1);
  }

  state.mixer.masterInput = masterInput;
  state.mixer.eqNodes = eqNodes;
  state.mixer.pitchShifter = pitchShifter;
  state.mixer.masterGain = masterGain;
  state.mixer.masterAnalyserL = analyserL;
  state.mixer.masterAnalyserR = analyserR;
  updatePitchBypassRouting(state.mixer.pitch || 0);
  return masterInput;
}

function applyEqSettings() {
  const enabled = state.mixer.eqEnabled;
  state.mixer.eqNodes.forEach((node, i) => {
    if (node && node.gain) {
      smoothParam(node.gain, enabled ? (state.mixer.eqGains[i] || 0) : 0, 0.015);
    }
  });
  document.querySelectorAll("[data-eq-val]").forEach((el) => {
    const i = Number(el.dataset.eqVal);
    const g = state.mixer.eqGains[i] || 0;
    el.textContent = `${g > 0 ? "+" : ""}${g.toFixed(1)} dB`;
  });
  document.querySelectorAll(".eq-slider").forEach((sl) => {
    const i = Number(sl.dataset.eqBand);
    sl.value = String(state.mixer.eqGains[i] || 0);
    syncRangeFill(sl);
  });
  const bypassBtn = $("btn-eq-bypass");
  if (bypassBtn) {
    bypassBtn.title = enabled ? "EQ Master Ativo (clique para bypass)" : "EQ Master em Bypass (clique para ativar)";
    bypassBtn.classList.toggle("is-active", enabled);
  }
  const led = $("eq-led");
  if (led) led.classList.toggle("bypassed", !enabled);
  drawEqCurve();
}

function drawEqCurve() {
  const canvas = $("eq-curve-canvas");
  if (!canvas) return;
  const ctx2d = canvas.getContext("2d");
  if (!ctx2d) return;
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(240, Math.floor(rect.width || 800));
  const h = Math.max(96, Math.floor(rect.height || 124));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }

  ctx2d.clearRect(0, 0, w, h);
  ctx2d.fillStyle = "#07090b";
  ctx2d.fillRect(0, 0, w, h);

  const minF = 20;
  const maxF = 20000;
  const xForFreq = (f) => ((Math.log10(f) - Math.log10(minF)) / (Math.log10(maxF) - Math.log10(minF))) * w;
  const yForDb = (db) => h / 2 - (db / 15) * (h / 2 - 8);

  ctx2d.strokeStyle = "rgba(255,255,255,0.07)";
  ctx2d.lineWidth = 1;
  for (const db of [-12, -6, 0, 6, 12]) {
    const y = yForDb(db);
    ctx2d.beginPath();
    ctx2d.moveTo(0, y);
    ctx2d.lineTo(w, y);
    ctx2d.stroke();
  }
  ctx2d.fillStyle = "rgba(255,255,255,0.34)";
  ctx2d.font = "10px ui-monospace, monospace";
  for (const f of [60, 250, 1000, 4000, 12000]) {
    const x = xForFreq(f);
    ctx2d.beginPath();
    ctx2d.moveTo(x, 0);
    ctx2d.lineTo(x, h);
    ctx2d.stroke();
    ctx2d.fillText(f >= 1000 ? `${f / 1000}k` : `${f}`, Math.min(w - 22, x + 3), h - 5);
  }

  ctx2d.strokeStyle = "rgba(255,255,255,0.16)";
  ctx2d.beginPath();
  ctx2d.moveTo(0, yForDb(0));
  ctx2d.lineTo(w, yForDb(0));
  ctx2d.stroke();

  const nPts = 120;
  const freqs = new Float32Array(nPts);
  for (let i = 0; i < nPts; i++) {
    freqs[i] = minF * Math.pow(maxF / minF, i / (nPts - 1));
  }
  const totalDb = new Float32Array(nPts);

  if (state.mixer.eqEnabled) {
    if (state.mixer.eqNodes.length === 5) {
      const mag = new Float32Array(nPts);
      const ph = new Float32Array(nPts);
      for (const node of state.mixer.eqNodes) {
        node.getFrequencyResponse(freqs, mag, ph);
        for (let i = 0; i < nPts; i++) {
          totalDb[i] += 20 * Math.log10(Math.max(1e-5, mag[i]));
        }
      }
    } else {
      for (let i = 0; i < nPts; i++) {
        const lf = Math.log10(freqs[i]);
        let sum = 0;
        EQ_BANDS.forEach((b, bi) => {
          const lb = Math.log10(b.freq);
          const dist = Math.abs(lf - lb);
          sum += (state.mixer.eqGains[bi] || 0) * Math.exp(-(dist * dist) / 0.14);
        });
        totalDb[i] = sum;
      }
    }
  }

  const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#e89c4f";
  ctx2d.beginPath();
  for (let i = 0; i < nPts; i++) {
    const x = (i / (nPts - 1)) * w;
    const y = Math.max(4, Math.min(h - 4, yForDb(totalDb[i])));
    if (i === 0) ctx2d.moveTo(x, y);
    else ctx2d.lineTo(x, y);
  }
  ctx2d.strokeStyle = state.mixer.eqEnabled ? accent : "rgba(180,180,180,0.45)";
  ctx2d.lineWidth = 2.5;
  ctx2d.stroke();

  ctx2d.lineTo(w, yForDb(0));
  ctx2d.lineTo(0, yForDb(0));
  ctx2d.closePath();
  ctx2d.fillStyle = state.mixer.eqEnabled ? "rgba(232,156,79,0.16)" : "rgba(255,255,255,0.05)";
  ctx2d.fill();

  EQ_BANDS.forEach((b, bi) => {
    const x = xForFreq(b.freq);
    const g = state.mixer.eqEnabled ? (state.mixer.eqGains[bi] || 0) : 0;
    const y = yForDb(g);
    ctx2d.beginPath();
    ctx2d.arc(x, y, 4.5, 0, Math.PI * 2);
    ctx2d.fillStyle = state.mixer.eqEnabled ? "#fff7ed" : "#777";
    ctx2d.fill();
    ctx2d.strokeStyle = state.mixer.eqEnabled ? accent : "#555";
    ctx2d.lineWidth = 2;
    ctx2d.stroke();
  });
}

/* ==================== SERVIDOR COMPARTILHADO (COMUNIDADE) ==================== */
function getCommunityAuthor() {
  const raw = ($("community-author")?.value || "").trim();
  if (raw) return raw.slice(0, 40);
  try {
    return (localStorage.getItem("musique_author") || "Anônimo").slice(0, 40);
  } catch {
    return "Anônimo";
  }
}

let activeInlineAudio = null;

function createMusiqueAudioPlayer(src) {
  const wrap = document.createElement("div");
  wrap.className = "musique-player";

  const audio = document.createElement("audio");
  audio.preload = "none";
  audio.src = src;

  const playBtn = document.createElement("button");
  playBtn.type = "button";
  playBtn.className = "mp-play-btn";
  playBtn.setAttribute("aria-label", "Tocar / Pausar");
  playBtn.innerHTML = "&#9654;";

  const seek = document.createElement("input");
  seek.type = "range";
  seek.className = "mp-seek";
  seek.min = "0";
  seek.max = "100";
  seek.step = "0.1";
  seek.value = "0";
  seek.setAttribute("aria-label", "Posição da música");

  const timeEl = document.createElement("span");
  timeEl.className = "mp-time";
  timeEl.textContent = "0:00 / 0:00";

  const syncTime = () => {
    const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
    const cur = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    if (dur > 0) {
      seek.max = String(dur);
      seek.value = String(cur);
    }
    syncRangeFill(seek);
    timeEl.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
  };

  playBtn.addEventListener("click", () => {
    if (audio.paused) {
      if (activeInlineAudio && activeInlineAudio !== audio) {
        activeInlineAudio.pause();
      }
      activeInlineAudio = audio;
      audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  });

  audio.addEventListener("play", () => {
    playBtn.innerHTML = "&#10074;&#10074;";
    playBtn.classList.add("is-playing");
  });
  audio.addEventListener("pause", () => {
    playBtn.innerHTML = "&#9654;";
    playBtn.classList.remove("is-playing");
  });
  audio.addEventListener("ended", () => {
    audio.currentTime = 0;
    syncTime();
  });
  audio.addEventListener("loadedmetadata", syncTime);
  audio.addEventListener("timeupdate", syncTime);

  seek.addEventListener("input", () => {
    const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
    if (dur > 0) {
      audio.currentTime = Number(seek.value);
    }
    syncRangeFill(seek);
    timeEl.textContent = `${formatTime(Number(seek.value))} / ${formatTime(dur)}`;
  });

  wrap.append(audio, playBtn, seek, timeEl);
  syncRangeFill(seek);
  return wrap;
}

function updateCommunitySyncButton(tracks) {
  const btn = $("btn-community-sync-new");
  if (!btn || communitySyncing) return;
  const list = Array.isArray(tracks) ? tracks : [];
  if (!list.length) {
    btn.disabled = true;
    btn.textContent = "Baixar só os novos";
    btn.classList.add("btn-primary");
    btn.classList.remove("btn-secondary");
    return;
  }
  const pending = list.filter((t) => !t.installed);
  if (pending.length === 0) {
    btn.disabled = true;
    btn.textContent = "Tudo no PC ✓";
    btn.classList.remove("btn-primary");
    btn.classList.add("btn-secondary");
  } else {
    btn.disabled = false;
    btn.textContent = `Baixar novos (${pending.length})`;
    btn.classList.add("btn-primary");
    btn.classList.remove("btn-secondary");
  }
}

async function openInstalledCommunityTrack(tr) {
  if (tr.kind === "stems_zip" && tr.installed_in === "stems") {
    let stem = (state.library.stems || []).find((s) => s.folder === tr.local_folder);
    if (!stem) {
      await loadLibrary();
      stem = (state.library.stems || []).find((s) => s.folder === tr.local_folder);
    }
    if (stem) {
      openMixer(stem);
    } else {
      showToast("Pasta local não encontrada. Atualizando lista...", "info");
      loadCommunity();
    }
  } else if (tr.kind === "stems_zip" && tr.installed_in === "downloads_folder") {
    openFolder("downloads", tr.local_folder);
  } else {
    openFolder("downloads", null, tr.local_filename);
  }
}

function formatCleanKeyLabel(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";
  s = s.replace(/RÃ©/g, "Ré").replace(/FÃ¡/g, "Fá").replace(/LÃ¡/g, "Lá").replace(/DÃ³/g, "Dó");
  // Keep compact cipher (e.g. "E Major" instead of "E Major (Mi Maior)")
  const parenIdx = s.indexOf("(");
  if (parenIdx > 0) s = s.slice(0, parenIdx).trim();
  return s;
}

async function loadCommunity() {
  const container = $("community-list");
  if (!container) return;
  const params = new URLSearchParams();
  if (state.communityFilter && state.communityFilter !== "all") params.set("kind", state.communityFilter);
  if (state.communitySearch && state.communitySearch.trim()) params.set("q", state.communitySearch.trim());
  try {
    const data = await apiJson(`/api/community/tracks?${params.toString()}`);
    const tracks = data.tracks || [];
    state.communityTracks = tracks;
    updateCommunitySyncButton(tracks);
    container.innerHTML = "";
    if (!tracks.length) {
      container.innerHTML = '<p class="empty-state">Nenhuma música compartilhada ainda.</p>';
      return;
    }
    for (const tr of tracks) {
      const card = document.createElement("div");
      card.className = "community-card";
      if (tr.installed) card.classList.add("is-installed");

      const head = document.createElement("div");
      head.className = "community-card-head-min";

      const title = document.createElement("div");
      title.className = "community-card-title";
      title.textContent = tr.title || "Sem título";

      const pills = document.createElement("div");
      pills.className = "community-card-pills";
      const kindPill = document.createElement("span");
      kindPill.className = "community-pill-tiny";
      kindPill.textContent = tr.kind === "stems_zip" ? "DAW" : "MP3";
      pills.appendChild(kindPill);
      if (tr.installed) {
        const okPill = document.createElement("span");
        okPill.className = "community-pill-tiny is-ok";
        okPill.textContent = "✓";
        okPill.title = tr.installed_in === "downloads_folder" ? "Na pasta de Downloads" : "Já instalado";
        pills.appendChild(okPill);
      }
      head.append(title, pills);

      const metaParts = [`por ${tr.shared_by || "Anônimo"}`];
      const cleanKey = formatCleanKeyLabel(tr.key_label);
      if (cleanKey) metaParts.push(cleanKey);
      if (tr.bpm) metaParts.push(`${Math.round(Number(tr.bpm))} BPM`);
      const meta = document.createElement("div");
      meta.className = "community-card-meta-min";
      meta.textContent = metaParts.join(" • ");

      card.append(head, meta);

      if (tr.kind === "mp3" && tr.public_url) {
        const listenBtn = document.createElement("button");
        listenBtn.type = "button";
        listenBtn.className = "btn btn-secondary btn-sm";
        listenBtn.innerHTML = "&#9654; Ouvir";
        listenBtn.addEventListener("click", () => {
          const mp3Tracks = tracks.filter((t) => t.kind === "mp3" && t.public_url);
          const queue = mp3Tracks.map((t) => ({
            src: t.public_url,
            title: t.title || "Música",
            subtitle: `Nuvem • por ${t.shared_by || "Comunidade"}`,
          }));
          const idx = mp3Tracks.findIndex((t) => t.id === tr.id);
          playInSpotifyBar(
            tr.public_url,
            tr.title || "Música",
            `Nuvem • por ${tr.shared_by || "Comunidade"}`,
            queue,
            idx >= 0 ? idx : 0
          );
        });
        card.appendChild(listenBtn);
      }

      const actions = document.createElement("div");
      actions.className = "lib-actions";
      const impBtn = document.createElement("button");
      impBtn.type = "button";
      const installedLabel =
        tr.kind === "stems_zip" && tr.installed_in === "stems"
          ? "Abrir na DAW"
          : tr.kind === "stems_zip" && tr.installed_in === "downloads_folder"
          ? "Abrir Pasta"
          : "Já no PC • Abrir";
      if (tr.installed) {
        impBtn.className = "btn btn-secondary btn-sm";
        impBtn.textContent = installedLabel;
        impBtn.addEventListener("click", () => openInstalledCommunityTrack(tr));
      } else {
        impBtn.className = "btn btn-primary btn-sm";
        impBtn.textContent = tr.kind === "stems_zip" ? "Baixar e Abrir na DAW" : "Baixar pro App";
        impBtn.addEventListener("click", () => importCommunityTrack(tr, impBtn));
      }

      const buildCommunityCtx = () => {
        const menu = [];
        if (tr.kind === "mp3" && tr.public_url) {
          menu.push({
            icon: "▶",
            label: "Ouvir no Player",
            primary: true,
            onClick: () => {
              const mp3Tracks = tracks.filter((t) => t.kind === "mp3" && t.public_url);
              const queue = mp3Tracks.map((t) => ({
                src: t.public_url,
                title: t.title || "Música",
                subtitle: `Nuvem • por ${t.shared_by || "Comunidade"}`,
              }));
              const idx = mp3Tracks.findIndex((t) => t.id === tr.id);
              playInSpotifyBar(tr.public_url, tr.title || "Música", `Nuvem • por ${tr.shared_by || "Comunidade"}`, queue, idx >= 0 ? idx : 0);
            },
          });
        }
        if (tr.installed) {
          menu.push({
            icon: "↗",
            label: installedLabel,
            onClick: () => openInstalledCommunityTrack(tr),
          });
        } else {
          menu.push({
            icon: "↓",
            label: tr.kind === "stems_zip" ? "Baixar e Abrir na DAW" : "Baixar pro App",
            onClick: () => importCommunityTrack(tr, impBtn),
          });
        }
        if (tr.public_url) {
          menu.push({
            icon: "↗",
            label: "Baixar Arquivo Direto",
            onClick: () => triggerFileDownload(tr.public_url, tr.title || ""),
          });
          menu.push({
            icon: "⧉",
            label: "Copiar Link",
            onClick: async () => {
              try {
                await navigator.clipboard.writeText(tr.public_url);
                showToast("Link copiado!");
              } catch {
                showToast("Não foi possível copiar o link.", "error");
              }
            },
          });
        }
        menu.push({
          icon: "ℹ",
          label: "Propriedades",
          onClick: () => openPropertiesModal({
            badge: tr.kind === "stems_zip" ? "SESSÃO NA NUVEM" : "ÁUDIO NA NUVEM",
            title: tr.title || "Sem título",
            rows: [
              ["Enviado por", tr.shared_by || "Anônimo"],
              ["Tipo", tr.kind === "stems_zip" ? `Sessão DAW (${MODE_SHORT[tr.stem_mode] || tr.stem_mode || "stems"})` : "MP3"],
              ["Status no PC", tr.installed ? `Instalado (${tr.local_folder || tr.local_filename})` : "Não instalado"],
              ["Tom", tr.key_label || "—"],
              ["BPM", tr.bpm ? `${Math.round(Number(tr.bpm))} BPM` : "—"],
              ["Tamanho", formatBytes(tr.size_bytes || 0)],
            ],
            path: tr.public_url || "",
          }),
        });
        menu.push({
          icon: "💬",
          label: "Comentários",
          onClick: () => openTrackComments(tr),
        });
        const canDelete = Boolean(
          state.auth.loggedIn &&
          state.auth.user &&
          (state.auth.user.role === "admin" || (tr.user_id && tr.user_id === state.auth.user.id))
        );
        if (canDelete) {
          menu.push({ sep: true });
          menu.push({
            icon: "×",
            label: "Excluir da Nuvem",
            danger: true,
            onClick: () => deleteCommunityTrack(tr, impBtn),
          });
        }
        return menu;
      };

      const commentBtn = document.createElement("button");
      commentBtn.type = "button";
      commentBtn.className = "btn btn-ghost btn-sm";
      commentBtn.textContent = "💬";
      commentBtn.title = "Comentários desta sessão";
      commentBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openTrackComments(tr);
      });

      const moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "btn btn-ghost btn-sm btn-more-dots";
      moreBtn.textContent = "⋯";
      moreBtn.title = "Mais opções (ou clique com o botão direito)";
      moreBtn.setAttribute("aria-label", `Mais opções para ${tr.title || "música"}`);
      moreBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const r = moreBtn.getBoundingClientRect();
        openContextMenu(r.right, r.bottom + 4, buildCommunityCtx());
      });

      card.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        openContextMenu(e.clientX, e.clientY, buildCommunityCtx());
      });

      actions.append(impBtn, commentBtn, moreBtn);
      card.appendChild(actions);

      container.appendChild(card);
    }
  } catch (err) {
    container.innerHTML = `<p class="empty-state">Erro ao carregar servidor: ${err.message}</p>`;
  }
}

/* ---------- Player Flutuante Estilo Spotify ---------- */
let spQueue = [];
let spIndex = -1;
const SP_ICON_PLAY = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8 5.14v13.72a1 1 0 0 0 1.5.86l11-6.86a1 1 0 0 0 0-1.72l-11-6.86A1 1 0 0 0 8 5.14Z"/></svg>';
const SP_ICON_PAUSE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><rect x="6" y="4.5" width="4.5" height="15" rx="1.2"/><rect x="13.5" y="4.5" width="4.5" height="15" rx="1.2"/></svg>';
const SP_ICON_VOL = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a9.9 9.9 0 0 1 0 14"/></svg>';
const SP_ICON_MUTE = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';

function updateSpNavState() {
  const hasMulti = spQueue.length > 1;
  if ($("sp-next")) $("sp-next").disabled = !hasMulti;
  if ($("sp-prev")) $("sp-prev").disabled = spQueue.length === 0;
}

function playInSpotifyBar(src, title, subtitle, queue = null, index = -1) {
  const bar = $("spotify-player");
  const audio = $("sp-audio");
  if (!bar || !audio) return;
  if (Array.isArray(queue) && queue.length) {
    spQueue = queue;
    spIndex = index >= 0 ? index : queue.findIndex((q) => q.src === src);
    if (spIndex < 0) spIndex = 0;
  } else if (queue === null) {
    spQueue = [{ src, title: title || "Música", subtitle: subtitle || "Musique" }];
    spIndex = 0;
  }
  if (state.mixer.playing) stopMixerAudio();
  if (ambient.playing) stopAmbient(false);
  if (activeInlineAudio && activeInlineAudio !== audio) activeInlineAudio.pause();
  activeInlineAudio = audio;
  const abs = new URL(src, window.location.href).href;
  if (audio.src !== abs) {
    audio.src = src;
  }
  if ($("sp-title")) $("sp-title").textContent = title || "Música";
  if ($("sp-sub")) $("sp-sub").textContent = subtitle || "Musique";
  if ($("sp-seek")) {
    $("sp-seek").value = "0";
    syncRangeFill($("sp-seek"));
  }
  if ($("sp-cur")) $("sp-cur").textContent = "0:00";
  if ($("sp-vol")) syncRangeFill($("sp-vol"));
  updateSpNavState();
  bar.classList.remove("hidden");
  document.body.classList.add("has-spotify-player");
  audio.play().catch(() => {});
}

async function requireCommunityAuthor() {
  let author = ($("community-author")?.value || "").trim();
  if (!author) {
    try { author = (localStorage.getItem("musique_author") || "").trim(); } catch { author = ""; }
  }
  if (author.length < 2 || ["anonimo", "anônimo"].includes(author.toLowerCase())) {
    const asked = await appPrompt("Digite seu apelido para compartilhar na Comunidade (obrigatório):", "", { title: "Seu apelido", placeholder: "Ex.: Gustavo", okText: "Continuar" });
    if (!asked || asked.trim().length < 2) {
      showToast("Defina um apelido válido para publicar na Comunidade.", "error");
      return null;
    }
    author = asked.trim().slice(0, 40);
    if ($("community-author")) $("community-author").value = author;
    try { localStorage.setItem("musique_author", author); } catch {}
  }
  return author;
}

async function deleteCommunityTrack(tr, btn) {
  if (!(await appConfirm(`Excluir "${tr.title}" do servidor compartilhado? Isso remove para todos os usuários.`, { title: "Excluir da Comunidade", okText: "Excluir" }))) return;
  const old = btn.textContent;
  btn.disabled = true;
  btn.textContent = "...";
  try {
    await apiJson(`/api/community/tracks/${encodeSegment(tr.id)}`, { method: "DELETE" });
    showToastCard({ title: "Removida da Nuvem", message: `"${tr.title}" foi excluída.`, type: "info", duration: 4000 });
    await loadCommunity();
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = old;
  }
}

function normalizeMidiNotes(raw) {
  if (!raw) return [];
  const arr = raw instanceof Set ? Array.from(raw) : (Array.isArray(raw) ? raw : []);
  const out = [];
  for (let i = 0; i < arr.length; i++) {
    const n = arr[i];
    if (n && typeof n === "object" && "midi" in n) {
      out.push({
        id: String(n.id || `n${Date.now().toString(36)}_${i}`),
        midi: Math.max(0, Math.min(127, Math.round(Number(n.midi) || 60))),
        start: Math.max(0, Math.round((Number(n.start) || 0) * 10000) / 10000),
        duration: Math.max(0.0625, Math.round((Number(n.duration) || 0.25) * 10000) / 10000),
        velocity: Math.max(0.05, Math.min(1, Number(n.velocity ?? 0.85))),
      });
    } else if (typeof n === "string" && n.includes(":")) {
      const [mStr, sStr] = n.split(":");
      const midi = Number(mStr);
      const step = Number(sStr);
      if (Number.isFinite(midi) && Number.isFinite(step)) {
        out.push({
          id: `lg_${midi}_${step}`,
          midi: Math.max(0, Math.min(127, Math.round(midi))),
          start: Math.max(0, Math.round(step * 0.25 * 10000) / 10000),
          duration: 0.25,
          velocity: 0.85,
        });
      }
    }
  }
  return out;
}

function snapTimeToGrid(sec, bypassAlt = false) {
  const clamped = Math.max(0, Math.min(600, Number(sec) || 0));
  if (_dawTimebase) {
    const snapped = _dawTimebase.snapSeconds(clamped, {
      enabled: Boolean(state.mixer.snapEnabled) && !bypassAlt,
      bpm: Math.max(40, Math.min(240, Number(state.mixer.targetBpm || 120))),
      timeSig: getDawTimeSig(),
      gridDiv: Number(state.mixer.gridDiv),
      gridOffset: Math.max(0, Number(state.mixer.gridOffset || 0)),
    });
    return Math.max(0, Math.min(600, Math.round(snapped * 1000) / 1000));
  }
  if (!state.mixer.snapEnabled || bypassAlt || !Number(state.mixer.gridDiv)) {
    return Math.round(clamped * 1000) / 1000;
  }
  const bpm = Math.max(40, Math.min(240, Number(state.mixer.targetBpm || 120)));
  const gridOff = Math.max(0, Number(state.mixer.gridOffset || 0));
  const stepSec = (60 / bpm) * Number(state.mixer.gridDiv);
  if (stepSec <= 0.005) return Math.round(clamped * 1000) / 1000;
  const rel = clamped - gridOff;
  const snapped = gridOff + Math.round(rel / stepSec) * stepSec;
  return Math.max(0, Math.min(600, Math.round(snapped * 1000) / 1000));
}

function collectCurrentDawState() {
  return {
    master: state.mixer.master ?? 1.0,
    speed: state.mixer.speed ?? 1.0,
    pitch: state.mixer.pitch ?? 0,
    eq_enabled: Boolean(state.mixer.eqEnabled),
    eq_gains: [...(state.mixer.eqGains || [0, 0, 0, 0, 0])],
    loopA: state.mixer.loopA,
    loopB: state.mixer.loopB,
    key_info: state.mixer.keyInfo || null,
    grid_offset: Math.max(0, Math.round(Number(state.mixer.gridOffset || 0) * 1000) / 1000),
    project_config: window.MusiqueStudioPro ? window.MusiqueStudioPro.getProjectConfig() : null,
    markers: [...(state.mixer.markers || [])],
    buses: Object.assign({}, getAuxBuses()),
    tracks: state.mixer.tracks.map((t) => ({
      key: t.key,
      kind: t.kind || (t.empty ? "empty" : "audio"),
      label: t.label || t.key,
      filename: (t.empty || t.kind === "midi" || t.kind === "drums") ? "" : (t.filename || ""),
      empty: Boolean(t.empty && t.kind !== "midi" && t.kind !== "drums"),
      offset: Math.max(0, Math.round((Number(t.offset || 0)) * 1000) / 1000),
      trim_start: Math.max(0, Math.round((Number(t.trimStart || 0)) * 1000) / 1000),
      trim_end: (t.trimEnd != null && Number(t.trimEnd) > Number(t.trimStart || 0) + 0.05) ? Math.round(Number(t.trimEnd) * 1000) / 1000 : null,
      clips: (!t.empty && t.kind !== "midi" && t.kind !== "drums") ? serializeTrackClips(t) : undefined,
      volume: t.volume,
      pan: t.pan || 0,
      muted: Boolean(t.muted),
      solo: Boolean(t.solo),
      sends: Object.assign({ bus_a: 0, bus_b: 0 }, t.sends || {}),
      eq: [...(t.eqGains || [0, 0, 0])],
      fx: Object.assign({ drive: 0, comp: 0, delay: 0, reverb: 0, filter: 1, chorus: 0 }, t.fx || {}),
      vst_chain: Array.isArray(t.vstChain) ? JSON.parse(JSON.stringify(t.vstChain)) : [],
      automation: t.automation ? JSON.parse(JSON.stringify(t.automation)) : undefined,
      instrument: t.instrument,
      octave: t.octave,
      bars: t.bars,
      loop_reps: t.loopReps,
      vsti_path: t.vstiPath || "",
      vst_state_key: t.vstStateKey || t.key || "",
      notes: t.kind === "midi" ? normalizeMidiNotes(t.notes) : undefined,
      pattern: t.kind === "drums" ? t.pattern : undefined,
      swing: t.kind === "drums" ? Number(t.swing || 0) : undefined,
    })),
  };
}

let pendingTrackUploadReplaceKey = "";

const DAW_RECOVERY_PREFIX = "musique_daw_recovery_";
let _dawDirtyTimer = null;
let _dawAutosaveInterval = null;

function markDawDirty() {
  if (!state.mixer.folder) return;
  state.mixer._dirty = true;
  clearTimeout(_dawDirtyTimer);
  const folderRef = state.mixer.folder;
  _dawDirtyTimer = setTimeout(() => {
    if (!state.mixer.folder || state.mixer.folder !== folderRef || !state.mixer._dirty) return;
    try {
      localStorage.setItem(`${DAW_RECOVERY_PREFIX}${folderRef}`, JSON.stringify({
        savedAt: Date.now(),
        folder: folderRef,
        daw_state: collectCurrentDawState(),
      }));
    } catch {}
  }, 1200);
}

function startDawAutosaveTimer() {
  stopDawAutosaveTimer();
  _dawAutosaveInterval = setInterval(() => {
    if (state.mixer.folder && state.mixer._dirty && !state.mixer.recording) {
      saveDawStateToServer(true);
    }
  }, 30000);
}

function stopDawAutosaveTimer() {
  clearTimeout(_dawDirtyTimer);
  _dawDirtyTimer = null;
  if (_dawAutosaveInterval) {
    clearInterval(_dawAutosaveInterval);
    _dawAutosaveInterval = null;
  }
}

async function saveDawProjectAs() {
  if (!state.mixer.folder) {
    showToast("Abra um projeto antes de usar Salvar Como.", "info");
    return false;
  }
  const curTitle = $("mixer-title")?.textContent?.trim() || state.mixer.folder;
  const newName = await appPrompt("Nome da nova cópia do projeto:", `${curTitle} (Cópia)`, {
    title: "Salvar Projeto Como",
    placeholder: "Ex.: Minha Musica v2",
    okText: "Salvar Cópia",
  });
  if (newName === null || !newName.trim()) return false;
  const stemsPayload = state.mixer.tracks.map((t) => ({
    key: t.key,
    kind: t.kind || (t.empty ? "empty" : "audio"),
    label: t.label || t.key,
    filename: (t.empty || t.kind === "midi" || t.kind === "drums") ? "" : (t.filename || ""),
    empty: Boolean(t.empty && t.kind !== "midi" && t.kind !== "drums"),
    offset: Math.max(0, Math.round((Number(t.offset || 0)) * 1000) / 1000),
    trim_start: Math.max(0, Math.round((Number(t.trimStart || 0)) * 1000) / 1000),
    trim_end: (t.trimEnd != null && Number(t.trimEnd) > Number(t.trimStart || 0) + 0.05) ? Math.round(Number(t.trimEnd) * 1000) / 1000 : null,
    clips: (!t.empty && t.kind !== "midi" && t.kind !== "drums") ? serializeTrackClips(t) : undefined,
    instrument: t.instrument,
    octave: t.octave,
    bars: t.bars,
    loop_reps: t.loopReps,
    vsti_path: t.vstiPath || "",
    vst_state_key: t.vstStateKey || t.key || "",
    notes: t.kind === "midi" ? normalizeMidiNotes(t.notes) : undefined,
    pattern: t.kind === "drums" ? t.pattern : undefined,
    swing: t.kind === "drums" ? Number(t.swing || 0) : undefined,
  }));
  try {
    const res = await apiJson("/api/daw/project/save-as", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        folder: state.mixer.folder,
        new_name: newName.trim().slice(0, 80),
        daw_state: collectCurrentDawState(),
        stems: stemsPayload,
        markers: state.mixer.markers || [],
      }),
    });
    if (res?.stems) {
      await loadLibrary();
      openMixer(res.stems);
      showToast(`Projeto salvo como "${newName.trim()}"!`, "success");
      return true;
    }
  } catch (err) {
    showToast(err.message || "Erro ao duplicar projeto.", "error");
  }
  return false;
}

async function exportProcessedStems(triggerBtn = null) {
  if (!state.mixer.folder || !state.mixer.tracks.length) return;
  const fmt = $("exp-lossless-fmt")?.value || "wav24";
  const sr = Number($("exp-lossless-sr")?.value || 48000);
  const btn = triggerBtn || $("btn-exp-stems");
  const prev = btn ? btn.textContent : "";
  if (btn) { btn.disabled = true; btn.textContent = "Renderizando stems..."; }
  const anySolo = state.mixer.tracks.some((t) => t.solo);
  const tracks = state.mixer.tracks.filter((t) => !t.empty && t.filename).map((t) => ({
    filename: t.filename,
    volume: t.volume,
    offset: Math.round((Number(t.offset || 0)) * 1000) / 1000,
    trim_start: Math.max(0, Math.round((Number(t.trimStart || 0)) * 1000) / 1000),
    trim_end: (t.trimEnd != null && Number(t.trimEnd) > Number(t.trimStart || 0) + 0.05) ? Math.round(Number(t.trimEnd) * 1000) / 1000 : null,
    clips: serializeTrackClips(t),
    pan: t.pan ?? 0,
    solo: Boolean(t.solo),
    muted: anySolo ? !(t.solo && !t.muted) : t.muted,
    eq: [...(t.eqGains || [0, 0, 0])],
  }));
  try {
    const res = await fetch("/api/mixer/export-stems", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        folder: state.mixer.folder,
        tracks,
        output_format: fmt,
        sample_rate: sr,
      }),
    });
    if (!res.ok) {
      let msg = "Erro ao exportar stems.";
      try { msg = (await res.json()).detail || msg; } catch {}
      throw new Error(msg);
    }
    const blob = await res.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${(state.mixer.folder || "musique").replace(/[^\w.-]+/g, "_")}_stems_${fmt}.zip`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
    showToast("Stems processados exportados (ZIP)!", "success");
  } catch (err) {
    showToast(err.message || "Falha ao exportar stems.", "error");
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = prev || "Exportar Stems (ZIP)"; }
  }
}

async function saveDawStateToServer(silent = false) {
  if (!state.mixer.folder) return false;
  const stemsPayload = state.mixer.tracks.map((t) => ({
    key: t.key,
    kind: t.kind || (t.empty ? "empty" : "audio"),
    label: t.label || t.key,
    filename: (t.empty || t.kind === "midi" || t.kind === "drums") ? "" : (t.filename || ""),
    empty: Boolean(t.empty && t.kind !== "midi" && t.kind !== "drums"),
    offset: Math.max(0, Math.round((Number(t.offset || 0)) * 1000) / 1000),
    trim_start: Math.max(0, Math.round((Number(t.trimStart || 0)) * 1000) / 1000),
    trim_end: (t.trimEnd != null && Number(t.trimEnd) > Number(t.trimStart || 0) + 0.05) ? Math.round(Number(t.trimEnd) * 1000) / 1000 : null,
    clips: (!t.empty && t.kind !== "midi" && t.kind !== "drums") ? serializeTrackClips(t) : undefined,
    instrument: t.instrument,
    octave: t.octave,
    bars: t.bars,
    loop_reps: t.loopReps,
    vsti_path: t.vstiPath || "",
    vst_state_key: t.vstStateKey || t.key || "",
    notes: t.kind === "midi" ? normalizeMidiNotes(t.notes) : undefined,
    pattern: t.kind === "drums" ? t.pattern : undefined,
    swing: t.kind === "drums" ? Number(t.swing || 0) : undefined,
  }));
  try {
    const res = await apiJson("/api/daw/state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        folder: state.mixer.folder,
        daw_state: collectCurrentDawState(),
        stems: stemsPayload,
        markers: state.mixer.markers || [],
      }),
    });
    if (res && res.stems && Array.isArray(state.library.stems)) {
      const idx = state.library.stems.findIndex((s) => s.folder === res.stems.folder);
      if (idx >= 0) state.library.stems[idx] = res.stems;
    }
    state.mixer._dirty = false;
    try { localStorage.removeItem(`${DAW_RECOVERY_PREFIX}${state.mixer.folder}`); } catch {}
    if (!silent) showToast("Sessão salva!");
    return true;
  } catch (err) {
    if (!silent) showToast(err.message || "Erro ao salvar sessão.", "error");
    return false;
  }
}

function renderDawMarkers() {
  const bar = $("daw-markers-bar");
  const ruler = $("daw-ruler");
  const markers = [...(state.mixer.markers || [])].sort((a, b) => Number(a.time || 0) - Number(b.time || 0));
  state.mixer.markers = markers;

  if (bar) {
    bar.innerHTML = "";
    if (!markers.length) {
      bar.classList.add("hidden");
    } else {
      bar.classList.remove("hidden");
      for (const mk of markers) {
        const chip = document.createElement("div");
        chip.className = "daw-marker-chip";
        chip.title = `Ir para ${formatTimeDaw(mk.time)} (duplo clique para renomear)`;
        const timeSpan = document.createElement("span");
        timeSpan.className = "daw-marker-chip-time";
        timeSpan.textContent = formatTime(mk.time);
        const nameSpan = document.createElement("span");
        nameSpan.textContent = mk.name || "Marcador";
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "daw-marker-chip-del";
        delBtn.textContent = "×";
        delBtn.title = "Remover marcador";
        delBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          deleteDawMarker(mk.id);
        });
        chip.addEventListener("click", () => seekMixerTo(Number(mk.time || 0)));
        chip.addEventListener("dblclick", (e) => {
          e.stopPropagation();
          editDawMarker(mk.id);
        });
        chip.append(timeSpan, nameSpan, delBtn);
        bar.appendChild(chip);
      }
    }
  }

  if (ruler) {
    ruler.querySelectorAll(".daw-ruler-marker").forEach((el) => el.remove());
    const dur = getTimelineViewDuration();
    if (dur > 0) {
      for (const mk of markers) {
        const pct = Math.max(0, Math.min(100, (Number(mk.time || 0) / dur) * 100));
        const pin = document.createElement("div");
        pin.className = "daw-ruler-marker";
        pin.style.left = `${pct.toFixed(2)}%`;
        pin.dataset.label = mk.name || "Marcador";
        pin.title = `${formatTimeDaw(mk.time)} — ${mk.name} (Clique: ir • Arraste: mover)`;
        let mDrag = null;
        pin.addEventListener("pointerdown", (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.stopPropagation();
          const lane = getTimelineLaneRect();
          const viewDur = Math.max(0.1, getTimelineViewDuration());
          mDrag = {
            id: e.pointerId,
            startX: e.clientX,
            origTime: Number(mk.time || 0),
            laneW: Math.max(1, lane.width),
            viewDur,
            moved: false,
          };
          pin.setPointerCapture?.(e.pointerId);
        });
        pin.addEventListener("pointermove", (e) => {
          if (!mDrag || e.pointerId !== mDrag.id) return;
          const dx = e.clientX - mDrag.startX;
          if (!mDrag.moved && Math.abs(dx) > 4) {
            mDrag.moved = true;
            pin.classList.add("is-dragging");
            if (typeof pushTimelineUndo === "function") pushTimelineUndo("Mover marcador");
          }
          if (mDrag.moved) {
            const rawT = Math.max(0, Math.min(mDrag.viewDur, mDrag.origTime + (dx / mDrag.laneW) * mDrag.viewDur));
            mk.time = Math.round(snapTimeToGrid(rawT, e.altKey) * 1000) / 1000;
            pin.style.left = `${Math.max(0, Math.min(100, (mk.time / mDrag.viewDur) * 100)).toFixed(2)}%`;
            pin.title = `${formatTimeDaw(mk.time)} — ${mk.name}`;
          }
        });
        const endMarkerDrag = (e) => {
          if (!mDrag || (e && e.pointerId !== mDrag.id)) return;
          const wasMoved = mDrag.moved;
          mDrag = null;
          pin.classList.remove("is-dragging");
          if (wasMoved) {
            renderDawMarkers();
            saveDawStateToServer(true);
          } else {
            seekMixerTo(Number(mk.time || 0));
          }
        };
        pin.addEventListener("pointerup", endMarkerDrag);
        pin.addEventListener("pointercancel", endMarkerDrag);
        ruler.appendChild(pin);
      }
    }
  }
}

async function addDawMarkerAtPlayhead() {
  if (!state.mixer.folder) return;
  const cur = Math.max(0, Math.round(getCurrentMixerTime() * 1000) / 1000);
  const nextNum = (state.mixer.markers || []).length + 1;
  const name = await appPrompt(
    `Nome do marcador em ${formatTimeDaw(cur)}:`,
    `Marcador ${nextNum}`,
    { title: "Novo Marcador", placeholder: "Ex.: Intro, Refrão, Solo...", okText: "Adicionar" }
  );
  if (name === null) return;
  const cleanName = (name.trim() || `Marcador ${nextNum}`).slice(0, 60);
  pushTimelineUndo("Adicionar marcador");
  state.mixer.markers = state.mixer.markers || [];
  state.mixer.markers.push({
    id: `mk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    time: cur,
    name: cleanName,
    color: "",
  });
  renderDawMarkers();
  await saveDawStateToServer(true);
  showToast(`Marcador "${cleanName}" adicionado em ${formatTime(cur)}.`, "success");
}

async function editDawMarker(id) {
  const mk = (state.mixer.markers || []).find((m) => m.id === id);
  if (!mk) return;
  const name = await appPrompt("Novo nome do marcador:", mk.name || "Marcador", { title: "Renomear Marcador", okText: "Salvar" });
  if (name === null || !name.trim()) return;
  pushTimelineUndo("Renomear marcador");
  mk.name = name.trim().slice(0, 60);
  renderDawMarkers();
  await saveDawStateToServer(true);
}

async function deleteDawMarker(id) {
  pushTimelineUndo("Remover marcador");
  state.mixer.markers = (state.mixer.markers || []).filter((m) => m.id !== id);
  renderDawMarkers();
  await saveDawStateToServer(true);
}

function updateTrackNumbersUI() {
  const container = $("mixer-tracks");
  if (!container) return;
  state.mixer.tracks.forEach((t, idx) => {
    const numEl = t.stripEl?.querySelector(".track-num");
    if (numEl) numEl.textContent = String(idx + 1).padStart(2, "0");
    if (t.stripEl) container.appendChild(t.stripEl);
  });
}

async function moveDawTrack(track, delta) {
  const idx = state.mixer.tracks.indexOf(track);
  const nextIdx = idx + delta;
  if (idx < 0 || nextIdx < 0 || nextIdx >= state.mixer.tracks.length) return;
  const [moved] = state.mixer.tracks.splice(idx, 1);
  state.mixer.tracks.splice(nextIdx, 0, moved);
  updateTrackNumbersUI();
  window.MusiqueStudioPro?.renderConsoleMixer?.();
  bindMasterEndedListener();
  await saveDawStateToServer(true);
}

function cleanupTrackResources(track) {
  if (!track) return;
  try {
    if (track.audio) {
      track.audio.pause();
      track.audio.src = "";
      track.audio.load?.();
    }
  } catch {}
  try { track.srcNode?.disconnect?.(); } catch {}
  try { track.gainNode?.disconnect?.(); } catch {}
  try { track.panNode?.disconnect?.(); } catch {}
  try { track.analyser?.disconnect?.(); } catch {}
  try {
    if (Array.isArray(track.eqNodes)) track.eqNodes.forEach((n) => { try { n?.disconnect?.(); } catch {} });
  } catch {}
  try {
    if (track.fxNodes) {
      if (track.fxNodes.chorusLfo) { try { track.fxNodes.chorusLfo.stop(); track.fxNodes.chorusLfo.disconnect(); } catch {} }
      Object.values(track.fxNodes).forEach((n) => { try { if (n && typeof n.disconnect === "function") n.disconnect(); } catch {} });
    }
  } catch {}
  try { track.stripEl?.remove?.(); } catch {}
}

function syncEmptyTracksNotice() {
  const container = $("mixer-tracks");
  if (!container) return;
  container.querySelector(".daw-empty-tracks-msg")?.remove();
  if (!state.mixer.tracks.length) {
    const emptyMsg = document.createElement("div");
    emptyMsg.className = "daw-empty-tracks-msg";
    emptyMsg.textContent = "Nenhuma faixa nesta sessão. Use os botões acima para adicionar Áudio, MIDI, Bateria ou Track vazia.";
    container.appendChild(emptyMsg);
  }
}

function createCleanEmptyTrackStrip(stem, stemIdx) {
  const color = "#71717a";
  const strip = document.createElement("div");
  strip.className = "stem-strip is-empty-track";
  strip.style.setProperty("--track-color", color);

  const headCol = document.createElement("div");
  headCol.className = "track-header-col";
  const headTop = document.createElement("div");
  headTop.className = "track-head-row-name";

  const labelWrap = document.createElement("div");
  labelWrap.className = "stem-label-wrap";
  const trackNum = document.createElement("span");
  trackNum.className = "track-num";
  trackNum.textContent = String(stemIdx + 1).padStart(2, "0");
  const dot = document.createElement("span");
  dot.className = "stem-dot";
  dot.style.background = color;
  const nameEl = document.createElement("span");
  nameEl.className = "stem-name";
  nameEl.textContent = stem.label || `Track ${stemIdx + 1}`;
  nameEl.title = "Clique para renomear esta faixa";
  labelWrap.append(trackNum, dot, nameEl);

  const moveWrap = document.createElement("span");
  moveWrap.className = "track-move-btns";
  const upBtn = document.createElement("button"); upBtn.type = "button"; upBtn.className = "btn btn-ghost btn-xs"; upBtn.textContent = "↑";
  upBtn.title = "Mover faixa para cima";
  const downBtn = document.createElement("button"); downBtn.type = "button"; downBtn.className = "btn btn-ghost btn-xs"; downBtn.textContent = "↓";
  downBtn.title = "Mover faixa para baixo";
  moveWrap.append(upBtn, downBtn);

  const renBtn = document.createElement("button"); renBtn.type = "button"; renBtn.className = "btn btn-ghost btn-xs track-rename-mini-btn";
  renBtn.textContent = "✎"; renBtn.title = "Renomear faixa";

  const trDelBtn = document.createElement("button"); trDelBtn.type = "button"; trDelBtn.className = "btn btn-ghost btn-xs track-del-btn";
  trDelBtn.textContent = "×"; trDelBtn.title = "Excluir esta faixa (Del)";

  const miniActions = document.createElement("div");
  miniActions.className = "track-head-actions-mini";
  miniActions.append(moveWrap, renBtn, trDelBtn);
  headTop.append(labelWrap, miniActions);

  const muteBtn = document.createElement("button"); muteBtn.type = "button"; muteBtn.className = "ms-btn"; muteBtn.textContent = "M"; muteBtn.title = "Silenciar (Mute)";
  const soloBtn = document.createElement("button"); soloBtn.type = "button"; soloBtn.className = "ms-btn"; soloBtn.textContent = "S"; soloBtn.title = "Solo";
  const armBtn = document.createElement("button"); armBtn.type = "button"; armBtn.className = "ms-btn ms-btn-arm"; armBtn.textContent = "●"; armBtn.title = "Armar faixa para gravação (evita sobrescrever outra faixa)";
  const monBtn = document.createElement("button"); monBtn.type = "button"; monBtn.className = "ms-btn ms-btn-mon"; monBtn.textContent = "🎧"; monBtn.title = "Monitor de entrada ao vivo (se ouvir antes de gravar)";
  armBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
  monBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
  armBtn.addEventListener("click", (e) => { e.stopPropagation(); toggleTrackRecordArm(track); });
  monBtn.addEventListener("click", (e) => { e.stopPropagation(); toggleTrackInputMonitor(track); });
  const msBtns = document.createElement("div"); msBtns.className = "ms-btns"; msBtns.append(armBtn, monBtn, muteBtn, soloBtn);
  const dbEl = document.createElement("span"); dbEl.className = "db-readout"; dbEl.textContent = "Vazia";
  const headBottom = document.createElement("div"); headBottom.className = "track-head-row-btns";
  headBottom.append(msBtns, dbEl);

  const slider = document.createElement("input"); slider.type = "range"; slider.min = "0"; slider.max = "1"; slider.step = "0.01"; slider.value = "0.5";
  const pctEl = document.createElement("span"); pctEl.className = "vol-pct"; pctEl.textContent = "50%";
  const headVol = document.createElement("div"); headVol.className = "track-head-row-vol"; headVol.append(slider, pctEl);
  headCol.append(headTop, headBottom, headVol);

  const waveCol = document.createElement("div");
  waveCol.className = "track-wave-col";
  const emptyLane = document.createElement("div");
  emptyLane.className = "empty-track-lane is-minimal";
  const loadAudioBtn = document.createElement("button");
  loadAudioBtn.type = "button";
  loadAudioBtn.className = "btn btn-secondary btn-xs empty-track-add-audio-btn";
  loadAudioBtn.textContent = "+ Áudio";
  loadAudioBtn.title = "Carregar um arquivo de áudio nesta faixa vazia";
  emptyLane.appendChild(loadAudioBtn);
  waveCol.appendChild(emptyLane);

  const track = {
    key: stem.key,
    kind: "empty",
    label: stem.label || `Track ${stemIdx + 1}`,
    filename: "",
    empty: true,
    offset: 0,
    trimStart: 0,
    trimEnd: null,
    clips: [],
    audio: null,
    volume: 0.5,
    pan: 0,
    muted: false,
    solo: false,
    eqGains: [0, 0, 0],
    eqNodes: [null, null, null],
    fx: { drive: 0, comp: 0, delay: 0, reverb: 0, filter: 1, chorus: 0 },
    fxBypass: false,
    fxNodes: null,
    dbEl,
    stripEl: strip,
    waveColEl: waveCol,
    muteBtn,
    soloBtn,
    slider,
    pctEl,
    peaks: [],
    color,
  };

  const selectThis = () => {
    state.mixer.selectedTrackKey = track.key;
    state.mixer.selectedClip = null;
    document.querySelectorAll(".stem-strip.is-selected-track").forEach((el) => el.classList.remove("is-selected-track"));
    strip.classList.add("is-selected-track");
  };
  strip.addEventListener("pointerdown", selectThis);
  nameEl.addEventListener("click", (e) => { e.stopPropagation(); selectThis(); renameDawTrack(track); });
  renBtn.addEventListener("click", (e) => { e.stopPropagation(); selectThis(); renameDawTrack(track); });
  upBtn.addEventListener("click", (e) => { e.stopPropagation(); moveDawTrack(track, -1); });
  downBtn.addEventListener("click", (e) => { e.stopPropagation(); moveDawTrack(track, 1); });
  trDelBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
  trDelBtn.addEventListener("click", (e) => { e.stopPropagation(); deleteDawTrack(track); });
  muteBtn.addEventListener("click", () => { track.muted = !track.muted; applyMixerVolumes(); });
  soloBtn.addEventListener("click", () => { track.solo = !track.solo; applyMixerVolumes(); });
  slider.addEventListener("input", () => {
    track.volume = Number(slider.value);
    pctEl.textContent = `${Math.round(track.volume * 100)}%`;
    track.updateConsoleFader?.(track.volume);
    applyMixerVolumes();
  });
  loadAudioBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    pendingTrackUploadReplaceKey = track.key || "";
    const inp = $("daw-track-upload-input");
    if (inp) { inp.value = ""; inp.click(); }
  });

  strip.append(headCol, waveCol);
  return track;
}

function renameDawTrack(track) {
  if (!track || !track.stripEl) return;
  const nmEl = track.stripEl.querySelector(".stem-name");
  if (!nmEl || nmEl.dataset.editing === "1") return;
  nmEl.dataset.editing = "1";
  const oldName = track.label || track.key || "";
  const inp = document.createElement("input");
  inp.type = "text";
  inp.className = "track-name-inline-input";
  inp.value = oldName;
  inp.maxLength = 80;
  let done = false;
  const finish = (commit) => {
    if (done) return;
    done = true;
    const val = inp.value.trim().slice(0, 80);
    nmEl.dataset.editing = "";
    if (commit && val && val !== oldName) {
      track.label = val;
      nmEl.textContent = val;
      window.MusiqueStudioPro?.renderConsoleMixer?.();
      saveDawStateToServer(true);
    } else {
      nmEl.textContent = oldName;
    }
    inp.replaceWith(nmEl);
  };
  inp.addEventListener("pointerdown", (e) => e.stopPropagation());
  inp.addEventListener("click", (e) => e.stopPropagation());
  inp.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") { e.preventDefault(); finish(true); }
    if (e.key === "Escape") { e.preventDefault(); finish(false); }
  });
  inp.addEventListener("blur", () => finish(true));
  nmEl.replaceWith(inp);
  inp.focus();
  inp.select();
}

function addEmptyDawTrack() {
  if (!state.mixer.folder) return;
  const nextNum = state.mixer.tracks.length + 1;
  const label = `Track ${nextNum}`;
  const tempKey = `empty_${Date.now().toString(36)}`;
  const track = createCleanEmptyTrackStrip({ key: tempKey, label }, state.mixer.tracks.length);
  const container = $("mixer-tracks");
  if (container) {
    container.querySelector(".daw-empty-tracks-msg")?.remove();
    container.appendChild(track.stripEl);
  }
  state.mixer.tracks.push(track);
  updateTrackNumbersUI();
  applyMixerVolumes();
  window.MusiqueStudioPro?.renderConsoleMixer?.();
  // Select & focus inline rename right away (no blocking modal, no playback pause!)
  requestAnimationFrame(() => renameDawTrack(track));

  apiJson("/api/daw/track/add-empty", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ folder: state.mixer.folder, label }),
  }).then((res) => {
    if (res?.track?.key) track.key = res.track.key;
    if (res?.stems && Array.isArray(state.library.stems)) {
      const idx = state.library.stems.findIndex((s) => s.folder === res.stems.folder);
      if (idx >= 0) state.library.stems[idx] = res.stems;
    }
    showToast(`Track "${track.label}" adicionada!`, "success");
  }).catch((err) => {
    showToast(err.message || "Erro ao salvar track vazia.", "error");
  });
}

async function deleteDawTrack(track) {
  if (!state.mixer.folder || !track) return;
  const isVirtual = track.kind === "midi" || track.kind === "drums";
  const hasFile = !track.empty && !isVirtual && Boolean(track.filename);
  const confirmed = await appConfirm(
    `Excluir a faixa "${track.label || track.key}"${hasFile ? " e o arquivo de áudio dela" : ""} desta sessão?`,
    { title: "Excluir Faixa", okText: "Excluir" }
  );
  if (!confirmed) return;

  // Optimistic instant in-place removal — NEVER stops or pauses other playing tracks!
  const targetKey = track.key || "";
  const targetFile = hasFile ? (track.filename || "") : "";
  const idx = state.mixer.tracks.indexOf(track);
  if (idx >= 0) state.mixer.tracks.splice(idx, 1);
  if (state.mixer.selectedClip?.trackKey === targetKey) state.mixer.selectedClip = null;
  if (state.mixer.selectedTrackKey === targetKey) state.mixer.selectedTrackKey = "";
  cleanupTrackResources(track);
  updateTrackNumbersUI();
  syncEmptyTracksNotice();
  applyMixerVolumes();
  const nextDur = getMasterDuration();
  if (nextDur > 0) buildDawRuler(nextDur);
  window.MusiqueStudioPro?.renderConsoleMixer?.();
  showToast(`Faixa "${track.label || targetKey}" excluída.`, "info");

  apiJson("/api/daw/track/delete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      folder: state.mixer.folder,
      key: targetKey,
      filename: targetFile,
    }),
  }).then((res) => {
    if (res?.stems && Array.isArray(state.library.stems)) {
      const sIdx = state.library.stems.findIndex((s) => s.folder === res.stems.folder);
      if (sIdx >= 0) state.library.stems[sIdx] = res.stems;
    }
  }).catch((err) => {
    showToast(err.message || "Erro ao sincronizar exclusão no servidor.", "error");
  });
}

async function uploadDawTrackFile(file, replaceKey = "") {
  if (!state.mixer.folder || !file) return;
  try {
    await saveDawStateToServer(true);
    const fd = new FormData();
    fd.append("folder", state.mixer.folder);
    fd.append("file", file);
    if (replaceKey) fd.append("replace_key", replaceKey);
    const res = await fetch("/api/daw/track/upload", { method: "POST", body: fd });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || `Erro HTTP ${res.status}`);
    await loadLibrary();
    if (data && data.stems) {
      openMixer(data.stems);
      showToast(replaceKey ? "Áudio da faixa atualizado!" : "Nova faixa de áudio adicionada!", "success");
    }
  } catch (err) {
    showToast(err.message || "Erro ao enviar áudio.", "error");
  }
}

async function importExternalDawProject() {
  if (isLocalDesktopClient()) {
    const btn = $("btn-daw-import-project");
    const old = btn ? btn.textContent : "";
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Abrindo...";
    }
    try {
      const res = await apiJson("/api/daw/import-local", { method: "POST" });
      if (res && res.cancelled) return;
      await loadLibrary();
      if (res && res.stems) {
        openMixer(res.stems);
        showToastCard({
          title: "Projeto importado!",
          message: `"${res.stems.source_name || res.stems.folder}" pronto na DAW.`,
          type: "success",
          duration: 5000,
        });
      }
    } catch (err) {
      showToast(err.message || "Erro ao importar projeto.", "error");
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = old || "Importar Projeto";
      }
    }
  } else {
    const inp = $("daw-import-file-input");
    if (inp) {
      inp.value = "";
      inp.click();
    }
  }
}

async function uploadExternalDawProjectFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  const btn = $("btn-daw-import-project");
  const old = btn ? btn.textContent : "";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Importando...";
  }
  try {
    const fd = new FormData();
    for (const f of files) fd.append("files", f);
    const res = await fetch("/api/daw/import-upload", { method: "POST", body: fd });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || `Erro HTTP ${res.status}`);
    await loadLibrary();
    if (data && data.stems) {
      openMixer(data.stems);
      showToastCard({
        title: "Projeto importado!",
        message: `"${data.stems.source_name || data.stems.folder}" pronto na DAW.`,
        type: "success",
        duration: 5000,
      });
    }
  } catch (err) {
    showToast(err.message || "Erro ao enviar projeto.", "error");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = old || "Importar Projeto";
    }
  }
}

function bindMasterEndedListener() {
  for (const t of state.mixer.tracks) {
    if (t._endedHandler && t.audio) {
      t.audio.removeEventListener("ended", t._endedHandler);
      t._endedHandler = null;
    }
  }
  const master = getMasterAudioTrack();
  if (master && master.audio) {
    master._endedHandler = () => {
      stopMixerAudio();
      seekMixerTo(0);
    };
    master.audio.addEventListener("ended", master._endedHandler);
  }
}

let commUploadKind = "stems";

function populateCommunityUploadSelect(kind) {
  commUploadKind = kind === "mp3" ? "mp3" : "stems";
  document.querySelectorAll(".comm-upload-kind").forEach((b) => {
    b.classList.toggle("active", b.dataset.kind === commUploadKind);
  });
  const sel = $("comm-upload-select");
  const titleEl = $("comm-upload-title");
  const hintEl = $("comm-upload-hint");
  if (!sel) return;
  sel.innerHTML = "";
  if (commUploadKind === "stems") {
    const items = state.library.stems || [];
    if (!items.length) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "Nenhuma sessão DAW separada ainda";
      sel.appendChild(opt);
    } else {
      for (const st of items) {
        const opt = document.createElement("option");
        opt.value = st.folder;
        opt.textContent = `${st.source_name || st.folder} (${MODE_SHORT[st.mode] || st.mode})`;
        opt.dataset.label = st.source_name || st.folder;
        sel.appendChild(opt);
      }
      if (state.mixer.folder && items.some((s) => s.folder === state.mixer.folder)) {
        sel.value = state.mixer.folder;
      }
    }
    if (hintEl) hintEl.textContent = "Será compactado em ZIP leve (128k/96k). Se for a sessão aberta na DAW, sua mix/EQ/tom vão junto!";
  } else {
    const mp3s = (state.library.downloads || []).filter((d) => {
      const mp4 = (d.type || "").toLowerCase() === "mp4" || d.filename.toLowerCase().endsWith(".mp4");
      return !mp4;
    });
    if (!mp3s.length) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "Nenhum MP3 nos Downloads ainda";
      sel.appendChild(opt);
    } else {
      for (const d of mp3s) {
        const opt = document.createElement("option");
        opt.value = d.filename;
        opt.textContent = `${d.title || d.filename} (${formatBytes(d.size_bytes)})`;
        opt.dataset.label = d.title || d.filename.replace(/\.[^.]+$/, "");
        sel.appendChild(opt);
      }
    }
    if (hintEl) hintEl.textContent = "Envia o arquivo MP3 direto para a aba Comunidade (limite de 50 MB).";
  }
  const chosen = sel.options[sel.selectedIndex];
  if (titleEl) titleEl.value = chosen?.dataset?.label || "";
}

function openCommunityUploadModal(preselectFolder = null) {
  if (!state.auth.loggedIn || !state.auth.user) {
    openAuthModal("Faça login (ou crie sua conta) para publicar na Comunidade.");
    return;
  }
  const modal = $("community-upload-modal");
  if (!modal) return;
  const authorEl = $("comm-upload-author");
  if (authorEl) {
    authorEl.value = state.auth.user.username || "Músico";
  }
  const preferKind = preselectFolder ? "stems" : ((state.library.stems || []).length ? "stems" : "mp3");
  populateCommunityUploadSelect(preferKind);
  if (preselectFolder && $("comm-upload-select")) {
    const sel = $("comm-upload-select");
    if ([...sel.options].some((o) => o.value === preselectFolder)) {
      sel.value = preselectFolder;
      const opt = sel.options[sel.selectedIndex];
      if ($("comm-upload-title")) $("comm-upload-title").value = opt?.dataset?.label || "";
    }
  }
  modal.classList.remove("hidden");
}

async function submitCommunityUpload() {
  if (!state.auth.loggedIn || !state.auth.user) {
    if ($("community-upload-modal")) $("community-upload-modal").classList.add("hidden");
    openAuthModal("Faça login para publicar na Comunidade.");
    return;
  }
  const sel = $("comm-upload-select");
  const titleEl = $("comm-upload-title");
  const submitBtn = $("btn-comm-upload-submit");
  const val = sel?.value || "";
  if (!val) {
    showToast("Selecione um arquivo para compartilhar.", "error");
    return;
  }
  const title = (titleEl?.value || "").trim();
  if (!title) {
    showToast("Informe o título para exibir na Comunidade.", "error");
    titleEl?.focus();
    return;
  }
  const author = String(state.auth.user.username || "Músico").slice(0, 40);

  const old = submitBtn ? submitBtn.textContent : "";
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = commUploadKind === "stems" ? "Compactando ZIP..." : "Enviando...";
  }
  try {
    if (commUploadKind === "stems") {
      const body = { folder: val, shared_by: author, title };
      if (state.mixer.folder === val && state.mixer.tracks.length) {
        body.daw_state = collectCurrentDawState();
      }
      const res = await apiJson("/api/community/share-stems", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const zipBytes = Number(res.zip_bytes || res.track?.size_bytes || 0);
      showToastCard({
        title: "Compartilhado na Comunidade!",
        message: `"${title}" enviado em ZIP leve (${formatBytes(zipBytes)}).`,
        type: "success",
        duration: 6000,
      });
    } else {
      await apiJson("/api/community/share-download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: val, shared_by: author, title }),
      });
      showToastCard({
        title: "Compartilhado na Comunidade!",
        message: `"${title}" já está disponível para todos.`,
        type: "success",
        duration: 5500,
      });
    }
    if ($("community-upload-modal")) $("community-upload-modal").classList.add("hidden");
    loadCommunity();
  } catch (err) {
    showToast(err.message || "Erro ao compartilhar.", "error");
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = old;
    }
  }
}

let communitySyncing = false;

async function downloadMissingCommunityTracks() {
  if (communitySyncing) return;
  const btn = $("btn-community-sync-new");
  await loadCommunity();
  const missing = (state.communityTracks || []).filter((t) => !t.installed);
  if (!missing.length) {
    showToast("Tudo da Comunidade já está instalado no seu PC!", "info");
    return;
  }
  communitySyncing = true;
  if (btn) btn.disabled = true;
  let downloaded = 0;
  let skipped = 0;
  let failed = 0;
  try {
    for (let i = 0; i < missing.length; i += 1) {
      const tr = missing[i];
      if (btn) btn.textContent = `Baixando ${i + 1}/${missing.length}...`;
      try {
        const res = await apiJson(`/api/community/import/${encodeSegment(tr.id)}`, { method: "POST" });
        if (res && res.already_installed) skipped += 1;
        else downloaded += 1;
      } catch {
        failed += 1;
      }
    }
  } finally {
    communitySyncing = false;
    await loadLibrary();
    await loadCommunity();
  }
  const parts = [];
  if (downloaded > 0) parts.push(`${downloaded} baixado(s)`);
  if (skipped > 0) parts.push(`${skipped} já estavam no PC`);
  if (failed > 0) parts.push(`${failed} com erro`);
  showToastCard({
    title: failed > 0 ? "Sincronização parcial" : "Comunidade sincronizada!",
    message: parts.join(" • ") || "Nenhum item novo.",
    type: failed > 0 ? "info" : "success",
    duration: 6000,
  });
}

async function importCommunityTrack(tr, btn) {
  const old = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Baixando...";
  try {
    const res = await apiJson(`/api/community/import/${encodeSegment(tr.id)}`, { method: "POST" });
    await loadLibrary();
    if (res.already_installed) {
      if (res.kind === "stems_zip") {
        if (res.stems) {
          showToastCard({ title: "Já está no seu PC!", message: "Abrindo na DAW...", type: "info", duration: 4000 });
          openMixer(res.stems);
        } else if (res.installed_in === "downloads_folder") {
          showToastCard({ title: "Já está no seu PC!", message: "Pasta já existe na sua Pasta de Downloads.", type: "info", duration: 4500 });
          openFolder("downloads", res.folder);
        }
      } else {
        showToastCard({ title: "Já está no seu PC!", message: "Esta música já está na sua Pasta de Downloads.", type: "info", duration: 4500 });
      }
    } else if (res.kind === "stems_zip" && res.stems) {
      showToastCard({ title: "Faixas importadas!", message: "Abrindo na DAW...", type: "success", duration: 4000 });
      openMixer(res.stems);
    } else {
      showToastCard({ title: "Música adicionada!", message: `"${tr.title}" salva na aba Início.`, type: "success", duration: 5000 });
    }
    loadCommunity();
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = old;
  }
}

async function previewPitchInApp() {
  if (!state.mixer.folder || !state.mixer.tracks.length) return;
  const btn = $("btn-preview-pitch");
  const prev = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Gerando...";
  stopMixerAudio();

  const anySolo = state.mixer.tracks.some((t) => t.solo);
  const tracks = state.mixer.tracks.filter((t) => !t.empty && t.filename).map((t) => ({
    filename: t.filename,
    volume: t.volume,
    offset: Math.round((Number(t.offset || 0)) * 1000) / 1000,
    muted: anySolo ? !(t.solo && !t.muted) : t.muted,
    eq: [...(t.eqGains || [0, 0, 0])],
  }));

  try {
    const res = await fetch("/api/mixer/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        folder: state.mixer.folder,
        tracks,
        output_format: "mp3",
        speed: state.mixer.speed,
        pitch_semitones: state.mixer.pitch,
        eq_gains: state.mixer.eqGains,
        eq_enabled: state.mixer.eqEnabled,
      }),
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.detail || `Erro HTTP ${res.status}`);
    }
    const blob = await res.blob();
    closePitchPreview();
    state.mixer.pitchPreviewUrl = URL.createObjectURL(blob);
    const sign = state.mixer.pitch > 0 ? "+" : "";
    $("pitch-preview-label").textContent = `Tom ${sign}${state.mixer.pitch} st • ${state.mixer.speed.toFixed(2)}x`;
    const audio = $("pitch-preview-audio");
    audio.src = state.mixer.pitchPreviewUrl;
    $("pitch-preview-wrap").classList.remove("hidden");
    audio.play().catch(() => {});
  } catch (err) {
    showToast(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = prev;
  }
}

const NOTE_NAMES_EN = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const NOTE_NAMES_PT = ["Dó", "Dó#", "Ré", "Ré#", "Mi", "Fá", "Fá#", "Sol", "Sol#", "Lá", "Lá#", "Si"];

function formatTimeDaw(seconds) {
  const s = Math.max(0, Number(seconds || 0));
  const m = Math.floor(s / 60);
  const rem = Math.floor(s % 60);
  const tenths = Math.floor((s - Math.floor(s)) * 10);
  return `${m}:${String(rem).padStart(2, "0")}.${tenths}`;
}

function volumeToDb(vol) {
  if (!vol || vol <= 0.001) return "-∞ dB";
  const db = 20 * Math.log10(vol);
  return `${db > 0 ? "+" : ""}${db.toFixed(1)} dB`;
}

function updateTransposedKeyBadge() {
  const el = $("mixer-key-transposed");
  const k = state.mixer.keyInfo;
  const st = state.mixer.pitch || 0;
  const noteEl = $("daw-key-circle-note");
  const subEl = $("daw-key-circle-sub");
  const shiftEl = $("daw-key-circle-shift");
  if (!k) {
    if (el) el.classList.add("hidden");
    if (noteEl) noteEl.textContent = "--";
    if (subEl) subEl.textContent = "Tom";
    if (shiftEl) shiftEl.classList.add("hidden");
    return;
  }
  const newRoot = ((k.root + st) % 12 + 12) % 12;
  const isMin = k.mode === "minor";
  const cipher = `${NOTE_NAMES_EN[newRoot]}${isMin ? "m" : ""}`;
  const ptLabel = `${NOTE_NAMES_PT[newRoot]} ${isMin ? "menor" : "Maior"}`;
  if (noteEl) noteEl.textContent = cipher;
  if (subEl) subEl.textContent = ptLabel;
  if (shiftEl) {
    if (st !== 0) {
      shiftEl.textContent = `${st > 0 ? "+" : ""}${st}`;
      shiftEl.classList.remove("hidden");
    } else {
      shiftEl.classList.add("hidden");
    }
  }
  if (!el) return;
  if (st === 0) {
    el.classList.add("hidden");
    return;
  }
  el.textContent = `→ ${cipher} (${ptLabel}, ${st > 0 ? "+" : ""}${st} st)`;
  el.classList.remove("hidden");
}

async function loadMixerKey(folder, force = false) {
  const el = $("mixer-key");
  state.mixer.keyInfo = null;
  if (el) {
    el.textContent = "Tom: ...";
    el.classList.remove("hidden");
  }
  updateTransposedKeyBadge();
  if ($("manual-key-select")) $("manual-key-select").value = "";
  try {
    const url = `/api/files/stem-key/${encodeSegment(folder)}${force ? "?force=true" : ""}`;
    const data = await apiJson(url);
    if (data && data.key && data.key.label) {
      state.mixer.keyInfo = data.key;
      if (el) {
        const conf = data.key.confidence ? ` • ${data.key.confidence}%` : "";
        el.textContent = `Tom: ${data.key.label}${conf}`;
        const tips = [];
        if (data.key.relative_label) tips.push(`Tom relativo: ${data.key.relative_label}`);
        if (data.key.tuning_cents) tips.push(`Afinação: ${data.key.tuning_cents > 0 ? "+" : ""}${data.key.tuning_cents} cents`);
        el.title = tips.join(" | ");
      }
      if ($("manual-key-select")) {
        $("manual-key-select").value = `${data.key.root}:${data.key.mode}`;
      }
      updateTransposedKeyBadge();
      if (force) showToast(`Tom recalculado: ${data.key.label}`, "success");
    } else if (el) {
      el.classList.add("hidden");
    }
  } catch {
    if (el) el.classList.add("hidden");
  }
}

function getTimelineViewDuration() {
  const base = Math.max(1, getMasterDuration());
  const z = Number(state.mixer.timelineZoom || 1.0);
  return z < 1.0 ? base / Math.max(0.25, z) : base;
}

function syncTimelineGridBackground(viewDur, rulerW) {
  const inner = $("daw-timeline-inner");
  if (!inner) return;
  const dur = Math.max(1, Number(viewDur || 60));
  const w = Math.max(300, Number(rulerW || 800));
  const bpm = Math.max(40, Number(state.mixer.targetBpm || 120));
  const gridOff = Math.max(0, Number(state.mixer.gridOffset || 0));
  const sigStr = getDawTimeSig();
  const beatsPerBar = _dawTimebase ? _dawTimebase.parseTimeSig(sigStr).num : Math.max(2, Math.min(12, Number(sigStr.split("/")[0]) || 4));
  const beatSec = _dawTimebase ? _dawTimebase.beatDurationSec(bpm, sigStr) : (60 / bpm);
  const barSec = _dawTimebase ? _dawTimebase.barDurationSec(bpm, sigStr) : (beatSec * beatsPerBar);
  const pxPerSec = w / dur;
  const barPx = barSec * pxPerSec;
  const beatPx = beatSec * pxPerSec;
  const layers = [];
  if (barPx >= 12) {
    layers.push(`repeating-linear-gradient(90deg, rgba(255,255,255,0.095) 0 1px, transparent 1px ${barPx.toFixed(3)}px)`);
    if (beatPx >= 16) {
      layers.push(`repeating-linear-gradient(90deg, rgba(255,255,255,0.035) 0 1px, transparent 1px ${beatPx.toFixed(3)}px)`);
    }
  } else {
    let mult = 2;
    while (barPx * mult < 18 && mult < 64) mult *= 2;
    const majorPx = barPx * mult;
    layers.push(`repeating-linear-gradient(90deg, rgba(255,255,255,0.08) 0 1px, transparent 1px ${majorPx.toFixed(3)}px)`);
  }
  const offsetPx = (gridOff % barSec) * pxPerSec;
  inner.style.setProperty("--tl-grid-bg", layers.join(","));
  inner.style.setProperty("--tl-grid-offset", `${offsetPx.toFixed(2)}px`);
}

function buildDawRuler(duration) {
  const ruler = $("daw-ruler");
  if (!ruler) return;
  const existingHandle = $("daw-playhead-handle");
  if (existingHandle && existingHandle.parentElement) {
    existingHandle.parentElement.removeChild(existingHandle);
  }
  ruler.innerHTML = "";
  const dur = Math.max(0, getTimelineViewDuration() || duration || 0);
  const gridOff = Math.max(0, Number(state.mixer.gridOffset || 0));
  const bpm = Math.max(40, Number(state.mixer.targetBpm || 120));
  const sigStr = getDawTimeSig();
  const beatsPerBar = _dawTimebase ? _dawTimebase.parseTimeSig(sigStr).num : Math.max(2, Math.min(12, Number(sigStr.split("/")[0]) || 4));
  const beatSec = _dawTimebase ? _dawTimebase.beatDurationSec(bpm, sigStr) : (60 / bpm);
  const barSec = _dawTimebase ? _dawTimebase.barDurationSec(bpm, sigStr) : (beatSec * beatsPerBar);
  const rulerW = Math.max(300, ruler.getBoundingClientRect().width || ruler.clientWidth || 800);

  if (dur > 0) {
    const pxPerSec = rulerW / dur;
    syncTimelineGridBackground(dur, rulerW);
    const candidates = [0.25, 0.5, 1, 2, 4, 8, 16, 32];
    let stepBars = 32;
    for (const c of candidates) {
      if (c * barSec * pxPerSec >= 56) {
        stepBars = c;
        break;
      }
    }
    const stepSec = stepBars * barSec;
    let lastLabelX = -1000;
    if (gridOff * pxPerSec >= 56) {
      const zeroTick = document.createElement("span");
      zeroTick.className = "daw-ruler-tick";
      zeroTick.style.left = "0%";
      zeroTick.textContent = "0:00";
      ruler.appendChild(zeroTick);
      lastLabelX = 0;
    }
    const totalSteps = Math.ceil(Math.max(0, dur - gridOff) / stepSec);
    for (let i = 0; i <= totalSteps; i++) {
      const tSec = gridOff + i * stepSec;
      if (tSec > dur - 0.001) break;
      const xPx = tSec * pxPerSec;
      const pct = (tSec / dur) * 100;
      const totalBeats = (tSec - gridOff) / beatSec;
      const barIdx = Math.floor((totalBeats + 1e-4) / beatsPerBar) + 1;
      const beatInBar = (Math.round(totalBeats) % beatsPerBar) + 1;
      const isBar = stepBars >= 1 || beatInBar === 1;
      const tick = document.createElement("span");
      tick.className = `daw-ruler-tick${isBar ? " is-bar" : ""}`;
      tick.style.left = `${pct.toFixed(3)}%`;
      if (xPx - lastLabelX >= 56 && xPx < rulerW - 36) {
        tick.textContent = isBar
          ? (stepBars * barSec * pxPerSec >= 92 ? `${barIdx}.1 (${formatTime(tSec)})` : `${barIdx}.1`)
          : `${barIdx}.${beatInBar}`;
        lastLabelX = xPx;
      }
      ruler.appendChild(tick);
    }
  } else {
    syncTimelineGridBackground(60, rulerW);
  }

  const playhead = document.createElement("div");
  playhead.id = "daw-playhead";
  playhead.className = "daw-playhead";
  if (existingHandle) playhead.appendChild(existingHandle);
  ruler.appendChild(playhead);
  tlDomCache = null;
  renderDawMarkers();
  renderDawLoopRegion();
  const ratio = dur > 0 ? Math.max(0, Math.min(1, getCurrentMixerTime() / dur)) : 0;
  positionGlobalPlayhead(ratio);
}

function ensureAudioContext() {
  if (!state.mixer.audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    try {
      state.mixer.audioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  if (state.mixer.audioCtx.state === "suspended") {
    state.mixer.audioCtx.resume().catch(() => {});
  }
  return state.mixer.audioCtx;
}

async function loadMixerBpm(folder) {
  const el = $("mixer-bpm");
  if (el) {
    el.textContent = "BPM: ...";
    el.classList.remove("hidden");
  }
  try {
    const data = await apiJson(`/api/files/stem-bpm/${encodeSegment(folder)}`);
    const bpm = data && data.bpm ? Math.round(Number(data.bpm)) : 120;
    state.mixer.baseBpm = bpm;
    state.mixer.targetBpm = Math.max(40, Math.min(260, Math.round(bpm * (state.mixer.speed || 1.0))));
    const sl = $("mixer-speed");
    if (sl) {
      sl.min = String(Math.max(40, Math.round(bpm * 0.5)));
      sl.max = String(Math.min(260, Math.round(bpm * 1.8)));
      sl.value = String(state.mixer.targetBpm);
      syncRangeFill(sl);
    }
    if ($("mixer-bpm-val")) $("mixer-bpm-val").textContent = `${state.mixer.targetBpm} BPM`;
    if (el) {
      if (data && data.bpm) el.textContent = `Original: ${bpm} BPM`;
      else el.classList.add("hidden");
    }
    const dur = getMasterDuration();
    if (dur > 0) buildDawRuler(dur);
  } catch {
    if (el) el.classList.add("hidden");
  }
}

function closeMixer() {
  stopMixerAudio();
  stopDawAutosaveTimer();
  state.mixer._dirty = false;
  if (_dawTransport) {
    _dawTransport.pause();
    _dawTransport.seek(0);
  }
  if (_dawPlayback) {
    _dawPlayback.disposeAll(state.mixer.audioCtx);
  }
  if (_dawHistory) _dawHistory.clear();
  if (_dawSelection) _dawSelection.clear();
  syncUndoRedoButtons();
  closePitchPreview();
  clearLoop();
  closeTrackFxWindow();
  for (const t of state.mixer.tracks) {
    t.audioBuffer = null;
    t._usingBuffer = false;
    if (t.audio) {
      try {
        t.audio.pause();
        t.audio.removeAttribute("src");
        t.audio.load();
      } catch {}
    }
    // Properly stop LFO oscillator & disconnect every Web Audio node (prevents audio leaks/glitches)
    if (t.fxNodes) {
      try { t.fxNodes.chorusLfo?.stop?.(); } catch {}
      Object.values(t.fxNodes).forEach((nd) => {
        if (nd && typeof nd.disconnect === "function") {
          try { nd.disconnect(); } catch {}
        }
      });
    }
    if (t.sendNodes) {
      Object.values(t.sendNodes).forEach((nd) => { try { nd?.disconnect?.(); } catch {} });
      t.sendNodes = null;
    }
    for (const node of [t.srcNode, t.gainNode, t.panNode, t.analyser, ...(t.eqNodes || [])]) {
      if (node && typeof node.disconnect === "function") {
        try { node.disconnect(); } catch {}
      }
    }
    t.peaks = [];
  }
  state.mixer.tracks = [];
  state.mixer.folder = null;
  state.mixer.markers = [];
  state.mixer.currentTime = 0;
  tlDomCache = null;
  renderDawMarkers();
  $("mixer-tracks").innerHTML = "";
  if ($("mixer-bpm")) $("mixer-bpm").classList.add("hidden");
  if ($("mixer-key")) $("mixer-key").classList.add("hidden");
  if ($("mixer-key-transposed")) $("mixer-key-transposed").classList.add("hidden");
  state.mixer.keyInfo = null;
  $("mixer-panel").classList.add("hidden");
  syncDawFullscreenMode();
  if ($("daw-empty-state")) $("daw-empty-state").classList.remove("hidden");
  if ($("daw-project-select")) $("daw-project-select").value = "";
  syncDawFloatingBar();
}

let tlDomCache = null;

function applyMixerVolumes() {
  const anySolo = state.mixer.tracks.some((t) => t.solo);
  const master = Math.max(0, Math.min(1, state.mixer.master ?? 1.0));
  const curTime = getCurrentMixerTime();
  for (const t of state.mixer.tracks) {
    const audible = anySolo ? t.solo && !t.muted : !t.muted;
    const ac = (!t.empty && !t._usingBuffer && t.audio) ? (t._activeClip || findActiveClipAt(t, curTime)) : null;
    const clipGain = ac ? Math.max(0, Math.min(2, Number(ac.gain ?? 1))) : 1;
    // Buffered WebAudio clips carry clip.gain on their per-clip GainNode (avoid double gain!)
    const effectiveVol = audible ? Math.max(0, Math.min(2, t.volume * master * clipGain)) : 0;
    const displayVol = audible ? Math.max(0, Math.min(1, t.volume * master)) : 0;
    if (t.gainNode) {
      smoothParam(t.gainNode.gain, effectiveVol, 0.015);
      if (t.audio) t.audio.volume = 1.0;
    } else if (t.audio) {
      t.audio.volume = Math.min(1, effectiveVol);
    }
    if (t.panNode) {
      smoothParam(t.panNode.pan, Math.max(-1, Math.min(1, t.pan || 0)), 0.015);
    }
    if (t.sendNodes && t.sends) {
      smoothParam(t.sendNodes.bus_a?.gain, audible ? Math.max(0, Math.min(1, Number(t.sends.bus_a || 0))) : 0, 0.02);
      smoothParam(t.sendNodes.bus_b?.gain, audible ? Math.max(0, Math.min(1, Number(t.sends.bus_b || 0))) : 0, 0.02);
    }
    if (t.dbEl) {
      t.dbEl.textContent = t.empty ? "Vazia" : (audible ? volumeToDb(displayVol) : "-∞ dB");
    }
    if (t.audio) {
      t.audio.playbackRate = state.mixer.speed;
    }
    t.stripEl.classList.toggle("muted-strip", !audible);
    t.muteBtn.classList.toggle("active-mute", t.muted);
    t.soloBtn.classList.toggle("active-solo", t.solo);
    window.MusiqueStudioPro?.syncMixerStripState?.(t.key);
  }
  if (state.mixer.auxBusNodes && state.mixer.buses) {
    for (const bid of ["bus_a", "bus_b"]) {
      const bn = state.mixer.auxBusNodes[bid];
      const bc = state.mixer.buses[bid];
      if (bn && bc) {
        smoothParam(bn.returnGain.gain, bc.muted ? 0 : Math.max(0, Math.min(1.5, Number(bc.volume ?? 0.6))), 0.02);
      }
    }
  }
}

function getMasterDuration() {
  let maxDur = 0;
  let hasVirtual = false;
  const sigStr = getDawTimeSig();
  const barSec = _dawTimebase
    ? _dawTimebase.barDurationSec(state.mixer.targetBpm || 120, sigStr)
    : 4 * (60 / Math.max(40, Number(state.mixer.targetBpm || 120)));
  for (const t of state.mixer.tracks) {
    if (t.kind === "midi" || t.kind === "drums") {
      hasVirtual = true;
      const totalBars = Math.max(1, Number(t.bars || 1)) * Math.max(1, Number(t.loopReps || 1));
      const barsDur = totalBars * barSec;
      const end = Math.max(0, Number(t.offset || 0)) + Math.max(32, barsDur);
      if (end > maxDur) maxDur = end;
    } else if (t.audioBuffer && Number.isFinite(t.audioBuffer.duration) && t.audioBuffer.duration > 0) {
      const { endOnTimeline } = getTrackClipBounds(t);
      const bufEnd = endOnTimeline > 0 ? endOnTimeline : (Math.max(0, Number(t.offset || 0)) + t.audioBuffer.duration);
      if (bufEnd > maxDur) maxDur = bufEnd;
    } else if (t.audio && Number.isFinite(t.audio.duration) && t.audio.duration > 0) {
      const { endOnTimeline } = getTrackClipBounds(t);
      if (endOnTimeline > maxDur) maxDur = endOnTimeline;
    }
  }
  if (maxDur > 0) return Math.max(30, maxDur + (hasVirtual ? 0 : 12));
  return hasVirtual ? 60 : 0;
}

function syncTracksToGlobalTime(globalTime, shouldPlay) {
  const baseSpeed = state.mixer.speed || 1.0;
  if (shouldPlay && _dawPlayback && state.mixer.audioCtx) {
    rescheduleDawBuffers(globalTime);
  } else if (!shouldPlay) {
    for (const t of state.mixer.tracks) t._usingBuffer = false;
  }
  for (const track of state.mixer.tracks) {
    if (!track.audio || track.empty || (shouldPlay && track._usingBuffer)) continue;
    const ac = findActiveClipAt(track, globalTime);
    track._activeClip = ac;
    if (!ac) {
      if (!track.audio.paused) {
        try { track.audio.pause(); } catch {}
      }
      continue;
    }
    const { rawDur, trimStart, effEnd, startOnTimeline } = getClipBounds(track, ac);
    const fileTarget = Math.max(trimStart, Math.min(effEnd || rawDur || 99999, trimStart + (globalTime - startOnTimeline)));
    try {
      track.audio.playbackRate = baseSpeed;
      if (Math.abs((track.audio.currentTime || 0) - fileTarget) > 0.12) {
        track.audio.currentTime = fileTarget;
        track._lastResyncPerf = performance.now();
      }
    } catch {}
    if (shouldPlay && track.audio.paused) {
      track.audio.play().catch(() => {});
    }
  }
  applyMixerVolumes();
}

function getTimelineLaneRect() {
  const wrap = document.querySelector(".daw-tracks-wrap");
  const ruler = $("daw-ruler");
  if (ruler) {
    const rr = ruler.getBoundingClientRect();
    if (rr.width > 40) {
      const wr = wrap ? wrap.getBoundingClientRect() : rr;
      return {
        left: rr.left - wr.left,
        width: Math.max(40, rr.width),
        absLeft: rr.left,
      };
    }
  }
  if (!wrap) return { left: 296, width: 600, absLeft: 296 };
  const wr = wrap.getBoundingClientRect();
  const sampleLane = wrap.querySelector(".track-clips-layer, .track-virtual-layer, .track-wave-col");
  if (sampleLane) {
    const lr = sampleLane.getBoundingClientRect();
    if (lr.width > 40) {
      return {
        left: lr.left - wr.left,
        width: Math.max(40, lr.width),
        absLeft: lr.left,
      };
    }
  }
  const headW = state.mixer.tcpWidth || (window.innerWidth <= 980 ? 220 : 296);
  return { left: headW, width: Math.max(40, wr.width - headW), absLeft: wr.left + headW };
}

function positionGlobalPlayhead(ratio) {
  const dom = getTlDomCache();
  const r = Math.max(0, Math.min(1, Number(ratio) || 0));
  if (dom.playhead) dom.playhead.style.left = `${(r * 100).toFixed(3)}%`;
  if (dom.gPlayhead && window.innerWidth > 640) {
    const lane = getTimelineLaneRect();
    const phLeft = lane.left + lane.width * r;
    dom.gPlayhead.style.display = "block";
    dom.gPlayhead.style.left = `${phLeft.toFixed(2)}px`;
    // Smooth playhead auto-scroll while playing (yields to manual user scrolling)
    if (state.mixer.playing && state.mixer.autoScroll && performance.now() > (state.mixer._manualScrollUntil || 0)) {
      const tlScroll = $("daw-timeline-scroll");
      if (tlScroll && tlScroll.scrollWidth > tlScroll.clientWidth + 4) {
        const headW = state.mixer.tcpWidth || 296;
        const visLaneW = Math.max(120, tlScroll.clientWidth - headW);
        const phInLane = lane.width * r;
        const sLeft = tlScroll.scrollLeft;
        if (phInLane > sLeft + visLaneW * 0.88 || phInLane < sLeft + 20) {
          tlScroll.scrollLeft = Math.max(0, phInLane - visLaneW * 0.2);
        }
      }
    }
  }
}

function seekMixerTo(seconds) {
  const dur = getMasterDuration();
  const viewDur = getTimelineViewDuration();
  const target = Math.max(0, dur > 0 ? Math.min(dur, seconds) : seconds);
  state.mixer.currentTime = target;
  state.mixer._lastFramePos = target;
  if (_dawTransport) {
    _dawTransport.seek(target);
  }
  const hasLegacyActive = state.mixer.playing && state.mixer.tracks.some((t) => !t.empty && t.audio && !t.audioBuffer);
  if (hasLegacyActive && state.mixer.masterGain) {
    smoothParam(state.mixer.masterGain.gain, 0.0001, 0.003);
  }
  if (state.mixer.playing) {
    state.mixer.playOriginTime = target;
    state.mixer.playOriginPerf = performance.now();
  }
  syncTracksToGlobalTime(target, state.mixer.playing);
  if (hasLegacyActive && state.mixer.masterGain) {
    setTimeout(() => {
      if (state.mixer.masterGain) smoothParam(state.mixer.masterGain.gain, 1.0, 0.012);
    }, 18);
  }
  const dom = getTlDomCache();
  if (dom.seekBar) { dom.seekBar.value = String(target); syncRangeFill(dom.seekBar); }
  if (dom.timeCurrent) dom.timeCurrent.textContent = formatTimeDaw(target);
  const ratio = viewDur > 0 ? target / viewDur : 0;
  positionGlobalPlayhead(ratio);
  if (dom.barBeat) {
    const gridOff = Math.max(0, Number(state.mixer.gridOffset || 0));
    const bpm = Math.max(40, Number(state.mixer.targetBpm || 120));
    if (_dawTimebase) {
      dom.barBeat.textContent = _dawTimebase.secondsToBarBeat(target, bpm, getDawTimeSig(), gridOff).text;
    } else {
      const rel = Math.max(0, target - gridOff);
      const totalBeats = rel / (60 / bpm);
      dom.barBeat.textContent = `${Math.floor(totalBeats / 4) + 1}.${Math.floor(totalBeats % 4) + 1}.${String(Math.floor((totalBeats - Math.floor(totalBeats)) * 100)).padStart(2, "0")}`;
    }
  }
  window.MusiqueStudioPro?.onTick?.(target);
  window.MusiqueStudioPro?.onSeek?.(target);
  for (const t of state.mixer.tracks) {
    if (!t.empty) drawWaveform(t, ratio);
  }
}

function getTlDomCache() {
  if (!tlDomCache) {
    tlDomCache = {
      seekBar: $("seek-bar"),
      timeTotal: $("time-total"),
      timeCurrent: $("time-current"),
      playhead: $("daw-playhead"),
      gPlayhead: $("daw-global-playhead"),
      barBeat: $("daw-lcd-barbeat"),
      status: $("daw-play-status"),
      vuL: $("master-vu-l"),
      vuR: $("master-vu-r"),
      reaperVu: $("reaper-master-vu"),
    };
  }
  return tlDomCache;
}

function updateMixerTimeline() {
  if (!state.mixer.tracks.length) return;
  const dom = getTlDomCache();
  const duration = getMasterDuration();
  if (duration > 0) {
    if (dom.seekBar) dom.seekBar.max = String(duration);
    if (dom.timeTotal) dom.timeTotal.textContent = formatTimeDaw(duration);
  }
  let cur = state.mixer.playing ? getCurrentMixerTime() : Number(state.mixer.currentTime || 0);
  const prevPos = Number(state.mixer._lastFramePos ?? cur);
  if (state.mixer.playing && duration > 0 && cur >= duration) {
    stopMixerAudio();
    seekMixerTo(0);
    return;
  }
  const hasLoop = state.mixer.loopA !== null && state.mixer.loopB !== null && state.mixer.loopB > state.mixer.loopA + 0.05;
  if (state.mixer.playing && hasLoop) {
    if (cur < prevPos - 0.05 && prevPos <= state.mixer.loopB + 0.5) {
      // DawTransport wrapped seamlessly inside getPosition(); reschedule audio buffers at wrapped position
      syncTracksToGlobalTime(cur, true);
    } else if (cur >= state.mixer.loopB) {
      seekMixerTo(state.mixer.loopA);
      return;
    }
  }
  state.mixer._lastFramePos = cur;
  state.mixer.currentTime = cur;
  window.MusiqueStudioPro?.onTick?.(cur);
  window.MusiqueStudioPro?.onPlaybackTick?.(cur, state.mixer.playing);
  if (!state.mixer.seeking) {
    if (dom.seekBar) { dom.seekBar.value = String(cur); syncRangeFill(dom.seekBar); }
    if (dom.timeCurrent) dom.timeCurrent.textContent = formatTimeDaw(cur);
  }

  const viewDur = getTimelineViewDuration();
  const ratio = viewDur > 0 ? cur / viewDur : 0;
  positionGlobalPlayhead(ratio);
  if (dom.barBeat) {
    const gridOff = Math.max(0, Number(state.mixer.gridOffset || 0));
    const bpm = Math.max(40, Number(state.mixer.targetBpm || 120));
    if (_dawTimebase) {
      dom.barBeat.textContent = _dawTimebase.secondsToBarBeat(cur, bpm, getDawTimeSig(), gridOff).text;
    } else {
      const rel = Math.max(0, cur - gridOff);
      const totalBeats = rel / (60 / bpm);
      dom.barBeat.textContent = `${Math.floor(totalBeats / 4) + 1}.${Math.floor(totalBeats % 4) + 1}.${String(Math.floor((totalBeats - Math.floor(totalBeats)) * 100)).padStart(2, "0")}`;
    }
  }
  if (dom.status) {
    dom.status.textContent = state.mixer.playing ? "[Tocando]" : "[Parado]";
    dom.status.classList.toggle("is-playing", Boolean(state.mixer.playing));
  }

  if (state.mixer.playing && state.mixer.masterAnalyserL && state.mixer.masterAnalyserR) {
    if (!state.mixer.masterBufL) state.mixer.masterBufL = new Uint8Array(state.mixer.masterAnalyserL.fftSize);
    if (!state.mixer.masterBufR) state.mixer.masterBufR = new Uint8Array(state.mixer.masterAnalyserR.fftSize);
    state.mixer.masterAnalyserL.getByteTimeDomainData(state.mixer.masterBufL);
    state.mixer.masterAnalyserR.getByteTimeDomainData(state.mixer.masterBufR);
    let pL = 0, pR = 0;
    for (let j = 0; j < state.mixer.masterBufL.length; j += 2) {
      const aL = Math.abs(state.mixer.masterBufL[j] - 128) / 128;
      const aR = Math.abs(state.mixer.masterBufR[j] - 128) / 128;
      if (aL > pL) pL = aL;
      if (aR > pR) pR = aR;
    }
    if (dom.vuL) dom.vuL.style.width = `${Math.min(100, Math.round(pL * 180))}%`;
    if (dom.vuR) dom.vuR.style.width = `${Math.min(100, Math.round(pR * 180))}%`;
    const mPctL = Math.min(100, Math.round(pL * 180));
    const mPctR = Math.min(100, Math.round(pR * 180));
    const mVuL = $("reaper-master-vu-l");
    const mVuR = $("reaper-master-vu-r");
    if (mVuL) mVuL.style.height = `${mPctL}%`;
    if (mVuR) mVuR.style.height = `${mPctR}%`;
    if (dom.reaperVu) dom.reaperVu.style.height = `${Math.max(mPctL, mPctR)}%`;
  }
  if (state.mixer.auxBusNodes) {
    for (const bid of ["bus_a", "bus_b"]) {
      const bn = state.mixer.auxBusNodes[bid];
      const vuEl = $(`aux-vu-${bid}`);
      if (!bn || !vuEl) continue;
      if (state.mixer.playing && bn.analyser) {
        if (!bn.vuBuf) bn.vuBuf = new Uint8Array(bn.analyser.fftSize);
        bn.analyser.getByteTimeDomainData(bn.vuBuf);
        let pk = 0;
        for (let j = 0; j < bn.vuBuf.length; j += 2) {
          const a = Math.abs(bn.vuBuf[j] - 128) / 128;
          if (a > pk) pk = a;
        }
        vuEl.style.height = `${Math.min(100, Math.round(pk * 180))}%`;
      } else {
        vuEl.style.height = "0%";
      }
    }
  }
  for (const t of state.mixer.tracks) {
    // Do NOT redraw <canvas> waveforms at 60fps during playback -> eliminates main-thread stutter!
    // Live VU meter update via Web Audio AnalyserNode
    if (t.vuFill && t.analyser) {
      if (state.mixer.playing) {
        if (!t.vuBuf) t.vuBuf = new Uint8Array(t.analyser.fftSize);
        t.analyser.getByteTimeDomainData(t.vuBuf);
        let peak = 0;
        let peakR = 0;
        for (let j = 0; j < t.vuBuf.length; j += 2) {
          const amp = Math.abs(t.vuBuf[j] - 128) / 128;
          if (amp > peak) peak = amp;
          if (j % 4 === 2 && amp > peakR) peakR = amp;
        }
        const pctL = Math.min(100, Math.round(peak * 180));
        const pctR = Math.min(100, Math.round((peakR || peak * 0.94) * 180));
        t.vuFill.style.width = `${pctL}%`;
        if (t.consoleVuFillL) t.consoleVuFillL.style.height = `${pctL}%`;
        if (t.consoleVuFillR) t.consoleVuFillR.style.height = `${pctR}%`;
        if (t.consoleVuFill) t.consoleVuFill.style.height = `${pctL}%`;
        if (t.consoleVuPeakL || t.consoleVuPeakR) {
          t._vuPeakL = Math.max(pctL, (t._vuPeakL || 0) - 0.8);
          t._vuPeakR = Math.max(pctR, (t._vuPeakR || 0) - 0.8);
          if (t.consoleVuPeakL) { t.consoleVuPeakL.style.bottom = `${Math.round(t._vuPeakL)}%`; t.consoleVuPeakL.style.opacity = t._vuPeakL > 4 ? "0.9" : "0"; }
          if (t.consoleVuPeakR) { t.consoleVuPeakR.style.bottom = `${Math.round(t._vuPeakR)}%`; t.consoleVuPeakR.style.opacity = t._vuPeakR > 4 ? "0.9" : "0"; }
        }
      } else {
        t.vuFill.style.width = "0%";
        if (t.consoleVuFillL) t.consoleVuFillL.style.height = "0%";
        if (t.consoleVuFillR) t.consoleVuFillR.style.height = "0%";
        if (t.consoleVuFill) t.consoleVuFill.style.height = "0%";
        if (t.consoleVuPeakL) t.consoleVuPeakL.style.opacity = "0";
        if (t.consoleVuPeakR) t.consoleVuPeakR.style.opacity = "0";
        t._vuPeakL = 0; t._vuPeakR = 0;
      }
    }
  }

  if (state.mixer.playing) {
    const baseSpeed = state.mixer.speed || 1.0;
    const nowPerf = performance.now();
    const anySolo = state.mixer.tracks.some((x) => x.solo);
    const masterVol = Math.max(0, Math.min(1, state.mixer.master ?? 1.0));
    let gainChanged = false;
    for (const t of state.mixer.tracks) {
      applyTrackAutomationAt(t, cur, anySolo, masterVol);
      if (!t.audio || t.empty || t._usingBuffer) continue;
      const ac = findActiveClipAt(t, cur);
      if (ac !== t._activeClip) {
        t._activeClip = ac;
        gainChanged = true;
      }
      if (!ac) {
        if (!t.audio.paused) { try { t.audio.pause(); } catch {} }
        continue;
      }
      const { trimStart, effEnd, startOnTimeline } = getClipBounds(t, ac);
      const fileTarget = trimStart + (cur - startOnTimeline);
      if (t.audio.paused) {
        try { t.audio.currentTime = Math.min(fileTarget, effEnd || fileTarget); t.audio.playbackRate = baseSpeed; } catch {}
        t.audio.play().catch(() => {});
        t._lastResyncPerf = nowPerf;
      } else if (!t.audio.seeking) {
        const drift = (t.audio.currentTime || 0) - fileTarget;
        const absDrift = Math.abs(drift);
        if (absDrift > 0.35 && (nowPerf - (t._lastResyncPerf || 0)) > 2000) {
          try { t.audio.currentTime = fileTarget; t.audio.playbackRate = baseSpeed; } catch {}
          t._lastResyncPerf = nowPerf;
        } else if (absDrift > 0.06) {
          const nextRate = baseSpeed * (drift > 0 ? 0.985 : 1.015);
          if (Math.abs((t.audio.playbackRate || baseSpeed) - nextRate) > 0.005) {
            try { t.audio.playbackRate = nextRate; } catch {}
          }
        } else if (Math.abs((t.audio.playbackRate || baseSpeed) - baseSpeed) > 0.005) {
          try { t.audio.playbackRate = baseSpeed; } catch {}
        }
      }
    }
    if (gainChanged) applyMixerVolumes();
    state.mixer.rafId = requestAnimationFrame(updateMixerTimeline);
  }
}

async function exportMixerMix(format = "mp3", triggerBtn = null, sampleRate = 48000) {
  if (!state.mixer.folder || !state.mixer.tracks.length) return;
  const fmtNorm = ["mp3", "wav", "wav24", "flac"].includes(format) ? format : "mp3";
  const ext = fmtNorm === "flac" ? "flac" : fmtNorm === "mp3" ? "mp3" : "wav";
  const btn = triggerBtn || $(fmtNorm === "mp3" ? "btn-exp-mp3" : "btn-exp-wav");
  const prev = btn ? btn.textContent : "";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Exportando...";
  }

  const anySolo = state.mixer.tracks.some((t) => t.solo);
  const tracks = state.mixer.tracks.filter((t) => !t.empty && t.filename).map((t) => ({
    filename: t.filename,
    volume: t.volume,
    offset: Math.round((Number(t.offset || 0)) * 1000) / 1000,
    trim_start: Math.max(0, Math.round((Number(t.trimStart || 0)) * 1000) / 1000),
    trim_end: (t.trimEnd != null && Number(t.trimEnd) > Number(t.trimStart || 0) + 0.05) ? Math.round(Number(t.trimEnd) * 1000) / 1000 : null,
    clips: serializeTrackClips(t),
    pan: t.pan ?? 0,
    solo: Boolean(t.solo),
    muted: anySolo ? !(t.solo && !t.muted) : t.muted,
    eq: [...(t.eqGains || [0, 0, 0])],
  }));

  try {
    const saveLocal = isLocalDesktopClient();
    const res = await fetch("/api/mixer/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        folder: state.mixer.folder,
        tracks,
        output_format: fmtNorm,
        sample_rate: Number(sampleRate || 48000),
        speed: state.mixer.speed,
        pitch_semitones: state.mixer.pitch,
        eq_gains: state.mixer.eqGains,
        eq_enabled: state.mixer.eqEnabled,
        save_to_disk: saveLocal,
      }),
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.detail || `Erro HTTP ${res.status}`);
    }
    if (saveLocal) {
      const info = await res.json();
      await loadLibrary();
      if ($("daw-export-modal")) $("daw-export-modal").classList.add("hidden");
      showToastCard({
        title: `Mix ${ext.toUpperCase()} salva!`,
        message: `Salvo em: ${info.saved_path}`,
        type: "success",
        duration: 7500,
      });
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${state.mixer.folder}_mix.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    if ($("daw-export-modal")) $("daw-export-modal").classList.add("hidden");
    showToast(`Mix ${ext.toUpperCase()} exportada com sucesso!`, "success");
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = prev;
    }
  }
}

const DAW_EXPORT_META = {
  reaper: {
    badge: "REAPER (.RPP)",
    short: "REAPER (.RPP)",
    btn: "Exportar para REAPER",
    desc: "Cria a pasta <Música> - REAPER com .rpp + Audio/ pronta para abrir com 2 cliques. No celular, baixa em ZIP.",
  },
  fl_studio: {
    badge: "FL STUDIO (.FLP)",
    short: "FL Studio (.FLP — Projeto Nativo)",
    btn: "Exportar para FL Studio",
    desc: "Gera projeto nativo .flp (FLhd/FLdt) com todos os canais de áudio alinhados + WAVs na mesma pasta (ou Zipped Loop Package no ZIP) + TempoMap MIDI.",
  },
  ableton: {
    badge: "ABLETON LIVE (.ALS)",
    short: "Ableton Live (.ALS — Projeto Nativo)",
    btn: "Exportar para Ableton",
    desc: "Gera projeto nativo .als com tracks, volumes, pan, BPM e clipes referenciando Samples/Imported/ — pronto para abrir direto no Ableton Live.",
  },
  logic: {
    badge: "LOGIC PRO (.DAWPROJECT)",
    short: "Logic Pro / GarageBand",
    btn: "Exportar para Logic",
    desc: "Gera stems WAV 44.1kHz + projeto .dawproject + _TempoMap.mid + guia rápido para Logic Pro e GarageBand.",
  },
  dawproject: {
    badge: "DAWPROJECT",
    short: "DAWproject (Studio One / Bitwig / Cubase 14+)",
    btn: "Exportar .dawproject",
    desc: "Arquivo universal .dawproject com faixas, volumes, panorâmica, mudo/solo e BPM prontos para abrir direto.",
  },
  cubase_protools: {
    badge: "CUBASE / PRO TOOLS",
    short: "Cubase / Pro Tools / Outras DAWs",
    btn: "Exportar WAV Pro",
    desc: "Gera pacote profissional WAV 44.1kHz PCM 16-bit + mapa de tempo MIDI + ficha técnica da mix.",
  },
};

function syncDawExportUI() {
  const target = $("exp-daw-target")?.value || "reaper";
  const info = DAW_EXPORT_META[target] || DAW_EXPORT_META.reaper;
  if ($("exp-daw-badge")) $("exp-daw-badge").textContent = info.badge;
  if ($("exp-daw-desc")) $("exp-daw-desc").textContent = info.desc;
  if ($("btn-exp-reaper")) $("btn-exp-reaper").textContent = info.btn;
}

async function exportDawProject(dawTarget = null, itemOverride = null) {
  const folder = itemOverride ? itemOverride.folder : state.mixer.folder;
  if (!folder) return;
  const daw = dawTarget || $("exp-daw-target")?.value || "reaper";
  const info = DAW_EXPORT_META[daw] || DAW_EXPORT_META.reaper;
  const isModalTrigger = !itemOverride;
  const btn = isModalTrigger ? $("btn-exp-reaper") : null;
  const prev = btn ? btn.textContent : "";
  const bakeFx = isModalTrigger ? Boolean($("exp-reaper-bake")?.checked) : false;

  if (btn) {
    btn.disabled = true;
    btn.textContent = bakeFx ? "Renderizando e gerando..." : `Gerando (${info.badge})...`;
  } else {
    showToast(`Exportando "${itemOverride.source_name || folder}" para ${info.short}...`);
  }

  const tracks = itemOverride
    ? (itemOverride.stems || []).map((s) => ({
        filename: s.filename,
        label: s.label || s.key || s.filename.replace(/\.[^.]+$/, ""),
        volume: 1.0,
        pan: 0.0,
        muted: false,
        solo: false,
        eq: [0, 0, 0],
      }))
    : state.mixer.tracks.map((t) => ({
        filename: t.empty ? "" : (t.filename || ""),
        label: t.label || (t.filename ? t.filename.replace(/\.[^.]+$/, "") : "Track Vazia"),
        empty: Boolean(t.empty),
        offset: Math.round((Number(t.offset || 0)) * 1000) / 1000,
        volume: t.volume,
        pan: t.pan ?? 0,
        muted: Boolean(t.muted),
        solo: Boolean(t.solo),
        eq: [...(t.eqGains || [0, 0, 0])],
      }));

  if (!tracks.length) {
    if (btn) { btn.disabled = false; btn.textContent = prev; }
    return;
  }

  try {
    const saveLocal = isLocalDesktopClient();
    const res = await fetch("/api/mixer/export-daw", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        daw,
        folder,
        tracks,
        master_volume: itemOverride ? 1.0 : (state.mixer.master ?? 1.0),
        bpm: itemOverride ? 120 : (state.mixer.baseBpm || 120),
        speed: itemOverride ? 1.0 : (state.mixer.speed || 1.0),
        pitch_semitones: itemOverride ? 0 : (state.mixer.pitch || 0),
        eq_gains: itemOverride ? null : state.mixer.eqGains,
        eq_enabled: itemOverride ? false : state.mixer.eqEnabled,
        bake_fx: bakeFx,
        save_to_disk: saveLocal,
        markers: itemOverride ? (itemOverride.markers || null) : [...(state.mixer.markers || [])],
      }),
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.detail || `Erro HTTP ${res.status}`);
    }
    if (saveLocal) {
      const out = await res.json();
      if ($("daw-export-modal")) $("daw-export-modal").classList.add("hidden");
      showToastCard({
        title: `Exportado para ${out.daw_name || info.short}!`,
        message: `Salvo em: ${out.saved_path}`,
        type: "success",
        duration: 8500,
      });
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const ext = daw === "dawproject" ? "dawproject" : "zip";
    a.download = `${folder}_${daw}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    if ($("daw-export-modal")) $("daw-export-modal").classList.add("hidden");
    showToastCard({
      title: `Pacote ${info.badge} pronto!`,
      message: daw === "dawproject"
        ? "Abra o arquivo .dawproject direto no Studio One, Bitwig ou Cubase 14+."
        : "Extraia o ZIP e siga as instruções incluídas.",
      type: "success",
      duration: 5500,
    });
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = prev || info.btn;
    }
  }
}

async function exportReaperProject() {
  return exportDawProject("reaper");
}

function setPitchStatus(text, mode = "") {
  const el = $("mixer-pitch-status");
  if (!el) return;
  el.textContent = text;
  el.classList.remove("is-processing", "is-applied");
  if (mode === "processing") el.classList.add("is-processing");
  else if (mode === "applied") el.classList.add("is-applied");
}

async function swapMixerTrackSources(urlBuilder) {
  const tracks = state.mixer.tracks.filter((t) => !t.empty && t.audio);
  if (!tracks.length) return;
  const curTime = getCurrentMixerTime();
  const wasPlaying = state.mixer.playing;
  const speed = state.mixer.speed || 1.0;

  if (_dawPlayback) _dawPlayback.disposeAll(state.mixer.audioCtx);
  for (const t of tracks) {
    t.audioBuffer = null;
    t._usingBuffer = false;
    try { t.audio.pause(); } catch {}
  }

  await Promise.all(
    tracks.map((t) => new Promise((resolve) => {
      const nextUrl = urlBuilder(t);
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        t.audio.removeEventListener("loadedmetadata", done);
        t.audio.removeEventListener("canplay", done);
        t.audio.removeEventListener("error", done);
        resolve();
      };
      const timer = setTimeout(done, 4500);
      t.audio.addEventListener("loadedmetadata", () => { clearTimeout(timer); done(); }, { once: true });
      t.audio.addEventListener("canplay", () => { clearTimeout(timer); done(); }, { once: true });
      t.audio.addEventListener("error", () => { clearTimeout(timer); done(); }, { once: true });
      t.audio.preservesPitch = true;
      t.audio.src = nextUrl;
      t.audio.load();
    }))
  );

  for (const t of tracks) {
    try {
      const dur = Number.isFinite(t.audio.duration) ? t.audio.duration : 0;
      t.audio.currentTime = dur > 0 ? Math.min(curTime, Math.max(0, dur - 0.05)) : curTime;
      t.audio.playbackRate = speed;
    } catch {}
  }

  if (wasPlaying) {
    try {
      const ctx = ensureAudioContext();
      if (ctx && ctx.state === "suspended") ctx.resume().catch(() => {});
    } catch {}
    for (const t of tracks) {
      t.audio.play().catch(() => {});
    }
    updateMixerTimeline();
  }
}

function setMixerPitch(semitones) {
  const st = Math.max(-12, Math.min(12, Math.round(Number(semitones) || 0)));
  state.mixer.pitch = st;
  state.mixer.appliedPitch = st;
  const sign = st > 0 ? "+" : "";
  if ($("mixer-pitch")) {
    $("mixer-pitch").value = String(st);
    syncRangeFill($("mixer-pitch"));
  }
  if ($("mixer-pitch-val")) $("mixer-pitch-val").textContent = `${sign}${st} st`;
  updateTransposedKeyBadge();
  try {
    ensureMasterBus();
    updatePitchBypassRouting(st);
    if (state.mixer.pitchShifter) state.mixer.pitchShifter.setSemitones(st);
  } catch {}
  setPitchStatus(st === 0 ? "Original" : "Ao vivo ✓", st === 0 ? "" : "applied");
}

function applyProcessedPitch(semitones) {
  setMixerPitch(semitones);
}

function resetMixerFx() {
  state.mixer.speed = 1.0;
  state.mixer.targetBpm = state.mixer.baseBpm || 120;
  state.mixer.pitch = 0;
  if ($("mixer-speed")) {
    $("mixer-speed").value = String(state.mixer.targetBpm);
    syncRangeFill($("mixer-speed"));
  }
  if ($("mixer-bpm-val")) $("mixer-bpm-val").textContent = `${state.mixer.targetBpm} BPM`;
  if ($("mixer-pitch")) {
    $("mixer-pitch").value = "0";
    syncRangeFill($("mixer-pitch"));
  }
  if ($("mixer-pitch-val")) $("mixer-pitch-val").textContent = "0 st";
  clearTimeout(state.mixer.pitchDebounceTimer);
  if (state.mixer.appliedPitch !== 0) {
    applyProcessedPitch(0);
  } else {
    setPitchStatus("Original");
  }
  updateTransposedKeyBadge();
  applyMixerVolumes();
}

function openMixer(stemMeta) {
  closeMixer();
  state.mixer.folder = stemMeta.folder;
  const savedState = stemMeta.daw_state && typeof stemMeta.daw_state === "object" ? stemMeta.daw_state : null;
  const savedTracksMap = {};
  if (savedState && Array.isArray(savedState.tracks)) {
    for (const st of savedState.tracks) {
      if (st.key) savedTracksMap[String(st.key).toLowerCase()] = st;
      if (st.filename) savedTracksMap[String(st.filename).replace(/\.[^.]+$/, "").toLowerCase()] = st;
    }
  }

  $("mixer-title").textContent = stemMeta.source_name || stemMeta.folder;
  const devInfo = stemMeta.fallback_to_cpu ? " • CPU (fallback)" : stemMeta.device === "cpu" ? " • CPU" : "";
  $("mixer-subtitle").textContent = `${MODE_SHORT[stemMeta.mode] || stemMeta.mode} • ${(stemMeta.format || "mp3").toUpperCase()}${devInfo}`;
  const zipHref = `/api/files/stem-zip/${encodeSegment(stemMeta.folder)}`;
  if ($("btn-mixer-zip")) $("btn-mixer-zip").href = zipHref;
  if ($("btn-exp-zip")) $("btn-exp-zip").href = zipHref;
  $("time-current").textContent = "0:00";
  $("time-total").textContent = "0:00";
  $("seek-bar").value = "0";

  // Reset or restore global DAW state (master, speed, pitch, EQ, loop, markers)
  if (savedState) {
    state.mixer.master = Math.max(0, Math.min(1, Number(savedState.master ?? 1.0)));
    state.mixer.speed = Math.max(0.5, Math.min(2.0, Number(savedState.speed ?? 1.0)));
    state.mixer.pitch = Math.max(-12, Math.min(12, Math.round(Number(savedState.pitch ?? 0))));
    state.mixer.eqEnabled = savedState.eq_enabled !== false;
    state.mixer.eqGains = Array.isArray(savedState.eq_gains) && savedState.eq_gains.length === 5
      ? savedState.eq_gains.map((g) => Math.max(-12, Math.min(12, Number(g) || 0)))
      : [0, 0, 0, 0, 0];
    state.mixer.loopA = typeof savedState.loopA === "number" ? savedState.loopA : null;
    state.mixer.loopB = typeof savedState.loopB === "number" ? savedState.loopB : null;
    state.mixer.gridOffset = Math.max(0, Number(savedState.grid_offset || 0));
    state.mixer.markers = Array.isArray(savedState.markers)
      ? [...savedState.markers]
      : (Array.isArray(stemMeta.markers) ? [...stemMeta.markers] : []);
    if (savedState.buses && typeof savedState.buses === "object") {
      state.mixer.buses = {
        bus_a: Object.assign({ label: "AUX A • Rev", volume: 0.65, muted: false, kind: "reverb" }, savedState.buses.bus_a || {}),
        bus_b: Object.assign({ label: "AUX B • Dly", volume: 0.55, muted: false, kind: "delay" }, savedState.buses.bus_b || {}),
      };
    }
  } else {
    state.mixer.master = 1.0;
    state.mixer.speed = 1.0;
    state.mixer.pitch = 0;
    state.mixer.gridOffset = 0.0;
    state.mixer.markers = Array.isArray(stemMeta.markers) ? [...stemMeta.markers] : [];
  }
  if ($("daw-grid-origin-val")) {
    const go = Number(state.mixer.gridOffset || 0);
    $("daw-grid-origin-val").textContent = `1.1: ${go.toFixed(2)}s`;
    $("daw-grid-origin-val").classList.toggle("hidden", go < 0.01);
  }
  if ($("btn-daw-reset-grid-origin")) {
    $("btn-daw-reset-grid-origin").classList.toggle("hidden", Number(state.mixer.gridOffset || 0) < 0.01);
  }
  if ($("mixer-master")) { $("mixer-master").value = String(state.mixer.master); }
  if ($("mixer-master-val")) $("mixer-master-val").textContent = `${Math.round(state.mixer.master * 100)}%`;
  state.mixer.targetBpm = Math.max(40, Math.min(260, Math.round((state.mixer.baseBpm || 120) * (state.mixer.speed || 1.0))));
  if ($("mixer-speed")) $("mixer-speed").value = String(state.mixer.targetBpm);
  if ($("mixer-bpm-val")) $("mixer-bpm-val").textContent = `${state.mixer.targetBpm} BPM`;
  state.mixer.appliedPitch = 0;
  state.mixer.pitchReqSeq = (state.mixer.pitchReqSeq || 0) + 1;
  clearTimeout(state.mixer.pitchDebounceTimer);
  if ($("mixer-pitch")) $("mixer-pitch").value = String(state.mixer.pitch);
  if ($("mixer-pitch-val")) $("mixer-pitch-val").textContent = `${state.mixer.pitch > 0 ? "+" : ""}${state.mixer.pitch} st`;
  setPitchStatus("Original");
  updateLoopButtons();

  const container = $("mixer-tracks");
  container.innerHTML = "";

  for (let stemIdx = 0; stemIdx < stemMeta.stems.length; stemIdx++) {
    const stem = stemMeta.stems[stemIdx];
    const trackKind = String(stem.kind || (stem.empty || !String(stem.filename || "").trim() ? "empty" : "audio")).toLowerCase();
    const isMidiTrack = trackKind === "midi";
    const isDrumTrack = trackKind === "drums";
    const isEmptyTrack = trackKind === "empty" && !isMidiTrack && !isDrumTrack;
    const isVirtualTrack = isMidiTrack || isDrumTrack;
    const color = isMidiTrack ? "#e89c4f" : isDrumTrack ? "#38bdf8" : (STEM_COLORS[stem.key] || (isEmptyTrack ? "#71717a" : "#a5b4fc"));
    let audio = null;
    if (!isEmptyTrack && !isVirtualTrack) {
      audio = new Audio(`/api/files/stem/${encodeSegment(stemMeta.folder)}/${encodeSegment(stem.filename)}`);
      audio.preload = "auto";
      audio.preservesPitch = true;
      audio.addEventListener("loadedmetadata", () => {
        const dur = getMasterDuration();
        if (dur > 0) {
          $("seek-bar").max = String(dur);
          $("time-total").textContent = formatTimeDaw(dur);
          buildDawRuler(dur);
        }
        clearTimeout(state.mixer._metaRefreshTimer);
        state.mixer._metaRefreshTimer = setTimeout(() => refreshAllTrackWaveforms(), 60);
      });
    }

    const strip = document.createElement("div");
    strip.className = "stem-strip";
    strip.style.setProperty("--track-color", color);
    if (isEmptyTrack) strip.classList.add("is-empty-track");

    const labelWrap = document.createElement("div");
    labelWrap.className = "stem-label-wrap";
    const dot = document.createElement("span");
    dot.className = "stem-dot";
    dot.style.background = color;
    const nameEl = document.createElement("span");
    nameEl.className = "stem-name";
    nameEl.textContent = stem.label || stem.key || `Track ${stemIdx + 1}`;
    nameEl.title = "Duplo clique para renomear esta faixa";
    labelWrap.append(dot, nameEl);

    const msBtns = document.createElement("div");
    msBtns.className = "ms-btns";
    const muteBtn = document.createElement("button");
    muteBtn.type = "button";
    muteBtn.className = "ms-btn";
    muteBtn.textContent = "M";
    muteBtn.title = "Silenciar (Mute)";

    const soloBtn = document.createElement("button");
    soloBtn.type = "button";
    soloBtn.className = "ms-btn";
    soloBtn.textContent = "S";
    soloBtn.title = "Ouvir só esta faixa (Solo)";
    const armBtn = document.createElement("button");
    armBtn.type = "button";
    armBtn.className = "ms-btn ms-btn-arm";
    armBtn.textContent = "●";
    armBtn.title = "Armar faixa para gravação (evita sobrescrever outra faixa)";
    const monBtn = document.createElement("button");
    monBtn.type = "button";
    monBtn.className = "ms-btn ms-btn-mon";
    monBtn.textContent = "🎧";
    monBtn.title = "Monitor de entrada ao vivo (se ouvir antes de gravar)";
    armBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
    monBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
    armBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const trObj = state.mixer.tracks.find((x) => x.key === stem.key);
      if (trObj) toggleTrackRecordArm(trObj);
    });
    monBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const trObj = state.mixer.tracks.find((x) => x.key === stem.key);
      if (trObj) toggleTrackInputMonitor(trObj);
    });
    msBtns.append(armBtn, monBtn, muteBtn, soloBtn);

    const savedTr = savedTracksMap[String(stem.key || "").toLowerCase()]
      || savedTracksMap[String(stem.filename || "").replace(/\.[^.]+$/, "").toLowerCase()]
      || null;
    const initVol = savedTr ? Math.max(0, Math.min(1, Number(savedTr.volume ?? 0.5))) : 0.5;
    const initPan = savedTr ? Math.max(-1, Math.min(1, Number(savedTr.pan ?? 0))) : 0;
    const initMuted = savedTr ? Boolean(savedTr.muted) : false;
    const initSolo = savedTr ? Boolean(savedTr.solo) : false;
    const initOffset = Math.max(0, Math.min(600, Number(savedTr?.offset ?? stem.offset ?? 0) || 0));
    const initTrimStart = Math.max(0, Math.min(3600, Number(savedTr?.trim_start ?? stem.trim_start ?? 0) || 0));
    const rawTrimEnd = savedTr?.trim_end ?? stem.trim_end ?? null;
    const initTrimEnd = (rawTrimEnd !== null && rawTrimEnd !== undefined && Number(rawTrimEnd) > initTrimStart + 0.05)
      ? Number(rawTrimEnd)
      : null;
    const initClips = (!isEmptyTrack && !isVirtualTrack)
      ? normalizeTrackClips(savedTr?.clips || stem.clips, initOffset, initTrimStart, initTrimEnd)
      : [];
    const initLoopReps = Math.max(1, Math.min(32, Number(savedTr?.loop_reps ?? stem.loop_reps ?? 1) || 1));

    const slider = document.createElement("input");
    slider.type = "range";
    slider.min = "0";
    slider.max = "1";
    slider.step = "0.01";
    slider.value = String(initVol);

    const pctEl = document.createElement("span");
    pctEl.className = "vol-pct";
    pctEl.textContent = `${Math.round(initVol * 100)}%`;

    const dbEl = document.createElement("span");
    dbEl.className = "db-readout";
    dbEl.textContent = volumeToDb(initVol);

    const panWrap = document.createElement("label");
    panWrap.className = "pan-wrap";
    panWrap.title = "Pan Stereo (Esquerda / Centro / Direita)";
    const panText = document.createElement("span");
    panText.textContent = Math.abs(initPan) < 0.04 ? "C" : (initPan < 0 ? `L${Math.round(-initPan * 100)}` : `R${Math.round(initPan * 100)}`);
    const panSlider = document.createElement("input");
    panSlider.type = "range";
    panSlider.min = "-1";
    panSlider.max = "1";
    panSlider.step = "0.05";
    panSlider.value = String(initPan);
    panWrap.append(panSlider, panText);

    const vuMeter = document.createElement("div");
    vuMeter.className = "vu-meter";
    vuMeter.title = "Nível ao vivo (VU)";
    const vuFill = document.createElement("div");
    vuFill.className = "vu-fill";
    vuMeter.appendChild(vuFill);

    // Wire Web Audio graph (EQ + Real-Time FX Rack: Drive, Comp, Delay, Reverb + Pan + Analyser)
    const initEq = (savedTr && Array.isArray(savedTr.eq) && savedTr.eq.length === 3)
      ? savedTr.eq.map((v) => Math.max(-12, Math.min(12, Number(v) || 0)))
      : [0, 0, 0];
    const initFx = Object.assign(
      { drive: 0, comp: 0, delay: 0, reverb: 0, filter: 1, chorus: 0 },
      (savedTr && savedTr.fx && typeof savedTr.fx === "object") ? savedTr.fx : {}
    );

    let srcNode = null;
    let gainNode = null;
    let panNode = null;
    let analyser = null;
    let eqLow = null;
    let eqMid = null;
    let eqHigh = null;
    let fxNodes = null;
    const ctx = ensureAudioContext();
    if (!isEmptyTrack && audio && ctx && typeof ctx.createMediaElementSource === "function") {
      try {
        srcNode = ctx.createMediaElementSource(audio);
        gainNode = ctx.createGain();
        eqLow = ctx.createBiquadFilter();
        eqLow.type = "lowshelf"; eqLow.frequency.value = 100; eqLow.gain.value = initEq[0];
        eqMid = ctx.createBiquadFilter();
        eqMid.type = "peaking"; eqMid.frequency.value = 1000; eqMid.Q.value = 1.0; eqMid.gain.value = initEq[1];
        eqHigh = ctx.createBiquadFilter();
        eqHigh.type = "highshelf"; eqHigh.frequency.value = 6000; eqHigh.gain.value = initEq[2];
        panNode = typeof ctx.createStereoPanner === "function" ? ctx.createStereoPanner() : null;
        analyser = ctx.createAnalyser();
        analyser.fftSize = 256;

        srcNode.connect(gainNode);
        gainNode.connect(eqLow);
        eqLow.connect(eqMid);
        eqMid.connect(eqHigh);

        let lastNode = eqHigh;
        try {
          const driveNode = ctx.createWaveShaper();
          const initDrive = Number(initFx.drive || 0);
          driveNode.curve = makeDriveCurve(initDrive);
          driveNode.oversample = initDrive > 0.01 ? "2x" : "none";
          const compNode = ctx.createDynamicsCompressor();
          const compAmt = Math.max(0, Math.min(1, Number(initFx.comp || 0)));
          compNode.threshold.value = -compAmt * 30;
          compNode.ratio.value = 1 + compAmt * 11;
          compNode.attack.value = 0.01;
          compNode.release.value = 0.18;

          const fxSum = ctx.createGain();
          const dryGain = ctx.createGain();
          dryGain.gain.value = 1.0;

          const delayNode = ctx.createDelay(1.0);
          delayNode.delayTime.value = 0.28;
          const delayFeedback = ctx.createGain();
          delayFeedback.gain.value = Number(initFx.delay || 0) > 0.01 ? 0.34 : 0;
          const delayWet = ctx.createGain();
          delayWet.gain.value = Math.max(0, Math.min(0.65, Number(initFx.delay || 0)));

          eqHigh.connect(driveNode);
          driveNode.connect(compNode);
          compNode.connect(dryGain);
          dryGain.connect(fxSum);

          compNode.connect(delayNode);
          delayNode.connect(delayFeedback);
          delayFeedback.connect(delayNode);
          delayNode.connect(delayWet);
          delayWet.connect(fxSum);

          const lpFilter = ctx.createBiquadFilter();
          lpFilter.type = "lowpass";
          const fNorm = Math.max(0.05, Math.min(1, Number(initFx.filter ?? 1)));
          lpFilter.frequency.value = 300 * Math.pow(20000 / 300, fNorm);
          fxSum.connect(lpFilter);

          fxNodes = {
            ctx, compNode, fxSum, driveNode, delayNode, delayFeedback, delayWet, lpFilter,
            convolver: null, reverbWet: null,
            chorusDelay: null, chorusLfo: null, chorusDepth: null, chorusWet: null,
          };
          if (Number(initFx.reverb || 0) > 0.01) ensureTrackReverb(fxNodes, Number(initFx.reverb));
          if (Number(initFx.chorus || 0) > 0.01) ensureTrackChorus(fxNodes, Number(initFx.chorus));
          lastNode = lpFilter;
        } catch {
          fxNodes = null;
          lastNode = eqHigh;
        }

        if (panNode) {
          lastNode.connect(panNode);
          panNode.connect(analyser);
        } else {
          lastNode.connect(analyser);
        }
        analyser.connect(ensureMasterBus() || ctx.destination);
      } catch {
        gainNode = null;
        panNode = null;
        analyser = null;
        eqLow = null; eqMid = null; eqHigh = null;
        fxNodes = null;
      }
    }

    const eqBtn = document.createElement("button");
    eqBtn.type = "button";
    eqBtn.className = "ms-btn";
    eqBtn.textContent = "E";
    eqBtn.title = "Equalizador individual desta faixa (3 bandas)";
    if (initEq.some((g) => Math.abs(g) >= 0.1)) eqBtn.classList.add("active-eq");
    msBtns.appendChild(eqBtn);

    const fxBtn = document.createElement("button");
    fxBtn.type = "button";
    fxBtn.className = "ms-btn";
    fxBtn.textContent = "FX";
    fxBtn.title = "Rack de Efeitos em Tempo Real e Plugins VST3";
    if (Object.values(initFx).some((v) => Number(v || 0) > 0.01)) fxBtn.classList.add("active-eq");
    msBtns.appendChild(fxBtn);

    const autoBtn = document.createElement("button");
    autoBtn.type = "button";
    autoBtn.className = "ms-btn ms-btn-auto";
    autoBtn.textContent = "A";
    autoBtn.title = "Automação de volume, pan e FX desta faixa (A)";
    msBtns.appendChild(autoBtn);

    const dlLink = document.createElement("a");
    dlLink.className = "btn btn-secondary btn-sm";
    dlLink.href = `/api/files/stem/${encodeSegment(stemMeta.folder)}/${encodeSegment(stem.filename)}`;
    dlLink.download = stem.filename;
    dlLink.textContent = "Baixar";

    const canvas = document.createElement("canvas");
    canvas.className = "stem-wave";
    canvas.title = "Clique para pular para este ponto";

    const track = {
      key: stem.key,
      kind: isMidiTrack ? "midi" : isDrumTrack ? "drums" : isEmptyTrack ? "empty" : "audio",
      label: stem.label || stem.key || `Track ${stemIdx + 1}`,
      filename: (isEmptyTrack || isVirtualTrack) ? "" : stem.filename,
      empty: isEmptyTrack,
      offset: initOffset,
      trimStart: initTrimStart,
      trimEnd: initTrimEnd,
      clips: initClips,
      _activeClip: null,
      instrument: savedTr?.instrument || stem.instrument || "piano",
      octave: Number(savedTr?.octave || stem.octave || 4),
      bars: Number(savedTr?.bars || stem.bars || 1),
      loopReps: initLoopReps,
      vstiPath: String(savedTr?.vsti_path ?? stem.vsti_path ?? ""),
      vstStateKey: String(savedTr?.vst_state_key ?? stem.vst_state_key ?? stem.key ?? ""),
      vstChain: Array.isArray(savedTr?.vst_chain) ? JSON.parse(JSON.stringify(savedTr.vst_chain)) : [],
      notes: isMidiTrack ? normalizeMidiNotes(savedTr?.notes || stem.notes || []) : undefined,
      pattern: isDrumTrack ? (savedTr?.pattern || stem.pattern || null) : undefined,
      swing: isDrumTrack ? Number(savedTr?.swing ?? stem.swing ?? 0) : 0,
      audio,
      audioBuffer: null,
      _usingBuffer: false,
      volume: initVol,
      pan: initPan,
      muted: initMuted,
      solo: initSolo,
      eqGains: initEq,
      eqNodes: [eqLow, eqMid, eqHigh],
      fx: initFx,
      fxBypass: false,
      fxNodes,
      automation: _dawAuto ? _dawAuto.normalizeAutomation(savedTr?.automation || stem.automation) : null,
      autoBtn,
      autoLaneEl: null,
      autoCanvasEl: null,
      sends: Object.assign({ bus_a: 0, bus_b: 0 }, (savedTr && savedTr.sends && typeof savedTr.sends === "object") ? savedTr.sends : {}),
      sendNodes: null,
      fxBtn,
      armBtn,
      monBtn,
      srcNode,
      gainNode,
      panNode,
      analyser,
      vuFill,
      vuBuf: null,
      dbEl,
      stripEl: strip,
      muteBtn,
      soloBtn,
      eqBtn,
      slider,
      pctEl,
      canvas,
      peaks: [],
      color,
    };

    const selectThisTrack = () => {
      const prevKey = state.mixer.selectedTrackKey;
      state.mixer.selectedTrackKey = track.key;
      document.querySelectorAll(".stem-strip.is-selected-track").forEach((el) => el.classList.remove("is-selected-track"));
      strip.classList.add("is-selected-track");
      if (prevKey && prevKey !== track.key) window.MusiqueStudioPro?.syncMixerStripState?.(prevKey);
      window.MusiqueStudioPro?.syncMixerStripState?.(track.key);
    };
    strip.addEventListener("pointerdown", selectThisTrack);

    eqBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      selectThisTrack();
      openTrackFxWindow(track, "eq");
    });

    fxBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      selectThisTrack();
      openTrackFxWindow(track, "rt");
    });

    muteBtn.addEventListener("click", () => {
      track.muted = !track.muted;
      applyMixerVolumes();
    });

    soloBtn.addEventListener("click", () => {
      track.solo = !track.solo;
      applyMixerVolumes();
    });

    slider.addEventListener("input", () => {
      track.volume = Number(slider.value);
      pctEl.textContent = `${Math.round(track.volume * 100)}%`;
      track.updateConsoleFader?.(track.volume);
      applyMixerVolumes();
    });

    slider.addEventListener("dblclick", () => {
      track.volume = 0.5;
      slider.value = "0.5";
      pctEl.textContent = "50%";
      track.updateConsoleFader?.(0.5);
      applyMixerVolumes();
    });

    panSlider.addEventListener("input", () => {
      track.pan = Number(panSlider.value);
      if (Math.abs(track.pan) < 0.04) panText.textContent = "C";
      else panText.textContent = track.pan < 0 ? `L${Math.round(-track.pan * 100)}` : `R${Math.round(track.pan * 100)}`;
      applyMixerVolumes();
    });

    panSlider.addEventListener("dblclick", () => {
      track.pan = 0;
      panSlider.value = "0";
      panText.textContent = "C";
      applyMixerVolumes();
    });

    const offsetBadge = document.createElement("span");
    offsetBadge.className = "track-offset-badge hidden";

    const fmtOffset = (val) => `${val > 0 ? "+" : ""}${val.toFixed(2)}s`;
    const offsetCtrl = document.createElement("span");
    offsetCtrl.className = "track-offset-ctrl";
    offsetCtrl.title = "Deslocar áudio no tempo (ou arraste a onda horizontalmente)";
    const offDecBtn = document.createElement("button");
    offDecBtn.type = "button";
    offDecBtn.className = "btn btn-ghost btn-xs";
    offDecBtn.textContent = "‹";
    const offValEl = document.createElement("span");
    offValEl.className = "track-offset-val";
    offValEl.textContent = fmtOffset(track.offset);
    offValEl.title = "Clique para zerar (0.00s)";
    offValEl.classList.toggle("is-shifted", Math.abs(track.offset) >= 0.01);
    const offIncBtn = document.createElement("button");
    offIncBtn.type = "button";
    offIncBtn.className = "btn btn-ghost btn-xs";
    offIncBtn.textContent = "›";
    const applyTrackOffset = (nextVal, persist = true) => {
      const clamped = Math.max(0, Math.min(600, Math.round(nextVal * 100) / 100));
      const delta = clamped - Number(track.offset || 0);
      track.offset = clamped;
      if (Array.isArray(track.clips) && track.clips.length) {
        for (const cl of track.clips) {
          cl.offset = Math.max(0, Math.min(600, Math.round((Number(cl.offset || 0) + delta) * 1000) / 1000));
        }
        syncLegacyClipProps(track);
      }
      offValEl.textContent = fmtOffset(track.offset);
      offValEl.classList.toggle("is-shifted", Math.abs(track.offset) >= 0.01);
      const dur = getMasterDuration();
      if (dur > 0) {
        $("seek-bar").max = String(dur);
        $("time-total").textContent = formatTimeDaw(dur);
        buildDawRuler(dur);
      }
      const cur = getCurrentMixerTime();
      const ratio = dur > 0 ? cur / dur : 0;
      for (const tr of state.mixer.tracks) {
        if (!tr.empty && tr.audio) drawWaveform(tr, ratio, true);
        if (tr.previewEl) positionVirtualClip(tr, dur);
      }
      if (state.mixer.playing) syncTracksToGlobalTime(cur, true);
      if (persist) saveDawStateToServer(true);
    };
    track.offsetValEl = offValEl;
    track.offsetBadgeEl = offsetBadge;
    offDecBtn.addEventListener("click", (e) => { e.stopPropagation(); applyTrackOffset((track.offset || 0) - 0.05); });
    offIncBtn.addEventListener("click", (e) => { e.stopPropagation(); applyTrackOffset((track.offset || 0) + 0.05); });
    offValEl.addEventListener("click", (e) => { e.stopPropagation(); applyTrackOffset(0); });
    offsetCtrl.append(offDecBtn, offValEl, offIncBtn);

    let dragState = null;
    canvas.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      const dur = getMasterDuration();
      if (dur <= 0) return;
      dragState = {
        id: e.pointerId,
        startX: e.clientX,
        startOffset: Number(track.offset || 0),
        moved: false,
        width: canvas.getBoundingClientRect().width || 1,
        dur,
      };
      canvas.setPointerCapture?.(e.pointerId);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!dragState || e.pointerId !== dragState.id) return;
      const dx = e.clientX - dragState.startX;
      if (!dragState.moved && Math.abs(dx) > 4) {
        dragState.moved = true;
        canvas.classList.add("is-dragging");
        offsetBadge.classList.remove("hidden");
      }
      if (dragState.moved) {
        const deltaSec = (dx / dragState.width) * dragState.dur;
        const rawOff = Math.max(0, Math.min(600, dragState.startOffset + deltaSec));
        const nextOff = snapTimeToGrid(rawOff, e.altKey);
        offsetBadge.textContent = fmtOffset(nextOff);
        applyTrackOffset(nextOff, false);
      }
    });
    const endDrag = (e) => {
      if (!dragState || (e && e.pointerId !== dragState.id)) return;
      const wasMoved = dragState.moved;
      const startX = dragState.startX;
      dragState = null;
      canvas.classList.remove("is-dragging");
      offsetBadge.classList.add("hidden");
      if (wasMoved) {
        saveDawStateToServer(true);
      } else if (e) {
        const dur = getTimelineViewDuration();
        if (dur > 0) {
          const rect = canvas.getBoundingClientRect();
          const ratio = Math.max(0, Math.min(1, (startX - rect.left) / rect.width));
          seekMixerTo(ratio * dur);
        }
      }
    };
    canvas.addEventListener("pointerup", endDrag);
    canvas.addEventListener("pointercancel", endDrag);

    strip.style.setProperty("--track-color", color);
    const headCol = document.createElement("div");
    headCol.className = "track-header-col";
    const headTop = document.createElement("div");
    headTop.className = "track-head-row-name";
    const trackNum = document.createElement("span");
    trackNum.className = "track-num";
    trackNum.textContent = String(stemIdx + 1).padStart(2, "0");
    labelWrap.prepend(trackNum);

    const headVol = document.createElement("div");
    headVol.className = "track-head-row-vol";

    const headBottom = document.createElement("div");
    headBottom.className = "track-head-row-btns";
    dlLink.className = "btn btn-ghost btn-xs";
    dlLink.textContent = "↓";
    dlLink.title = `Baixar ${stem.filename}`;

    nameEl.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      renameDawTrack(track);
    });

    const moveWrap = document.createElement("span");
    moveWrap.className = "track-move-btns";
    const upBtn = document.createElement("button");
    upBtn.type = "button";
    upBtn.className = "btn btn-ghost btn-xs";
    upBtn.textContent = "↑";
    upBtn.title = "Mover faixa para cima";
    upBtn.addEventListener("click", (e) => { e.stopPropagation(); moveDawTrack(track, -1); });
    const downBtn = document.createElement("button");
    downBtn.type = "button";
    downBtn.className = "btn btn-ghost btn-xs";
    downBtn.textContent = "↓";
    downBtn.title = "Mover faixa para baixo";
    downBtn.addEventListener("click", (e) => { e.stopPropagation(); moveDawTrack(track, 1); });
    moveWrap.append(upBtn, downBtn);

    const buildTrackCtxItems = () => {
      const menu = [
        {
          icon: "✎",
          label: "Renomear Faixa",
          primary: true,
          onClick: () => renameDawTrack(track),
        },
        {
          icon: "↑",
          label: "Mover para Cima",
          onClick: () => moveDawTrack(track, -1),
        },
        {
          icon: "↓",
          label: "Mover para Baixo",
          onClick: () => moveDawTrack(track, 1),
        },
        {
          icon: "♫",
          label: track.empty ? "Carregar Áudio nesta Track" : "Trocar Áudio desta Faixa",
          onClick: () => {
            pendingTrackUploadReplaceKey = track.key || "";
            const inp = $("daw-track-upload-input");
            if (inp) { inp.value = ""; inp.click(); }
          },
        },
        { sep: true },
        {
          icon: track.solo ? "✓" : "S",
          label: track.solo ? "Desativar Solo" : "Solo (S)",
          onClick: () => { track.solo = !track.solo; applyMixerVolumes(); },
        },
        {
          icon: track.muted ? "✓" : "M",
          label: track.muted ? "Ativar Som (Tirar Mudo)" : "Mudo (M)",
          onClick: () => { track.muted = !track.muted; applyMixerVolumes(); },
        },
        {
          icon: "E",
          label: "Abrir Janela FX / EQ (F)",
          onClick: () => openTrackFxWindow(track, "eq"),
        },
        { sep: true },
        {
          icon: "↺",
          label: "Resetar Volume (50%)",
          onClick: () => {
            track.volume = 0.5;
            slider.value = "0.5";
            pctEl.textContent = "50%";
            applyMixerVolumes();
          },
        },
        {
          icon: "↔",
          label: "Centralizar Pan (C)",
          onClick: () => {
            track.pan = 0;
            panSlider.value = "0";
            panText.textContent = "C";
            applyMixerVolumes();
          },
        },
        {
          icon: "0",
          label: "Resetar FX e EQ desta faixa",
          onClick: () => resetTrackFxAndEq(track),
        },
      ];
      if (!track.empty && track.filename) {
        menu.push({ sep: true });
        menu.push({
          icon: "↓",
          label: "Baixar esta Faixa",
          onClick: () => triggerFileDownload(`/api/files/stem/${encodeSegment(stemMeta.folder)}/${encodeSegment(track.filename)}`, track.filename),
        });
        if (isLocalDesktopClient()) {
          menu.push({
            icon: "📁",
            label: "Mostrar na Pasta (Explorer)",
            onClick: () => openFolder("stems", stemMeta.folder, track.filename),
          });
        }
      }
      menu.push({
        icon: "ℹ",
        label: "Propriedades da Faixa",
        onClick: () => openPropertiesModal({
          badge: track.empty ? "TRACK VAZIA" : "FAIXA DA DAW",
          title: track.label || track.key,
          rows: [
            ["Arquivo", track.empty ? "Nenhum (track vazia)" : track.filename],
            ["Tamanho", track.empty ? "—" : (stem.size_bytes ? formatBytes(stem.size_bytes) : "—")],
            ["Volume", `${Math.round(track.volume * 100)}% (${volumeToDb(track.volume)})`],
            ["Pan", Math.abs(track.pan) < 0.04 ? "Centro (C)" : (track.pan < 0 ? `L${Math.round(-track.pan * 100)}` : `R${Math.round(track.pan * 100)}`)],
            ["EQ (G / M / A)", `${track.eqGains[0]}dB / ${track.eqGains[1]}dB / ${track.eqGains[2]}dB`],
          ],
          path: (!track.empty && stemMeta.full_path) ? `${stemMeta.full_path}\\${track.filename}` : "",
          reveal: (!track.empty && isLocalDesktopClient()) ? () => openFolder("stems", stemMeta.folder, track.filename) : null,
        }),
      });
      menu.push({ sep: true });
      if (!track.empty && !isVirtualTrack) {
        menu.push({
          icon: "✂",
          label: "Cortar / Dividir na agulha (S)",
          onClick: () => splitSelectedTrackAtPlayhead(track),
        });
        menu.push({
          icon: "↺",
          label: "Restaurar cortes (Trim)",
          onClick: () => {
            track.trimStart = 0;
            track.trimEnd = null;
            drawWaveform(track, 0, true);
            saveDawStateToServer(true);
            showToast("Cortes removidos — áudio completo restaurado!");
          },
        });
        menu.push({ sep: true });
      }
      menu.push({
        icon: "×",
        label: "Excluir Faixa",
        danger: true,
        onClick: () => deleteDawTrack(track),
      });
      return menu;
    };

    const trMoreBtn = document.createElement("button");
    trMoreBtn.type = "button";
    trMoreBtn.className = "btn btn-ghost btn-xs btn-more-dots";
    trMoreBtn.textContent = "⋯";
    trMoreBtn.title = "Opções desta faixa (ou clique com o botão direito)";
    trMoreBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const r = trMoreBtn.getBoundingClientRect();
      openContextMenu(r.right, r.bottom + 4, buildTrackCtxItems());
    });

    strip.addEventListener("contextmenu", (e) => {
      if (e.target.closest("input, textarea, select")) return;
      e.preventDefault();
      e.stopPropagation();
      openContextMenu(e.clientX, e.clientY, buildTrackCtxItems());
    });

    const trDupBtn = document.createElement("button");
    trDupBtn.type = "button";
    trDupBtn.className = "btn btn-ghost btn-xs track-dup-btn";
    trDupBtn.textContent = "⧉";
    trDupBtn.title = "Duplicar esta faixa inteira";
    trDupBtn.setAttribute("aria-label", `Duplicar faixa ${track.label || track.key}`);
    trDupBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
    trDupBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      duplicateDawTrack(track);
    });

    const trDelBtn = document.createElement("button");
    trDelBtn.type = "button";
    trDelBtn.className = "btn btn-ghost btn-xs track-del-btn";
    trDelBtn.textContent = "×";
    trDelBtn.title = "Excluir esta faixa (Del)";
    trDelBtn.setAttribute("aria-label", `Excluir faixa ${track.label || track.key}`);
    trDelBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
    trDelBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      deleteDawTrack(track);
    });

    const miniHeadActions = document.createElement("div");
    miniHeadActions.className = "track-head-actions-mini";
    miniHeadActions.append(moveWrap, trDupBtn, trMoreBtn, trDelBtn);
    headTop.append(labelWrap, miniHeadActions);

    const panDbWrap = document.createElement("div");
    panDbWrap.className = "track-pan-db";
    panDbWrap.append(panWrap, dbEl);
    headBottom.append(msBtns, panDbWrap);

    headVol.append(slider, pctEl, offsetCtrl, vuMeter);
    headCol.append(headTop, headBottom, headVol);

    const waveCol = document.createElement("div");
    waveCol.className = "track-wave-col";
    if (isMidiTrack || isDrumTrack) {
      const lane = document.createElement("div");
      lane.className = `${isMidiTrack ? "midi-lane-preview" : "drum-lane-preview"} daw-midi-clip`;
      lane.dataset.trackKey = track.key;
      lane.title = "Arraste o corpo para sincronizar • Arraste a borda direita para esticar/encurtar compassos • Clique para editar";

      const hdr = document.createElement("div");
      hdr.className = "daw-midi-clip-hdr";
      const strong = document.createElement("strong");
      const repsInit = Math.max(1, Number(track.loopReps || 1));
      const totalBarsInit = Math.max(1, Number(track.bars || 1)) * repsInit;
      strong.textContent = isMidiTrack
        ? `MIDI • ${track.instrument || "piano"}`
        : `Bateria • ${Object.values(track.pattern || {})[0]?.length || 16} steps`;
      const hdrRight = document.createElement("div");
      hdrRight.className = "daw-midi-clip-hdr-right";
      const barsBadge = document.createElement("span");
      barsBadge.className = "daw-midi-bars-badge";
      barsBadge.textContent = `${totalBarsInit} comp.`;
      const vDelBtn = document.createElement("button");
      vDelBtn.type = "button";
      vDelBtn.className = "daw-clip-mini-btn danger";
      vDelBtn.textContent = "×";
      vDelBtn.title = "Excluir esta faixa (Del)";
      vDelBtn.setAttribute("aria-label", `Excluir faixa ${track.label || track.key}`);
      vDelBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
      vDelBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        deleteDawTrack(track);
      });
      hdrRight.append(barsBadge, vDelBtn);
      hdr.append(strong, hdrRight);

      const miniCanvas = document.createElement("canvas");
      miniCanvas.className = "midi-clip-canvas";

      const stretch = document.createElement("div");
      stretch.className = "midi-clip-stretch";
      stretch.title = "Arraste para aumentar ou diminuir a duração em compassos (1–32)";

      lane.append(hdr, miniCanvas, stretch);

      lane.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        selectThisTrack();
        state.mixer.selectedClip = null;
        document.querySelectorAll(".daw-midi-clip.is-selected, .daw-audio-clip.is-selected").forEach((el) => el.classList.remove("is-selected"));
        lane.classList.add("is-selected");
        openContextMenu(e.clientX, e.clientY, [
          { icon: "✎", label: "Editar no Editor", primary: true, onClick: () => window.MusiqueStudioPro?.selectVirtualTrack?.(track) },
          { sep: true },
          { icon: "×", label: "Excluir esta faixa (Del)", danger: true, onClick: () => deleteDawTrack(track) },
        ]);
      });

      // Drag virtual clip horizontally (>= 0.00s) directly on the timeline!
      // Single-click ONLY selects (so Delete works cleanly without popping open the editor).
      // Double-click opens the Drum / Piano Roll editor!
      let vDrag = null;
      lane.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 || e.target.closest(".midi-clip-stretch, button")) return;
        selectThisTrack();
        state.mixer.selectedClip = null;
        document.querySelectorAll(".daw-midi-clip.is-selected, .daw-audio-clip.is-selected").forEach((el) => el.classList.remove("is-selected"));
        lane.classList.add("is-selected");
        const dur = getMasterDuration();
        if (dur <= 0) return;
        vDrag = {
          id: e.pointerId,
          startX: e.clientX,
          startOffset: Number(track.offset || 0),
          moved: false,
          w: Math.max(100, waveCol.getBoundingClientRect().width || waveCol.clientWidth || 600),
          dur: Math.max(1, getTimelineViewDuration()),
        };
        lane.setPointerCapture?.(e.pointerId);
      });
      lane.addEventListener("pointermove", (e) => {
        if (!vDrag || e.pointerId !== vDrag.id) return;
        const dx = e.clientX - vDrag.startX;
        if (!vDrag.moved && Math.abs(dx) > 4) { vDrag.moved = true; pushTimelineUndo("Mover clipe virtual"); lane.classList.add("is-dragging"); }
        if (vDrag.moved) {
          const rawOff = Math.max(0, Math.min(600, vDrag.startOffset + (dx / vDrag.w) * vDrag.dur));
          const nextOff = snapTimeToGrid(rawOff, e.altKey);
          applyTrackOffset(nextOff, false);
        }
      });
      const endVDrag = (e) => {
        if (!vDrag || (e && e.pointerId !== vDrag.id)) return;
        const wasMoved = vDrag.moved;
        vDrag = null;
        lane.classList.remove("is-dragging");
        if (wasMoved) saveDawStateToServer(true);
      };
      lane.addEventListener("pointerup", endVDrag);
      lane.addEventListener("pointercancel", endVDrag);
      lane.addEventListener("dblclick", (e) => {
        if (e.target.closest(".midi-clip-stretch, button")) return;
        e.stopPropagation();
        window.MusiqueStudioPro?.selectVirtualTrack?.(track);
      });

      // Stretch right edge to adjust loopReps (compassos) live!
      let sDrag = null;
      stretch.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        const dur = Math.max(1, getTimelineViewDuration());
        const bpm = Math.max(40, Number(state.mixer.targetBpm || 120));
        const oneLoopSec = Math.max(1, Number(track.bars || 1)) * 4 * (60 / bpm);
        sDrag = {
          id: e.pointerId, startX: e.clientX, startReps: Math.max(1, Number(track.loopReps || 1)),
          w: Math.max(100, waveCol.getBoundingClientRect().width || waveCol.clientWidth || 600),
          dur, oneLoopSec,
        };
        stretch.classList.add("is-stretching");
        pushTimelineUndo("Redimensionar compassos");
        stretch.setPointerCapture?.(e.pointerId);
      });
      stretch.addEventListener("pointermove", (e) => {
        if (!sDrag || e.pointerId !== sDrag.id) return;
        const dx = e.clientX - sDrag.startX;
        const dSec = (dx / sDrag.w) * sDrag.dur;
        const nextReps = Math.max(1, Math.min(32, Math.round(sDrag.startReps + (dSec / sDrag.oneLoopSec))));
        if (nextReps !== track.loopReps) {
          track.loopReps = nextReps;
          barsBadge.textContent = `${Math.max(1, Number(track.bars || 1)) * nextReps} comp.`;
          positionVirtualClip(track, getMasterDuration());
        }
      });
      const endStretch = (e) => {
        if (!sDrag || (e && e.pointerId !== sDrag.id)) return;
        sDrag = null;
        stretch.classList.remove("is-stretching");
        const dur = getMasterDuration();
        if (dur > 0) buildDawRuler(dur);
        positionVirtualClip(track, dur);
        saveDawStateToServer(true);
      };
      stretch.addEventListener("pointerup", endStretch);
      stretch.addEventListener("pointercancel", endStretch);

      track.previewEl = lane;
      track.previewTitleEl = strong;
      track.previewBarsBadge = barsBadge;
      track.previewCanvas = miniCanvas;
      track.waveColEl = waveCol;
      const vLayer = document.createElement("div");
      vLayer.className = "track-virtual-layer";
      vLayer.appendChild(lane);
      track.virtualLayerEl = vLayer;
      waveCol.appendChild(vLayer);
      requestAnimationFrame(() => positionVirtualClip(track, getMasterDuration()));
    } else if (isEmptyTrack) {
      const emptyLane = document.createElement("div");
      emptyLane.className = "empty-track-lane is-minimal";
      const loadAudioBtn = document.createElement("button");
      loadAudioBtn.type = "button";
      loadAudioBtn.className = "btn btn-secondary btn-xs empty-track-add-audio-btn";
      loadAudioBtn.textContent = "+ Áudio";
      loadAudioBtn.title = "Carregar arquivo de áudio nesta faixa vazia";
      loadAudioBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        pendingTrackUploadReplaceKey = track.key || "";
        const inp = $("daw-track-upload-input");
        if (inp) { inp.value = ""; inp.click(); }
      });
      emptyLane.appendChild(loadAudioBtn);
      track.waveColEl = waveCol;
      waveCol.appendChild(emptyLane);
    } else {
      const clipsLayer = document.createElement("div");
      clipsLayer.className = "track-clips-layer";
      clipsLayer.addEventListener("pointerdown", (e) => {
        if (e.target !== clipsLayer) return;
        selectDawClip(track, null);
        const dur = getTimelineViewDuration();
        if (dur > 0) {
          const r = clipsLayer.getBoundingClientRect();
          const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / (r.width || 1)));
          seekMixerTo(ratio * dur);
        }
      });
      track.clipsLayerEl = clipsLayer;
      track.waveColEl = waveCol;
      waveCol.appendChild(clipsLayer);
      waveCol.appendChild(offsetBadge);
      requestAnimationFrame(() => renderTrackClips(track));
    }

    const panKnob = createRotaryKnob({
      min: -1, max: 1, value: initPan, defaultValue: 0, small: true, title: "Pan Stereo (arraste vertical • duplo clique centraliza)",
      onChange: (nv) => {
        track.pan = nv;
        panSlider.value = String(nv);
        panText.textContent = Math.abs(nv) < 0.04 ? "C" : (nv < 0 ? `L${Math.round(-nv * 100)}` : `R${Math.round(nv * 100)}`);
        applyMixerVolumes();
      },
    });
    panWrap.replaceChildren(panKnob.el, panText);

    track.syncTcpControls = () => {
      const nv = Math.max(0, Math.min(1, Number(track.volume ?? 0.5)));
      slider.value = String(nv);
      pctEl.textContent = `${Math.round(nv * 100)}%`;
      const np = Math.max(-1, Math.min(1, Number(track.pan || 0)));
      panSlider.value = String(np);
      panKnob.setValue(np);
      panText.textContent = Math.abs(np) < 0.04 ? "C" : (np < 0 ? `L${Math.round(-np * 100)}` : `R${Math.round(np * 100)}`);
      muteBtn.classList.toggle("active-mute", Boolean(track.muted));
      soloBtn.classList.toggle("active-solo", Boolean(track.solo));
      armBtn.classList.toggle("is-armed", state.mixer.armedTrackKey === track.key);
      strip.classList.toggle("is-armed-track", state.mixer.armedTrackKey === track.key);
      strip.classList.toggle("is-selected-track", state.mixer.selectedTrackKey === track.key);
    };

    const resizeHandle = document.createElement("div");
    resizeHandle.className = "track-resize-handle";
    resizeHandle.title = "Arraste para aumentar/diminuir a altura desta faixa";
    let rState = null;
    resizeHandle.addEventListener("pointerdown", (e) => {
      e.preventDefault(); e.stopPropagation();
      rState = { id: e.pointerId, startY: e.clientY, startH: strip.getBoundingClientRect().height || state.mixer.trackHeight || 84 };
      resizeHandle.classList.add("is-resizing");
      resizeHandle.setPointerCapture?.(e.pointerId);
    });
    resizeHandle.addEventListener("pointermove", (e) => {
      if (!rState || e.pointerId !== rState.id) return;
      const nextH = Math.max(58, Math.min(240, Math.round(rState.startH + (e.clientY - rState.startY))));
      track.customHeight = nextH;
      strip.style.height = `${nextH}px`;
      strip.style.minHeight = `${nextH}px`;
      if (!track.empty && track.audio) {
        syncWaveformCanvasSize(track);
        const dur = getMasterDuration();
        drawWaveform(track, dur > 0 ? getCurrentMixerTime() / dur : 0, true);
      }
    });
    const endResize = (e) => {
      if (!rState || (e && e.pointerId !== rState.id)) return;
      rState = null;
      resizeHandle.classList.remove("is-resizing");
    };
    resizeHandle.addEventListener("pointerup", endResize);
    resizeHandle.addEventListener("pointercancel", endResize);

    // Expandable non-destructive Automation lane (Volume / Pan / FX)
    const autoLane = document.createElement("div");
    autoLane.className = `track-auto-lane${track.automation?.expanded ? "" : " hidden"}`;
    const autoBar = document.createElement("div");
    autoBar.className = "track-auto-bar";
    const autoSel = document.createElement("select");
    autoSel.className = "compact-select";
    if (_dawAuto) {
      Object.entries(_dawAuto.AUTOMATION_PARAMS).forEach(([k, spec]) => {
        const opt = document.createElement("option");
        opt.value = k; opt.textContent = spec.label;
        autoSel.appendChild(opt);
      });
      autoSel.value = track.automation?.activeParam || "volume";
    }
    const autoEn = document.createElement("input");
    autoEn.type = "checkbox";
    autoEn.checked = track.automation?.enabled !== false;
    autoEn.title = "Ativar / ignorar automação desta faixa";
    const autoClr = document.createElement("button");
    autoClr.type = "button";
    autoClr.className = "daw-clip-mini-btn danger";
    autoClr.textContent = "×";
    autoClr.title = "Limpar pontos deste parâmetro";
    autoBar.append(autoSel, autoEn, autoClr);

    const autoCanvasWrap = document.createElement("div");
    autoCanvasWrap.className = "track-auto-canvas-wrap";
    const autoCanvas = document.createElement("canvas");
    autoCanvas.className = "track-auto-canvas";
    autoCanvasWrap.appendChild(autoCanvas);
    autoLane.append(autoBar, autoCanvasWrap);

    track.autoLaneEl = autoLane;
    track.autoCanvasEl = autoCanvas;
    if (track.automation?.expanded) {
      autoBtn.classList.add("is-active");
      strip.classList.add("has-auto-expanded");
    }

    autoBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
    autoBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleTrackAutomationLane(track);
    });
    autoSel.addEventListener("change", () => {
      if (!track.automation) return;
      track.automation.activeParam = autoSel.value;
      drawAutomationCanvas(track);
    });
    autoEn.addEventListener("change", () => {
      if (!track.automation) return;
      track.automation.enabled = autoEn.checked;
      drawAutomationCanvas(track);
      markDawDirty();
    });
    autoClr.addEventListener("click", () => {
      if (!track.automation || !_dawAuto) return;
      pushTimelineUndo("Limpar automação");
      delete track.automation.lanes[autoSel.value];
      drawAutomationCanvas(track);
      saveDawStateToServer(true);
    });

    let aDragId = null;
    const ptAtEvent = (ev) => {
      const r = autoCanvas.getBoundingClientRect();
      const param = track.automation?.activeParam || "volume";
      const spec = _dawAuto.getParamSpec(param);
      const dur = Math.max(1, getTimelineViewDuration());
      const xRatio = Math.max(0, Math.min(1, (ev.clientX - r.left) / Math.max(1, r.width)));
      const yRatio = Math.max(0, Math.min(1, (ev.clientY - r.top - 6) / Math.max(1, r.height - 12)));
      const time = snapTimeToGrid(xRatio * dur, ev.altKey);
      const value = spec.min + (1 - yRatio) * (spec.max - spec.min);
      return { param, time, value, xPx: ev.clientX - r.left, yPx: ev.clientY - r.top, w: Math.max(1, r.width), h: Math.max(1, r.height), dur, spec };
    };
    const findNearPt = (info) => {
      const pts = track.automation?.lanes?.[info.param] || [];
      for (const p of pts) {
        const px = (p.time / info.dur) * info.w;
        const py = 6 + (1 - (p.value - info.spec.min) / Math.max(1e-6, info.spec.max - info.spec.min)) * Math.max(10, info.h - 12);
        if (Math.hypot(px - info.xPx, py - info.yPx) <= 10) return p;
      }
      return null;
    };
    autoCanvas.addEventListener("pointerdown", (e) => {
      if (!_dawAuto || !track.automation || e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      const info = ptAtEvent(e);
      const hit = findNearPt(info);
      pushTimelineUndo("Editar automação");
      if (hit) {
        aDragId = hit.id;
      } else {
        const res = _dawAuto.upsertPoint(track.automation.lanes[info.param], info.time, info.value, info.param);
        track.automation.lanes[info.param] = res.points;
        aDragId = res.point.id;
      }
      autoCanvas.setPointerCapture?.(e.pointerId);
      drawAutomationCanvas(track);
    });
    autoCanvas.addEventListener("pointermove", (e) => {
      if (!aDragId || !_dawAuto || !track.automation) return;
      const info = ptAtEvent(e);
      track.automation.lanes[info.param] = _dawAuto.movePoint(track.automation.lanes[info.param], aDragId, info.time, info.value, info.param);
      drawAutomationCanvas(track);
    });
    const endADrag = () => {
      if (!aDragId) return;
      aDragId = null;
      saveDawStateToServer(true);
    };
    autoCanvas.addEventListener("pointerup", endADrag);
    autoCanvas.addEventListener("pointercancel", endADrag);
    autoCanvas.addEventListener("dblclick", (e) => {
      if (!_dawAuto || !track.automation) return;
      const info = ptAtEvent(e);
      const hit = findNearPt(info);
      if (hit) {
        pushTimelineUndo("Remover ponto de automação");
        track.automation.lanes[info.param] = _dawAuto.removePoint(track.automation.lanes[info.param], hit.id);
        drawAutomationCanvas(track);
        saveDawStateToServer(true);
      }
    });

    strip.append(headCol, waveCol, resizeHandle, autoLane);
    container.appendChild(strip);
    state.mixer.tracks.push(track);
    if (track.analyser) {
      try { connectTrackAuxSends(track); } catch {}
    }
    if (!isEmptyTrack && !isVirtualTrack) loadTrackPeaks(stemMeta.folder, track);
    if (!isEmptyTrack && !isVirtualTrack && _dawPlayback && audio) {
      const folderRef = stemMeta.folder;
      const fileRef = stem.filename;
      const urlRef = audio.src;
      const ctxRef = ensureAudioContext();
      if (ctxRef) {
        _dawPlayback.decodeTrack(ctxRef, folderRef, fileRef, urlRef).then((buf) => {
          if (!buf || state.mixer.folder !== folderRef) return;
          track.audioBuffer = buf;
          const dur = getMasterDuration();
          if (dur > 0) {
            if ($("seek-bar")) $("seek-bar").max = String(dur);
            if ($("time-total")) $("time-total").textContent = formatTimeDaw(dur);
          }
          if (state.mixer.playing && Math.abs((state.mixer.speed || 1.0) - 1.0) <= 0.001) {
            rescheduleDawBuffers(getCurrentMixerTime());
            applyMixerVolumes();
          }
        }).catch(() => {});
      }
    }
  }

  if (!stemMeta.stems.length) {
    const emptyMsg = document.createElement("div");
    emptyMsg.className = "daw-empty-tracks-msg";
    emptyMsg.textContent = "Nenhuma faixa nesta sessão. Use os botões acima para adicionar Áudio, MIDI, Bateria ou Track vazia.";
    container.appendChild(emptyMsg);
  }

  window.MusiqueStudioPro?.onMixerOpened?.(stemMeta);
  bindMasterEndedListener();

  applyMixerVolumes();
  applyEqSettings();
  buildDawRuler(0);
  loadMixerBpm(stemMeta.folder);
  if (savedState && savedState.key_info && savedState.key_info.label) {
    state.mixer.keyInfo = savedState.key_info;
    if ($("mixer-key")) {
      $("mixer-key").textContent = `Tom: ${savedState.key_info.label}`;
      $("mixer-key").classList.remove("hidden");
    }
    if ($("manual-key-select") && savedState.key_info.root != null) {
      $("manual-key-select").value = `${savedState.key_info.root}:${savedState.key_info.mode || "major"}`;
    }
    updateTransposedKeyBadge();
  } else {
    loadMixerKey(stemMeta.folder);
  }
  if ($("daw-empty-state")) $("daw-empty-state").classList.add("hidden");
  if ($("daw-project-select")) $("daw-project-select").value = stemMeta.folder;
  $("mixer-panel").classList.remove("hidden");
  switchTab("daw");
  syncDawFullscreenMode();
  syncDawFloatingBar();
  startDawAutosaveTimer();
  // Crash recovery check: offer to restore newer localStorage snapshot
  try {
    const recKey = `${DAW_RECOVERY_PREFIX}${stemMeta.folder}`;
    const rawRec = localStorage.getItem(recKey);
    if (rawRec) {
      const rec = JSON.parse(rawRec);
      const serverSavedMs = Number(stemMeta.saved_at || 0) * 1000;
      if (rec && rec.daw_state && Number(rec.savedAt || 0) > serverSavedMs + 2500) {
        setTimeout(async () => {
          if (state.mixer.folder !== stemMeta.folder) return;
          const ok = await appConfirm("Encontramos um autosave mais recente após fechamento inesperado. Deseja recuperar?", {
            title: "Recuperar Sessão",
            okText: "Recuperar",
            cancelText: "Descartar",
          });
          if (ok && state.mixer.folder === stemMeta.folder) {
            restoreTimelineSnapshot(rec.daw_state);
            showToast("Sessão recuperada do autosave!", "success");
          } else {
            try { localStorage.removeItem(recKey); } catch {}
          }
        }, 350);
      } else {
        localStorage.removeItem(recKey);
      }
    }
  } catch {}
  if (state.mixer.pitch !== 0) {
    applyProcessedPitch(state.mixer.pitch);
  }
  requestAnimationFrame(() => {
    buildDawRuler(getMasterDuration());
    drawEqCurve();
    syncAllRangeFills($("mixer-panel") || document);
    if ($("daw-floating-bar")) syncAllRangeFills($("daw-floating-bar"));
  });
  if (savedState) {
    showToastCard({
      title: "Sessão DAW restaurada!",
      message: "Volumes, pan, EQ e tom do autor aplicados.",
      type: "success",
      duration: 4500,
    });
  }
}

function toggleMixerPlay() {
  if (!state.mixer.tracks.length) return;
  if (state.mixer.playing) {
    stopMixerAudio();
    return;
  }
  const playable = state.mixer.tracks.filter((t) => (!t.empty && t.audio) || t.kind === "midi" || t.kind === "drums");
  if (!playable.length) {
    showToast("Adicione uma faixa de Áudio, MIDI ou Bateria para tocar.", "info");
    return;
  }
  const target = Number(state.mixer.currentTime || 0);
  // Gently pause ambient music when listening to the mixer so they don't clash
  if (ambient.playing) stopAmbient(false);
  const ctx = ensureAudioContext();
  if (ctx && ctx.state === "suspended") ctx.resume().catch(() => {});
  if (state.mixer.masterGain) smoothParam(state.mixer.masterGain.gain, 1.0, 0.01);
  if (_dawTransport) {
    _dawTransport.setSpeed(state.mixer.speed || 1.0);
    syncTransportLoop();
    _dawTransport.play(target);
  }
  state.mixer._lastFramePos = target;
  state.mixer.playing = true;
  state.mixer.playOriginTime = target;
  state.mixer.playOriginPerf = performance.now();
  if ($("btn-play-pause")) $("btn-play-pause").innerHTML = SP_ICON_PAUSE;
  if ($("daw-playing-dot")) $("daw-playing-dot").classList.remove("hidden");
  syncTracksToGlobalTime(target, true);
  // Metronome clicks now run sample-accurately inside studio_pro.js onPlaybackTick() locked to gridOffset!
  updateMixerTimeline();
}

function stopAndResetMixer() {
  stopMixerAudio();
  seekMixerTo(0);
}

/* Keyboard shortcuts for zoom and mixer */
function handleKeydown(e) {
  if (window.MusiqueStudioPro?.isVirtualPianoCaptureActive?.()) return;
  if (e.ctrlKey || e.metaKey) {
    if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      applyZoom(uiZoom + 0.1);
      return;
    }
    if (e.key === "-" || e.key === "_") {
      e.preventDefault();
      applyZoom(uiZoom - 0.1);
      return;
    }
    if (e.key === "0") {
      e.preventDefault();
      applyZoom(1.0);
      return;
    }
  }
  const tag = (e.target && e.target.tagName) || "";
  if (["INPUT", "TEXTAREA", "SELECT"].includes(tag)) return;

  if (e.key === "?" || (e.shiftKey && e.code === "Slash")) {
    e.preventDefault();
    openShortcutsModal();
    return;
  }

  if (!state.mixer.tracks.length || $("mixer-panel").classList.contains("hidden")) return;

  // Ctrl shortcuts inside Studio DAW
  if (e.ctrlKey || e.metaKey) {
    const kl = e.key.toLowerCase();
    const inPianoRoll = !$("dock-pane-pianoroll")?.classList.contains("hidden");
    if (kl === "s" && e.shiftKey) { e.preventDefault(); saveDawProjectAs(); return; }
    if (kl === "s") { e.preventDefault(); saveDawStateToServer(false); return; }
    if (!inPianoRoll && kl === "z" && !e.shiftKey) { e.preventDefault(); undoTimeline(); return; }
    if (!inPianoRoll && (kl === "y" || (e.shiftKey && kl === "z"))) { e.preventDefault(); redoTimeline(); return; }
    if (!inPianoRoll && kl === "a" && !e.shiftKey) { e.preventDefault(); selectAllTimelineClips(); return; }
    if (kl === "x" && !e.shiftKey && !window.MusiqueStudioPro?.isPianoRollFocused?.()) { e.preventDefault(); cutSelectedClip(); return; }
    if (kl === "c" && !e.shiftKey && !window.MusiqueStudioPro?.isPianoRollFocused?.()) { e.preventDefault(); copySelectedClip(); return; }
    if (kl === "v" && !e.shiftKey && !window.MusiqueStudioPro?.isPianoRollFocused?.()) { e.preventDefault(); pasteCopiedClip(); return; }
    if (kl === "d" && !e.shiftKey && !window.MusiqueStudioPro?.isPianoRollFocused?.()) { e.preventDefault(); duplicateSelectedClip(); return; }
    if (kl === "e") { e.preventDefault(); $("btn-daw-export-open")?.click(); return; }
    if (kl === "t" && !e.shiftKey) { e.preventDefault(); addEmptyDawTrack(); return; }
    if (e.shiftKey && kl === "a") { e.preventDefault(); $("btn-daw-add-audio")?.click(); return; }
    if (e.shiftKey && kl === "m") { e.preventDefault(); window.MusiqueStudioPro?.addMidiTrack?.(); return; }
    if (e.shiftKey && kl === "d") { e.preventDefault(); window.MusiqueStudioPro?.addDrumTrack?.(); return; }
    if (e.key === ",") { e.preventDefault(); $("btn-daw-project-config")?.click(); return; }
    return;
  }

  // Let PC-keyboard-as-piano handle A-K only when explicitly enabled
  if (e.altKey && e.code === "KeyK") {
    e.preventDefault();
    window.MusiqueStudioPro?.togglePcMidi?.();
    return;
  }
  if (!e.altKey && window.MusiqueStudioPro?.isPcKeyboardMidiActive?.(e.key)) {
    return;
  }

  if (e.code === "Space") {
    e.preventDefault();
    toggleMixerPlay();
  } else if ((e.code === "KeyW" || e.code === "Home") && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    seekMixerTo(0);
  } else if (e.code === "Enter" && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    stopAndResetMixer();
  } else if (e.code === "KeyR" && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    toggleDawRecording();
  } else if (e.code === "KeyC" && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    toggleMetronome();
  } else if (e.code === "KeyT" && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    handleTapTempo();
  } else if (e.code === "KeyG" && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    toggleSnap();
  } else if (e.code === "KeyQ" && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    window.MusiqueStudioPro?.quantizeNow?.();
  } else if (e.code === "KeyP" && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    window.MusiqueStudioPro?.openDockTab?.("pianoroll");
  } else if (e.code === "KeyB" && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    window.MusiqueStudioPro?.openDockTab?.("drums");
  } else if (e.code === "KeyX" && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    window.MusiqueStudioPro?.openDockTab?.("console");
  } else if (e.code === "KeyF" && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    const sel = state.mixer.tracks.find((t) => t.key === state.mixer.selectedTrackKey) || state.mixer.tracks[0];
    if (sel) openTrackFxWindow(sel, "rt");
  } else if (e.code === "KeyS" && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    splitSelectedTrackAtPlayhead();
  } else if ((e.key === "Delete" || e.key === "Backspace") && !window.MusiqueStudioPro?.isPianoRollFocused?.() && (state.mixer.selectedClip || state.mixer.selectedTrackKey)) {
    e.preventDefault();
    if (state.mixer.selectedClip) {
      deleteSelectedClip();
    } else {
      const selTrack = state.mixer.tracks.find((t) => t.key === state.mixer.selectedTrackKey);
      if (selTrack) deleteDawTrack(selTrack);
    }
  } else if (e.code === "KeyA" && !e.shiftKey && !e.altKey && !window.MusiqueStudioPro?.isPianoRollFocused?.()) {
    e.preventDefault();
    const sel = state.mixer.tracks.find((t) => t.key === state.mixer.selectedTrackKey) || state.mixer.tracks[0];
    if (sel) toggleTrackAutomationLane(sel);
  } else if (e.code === "KeyM" && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    addDawMarkerAtPlayhead();
  } else if (e.code === "Equal" || e.code === "NumpadAdd") {
    e.preventDefault();
    adjustTimelineZoom(0.25);
  } else if (e.code === "Minus" || e.code === "NumpadSubtract") {
    e.preventDefault();
    adjustTimelineZoom(-0.25);
  } else if (e.code === "ArrowLeft" && !window.MusiqueStudioPro?.isPianoRollFocused?.()) {
    e.preventDefault();
    const cur = getCurrentMixerTime();
    seekMixerTo(cur - 5);
  } else if (e.code === "ArrowRight" && !window.MusiqueStudioPro?.isPianoRollFocused?.()) {
    e.preventDefault();
    const cur = getCurrentMixerTime();
    seekMixerTo(cur + 5);
  } else if (/^Digit[1-9]$/.test(e.code)) {
    const idx = Number(e.code.replace("Digit", "")) - 1;
    const track = state.mixer.tracks[idx];
    if (!track) return;
    if (e.shiftKey) {
      track.solo = !track.solo;
    } else {
      track.muted = !track.muted;
    }
    applyMixerVolumes();
  }
}

/* Init */
function bindEvents() {
  // Global dynamic fill for all styled range sliders
  document.addEventListener("input", (e) => {
    if (e.target && e.target.matches && e.target.matches('input[type="range"]')) {
      syncRangeFill(e.target);
    }
  });
  document.addEventListener("change", (e) => {
    if (e.target && e.target.matches && e.target.matches('input[type="range"]')) {
      syncRangeFill(e.target);
    }
  });

  if ($("btn-theme-toggle")) {
    $("btn-theme-toggle").addEventListener("click", () => {
      const cur = document.documentElement.getAttribute("data-theme") || "dark";
      applyTheme(cur === "dark" ? "light" : "dark");
    });
  }
  if ($("btn-settings-theme")) {
    $("btn-settings-theme").addEventListener("click", () => {
      const cur = document.documentElement.getAttribute("data-theme") || "dark";
      applyTheme(cur === "dark" ? "light" : "dark");
    });
  }
  if ($("toggle-light-theme")) {
    $("toggle-light-theme").addEventListener("change", (e) => applyTheme(e.target.checked ? "light" : "dark"));
  }
  if ($("toggle-christmas")) {
    $("toggle-christmas").addEventListener("change", (e) => applyChristmasTheme(e.target.checked));
  }
  window.addEventListener("resize", () => {
    if (snowState.running) resizeSnowCanvas();
    syncDawFullscreenMode();
  });

  document.querySelectorAll(".accent-dot").forEach((dot) => {
    dot.addEventListener("click", () => applyAccent(dot.dataset.accent));
  });

  // Changelog square card modal
  if ($("btn-open-changelog")) {
    $("btn-open-changelog").addEventListener("click", () => {
      if ($("changelog-modal")) $("changelog-modal").classList.remove("hidden");
    });
  }
  if ($("btn-changelog-close")) {
    $("btn-changelog-close").addEventListener("click", () => {
      if ($("changelog-modal")) $("changelog-modal").classList.add("hidden");
    });
  }
  if ($("changelog-modal")) {
    $("changelog-modal").addEventListener("click", (e) => {
      if (e.target === $("changelog-modal")) $("changelog-modal").classList.add("hidden");
    });
  }

  // Update alert modal
  if ($("btn-upd-modal-later")) {
    $("btn-upd-modal-later").addEventListener("click", () => {
      if ($("update-alert-modal")) $("update-alert-modal").classList.add("hidden");
    });
  }
  if ($("btn-upd-modal-install")) {
    $("btn-upd-modal-install").addEventListener("click", () => installCloudUpdate(true));
  }
  if ($("update-alert-modal")) {
    $("update-alert-modal").addEventListener("click", (e) => {
      if (e.target === $("update-alert-modal")) $("update-alert-modal").classList.add("hidden");
    });
  }

  // Close open modals with Escape
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if ($("daw-fx-window")) $("daw-fx-window").classList.add("hidden");
      if ($("modal-shortcuts")) $("modal-shortcuts").classList.add("hidden");
      if ($("modal-add-vsti")) $("modal-add-vsti").classList.add("hidden");
      window.MusiqueStudioPro?.dockAllDetached?.();
      if ($("changelog-modal")) $("changelog-modal").classList.add("hidden");
      if ($("update-alert-modal")) $("update-alert-modal").classList.add("hidden");
      if ($("daw-export-modal")) $("daw-export-modal").classList.add("hidden");
      if ($("community-upload-modal")) $("community-upload-modal").classList.add("hidden");
      if ($("mobile-connect-modal")) $("mobile-connect-modal").classList.add("hidden");
    }
  });

  // Modal Celular (QR Code + Firewall Wi-Fi)
  if ($("btn-topbar-mobile")) $("btn-topbar-mobile").addEventListener("click", openMobileConnectModal);
  if ($("btn-open-mobile-modal")) $("btn-open-mobile-modal").addEventListener("click", openMobileConnectModal);
  if ($("btn-mobile-modal-close")) {
    $("btn-mobile-modal-close").addEventListener("click", () => $("mobile-connect-modal")?.classList.add("hidden"));
  }
  if ($("mobile-connect-modal")) {
    $("mobile-connect-modal").addEventListener("click", (e) => {
      if (e.target === $("mobile-connect-modal")) $("mobile-connect-modal").classList.add("hidden");
    });
  }
  if ($("btn-mobile-modal-copy")) {
    $("btn-mobile-modal-copy").addEventListener("click", () => copyText($("mobile-modal-url")?.textContent, "Link para celular"));
  }
  if ($("btn-mobile-firewall")) {
    $("btn-mobile-firewall").addEventListener("click", async () => {
      try {
        const res = await apiJson("/api/mobile/firewall-allow", { method: "POST" });
        if (res.ok) showToastCard({ title: "Firewall liberado!", message: `Porta ${res.port} aberta na rede Wi-Fi privada.`, type: "success", duration: 5000 });
        else showToast("Permissão não concedida pelo Windows.", "error");
      } catch (err) {
        showToast(err.message || "Falha ao liberar Firewall.", "error");
      }
    });
  }

  // Upload centralizado na aba Nuvem
  if ($("btn-community-upload-open")) {
    $("btn-community-upload-open").addEventListener("click", openCommunityUploadModal);
  }
  if ($("btn-comm-upload-close")) {
    $("btn-comm-upload-close").addEventListener("click", () => $("community-upload-modal")?.classList.add("hidden"));
  }
  if ($("btn-comm-upload-cancel")) {
    $("btn-comm-upload-cancel").addEventListener("click", () => $("community-upload-modal")?.classList.add("hidden"));
  }
  if ($("community-upload-modal")) {
    $("community-upload-modal").addEventListener("click", (e) => {
      if (e.target === $("community-upload-modal")) $("community-upload-modal").classList.add("hidden");
    });
  }
  document.querySelectorAll(".comm-upload-kind").forEach((btn) => {
    btn.addEventListener("click", () => populateCommunityUploadSelect(btn.dataset.kind));
  });
  if ($("comm-upload-select")) {
    $("comm-upload-select").addEventListener("change", (e) => {
      const opt = e.target.options[e.target.selectedIndex];
      if ($("comm-upload-title")) $("comm-upload-title").value = opt?.dataset?.label || "";
    });
  }
  if ($("btn-comm-upload-submit")) {
    $("btn-comm-upload-submit").addEventListener("click", submitCommunityUpload);
  }

  // DAW tab quick selector & floating job bar
  if ($("daw-project-select")) {
    $("daw-project-select").addEventListener("change", (e) => {
      const folder = e.target.value;
      if (!folder) {
        closeMixer();
        return;
      }
      const match = (state.library.stems || []).find((s) => s.folder === folder);
      if (match) openMixer(match);
    });
  }
  if ($("btn-daw-go-home")) {
    $("btn-daw-go-home").addEventListener("click", () => switchTab("home"));
  }
  if ($("btn-floating-open-home")) {
    $("btn-floating-open-home").addEventListener("click", () => switchTab("home"));
  }

  if ($("btn-onboarding-close")) {
    $("btn-onboarding-close").addEventListener("click", () => {
      $("onboarding-modal").classList.add("hidden");
      try {
        localStorage.setItem("musique_onboarding_done", "1");
      } catch {
        // ignore
      }
    });
  }
  if ($("btn-open-tutorial")) {
    $("btn-open-tutorial").addEventListener("click", () => $("onboarding-modal").classList.remove("hidden"));
  }
  if ($("btn-update-badge")) {
    $("btn-update-badge").addEventListener("click", () => {
      if (pendingUpdateVersion) {
        showUpdateAlertModal(pendingUpdateVersion, $("upd-notes")?.textContent || "");
      } else {
        switchTab("version");
      }
    });
  }
  if ($("btn-upd-check")) $("btn-upd-check").addEventListener("click", () => checkForUpdates(false));
  if ($("btn-disk-refresh")) $("btn-disk-refresh").addEventListener("click", () => loadDiskUsage(true));
  if ($("btn-hub-new-project")) $("btn-hub-new-project").addEventListener("click", createNewDawProject);
  if ($("btn-daw-new-project")) $("btn-daw-new-project").addEventListener("click", createNewDawProject);
  if ($("btn-hub-audio-settings")) {
    $("btn-hub-audio-settings").addEventListener("click", () => {
      switchTab("settings");
      window.MusiqueStudioPro?.loadAudioDevices?.(false);
    });
  }
  if ($("btn-daw-back-hub")) $("btn-daw-back-hub").addEventListener("click", () => switchTab("hub"));
  if ($("btn-daw-add-midi")) $("btn-daw-add-midi").addEventListener("click", () => window.MusiqueStudioPro?.addMidiTrack?.());
  if ($("btn-daw-add-drums")) $("btn-daw-add-drums").addEventListener("click", () => window.MusiqueStudioPro?.addDrumTrack?.());
  if ($("btn-daw-cloud-toggle")) $("btn-daw-cloud-toggle").addEventListener("click", () => window.MusiqueStudioPro?.toggleCloudDrawer?.());
  if ($("btn-daw-cloud-close")) $("btn-daw-cloud-close").addEventListener("click", () => $("daw-cloud-drawer")?.classList.add("hidden"));
  if ($("btn-daw-cloud-open-tab")) $("btn-daw-cloud-open-tab").addEventListener("click", () => switchTab("community"));
  if ($("btn-daw-cloud-share")) {
    $("btn-daw-cloud-share").addEventListener("click", async () => {
      if (state.mixer.folder) await saveDawStateToServer(true);
      openCommunityUploadModal(state.mixer.folder || null);
    });
  }
  if ($("btn-tl-zoom-in")) $("btn-tl-zoom-in").addEventListener("click", () => adjustTimelineZoom(0.4));
  if ($("btn-tl-zoom-out")) $("btn-tl-zoom-out").addEventListener("click", () => adjustTimelineZoom(-0.4));
  if ($("btn-tl-vzoom-in")) $("btn-tl-vzoom-in").addEventListener("click", () => adjustVerticalZoom(16));
  if ($("btn-tl-vzoom-out")) $("btn-tl-vzoom-out").addEventListener("click", () => adjustVerticalZoom(-16));
  if ($("btn-hub-open-studio")) $("btn-hub-open-studio").addEventListener("click", () => switchTab("daw"));
  if ($("btn-hub-mod-studio")) $("btn-hub-mod-studio").addEventListener("click", () => switchTab("daw"));
  if ($("btn-hub-mod-stems")) {
    $("btn-hub-mod-stems").addEventListener("click", () => {
      switchTab("home");
      requestAnimationFrame(() => document.querySelector(".home-split-grid .home-card:nth-child(2)")?.scrollIntoView({ behavior: "smooth", block: "start" }));
    });
  }
  if ($("btn-hub-mod-media")) {
    $("btn-hub-mod-media").addEventListener("click", () => {
      switchTab("home");
      requestAnimationFrame(() => document.querySelector(".home-split-grid .home-card:first-child")?.scrollIntoView({ behavior: "smooth", block: "start" }));
    });
  }
  if ($("btn-hub-mod-cloud")) $("btn-hub-mod-cloud").addEventListener("click", () => switchTab("community"));
  if ($("btn-hub-vst-manager")) $("btn-hub-vst-manager").addEventListener("click", openVstManagerModal);
  if ($("btn-daw-vst-manager")) $("btn-daw-vst-manager").addEventListener("click", openVstManagerModal);
  if ($("btn-vst-modal-close")) $("btn-vst-modal-close").addEventListener("click", () => $("modal-vst-manager")?.classList.add("hidden"));
  if ($("btn-vst-scan")) $("btn-vst-scan").addEventListener("click", () => scanVstPlugins(true, true));
  if ($("btn-vst-pick-dir")) $("btn-vst-pick-dir").addEventListener("click", pickVstFolder);
  if ($("btn-vst-install-host")) $("btn-vst-install-host").addEventListener("click", installVstHost);
  if ($("btn-daw-metronome")) $("btn-daw-metronome").addEventListener("click", toggleMetronome);
  if ($("btn-daw-record")) $("btn-daw-record").addEventListener("click", toggleDawRecording);
  if ($("btn-upd-install")) $("btn-upd-install").addEventListener("click", installCloudUpdate);
  if ($("btn-pick-folder")) $("btn-pick-folder").addEventListener("click", pickDownloadsFolder);
  if ($("btn-pick-ai-folder")) $("btn-pick-ai-folder").addEventListener("click", pickAiFolder);
  if ($("btn-open-ai-dir")) $("btn-open-ai-dir").addEventListener("click", () => openFolder("ai"));
  if ($("btn-copy-dl-dir")) $("btn-copy-dl-dir").addEventListener("click", () => copyText($("settings-downloads-dir")?.textContent, "Pasta de downloads"));
  if ($("btn-copy-ai-dir")) $("btn-copy-ai-dir").addEventListener("click", () => copyText($("settings-ai-dir")?.textContent, "Pasta de IA"));
  if ($("btn-clear-cache")) $("btn-clear-cache").addEventListener("click", clearTempCache);
  if ($("btn-clear-form")) $("btn-clear-form").addEventListener("click", clearDownloadForm);
  if ($("btn-cancel-job")) $("btn-cancel-job").addEventListener("click", cancelActiveJob);
  if ($("btn-paste-url")) $("btn-paste-url").addEventListener("click", pasteUrlFromClipboard);
  if ($("lib-sort")) {
    $("lib-sort").addEventListener("change", (e) => {
      state.librarySort = e.target.value || "recent";
      renderDownloads(state.library.downloads || []);
    });
  }
  if ($("btn-mute-all")) {
    $("btn-mute-all").addEventListener("click", () => {
      for (const t of state.mixer.tracks) {
        t.muted = true;
        t.solo = false;
      }
      applyMixerVolumes();
    });
  }
  if ($("btn-unmute-all")) {
    $("btn-unmute-all").addEventListener("click", () => {
      for (const t of state.mixer.tracks) {
        t.muted = false;
        t.solo = false;
      }
      applyMixerVolumes();
    });
  }
  if ($("mixer-master")) {
    $("mixer-master").addEventListener("input", (e) => {
      state.mixer.master = Number(e.target.value);
      $("mixer-master-val").textContent = `${Math.round(state.mixer.master * 100)}%`;
      applyMixerVolumes();
    });
  }

  // Drag & drop URLs directly onto textarea
  $("yt-url").addEventListener("dragover", (e) => e.preventDefault());
  $("yt-url").addEventListener("drop", (e) => {
    const uri = e.dataTransfer?.getData("text/uri-list") || e.dataTransfer?.getData("text/plain") || "";
    if (uri.trim().startsWith("http")) {
      e.preventDefault();
      const ta = $("yt-url");
      ta.value = ta.value.trim() ? `${ta.value.trim()}\n${uri.trim()}` : uri.trim();
      syncDownloadButtonLabel();
      if (getUrlsList().length === 1 && isSupportedUrl(getUrlsList()[0])) analyzeYouTube();
    }
  });

  // Library search and filter
  if ($("lib-search")) {
    $("lib-search").addEventListener("input", (e) => {
      state.librarySearch = e.target.value;
      renderDownloads(state.library.downloads || []);
    });
  }
  document.querySelectorAll(".filter-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      state.libraryFilter = pill.dataset.filter || "all";
      document.querySelectorAll(".filter-pill").forEach((p) => p.classList.toggle("active", p === pill));
      renderDownloads(state.library.downloads || []);
    });
  });

  // Mixer Loop A-B, Presets, and live pitch preview
  if ($("btn-loop-a")) {
    $("btn-loop-a").addEventListener("click", () => {
      const cur = getCurrentMixerTime();
      state.mixer.loopA = cur;
      updateLoopButtons();
    });
  }
  if ($("btn-loop-b")) {
    $("btn-loop-b").addEventListener("click", () => {
      const cur = getCurrentMixerTime();
      state.mixer.loopB = cur;
      if (state.mixer.loopA === null) state.mixer.loopA = 0;
      updateLoopButtons();
    });
  }
  if ($("btn-loop-clear")) $("btn-loop-clear").addEventListener("click", clearLoop);

  // DAW v4.7.0 studio actions (import project, empty track, audio track, marker, save)
  if ($("btn-daw-import-project")) {
    $("btn-daw-import-project").addEventListener("click", importExternalDawProject);
  }
  if ($("daw-import-file-input")) {
    $("daw-import-file-input").addEventListener("change", (e) => {
      if (e.target.files && e.target.files.length) uploadExternalDawProjectFiles(e.target.files);
    });
  }
  if ($("btn-daw-add-empty")) {
    $("btn-daw-add-empty").addEventListener("click", addEmptyDawTrack);
  }
  if ($("btn-daw-add-audio")) {
    $("btn-daw-add-audio").addEventListener("click", () => {
      pendingTrackUploadReplaceKey = "";
      const inp = $("daw-track-upload-input");
      if (inp) { inp.value = ""; inp.click(); }
    });
  }
  if ($("daw-track-upload-input")) {
    $("daw-track-upload-input").addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) {
        const rk = pendingTrackUploadReplaceKey;
        pendingTrackUploadReplaceKey = "";
        uploadDawTrackFile(file, rk);
      }
    });
  }
  if ($("btn-daw-add-marker")) {
    $("btn-daw-add-marker").addEventListener("click", addDawMarkerAtPlayhead);
  }
  if ($("btn-daw-save-state")) {
    $("btn-daw-save-state").addEventListener("click", () => saveDawStateToServer(false));
  }

  // Real 5-band parametric EQ controls
  document.querySelectorAll(".eq-slider").forEach((sl) => {
    sl.addEventListener("input", () => {
      const i = Number(sl.dataset.eqBand);
      state.mixer.eqGains[i] = Number(sl.value);
      applyEqSettings();
    });
    sl.addEventListener("dblclick", () => {
      const i = Number(sl.dataset.eqBand);
      state.mixer.eqGains[i] = 0;
      applyEqSettings();
    });
  });
  if ($("btn-eq-bypass")) {
    $("btn-eq-bypass").addEventListener("click", () => {
      state.mixer.eqEnabled = !state.mixer.eqEnabled;
      applyEqSettings();
    });
  }
  if ($("btn-eq-reset")) {
    $("btn-eq-reset").addEventListener("click", () => {
      state.mixer.eqGains = [0, 0, 0, 0, 0];
      state.mixer.eqEnabled = true;
      applyEqSettings();
    });
  }
  if ($("btn-eq-toggle")) {
    $("btn-eq-toggle").addEventListener("click", () => {
      const body = $("daw-eq-body");
      if (!body) return;
      const hidden = body.classList.toggle("hidden");
      $("btn-eq-toggle").title = hidden ? "Expandir EQ Master" : "Recolher EQ Master";
      $("btn-eq-toggle").style.transform = hidden ? "rotate(0deg)" : "rotate(180deg)";
      if (!hidden) requestAnimationFrame(drawEqCurve);
    });
  }

  // Recalculate & manual key override
  if ($("btn-recalc-key")) {
    $("btn-recalc-key").addEventListener("click", () => {
      if (state.mixer.folder) loadMixerKey(state.mixer.folder, true);
    });
  }
  if ($("manual-key-select")) {
    $("manual-key-select").addEventListener("change", (e) => {
      const val = e.target.value;
      if (!val) return;
      const [rootStr, mode] = val.split(":");
      const root = Number(rootStr);
      const label = `${NOTE_NAMES_EN[root]} ${mode === "minor" ? "minor" : "Major"} (${NOTE_NAMES_PT[root]} ${mode === "minor" ? "menor" : "Maior"})`;
      state.mixer.keyInfo = { root, mode, note: NOTE_NAMES_EN[root], note_pt: NOTE_NAMES_PT[root], label };
      if ($("mixer-key")) {
        $("mixer-key").textContent = `Tom: ${label}`;
        $("mixer-key").classList.remove("hidden");
      }
      updateTransposedKeyBadge();
    });
  }

  // Community shared server controls
  const authorInput = $("community-author");
  if (authorInput) {
    try {
      authorInput.value = localStorage.getItem("musique_author") || "";
    } catch {
      // ignore
    }
    authorInput.addEventListener("input", () => {
      try {
        localStorage.setItem("musique_author", authorInput.value.trim());
      } catch {
        // ignore
      }
    });
  }
  if ($("btn-community-refresh")) {
    $("btn-community-refresh").addEventListener("click", () => {
      loadCommunity();
      loadCommunityChat();
    });
  }
  if ($("btn-community-sync-new")) {
    $("btn-community-sync-new").addEventListener("click", downloadMissingCommunityTracks);
  }
  // v4.8.0: Auth, Online Presence, Community Chat & Track Comments
  if ($("btn-account-open")) $("btn-account-open").addEventListener("click", () => openAuthModal());
  if ($("btn-community-login")) $("btn-community-login").addEventListener("click", () => openAuthModal());
  if ($("btn-community-chat-login")) $("btn-community-chat-login").addEventListener("click", () => openAuthModal("Entre para conversar no chat da Comunidade."));
  if ($("btn-track-comment-login")) $("btn-track-comment-login").addEventListener("click", () => {
    $("track-comments-modal")?.classList.add("hidden");
    openAuthModal("Entre para comentar nesta sessão.");
  });
  if ($("btn-auth-close")) $("btn-auth-close").addEventListener("click", () => $("auth-modal")?.classList.add("hidden"));
  if ($("auth-tab-login")) $("auth-tab-login").addEventListener("click", () => setAuthMode("login"));
  if ($("auth-tab-signup")) $("auth-tab-signup").addEventListener("click", () => setAuthMode("signup"));
  if ($("btn-auth-submit")) $("btn-auth-submit").addEventListener("click", submitAuthForm);
  if ($("auth-password")) $("auth-password").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); submitAuthForm(); }
  });
  if ($("btn-auth-save-profile")) $("btn-auth-save-profile").addEventListener("click", saveAuthProfile);
  if ($("btn-auth-logout")) $("btn-auth-logout").addEventListener("click", logoutAuth);
  if ($("btn-community-chat-refresh")) $("btn-community-chat-refresh").addEventListener("click", loadCommunityChat);
  if ($("btn-community-chat-send")) $("btn-community-chat-send").addEventListener("click", sendCommunityChat);
  if ($("community-chat-input")) $("community-chat-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); sendCommunityChat(); }
  });
  if ($("btn-track-comments-close")) $("btn-track-comments-close").addEventListener("click", () => $("track-comments-modal")?.classList.add("hidden"));
  if ($("btn-track-comment-send")) $("btn-track-comment-send").addEventListener("click", sendTrackComment);
  if ($("track-comment-input")) $("track-comment-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); sendTrackComment(); }
  });
  if ($("community-search")) {
    let ct = null;
    $("community-search").addEventListener("input", (e) => {
      state.communitySearch = e.target.value;
      clearTimeout(ct);
      ct = setTimeout(loadCommunity, 280);
    });
  }
  document.querySelectorAll(".community-filter").forEach((pill) => {
    pill.addEventListener("click", () => {
      state.communityFilter = pill.dataset.cfilter || "all";
      document.querySelectorAll(".community-filter").forEach((p) => p.classList.toggle("active", p === pill));
      loadCommunity();
    });
  });

  if ($("btn-preview-pitch")) $("btn-preview-pitch").addEventListener("click", previewPitchInApp);
  if ($("btn-pitch-preview-close")) $("btn-pitch-preview-close").addEventListener("click", closePitchPreview);

  if ($("btn-zoom-out")) $("btn-zoom-out").addEventListener("click", () => applyZoom(uiZoom - 0.1));
  if ($("btn-zoom-reset")) $("btn-zoom-reset").addEventListener("click", () => applyZoom(1.0));
  if ($("btn-zoom-in")) $("btn-zoom-in").addEventListener("click", () => applyZoom(uiZoom + 0.1));

  if ($("btn-update-ytdlp")) $("btn-update-ytdlp").addEventListener("click", updateYtDlp);
  if ($("btn-ver-update-ytdlp")) {
    $("btn-ver-update-ytdlp").addEventListener("click", updateYtDlp);
  }
  if ($("btn-install-ai-cpu")) {
    $("btn-install-ai-cpu").addEventListener("click", () => installAiEngine("cpu"));
  }
  if ($("btn-install-ai-cuda")) {
    $("btn-install-ai-cuda").addEventListener("click", async () => {
      const hasCuda = Boolean(state.aiStatus?.installed && state.aiStatus?.engine_type === "cuda");
      if (hasCuda) {
        if (!(await appConfirm("A GPU (CUDA) já está instalada. Deseja reinstalar a versão compatível com sua placa NVIDIA?", { title: "Reinstalar GPU (CUDA)", okText: "Reinstalar" }))) return;
        installAiEngine("cuda", true);
        return;
      }
      installAiEngine("cuda", false);
    });
  }
  if ($("btn-pwa-install")) $("btn-pwa-install").addEventListener("click", promptPwaInstall);
  if ($("btn-copy-mobile-url")) {
    $("btn-copy-mobile-url").addEventListener("click", () => copyText($("mobile-lan-url")?.textContent, "Link para celular"));
  }
  if ($("btn-install-roformer")) {
    $("btn-install-roformer").addEventListener("click", async () => {
      const hasRof = Boolean(state.aiStatus?.has_roformer);
      if (hasRof) {
        if (!(await appConfirm("Reinstalar/reparar o motor Estúdio (BS-RoFormer SW)?", { title: "Reinstalar RoFormer", okText: "Reinstalar" }))) return;
        installRoformerEngine(true);
        return;
      }
      installRoformerEngine(false);
    });
  }
  if ($("btn-copy-roformer-log")) {
    $("btn-copy-roformer-log").addEventListener("click", async () => {
      try {
        const data = await apiJson("/api/ai/roformer-log");
        const logText = data.log || "Nenhum log encontrado.";
        await navigator.clipboard.writeText(logText).catch(() => {});
        const existing = document.getElementById("roformer-log-modal");
        if (existing) existing.remove();
        const modal = document.createElement("div");
        modal.id = "roformer-log-modal";
        modal.style.cssText = "position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.72);display:flex;align-items:center;justify-content:center;padding:16px;";
        modal.innerHTML = `
          <div style="background:var(--surface,#181614);color:var(--text,#f5f0e8);border:1px solid var(--border,rgba(255,255,255,0.12));border-radius:14px;max-width:760px;width:100%;padding:18px;box-shadow:0 20px 50px rgba(0,0,0,0.5);display:flex;flex-direction:column;gap:10px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
              <strong>Diagnóstico BS-RoFormer SW</strong>
              <button type="button" id="close-rof-log" class="btn btn-ghost btn-sm">Fechar</button>
            </div>
            <small style="opacity:0.7;word-break:break-all;">${data.path || "roformer_error.log"}</small>
            <textarea id="rof-log-text" readonly style="width:100%;min-height:260px;background:rgba(0,0,0,0.35);color:inherit;border:1px solid rgba(255,255,255,0.14);border-radius:8px;padding:10px;font-family:monospace;font-size:12px;resize:vertical;"></textarea>
            <div style="display:flex;justify-content:flex-end;gap:8px;">
              <button type="button" id="copy-rof-log-btn" class="btn btn-secondary btn-sm">Copiar tudo</button>
            </div>
          </div>`;
        document.body.appendChild(modal);
        modal.querySelector("#rof-log-text").value = logText;
        modal.querySelector("#close-rof-log").addEventListener("click", () => modal.remove());
        modal.addEventListener("click", (ev) => { if (ev.target === modal) modal.remove(); });
        modal.querySelector("#copy-rof-log-btn").addEventListener("click", () => copyText(logText, "Log do RoFormer"));
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }
  if ($("btn-uninstall-ai")) {
    $("btn-uninstall-ai").addEventListener("click", uninstallAiEngine);
  }
  $("btn-shutdown").addEventListener("click", shutdownApp);

  $("btn-analyze").addEventListener("click", analyzeYouTube);
  $("yt-url").addEventListener("input", syncDownloadButtonLabel);
  $("yt-url").addEventListener("paste", () => {
    setTimeout(() => {
      syncDownloadButtonLabel();
      const urls = getUrlsList();
      if (urls.length === 1 && isSupportedUrl(urls[0])) {
        analyzeYouTube();
      }
    }, 60);
  });

  $("yt-format").addEventListener("change", syncDownloadButtonLabel);
  $("yt-separate-toggle").addEventListener("change", syncDownloadButtonLabel);
  $("btn-download").addEventListener("click", startYouTubeDownload);

  const dropZone = $("drop-zone");
  const fileInput = $("local-file-input");
  dropZone.addEventListener("click", () => fileInput.click());
  dropZone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fileInput.click();
    }
  });
  fileInput.addEventListener("change", () => {
    if (fileInput.files && fileInput.files[0]) {
      setLocalFile(fileInput.files[0]);
    }
  });
  ["dragenter", "dragover"].forEach((evt) => {
    dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropZone.classList.add("dragover");
    });
  });
  ["dragleave", "drop"].forEach((evt) => {
    dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropZone.classList.remove("dragover");
    });
  });
  dropZone.addEventListener("drop", (e) => {
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) setLocalFile(file);
  });
  $("btn-separate-local").addEventListener("click", startLocalSeparation);

  // Mixer controls
  if ($("btn-rewind")) $("btn-rewind").addEventListener("click", () => seekMixerTo(0));
  if ($("daw-ruler")) {
    const ruler = $("daw-ruler");
    let rScrub = null;
    let rLoopDrag = null;
    const rulerTimeAtX = (clientX) => {
      const viewDur = getTimelineViewDuration();
      if (viewDur <= 0) return 0;
      const lane = getTimelineLaneRect();
      const ratio = Math.max(0, Math.min(1, (clientX - lane.absLeft) / Math.max(1, lane.width)));
      return ratio * viewDur;
    };
    ruler.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      if (e.target.closest(".daw-ruler-marker, .daw-loop-region, .daw-playhead-handle")) return;
      e.preventDefault();
      if (e.shiftKey) {
        const anchorT = snapTimeToGrid(rulerTimeAtX(e.clientX), e.altKey);
        if (typeof pushTimelineUndo === "function") pushTimelineUndo("Definir loop");
        rLoopDrag = { id: e.pointerId, anchorT };
        ruler.setPointerCapture?.(e.pointerId);
        return;
      }
      rScrub = e.pointerId;
      ruler.setPointerCapture?.(e.pointerId);
      seekMixerTo(rulerTimeAtX(e.clientX));
    });
    ruler.addEventListener("pointermove", (e) => {
      if (rLoopDrag && rLoopDrag.id === e.pointerId) {
        const curT = snapTimeToGrid(rulerTimeAtX(e.clientX), e.altKey);
        const lo = Math.min(rLoopDrag.anchorT, curT);
        const hi = Math.max(rLoopDrag.anchorT, curT);
        if (hi - lo >= 0.15) {
          state.mixer.loopA = Math.round(lo * 1000) / 1000;
          state.mixer.loopB = Math.round(hi * 1000) / 1000;
          updateLoopButtons();
        }
        return;
      }
      if (rScrub !== e.pointerId) return;
      seekMixerTo(rulerTimeAtX(e.clientX));
    });
    const endR = (e) => {
      if (rLoopDrag && rLoopDrag.id === e.pointerId) {
        rLoopDrag = null;
        saveDawStateToServer(true);
      }
      if (rScrub === e.pointerId) rScrub = null;
    };
    ruler.addEventListener("pointerup", endR);
    ruler.addEventListener("pointercancel", endR);
  }
  const phHandle = $("daw-playhead-handle");
  if (phHandle) {
    let pDrag = null;
    const seekFromHandleX = (clientX) => {
      const viewDur = getTimelineViewDuration();
      if (viewDur <= 0) return;
      const lane = getTimelineLaneRect();
      const ratio = Math.max(0, Math.min(1, (clientX - lane.absLeft) / Math.max(1, lane.width)));
      seekMixerTo(ratio * viewDur);
    };
    phHandle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      e.preventDefault();
      e.stopPropagation();
      pDrag = e.pointerId;
      phHandle.classList.add("is-dragging");
      phHandle.setPointerCapture?.(e.pointerId);
      seekFromHandleX(e.clientX);
    });
    phHandle.addEventListener("pointermove", (e) => {
      if (pDrag !== e.pointerId) return;
      seekFromHandleX(e.clientX);
    });
    const endP = (e) => {
      if (pDrag !== e.pointerId) return;
      pDrag = null;
      phHandle.classList.remove("is-dragging");
    };
    phHandle.addEventListener("pointerup", endP);
    phHandle.addEventListener("pointercancel", endP);
  }
  $("btn-play-pause").addEventListener("click", toggleMixerPlay);
  $("btn-stop").addEventListener("click", stopAndResetMixer);
  $("btn-mixer-close").addEventListener("click", closeMixer);
  if ($("btn-daw-export-open")) {
    $("btn-daw-export-open").addEventListener("click", () => {
      if (!state.mixer.folder || !state.mixer.tracks.length) {
        showToast("Abra uma faixa na DAW antes de exportar.");
        return;
      }
      syncExportDestPath();
      if ($("daw-export-modal")) $("daw-export-modal").classList.remove("hidden");
    });
  }
  if ($("btn-export-pick-dir")) {
    $("btn-export-pick-dir").addEventListener("click", pickDownloadsFolder);
  }
  if ($("btn-export-open-dir")) {
    $("btn-export-open-dir").addEventListener("click", () => openFolder("downloads"));
  }
  if ($("btn-exp-zip")) {
    $("btn-exp-zip").addEventListener("click", async () => {
      if (!state.mixer.folder) return;
      if (!isLocalDesktopClient()) {
        window.location.href = `/api/files/stem-zip/${encodeSegment(state.mixer.folder)}`;
        return;
      }
      const btn = $("btn-exp-zip");
      const old = btn.textContent;
      btn.disabled = true;
      btn.textContent = "Salvando ZIP...";
      try {
        const info = await apiJson(`/api/files/stem-zip-save/${encodeSegment(state.mixer.folder)}`, { method: "POST" });
        if ($("daw-export-modal")) $("daw-export-modal").classList.add("hidden");
        showToastCard({
          title: "ZIP de faixas salvo!",
          message: `Salvo em: ${info.saved_path}`,
          type: "success",
          duration: 7500,
        });
      } catch (err) {
        showToast(err.message || "Erro ao salvar ZIP.", "error");
      } finally {
        btn.disabled = false;
        btn.textContent = old;
      }
    });
  }
  if ($("btn-daw-export-close")) {
    $("btn-daw-export-close").addEventListener("click", () => {
      if ($("daw-export-modal")) $("daw-export-modal").classList.add("hidden");
    });
  }
  if ($("daw-export-modal")) {
    $("daw-export-modal").addEventListener("click", (e) => {
      if (e.target === $("daw-export-modal")) $("daw-export-modal").classList.add("hidden");
    });
  }
  if ($("exp-daw-target")) {
    $("exp-daw-target").addEventListener("change", syncDawExportUI);
    syncDawExportUI();
  }
  if ($("btn-exp-reaper")) $("btn-exp-reaper").addEventListener("click", () => exportDawProject());
  if ($("btn-exp-stems")) $("btn-exp-stems").addEventListener("click", (e) => exportProcessedStems(e.currentTarget));
  if ($("btn-exp-mp3")) $("btn-exp-mp3").addEventListener("click", (e) => exportMixerMix("mp3", e.currentTarget));
  if ($("btn-exp-wav")) {
    $("btn-exp-wav").addEventListener("click", (e) => {
      const fmt = $("exp-lossless-fmt")?.value || "wav24";
      const sr = Number($("exp-lossless-sr")?.value || 48000);
      exportMixerMix(fmt, e.currentTarget, sr);
    });
  }
  if ($("btn-mixer-export")) $("btn-mixer-export").addEventListener("click", () => exportMixerMix("mp3"));
  if ($("btn-mixer-share-cloud")) $("btn-mixer-share-cloud").addEventListener("click", openCommunityUploadModal);
  if ($("btn-mixer-folder")) {
    $("btn-mixer-folder").addEventListener("click", () => {
      if (state.mixer.folder) openFolder("stems", state.mixer.folder);
    });
  }

  // Círculo grande do Tom -> popover de recalcular / ajustar
  if ($("daw-key-circle")) {
    $("daw-key-circle").addEventListener("click", (e) => {
      e.stopPropagation();
      if ($("daw-key-popover")) $("daw-key-popover").classList.toggle("hidden");
    });
    document.addEventListener("click", (e) => {
      const pop = $("daw-key-popover");
      const wrap = document.querySelector(".daw-key-circle-wrap");
      if (pop && wrap && !wrap.contains(e.target)) pop.classList.add("hidden");
    });
  }

  const applyTargetBpm = (bpm) => {
    const base = state.mixer.baseBpm || 120;
    const clamped = Math.max(40, Math.min(260, Math.round(Number(bpm) || base)));
    state.mixer.targetBpm = clamped;
    state.mixer.speed = Math.max(0.4, Math.min(2.2, clamped / base));
    if (_dawTransport) _dawTransport.setSpeed(state.mixer.speed);
    if ($("mixer-speed")) {
      $("mixer-speed").value = String(clamped);
      syncRangeFill($("mixer-speed"));
    }
    if ($("mixer-bpm-val")) $("mixer-bpm-val").textContent = `${clamped} BPM`;
    if (state.mixer.playing) syncTracksToGlobalTime(getCurrentMixerTime(), true);
    applyMixerVolumes();
  };
  if ($("mixer-speed")) $("mixer-speed").addEventListener("input", (e) => applyTargetBpm(e.target.value));
  if ($("btn-bpm-dec")) $("btn-bpm-dec").addEventListener("click", () => applyTargetBpm((state.mixer.targetBpm || 120) - 1));
  if ($("btn-bpm-inc")) $("btn-bpm-inc").addEventListener("click", () => applyTargetBpm((state.mixer.targetBpm || 120) + 1));
  if ($("btn-daw-tap-tempo")) $("btn-daw-tap-tempo").addEventListener("click", handleTapTempo);

  if ($("mixer-pitch")) {
    $("mixer-pitch").addEventListener("input", (e) => setMixerPitch(e.target.value));
    $("mixer-pitch").addEventListener("change", (e) => setMixerPitch(e.target.value));
    if ($("btn-pitch-dec")) {
      $("btn-pitch-dec").addEventListener("click", () => setMixerPitch((state.mixer.pitch || 0) - 1));
    }
    if ($("btn-pitch-inc")) {
      $("btn-pitch-inc").addEventListener("click", () => setMixerPitch((state.mixer.pitch || 0) + 1));
    }
  }

  // Renomear faixa direto no título da DAW
  const startDawInlineRename = () => {
    if (!state.mixer.folder) return;
    const titleEl = $("mixer-title");
    const inputEl = $("mixer-title-input");
    const btnEl = $("btn-mixer-rename");
    if (!titleEl || !inputEl) return;
    inputEl.value = titleEl.textContent.trim();
    titleEl.classList.add("hidden");
    if (btnEl) btnEl.classList.add("hidden");
    inputEl.classList.remove("hidden");
    inputEl.focus();
    inputEl.select();
  };
  const finishDawInlineRename = async (commit) => {
    const titleEl = $("mixer-title");
    const inputEl = $("mixer-title-input");
    const btnEl = $("btn-mixer-rename");
    if (!titleEl || !inputEl || inputEl.classList.contains("hidden")) return;
    const oldTitle = titleEl.textContent.trim();
    const newTitle = inputEl.value.trim().slice(0, 120);
    inputEl.classList.add("hidden");
    titleEl.classList.remove("hidden");
    if (btnEl) btnEl.classList.remove("hidden");
    if (!commit || !newTitle || newTitle === oldTitle || !state.mixer.folder) return;
    try {
      await apiJson("/api/library/stems/rename", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder: state.mixer.folder, new_title: newTitle }),
      });
      titleEl.textContent = newTitle;
      const stItem = (state.library.stems || []).find((s) => s.folder === state.mixer.folder);
      if (stItem) stItem.source_name = newTitle;
      const sel = $("daw-project-select");
      if (sel) {
        const opt = Array.from(sel.options).find((o) => o.value === state.mixer.folder);
        if (opt) opt.textContent = newTitle;
      }
      loadLibrary();
      showToast("Nome atualizado!", "success");
    } catch (err) {
      showToast(err.message || "Erro ao renomear.", "error");
    }
  };
  if ($("mixer-title")) $("mixer-title").addEventListener("click", startDawInlineRename);
  if ($("btn-mixer-rename")) $("btn-mixer-rename").addEventListener("click", startDawInlineRename);
  if ($("mixer-title-input")) {
    $("mixer-title-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        finishDawInlineRename(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        finishDawInlineRename(false);
      }
    });
    $("mixer-title-input").addEventListener("blur", () => finishDawInlineRename(true));
  }

  // Paletas de tema (Preto & Branco + Variações)
  document.querySelectorAll(".palette-chip").forEach((chip) => {
    chip.addEventListener("click", () => applyPalette(chip.dataset.palette));
  });

  // Player Flutuante Estilo Spotify (Ilha Flutuante)
  const spAudio = $("sp-audio");
  if (spAudio) {
    let lastSpVol = 0.9;
    const syncSp = () => {
      const dur = Number.isFinite(spAudio.duration) ? spAudio.duration : 0;
      const cur = Number.isFinite(spAudio.currentTime) ? spAudio.currentTime : 0;
      if ($("sp-seek")) {
        if (dur > 0) $("sp-seek").max = String(dur);
        $("sp-seek").value = String(cur);
        syncRangeFill($("sp-seek"));
      }
      if ($("sp-cur")) $("sp-cur").textContent = formatTime(cur);
      if ($("sp-dur")) $("sp-dur").textContent = formatTime(dur);
    };
    const syncSpMute = () => {
      const isMuted = spAudio.muted || spAudio.volume <= 0.001;
      if ($("sp-mute")) {
        $("sp-mute").innerHTML = isMuted ? SP_ICON_MUTE : SP_ICON_VOL;
        $("sp-mute").setAttribute("aria-pressed", isMuted ? "true" : "false");
      }
    };
    const playSpAt = (idx) => {
      if (!spQueue.length) return;
      const wrapped = ((idx % spQueue.length) + spQueue.length) % spQueue.length;
      const item = spQueue[wrapped];
      if (!item) return;
      spIndex = wrapped;
      playInSpotifyBar(item.src, item.title, item.subtitle, spQueue, spIndex);
    };

    spAudio.addEventListener("timeupdate", syncSp);
    spAudio.addEventListener("loadedmetadata", syncSp);
    spAudio.addEventListener("play", () => { if ($("sp-play")) $("sp-play").innerHTML = SP_ICON_PAUSE; });
    spAudio.addEventListener("pause", () => { if ($("sp-play")) $("sp-play").innerHTML = SP_ICON_PLAY; });
    spAudio.addEventListener("ended", () => {
      if (!spAudio.loop && spQueue.length > 1 && spIndex >= 0) {
        playSpAt(spIndex + 1);
      }
    });
    if ($("sp-play")) $("sp-play").addEventListener("click", () => { spAudio.paused ? spAudio.play().catch(() => {}) : spAudio.pause(); });
    if ($("sp-prev")) {
      $("sp-prev").addEventListener("click", () => {
        if (spAudio.currentTime > 3 || spQueue.length <= 1) {
          spAudio.currentTime = 0;
        } else {
          playSpAt(spIndex - 1);
        }
      });
    }
    if ($("sp-next")) {
      $("sp-next").addEventListener("click", () => {
        if (spQueue.length > 1) playSpAt(spIndex + 1);
      });
    }
    if ($("sp-loop")) {
      $("sp-loop").addEventListener("click", () => {
        spAudio.loop = !spAudio.loop;
        $("sp-loop").classList.toggle("is-active", spAudio.loop);
        $("sp-loop").setAttribute("aria-pressed", spAudio.loop ? "true" : "false");
      });
    }
    if ($("sp-seek")) $("sp-seek").addEventListener("input", (e) => { if (Number.isFinite(spAudio.duration)) spAudio.currentTime = Number(e.target.value); syncRangeFill(e.target); });
    if ($("sp-vol")) {
      syncRangeFill($("sp-vol"));
      $("sp-vol").addEventListener("input", (e) => {
        const v = Number(e.target.value);
        spAudio.volume = v;
        if (v > 0.001) {
          lastSpVol = v;
          spAudio.muted = false;
        }
        syncRangeFill(e.target);
        syncSpMute();
      });
    }
    if ($("sp-mute")) {
      $("sp-mute").addEventListener("click", () => {
        if (spAudio.muted || spAudio.volume <= 0.001) {
          spAudio.muted = false;
          const v = lastSpVol > 0.05 ? lastSpVol : 0.9;
          spAudio.volume = v;
          if ($("sp-vol")) { $("sp-vol").value = String(v); syncRangeFill($("sp-vol")); }
        } else {
          lastSpVol = spAudio.volume;
          spAudio.muted = true;
          if ($("sp-vol")) { $("sp-vol").value = "0"; syncRangeFill($("sp-vol")); }
        }
        syncSpMute();
      });
    }
    if ($("sp-close")) {
      $("sp-close").addEventListener("click", () => {
        spAudio.pause();
        spAudio.src = "";
        spQueue = [];
        spIndex = -1;
        if ($("spotify-player")) $("spotify-player").classList.add("hidden");
        document.body.classList.remove("has-spotify-player");
      });
    }
    syncSpMute();
  }
  $("btn-fx-reset").addEventListener("click", resetMixerFx);

  const seekBar = $("seek-bar");
  seekBar.addEventListener("input", () => {
    state.mixer.seeking = true;
    $("time-current").textContent = formatTime(Number(seekBar.value));
  });
  seekBar.addEventListener("change", () => {
    seekMixerTo(Number(seekBar.value));
    state.mixer.seeking = false;
  });

  document.addEventListener("keydown", handleKeydown);
  initDawPaletteMenu();
  let resizeTimer = null;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!state.mixer.tracks.length) return;
      const dur = getMasterDuration();
      const cur = getCurrentMixerTime();
      const ratio = dur > 0 ? cur / dur : 0;
      for (const t of state.mixer.tracks) {
        if (!t.empty) {
          syncWaveformCanvasSize(t);
          drawWaveform(t, ratio, true);
        }
      }
    }, 120);
  });

  // Library folders
  $("btn-open-downloads").addEventListener("click", () => openFolder("downloads"));
  $("btn-open-stems").addEventListener("click", () => openFolder("stems"));
}

/* PWA Service Worker & Install Prompt */
let deferredInstallPrompt = null;

function isRunningStandalone() {
  return Boolean(
    (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
    window.navigator.standalone === true
  );
}

function syncMobileInstallButton() {
  const btn = $("btn-pwa-install");
  if (!btn) return;
  if (deferredInstallPrompt || (isMobileViewport() && !isRunningStandalone())) {
    btn.classList.remove("hidden");
  } else {
    btn.classList.add("hidden");
  }
}

function initPwa() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").then((reg) => {
      reg.update().catch(() => {});
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") reg.update().catch(() => {});
      });
    }).catch(() => {});
    let refreshing = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });
  }
  syncMobileInstallButton();
  window.addEventListener("resize", syncMobileInstallButton);
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    syncMobileInstallButton();
  });
  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    syncMobileInstallButton();
    showToastCard({ title: "Musique instalado!", message: "App adicionado à tela inicial.", type: "success" });
  });
}

async function promptPwaInstall() {
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice.catch(() => {});
    deferredInstallPrompt = null;
    syncMobileInstallButton();
    return;
  }
  const ua = navigator.userAgent || "";
  const isIos = /iphone|ipad|ipod/i.test(ua);
  const msg = isIos
    ? "No Safari do iPhone:\n1. Toque em Compartilhar (quadrado com seta pra cima).\n2. Toque em \"Adicionar à Tela de Início\".\n3. Confirme em \"Adicionar\"."
    : "No Chrome do Android:\n1. Toque no menu ⋮ (canto superior direito).\n2. Toque em \"Adicionar à tela inicial\" ou \"Instalar app\".\n3. Confirme para abrir como aplicativo!";
  await appAlert(msg, { title: "Instalar Musique no Celular", okText: "Entendi" });
}

/* ---------- Compact Spec-Compliant QR Code SVG Generator (Byte Mode, ECC-L, v1–v4) ---------- */
function renderQrSvg(text) {
  const bytes = Array.from(new TextEncoder().encode(String(text || "")));
  // [version, size, totalDataCW, ecCWPerBlock, alignCenters]
  const SPECS = [
    [1, 21, 19, 7, []],
    [2, 25, 34, 10, [18]],
    [3, 29, 55, 15, [22]],
    [4, 33, 80, 20, [26]],
  ];
  const spec = SPECS.find((s) => bytes.length + 2 <= s[2]) || SPECS[SPECS.length - 1];
  const [, size, dataCW, ecCW, aligns] = spec;

  // GF(256) with primitive poly 0x11D
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

  // RS generator polynomial of degree ecCW
  let gen = [1];
  for (let i = 0; i < ecCW; i++) {
    const next = new Array(gen.length + 1).fill(0);
    for (let j = 0; j < gen.length; j++) {
      next[j] ^= gen[j];
      next[j + 1] ^= gfMul(gen[j], EXP[i]);
    }
    gen = next;
  }

  // Encode bits: mode 0100 (byte), length (8 bits for v1-v9), payload, terminator, pad bytes
  const bits = [];
  const pushBits = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); };
  const maxBytes = Math.min(bytes.length, dataCW - 2);
  pushBits(0b0100, 4);
  pushBits(maxBytes, 8);
  for (let i = 0; i < maxBytes; i++) pushBits(bytes[i], 8);
  const totalBits = dataCW * 8;
  for (let i = 0; i < 4 && bits.length < totalBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const cw = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    cw.push(b);
  }
  const pads = [0xec, 0x11];
  let pIdx = 0;
  while (cw.length < dataCW) { cw.push(pads[pIdx & 1]); pIdx++; }

  // Reed-Solomon ECC bytes (single block for v1-v4 ECC-L)
  const ec = new Array(ecCW).fill(0);
  for (let i = 0; i < cw.length; i++) {
    const factor = cw[i] ^ ec[0];
    ec.shift();
    ec.push(0);
    for (let j = 0; j < ecCW; j++) ec[j] ^= gfMul(gen[j + 1], factor);
  }
  const allCW = cw.concat(ec);

  const grid = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
  const reserved = Array.from({ length: size }, () => new Uint8Array(size));
  const setMod = (r, c, v, res = true) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    grid[r][c] = v ? 1 : 0;
    if (res) reserved[r][c] = 1;
  };
  const drawFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const inside = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const border = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const center = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setMod(r0 + dr, c0 + dc, inside && (border || center));
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    setMod(6, i, i % 2 === 0);
    setMod(i, 6, i % 2 === 0);
  }
  for (const ac of aligns) {
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        const dark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
        setMod(ac + dr, ac + dc, dark);
      }
    }
  }
  setMod(size - 8, 8, true); // dark module

  // Reserve format info strips
  for (let i = 0; i <= 8; i++) {
    if (!reserved[8][i]) reserved[8][i] = 1;
    if (!reserved[i][8]) reserved[i][8] = 1;
  }
  for (let i = size - 8; i < size; i++) {
    if (!reserved[8][i]) reserved[8][i] = 1;
    if (!reserved[i][8]) reserved[i][8] = 1;
  }

  // Zig-zag data placement + Mask 0 ((r + c) % 2 === 0)
  const dataBits = [];
  for (const b of allCW) {
    for (let i = 7; i >= 0; i--) dataBits.push((b >> i) & 1);
  }
  let bitIdx = 0;
  let up = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col--;
    for (let k = 0; k < size; k++) {
      const r = up ? size - 1 - k : k;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (!reserved[r][c]) {
          const bit = bitIdx < dataBits.length ? dataBits[bitIdx++] : 0;
          grid[r][c] = bit ^ (((r + c) & 1) === 0 ? 1 : 0);
        }
      }
    }
    up = !up;
  }

  // Format bits for ECC-L (01) + Mask 0 (000) -> 111011111000100 (MSB first)
  const fmt = "111011111000100";
  const fmtA = [[8,0],[8,1],[8,2],[8,3],[8,4],[8,5],[8,7],[8,8],[7,8],[5,8],[4,8],[3,8],[2,8],[1,8],[0,8]];
  const fmtB = [[size-1,8],[size-2,8],[size-3,8],[size-4,8],[size-5,8],[size-6,8],[size-7,8],[8,size-8],[8,size-7],[8,size-6],[8,size-5],[8,size-4],[8,size-3],[8,size-2],[8,size-1]];
  for (let i = 0; i < 15; i++) {
    const v = fmt[i] === "1" ? 1 : 0;
    grid[fmtA[i][0]][fmtA[i][1]] = v;
    grid[fmtB[i][0]][fmtB[i][1]] = v;
  }

  const q = 2;
  const vb = size + q * 2;
  let paths = "";
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (grid[r][c] === 1) paths += `M${c + q},${r + q}h1v1h-1z`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vb} ${vb}" shape-rendering="crispEdges"><rect width="${vb}" height="${vb}" fill="#fff"/><path d="${paths}" fill="#000"/></svg>`;
}

let lastMobileUrl = "http://127.0.0.1:8765";

async function loadMobileInfo() {
  try {
    const data = await apiJson("/api/mobile/info");
    if (data.url) {
      lastMobileUrl = data.url;
      if ($("mobile-lan-url")) $("mobile-lan-url").textContent = data.url;
      if ($("mobile-modal-url")) $("mobile-modal-url").textContent = data.url;
      if ($("mobile-qr-box")) $("mobile-qr-box").innerHTML = renderQrSvg(data.url);
    }
  } catch {
    // ignore
  }
}

async function openMobileConnectModal() {
  const modal = $("mobile-connect-modal");
  if (!modal) return;
  modal.classList.remove("hidden");
  await loadMobileInfo();
  if ($("mobile-qr-box") && !$("mobile-qr-box").innerHTML.trim()) {
    $("mobile-qr-box").innerHTML = renderQrSvg(lastMobileUrl);
  }
}

/* ---------- v4.6.0: Menu de Contexto estilo Windows + Propriedades + Helpers ---------- */
function triggerFileDownload(url, filename = "") {
  const a = document.createElement("a");
  a.href = url;
  if (filename) a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

async function trimProcessMemoryUi() {
  try {
    await apiJson("/api/system/trim-memory", { method: "POST" });
    showToast("Memória RAM otimizada!", "success");
  } catch (err) {
    showToast(err.message || "Falha ao otimizar memória.", "error");
  }
}

async function shareDownloadFromMenu(item) {
  try {
    showToast(`Enviando "${item.title}" para a nuvem...`);
    await apiJson("/api/community/share-download", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: item.filename, shared_by: "Anônimo", title: item.title }),
    });
    showToast("Enviado para a Nuvem!", "success");
    if (typeof loadCommunity === "function") loadCommunity();
  } catch (err) {
    showToast(err.message || "Erro ao enviar para a nuvem.", "error");
  }
}

async function shareStemsFromMenu(item) {
  try {
    showToast(`Enviando sessão "${item.source_name || item.folder}" para a nuvem...`);
    await apiJson("/api/community/share-stems", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folder: item.folder, shared_by: "Anônimo", title: item.source_name || item.folder }),
    });
    showToast("Sessão enviada para a Nuvem!", "success");
    if (typeof loadCommunity === "function") loadCommunity();
  } catch (err) {
    showToast(err.message || "Erro ao enviar sessão.", "error");
  }
}

function closeContextMenu() {
  const menu = $("app-context-menu");
  if (!menu) return;
  menu.classList.add("hidden");
  menu.setAttribute("aria-hidden", "true");
  menu.innerHTML = "";
}

function _buildCtxMenuItem(def) {
  if (def.sep) {
    const sep = document.createElement("div");
    sep.className = "ctx-sep";
    return sep;
  }
  if (Array.isArray(def.submenu) && def.submenu.length) {
    const wrap = document.createElement("div");
    wrap.className = "ctx-subwrap";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ctx-item";
    btn.innerHTML = `<span class="ctx-icon"></span><span class="ctx-label"></span><span class="ctx-hint">▸</span>`;
    btn.querySelector(".ctx-icon").textContent = def.icon || "";
    btn.querySelector(".ctx-label").textContent = def.label || "";
    const sub = document.createElement("div");
    sub.className = "ctx-submenu";
    def.submenu.forEach((child) => sub.appendChild(_buildCtxMenuItem(child)));
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      wrap.classList.toggle("is-open");
    });
    wrap.addEventListener("mouseenter", () => {
      const rect = wrap.getBoundingClientRect();
      wrap.classList.toggle("flip-left", rect.right + 230 > window.innerWidth);
    });
    wrap.append(btn, sub);
    return wrap;
  }
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "ctx-item";
  if (def.primary) btn.classList.add("is-primary");
  if (def.danger) btn.classList.add("is-danger");
  if (def.disabled) btn.classList.add("is-disabled");
  btn.innerHTML = `<span class="ctx-icon"></span><span class="ctx-label"></span>${def.hint ? `<span class="ctx-hint"></span>` : ""}`;
  btn.querySelector(".ctx-icon").textContent = def.icon || "";
  btn.querySelector(".ctx-label").textContent = def.label || "";
  if (def.hint) btn.querySelector(".ctx-hint").textContent = def.hint;
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    closeContextMenu();
    if (typeof def.onClick === "function") def.onClick();
  });
  return btn;
}

function openContextMenu(x, y, items) {
  const menu = $("app-context-menu");
  if (!menu || !Array.isArray(items) || !items.length) return;
  menu.innerHTML = "";
  items.forEach((def) => menu.appendChild(_buildCtxMenuItem(def)));
  menu.classList.remove("hidden");
  menu.setAttribute("aria-hidden", "false");

  const mw = menu.offsetWidth || 230;
  const mh = menu.offsetHeight || 200;
  const pad = 8;
  const left = Math.max(pad, Math.min(x, window.innerWidth - mw - pad));
  const top = Math.max(pad, Math.min(y, window.innerHeight - mh - pad));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}

let _propRevealFn = null;
let _propCopyPathText = "";

function closePropertiesModal() {
  if ($("properties-modal")) $("properties-modal").classList.add("hidden");
  _propRevealFn = null;
  _propCopyPathText = "";
}

function openPropertiesModal({ badge = "ARQUIVO", title = "Propriedades", rows = [], path = "", stems = null, reveal = null }) {
  const modal = $("properties-modal");
  if (!modal) return;
  if ($("prop-kind-badge")) $("prop-kind-badge").textContent = badge;
  if ($("prop-title")) $("prop-title").textContent = title;
  const grid = $("prop-grid");
  if (grid) {
    grid.innerHTML = "";
    for (const [k, v] of rows) {
      const kEl = document.createElement("div");
      kEl.className = "prop-key";
      kEl.textContent = k;
      const vEl = document.createElement("div");
      vEl.className = "prop-val";
      vEl.textContent = String(v ?? "—");
      grid.append(kEl, vEl);
    }
  }
  _propCopyPathText = path || "";
  if ($("prop-path-wrap") && $("prop-path-text")) {
    $("prop-path-text").textContent = path || "";
    $("prop-path-wrap").classList.toggle("hidden", !path);
  }
  if ($("btn-prop-copy-path")) {
    $("btn-prop-copy-path").classList.toggle("hidden", !path);
  }
  _propRevealFn = typeof reveal === "function" ? reveal : null;
  if ($("btn-prop-reveal")) {
    $("btn-prop-reveal").classList.toggle("hidden", !_propRevealFn);
  }
  if ($("prop-stems-wrap") && $("prop-stems-list")) {
    const hasStems = Array.isArray(stems) && stems.length > 0;
    $("prop-stems-wrap").classList.toggle("hidden", !hasStems);
    $("prop-stems-list").innerHTML = "";
    if (hasStems) {
      for (const s of stems) {
        const r = document.createElement("div");
        r.className = "prop-stem-row";
        const l = document.createElement("span");
        l.textContent = s.label;
        const v = document.createElement("span");
        v.className = "muted-sm";
        v.textContent = s.size;
        r.append(l, v);
        $("prop-stems-list").appendChild(r);
      }
    }
  }
  modal.classList.remove("hidden");
}

function initContextMenuAndProps() {
  document.addEventListener("click", (e) => {
    const menu = $("app-context-menu");
    if (menu && !menu.classList.contains("hidden") && !menu.contains(e.target)) closeContextMenu();
  });
  window.addEventListener("resize", closeContextMenu);
  window.addEventListener("scroll", closeContextMenu, true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeContextMenu();
      closePropertiesModal();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && snowState.running && !snowState.raf) {
      snowState.raf = requestAnimationFrame(tickSnow);
    }
  });

  // Global right-click menu on empty app areas (never hijacks inputs/textareas/selects)
  document.addEventListener("contextmenu", (e) => {
    if (e.target.closest("input, textarea, select, [contenteditable='true']")) return;
    if (e.target.closest("#app-context-menu")) {
      e.preventDefault();
      return;
    }
    e.preventDefault();
    const items = [
      { icon: "↻", label: "Atualizar Biblioteca", primary: true, onClick: () => loadLibrary() },
    ];
    if (isLocalDesktopClient()) {
      items.push({ icon: "📁", label: "Abrir Pasta de Downloads", onClick: () => openFolder("downloads") });
      items.push({ icon: "♫", label: "Abrir Pasta de Faixas", onClick: () => openFolder("stems") });
    }
    items.push({ sep: true });
    items.push({ icon: "⚡", label: "Otimizar Memória (RAM)", onClick: trimProcessMemoryUi });
    items.push({
      icon: "⚙",
      label: "Configurações",
      onClick: () => document.querySelector('.tab[data-tab="settings"]')?.click(),
    });
    items.push({
      icon: "ℹ",
      label: "Sobre o Musique",
      onClick: () => document.querySelector('.tab[data-tab="version"]')?.click(),
    });
    openContextMenu(e.clientX, e.clientY, items);
  });

  if ($("btn-prop-close")) $("btn-prop-close").addEventListener("click", closePropertiesModal);
  if ($("btn-prop-close-x")) $("btn-prop-close-x").addEventListener("click", closePropertiesModal);
  if ($("properties-modal")) {
    $("properties-modal").addEventListener("click", (e) => {
      if (e.target === $("properties-modal")) closePropertiesModal();
    });
  }
  if ($("btn-prop-copy-path")) {
    $("btn-prop-copy-path").addEventListener("click", async () => {
      if (!_propCopyPathText) return;
      try {
        await navigator.clipboard.writeText(_propCopyPathText);
        showToast("Caminho copiado!", "success");
      } catch {
        showToast("Não foi possível copiar o caminho.", "error");
      }
    });
  }
  if ($("btn-prop-reveal")) {
    $("btn-prop-reveal").addEventListener("click", () => {
      if (typeof _propRevealFn === "function") _propRevealFn();
    });
  }
}

/* ==================== v4.8.0: AUTH, PRESENÇA ONLINE, CHAT & TELEMETRIA ==================== */
let authMode = "login";
let activeCommentTrackId = "";

function setAuthMode(mode) {
  authMode = mode === "signup" ? "signup" : "login";
  $("auth-tab-login")?.classList.toggle("active", authMode === "login");
  $("auth-tab-signup")?.classList.toggle("active", authMode === "signup");
  $("auth-username-group")?.classList.toggle("hidden", authMode !== "signup");
  if ($("btn-auth-submit")) $("btn-auth-submit").textContent = authMode === "signup" ? "Criar Conta" : "Entrar";
  if ($("auth-modal-title")) $("auth-modal-title").textContent = authMode === "signup" ? "Criar Conta Musique" : "Entrar na Comunidade";
  $("auth-error-msg")?.classList.add("hidden");
}

function updateAuthUI() {
  const loggedIn = Boolean(state.auth.loggedIn && state.auth.user);
  const u = state.auth.user;
  const isAdmin = loggedIn && u.role === "admin";

  const topBtn = $("btn-account-open");
  if (topBtn) {
    if (loggedIn) {
      topBtn.classList.add("is-logged-in");
      topBtn.classList.toggle("is-admin", isAdmin);
      topBtn.style.background = u.avatar_color || "#e89c4f";
      topBtn.textContent = String(u.username || "M").trim().charAt(0).toUpperCase() || "M";
      topBtn.title = `@${u.username || "Músico"}${isAdmin ? " (ADM)" : ""} — Clique para ver seu perfil`;
    } else {
      topBtn.classList.remove("is-logged-in", "is-admin");
      topBtn.style.background = "";
      topBtn.textContent = "Entrar";
      topBtn.title = "Conta Musique (opcional — obrigatória para publicar na Comunidade)";
    }
  }

  const commStatus = $("community-auth-status");
  if (commStatus) {
    commStatus.innerHTML = "";
    if (!loggedIn) {
      const loginBtn = document.createElement("button");
      loginBtn.type = "button";
      loginBtn.className = "btn btn-secondary btn-sm";
      loginBtn.textContent = "Entrar";
      loginBtn.addEventListener("click", () => openAuthModal());
      commStatus.appendChild(loginBtn);
    }
  }

  $("auth-logged-out-view")?.classList.toggle("hidden", loggedIn);
  $("auth-logged-in-view")?.classList.toggle("hidden", !loggedIn);
  if (loggedIn) {
    if ($("auth-modal-title")) $("auth-modal-title").textContent = "Sua Conta";
    if ($("auth-profile-email")) $("auth-profile-email").textContent = u.email || u.username;
    if ($("auth-profile-username")) $("auth-profile-username").value = u.username || "";
    if ($("auth-profile-bio")) $("auth-profile-bio").value = u.bio || "";
    if ($("auth-profile-color")) $("auth-profile-color").value = u.avatar_color || "#e89c4f";
    if ($("auth-profile-avatar")) {
      $("auth-profile-avatar").textContent = String(u.username || "M").charAt(0).toUpperCase();
      $("auth-profile-avatar").style.background = u.avatar_color || "#e89c4f";
    }
    $("auth-profile-role-badge")?.classList.toggle("hidden", !isAdmin);
    $("btn-auth-admin-panel")?.classList.toggle("hidden", !isAdmin);
  } else {
    setAuthMode(authMode);
  }

  $("community-chat-compose")?.classList.toggle("hidden", !loggedIn);
  $("community-chat-login-gate")?.classList.toggle("hidden", loggedIn);
  $("track-comment-compose")?.classList.toggle("hidden", !loggedIn);
  $("track-comment-login-gate")?.classList.toggle("hidden", loggedIn);
}

function openAuthModal(note = "") {
  const modal = $("auth-modal");
  if (!modal) return;
  if ($("auth-modal-note")) {
    $("auth-modal-note").innerHTML = note
      ? `<strong>${escapeHtmlSafe(note)}</strong>`
      : 'O login é <strong>opcional</strong> para baixar, separar e usar a DAW local — e <strong>obrigatório</strong> apenas para publicar, comentar e conversar na aba Comunidade.';
  }
  $("auth-error-msg")?.classList.add("hidden");
  updateAuthUI();
  modal.classList.remove("hidden");
}

function escapeHtmlSafe(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function loadAuthMe() {
  try {
    const data = await apiJson("/api/auth/me");
    state.auth.loggedIn = Boolean(data && data.logged_in && data.user);
    state.auth.user = state.auth.loggedIn ? data.user : null;
  } catch {
    state.auth.loggedIn = false;
    state.auth.user = null;
  }
  updateAuthUI();
}

async function submitAuthForm() {
  const email = ($("auth-email")?.value || "").trim();
  const password = $("auth-password")?.value || "";
  const username = ($("auth-username")?.value || "").trim();
  const errEl = $("auth-error-msg");
  const btn = $("btn-auth-submit");
  if (errEl) { errEl.classList.add("hidden"); errEl.textContent = ""; }
  const old = btn ? btn.textContent : "";
  if (btn) { btn.disabled = true; btn.textContent = "Aguarde..."; }
  try {
    const endpoint = authMode === "signup" ? "/api/auth/signup" : "/api/auth/login";
    const body = authMode === "signup" ? { email, password, username } : { email, password };
    const data = await apiJson(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (data.needs_email_confirmation) {
      if (errEl) {
        errEl.textContent = data.message || "Verifique seu e-mail para confirmar a conta.";
        errEl.classList.remove("hidden");
      }
      showToast(data.message || "Verifique seu e-mail para confirmar!", "info");
      return;
    }
    if (data.logged_in && data.user) {
      state.auth.loggedIn = true;
      state.auth.user = data.user;
      updateAuthUI();
      $("auth-modal")?.classList.add("hidden");
      showToastCard({
        title: `Bem-vindo, @${data.user.username}!`,
        message: data.user.role === "admin" ? "Conta ADM conectada." : "Pronto para publicar e conversar na Comunidade.",
        type: "success",
        duration: 4500,
      });
      sendHeartbeat();
      if (currentTab === "hub") {
    renderHub();
  }
  syncDawFullscreenMode();
  if (currentTab === "community") {
        loadCommunity();
        loadCommunityChat();
      }
    }
  } catch (err) {
    if (errEl) {
      errEl.textContent = err.message || "Erro ao autenticar.";
      errEl.classList.remove("hidden");
    }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = old || (authMode === "signup" ? "Criar Conta" : "Entrar"); }
  }
}

async function saveAuthProfile() {
  const username = ($("auth-profile-username")?.value || "").trim();
  const bio = ($("auth-profile-bio")?.value || "").trim();
  const avatar_color = ($("auth-profile-color")?.value || "#e89c4f").trim();
  try {
    const data = await apiJson("/api/auth/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, bio, avatar_color }),
    });
    if (data && data.user) {
      state.auth.user = data.user;
      updateAuthUI();
      showToast("Perfil atualizado!", "success");
    }
  } catch (err) {
    showToast(err.message || "Erro ao salvar perfil.", "error");
  }
}

async function logoutAuth() {
  try {
    await apiJson("/api/auth/logout", { method: "POST" });
  } catch {}
  state.auth.loggedIn = false;
  state.auth.user = null;
  updateAuthUI();
  $("auth-modal")?.classList.add("hidden");
  showToast("Você saiu da sua conta.", "info");
  if (currentTab === "community") loadCommunity();
}

function sendHeartbeat() {
  const isMobile = /android|iphone|ipad|ipod/i.test(navigator.userAgent || "") || window.innerWidth <= 860;
  const platform = isLocalDesktopClient() ? "windows" : (isMobile ? "mobile_web" : "web");
  fetch("/api/telemetry/heartbeat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ current_tab: currentTab || "home", platform }),
  }).catch(() => {});
}

async function loadCommunityOnline() {
  const txt = $("community-online-text");
  const pills = $("community-online-pills");
  if (!txt || !pills) return;
  try {
    const data = await apiJson("/api/community/online");
    const users = Array.isArray(data.users) ? data.users : [];
    txt.textContent = users.length === 1 ? "1 músico online agora:" : `${users.length} músicos online agora:`;
    pills.innerHTML = "";
    if (!users.length) {
      txt.textContent = "Nenhum músico logado online no momento.";
      return;
    }
    for (const u of users) {
      const pill = document.createElement("span");
      pill.className = "online-user-pill";
      const dot = document.createElement("span");
      dot.className = "online-user-dot";
      dot.style.background = u.avatar_color || "#e89c4f";
      dot.textContent = String(u.username || "M").charAt(0).toUpperCase();
      const nm = document.createElement("span");
      nm.textContent = u.username || "Músico";
      pill.append(dot, nm);
      if (u.role === "admin") {
        const b = document.createElement("span");
        b.className = "badge-admin";
        b.textContent = "ADM";
        pill.appendChild(b);
      }
      pills.appendChild(pill);
    }
  } catch {
    txt.textContent = "Online agora indisponível";
  }
}

function renderChatMessagesInto(container, messages, onDelete) {
  if (!container) return;
  container.innerHTML = "";
  if (!messages.length) {
    container.innerHTML = '<p class="empty-state" style="padding:10px;">Nenhuma mensagem ainda. Comece a conversa!</p>';
    return;
  }
  const me = state.auth.loggedIn ? state.auth.user : null;
  for (const m of messages) {
    const item = document.createElement("div");
    item.className = "chat-msg";
    const head = document.createElement("div");
    head.className = "chat-msg-head";
    const author = document.createElement("span");
    author.className = "chat-msg-author";
    author.textContent = m.username || "Músico";
    if (m.role === "admin") {
      const b = document.createElement("span");
      b.className = "badge-admin";
      b.textContent = "ADM";
      author.appendChild(b);
    }
    const right = document.createElement("span");
    right.style.display = "inline-flex";
    right.style.alignItems = "center";
    right.style.gap = "6px";
    const timeEl = document.createElement("span");
    timeEl.className = "chat-msg-time";
    try {
      const d = new Date(m.created_at);
      timeEl.textContent = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    } catch {
      timeEl.textContent = "";
    }
    right.appendChild(timeEl);
    if (me && (me.role === "admin" || me.id === m.user_id)) {
      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn btn-ghost btn-xs";
      del.textContent = "×";
      del.title = "Apagar mensagem";
      del.addEventListener("click", () => onDelete(m.id));
      right.appendChild(del);
    }
    head.append(author, right);
    const body = document.createElement("div");
    body.className = "chat-msg-body";
    body.textContent = m.body || "";
    item.append(head, body);
    container.appendChild(item);
  }
  container.scrollTop = container.scrollHeight;
}

async function loadCommunityChat() {
  const list = $("community-chat-list");
  if (!list) return;
  try {
    const data = await apiJson("/api/community/chat?limit=50");
    renderChatMessagesInto(list, data.messages || [], deleteCommunityMessage);
  } catch (err) {
    list.innerHTML = `<p class="empty-state">Erro ao carregar chat: ${escapeHtmlSafe(err.message)}</p>`;
  }
}

async function sendCommunityChat() {
  if (!state.auth.loggedIn) {
    openAuthModal("Entre para enviar mensagens no chat.");
    return;
  }
  const inp = $("community-chat-input");
  const body = (inp?.value || "").trim();
  if (!body) return;
  if (inp) inp.value = "";
  try {
    await apiJson("/api/community/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body }),
    });
    await loadCommunityChat();
  } catch (err) {
    if (inp) inp.value = body;
    showToast(err.message || "Erro ao enviar mensagem.", "error");
  }
}

async function deleteCommunityMessage(msgId) {
  try {
    await apiJson(`/api/community/chat/${encodeSegment(msgId)}`, { method: "DELETE" });
    if (activeCommentTrackId && !$("track-comments-modal")?.classList.contains("hidden")) {
      await loadTrackComments(activeCommentTrackId);
    }
    await loadCommunityChat();
  } catch (err) {
    showToast(err.message || "Erro ao apagar mensagem.", "error");
  }
}

async function openTrackComments(tr) {
  activeCommentTrackId = tr.id || "";
  if ($("track-comments-title")) $("track-comments-title").textContent = tr.title || "Sessão";
  updateAuthUI();
  $("track-comments-modal")?.classList.remove("hidden");
  await loadTrackComments(activeCommentTrackId);
}

async function loadTrackComments(trackId) {
  const list = $("track-comments-list");
  if (!list || !trackId) return;
  list.innerHTML = '<p class="empty-state">Carregando...</p>';
  try {
    const data = await apiJson(`/api/community/chat?track_id=${encodeSegment(trackId)}&limit=80`);
    renderChatMessagesInto(list, data.messages || [], deleteCommunityMessage);
  } catch (err) {
    list.innerHTML = `<p class="empty-state">Erro ao carregar comentários: ${escapeHtmlSafe(err.message)}</p>`;
  }
}

async function sendTrackComment() {
  if (!state.auth.loggedIn) {
    $("track-comments-modal")?.classList.add("hidden");
    openAuthModal("Entre para comentar nesta sessão.");
    return;
  }
  const inp = $("track-comment-input");
  const body = (inp?.value || "").trim();
  if (!body || !activeCommentTrackId) return;
  if (inp) inp.value = "";
  try {
    await apiJson("/api/community/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body, track_id: activeCommentTrackId }),
    });
    await loadTrackComments(activeCommentTrackId);
  } catch (err) {
    if (inp) inp.value = body;
    showToast(err.message || "Erro ao comentar.", "error");
  }
}

let _tapTempoHits = [];
let _tapTempoFlashTimer = null;

function handleTapTempo() {
  const now = performance.now();
  const btn = $("btn-daw-tap-tempo");
  if (btn) {
    btn.classList.remove("is-tapping");
    void btn.offsetWidth;
    btn.classList.add("is-tapping");
    clearTimeout(_tapTempoFlashTimer);
    _tapTempoFlashTimer = setTimeout(() => btn.classList.remove("is-tapping"), 140);
  }
  // Subtle tactile click sound so user hears the pulse while tapping
  try {
    const ctx = ensureAudioContext();
    if (ctx) {
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = _tapTempoHits.length === 0 ? 1100 : 880;
      const t0 = ctx.currentTime;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.11, t0 + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.045);
      osc.connect(g); g.connect(ctx.destination);
      osc.start(t0); osc.stop(t0 + 0.055);
    }
  } catch {}

  if (_tapTempoHits.length && (now - _tapTempoHits[_tapTempoHits.length - 1]) > 2200) {
    _tapTempoHits = [];
  }
  _tapTempoHits.push(now);
  if (_tapTempoHits.length > 9) _tapTempoHits.shift();

  if (_tapTempoHits.length >= 2) {
    let sum = 0;
    for (let i = 1; i < _tapTempoHits.length; i++) {
      sum += (_tapTempoHits[i] - _tapTempoHits[i - 1]);
    }
    const avgMs = sum / (_tapTempoHits.length - 1);
    if (avgMs > 200 && avgMs < 1800) {
      const bpm = Math.max(40, Math.min(260, Math.round(60000 / avgMs)));
      state.mixer.baseBpm = bpm;
      state.mixer.targetBpm = bpm;
      state.mixer.speed = 1.0; // align grid & metronome to tapped song without warping audio!
      if ($("mixer-bpm-val")) $("mixer-bpm-val").textContent = `${bpm} BPM`;
      if ($("mixer-speed")) { $("mixer-speed").value = String(bpm); syncRangeFill($("mixer-speed")); }
      const dur = getMasterDuration();
      if (dur > 0) buildDawRuler(dur);
      for (const tr of state.mixer.tracks) {
        if (tr.previewEl) positionVirtualClip(tr, dur);
      }
      saveDawStateToServer(true);
    }
  }
}

async function loadAppConfig() {
  try {
    const cfg = await apiJson("/api/app-config", { cache: "no-store" });
    const banner = $("app-announcement-banner");
    const txt = $("app-announcement-text");
    if (!banner || !txt) return;
    if (cfg && cfg.announcement_active && String(cfg.announcement_text || "").trim()) {
      const type = cfg.announcement_type || "info";
      const dismissKey = `musique_dismiss_${type}_${cfg.announcement_text.slice(0, 48)}`;
      if (sessionStorage.getItem(dismissKey)) return;
      txt.textContent = cfg.announcement_text;
      banner.className = `app-announcement type-${type}`;
      const closeBtn = $("btn-announcement-close");
      if (closeBtn) {
        closeBtn.onclick = () => {
          banner.classList.add("hidden");
          sessionStorage.setItem(dismissKey, "1");
        };
      }
    } else {
      banner.classList.add("hidden");
    }
  } catch {}
}

/* ==================== MUSIQUE HUB, FX RACK, VST3, METRÔNOMO & GRAVAÇÃO ==================== */
let _sharedReverbBuffer = null;

function getSharedReverbImpulse(ctx, seconds = 1.5, decay = 2.4) {
  if (_sharedReverbBuffer && _sharedReverbBuffer.sampleRate === ctx.sampleRate) return _sharedReverbBuffer;
  const rate = ctx.sampleRate || 44100;
  const len = Math.floor(rate * seconds);
  const buf = ctx.createBuffer(2, len, rate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
  }
  _sharedReverbBuffer = buf;
  return buf;
}

function makeDriveCurve(amount) {
  const amt = Math.max(0, Number(amount || 0));
  if (amt < 0.01) return null; // True bypass: zero DC offset / zero harmonic noise
  const k = amt * 90;
  const samples = 4097; // Odd count -> exact 0.0 at center!
  const curve = new Float32Array(samples);
  const deg = Math.PI / 180;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = ((3 + k) * x * 20 * deg) / (Math.PI + k * Math.abs(x));
  }
  return curve;
}

function createRotaryKnob({ min = 0, max = 1, value = 0, defaultValue = 0, small = false, title = "", onChange = () => {} }) {
  let cur = Math.max(min, Math.min(max, Number(value) || 0));
  const el = document.createElement("div");
  el.className = `studio-knob${small ? " sm" : ""}`;
  if (title) el.title = title;
  const cap = document.createElement("div");
  cap.className = "studio-knob-cap";
  el.appendChild(cap);

  const updateVisual = () => {
    const pct = (cur - min) / Math.max(0.0001, max - min);
    el.style.setProperty("--knob-pct", String(Math.round(pct * 100)));
    el.style.setProperty("--knob-deg", `${(-135 + pct * 270).toFixed(1)}deg`);
  };
  updateVisual();

  let drag = null;
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    drag = { id: e.pointerId, startY: e.clientY, startVal: cur };
    el.setPointerCapture?.(e.pointerId);
  });
  el.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const range = max - min;
    const sens = e.shiftKey ? 0.002 : 0.0065;
    cur = Math.max(min, Math.min(max, drag.startVal + (drag.startY - e.clientY) * range * sens));
    updateVisual();
    onChange(cur);
  });
  const end = (e) => { if (drag && e.pointerId === drag.id) drag = null; };
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
  el.addEventListener("dblclick", (e) => {
    e.stopPropagation();
    cur = defaultValue;
    updateVisual();
    onChange(cur);
  });
  return {
    el,
    setValue(v) { cur = Math.max(min, Math.min(max, Number(v) || 0)); updateVisual(); },
  };
}

function ensureTrackReverb(fxNodes, wetVal = 0) {
  if (!fxNodes || fxNodes.convolver || !fxNodes.ctx) return;
  try {
    const conv = fxNodes.ctx.createConvolver();
    conv.buffer = getSharedReverbImpulse(fxNodes.ctx);
    const wet = fxNodes.ctx.createGain();
    wet.gain.value = Math.max(0, Math.min(0.65, wetVal));
    fxNodes.compNode.connect(conv);
    conv.connect(wet);
    wet.connect(fxNodes.fxSum);
    fxNodes.convolver = conv;
    fxNodes.reverbWet = wet;
  } catch {}
}

function ensureTrackChorus(fxNodes, wetVal = 0) {
  if (!fxNodes || fxNodes.chorusLfo || !fxNodes.ctx) return;
  try {
    const ctx = fxNodes.ctx;
    const cd = ctx.createDelay(0.06); cd.delayTime.value = 0.018;
    const lfo = ctx.createOscillator(); lfo.type = "sine"; lfo.frequency.value = 1.6;
    const depth = ctx.createGain(); depth.gain.value = 0.004 * Math.max(0, Math.min(1, wetVal));
    const wet = ctx.createGain(); wet.gain.value = Math.max(0, Math.min(0.6, wetVal));
    lfo.connect(depth);
    depth.connect(cd.delayTime);
    lfo.start();
    fxNodes.fxSum.connect(cd);
    cd.connect(wet);
    wet.connect(fxNodes.lpFilter);
    fxNodes.chorusDelay = cd;
    fxNodes.chorusLfo = lfo;
    fxNodes.chorusDepth = depth;
    fxNodes.chorusWet = wet;
  } catch {}
}

function applyTrackFx(track) {
  if (!track || !track.fx) return;
  const fx = track.fx;
  const bypass = Boolean(track.fxBypass);
  if (track.fxNodes) {
    try {
      const drv = bypass ? 0 : (fx.drive || 0);
      track.fxNodes.driveNode.curve = makeDriveCurve(drv);
      track.fxNodes.driveNode.oversample = drv > 0.01 ? "2x" : "none";
      const compAmt = bypass ? 0 : Math.max(0, Math.min(1, Number(fx.comp || 0)));
      smoothParam(track.fxNodes.compNode.threshold, -compAmt * 30, 0.02);
      smoothParam(track.fxNodes.compNode.ratio, 1 + compAmt * 11, 0.02);
      const dly = bypass ? 0 : Math.max(0, Math.min(0.65, Number(fx.delay || 0)));
      smoothParam(track.fxNodes.delayWet.gain, dly, 0.02);
      if (track.fxNodes.delayFeedback) smoothParam(track.fxNodes.delayFeedback.gain, dly > 0.01 ? 0.34 : 0, 0.025);
      const rev = bypass ? 0 : Math.max(0, Math.min(0.65, Number(fx.reverb || 0)));
      if (rev > 0.01) ensureTrackReverb(track.fxNodes, rev);
      if (track.fxNodes.reverbWet) smoothParam(track.fxNodes.reverbWet.gain, rev, 0.025);
      if (track.fxNodes.lpFilter) {
        const fNorm = bypass ? 1 : Math.max(0.05, Math.min(1, Number(fx.filter ?? 1)));
        smoothParam(track.fxNodes.lpFilter.frequency, 300 * Math.pow(20000 / 300, fNorm), 0.02);
      }
      const ch = bypass ? 0 : Math.max(0, Math.min(0.6, Number(fx.chorus || 0)));
      if (ch > 0.01) ensureTrackChorus(track.fxNodes, ch);
      if (track.fxNodes.chorusWet && track.fxNodes.chorusDepth) {
        smoothParam(track.fxNodes.chorusWet.gain, ch, 0.02);
        smoothParam(track.fxNodes.chorusDepth.gain, 0.004 * ch, 0.02);
      }
    } catch {}
  }
  if (track.eqNodes && track.eqNodes.length === 3) {
    for (let i = 0; i < 3; i++) {
      if (track.eqNodes[i]) smoothParam(track.eqNodes[i].gain, bypass ? 0 : Number(track.eqGains?.[i] || 0), 0.015);
    }
  }
  if (track.fxBtn) {
    const active = !bypass && ((Number(fx.drive || 0) > 0.01) || (Number(fx.comp || 0) > 0.01)
      || (Number(fx.delay || 0) > 0.01) || (Number(fx.reverb || 0) > 0.01)
      || (Number(fx.chorus || 0) > 0.01) || (Number(fx.filter ?? 1) < 0.98));
    track.fxBtn.classList.toggle("active-eq", active);
  }
  if (track.eqBtn) {
    track.eqBtn.classList.toggle("active-eq", !bypass && (track.eqGains || []).some((g) => Math.abs(g) >= 0.1));
  }
  window.MusiqueStudioPro?.syncMixerStripState?.(track.key);
}

let currentFxWindowTrack = null;
let currentFxVstParams = {};
let currentFxVstPath = "";
let fxWinBound = false;

function populateFxWinVstSelect() {
  const sel = $("fx-win-vst-select");
  if (!sel) return;
  const cur = sel.value;
  sel.innerHTML = '<option value="">Selecionar plugin .vst3...</option>';
  for (const p of state.vstPlugins || []) {
    const opt = document.createElement("option");
    opt.value = p.path;
    const tag = p.kind === "instrument" ? "[VSTi] " : p.kind === "effect" ? "[FX] " : "";
    const warn = p.status === "quarantined" ? " (Quarentena)" : p.arch === "x86" ? " (32-bit)" : "";
    opt.textContent = `${tag}${p.name}${warn}`;
    if (p.arch === "x86") opt.disabled = true;
    sel.appendChild(opt);
  }
  if (cur && [...sel.options].some((o) => o.value === cur)) sel.value = cur;
}

function invalidateVstCachesFor(pluginPath) {
  window.MusiqueStudioPro?.invalidateVstCaches?.(pluginPath);
}

async function retryVstPlugin(pluginPath, triggerBtn = null) {
  if (!pluginPath || window.__MUSIQUE_WEB_MODE__ === true) return null;
  if (triggerBtn) { triggerBtn.disabled = true; triggerBtn.textContent = "Testando..."; }
  try {
    const res = await apiJson("/api/daw/vst/retry", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: pluginPath }),
    });
    await scanVstPlugins(false, true);
    showToast(res?.message || "Plugin liberado da quarentena!");
    return res;
  } catch (err) {
    showToast(err.message || "Falha ao re-testar plugin VST3.", "error");
    await scanVstPlugins(false, false);
    return null;
  } finally {
    if (triggerBtn) { triggerBtn.disabled = false; triggerBtn.textContent = "Re-testar"; }
  }
}

function renderFxChainList(activeModule = "rt") {
  const list = $("fx-win-chain-list");
  const tr = currentFxWindowTrack;
  if (!list || !tr) return;
  const eqOn = (tr.eqGains || []).some((g) => Math.abs(g) >= 0.1);
  const fx = tr.fx || {};
  const modules = [
    { id: "eq", label: "EQ 3 Bandas", on: !tr.fxBypass && eqOn, pane: "rt" },
    { id: "drive", label: "Drive / Sat.", on: !tr.fxBypass && Number(fx.drive || 0) > 0.01, pane: "rt" },
    { id: "comp", label: "Compressor", on: !tr.fxBypass && Number(fx.comp || 0) > 0.01, pane: "rt" },
    { id: "delay", label: "Delay Stereo", on: !tr.fxBypass && Number(fx.delay || 0) > 0.01, pane: "rt" },
    { id: "reverb", label: "Reverb Sala", on: !tr.fxBypass && Number(fx.reverb || 0) > 0.01, pane: "rt" },
    { id: "chorus", label: "Chorus", on: !tr.fxBypass && Number(fx.chorus || 0) > 0.01, pane: "rt" },
    { id: "filter", label: "Filtro LP", on: !tr.fxBypass && Number(fx.filter ?? 1) < 0.98, pane: "rt" },
  ];
  list.innerHTML = "";
  for (const mod of modules) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `fw-chain-item${activeModule === mod.id ? " active" : ""}`;
    b.innerHTML = `<span class="fw-led${mod.on ? " on" : ""}"></span><span>${mod.label}</span>`;
    b.addEventListener("click", () => {
      $("fx-win-pane-rt")?.classList.remove("hidden");
      $("fx-win-pane-vst")?.classList.add("hidden");
      list.querySelectorAll(".fw-chain-item").forEach((x) => x.classList.remove("active"));
      b.classList.add("active");
      const targetEl = mod.id === "eq" ? $("fx-win-eq-grid") : document.querySelector(`[data-fw-fx="${mod.id}"]`);
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
        targetEl.classList.add("fw-highlight");
        setTimeout(() => targetEl.classList.remove("fw-highlight"), 650);
      }
    });
    list.appendChild(b);
  }
  const sep = document.createElement("div"); sep.className = "fw-chain-sep"; list.appendChild(sep);
  const vstBtn = document.createElement("button");
  vstBtn.type = "button";
  vstBtn.className = `fw-chain-item${activeModule === "vst" ? " active" : ""}`;
  vstBtn.innerHTML = `<span class="fw-led${state.vstPlugins.length ? " on" : ""}"></span><span>Plugins VST3 (PC)</span>`;
  vstBtn.addEventListener("click", () => {
    list.querySelectorAll(".fw-chain-item").forEach((x) => x.classList.remove("active"));
    vstBtn.classList.add("active");
    $("fx-win-pane-rt")?.classList.add("hidden");
    $("fx-win-pane-vst")?.classList.remove("hidden");
    populateFxWinVstSelect();
  });
  list.appendChild(vstBtn);
}

function renderFxWinControls() {
  const tr = currentFxWindowTrack;
  if (!tr) return;
  const presetsWrap = $("fx-win-presets");
  const eqWrap = $("fx-win-eq-grid");
  const rtWrap = $("fx-win-rt-grid");
  if (!presetsWrap || !eqWrap || !rtWrap) return;

  const eqDefs = [
    { label: "Grave", idx: 0 },
    { label: "Médio", idx: 1 },
    { label: "Agudo", idx: 2 },
  ];
  const fxDefs = [
    { key: "drive", label: "Drive", max: 1, scale: 100, unit: "%" },
    { key: "comp", label: "Compressor", max: 1, scale: 100, unit: "%" },
    { key: "delay", label: "Delay", max: 0.6, scale: 100, unit: "%" },
    { key: "reverb", label: "Reverb", max: 0.6, scale: 100, unit: "%" },
    { key: "chorus", label: "Chorus", max: 0.6, scale: 100, unit: "%" },
    { key: "filter", label: "Filtro LP", max: 1, scale: 100, unit: "%" },
  ];

  eqWrap.innerHTML = "";
  for (const d of eqDefs) {
    const val = Number(tr.eqGains?.[d.idx] || 0);
    const box = document.createElement("div"); box.className = "fw-param";
    const head = document.createElement("div"); head.className = "fw-param-head";
    const nm = document.createElement("span"); nm.textContent = d.label;
    const vl = document.createElement("strong"); vl.className = "fw-val";
    vl.textContent = `${val > 0 ? "+" : ""}${val.toFixed(1)} dB`;
    head.append(nm, vl);
    const sl = document.createElement("input");
    sl.type = "range"; sl.min = "-12"; sl.max = "12"; sl.step = "0.5"; sl.value = String(val);
    sl.addEventListener("input", () => {
      const nv = Number(sl.value);
      tr.eqGains[d.idx] = nv;
      vl.textContent = `${nv > 0 ? "+" : ""}${nv.toFixed(1)} dB`;
      applyTrackFx(tr);
      renderFxChainList();
      syncRangeFill(sl);
    });
    sl.addEventListener("dblclick", () => {
      sl.value = "0"; tr.eqGains[d.idx] = 0; vl.textContent = "0.0 dB";
      applyTrackFx(tr); renderFxChainList(); syncRangeFill(sl);
    });
    box.append(head, sl);
    eqWrap.appendChild(box);
  }

  rtWrap.innerHTML = "";
  rtWrap.classList.add("knobs-grid");
  const knobsRef = {};
  for (const def of fxDefs) {
    const defReset = def.key === "filter" ? 1 : 0;
    const val = Number(tr.fx?.[def.key] ?? defReset);
    const wrap = document.createElement("div"); wrap.className = "studio-knob-wrap"; wrap.dataset.fwFx = def.key;
    const vl = document.createElement("strong"); vl.className = "fw-val";
    vl.textContent = `${Math.round(val * def.scale)}${def.unit}`;
    const knob = createRotaryKnob({
      min: 0, max: def.max, value: val, defaultValue: defReset,
      title: `${def.label} (arraste vertical • duplo clique zera)`,
      onChange: (nv) => {
        tr.fx[def.key] = nv;
        vl.textContent = `${Math.round(nv * def.scale)}${def.unit}`;
        applyTrackFx(tr);
        renderFxChainList();
      },
    });
    const nm = document.createElement("span"); nm.className = "fw-knob-label"; nm.textContent = def.label;
    knobsRef[def.key] = { knob, vl, def };
    wrap.append(knob.el, nm, vl);
    rtWrap.appendChild(wrap);
  }

  presetsWrap.innerHTML = "";
  Object.entries(FX_PRESETS).forEach(([pName, vals]) => {
    const pb = document.createElement("button");
    pb.type = "button";
    pb.className = "fx-preset-btn";
    pb.textContent = pName;
    pb.addEventListener("click", () => {
      tr.fx = Object.assign({}, vals);
      Object.entries(knobsRef).forEach(([k, { knob, vl, def }]) => {
        const v = Number(tr.fx[k] ?? 0);
        knob.setValue(v);
        vl.textContent = `${Math.round(v * def.scale)}${def.unit}`;
      });
      applyTrackFx(tr);
      renderFxChainList();
    });
    presetsWrap.appendChild(pb);
  });

  $("fx-win-pane-rt")?.classList.toggle("is-bypassed", Boolean(tr.fxBypass));
  $("btn-fx-win-bypass")?.classList.toggle("is-active", Boolean(tr.fxBypass));
  requestAnimationFrame(() => syncAllRangeFills($("daw-fx-window")));
}

function resetTrackFxAndEq(tr) {
  if (!tr) return;
  tr.eqGains = [0, 0, 0];
  tr.fx = { drive: 0, comp: 0, delay: 0, reverb: 0, filter: 1, chorus: 0 };
  tr.fxBypass = false;
  applyTrackFx(tr);
  if (currentFxWindowTrack === tr) {
    renderFxWinControls();
    renderFxChainList();
  }
  saveDawStateToServer(true);
}

function updateFxWinVstHostBanner() {
  const box = $("fx-win-vst-install-box");
  if (!box) return;
  const needInstall = !state.vstHostInstalled && window.__MUSIQUE_WEB_MODE__ !== true;
  box.classList.toggle("hidden", !needInstall);
  if (needInstall && $("fx-win-vst-status")) {
    $("fx-win-vst-status").textContent = "Host VST3 não instalado (clique para ativar seus plugins)";
  }
}

function reloadTrackAudioAfterVstRender(tr) {
  if (!tr || !state.mixer.folder || !tr.filename) return;
  const folderRef = state.mixer.folder;
  const fileRef = tr.filename;
  const busted = `/api/files/stem/${encodeSegment(folderRef)}/${encodeSegment(fileRef)}?t=${Date.now()}`;
  if (_dawPlayback) {
    _dawPlayback.buffers.delete(`${folderRef}::${fileRef}`);
  }
  tr.audioBuffer = null;
  tr._usingBuffer = false;
  if (tr.audio) {
    tr.audio.src = busted;
    tr.audio.load();
  }
  const ctxRef = ensureAudioContext();
  if (_dawPlayback && ctxRef) {
    _dawPlayback.decodeTrack(ctxRef, folderRef, fileRef, busted).then((buf) => {
      if (!buf || state.mixer.folder !== folderRef) return;
      tr.audioBuffer = buf;
      if (state.mixer.playing && Math.abs((state.mixer.speed || 1.0) - 1.0) <= 0.001) {
        rescheduleDawBuffers(getCurrentMixerTime());
        applyMixerVolumes();
      }
    }).catch(() => {});
  }
  loadTrackPeaks(folderRef, tr);
}

async function loadVstPresetsFor(pluginPath) {
  const sel = $("fx-win-vst-preset-select");
  if (!sel) return;
  sel.innerHTML = '<option value="">— Presets do usuário —</option>';
  if (!pluginPath) return;
  try {
    const d = await apiJson(`/api/daw/vst/presets?path=${encodeURIComponent(pluginPath)}`);
    (d.presets || []).forEach((name) => {
      const opt = document.createElement("option");
      opt.value = name;
      opt.textContent = name;
      sel.appendChild(opt);
    });
  } catch {}
}

function renderFxVstChain(track) {
  const list = $("fx-win-vst-chain-list");
  const pdcBadge = $("fx-win-vst-pdc-total");
  if (!list || !track) return;
  if (!Array.isArray(track.vstChain)) track.vstChain = [];
  list.innerHTML = "";
  if (!track.vstChain.length) {
    list.innerHTML = '<small class="muted-sm">Nenhum plugin inserido na cadeia desta faixa.</small>';
    if (pdcBadge) pdcBadge.classList.add("hidden");
    return;
  }
  let totalLat = 0;
  track.vstChain.forEach((slot, idx) => {
    if (!slot.bypass) totalLat += Number(slot.latency_samples || 0);
    const row = document.createElement("div");
    row.className = `vst-chain-slot${slot.bypass ? " is-bypassed" : ""}`;
    const num = document.createElement("span");
    num.className = "muted-sm";
    num.textContent = `#${idx + 1}`;
    const nm = document.createElement("span");
    nm.className = "vst-chain-slot-name";
    nm.textContent = slot.name || "VST3";
    nm.title = `${slot.path || ""}${slot.latency_samples ? ` • PDC ${slot.latency_samples} smp` : ""}`;
    const dw = document.createElement("input");
    dw.type = "range"; dw.min = "0"; dw.max = "1"; dw.step = "0.05";
    dw.value = String(slot.dry_wet ?? 1);
    dw.title = `Mix Dry/Wet: ${Math.round((slot.dry_wet ?? 1) * 100)}%`;
    dw.addEventListener("input", () => {
      slot.dry_wet = Number(dw.value);
      dw.title = `Mix Dry/Wet: ${Math.round(slot.dry_wet * 100)}%`;
      markDawDirty();
    });
    const bBtn = document.createElement("button");
    bBtn.type = "button";
    bBtn.className = `ms-btn${slot.bypass ? " active-mute" : ""}`;
    bBtn.textContent = "B";
    bBtn.title = slot.bypass ? "Reativar slot (Bypass OFF)" : "Silenciar slot (Bypass ON)";
    bBtn.addEventListener("click", () => {
      slot.bypass = !slot.bypass;
      renderFxVstChain(track);
      markDawDirty();
    });
    const uiBtn = document.createElement("button");
    uiBtn.type = "button";
    uiBtn.className = "ms-btn";
    uiBtn.textContent = "UI";
    uiBtn.title = "Abrir janela nativa deste slot";
    uiBtn.addEventListener("click", async () => {
      try {
        await apiJson("/api/daw/vst/open-editor", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: slot.path, plugin_name: slot.plugin_name || "", track_key: slot.state_key || slot.id, folder: state.mixer.folder || "" }),
        });
        invalidateVstCachesFor(slot.path);
        showToast(`Estado salvo para ${slot.name}!`);
      } catch (err) {
        showToast(err.message || "Falha ao abrir interface VST3.", "error");
      }
    });
    const upBtn = document.createElement("button");
    upBtn.type = "button"; upBtn.className = "ms-btn"; upBtn.textContent = "↑"; upBtn.disabled = idx === 0;
    upBtn.title = "Mover slot para cima";
    upBtn.addEventListener("click", () => {
      const tmp = track.vstChain[idx - 1];
      track.vstChain[idx - 1] = slot;
      track.vstChain[idx] = tmp;
      renderFxVstChain(track);
      markDawDirty();
    });
    const dnBtn = document.createElement("button");
    dnBtn.type = "button"; dnBtn.className = "ms-btn"; dnBtn.textContent = "↓"; dnBtn.disabled = idx === track.vstChain.length - 1;
    dnBtn.title = "Mover slot para baixo";
    dnBtn.addEventListener("click", () => {
      const tmp = track.vstChain[idx + 1];
      track.vstChain[idx + 1] = slot;
      track.vstChain[idx] = tmp;
      renderFxVstChain(track);
      markDawDirty();
    });
    const delBtn = document.createElement("button");
    delBtn.type = "button"; delBtn.className = "daw-clip-mini-btn danger"; delBtn.textContent = "×";
    delBtn.title = "Remover slot da cadeia";
    delBtn.addEventListener("click", () => {
      track.vstChain.splice(idx, 1);
      renderFxVstChain(track);
      markDawDirty();
    });
    row.append(num, nm, dw, bBtn, uiBtn, upBtn, dnBtn, delBtn);
    list.appendChild(row);
  });
  if (pdcBadge) {
    pdcBadge.textContent = `PDC ${totalLat} smp`;
    pdcBadge.classList.remove("hidden");
  }
}

function openTrackFxWindow(track, initialTab = "rt") {
  if (!track) return;
  const win = $("daw-fx-window");
  if (!win) return;
  currentFxWindowTrack = track;
  state.mixer.selectedTrackKey = track.key;
  if ($("fx-win-title")) $("fx-win-title").textContent = `FX: ${track.label || track.key}`;
  if ($("fx-win-color")) $("fx-win-color").style.background = track.color || "var(--accent)";
  win.classList.remove("hidden");
  renderFxWinControls();
  renderFxChainList(initialTab === "vst" ? "vst" : (initialTab === "eq" ? "eq" : "rt"));
  $("fx-win-pane-rt")?.classList.toggle("hidden", initialTab === "vst");
  $("fx-win-pane-vst")?.classList.toggle("hidden", initialTab !== "vst");
  populateFxWinVstSelect();
  updateFxWinVstHostBanner();
  renderFxVstChain(track);
  loadVstPresetsFor($("fx-win-vst-select")?.value || "");
  if (initialTab === "eq") {
    const eqEl = $("fx-win-eq-grid");
    eqEl?.classList.add("fw-highlight");
    setTimeout(() => eqEl?.classList.remove("fw-highlight"), 650);
  }
}

async function splitSelectedTrackAtPlayhead(explicitTrack = null) {
  const selClipTrack = state.mixer.selectedClip
    ? state.mixer.tracks.find((t) => t.key === state.mixer.selectedClip.trackKey && !t.empty && t.audio)
    : null;
  const tr = explicitTrack
    || selClipTrack
    || state.mixer.tracks.find((t) => t.key === state.mixer.selectedTrackKey && !t.empty && t.audio)
    || state.mixer.tracks.find((t) => !t.empty && t.audio);
  if (!tr || tr.empty || !tr.audio) {
    showToast("Selecione um clipe de áudio para cortar.", "info");
    return;
  }
  if (!Array.isArray(tr.clips) || !tr.clips.length) {
    tr.clips = normalizeTrackClips(null, tr.offset, tr.trimStart, tr.trimEnd);
  }
  const cutTimeline = getCurrentMixerTime();
  // Pick the clip covering cutTimeline (prefer currently selected clip if on this track)
  let targetClip = null;
  if (state.mixer.selectedClip?.trackKey === tr.key) {
    const sc = tr.clips.find((c) => c.id === state.mixer.selectedClip.clipId);
    if (sc) {
      const sb = getClipBounds(tr, sc);
      if (cutTimeline > sb.startOnTimeline + 0.06 && (sb.endOnTimeline <= 0 || cutTimeline < sb.endOnTimeline - 0.06)) {
        targetClip = sc;
      }
    }
  }
  if (!targetClip) {
    targetClip = tr.clips.find((c) => {
      const cb = getClipBounds(tr, c);
      return cutTimeline > cb.startOnTimeline + 0.06 && (cb.endOnTimeline <= 0 || cutTimeline < cb.endOnTimeline - 0.06);
    }) || null;
  }
  if (!targetClip) {
    showToast("Posicione a agulha dentro do clipe de áudio e aperte S para cortar (nada é excluído).", "info");
    return;
  }
  const cb = getClipBounds(tr, targetClip);
  const localCut = Math.round((cb.trimStart + (cutTimeline - cb.startOnTimeline)) * 1000) / 1000;
  const origTrimEnd = targetClip.trimEnd != null ? targetClip.trimEnd : (cb.effEnd > 0 ? Math.round(cb.effEnd * 1000) / 1000 : null);
  const ci = tr.clips.indexOf(targetClip);
  if (ci < 0) return;

  pushTimelineUndo("Cortar clipe");
  targetClip.trimEnd = localCut;
  const origFadeOut = Number(targetClip.fadeOut || 0);
  targetClip.fadeOut = 0;
  const part2 = {
    id: makeClipId(),
    offset: Math.round(cutTimeline * 1000) / 1000,
    trimStart: localCut,
    trimEnd: origTrimEnd,
    gain: Number(targetClip.gain ?? 1),
    fadeIn: 0,
    fadeOut: origFadeOut,
    muted: Boolean(targetClip.muted),
  };
  tr.clips.splice(ci + 1, 0, part2);
  syncLegacyClipProps(tr);
  renderTrackClips(tr);
  selectDawClip(tr, part2);
  if (state.mixer.playing) syncTracksToGlobalTime(cutTimeline, true);
  await saveDawStateToServer(true);
  showToast(`Clipe cortado em ${formatTimeDaw(cutTimeline)} — ambas as partes mantidas na mesma faixa!`);
}

function clearTrackMedia(track, skipSave = false) {
  if (!track) return;
  try {
    if (track.audio) {
      track.audio.pause();
      track.audio.removeAttribute("src");
      track.audio.load?.();
    }
  } catch {}
  track.audio = null;
  track.audioBuffer = null;
  track._usingBuffer = false;
  track.filename = "";
  track.empty = true;
  track.kind = "empty";
  track.clips = [];
  track.peaks = [];
  track.trimStart = 0;
  track.trimEnd = null;
  track.offset = 0;
  if (_dawSelection) {
    const remaining = _dawSelection.getAll().filter((x) => x.trackKey !== track.key);
    _dawSelection.selectAll(remaining);
  }
  if (state.mixer.selectedClip?.trackKey === track.key) {
    state.mixer.selectedClip = null;
  }
  syncSelectionDom();
  if (track.dbEl) track.dbEl.textContent = "Vazia";
  if (track.offsetValEl) track.offsetValEl.textContent = "0.00s";
  if (track.offsetBadgeEl) track.offsetBadgeEl.classList.add("hidden");
  if (track.waveColEl) {
    track.clipsLayerEl = null;
    const emptyLane = document.createElement("div");
    emptyLane.className = "empty-track-lane is-minimal";
    const loadAudioBtn = document.createElement("button");
    loadAudioBtn.type = "button";
    loadAudioBtn.className = "btn btn-secondary btn-xs empty-track-add-audio-btn";
    loadAudioBtn.textContent = "+ Áudio";
    loadAudioBtn.title = "Carregar arquivo de áudio nesta faixa vazia";
    loadAudioBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      pendingTrackUploadReplaceKey = track.key || "";
      const inp = $("daw-track-upload-input");
      if (inp) { inp.value = ""; inp.click(); }
    });
    emptyLane.appendChild(loadAudioBtn);
    track.waveColEl.replaceChildren(emptyLane);
  }
  applyMixerVolumes();
  const dur = getMasterDuration();
  if (dur > 0) buildDawRuler(dur);
  window.MusiqueStudioPro?.renderConsoleMixer?.();
  if (!skipSave) {
    saveDawStateToServer(true);
    showToast(`Mídia removida de "${track.label}" — faixa mantida vazia.`);
  }
}

function deleteSelectedClip() {
  const list = (_dawSelection && _dawSelection.size() > 0)
    ? _dawSelection.getAll()
    : (state.mixer.selectedClip ? [state.mixer.selectedClip] : []);
  if (!list.length) {
    const selTrack = state.mixer.tracks.find((t) => t.key === state.mixer.selectedTrackKey);
    if (selTrack) {
      if (!selTrack.empty && selTrack.clips?.length) {
        pushTimelineUndo("Remover mídia da faixa");
        clearTrackMedia(selTrack);
      } else {
        deleteDawTrack(selTrack);
      }
      return;
    }
    showToast("Selecione um clipe ou faixa primeiro para excluir.", "info");
    return;
  }
  pushTimelineUndo(list.length > 1 ? "Excluir clipes" : "Excluir clipe");
  const byTrack = new Map();
  for (const ref of list) {
    if (!byTrack.has(ref.trackKey)) byTrack.set(ref.trackKey, new Set());
    byTrack.get(ref.trackKey).add(ref.clipId);
  }
  let removed = 0;
  let lastTrack = null;
  for (const [tk, idSet] of byTrack.entries()) {
    const tr = state.mixer.tracks.find((t) => t.key === tk);
    if (!tr || !Array.isArray(tr.clips)) continue;
    const remClips = tr.clips.filter((c) => !idSet.has(c.id));
    if (remClips.length === 0) {
      clearTrackMedia(tr, true);
      removed += idSet.size;
    } else {
      removed += tr.clips.length - remClips.length;
      tr.clips = remClips;
      syncLegacyClipProps(tr);
      renderTrackClips(tr);
      lastTrack = tr;
    }
  }
  if (_dawSelection) {
    if (lastTrack && lastTrack.clips?.length) _dawSelection.selectSingle(lastTrack.key, lastTrack.clips[0].id);
    else _dawSelection.clear();
  } else {
    state.mixer.selectedClip = null;
  }
  syncSelectionDom();
  applyMixerVolumes();
  const dur = getMasterDuration();
  if (dur > 0) buildDawRuler(dur);
  if (state.mixer.playing) syncTracksToGlobalTime(getCurrentMixerTime(), true);
  saveDawStateToServer(true);
  showToast(removed > 1 ? `${removed} clipes removidos!` : "Clipe removido da faixa!");
}

const DAW_PALETTES = {
  classic: ["#a78bfa", "#f97316", "#22d3ee", "#facc15", "#4ade80", "#94a3b8", "#38bdf8", "#fb7185"],
  neon:    ["#f43f5e", "#e879f9", "#38bdf8", "#a3e635", "#fb923c", "#2dd4bf", "#818cf8", "#facc15"],
  warm:    ["#f59e0b", "#ef4444", "#eab308", "#fb923c", "#d97706", "#f87171", "#fcd34d", "#b45309"],
  ocean:   ["#0ea5e9", "#06b6d4", "#6366f1", "#2dd4bf", "#3b82f6", "#67e8f9", "#818cf8", "#0284c7"],
  pastel:  ["#c4b5fd", "#fda4af", "#7dd3fc", "#fde68a", "#86efac", "#fdba74", "#99f6e4", "#f9a8d4"],
};

let activeDawPalette = "classic";
let customDawColorOrder = null;

function applyDawTrackPalette(paletteName, shuffle = false) {
  const base = DAW_PALETTES[paletteName] || DAW_PALETTES.classic;
  activeDawPalette = DAW_PALETTES[paletteName] ? paletteName : "classic";
  let colors = base.slice();
  if (shuffle) {
    for (let i = colors.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [colors[i], colors[j]] = [colors[j], colors[i]];
    }
    customDawColorOrder = colors;
  } else {
    customDawColorOrder = null;
  }
  try {
    localStorage.setItem("musique_daw_palette", activeDawPalette);
    if (customDawColorOrder) localStorage.setItem("musique_daw_palette_order", JSON.stringify(customDawColorOrder));
    else localStorage.removeItem("musique_daw_palette_order");
  } catch {}
  document.querySelectorAll("[data-daw-palette]").forEach((el) => {
    el.classList.toggle("is-active", el.dataset.dawPalette === activeDawPalette);
  });
  (state.mixer.tracks || []).forEach((tr, idx) => {
    const c = colors[idx % colors.length];
    tr.color = c;
    if (tr.stripEl) {
      tr.stripEl.style.setProperty("--stem-color", c);
      tr.stripEl.style.borderLeftColor = c;
      const dot = tr.stripEl.querySelector(".track-color-dot");
      if (dot) dot.style.background = c;
    }
    if (tr.clipsLayerEl) renderTrackClips(tr);
    if (tr.previewEl) tr.previewEl.style.setProperty("--stem-color", c);
  });
  window.MusiqueStudioPro?.renderConsoleMixer?.();
}

function initDawPaletteMenu() {
  const btn = $("btn-daw-palette");
  const menu = $("daw-palette-menu");
  if (!btn || !menu || btn.dataset.wired) return;
  btn.dataset.wired = "1";
  try {
    activeDawPalette = localStorage.getItem("musique_daw_palette") || "classic";
    const saved = localStorage.getItem("musique_daw_palette_order");
    if (saved) customDawColorOrder = JSON.parse(saved);
  } catch {}
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    menu.classList.toggle("hidden");
  });
  menu.querySelectorAll("[data-daw-palette]").forEach((opt) => {
    opt.addEventListener("click", () => {
      applyDawTrackPalette(opt.dataset.dawPalette, false);
      menu.classList.add("hidden");
      showToast(`Paleta da DAW: ${opt.textContent.trim()}`);
    });
  });
  $("btn-daw-palette-shuffle")?.addEventListener("click", () => {
    applyDawTrackPalette(activeDawPalette, true);
    showToast("Ordem das cores das faixas embaralhada!");
  });
  document.addEventListener("click", (e) => {
    if (!menu.classList.contains("hidden") && !e.target.closest(".daw-palette-wrap")) {
      menu.classList.add("hidden");
    }
  });
}

function _serializeTrackForCopy(tr) {
  return {
    key: tr.key,
    label: tr.label,
    filename: tr.filename || "",
    empty: Boolean(tr.empty),
    kind: tr.kind || (tr.empty ? "empty" : "audio"),
    offset: Number(tr.offset || 0),
    trim_start: Number(tr.trimStart || 0),
    trim_end: tr.trimEnd == null ? null : Number(tr.trimEnd),
    clips: Array.isArray(tr.clips) ? tr.clips.map((c) => ({
      id: c.id,
      offset: Number(c.offset || 0),
      trim_start: Number(c.trimStart || 0),
      trim_end: c.trimEnd == null ? null : Number(c.trimEnd),
      gain: Number(c.gain ?? 1),
      fade_in: Number(c.fadeIn || 0),
      fade_out: Number(c.fadeOut || 0),
      muted: Boolean(c.muted),
    })) : undefined,
    bars: tr.bars,
    loop_reps: tr.loopReps,
    instrument: tr.instrument,
    octave: tr.octave,
    notes: Array.isArray(tr.notes) ? tr.notes.map((n) => Object.assign({}, n)) : undefined,
    pattern: tr.pattern ? JSON.parse(JSON.stringify(tr.pattern)) : undefined,
    swing: tr.swing,
    volume: Number(tr.volume ?? 0.5),
    pan: Number(tr.pan ?? 0),
    muted: Boolean(tr.muted),
    solo: Boolean(tr.solo),
    eq: Array.isArray(tr.eqGains) ? tr.eqGains.slice() : [0, 0, 0],
  };
}

async function duplicateDawTrack(track) {
  if (!track || !state.mixer.folder) return;
  const newKey = `tr_${Math.random().toString(16).slice(2, 8)}`;
  const curTracks = state.mixer.tracks.map(_serializeTrackForCopy);
  const copyObj = _serializeTrackForCopy(track);
  copyObj.key = newKey;
  copyObj.label = `${track.label || "Track"} (cópia)`.slice(0, 80);
  if (Array.isArray(copyObj.clips)) {
    copyObj.clips = copyObj.clips.map((c) => Object.assign({}, c, { id: makeClipId() }));
  }
  const idx = state.mixer.tracks.findIndex((t) => t.key === track.key);
  curTracks.splice(idx >= 0 ? idx + 1 : curTracks.length, 0, copyObj);
  try {
    const res = await apiJson("/api/daw/state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        folder: state.mixer.folder,
        stems: curTracks,
        daw_state: { tracks: curTracks },
      }),
    });
    if (res?.stems) {
      openMixer(res.stems);
      state.mixer.selectedTrackKey = newKey;
      showToast(`Faixa "${track.label}" duplicada!`);
    }
  } catch (err) {
    showToast(err.message || "Falha ao duplicar faixa.", "error");
  }
}

function _buildClipboardFromSelection() {
  const list = (_dawSelection && _dawSelection.size() > 0)
    ? _dawSelection.getAll()
    : (state.mixer.selectedClip ? [state.mixer.selectedClip] : []);
  const resolved = [];
  for (const ref of list) {
    const tr = state.mixer.tracks.find((t) => t.key === ref.trackKey);
    const orig = tr?.clips?.find((c) => c.id === ref.clipId);
    if (tr && orig && tr.filename) resolved.push({ tr, orig });
  }
  if (!resolved.length) return null;
  const minOff = Math.min(...resolved.map((r) => Number(r.orig.offset || 0)));
  const first = resolved[0];
  return {
    sourceTrackKey: first.tr.key,
    filename: first.tr.filename,
    label: first.tr.label,
    peaks: Array.isArray(first.tr.peaks) ? first.tr.peaks.slice() : [],
    trimStart: Number(first.orig.trimStart || 0),
    trimEnd: first.orig.trimEnd == null ? null : Number(first.orig.trimEnd),
    gain: Number(first.orig.gain ?? 1),
    fadeIn: Number(first.orig.fadeIn || 0),
    fadeOut: Number(first.orig.fadeOut || 0),
    muted: Boolean(first.orig.muted),
    clips: resolved.map((r) => ({
      relOffset: Math.max(0, Math.round((Number(r.orig.offset || 0) - minOff) * 1000) / 1000),
      filename: r.tr.filename,
      trimStart: Number(r.orig.trimStart || 0),
      trimEnd: r.orig.trimEnd == null ? null : Number(r.orig.trimEnd),
      gain: Number(r.orig.gain ?? 1),
      fadeIn: Number(r.orig.fadeIn || 0),
      fadeOut: Number(r.orig.fadeOut || 0),
      muted: Boolean(r.orig.muted),
    })),
  };
}

function cutSelectedClip() {
  const cb = _buildClipboardFromSelection();
  if (!cb) {
    showToast("Clique em um clipe de áudio primeiro para recortar (Ctrl+X).", "info");
    return;
  }
  state.mixer.copiedClip = cb;
  deleteSelectedClip();
  showToast(`${cb.clips.length} clipe(s) recortado(s)! Selecione a faixa destino e aperte Ctrl+V.`, "info");
}

function copySelectedClip() {
  const cb = _buildClipboardFromSelection();
  if (!cb) {
    showToast("Clique em um clipe de áudio primeiro para copiar (Ctrl+C).", "info");
    return;
  }
  state.mixer.copiedClip = cb;
  showToast(`${cb.clips.length} clipe(s) copiado(s)! Selecione qualquer faixa e aperte Ctrl+V.`, "info");
}

async function pasteCopiedClip() {
  const cc = state.mixer.copiedClip;
  if (!cc) {
    showToast("Nenhum clipe copiado ainda. Selecione um clipe e aperte Ctrl+C ou Ctrl+X.", "info");
    return;
  }
  const pasteAt = Math.max(0, Math.round(getCurrentMixerTime() * 1000) / 1000);
  const clipDefs = Array.isArray(cc.clips) && cc.clips.length
    ? cc.clips
    : [{ relOffset: 0, filename: cc.filename, trimStart: cc.trimStart, trimEnd: cc.trimEnd, gain: cc.gain, fadeIn: cc.fadeIn || 0, fadeOut: cc.fadeOut || 0, muted: cc.muted }];
  const selected = state.mixer.tracks.find((t) => t.key === state.mixer.selectedTrackKey) || null;
  const source = state.mixer.tracks.find((t) => t.key === cc.sourceTrackKey) || null;
  const target = selected || source;

  // Case 1: Paste into SAME audio file track (instant, no reload!)
  if (target && !target.empty && target.filename && target.filename === cc.filename && Array.isArray(target.clips)) {
    pushTimelineUndo("Colar clipe(s)");
    const pastedIds = [];
    for (const cd of clipDefs) {
      const pasted = {
        id: makeClipId(),
        offset: Math.round((pasteAt + Number(cd.relOffset || 0)) * 1000) / 1000,
        trimStart: Number(cd.trimStart || 0),
        trimEnd: cd.trimEnd == null ? null : Number(cd.trimEnd),
        gain: Number(cd.gain ?? 1),
        fadeIn: Number(cd.fadeIn || 0),
        fadeOut: Number(cd.fadeOut || 0),
        muted: Boolean(cd.muted),
      };
      target.clips.push(pasted);
      pastedIds.push({ trackKey: target.key, clipId: pasted.id });
    }
    syncLegacyClipProps(target);
    renderTrackClips(target);
    if (_dawSelection) _dawSelection.selectAll(pastedIds);
    syncSelectionDom();
    const dur = getMasterDuration();
    if (dur > 0) buildDawRuler(dur);
    if (state.mixer.playing) syncTracksToGlobalTime(getCurrentMixerTime(), true);
    saveDawStateToServer(true);
    showToast(`${pastedIds.length} clipe(s) colado(s) em ${formatTimeDaw(pasteAt)} na faixa "${target.label}"!`);
    return;
  }

  // Case 2: Paste into a DIFFERENT EMPTY track (reload-free in-place hydration!)
  if (target && target.empty && cc.filename && state.mixer.folder) {
    pushTimelineUndo("Colar clipe(s)");
    const initialClips = clipDefs.map((cd) => ({
      id: makeClipId(),
      offset: Math.round((pasteAt + Number(cd.relOffset || 0)) * 1000) / 1000,
      trimStart: Number(cd.trimStart || 0),
      trimEnd: cd.trimEnd == null ? null : Number(cd.trimEnd),
      gain: Number(cd.gain ?? 1),
      fadeIn: Number(cd.fadeIn || 0),
      fadeOut: Number(cd.fadeOut || 0),
      muted: Boolean(cd.muted),
    }));
    hydrateEmptyTrackWithAudio(target, cc.filename, initialClips, cc.peaks);
    if (_dawSelection) _dawSelection.selectAll(target.clips.map((c) => ({ trackKey: target.key, clipId: c.id })));
    syncSelectionDom();
    const dur = getMasterDuration();
    if (dur > 0) buildDawRuler(dur);
    saveDawStateToServer(true);
    showToast(`${initialClips.length} clipe(s) colado(s) na faixa vazia "${target.label}" (sem recarregar)!`);
    return;
  }

  // Case 3: Different non-empty track -> create a clean new track at playhead
  if (cc.filename && state.mixer.folder) {
    const newKey = `tr_${Math.random().toString(16).slice(2, 8)}`;
    const curTracks = state.mixer.tracks.map(_serializeTrackForCopy);
    curTracks.push({
      key: newKey,
      label: `${cc.label || "Track"} (colado)`.slice(0, 80),
      filename: cc.filename,
      empty: false,
      kind: "audio",
      offset: pasteAt,
      trim_start: cc.trimStart,
      trim_end: cc.trimEnd,
      clips: clipDefs.map((cd) => ({
        id: makeClipId(),
        offset: Math.round((pasteAt + Number(cd.relOffset || 0)) * 1000) / 1000,
        trim_start: Number(cd.trimStart || 0),
        trim_end: cd.trimEnd == null ? null : Number(cd.trimEnd),
        gain: Number(cd.gain ?? 1),
        fade_in: Number(cd.fadeIn || 0),
        fade_out: Number(cd.fadeOut || 0),
        muted: Boolean(cd.muted),
      })),
      volume: 0.5,
      pan: 0,
      muted: false,
      solo: false,
      eq: [0, 0, 0],
    });
    try {
      const res = await apiJson("/api/daw/state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder: state.mixer.folder, stems: curTracks, daw_state: { tracks: curTracks } }),
      });
      if (res?.stems) {
        openMixer(res.stems);
        seekMixerTo(pasteAt);
        showToast(`Clipe(s) colado(s) em nova faixa em ${formatTimeDaw(pasteAt)}!`);
      }
    } catch (err) {
      showToast(err.message || "Falha ao colar clipe.", "error");
    }
    return;
  }

  showToast("Não foi possível colar este clipe aqui.", "info");
}

function duplicateSelectedClip() {
  const list = (_dawSelection && _dawSelection.size() > 0)
    ? _dawSelection.getAll()
    : (state.mixer.selectedClip ? [state.mixer.selectedClip] : []);
  if (!list.length) {
    showToast("Clique em um clipe de áudio primeiro para duplicar.", "info");
    return;
  }
  pushTimelineUndo(list.length > 1 ? "Duplicar clipes" : "Duplicar clipe");
  const newSel = [];
  const touched = new Set();
  for (const ref of list) {
    const tr = state.mixer.tracks.find((t) => t.key === ref.trackKey);
    if (!tr || !Array.isArray(tr.clips)) continue;
    const orig = tr.clips.find((c) => c.id === ref.clipId);
    if (!orig) continue;
    const ob = getClipBounds(tr, orig);
    const dup = {
      id: makeClipId(),
      offset: Math.round((ob.endOnTimeline > 0 ? ob.endOnTimeline : ob.startOnTimeline + 4) * 1000) / 1000,
      trimStart: orig.trimStart,
      trimEnd: orig.trimEnd,
      gain: Number(orig.gain ?? 1),
      fadeIn: Number(orig.fadeIn || 0),
      fadeOut: Number(orig.fadeOut || 0),
      muted: Boolean(orig.muted),
    };
    tr.clips.push(dup);
    syncLegacyClipProps(tr);
    touched.add(tr);
    newSel.push({ trackKey: tr.key, clipId: dup.id });
  }
  if (!newSel.length) return;
  touched.forEach((tr) => renderTrackClips(tr));
  if (_dawSelection) _dawSelection.selectAll(newSel);
  syncSelectionDom();
  const dur = getMasterDuration();
  if (dur > 0) buildDawRuler(dur);
  if (state.mixer.playing) syncTracksToGlobalTime(getCurrentMixerTime(), true);
  saveDawStateToServer(true);
  showToast(newSel.length > 1 ? `${newSel.length} clipes duplicados!` : "Clipe duplicado na mesma faixa!");
}

function closeTrackFxWindow() {
  $("daw-fx-window")?.classList.add("hidden");
  currentFxWindowTrack = null;
}

function openShortcutsModal() {
  $("modal-shortcuts")?.classList.remove("hidden");
}

function toggleSnap() {
  state.mixer.snapEnabled = !state.mixer.snapEnabled;
  const btn = $("btn-daw-snap-toggle");
  if (btn) {
    btn.classList.toggle("is-active", state.mixer.snapEnabled);
    btn.setAttribute("aria-pressed", String(state.mixer.snapEnabled));
  }
  showToast(state.mixer.snapEnabled ? "Snap à grade ativado" : "Snap desativado (ajuste livre)", "info");
}

function setGridDiv(divVal) {
  const n = Number(divVal);
  state.mixer.gridDiv = Number.isFinite(n) ? n : 0.25;
  if ($("daw-grid-div") && String($("daw-grid-div").value) !== String(state.mixer.gridDiv)) {
    $("daw-grid-div").value = String(state.mixer.gridDiv);
  }
}

function initFloatingFxWindow() {
  if (fxWinBound) return;
  fxWinBound = true;
  const win = $("daw-fx-window");
  const hdr = $("daw-fx-window-header");
  if (win && hdr) {
    let drag = null;
    hdr.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button")) return;
      const r = win.getBoundingClientRect();
      drag = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top };
      hdr.setPointerCapture?.(e.pointerId);
    });
    hdr.addEventListener("pointermove", (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const nx = Math.max(8, Math.min(window.innerWidth - 160, e.clientX - drag.dx));
      const ny = Math.max(8, Math.min(window.innerHeight - 80, e.clientY - drag.dy));
      win.style.left = `${nx}px`;
      win.style.top = `${ny}px`;
    });
    const end = (e) => { if (drag && e.pointerId === drag.id) drag = null; };
    hdr.addEventListener("pointerup", end);
    hdr.addEventListener("pointercancel", end);
  }

  $("btn-fx-win-close")?.addEventListener("click", closeTrackFxWindow);
  $("btn-fx-win-bypass")?.addEventListener("click", () => {
    if (!currentFxWindowTrack) return;
    currentFxWindowTrack.fxBypass = !currentFxWindowTrack.fxBypass;
    applyTrackFx(currentFxWindowTrack);
    renderFxWinControls();
    renderFxChainList();
  });
  $("btn-fx-win-reset")?.addEventListener("click", () => resetTrackFxAndEq(currentFxWindowTrack));
  $("btn-fx-win-vst-mgr")?.addEventListener("click", openVstManagerModal);
  $("btn-fx-win-vst-install")?.addEventListener("click", installVstHost);

  $("btn-fx-win-vst-editor")?.addEventListener("click", async () => {
    const p = $("fx-win-vst-select")?.value;
    if (!p) { showToast("Escolha um plugin .vst3 primeiro.", "info"); return; }
    if (!state.vstHostInstalled) {
      updateFxWinVstHostBanner();
      showToast("Instale o Host VST3 primeiro (botão acima).", "info");
      return;
    }
    const tk = currentFxWindowTrack?.vstStateKey || currentFxWindowTrack?.key || "";
    const btn = $("btn-fx-win-vst-editor");
    btn.disabled = true; btn.textContent = "Aberto...";
    showToast("Abrindo interface do plugin... Se abriu atrás do Musique, confira na barra de tarefas.", "info");
    try {
      const data = await apiJson("/api/daw/vst/open-editor", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: p, track_key: tk, folder: state.mixer.folder || "" }),
      });
      invalidateVstCachesFor(p);
      currentFxVstPath = data.path;
      currentFxVstParams = {};
      (data.parameters || []).forEach((prm) => {
        currentFxVstParams[prm.name] = prm.is_boolean ? Boolean(prm.raw_value) : Number(prm.raw_value || 0);
      });
      const kindBadge = $("fx-win-vst-kind");
      if (kindBadge) {
        kindBadge.classList.remove("hidden");
        kindBadge.textContent = data.is_instrument ? "Instrumento VSTi" : "Efeito VST3";
      }
      if (data.warning === "silence_detected") {
        showToast("Aviso: plugin carregado, mas sem áudio detectado (verifique samples/preset).", "warning");
      } else {
        showToast(`Parâmetros de ${data.name} atualizados!`);
      }
    } catch (err) {
      if (err.quarantined || err.status === 422) scanVstPlugins(false, false);
      showToast(err.message || "Falha ao abrir interface VST3.", "error");
    } finally {
      btn.disabled = false; btn.textContent = "Abrir Interface";
    }
  });

  $("btn-fx-win-vst-load")?.addEventListener("click", async () => {
    const p = $("fx-win-vst-select")?.value;
    const btn = $("btn-fx-win-vst-load");
    const paramsGrid = $("fx-win-vst-params");
    if (!p) { showToast("Escolha um plugin .vst3 primeiro.", "info"); return; }
    if (!state.vstHostInstalled) {
      updateFxWinVstHostBanner();
      showToast("Clique em 'Instalar Host VST3' acima para ativar plugins .vst3.", "info");
      return;
    }
    const tk = currentFxWindowTrack?.vstStateKey || currentFxWindowTrack?.key || "";
    btn.disabled = true; btn.textContent = "...";
    try {
      const data = await apiJson("/api/daw/vst/inspect", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: p, track_key: tk, folder: state.mixer.folder || "" }),
      });
      loadVstPresetsFor(p);
      currentFxVstPath = data.path;
      currentFxVstParams = {};
      const kindBadge = $("fx-win-vst-kind");
      if (kindBadge) {
        kindBadge.classList.remove("hidden");
        kindBadge.textContent = data.is_instrument ? "Instrumento VSTi" : "Efeito VST3";
      }
      paramsGrid.innerHTML = "";
      paramsGrid.classList.remove("hidden");
      const list = data.parameters || [];
      if (!list.length) {
        paramsGrid.innerHTML = '<small class="muted">Sem parâmetros ajustáveis expostos.</small>';
      } else {
        for (const prm of list) {
          currentFxVstParams[prm.name] = prm.is_boolean ? Boolean(prm.raw_value) : Number(prm.raw_value || 0);
          const row = document.createElement("div"); row.className = "vst-param-item";
          const lbl = document.createElement("span"); lbl.textContent = `${prm.label}: ${prm.value}`;
          if (prm.is_boolean) {
            const chk = document.createElement("input"); chk.type = "checkbox"; chk.checked = Boolean(prm.raw_value);
            chk.addEventListener("change", () => { currentFxVstParams[prm.name] = chk.checked; lbl.textContent = `${prm.label}: ${chk.checked ? "On" : "Off"}`; });
            row.append(lbl, chk);
          } else {
            const inp = document.createElement("input"); inp.type = "range";
            inp.min = String(prm.min_value ?? 0); inp.max = String(prm.max_value ?? 1); inp.step = "0.01"; inp.value = String(prm.raw_value ?? 0);
            inp.addEventListener("input", () => { currentFxVstParams[prm.name] = Number(inp.value); lbl.textContent = `${prm.label}: ${Number(inp.value).toFixed(2)}`; });
            row.append(lbl, inp);
          }
          paramsGrid.appendChild(row);
        }
      }
      if (data.warning === "silence_detected") {
        showToast("Aviso: plugin carregado com saída silenciosa (verifique biblioteca de samples).", "warning");
      } else {
        showToast(`Plugin ${data.name} carregado!`);
      }
    } catch (err) {
      if (err.quarantined || err.status === 422) scanVstPlugins(false, false);
      showToast(err.message || "Falha ao inspecionar VST3.", "error");
    } finally {
      btn.disabled = false; btn.textContent = "Carregar";
    }
  });

  $("btn-fx-win-vst-apply")?.addEventListener("click", async () => {
    const tr = currentFxWindowTrack;
    const p = currentFxVstPath || $("fx-win-vst-select")?.value;
    if (!tr) { showToast("Selecione uma faixa primeiro.", "info"); return; }
    if (!p) { showToast("Selecione e carregue um plugin VST3.", "info"); return; }
    const tk = tr.vstStateKey || tr.key || "";
    const btn = $("btn-fx-win-vst-apply");
    // If this track is MIDI (or empty without audio), a VSTi GENERATES audio from Piano Roll notes!
    if (tr.kind === "midi" || tr.empty || !tr.filename) {
      tr.vstiPath = p;
      tr.vstStateKey = tk;
      const notes = Array.isArray(tr.notes) ? tr.notes : [];
      if (!notes.length) {
        tr.kind = "midi";
        saveDawStateToServer(true);
        window.MusiqueStudioPro?.selectVirtualTrack?.(tr);
        showToast("VSTi ligado à faixa! Desenhe notas no Piano Roll e clique em Jogar WAV para gerar o som.", "info");
        return;
      }
      btn.disabled = true; btn.textContent = "Gerando som VSTi...";
      try {
        const bpm = Math.max(40, Number(state.mixer.targetBpm || 120));
        const data = await apiJson("/api/daw/vst/render-midi", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            folder: state.mixer.folder,
            plugin_path: p,
            track_key: tk,
            params: currentFxVstParams,
            bpm,
            bars: 128,
            loop_count: 1,
            label: `${tr.label} (VSTi)`,
            offset: Math.max(0, Number(tr.offset || 0)),
            sample_rate: 44100,
            notes,
          }),
        });
        if (data.stems) openMixer(data.stems);
        if (data.warning === "silence_detected") {
          showToast("Aviso: VSTi renderizou silêncio (verifique preset/samples/oitava).", "warning");
        } else {
          showToast("Som gerado pelo plugin VSTi a partir do Piano Roll!");
        }
      } catch (err) {
        if (err.quarantined || err.status === 422) scanVstPlugins(false, false);
        showToast(err.message || "Erro ao gerar som com VSTi.", "error");
      } finally {
        btn.disabled = false; btn.textContent = "Aplicar na Faixa";
      }
      return;
    }
    btn.disabled = true; btn.textContent = "Renderizando...";
    try {
      const rdata = await apiJson("/api/daw/vst/render-track", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder: state.mixer.folder, filename: tr.filename, plugin_path: p, track_key: tk, params: currentFxVstParams, dry_wet: 1.0 }),
      });
      reloadTrackAudioAfterVstRender(tr);
      const latInfo = Number(rdata?.latency_samples || 0) > 0 ? ` (PDC: ${rdata.latency_samples} smp)` : "";
      if (rdata?.warning === "silence_detected") {
        showToast("Aviso: plugin gerou áudio silencioso.", "warning");
      } else {
        showToast(`VST3 aplicado na faixa${latInfo}! Backup original preservado.`);
      }
    } catch (err) {
      if (err.quarantined || err.status === 422) scanVstPlugins(false, false);
      showToast(err.message || "Erro ao aplicar VST3.", "error");
    } finally {
      btn.disabled = false; btn.textContent = "Aplicar na Faixa";
    }
  });

  $("btn-fx-win-vst-revert")?.addEventListener("click", async () => {
    const tr = currentFxWindowTrack;
    if (!tr || tr.empty || !tr.filename) return;
    try {
      await apiJson("/api/daw/vst/revert-track", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder: state.mixer.folder, filename: tr.filename }),
      });
      reloadTrackAudioAfterVstRender(tr);
      showToast("Faixa revertida para o áudio original!");
    } catch (err) {
      showToast(err.message || "Nenhum original encontrado.", "info");
    }
  });

  $("fx-win-vst-select")?.addEventListener("change", (e) => loadVstPresetsFor(e.target.value));
  $("btn-fx-win-vst-add-slot")?.addEventListener("click", () => {
    const tr = currentFxWindowTrack;
    const sel = $("fx-win-vst-select");
    if (!tr || !sel?.value) { showToast("Escolha um plugin .vst3 primeiro.", "info"); return; }
    if (!Array.isArray(tr.vstChain)) tr.vstChain = [];
    const meta = (state.vstPlugins || []).find((x) => x.path === sel.value);
    const id = `vst_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    tr.vstChain.push({
      id,
      state_key: `${tr.key}_${id}`,
      path: sel.value,
      name: meta?.name || sel.options[sel.selectedIndex]?.textContent || "VST3",
      plugin_name: meta?.plugin_name || "",
      bypass: false,
      enabled: true,
      dry_wet: 1.0,
      latency_samples: Number(meta?.latency_samples || 0),
      params: Object.assign({}, currentFxVstParams || {}),
    });
    renderFxVstChain(tr);
    saveDawStateToServer(true);
    showToast("Plugin adicionado à cadeia da faixa!");
  });

  $("btn-fx-win-vst-apply-chain")?.addEventListener("click", async () => {
    const tr = currentFxWindowTrack;
    if (!tr || tr.empty || !tr.filename) { showToast("Selecione uma faixa de áudio para aplicar a cadeia.", "info"); return; }
    const btn = $("btn-fx-win-vst-apply-chain");
    btn.disabled = true; btn.textContent = "Processando cadeia...";
    try {
      const rdata = await apiJson("/api/daw/vst/render-chain", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder: state.mixer.folder, filename: tr.filename, chain: tr.vstChain || [] }),
      });
      reloadTrackAudioAfterVstRender(tr);
      const lat = Number(rdata?.total_latency_samples || 0);
      showToast(`Cadeia aplicada (${rdata.slots_applied || 0} slot(s), PDC ${lat} smp)!`);
    } catch (err) {
      if (err.quarantined || err.status === 422) scanVstPlugins(false, false);
      showToast(err.message || "Erro ao aplicar cadeia VST3.", "error");
    } finally {
      btn.disabled = false; btn.textContent = "Aplicar Cadeia (c/ PDC)";
    }
  });

  $("btn-fx-win-vst-preset-save")?.addEventListener("click", async () => {
    const p = $("fx-win-vst-select")?.value;
    if (!p) { showToast("Selecione um plugin primeiro.", "info"); return; }
    const pname = await appPrompt("Nome do preset VST3:", "Meu Preset", { title: "Salvar Preset VST3", okText: "Salvar" });
    if (!pname || !pname.trim()) return;
    try {
      const tk = currentFxWindowTrack?.vstStateKey || currentFxWindowTrack?.key || "";
      const res = await apiJson("/api/daw/vst/presets/save", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: p, track_key: tk, folder: state.mixer.folder || "", preset_name: pname.trim() }),
      });
      await loadVstPresetsFor(p);
      if ($("fx-win-vst-preset-select")) $("fx-win-vst-preset-select").value = res.preset_name;
      showToast(`Preset "${res.preset_name}" salvo!`);
    } catch (err) {
      showToast(err.message || "Erro ao salvar preset.", "error");
    }
  });

  $("btn-fx-win-vst-preset-load")?.addEventListener("click", async () => {
    const p = $("fx-win-vst-select")?.value;
    const pname = $("fx-win-vst-preset-select")?.value;
    if (!p || !pname) { showToast("Escolha um plugin e um preset salvo.", "info"); return; }
    try {
      const tk = currentFxWindowTrack?.vstStateKey || currentFxWindowTrack?.key || "";
      await apiJson("/api/daw/vst/presets/load", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: p, track_key: tk, folder: state.mixer.folder || "", preset_name: pname }),
      });
      invalidateVstCachesFor(p);
      showToast(`Preset "${pname}" carregado!`);
    } catch (err) {
      showToast(err.message || "Erro ao carregar preset.", "error");
    }
  });

  $("btn-vst-clear-quarantine")?.addEventListener("click", async () => {
    try {
      await apiJson("/api/daw/vst/clear-quarantine", { method: "POST" });
      showToast("Quarentena limpa! Reescaneando plugins...", "info");
      await scanVstPlugins(true, true);
      await loadVstDiagnosticsUI();
    } catch (err) {
      showToast(err.message || "Erro ao limpar quarentena.", "error");
    }
  });

  $("btn-daw-undo")?.addEventListener("click", () => undoTimeline());
  $("btn-daw-redo")?.addEventListener("click", () => redoTimeline());
  $("btn-daw-snap-toggle")?.addEventListener("click", toggleSnap);
  $("daw-grid-div")?.addEventListener("change", (e) => {
    setGridDiv(e.target.value);
    window.MusiqueStudioPro?.syncGridDivFromTimeline?.(Number(e.target.value));
  });
  $("btn-daw-shortcuts")?.addEventListener("click", openShortcutsModal);
  $("btn-shortcuts-close")?.addEventListener("click", () => $("modal-shortcuts")?.classList.add("hidden"));
  $("modal-shortcuts")?.addEventListener("click", (e) => {
    if (e.target === $("modal-shortcuts")) $("modal-shortcuts").classList.add("hidden");
  });

  // TCP width resizer & Dock height resizer & Wheel Zoom (Ctrl=H, Alt=V)
  const tcpRes = $("daw-tcp-resizer");
  const panel = $("mixer-panel");
  if (tcpRes && panel) {
    let tDrag = null;
    tcpRes.addEventListener("pointerdown", (e) => {
      e.preventDefault(); e.stopPropagation();
      tDrag = { id: e.pointerId, startX: e.clientX, startW: state.mixer.tcpWidth || 296 };
      tcpRes.classList.add("is-resizing");
      tcpRes.setPointerCapture?.(e.pointerId);
    });
    tcpRes.addEventListener("pointermove", (e) => {
      if (!tDrag || e.pointerId !== tDrag.id) return;
      const nw = Math.max(220, Math.min(420, Math.round(tDrag.startW + (e.clientX - tDrag.startX))));
      state.mixer.tcpWidth = nw;
      panel.style.setProperty("--tcp-width", `${nw}px`);
    });
    const endT = (e) => {
      if (!tDrag || (e && e.pointerId !== tDrag.id)) return;
      tDrag = null;
      tcpRes.classList.remove("is-resizing");
    };
    tcpRes.addEventListener("pointerup", endT);
    tcpRes.addEventListener("pointercancel", endT);
  }

  const dockRes = $("daw-dock-resizer");
  const dock = $("daw-studio-dock");
  if (dockRes && dock) {
    let dDrag = null;
    dockRes.addEventListener("pointerdown", (e) => {
      e.preventDefault(); e.stopPropagation();
      dDrag = { id: e.pointerId, startY: e.clientY, startH: dock.getBoundingClientRect().height || 232 };
      dockRes.classList.add("is-resizing");
      dockRes.setPointerCapture?.(e.pointerId);
    });
    dockRes.addEventListener("pointermove", (e) => {
      if (!dDrag || e.pointerId !== dDrag.id) return;
      const nh = Math.max(140, Math.min(Math.round(window.innerHeight * 0.72), Math.round(dDrag.startH + (dDrag.startY - e.clientY))));
      dock.style.flex = `0 0 ${nh}px`;
      dock.classList.remove("is-collapsed");
      $("daw-dock-body")?.classList.remove("hidden");
    });
    const endD = (e) => {
      if (!dDrag || (e && e.pointerId !== dDrag.id)) return;
      dDrag = null;
      dockRes.classList.remove("is-resizing");
    };
    dockRes.addEventListener("pointerup", endD);
    dockRes.addEventListener("pointercancel", endD);
  }

  $("btn-daw-autoscroll")?.addEventListener("click", () => {
    state.mixer.autoScroll = !state.mixer.autoScroll;
    const btn = $("btn-daw-autoscroll");
    if (btn) {
      btn.classList.toggle("is-active", state.mixer.autoScroll);
      btn.setAttribute("aria-pressed", String(state.mixer.autoScroll));
    }
    showToast(state.mixer.autoScroll ? "Auto-Scroll ativado" : "Auto-Scroll desativado", "info");
  });

  $("btn-daw-split-track")?.addEventListener("click", () => splitSelectedTrackAtPlayhead());
  const tlScroll = $("daw-timeline-scroll");
  tlScroll?.addEventListener("wheel", (e) => {
    if (e.ctrlKey && !e.shiftKey) {
      e.preventDefault();
      adjustTimelineZoom(e.deltaY < 0 ? 0.35 : -0.35, e.clientX);
    } else if (e.altKey || (e.ctrlKey && e.shiftKey)) {
      e.preventDefault();
      adjustVerticalZoom(e.deltaY < 0 ? 14 : -14, e.clientY);
    } else if (e.shiftKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      state.mixer._manualScrollUntil = performance.now() + 2500;
      tlScroll.scrollLeft = Math.max(0, tlScroll.scrollLeft + e.deltaY);
    } else {
      state.mixer._manualScrollUntil = performance.now() + 2500;
    }
  }, { passive: false });
  tlScroll?.addEventListener("pointerdown", () => {
    state.mixer._manualScrollUntil = performance.now() + 2500;
  }, { passive: true });
  let scrollCullRaf = 0;
  tlScroll?.addEventListener("scroll", () => {
    if (scrollCullRaf) return;
    scrollCullRaf = requestAnimationFrame(() => {
      scrollCullRaf = 0;
      paintVisibleDirtyClipCanvases();
    });
  }, { passive: true });

  // Marquee multi-clip selection on empty track lane background
  const tracksWrapEl = document.querySelector(".daw-tracks-wrap");
  if (tracksWrapEl && _dawSelection) {
    let mBox = null;
    let mStart = null;
    tracksWrapEl.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      if (e.target.closest(".daw-audio-clip, .daw-midi-clip, .track-header-col, .track-resize-handle, button, input, select")) return;
      if (!e.target.closest(".track-clips-layer, .track-wave-col")) return;
      mStart = { id: e.pointerId, x: e.clientX, y: e.clientY, active: false };
    });
    document.addEventListener("pointermove", (e) => {
      if (!mStart || e.pointerId !== mStart.id) return;
      const dx = e.clientX - mStart.x;
      const dy = e.clientY - mStart.y;
      if (!mStart.active && Math.hypot(dx, dy) > 6) {
        mStart.active = true;
        mBox = document.createElement("div");
        mBox.className = "daw-marquee-box";
        document.body.appendChild(mBox);
      }
      if (!mStart.active || !mBox) return;
      const left = Math.min(mStart.x, e.clientX);
      const top = Math.min(mStart.y, e.clientY);
      const width = Math.abs(dx);
      const height = Math.abs(dy);
      mBox.style.left = `${left}px`;
      mBox.style.top = `${top}px`;
      mBox.style.width = `${width}px`;
      mBox.style.height = `${height}px`;
      const rects = [];
      tracksWrapEl.querySelectorAll(".daw-audio-clip").forEach((el) => {
        const r = el.getBoundingClientRect();
        rects.push({ trackKey: el.dataset.trackKey || "", clipId: el.dataset.clipId || "", left: r.left, top: r.top, right: r.right, bottom: r.bottom });
      });
      const hits = _dawSelection.marqueeFilter(rects, { left, top, right: left + width, bottom: top + height });
      _dawSelection.selectAll(hits);
      syncSelectionDom();
    });
    const endMarquee = (e) => {
      if (!mStart || (e && e.pointerId !== mStart.id)) return;
      mStart = null;
      if (mBox) { mBox.remove(); mBox = null; }
    };
    document.addEventListener("pointerup", endMarquee);
    document.addEventListener("pointercancel", endMarquee);
  }

  document.querySelectorAll("[data-vsti-kind]").forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => {
      state.vstiFilterKind = tabBtn.dataset.vstiKind || "all";
      document.querySelectorAll("[data-vsti-kind]").forEach((b) => {
        const active = b === tabBtn;
        b.classList.toggle("is-active", active);
        b.classList.toggle("btn-secondary", active);
        b.classList.toggle("btn-ghost", !active);
      });
      if (window.MusiqueStudioPro?.refreshVstiPicker) {
        window.MusiqueStudioPro.refreshVstiPicker();
      } else {
        $("add-vsti-filter")?.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
  });

  const vstiListEl = $("add-vsti-list");
  if (vstiListEl && typeof MutationObserver === "function") {
    let enhancingVsti = false;
    new MutationObserver(() => {
      if (enhancingVsti) return;
      enhancingVsti = true;
      try {
        const kindFilter = state.vstiFilterKind || "all";
        vstiListEl.querySelectorAll(".vsti-picker-item").forEach((item) => {
          if (item.dataset.vstiEnhanced === "1" || item.querySelector(".vsti-picker-badges")) {
            item.dataset.vstiEnhanced = "1";
            return;
          }
          const labelSpan = item.querySelector("span");
          const nm = (labelSpan?.textContent || "").trim();
          const p = (state.vstPlugins || []).find((v) => v.path === item.dataset.vstPath || v.name === nm);
          if (!p) return;
          item.dataset.vstiEnhanced = "1";
          item.dataset.vstKind = p.kind || "unknown";
          const matchesKind = kindFilter === "all"
            || (kindFilter === "instrument" && (p.kind === "instrument" || p.kind === "hybrid" || p.is_instrument))
            || (kindFilter === "effect" && (p.kind === "effect" || p.kind === "hybrid" || p.is_effect));
          item.classList.toggle("hidden", !matchesKind);
          const badges = document.createElement("span");
          badges.className = "vsti-picker-badges";
          if (p.kind === "instrument" || p.kind === "effect" || p.kind === "hybrid") {
            const kb = document.createElement("span");
            kb.className = `vst-kind-badge${p.kind === "effect" ? " is-effect" : ""}`;
            kb.textContent = p.kind === "instrument" ? "VSTi" : p.kind === "effect" ? "FX" : "Híbrido";
            badges.appendChild(kb);
          }
          const ab = document.createElement("span");
          ab.className = `vst-arch-badge${p.arch === "x86" ? " vst-arch-x86" : ""}`;
          ab.textContent = p.arch === "x86" ? "x86" : p.arch === "x64" ? "x64" : "VST3";
          badges.appendChild(ab);
          if (p.status === "quarantined") {
            item.classList.add("is-disabled");
            const sb = document.createElement("span");
            sb.className = "vst-status-badge vst-status-quarantined";
            sb.textContent = "Quarentena";
            if (p.warning) sb.title = p.warning;
            badges.appendChild(sb);
            const rBtn = document.createElement("button");
            rBtn.type = "button";
            rBtn.className = "btn btn-ghost btn-xs";
            rBtn.textContent = "Re-testar";
            rBtn.addEventListener("click", (ev) => { ev.stopPropagation(); retryVstPlugin(p.path, rBtn); });
            badges.appendChild(rBtn);
          } else if (p.status === "warning") {
            const sb = document.createElement("span");
            sb.className = "vst-status-badge vst-status-warning";
            sb.textContent = "Aviso";
            if (p.warning) sb.title = p.warning;
            badges.appendChild(sb);
          }
          const oldBadge = item.querySelector(".badge");
          if (oldBadge) oldBadge.replaceWith(badges);
          else item.appendChild(badges);
        });
      } finally {
        enhancingVsti = false;
      }
    }).observe(vstiListEl, { childList: true });
  }
}

const FX_PRESETS = {
  Limpo: { drive: 0, comp: 0, delay: 0, reverb: 0, filter: 1, chorus: 0 },
  Voz: { drive: 0.05, comp: 0.45, delay: 0.14, reverb: 0.22, filter: 0.95, chorus: 0.08 },
  Guitarra: { drive: 0.55, comp: 0.35, delay: 0.2, reverb: 0.18, filter: 0.85, chorus: 0.22 },
  Baixo: { drive: 0.22, comp: 0.6, delay: 0, reverb: 0.05, filter: 0.62, chorus: 0 },
  Sala: { drive: 0, comp: 0.2, delay: 0.18, reverb: 0.45, filter: 0.9, chorus: 0.15 },
};

function renderHub() {
  const aiBadge = $("hub-ai-badge");
  if (aiBadge) {
    const ai = state.aiStatus || {};
    aiBadge.textContent = ai.installed
      ? (ai.engine_type === "cuda" ? "IA: CUDA OK" : "IA: CPU OK")
      : (window.__MUSIQUE_WEB_MODE__ ? "IA: Só no PC" : "IA: Não instalada");
  }
  const vstBadge = $("hub-vst-badge");
  if (vstBadge) {
    if (window.__MUSIQUE_WEB_MODE__) vstBadge.textContent = "FX Tempo Real";
    else vstBadge.textContent = state.vstHostInstalled ? `VST3: ${state.vstPlugins.length}` : "FX OK • VST3 off";
  }
  const grid = $("hub-recent-projects");
  if (!grid) return;
  const stems = (state.library && Array.isArray(state.library.stems)) ? state.library.stems : [];
  if (!stems.length) {
    grid.innerHTML = '<p class="empty-state">Nenhum projeto ainda. Crie um novo projeto ou separe uma música.</p>';
    return;
  }
  grid.innerHTML = "";
  for (const s of stems.slice(0, 8)) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "hub-recent-card";
    const title = document.createElement("strong");
    title.textContent = s.source_name || s.folder;
    const sub = document.createElement("small");
    const trCount = Array.isArray(s.stems) ? s.stems.length : 0;
    sub.textContent = `${trCount} faixa(s)${s.bpm ? ` • ${Math.round(s.bpm)} BPM` : ""}`;
    card.append(title, sub);
    card.addEventListener("click", () => {
      switchTab("daw");
      openMixer(s);
    });
    grid.appendChild(card);
  }
}

async function createNewDawProject() {
  const rawName = prompt("Nome do novo projeto:", "Novo Projeto");
  if (!rawName || !rawName.trim()) return;
  try {
    const res = await apiJson("/api/daw/project/create", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: rawName.trim(), bpm: 120, tracks: 4 }),
    });
    await loadLibrary();
    switchTab("daw");
    if (res && res.stems) openMixer(res.stems);
    showToast(`Projeto "${rawName.trim()}" criado!`);
  } catch (err) {
    showToast(err.message || "Erro ao criar projeto.", "error");
  }
}

function toggleMetronome() {
  state.mixer.metronomeEnabled = !state.mixer.metronomeEnabled;
  const btn = $("btn-daw-metronome");
  if (btn) {
    btn.classList.toggle("is-metronome-on", state.mixer.metronomeEnabled);
    btn.setAttribute("aria-pressed", String(state.mixer.metronomeEnabled));
  }
  if ($("btn-daw-pro-metro")) $("btn-daw-pro-metro").classList.toggle("is-metronome-on", state.mixer.metronomeEnabled);
  showToast(state.mixer.metronomeEnabled ? "Metrônomo ativado (sincronizado ao 1.1)" : "Metrônomo desativado", "info");
}

function _setRecUiState(active, targetTrack = null, startedAtMs = 0) {
  const btns = [$("btn-daw-pro-rec"), $("btn-daw-record")].filter(Boolean);
  btns.forEach((b) => {
    b.classList.toggle("is-recording", active);
    b.setAttribute("aria-pressed", String(active));
  });
  const ind = $("daw-rec-indicator");
  const timerEl = $("daw-rec-timer");
  const statusEl = $("daw-play-status");
  if (ind) ind.classList.toggle("hidden", !active);
  if (statusEl) statusEl.textContent = active ? "[Gravando]" : (state.mixer.playing ? "[Tocando]" : "[Parado]");
  document.querySelectorAll(".stem-strip.is-recording-target").forEach((el) => el.classList.remove("is-recording-target"));
  document.querySelectorAll(".daw-live-rec-bar").forEach((el) => el.remove());

  if (state.mixer.recTimerId) {
    clearInterval(state.mixer.recTimerId);
    state.mixer.recTimerId = null;
  }
  if (state.mixer.recRafId) {
    cancelAnimationFrame(state.mixer.recRafId);
    state.mixer.recRafId = null;
  }
  if (!active) return;

  if (timerEl) timerEl.textContent = "0:00";
  let liveBar = null;
  let liveCanvas = null;
  let liveCtx2d = null;
  let liveLabel = null;
  let recAnalyser = null;
  let recAnaData = null;
  let recPeaks = [];
  const startTimelineSec = Math.max(0, Number(state.mixer.recStartTime || 0));
  if (targetTrack?.stripEl) targetTrack.stripEl.classList.add("is-recording-target");
  if (targetTrack?.waveColEl) {
    liveBar = document.createElement("div");
    liveBar.className = "daw-live-rec-bar";
    liveCanvas = document.createElement("canvas");
    liveCanvas.className = "daw-live-rec-canvas";
    liveLabel = document.createElement("span");
    liveLabel.className = "daw-live-rec-label";
    liveLabel.textContent = `● REC ${formatTimeDaw(startTimelineSec)}`;
    liveBar.append(liveCanvas, liveLabel);
    const viewDur = Math.max(1, getTimelineViewDuration());
    liveBar.style.left = `${Math.max(0, Math.min(99, (startTimelineSec / viewDur) * 100)).toFixed(3)}%`;
    liveBar.style.width = "0.4%";
    targetTrack.waveColEl.appendChild(liveBar);
    liveCtx2d = liveCanvas.getContext("2d");
    // Attach real-time AnalyserNode to mic stream so user sees actual audio waves!
    try {
      if (state.mixer.recStream) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!state.mixer.audioCtx) state.mixer.audioCtx = new Ctx({ latencyHint: "interactive" });
        const actx = state.mixer.audioCtx;
        if (actx.state === "suspended") actx.resume().catch(() => {});
        const rSrc = actx.createMediaStreamSource(state.mixer.recStream);
        recAnalyser = actx.createAnalyser();
        recAnalyser.fftSize = 256;
        rSrc.connect(recAnalyser);
        recAnaData = new Uint8Array(recAnalyser.frequencyBinCount);
      }
    } catch {}
  }
  const scrollWrap = document.querySelector(".daw-timeline-scroll");
  let lastLabelSec = -1;
  let lastPeakAt = 0;
  const tickRec = () => {
    if (!state.mixer.recording) return;
    const elapsedSec = Math.max(0, (Date.now() - startedAtMs) / 1000);
    const curPlaySec = state.mixer.playing ? Math.max(startTimelineSec, getCurrentMixerTime()) : (startTimelineSec + elapsedSec);
    const m = Math.floor(elapsedSec / 60);
    const s = Math.floor(elapsedSec % 60);
    if (timerEl && s !== lastLabelSec) {
      lastLabelSec = s;
      timerEl.textContent = `${m}:${String(s).padStart(2, "0")}`;
      if (liveLabel) liveLabel.textContent = `● REC ${formatTimeDaw(curPlaySec)}`;
    }
    if (liveBar) {
      const viewDur = Math.max(1, getTimelineViewDuration());
      const leftPct = Math.max(0, Math.min(99, (startTimelineSec / viewDur) * 100));
      const rightPct = Math.max(leftPct + 0.35, Math.min(100, (curPlaySec / viewDur) * 100));
      liveBar.style.left = `${leftPct.toFixed(3)}%`;
      liveBar.style.width = `${Math.max(0.35, rightPct - leftPct).toFixed(3)}%`;
      // Sample live peak level & draw real waveform bars inside liveCanvas!
      if (recAnalyser && recAnaData && Date.now() - lastPeakAt > 45) {
        lastPeakAt = Date.now();
        recAnalyser.getByteTimeDomainData(recAnaData);
        let peak = 0;
        for (let i = 0; i < recAnaData.length; i++) {
          const v = Math.abs(recAnaData[i] - 128) / 128;
          if (v > peak) peak = v;
        }
        recPeaks.push(Math.min(1, peak * 2.2));
        if (recPeaks.length > 600) recPeaks.shift();
      }
      if (liveCanvas && liveCtx2d && recPeaks.length) {
        const bw = Math.max(8, Math.round(liveBar.clientWidth || 12));
        const bh = Math.max(16, Math.round(liveBar.clientHeight || 40));
        if (liveCanvas.width !== bw || liveCanvas.height !== bh) {
          liveCanvas.width = bw;
          liveCanvas.height = bh;
        }
        liveCtx2d.clearRect(0, 0, bw, bh);
        const mid = bh / 2;
        const barW = Math.max(1.5, bw / Math.max(1, recPeaks.length));
        liveCtx2d.fillStyle = "rgba(255, 255, 255, 0.85)";
        for (let i = 0; i < recPeaks.length; i++) {
          const h = Math.max(2, recPeaks[i] * (bh * 0.86));
          liveCtx2d.fillRect(i * barW, mid - h / 2, Math.max(1, barW - 0.8), h);
        }
      }
      // Auto-scroll timeline horizontally so the user always sees where they are in the song
      if (scrollWrap && targetTrack?.waveColEl) {
        const laneW = targetTrack.waveColEl.getBoundingClientRect().width || 0;
        const headOffset = targetTrack.waveColEl.offsetLeft || 0;
        if (laneW > 0) {
          const playX = headOffset + (rightPct / 100) * laneW;
          const viewL = scrollWrap.scrollLeft;
          const viewR = viewL + scrollWrap.clientWidth;
          if (playX > viewR - 90 || playX < viewL + 40) {
            scrollWrap.scrollLeft = Math.max(0, playX - scrollWrap.clientWidth * 0.45);
          }
        }
      }
    }
    state.mixer.recRafId = requestAnimationFrame(tickRec);
  };
  state.mixer.recRafId = requestAnimationFrame(tickRec);
}

function toggleTrackRecordArm(track) {
  if (!track) return;
  const prevArmedKey = state.mixer.armedTrackKey || "";
  const already = prevArmedKey === track.key;
  state.mixer.armedTrackKey = already ? "" : track.key;
  document.querySelectorAll(".ms-btn-arm.is-armed").forEach((b) => b.classList.remove("is-armed"));
  document.querySelectorAll(".stem-strip.is-armed-track").forEach((el) => el.classList.remove("is-armed-track"));
  if (!already) {
    track.stripEl?.querySelector(".ms-btn-arm")?.classList.add("is-armed");
    track.stripEl?.classList.add("is-armed-track");
    state.mixer.selectedTrackKey = track.key;
    showToast(`Faixa "${track.label}" armada para gravação (●).`, "info");
  } else {
    showToast(`Gravação desarmada em "${track.label}".`, "info");
  }
  if (prevArmedKey && prevArmedKey !== track.key) window.MusiqueStudioPro?.syncMixerStripState?.(prevArmedKey);
  window.MusiqueStudioPro?.syncMixerStripState?.(track.key);
}

function stopInputMonitor() {
  if (state.mixer.monitorStream) {
    try { state.mixer.monitorStream.getTracks().forEach((t) => t.stop()); } catch {}
    state.mixer.monitorStream = null;
  }
  if (state.mixer.monitorSrcNode) {
    try { state.mixer.monitorSrcNode.disconnect(); } catch {}
    state.mixer.monitorSrcNode = null;
  }
  if (state.mixer.monitorGainNode) {
    try { state.mixer.monitorGainNode.disconnect(); } catch {}
    state.mixer.monitorGainNode = null;
  }
  state.mixer.monitorTrackKey = "";
  document.querySelectorAll(".ms-btn-mon.is-monitor-on").forEach((b) => b.classList.remove("is-monitor-on"));
}

async function toggleTrackInputMonitor(track) {
  if (!track) return;
  if (state.mixer.monitorTrackKey === track.key) {
    stopInputMonitor();
    showToast("Monitor de entrada desativado.", "info");
    return;
  }
  stopInputMonitor();
  if (!navigator.mediaDevices?.getUserMedia) {
    showToast("Microfone não disponível neste navegador.", "error");
    return;
  }
  try {
    const devConstraint = (await window.MusiqueStudioPro?.getPreferredAudioInputConstraint?.()) || {};
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: Object.assign({ echoCancellation: false, noiseSuppression: false, autoGainControl: false }, devConstraint),
      });
    } catch {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!state.mixer.audioCtx) state.mixer.audioCtx = new Ctx({ latencyHint: "interactive" });
    const ctx = state.mixer.audioCtx;
    if (ctx.state === "suspended") await ctx.resume();
    await window.MusiqueStudioPro?.applyAudioOutputDevice?.(null, false);
    const src = ctx.createMediaStreamSource(stream);
    const gain = ctx.createGain();
    gain.gain.value = Math.max(0, Math.min(1.5, Number(track.volume ?? 0.85)));
    src.connect(gain);
    gain.connect(ctx.destination);
    state.mixer.monitorStream = stream;
    state.mixer.monitorSrcNode = src;
    state.mixer.monitorGainNode = gain;
    state.mixer.monitorTrackKey = track.key;
    track.stripEl?.querySelector(".ms-btn-mon")?.classList.add("is-monitor-on");
    showToast(`🎧 Monitor ativo em "${track.label}" (use fones para evitar microfonia!).`, "info");
  } catch (err) {
    showToast(`Não foi possível ativar monitor: ${err.message}`, "error");
  }
}

async function runRecordingCountIn(bars) {
  const numBars = Math.max(1, Math.min(4, Math.round(Number(bars) || 0)));
  const sigStr = getDawTimeSig();
  const beatsPerBar = _dawTimebase ? _dawTimebase.parseTimeSig(sigStr).num : 4;
  const beatSec = _dawTimebase ? _dawTimebase.beatDurationSec(state.mixer.targetBpm || 120, sigStr) : (60 / Math.max(40, Number(state.mixer.targetBpm || 120)));
  const overlay = $("daw-countin-overlay");
  const numEl = $("daw-countin-num");
  const subEl = $("daw-countin-sub");
  const ctx = ensureAudioContext();
  state.mixer._inCountIn = true;
  state.mixer._countInCancel = false;
  if (overlay) overlay.classList.remove("hidden");

  const playClick = (accent) => {
    if (!ctx) return;
    try {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = accent ? 1180 : 820;
      const now = ctx.currentTime;
      g.gain.setValueAtTime(accent ? 0.35 : 0.2, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.075);
    } catch {}
  };

  try {
    const totalBeats = numBars * beatsPerBar;
    for (let i = 0; i < totalBeats; i++) {
      if (state.mixer._countInCancel) return false;
      const bar = Math.floor(i / beatsPerBar) + 1;
      const beat = (i % beatsPerBar) + 1;
      if (numEl) numEl.textContent = String(beat);
      if (subEl) subEl.textContent = numBars > 1 ? `CONTAGEM • COMP. ${bar}/${numBars}` : "CONTAGEM...";
      playClick(beat === 1);
      await new Promise((r) => setTimeout(r, Math.round(beatSec * 1000)));
    }
    return !state.mixer._countInCancel;
  } finally {
    state.mixer._inCountIn = false;
    state.mixer._countInCancel = false;
    if (overlay) overlay.classList.add("hidden");
  }
}

async function toggleDawRecording() {
  if (state.mixer._inCountIn) {
    state.mixer._countInCancel = true;
    return;
  }
  if (state.mixer.recording) {
    state.mixer.recording = false;
    _setRecUiState(false);
    stopMixerAudio();
    if (state.mixer.mediaRecorder && state.mixer.mediaRecorder.state !== "inactive") {
      state.mixer.mediaRecorder.stop();
    }
    return;
  }
  if (!state.mixer.folder) {
    showToast("Abra ou crie um projeto antes de gravar.", "info");
    return;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showToast("Microfone não disponível neste navegador.", "error");
    return;
  }
  const armedTrack = state.mixer.armedTrackKey
    ? state.mixer.tracks.find((t) => t.key === state.mixer.armedTrackKey)
    : null;
  let targetTrack = null;
  // NEVER overwrite or delete an existing track when recording!
  // Only record into an existing track if it is EMPTY; otherwise always create a new track.
  if (armedTrack && armedTrack.empty && !armedTrack.filename) {
    targetTrack = armedTrack;
  } else {
    const selTrack = state.mixer.tracks.find((t) => t.key === state.mixer.selectedTrackKey);
    targetTrack = (selTrack && selTrack.empty && !selTrack.filename)
      ? selTrack
      : (state.mixer.tracks.find((t) => t.empty && !t.filename) || null);
  }
  const recStartTime = Math.max(0, Math.round(getCurrentMixerTime() * 1000) / 1000);
  try {
    const devConstraint = (await window.MusiqueStudioPro?.getPreferredAudioInputConstraint?.()) || {};
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: Object.assign({ echoCancellation: false, noiseSuppression: false, autoGainControl: false }, devConstraint),
      });
    } catch {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    }
    const pCfg = window.MusiqueStudioPro?.getProjectConfig?.() || {};
    const countInBars = Math.max(0, Math.min(2, Number(pCfg.count_in_bars || 0)));
    if (countInBars > 0) {
      const okCount = await runRecordingCountIn(countInBars);
      if (!okCount) {
        stream.getTracks().forEach((tr) => tr.stop());
        showToast("Gravação cancelada durante a contagem.", "info");
        return;
      }
    }
    const ctxRec = ensureAudioContext();
    const cfgLatMs = Number(pCfg.rec_latency_ms || 0);
    const latSec = cfgLatMs !== 0
      ? Math.max(-0.2, Math.min(0.4, cfgLatMs / 1000))
      : (ctxRec ? Math.max(0, Math.min(0.25, (ctxRec.baseLatency || 0) + (ctxRec.outputLatency || 0))) : 0);

    const rec = new MediaRecorder(stream);
    state.mixer.recStream = stream;
    state.mixer.mediaRecorder = rec;
    state.mixer.recChunks = [];
    state.mixer.recStartTime = recStartTime;
    state.mixer.recLatencySec = latSec;
    state.mixer.recTargetKey = targetTrack ? targetTrack.key : "";
    state.mixer.recTargetLabel = targetTrack ? targetTrack.label : "";
    rec.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) state.mixer.recChunks.push(ev.data);
    };
    rec.onstop = async () => {
      const mime = rec.mimeType || "audio/webm";
      const ext = mime.includes("ogg") ? "ogg" : mime.includes("mp4") ? "m4a" : "webm";
      const blob = new Blob(state.mixer.recChunks, { type: mime });
      stream.getTracks().forEach((tr) => tr.stop());
      _setRecUiState(false);
      if (blob.size < 100) return;
      const now = new Date();
      const stamp = `${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}${String(now.getSeconds()).padStart(2, "0")}`;
      const rawStart = Number(state.mixer.recStartTime || 0);
      const compSec = Number(state.mixer.recLatencySec || 0);
      const effOffset = Math.max(0, Math.round((rawStart - compSec) * 1000) / 1000);
      const effTrimStart = (compSec > 0 && rawStart < compSec) ? Math.round((compSec - rawStart) * 1000) / 1000 : 0;
      const fd = new FormData();
      fd.append("folder", state.mixer.folder);
      fd.append("file", blob, `Gravacao_${stamp}.${ext}`);
      fd.append("offset", String(effOffset));
      if (effTrimStart > 0.005) fd.append("trim_start", String(effTrimStart));
      if (state.mixer.recTargetKey) {
        fd.append("replace_key", state.mixer.recTargetKey);
        if (state.mixer.recTargetLabel) fd.append("label", state.mixer.recTargetLabel);
      }
      try {
        const res = await fetch("/api/daw/track/upload", { method: "POST", body: fd });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || "Falha ao salvar gravação.");
        await loadLibrary();
        if (data.stems) {
          openMixer(data.stems);
          seekMixerTo(state.mixer.recStartTime || 0);
        }
        showToast(state.mixer.recTargetKey
          ? `Gravação salva na faixa "${state.mixer.recTargetLabel || "vazia"}"!`
          : "Gravação adicionada ao projeto!");
      } catch (err) {
        showToast(err.message || "Erro ao salvar gravação.", "error");
      }
    };
    state.mixer.recording = true;
    rec.start();
    _setRecUiState(true, targetTrack, Date.now());
    if (state.mixer.tracks.some((t) => !t.empty && t.audio) && !state.mixer.playing) {
      toggleMixerPlay();
    }
    showToast(targetTrack
      ? `Gravando na faixa "${targetTrack.label}"... clique em REC ou R para parar.`
      : "Gravando áudio... clique em REC ou R para parar.", "info");
  } catch (err) {
    _setRecUiState(false);
    showToast(`Permissão de microfone negada: ${err.message}`, "error");
  }
}

async function loadVstDiagnosticsUI() {
  const box = $("vst-diag-box");
  const sum = $("vst-diag-summary");
  const det = $("vst-diag-details");
  if (!box || !sum || !det) return;
  try {
    const d = await apiJson("/api/daw/vst/diagnostics");
    const fails = Array.isArray(d.failed_plugins) ? d.failed_plugins : [];
    box.classList.remove("hidden");
    sum.textContent = `Host: ${d.bits}-bit ${d.arch} • ${d.supported_formats?.[0] || "VST3"} • ${fails.length} aviso(s)/falha(s)`;
    const lines = [`Licença: ${d.license || "pedalboard GPL-3.0"}`];
    if (d.rt_status?.host_api) lines.push(`Driver ativo: ${d.rt_status.host_api} (${d.rt_status.sample_rate} Hz / ${d.rt_status.block_size} smp)`);
    fails.slice(0, 6).forEach((f) => {
      lines.push(`• ${f.name} [${f.reason}${f.exit_code ? ` code=${f.exit_code}` : ""}]: ${String(f.error || "").slice(0, 120)}`);
    });
    det.innerHTML = lines.map((l) => l.replace(/</g, "&lt;")).join("<br>");
  } catch {
    box.classList.add("hidden");
  }
}

async function loadVstStatus() {
  try {
    const d = await apiJson("/api/daw/vst/status");
    state.vstHostInstalled = Boolean(d.host_installed);
    state.vstHostVersion = d.host_version || null;
    state.vstDirs = Array.isArray(d.vst3_dirs) ? d.vst3_dirs : [];
    renderVstModalMeta();
    renderHub();
    loadVstDiagnosticsUI();
  } catch {}
}

function renderVstModalMeta() {
  const statusEl = $("vst-host-status");
  const dirsEl = $("vst-dirs-summary");
  const instBtn = $("btn-vst-install-host");
  if (statusEl) {
    if (window.__MUSIQUE_WEB_MODE__) {
      statusEl.textContent = "Disponível apenas no app para PC";
    } else if (state.vstHostInstalled) {
      statusEl.textContent = `✓ Host VST3 pronto (pedalboard ${state.vstHostVersion || ""})`;
    } else {
      statusEl.textContent = "Host VST3 não instalado (clique em Instalar)";
    }
  }
  if (dirsEl) {
    dirsEl.textContent = state.vstDirs.length
      ? `${state.vstDirs.length} pasta(s): ${state.vstDirs.join(" • ")}`
      : "Pastas padrão do Windows (Common Files\\VST3)";
  }
  if (instBtn) {
    instBtn.classList.toggle("hidden", state.vstHostInstalled || window.__MUSIQUE_WEB_MODE__ === true);
  }
}

function renderVstPluginsList() {
  const list = $("vst-plugins-list");
  if (!list) return;
  if (!state.vstPlugins.length) {
    list.innerHTML = '<p class="empty-state">Nenhum plugin .vst3 encontrado nas pastas monitoradas.</p>';
    return;
  }
  list.innerHTML = "";
  for (const p of state.vstPlugins) {
    const row = document.createElement("div");
    row.className = "vst-plugin-row";
    const info = document.createElement("div");
    info.className = "vst-plugin-info";
    const st = document.createElement("strong");
    st.textContent = p.name;
    const sm = document.createElement("small");
    sm.textContent = p.warning ? `${p.path} • ${p.warning}` : p.path;
    info.append(st, sm);

    const actions = document.createElement("div");
    actions.className = "vst-plugin-actions";
    if (p.kind === "instrument" || p.kind === "effect" || p.kind === "hybrid") {
      const kb = document.createElement("span");
      kb.className = `vst-kind-badge${p.kind === "effect" ? " is-effect" : ""}`;
      kb.textContent = p.kind === "instrument" ? "Instrumento" : p.kind === "effect" ? "Efeito" : "Híbrido";
      actions.appendChild(kb);
    }
    const isX86 = p.arch === "x86";
    const badge = document.createElement("span");
    badge.className = `vst-arch-badge${isX86 ? " vst-arch-x86" : ""}`;
    badge.textContent = isX86 ? "32-bit (incompatível)" : (p.arch === "x64" ? "x64" : "VST3");
    actions.appendChild(badge);

    if (p.status === "quarantined") {
      const qBadge = document.createElement("span");
      qBadge.className = "vst-status-badge vst-status-quarantined";
      qBadge.textContent = "Quarentena";
      if (p.warning) qBadge.title = p.warning;
      actions.appendChild(qBadge);
    } else if (p.status === "warning") {
      const wBadge = document.createElement("span");
      wBadge.className = "vst-status-badge vst-status-warning";
      wBadge.textContent = "Aviso";
      if (p.warning) wBadge.title = p.warning;
      actions.appendChild(wBadge);
    }

    if (!isX86 && state.vstHostInstalled && window.__MUSIQUE_WEB_MODE__ !== true) {
      if (p.status === "quarantined") {
        const retryBtn = document.createElement("button");
        retryBtn.type = "button";
        retryBtn.className = "btn btn-secondary btn-xs";
        retryBtn.textContent = "Re-testar";
        retryBtn.addEventListener("click", () => retryVstPlugin(p.path, retryBtn));
        actions.appendChild(retryBtn);
      } else {
        const openBtn = document.createElement("button");
        openBtn.type = "button";
        openBtn.className = "btn btn-secondary btn-xs";
        openBtn.textContent = "Abrir Interface";
        openBtn.addEventListener("click", async () => {
          openBtn.disabled = true;
          openBtn.textContent = "Aberto...";
          showToast(`Abrindo ${p.name}... Se abriu atrás do Musique, confira na barra de tarefas.`, "info");
          try {
            await apiJson("/api/daw/vst/open-editor", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ path: p.path }),
            });
            invalidateVstCachesFor(p.path);
            showToast(`Interface de ${p.name} fechada e estado salvo!`);
          } catch (err) {
            if (err.quarantined || err.status === 422) scanVstPlugins(false, false);
            showToast(err.message || `Falha ao abrir ${p.name}.`, "error");
          } finally {
            openBtn.disabled = false;
            openBtn.textContent = "Abrir Interface";
          }
        });
        actions.appendChild(openBtn);
      }
    }

    row.append(info, actions);
    list.appendChild(row);
  }
}

async function scanVstPlugins(notify = false, refresh = false) {
  const list = $("vst-plugins-list");
  if (list && !state.vstPlugins.length) {
    list.innerHTML = '<p class="empty-state">Escaneando plugins VST3...</p>';
  }
  try {
    const d = await apiJson(`/api/daw/vst/scan${refresh ? "?refresh=true" : ""}`);
    state.vstHostInstalled = Boolean(d.host_installed);
    state.vstHostVersion = d.host_version || null;
    state.vstDirs = Array.isArray(d.vst3_dirs) ? d.vst3_dirs : [];
    state.vstPlugins = Array.isArray(d.plugins) ? d.plugins : [];
    renderVstModalMeta();
    renderVstPluginsList();
    renderHub();
    populateFxWinVstSelect();
    updateFxWinVstHostBanner();
    window.MusiqueStudioPro?.populateVstiSelects?.();
    if (notify) showToast(`${state.vstPlugins.length} plugin(s) VST3 encontrado(s)!`);
  } catch (err) {
    if (list) list.innerHTML = `<p class="empty-state">Erro ao escanear VST3: ${err.message || "falha de conexão"}</p>`;
    showToast(err.message || "Falha ao escanear VST3.", "error");
  }
}

function openVstManagerModal() {
  const m = $("modal-vst-manager");
  if (!m) return;
  m.classList.remove("hidden");
  scanVstPlugins(false);
  window.MusiqueStudioPro?.loadFreeVstCatalog?.();
}

async function pickVstFolder() {
  try {
    const d = await apiJson("/api/daw/vst/pick-folder", { method: "POST" });
    state.vstDirs = Array.isArray(d.vst3_dirs) ? d.vst3_dirs : [];
    state.vstPlugins = Array.isArray(d.plugins) ? d.plugins : [];
    renderVstModalMeta();
    renderVstPluginsList();
    renderHub();
    if (!d.cancelled) showToast("Pasta VST3 adicionada!");
  } catch (err) {
    showToast(err.message || "Erro ao adicionar pasta VST3.", "error");
  }
}

async function installVstHost() {
  try {
    const { job_id } = await apiJson("/api/daw/vst/install-host", { method: "POST" });
    if (job_id) {
      state.activeJobId = job_id;
      setBusy(true);
      pollJob(job_id);
      const pf = $("fx-win-vst-prog");
      if (pf) pf.classList.remove("hidden");
      if ($("vst-host-status")) $("vst-host-status").textContent = "Instalando Host VST3 (pedalboard)...";
      if ($("fx-win-vst-status")) $("fx-win-vst-status").textContent = "Instalando Host VST3 (pedalboard)...";
      showToast("Instalando Host VST3 (pedalboard)...", "info");
    }
  } catch (err) {
    showToast(err.message || "Erro ao iniciar instalação.", "error");
  }
}

async function loadDiskUsage(manual = false) {
  const totalEl = $("disk-total");
  if (!totalEl) return;
  const btn = $("btn-disk-refresh");
  if (manual && btn) { btn.disabled = true; btn.textContent = "Calculando..."; }
  try {
    const d = await apiJson("/api/system/storage-usage");
    totalEl.textContent = d.mode === "web" ? "App Web (nuvem)" : formatBytes(d.total_bytes || 0);
    if ($("hub-disk-badge")) {
      $("hub-disk-badge").textContent = d.mode === "web" ? "Disco: Nuvem" : `Disco: ${formatBytes(d.total_bytes || 0)}`;
    }
    if ($("disk-app")) $("disk-app").textContent = d.mode === "web" ? "—" : formatBytes(d.app_bytes || 0);
    if ($("disk-ai")) $("disk-ai").textContent = d.mode === "web" ? "—" : formatBytes(d.ai_total_bytes || 0);
    if ($("disk-ai-sub")) {
      $("disk-ai-sub").textContent = d.mode === "web"
        ? "Apenas no PC"
        : `Motor: ${formatBytes(d.ai_engine_bytes || 0)} • Modelos: ${formatBytes(d.models_bytes || 0)}`;
    }
    if ($("disk-downloads")) $("disk-downloads").textContent = d.mode === "web" ? "—" : formatBytes(d.downloads_bytes || 0);
    if ($("disk-downloads-sub")) {
      $("disk-downloads-sub").textContent = d.mode === "web"
        ? "—"
        : `${d.downloads_files || 0} arquivo(s)`;
    }
    if ($("disk-stems")) $("disk-stems").textContent = d.mode === "web" ? "—" : formatBytes(d.stems_bytes || 0);
    if ($("disk-temp")) $("disk-temp").textContent = d.mode === "web" ? "—" : formatBytes(d.temp_bytes || 0);
  } catch (err) {
    totalEl.textContent = "Indisponível";
  } finally {
    if (manual && btn) { btn.disabled = false; btn.textContent = "↻ Atualizar"; }
  }
}

function syncDawFullscreenMode() {
  const active = currentTab === "daw" && $("mixer-panel") && !$("mixer-panel").classList.contains("hidden") && window.innerWidth > 820;
  document.body.classList.toggle("is-daw-fullscreen", Boolean(active));
}

function positionVirtualClip(track, totalDur) {
  if (!track?.previewEl) return;
  const dur = Math.max(1, Number(getTimelineViewDuration() || totalDur || 60));
  const effStart = Math.max(0, Number(track.offset || 0));
  const pct = Math.max(0, Math.min(99, (effStart / dur) * 100));
  track.previewEl.style.left = `${pct.toFixed(3)}%`;
  track.previewEl.style.marginLeft = "0px";
  const bpm = Math.max(40, Number(state.mixer.targetBpm || 120));
  const bars = Math.max(1, Number(track.bars || 1));
  const reps = Math.max(1, Number(track.loopReps || 1));
  const clipSec = track.loopAll ? Math.max(dur - effStart, bars * 4 * (60 / bpm)) : (bars * reps * 4 * (60 / bpm));
  const wPct = Math.max(1.5, Math.min(100 - pct, (clipSec / dur) * 100));
  track.previewEl.style.width = `${wPct.toFixed(3)}%`;
  window.MusiqueStudioPro?.renderMidiClipPreview?.(track);
}

function setGridOffset(seconds) {
  state.mixer.gridOffset = Math.max(0, Math.round(Number(seconds || 0) * 1000) / 1000);
  if ($("daw-grid-origin-val")) {
    $("daw-grid-origin-val").textContent = `1.1: ${state.mixer.gridOffset.toFixed(2)}s`;
    $("daw-grid-origin-val").classList.toggle("hidden", state.mixer.gridOffset < 0.01);
  }
  if ($("btn-daw-reset-grid-origin")) {
    $("btn-daw-reset-grid-origin").classList.toggle("hidden", state.mixer.gridOffset < 0.01);
  }
  const dur = getMasterDuration();
  buildDawRuler(dur);
  for (const t of state.mixer.tracks) {
    if (t.previewEl) positionVirtualClip(t, dur);
  }
  saveDawStateToServer(true);
}

function refreshAllTrackWaveforms() {
  const dur = getMasterDuration();
  const cur = getCurrentMixerTime();
  const ratio = dur > 0 ? cur / dur : 0;
  for (const t of state.mixer.tracks) {
    if (!t.empty && t.audio) { syncWaveformCanvasSize(t); drawWaveform(t, ratio, true); }
    if (t.previewEl) positionVirtualClip(t, dur);
  }
}

function adjustTimelineZoom(delta, anchorClientX = null) {
  const tlScroll = $("daw-timeline-scroll");
  const headW = state.mixer.tcpWidth || 296;
  const oldViewDur = Math.max(1, getTimelineViewDuration());
  let cursorXInLane = 0;
  let anchorTimeSec = null;
  if (tlScroll) {
    const rect = tlScroll.getBoundingClientRect();
    const laneVisW = Math.max(1, rect.width - headW);
    cursorXInLane = anchorClientX !== null
      ? Math.max(0, Math.min(laneVisW, (anchorClientX - rect.left) - headW))
      : laneVisW * 0.5;
    const oldLaneW = Math.max(laneVisW, tlScroll.scrollWidth - headW);
    anchorTimeSec = ((tlScroll.scrollLeft + cursorXInLane) / oldLaneW) * oldViewDur;
  }

  state.mixer.timelineZoom = Math.max(0.25, Math.min(8.0, Math.round(((state.mixer.timelineZoom || 1.0) + delta) * 100) / 100));
  const inner = $("daw-timeline-inner");
  if (inner) inner.style.setProperty("--tl-width", `${Math.max(100, Math.round(state.mixer.timelineZoom * 100))}%`);
  if ($("tl-zoom-label")) $("tl-zoom-label").textContent = `${Math.round(state.mixer.timelineZoom * 100)}%`;
  const dur = getMasterDuration();
  buildDawRuler(dur);
  refreshAllTrackWaveforms();

  if (tlScroll && anchorTimeSec !== null) {
    const newViewDur = Math.max(1, getTimelineViewDuration());
    const rect = tlScroll.getBoundingClientRect();
    const laneVisW = Math.max(1, rect.width - headW);
    const newLaneW = Math.max(laneVisW, tlScroll.scrollWidth - headW);
    const targetX = (anchorTimeSec / newViewDur) * newLaneW;
    tlScroll.scrollLeft = Math.max(0, targetX - cursorXInLane);
  }
}

function adjustVerticalZoom(deltaPx, anchorClientY = null) {
  const tlScroll = $("daw-timeline-scroll");
  const oldScrollH = tlScroll ? Math.max(1, tlScroll.scrollHeight) : 1;
  const oldScrollTop = tlScroll ? tlScroll.scrollTop : 0;
  const cursorY = (tlScroll && anchorClientY !== null)
    ? Math.max(0, Math.min(tlScroll.clientHeight, anchorClientY - tlScroll.getBoundingClientRect().top))
    : (tlScroll ? tlScroll.clientHeight * 0.5 : 0);

  state.mixer.trackHeight = Math.max(72, Math.min(200, Math.round((state.mixer.trackHeight || 96) + deltaPx)));
  const panel = $("mixer-panel");
  if (panel) panel.style.setProperty("--track-h", `${state.mixer.trackHeight}px`);
  if ($("tl-vzoom-label")) $("tl-vzoom-label").textContent = `${state.mixer.trackHeight}px`;
  for (const t of state.mixer.tracks) {
    if (!t.customHeight && t.stripEl) {
      t.stripEl.style.height = `${state.mixer.trackHeight}px`;
      t.stripEl.style.minHeight = `${state.mixer.trackHeight}px`;
    }
  }
  if (tlScroll && _dawTimeline) {
    tlScroll.scrollTop = _dawTimeline.computeCursorAnchoredScroll(oldScrollTop, cursorY, oldScrollH, tlScroll.scrollHeight);
  }
  requestAnimationFrame(refreshAllTrackWaveforms);
}

window.__MUSIQUE_APP__ = {
  state,
  ensureAudioContext,
  openMixer,
  loadLibrary,
  applyMixerVolumes,
  toggleMixerPlay,
  stopAndResetMixer,
  seekMixerTo,
  toggleMetronome,
  toggleDawRecording,
  toggleTrackRecordArm,
  saveDawStateToServer,
  saveDawProjectAs,
  getAuxBuses,
  setTrackSend,
  setAuxBusParam,
  toggleTrackAutomationLane,
  setGridOffset,
  positionVirtualClip,
  openTrackFxWindow,
  toggleSnap,
  getSnapState: () => ({ enabled: state.mixer.snapEnabled, div: state.mixer.gridDiv }),
  setGridDiv,
  getMasterDuration,
  getTimelineViewDuration,
  getCurrentMixerTime,
  buildDawRuler,
  openShortcutsModal,
  undoTimeline,
  redoTimeline,
  selectAllTimelineClips,
  openTrackComments,
  createRotaryKnob,
  drawOrganicWaveform,
  refreshAllTrackWaveforms,
  getVstPlugins: () => [...(state.vstPlugins || [])],
  retryVstPlugin,
  scanVstPlugins,
  invalidateVstCachesFor,
  switchTab,
  apiJson,
  showToast,
};

document.addEventListener("DOMContentLoaded", () => {
  initSplash();
  initPwa();
  initAppearance();
  initAmbient();
  initZoom();
  initTabs();
  initContextMenuAndProps();
  initFloatingFxWindow();
  bindEvents();
  syncAllRangeFills();
  syncDownloadButtonLabel();

  loadHealth();
  loadDiskUsage(false);
  loadVstStatus();
  loadAppConfig();
  window.addEventListener("focus", () => loadAppConfig());
  setInterval(() => {
    if (document.visibilityState === "visible") loadAppConfig();
  }, 25000);
  loadMobileInfo();
  loadSettings();
  loadLibrary();
  loadAuthMe().finally(() => sendHeartbeat());
  // Heartbeat every 60s while visible
  setInterval(() => {
    if (document.visibilityState === "visible") sendHeartbeat();
  }, 60000);
  // Refresh chat every 15s while on Comunidade tab
  setInterval(() => {
    if (document.visibilityState === "visible" && currentTab === "community") {
      loadCommunityChat();
    }
  }, 15000);
  // Check official repository immediately and every 10 min (600s) while visible
  checkForUpdates(true);
  setInterval(() => {
    if (document.visibilityState === "visible") checkForUpdates(true);
  }, 600000);
});
