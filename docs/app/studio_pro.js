/* Musique Studio Pro v5.4 — Interactive Piano Roll (Drag/Move/Resize/Transpose/Animate),
 * Real Quantizer (Q), Snap-Aware Beat Engine, PC-MIDI Toggle (Alt+K),
 * Enhanced 16/32-Step Drum Sequencer with Accents & Bounce-to-Audio-Track (with offset),
 * Real Windows Audio/ASIO Settings, Cloud Drawer, Console Mixer, Tuner, Chords & Web MIDI.
 */
(() => {
  const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const NOTE_NAMES_PT = ["Dó", "Dó#", "Ré", "Ré#", "Mi", "Fá", "Fá#", "Sol", "Sol#", "Lá", "Lá#", "Si"];
  const BLACK_SEMITONES = new Set([1, 3, 6, 8, 10]);

  const PR_LOW_MIDI = 24;  // C1
  const PR_HIGH_MIDI = 96; // C7 (inclusive -> 73 rows)
  const PR_ROWS = PR_HIGH_MIDI - PR_LOW_MIDI + 1;
  const PR_MIN_BEAT_W = 0.5;
  const PR_MAX_BEAT_W = 240;
  const PR_MIN_ROW_H = 10;
  const PR_MAX_ROW_H = 34;

  const SCALES = {
    major: { label: "Maior", intervals: [0, 2, 4, 5, 7, 9, 11], qualities: ["", "m", "m", "", "", "m", "°"] },
    minor: { label: "Menor", intervals: [0, 2, 3, 5, 7, 8, 10], qualities: ["m", "°", "", "m", "m", "", ""] },
    harmonic_minor: { label: "Menor Harm.", intervals: [0, 2, 3, 5, 7, 8, 11], qualities: ["m", "°", "+", "m", "", "", "°"] },
    pentatonic_minor: { label: "Pent. Menor", intervals: [0, 3, 5, 7, 10], qualities: ["m", "", "m", "m", ""] },
    pentatonic_major: { label: "Pent. Maior", intervals: [0, 2, 4, 7, 9], qualities: ["", "m", "m", "", "m"] },
    dorian: { label: "Dórico", intervals: [0, 2, 3, 5, 7, 9, 10], qualities: ["m", "m", "", "", "m", "°", ""] },
    blues: { label: "Blues", intervals: [0, 3, 5, 6, 7, 10], qualities: ["7", "7", "7", "°", "7", "7"] },
  };

  const DRUM_ROWS = [
    { key: "kick", label: "Kick 808" },
    { key: "snare", label: "Snare" },
    { key: "clap", label: "Clap" },
    { key: "ch", label: "CH Hat" },
    { key: "oh", label: "OH Hat" },
    { key: "perc", label: "Perc" },
  ];

  const DRUM_PRESETS = {
    pop: {
      kick: [2,0,0,0, 1,0,0,0, 2,0,0,0, 1,0,0,0],
      snare: [0,0,0,0, 2,0,0,0, 0,0,0,0, 2,0,0,0],
      clap: [0,0,0,0, 0,0,0,0, 0,0,0,0, 1,0,0,0],
      ch: [2,0,1,0, 2,0,1,0, 2,0,1,0, 2,0,1,0],
      oh: [0,0,0,0, 0,0,0,0, 0,0,0,0, 0,0,1,0],
      perc: [0,0,0,0, 0,0,0,1, 0,0,0,0, 0,0,0,0],
    },
    trap: {
      kick: [2,0,0,0, 0,0,1,0, 0,0,2,0, 0,0,0,0],
      snare: [0,0,0,0, 0,0,0,0, 2,0,0,0, 0,0,0,0],
      clap: [0,0,0,0, 1,0,0,0, 2,0,0,0, 1,0,0,0],
      ch: [2,1,1,1, 2,0,1,1, 2,1,1,1, 2,1,1,0],
      oh: [0,0,0,0, 0,0,0,0, 0,0,0,0, 0,0,1,0],
      perc: [0,0,0,1, 0,0,0,0, 0,0,0,1, 0,1,0,0],
    },
    lofi: {
      kick: [2,0,0,0, 0,0,0,1, 0,0,1,0, 0,0,0,0],
      snare: [0,0,0,0, 2,0,0,0, 0,0,0,0, 1,0,0,0],
      clap: [0,0,0,0, 0,0,0,0, 0,0,0,0, 0,0,0,0],
      ch: [1,0,1,0, 1,0,1,0, 1,0,1,0, 1,0,1,0],
      oh: [0,0,0,0, 0,0,0,0, 0,0,0,1, 0,0,0,0],
      perc: [0,0,0,0, 0,0,1,0, 0,0,0,0, 0,0,1,0],
    },
    funkbr: {
      kick: [2,0,0,1, 0,0,2,0, 2,0,0,1, 0,0,1,0],
      snare: [0,0,0,0, 2,0,0,0, 0,0,0,0, 2,0,0,1],
      clap: [0,0,1,0, 0,0,0,1, 0,0,1,0, 0,0,0,0],
      ch: [2,1,0,1, 2,1,0,1, 2,1,0,1, 2,1,0,1],
      oh: [0,0,0,0, 0,0,0,0, 0,0,0,0, 0,0,0,1],
      perc: [0,0,1,0, 0,1,0,0, 0,0,1,0, 0,1,0,0],
    },
    reggaeton: {
      kick: [2,0,0,0, 2,0,0,0, 2,0,0,0, 2,0,0,0],
      snare: [0,0,0,2, 0,0,1,0, 0,0,0,2, 0,0,1,0],
      clap: [0,0,0,0, 0,0,0,0, 0,0,0,0, 0,0,0,0],
      ch: [1,0,1,0, 1,0,1,0, 1,0,1,0, 1,0,1,0],
      oh: [0,0,0,0, 0,0,0,0, 0,0,0,0, 0,0,0,0],
      perc: [0,0,0,0, 0,0,0,0, 0,0,0,0, 0,0,0,1],
    },
    house: {
      kick: [2,0,0,0, 2,0,0,0, 2,0,0,0, 2,0,0,0],
      snare: [0,0,0,0, 1,0,0,0, 0,0,0,0, 1,0,0,0],
      clap: [0,0,0,0, 2,0,0,0, 0,0,0,0, 2,0,0,0],
      ch: [0,0,2,0, 0,0,2,0, 0,0,2,0, 0,0,2,0],
      oh: [0,0,1,0, 0,0,1,0, 0,0,1,0, 0,0,1,0],
      perc: [0,0,0,1, 0,0,0,0, 0,1,0,0, 0,0,1,0],
    },
  };

  const PC_KEY_MAP = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12 };
  const $ = (id) => document.getElementById(id);
  const app = () => window.__MUSIQUE_APP__ || {};

  const pro = {
    projectConfig: {
      sample_rate: 48000,
      master_format: "wav24",
      time_sig: "4/4",
      key_root: 0,
      scale: "major",
      count_in_bars: 0,
      rec_latency_ms: 0,
    },
    selectedTrackKey: "",
    scaleLock: true,
    quantizeDiv: 0.25,     // beats (0.25 = 1/16)
    quantizeStrength: 1.0,
    autoQuantize: true,
    pcMidiEnabled: false,  // OFF by default so DAW shortcuts (W, G, F...) always work!
    lastNoteDur: 0.5,      // 1/8 beat default for pleasant musical notes
    selectedNoteIds: new Set(),
    prScrolledOnce: false,
    prPxPerBeat: 64,
    prRowH: 18,
    prTool: "draw",        // draw | select | erase | slice
    prVelOpen: false,
    prUndoMap: new Map(),  // trackKey -> { undo: [], redo: [] }
    prClipboard: [],
    vmidiCaptureAll: false,
    topFloatZ: 1481,
    drumStepsCount: 16,
    lastGlobalStep: -1,
    lastDrumStep: -1,
    activeDockTab: "console",
    midiAccess: null,
    selectedMidiInputId: "",
    midiSustainDown: false,
    midiConfig: (() => {
      const def = {
        channel: 0,
        velocity_curve: "linear",
        transpose: 0,
        drum_map: "gm",
        latency_ms: 0,
        sustain: true,
        thru: false,
        cc_enabled: true,
        output_id: "",
      };
      try {
        const raw = localStorage.getItem("musique_midi_cfg_v1");
        if (raw) return Object.assign({}, def, JSON.parse(raw));
      } catch {}
      return def;
    })(),
    tuner: { active: false, stream: null, ctx: null, analyser: null, raf: null },
  };

  function makeNoteId() {
    return `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function normalizeNotes(raw) {
    if (!raw) return [];
    const arr = raw instanceof Set ? Array.from(raw) : (Array.isArray(raw) ? raw : []);
    const out = [];
    for (let i = 0; i < arr.length; i++) {
      const n = arr[i];
      if (n && typeof n === "object" && "midi" in n) {
        out.push({
          id: String(n.id || makeNoteId()),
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

  function ensureTrackNotes(tr) {
    if (!tr) return [];
    if (!Array.isArray(tr.notes)) tr.notes = normalizeNotes(tr.notes);
    return tr.notes;
  }

  function clonePattern(p, len = 16) {
    const out = {};
    DRUM_ROWS.forEach((r) => {
      const src = Array.isArray(p?.[r.key]) ? p[r.key] : [];
      if (src.length === len) out[r.key] = [...src];
      else {
        const arr = Array(len).fill(0);
        for (let i = 0; i < len; i++) arr[i] = src.length ? Number(src[i % src.length] || 0) : 0;
        out[r.key] = arr;
      }
    });
    return out;
  }

  function getSelectedTrack(expectedKind = null) {
    const tracks = app().state?.mixer?.tracks || [];
    let t = tracks.find((x) => x.key === pro.selectedTrackKey) || null;
    if (expectedKind && (!t || t.kind !== expectedKind)) {
      t = tracks.find((x) => x.kind === expectedKind) || null;
    }
    return t;
  }

  function getCtx() {
    const a = app();
    if (a.ensureAudioContext) {
      const c = a.ensureAudioContext();
      if (c) return c;
    }
    if (!pro._fallbackCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) pro._fallbackCtx = new AC();
    }
    if (pro._fallbackCtx?.state === "suspended") pro._fallbackCtx.resume().catch(() => {});
    return pro._fallbackCtx;
  }

  function getBpm() {
    return Math.max(40, Math.min(240, Number(app().state?.mixer?.targetBpm || 120)));
  }

  function getTimeSigBeats() {
    const s = String(pro.projectConfig.time_sig || "4/4");
    const n = Number(s.split("/")[0]);
    return Number.isFinite(n) && n >= 2 && n <= 12 ? n : 4;
  }

  function isTrackAudible(track) {
    const tracks = app().state?.mixer?.tracks || [];
    const anySolo = tracks.some((t) => t.solo);
    return anySolo ? Boolean(track.solo && !track.muted) : !track.muted;
  }

  function midiToFreq(m) {
    return 440 * Math.pow(2, (m - 69) / 12);
  }

  function midiToName(m) {
    return `${NOTE_NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
  }

  function isMidiInScale(midi) {
    const sc = SCALES[pro.projectConfig.scale] || SCALES.major;
    const rel = ((midi % 12) - pro.projectConfig.key_root + 12) % 12;
    return sc.intervals.includes(rel);
  }

  function snapBeat(beat, bypassAlt = false) {
    const b = Math.max(0, Number(beat) || 0);
    if (bypassAlt || !pro.quantizeDiv || pro.quantizeDiv <= 0) {
      return Math.round(b * 64) / 64;
    }
    return Math.max(0, Math.round(b / pro.quantizeDiv) * pro.quantizeDiv);
  }

  function fmtLcdTime(sec) {
    sec = Math.max(0, Number(sec || 0));
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    const ms = Math.floor((sec - Math.floor(sec)) * 1000);
    return `${m}:${String(s).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
  }

  function flashKeyEl(midi, ms = 180) {
    const k = document.querySelector(`.pr-key-label[data-midi="${midi}"]`);
    if (!k) return;
    k.classList.add("is-lit");
    clearTimeout(k._litTimer);
    k._litTimer = setTimeout(() => k.classList.remove("is-lit"), ms);
  }

  function flashNoteEl(noteId, ms = 220) {
    const el = document.querySelector(`.pr-note[data-note-id="${noteId}"]`);
    if (!el) return;
    el.classList.remove("is-hit");
    void el.offsetWidth;
    el.classList.add("is-hit");
    clearTimeout(el._hitTimer);
    el._hitTimer = setTimeout(() => el.classList.remove("is-hit"), ms);
  }

  /* ==================== SYNTH & DRUM ENGINE ==================== */
  function playSynthNote(ctx, midi, instrument = "piano", startTime = null, duration = 0.36, velocity = 0.22) {
    if (!ctx) return;
    const t0 = startTime !== null ? startTime : ctx.currentTime;
    const dur = Math.max(0.06, Math.min(8, Number(duration) || 0.36));
    const freq = midiToFreq(midi);
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, t0);
    out.connect(ctx.destination);
    const oscs = [];
    if (instrument === "piano") {
      const o1 = ctx.createOscillator(); o1.type = "triangle"; o1.frequency.setValueAtTime(freq, t0);
      const o2 = ctx.createOscillator(); o2.type = "sine"; o2.frequency.setValueAtTime(freq * 2, t0);
      const g2 = ctx.createGain(); g2.gain.value = 0.22;
      const flt = ctx.createBiquadFilter(); flt.type = "lowpass"; flt.frequency.setValueAtTime(Math.min(6000, freq * 6), t0);
      o1.connect(flt); o2.connect(g2); g2.connect(flt); flt.connect(out);
      out.gain.linearRampToValueAtTime(velocity, t0 + 0.01);
      out.gain.exponentialRampToValueAtTime(0.001, t0 + dur * 1.25);
      oscs.push(o1, o2);
    } else if (instrument === "rhodes") {
      const o1 = ctx.createOscillator(); o1.type = "sine"; o1.frequency.setValueAtTime(freq, t0);
      const o2 = ctx.createOscillator(); o2.type = "sine"; o2.frequency.setValueAtTime(freq * 3, t0);
      const g2 = ctx.createGain(); g2.gain.setValueAtTime(0.14, t0); g2.gain.exponentialRampToValueAtTime(0.001, t0 + 0.12);
      o1.connect(out); o2.connect(g2); g2.connect(out);
      out.gain.linearRampToValueAtTime(velocity * 0.9, t0 + 0.012);
      out.gain.exponentialRampToValueAtTime(0.001, t0 + dur * 1.45);
      oscs.push(o1, o2);
    } else if (instrument === "lead") {
      const o1 = ctx.createOscillator(); o1.type = "sawtooth"; o1.frequency.setValueAtTime(freq, t0);
      const o2 = ctx.createOscillator(); o2.type = "square"; o2.frequency.setValueAtTime(freq * 1.004, t0);
      const flt = ctx.createBiquadFilter(); flt.type = "lowpass"; flt.frequency.setValueAtTime(2200, t0); flt.Q.value = 3;
      o1.connect(flt); o2.connect(flt); flt.connect(out);
      out.gain.linearRampToValueAtTime(velocity * 0.42, t0 + 0.012);
      out.gain.exponentialRampToValueAtTime(0.001, t0 + dur * 1.1);
      oscs.push(o1, o2);
    } else if (instrument === "bass") {
      const o1 = ctx.createOscillator(); o1.type = "sawtooth"; o1.frequency.setValueAtTime(freq / 2, t0);
      const flt = ctx.createBiquadFilter(); flt.type = "lowpass"; flt.frequency.setValueAtTime(340, t0);
      o1.connect(flt); flt.connect(out);
      out.gain.linearRampToValueAtTime(velocity * 0.95, t0 + 0.01);
      out.gain.exponentialRampToValueAtTime(0.001, t0 + dur * 1.12);
      oscs.push(o1);
    } else {
      const o1 = ctx.createOscillator(); o1.type = "sawtooth"; o1.frequency.setValueAtTime(freq, t0);
      const o2 = ctx.createOscillator(); o2.type = "triangle"; o2.frequency.setValueAtTime(freq * 0.996, t0);
      const flt = ctx.createBiquadFilter(); flt.type = "lowpass"; flt.frequency.setValueAtTime(1100, t0);
      o1.connect(flt); o2.connect(flt); flt.connect(out);
      out.gain.linearRampToValueAtTime(velocity * 0.4, t0 + 0.08);
      out.gain.exponentialRampToValueAtTime(0.001, t0 + dur * 1.65);
      oscs.push(o1, o2);
    }
    const stopAt = t0 + dur * 1.7 + 0.06;
    out.gain.setValueAtTime(0.0001, stopAt - 0.015);
    oscs.forEach((o) => { o.start(t0); o.stop(stopAt); });
  }

  function makeNoiseBuffer(ctx, dur = 0.25) {
    const len = Math.max(1, Math.floor((ctx.sampleRate || 44100) * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate || 44100);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  function playDrumHit(ctx, key, startTime = null, gainScale = 1.0) {
    if (!ctx) return;
    const t0 = startTime !== null ? startTime : ctx.currentTime;
    const gs = Math.max(0.02, Math.min(1.6, gainScale));
    if (key === "kick") {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.type = "sine"; o.frequency.setValueAtTime(168, t0); o.frequency.exponentialRampToValueAtTime(42, t0 + 0.11);
      g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(0.88 * gs, t0 + 0.0025); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.26);
      o.connect(g); g.connect(ctx.destination); o.start(t0); o.stop(t0 + 0.29);
    } else if (key === "snare") {
      const n = ctx.createBufferSource(); n.buffer = makeNoiseBuffer(ctx, 0.18);
      const flt = ctx.createBiquadFilter(); flt.type = "bandpass"; flt.frequency.value = 2400; flt.Q.value = 0.9;
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(0.38 * gs, t0 + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.14);
      n.connect(flt); flt.connect(g); g.connect(ctx.destination); n.start(t0); n.stop(t0 + 0.17);
      const o = ctx.createOscillator(); const og = ctx.createGain();
      o.type = "triangle"; o.frequency.setValueAtTime(205, t0); o.frequency.exponentialRampToValueAtTime(118, t0 + 0.06);
      og.gain.setValueAtTime(0.0001, t0); og.gain.linearRampToValueAtTime(0.32 * gs, t0 + 0.002); og.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.085);
      o.connect(og); og.connect(ctx.destination); o.start(t0); o.stop(t0 + 0.11);
    } else if (key === "clap") {
      const n = ctx.createBufferSource(); n.buffer = makeNoiseBuffer(ctx, 0.18);
      const flt = ctx.createBiquadFilter(); flt.type = "bandpass"; flt.frequency.value = 1800; flt.Q.value = 1.6;
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(0.32 * gs, t0 + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.15);
      n.connect(flt); flt.connect(g); g.connect(ctx.destination); n.start(t0); n.stop(t0 + 0.18);
    } else if (key === "ch" || key === "oh") {
      const dur = key === "oh" ? 0.24 : 0.06;
      const n = ctx.createBufferSource(); n.buffer = makeNoiseBuffer(ctx, dur);
      const flt = ctx.createBiquadFilter(); flt.type = "highpass"; flt.frequency.value = 6500;
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(0.16 * gs, t0 + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      n.connect(flt); flt.connect(g); g.connect(ctx.destination); n.start(t0); n.stop(t0 + dur + 0.02);
    } else {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.type = "sine"; o.frequency.setValueAtTime(620, t0); o.frequency.exponentialRampToValueAtTime(340, t0 + 0.07);
      g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(0.2 * gs, t0 + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.09);
      o.connect(g); g.connect(ctx.destination); o.start(t0); o.stop(t0 + 0.12);
    }
  }

  function encodeAudioBufferToWavBlob(buffer) {
    const numCh = buffer.numberOfChannels;
    const sr = buffer.sampleRate;
    const length = buffer.length * numCh * 2;
    const out = new ArrayBuffer(44 + length);
    const v = new DataView(out);
    const ws = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
    ws(0, "RIFF"); v.setUint32(4, 36 + length, true); ws(8, "WAVE");
    ws(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, numCh, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * numCh * 2, true);
    v.setUint16(32, numCh * 2, true); v.setUint16(34, 16, true);
    ws(36, "data"); v.setUint32(40, length, true);
    const channels = [];
    for (let c = 0; c < numCh; c++) channels.push(buffer.getChannelData(c));
    let off = 44;
    for (let i = 0; i < buffer.length; i++) {
      for (let c = 0; c < numCh; c++) {
        const s = Math.max(-1, Math.min(1, channels[c][i]));
        v.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        off += 2;
      }
    }
    return new Blob([out], { type: "audio/wav" });
  }

  function renderMidiClipPreview(track) {
    const canvas = track?.previewCanvas;
    if (!canvas || (track.kind !== "midi" && track.kind !== "drums")) return;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(48, Math.floor(rect.width || canvas.clientWidth || 160));
    const h = Math.max(24, Math.floor(rect.height || canvas.clientHeight || 48));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, w, h);

    const reps = Math.max(1, Number(track.loopReps || 1));
    const repW = w / reps;
    const color = track.color || (track.kind === "drums" ? "#38bdf8" : "#e89c4f");

    // Subtle vertical bar repeat separators
    ctx.strokeStyle = "rgba(255,255,255,0.14)";
    ctx.lineWidth = 1;
    for (let r = 1; r < reps; r++) {
      const rx = Math.round(r * repW) + 0.5;
      ctx.beginPath();
      ctx.moveTo(rx, 0);
      ctx.lineTo(rx, h);
      ctx.stroke();
    }

    if (track.kind === "midi") {
      const notes = ensureTrackNotes(track);
      if (!notes.length) {
        ctx.fillStyle = "rgba(255,255,255,0.28)";
        ctx.font = "11px Inter, sans-serif";
        ctx.fillText("Clique para criar notas MIDI", 8, h / 2 + 4);
        return;
      }
      const totalBeats = Math.max(1, Number(track.bars || 1)) * getTimeSigBeats();
      let minM = 127;
      let maxM = 0;
      for (const n of notes) {
        if (n.midi < minM) minM = n.midi;
        if (n.midi > maxM) maxM = n.midi;
      }
      const span = Math.max(10, (maxM - minM) + 4);
      const baseM = Math.max(0, minM - 2);
      ctx.fillStyle = color;
      for (let r = 0; r < reps; r++) {
        const bx = r * repW;
        for (const n of notes) {
          const nx = bx + (Number(n.start || 0) / totalBeats) * repW;
          const nw = Math.max(2.5, (Math.max(0.1, Number(n.duration || 0.25)) / totalBeats) * repW - 1);
          const ny = h - 4 - ((n.midi - baseM) / span) * (h - 8);
          const nh = Math.max(3, Math.min(7, (h - 8) / 8));
          ctx.beginPath();
          if (typeof ctx.roundRect === "function") ctx.roundRect(nx, Math.max(2, ny - nh / 2), nw, nh, 2);
          else ctx.rect(nx, Math.max(2, ny - nh / 2), nw, nh);
          ctx.fill();
        }
      }
    } else {
      const pat = track.pattern || {};
      const rowKeys = DRUM_ROWS.map((r) => r.key);
      const stepsCount = Math.max(16, Number(Object.values(pat)[0]?.length || 16));
      const rowH = Math.max(3, (h - 6) / rowKeys.length);
      const stepW = repW / stepsCount;
      for (let r = 0; r < reps; r++) {
        const bx = r * repW;
        rowKeys.forEach((rk, ri) => {
          const arr = Array.isArray(pat[rk]) ? pat[rk] : [];
          const ry = 3 + ri * rowH;
          for (let s = 0; s < stepsCount; s++) {
            const v = Number(arr[s] || 0);
            if (v > 0) {
              ctx.globalAlpha = v >= 2 ? 1.0 : 0.72;
              ctx.fillStyle = color;
              const sx = bx + s * stepW + 0.5;
              const sw = Math.max(2, stepW - 1.5);
              ctx.beginPath();
              if (typeof ctx.roundRect === "function") ctx.roundRect(sx, ry + 0.5, sw, Math.max(2.5, rowH - 1.5), 2);
              else ctx.rect(sx, ry + 0.5, sw, Math.max(2.5, rowH - 1.5));
              ctx.fill();
            }
          }
        });
      }
      ctx.globalAlpha = 1.0;
    }
  }

  function updateTrackPreviewLabel(t) {
    if (!t) return;
    if (t.previewTitleEl) {
      if (t.kind === "midi") {
        const cnt = ensureTrackNotes(t).length;
        t.previewTitleEl.textContent = `MIDI • ${t.instrument || "piano"} (${cnt})`;
      } else if (t.kind === "drums") {
        let hits = 0;
        let steps = 16;
        if (t.pattern) {
          Object.values(t.pattern).forEach((arr) => {
            if (Array.isArray(arr)) { hits += arr.filter(Boolean).length; steps = Math.max(steps, arr.length); }
          });
        }
        t.previewTitleEl.textContent = `Bateria • ${hits} hits (${steps})`;
      }
    }
    if (t.previewBarsBadge) {
      const totalBars = Math.max(1, Number(t.bars || 1)) * Math.max(1, Number(t.loopReps || 1));
      t.previewBarsBadge.textContent = `${totalBars} comp.`;
    }
    renderMidiClipPreview(t);
  }

  let drumPreviewTimer = null;
  let drumPreviewStep = 0;
  let prPreviewTimer = null;
  let prPreviewBeat = 0;

  function stopDrumPreview() {
    if (drumPreviewTimer) { clearInterval(drumPreviewTimer); drumPreviewTimer = null; }
    const b = $("btn-drum-preview-play");
    if (b) { b.textContent = "▶ Ouvir Loop"; b.classList.remove("is-playing"); }
  }

  function toggleDrumPreview() {
    if (drumPreviewTimer) { stopDrumPreview(); return; }
    const tr = getSelectedTrack("drums");
    if (!tr || !tr.pattern) { app().showToast?.("Crie ou selecione uma faixa de Bateria primeiro.", "info"); return; }
    const ctx = getCtx();
    if (ctx?.state === "suspended") ctx.resume().catch(() => {});
    const b = $("btn-drum-preview-play");
    if (b) { b.textContent = "■ Parar"; b.classList.add("is-playing"); }
    drumPreviewStep = 0;
    const stepMs = Math.max(40, (60 / getBpm() / 4) * 1000);
    const fire = () => {
      const curTr = getSelectedTrack("drums") || tr;
      const stepsCount = Object.values(curTr.pattern || {})[0]?.length || pro.drumStepsCount || 16;
      const s = drumPreviewStep % stepsCount;
      DRUM_ROWS.forEach((r) => {
        const val = Number(curTr.pattern?.[r.key]?.[s] || 0);
        if (val > 0) {
          playDrumHit(getCtx(), r.key, null, (val >= 2 ? 1.2 : 0.85) * Math.max(0.25, Number(curTr.volume ?? 0.75)));
          const cell = document.querySelector(`#drum-grid .drum-step[data-row="${r.key}"][data-step="${s}"]`);
          if (cell) {
            cell.classList.remove("is-hit"); void cell.offsetWidth; cell.classList.add("is-hit");
            setTimeout(() => cell.classList.remove("is-hit"), 160);
          }
        }
      });
      drumPreviewStep = (s + 1) % stepsCount;
    };
    fire();
    drumPreviewTimer = setInterval(fire, stepMs);
  }

  function stopPrPreview() {
    if (prPreviewTimer) { clearInterval(prPreviewTimer); prPreviewTimer = null; }
    const b = $("btn-pr-preview-play");
    if (b) { b.textContent = "▶ Ouvir"; b.classList.remove("is-playing"); }
  }

  function togglePrPreview() {
    if (prPreviewTimer) { stopPrPreview(); return; }
    const tr = getSelectedTrack("midi");
    if (!tr) { app().showToast?.("Crie ou selecione uma faixa MIDI primeiro.", "info"); return; }
    const ctx = getCtx();
    if (ctx?.state === "suspended") ctx.resume().catch(() => {});
    const b = $("btn-pr-preview-play");
    if (b) { b.textContent = "■ Parar"; b.classList.add("is-playing"); }
    prPreviewBeat = 0;
    const beatSec = 60 / getBpm();
    const stepMs = Math.max(40, (beatSec / 4) * 1000);
    prPreviewTimer = setInterval(() => {
      const curTr = getSelectedTrack("midi") || tr;
      const totalBeats = Math.max(1, Number(curTr.bars || 1)) * getTimeSigBeats();
      const b0 = prPreviewBeat % totalBeats;
      const b1 = b0 + 0.25;
      for (const n of ensureTrackNotes(curTr)) {
        const ns = Number(n.start || 0) % totalBeats;
        if (ns >= b0 && ns < b1) {
          playTrackNote(curTr, n.midi, Math.max(0.08, Number(n.duration || 0.25) * beatSec), Math.max(0.1, Number(n.velocity ?? 0.85)));
          flashNoteEl(n.id, 180);
          flashKeyEl(n.midi, 180);
        }
      }
      prPreviewBeat = b1 >= totalBeats ? 0 : b1;
    }, stepMs);
  }

  function openDockTab(tabName) {
    const dock = $("daw-studio-dock");
    if (!dock) return;
    // Open Piano Roll & Bateria directly as floating windows while keeping Mixer docked underneath!
    if (tabName === "pianoroll" || tabName === "drums") {
      const paneId = tabName === "pianoroll" ? "dock-pane-pianoroll" : "dock-pane-drums";
      const pane = $(paneId);
      if (pane) {
        pane.classList.remove("hidden");
        pane.classList.add("daw-detached-win");
        if (!pane.style.left) pane.style.left = tabName === "pianoroll" ? "76px" : "120px";
        if (!pane.style.top) pane.style.top = tabName === "pianoroll" ? "84px" : "126px";
        bringFloatingWindowToFront(pane);
      }
      if (tabName === "pianoroll") {
        renderPianoRoll();
        if (!pro.prScrolledOnce) scrollPianoRollToC4();
      } else {
        renderDrumGrid();
      }
      // Keep console mixer visible in bottom dock!
      pro.activeDockTab = "console";
      dock.classList.remove("hidden");
      $("daw-dock-body")?.classList.remove("hidden");
      dock.classList.remove("is-collapsed");
      document.querySelectorAll(".dock-tab").forEach((x) => x.classList.toggle("active", x.dataset.dock === "console"));
      document.querySelectorAll(".dock-pane").forEach((p) => {
        if (p.classList.contains("daw-detached-win")) return;
        p.classList.toggle("hidden", p.id !== "dock-pane-console");
      });
      renderConsoleMixer();
      return;
    }

    pro.activeDockTab = tabName;
    dock.classList.remove("hidden");
    $("daw-dock-body")?.classList.remove("hidden");
    dock.classList.remove("is-collapsed");
    document.querySelectorAll(".dock-tab").forEach((x) => x.classList.toggle("active", x.dataset.dock === tabName));
    document.querySelectorAll(".dock-pane").forEach((p) => {
      // NEVER hide a pane that is popped out as a floating window!
      if (p.classList.contains("daw-detached-win")) return;
      p.classList.toggle("hidden", p.id !== `dock-pane-${tabName}`);
    });
    if (tabName === "console") renderConsoleMixer();
    if (tabName === "rack") renderChannelRack();
    if (tabName === "tools") renderChordHelper();
  }

  let cachedVstList = [];
  const _vstiDataUrlCache = new Map();
  let _rtLoadedVstPath = "";
  let _rtLoadedTrackKey = "";
  let _rtLoadErrorShown = "";

  function isWebMode() {
    return window.__MUSIQUE_WEB_MODE__ === true;
  }

  function invalidateVstCaches(pluginPath = "") {
    if (!pluginPath) {
      _vstiDataUrlCache.clear();
      _rtLoadedVstPath = "";
      _rtLoadedTrackKey = "";
      return;
    }
    const prefix = `${pluginPath}|`;
    for (const k of Array.from(_vstiDataUrlCache.keys())) {
      if (k.startsWith(prefix)) _vstiDataUrlCache.delete(k);
    }
    if (_rtLoadedVstPath === pluginPath) {
      _rtLoadedVstPath = "";
      _rtLoadedTrackKey = "";
    }
  }

  function sendRtPanic() {
    if (isWebMode() || !_rtLoadedVstPath) return;
    fetch("/api/rt/panic", { method: "POST" }).catch(() => {});
  }

  async function closeRtEditorIfOpen() {
    if (isWebMode()) return;
    try {
      await fetch("/api/rt/close-editor", { method: "POST" });
    } catch {}
  }

  async function previewVstiNote(pluginPath, midi, velocity = 108, trackKey = "") {
    if (!pluginPath || isWebMode()) return false;
    const tk = trackKey || getSelectedTrack("midi")?.vstStateKey || getSelectedTrack("midi")?.key || "";
    const ck = `${pluginPath}|${tk}|${midi}`;
    if (_vstiDataUrlCache.has(ck)) {
      const a = new Audio(_vstiDataUrlCache.get(ck));
      a.volume = Math.max(0.15, Math.min(1, velocity / 127));
      a.play().catch(() => {});
      return true;
    }
    try {
      const data = await app().apiJson("/api/daw/vst/preview-note", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plugin_path: pluginPath, track_key: tk, folder: app().state?.mixer?.folder || "", midi, velocity, duration: 0.7 }),
      });
      if (data?.warning === "silence_detected" && _rtLoadErrorShown !== `${pluginPath}:silence`) {
        _rtLoadErrorShown = `${pluginPath}:silence`;
        app().showToast?.("Aviso: VST3 carregado, mas sem áudio detectado (verifique preset/biblioteca de samples).", "warning");
      }
      if (data?.audio_b64) {
        const url = `data:audio/wav;base64,${data.audio_b64}`;
        _vstiDataUrlCache.set(ck, url);
        if (_vstiDataUrlCache.size > 128) {
          _vstiDataUrlCache.delete(_vstiDataUrlCache.keys().next().value);
        }
        const a = new Audio(url);
        a.volume = Math.max(0.15, Math.min(1, velocity / 127));
        a.play().catch(() => {});
        return true;
      }
    } catch (err) {
      if (err?.quarantined || err?.status === 422) {
        app().scanVstPlugins?.(false, false);
        if (_rtLoadErrorShown !== pluginPath) {
          _rtLoadErrorShown = pluginPath;
          app().showToast?.(err.message || "Plugin VST3 colocado em quarentena por falha ao carregar.", "error");
        }
      }
    }
    return false;
  }

  let _prewarmingVst = "";
  async function prewarmVstiNotes(pluginPath, midis = [48, 52, 55, 60, 62, 64, 65, 67, 69, 71, 72], trackKey = "") {
    if (!pluginPath || isWebMode() || _prewarmingVst === pluginPath) return;
    _prewarmingVst = pluginPath;
    const tk = trackKey || getSelectedTrack("midi")?.vstStateKey || getSelectedTrack("midi")?.key || "";
    try {
      await app().apiJson("/api/daw/vst/warmup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: pluginPath, track_key: tk, folder: app().state?.mixer?.folder || "" }),
      });
    } catch {}
    for (const m of midis) {
      const ck = `${pluginPath}|${tk}|${m}`;
      if (_vstiDataUrlCache.has(ck)) continue;
      try {
        const data = await app().apiJson("/api/daw/vst/preview-note", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ plugin_path: pluginPath, track_key: tk, folder: app().state?.mixer?.folder || "", midi: m, velocity: 108, duration: 0.65 }),
        });
        if (data?.audio_b64) _vstiDataUrlCache.set(ck, `data:audio/wav;base64,${data.audio_b64}`);
      } catch {
        break;
      }
    }
    if (_prewarmingVst === pluginPath) _prewarmingVst = "";
  }

  async function loadRtVst(pluginPath, trackKey = "") {
    if (!pluginPath || isWebMode()) return false;
    const tk = trackKey || getSelectedTrack("midi")?.vstStateKey || getSelectedTrack("midi")?.key || "";
    if (_rtLoadedVstPath === pluginPath && _rtLoadedTrackKey === tk) return true;
    try {
      if (_rtLoadedVstPath && _rtLoadedVstPath !== pluginPath) {
        await closeRtEditorIfOpen();
      }
      const r = await app().apiJson("/api/rt/load-vst", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: pluginPath, track_key: tk, folder: app().state?.mixer?.folder || "" }),
      });
      if (r?.ok && r.audio_running) {
        _rtLoadedVstPath = pluginPath;
        _rtLoadedTrackKey = tk;
        return true;
      }
    } catch (err) {
      if (err?.quarantined || err?.status === 422) {
        app().scanVstPlugins?.(false, false);
        if (_rtLoadErrorShown !== pluginPath) {
          _rtLoadErrorShown = pluginPath;
          app().showToast?.(err.message || "Plugin VST3 colocado em quarentena por falha nativa.", "error");
        }
      }
    }
    return false;
  }

  function playRtNote(midi, velocity = 108, durationSec = 0.55) {
    if (isWebMode()) return;
    fetch("/api/rt/note-on", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: midi, velocity: Math.max(1, Math.min(127, velocity)) }),
    }).catch(() => {});
    setTimeout(() => {
      fetch("/api/rt/note-off", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: midi }),
      }).catch(() => {});
    }, Math.max(80, Math.round(durationSec * 1000)));
  }

  function playTrackNote(tr, midi, durationSec = 0.45, velocity = 0.85) {
    const vp = tr?.vstiPath || $("pr-vsti-select")?.value || "";
    const tk = tr?.vstStateKey || tr?.key || "";
    const vol = Math.max(0.08, Math.min(1.0, Number(velocity ?? 0.85)));
    if (vp && !isWebMode()) {
      const v127 = Math.max(1, Math.min(127, Math.round(vol * 127)));
      if (_rtLoadedVstPath === vp && _rtLoadedTrackKey === tk) {
        playRtNote(midi, v127, durationSec);
        return;
      }
      loadRtVst(vp, tk).then((ok) => {
        if (ok) playRtNote(midi, v127, durationSec);
        else {
          previewVstiNote(vp, midi, v127, tk).then((ok2) => {
            if (!ok2) playSynthNote(getCtx(), midi, tr?.instrument || "piano", null, durationSec, vol * 0.42);
          });
        }
      });
      return;
    }
    playSynthNote(getCtx(), midi, tr?.instrument || "piano", null, durationSec, vol * 0.42);
  }

  async function ensureVstListCached(force = false) {
    if (isWebMode()) { cachedVstList = []; return cachedVstList; }
    if (!force && cachedVstList.length) return cachedVstList;
    try {
      const d = await app().apiJson(`/api/daw/vst/scan${force ? "?refresh=true" : ""}`);
      cachedVstList = Array.isArray(d?.plugins) ? d.plugins : [];
    } catch {}
    return cachedVstList;
  }

  async function renderChannelRack() {
    const host = $("channel-rack-rows");
    if (!host) return;
    const tracks = app().state?.mixer?.tracks || [];
    const vsts = await ensureVstListCached(false);
    host.innerHTML = "";
    if (!tracks.length) {
      host.innerHTML = '<div class="muted-sm" style="padding:14px;">Nenhum canal ainda. Clique em + Synth / Piano ou + Bateria acima.</div>';
      return;
    }
    tracks.forEach((tr) => {
      const row = document.createElement("div");
      row.className = "cr-row";

      const led = document.createElement("button");
      led.type = "button";
      led.className = `cr-led${tr.muted ? " is-muted" : ""}`;
      led.title = tr.muted ? "Ativar canal (Desmutar)" : "Silenciar canal (Mute)";
      led.addEventListener("click", () => {
        tr.muted = !tr.muted;
        led.classList.toggle("is-muted", tr.muted);
        app().applyMixerVolumes?.();
      });

      const nameBtn = document.createElement("button");
      nameBtn.type = "button";
      nameBtn.className = "cr-name-btn";
      nameBtn.title = tr.kind === "drums" ? "Abrir Bateria deste canal" : "Abrir Piano Roll deste canal";
      nameBtn.innerHTML = `<span class="cr-dot" style="background:${tr.color || "#a78bfa"}"></span><span>${(tr.label || tr.key || "Canal").replace(/</g, "&lt;")}</span>`;
      nameBtn.addEventListener("click", () => {
        if (tr.kind === "drums") selectVirtualTrack(tr);
        else if (tr.kind === "midi") selectVirtualTrack(tr);
        else {
          tr.kind = tr.empty ? "midi" : tr.kind;
          if (tr.kind === "midi") selectVirtualTrack(tr);
          else app().openTrackFxWindow?.(tr, "vst");
        }
      });

      const vol = document.createElement("input");
      vol.type = "range";
      vol.className = "cr-vol";
      vol.min = "0"; vol.max = "1"; vol.step = "0.01";
      vol.value = String(tr.volume ?? 0.65);
      vol.title = `Volume: ${Math.round(Number(tr.volume ?? 0.65) * 100)}%`;
      vol.addEventListener("input", () => {
        tr.volume = Number(vol.value);
        vol.title = `Volume: ${Math.round(tr.volume * 100)}%`;
        app().applyMixerVolumes?.();
      });

      const vstSel = document.createElement("select");
      vstSel.className = "cr-vst-sel";
      vstSel.title = "Escolher plugin VST3 para este canal";
      const optInt = document.createElement("option");
      optInt.value = "";
      optInt.textContent = tr.kind === "midi" ? "Synth Interno" : "Áudio / Sem VST3";
      vstSel.appendChild(optInt);
      vsts.forEach((p) => {
        const o = document.createElement("option");
        o.value = p.path;
        o.textContent = p.status === "quarantined" ? `${p.name || p.path} [Quarentena]` : (p.name || p.path);
        if (p.arch === "x86" || p.status === "quarantined") o.disabled = true;
        vstSel.appendChild(o);
      });
      if (tr.vstiPath) vstSel.value = tr.vstiPath;
      if (isWebMode()) vstSel.disabled = true;
      vstSel.addEventListener("change", async () => {
        const prevPath = tr.vstiPath || "";
        tr.vstiPath = vstSel.value || "";
        tr.vstStateKey = tr.vstStateKey || tr.key || "";
        if ($("pr-vsti-select") && pro.selectedTrackKey === tr.key) {
          $("pr-vsti-select").value = tr.vstiPath;
        }
        if (prevPath && prevPath !== tr.vstiPath && _rtLoadedVstPath === prevPath) {
          await closeRtEditorIfOpen();
        }
        if (tr.vstiPath) {
          app().showToast?.(`Carregando "${vstSel.options[vstSel.selectedIndex]?.text}" no motor em tempo real...`, "info");
          loadRtVst(tr.vstiPath, tr.vstStateKey).then((ok) => {
            if (ok) app().showToast?.(`Motor em tempo real pronto! Toque com Alt+B ou teclado MIDI.`);
          });
        }
        syncMixerStripState(tr.key);
        app().saveDawStateToServer?.(true);
      });

      const guiBtn = document.createElement("button");
      guiBtn.type = "button";
      guiBtn.className = "btn btn-secondary btn-xs";
      guiBtn.textContent = "GUI";
      guiBtn.title = isWebMode() ? "Plugins VST3 disponíveis apenas no app PC" : "Abrir janela do plugin VST3";
      if (isWebMode() && tr.vstiPath) guiBtn.disabled = true;
      guiBtn.addEventListener("click", async () => {
        if (tr.vstiPath && !isWebMode()) {
          const tk = tr.vstStateKey || tr.key || "";
          try {
            app().showToast?.(`Abrindo interface de "${vstSel.options[vstSel.selectedIndex]?.text || "VST3"}" (motor continua tocando ao vivo!)...`, "info");
            const okRt = await loadRtVst(tr.vstiPath, tk);
            if (okRt) {
              await app().apiJson("/api/rt/open-editor", { method: "POST" });
              toggleFloatingVmidiKeyboard(true);
            } else {
              await app().apiJson("/api/daw/vst/open-editor", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ path: tr.vstiPath, track_key: tk }),
              });
              invalidateVstCaches(tr.vstiPath);
            }
          } catch (err) {
            if (err?.quarantined || err?.status === 422) app().scanVstPlugins?.(false, false);
            app().showToast?.(err.message || "Falha ao abrir plugin VST3.", "error");
          }
        } else {
          app().openTrackFxWindow?.(tr, "vst");
        }
      });

      const stepsWrap = document.createElement("div");
      stepsWrap.className = "cr-steps";
      if (!Array.isArray(tr.rackSteps)) {
        tr.rackSteps = new Array(16).fill(0);
        if (tr.kind === "drums" && tr.pattern?.kick) {
          for (let i = 0; i < 16; i++) tr.rackSteps[i] = tr.pattern.kick[i] ? 1 : 0;
        }
      }
      for (let i = 0; i < 16; i++) {
        const sb = document.createElement("button");
        sb.type = "button";
        const beatAlt = Math.floor(i / 4) % 2 === 1;
        sb.className = `cr-step${beatAlt ? " beat-alt" : ""}${tr.rackSteps[i] ? " is-on" : ""}`;
        sb.title = `Step ${i + 1}`;
        sb.addEventListener("click", () => {
          tr.rackSteps[i] = tr.rackSteps[i] ? 0 : 1;
          sb.classList.toggle("is-on", Boolean(tr.rackSteps[i]));
          if (tr.kind === "midi") {
            const notes = ensureTrackNotes(tr);
            const beatPos = i * 0.25;
            if (tr.rackSteps[i]) {
              if (!notes.some((n) => Math.abs(n.start - beatPos) < 0.05 && n.midi === 60)) {
                notes.push({ id: `cr_${Date.now()}_${i}`, midi: 60, start: beatPos, duration: 0.25, velocity: 0.85 });
                if (tr.vstiPath) previewVstiNote(tr.vstiPath, 60, 108);
                else playSynthNote(getCtx(), 60, tr.instrument || "piano", null, 0.3, 0.25);
              }
            } else {
              tr.notes = notes.filter((n) => !(Math.abs(n.start - beatPos) < 0.05 && n.midi === 60));
            }
          } else if (tr.kind === "drums" && tr.pattern?.kick) {
            tr.pattern.kick[i] = tr.rackSteps[i] ? 1 : 0;
            if (tr.rackSteps[i]) playDrumHit(getCtx(), "kick", 0.7);
          }
          app().saveDawStateToServer?.(true);
        });
        stepsWrap.appendChild(sb);
      }

      row.append(led, nameBtn, vol, vstSel, guiBtn, stepsWrap);
      host.appendChild(row);
    });
  }

  function selectVirtualTrack(track) {
    if (!track) return;
    pro.selectedTrackKey = track.key;
    pro.selectedNoteIds.clear();
    document.querySelectorAll(".midi-lane-preview, .drum-lane-preview").forEach((el) => {
      el.classList.toggle("is-selected", el.dataset.trackKey === track.key);
    });
    if (track.kind === "midi") {
      ensureTrackNotes(track);
      if ($("midi-instrument")) $("midi-instrument").value = track.instrument || "piano";
      if ($("midi-bars")) $("midi-bars").value = String(track.bars || 1);
      if ($("pr-vsti-select")) $("pr-vsti-select").value = track.vstiPath || "";
      if ($("dock-active-track-label")) $("dock-active-track-label").textContent = `${track.label} • MIDI`;
      openDockTab("pianoroll");
      renderPianoRoll();
      if (!pro.prScrolledOnce) scrollPianoRollToC4();
    } else if (track.kind === "drums") {
      if (!track.pattern) track.pattern = clonePattern(DRUM_PRESETS.pop, pro.drumStepsCount);
      const curLen = Object.values(track.pattern)[0]?.length || 16;
      pro.drumStepsCount = curLen >= 32 ? 32 : 16;
      if ($("drum-steps-count")) $("drum-steps-count").value = String(pro.drumStepsCount);
      if ($("drum-swing")) $("drum-swing").value = String(track.swing || 0);
      if ($("drum-vsti-select")) $("drum-vsti-select").value = track.vstiPath || "";
      if ($("dock-active-track-label")) $("dock-active-track-label").textContent = `${track.label} • Bateria`;
      openDockTab("drums");
      renderDrumGrid();
    }
  }

  async function addVirtualTrack(kind) {
    const st = app().state;
    if (!st?.mixer?.folder) {
      app().showToast?.("Abra ou crie um projeto primeiro.", "info");
      return;
    }
    const existing = (st.mixer.tracks || []).filter((t) => t.kind === kind).length + 1;
    const isMidi = kind === "midi";
    const key = `${kind}_${Date.now().toString(36)}`;
    const label = isMidi ? `MIDI ${existing}` : `Bateria ${existing}`;
    const meta = (st.library?.stems || []).find((s) => s.folder === st.mixer.folder);
    const newStem = isMidi
      ? { key, kind: "midi", label, filename: "", empty: false, offset: 0, instrument: "piano", octave: 4, bars: 128, loop_reps: 1, notes: [] }
      : { key, kind: "drums", label, filename: "", empty: false, offset: Math.max(0, Number(st.mixer.gridOffset || 0)), bars: 1, loop_reps: 16, swing: 0, pattern: clonePattern(DRUM_PRESETS.pop, 16) };

    const curStateTracks = (st.mixer.tracks || []).map((t) => ({
      key: t.key, kind: t.kind || (t.empty ? "empty" : "audio"),
      label: t.label, filename: (t.empty || t.kind === "midi" || t.kind === "drums") ? "" : (t.filename || ""),
      empty: Boolean(t.empty && t.kind !== "midi" && t.kind !== "drums"),
      offset: Math.max(0, Number(t.offset || 0)),
      vsti_path: t.vstiPath || "",
      vst_state_key: t.vstStateKey || t.key || "",
      volume: Number(t.volume ?? 0.5),
      pan: Number(t.pan ?? 0),
      muted: Boolean(t.muted),
      solo: Boolean(t.solo),
      instrument: t.instrument, octave: t.octave, bars: t.bars,
      notes: t.kind === "midi" ? ensureTrackNotes(t) : undefined,
      pattern: t.kind === "drums" ? t.pattern : undefined,
      swing: t.kind === "drums" ? Number(t.swing || 0) : undefined,
    }));
    curStateTracks.push(newStem);
    const res = await app().apiJson("/api/daw/state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        folder: st.mixer.folder,
        daw_state: Object.assign({}, meta?.daw_state || {}, {
          master: st.mixer.master ?? 1, speed: st.mixer.speed ?? 1, pitch: st.mixer.pitch ?? 0,
          eq_enabled: Boolean(st.mixer.eqEnabled), eq_gains: [...(st.mixer.eqGains || [0,0,0,0,0])],
          markers: [...(st.mixer.markers || [])],
          project_config: Object.assign({}, pro.projectConfig),
        }),
        stems: curStateTracks,
        markers: st.mixer.markers || [],
      }),
    });
    await app().loadLibrary?.();
    if (res?.stems) {
      app().openMixer?.(res.stems);
      const added = (st.mixer.tracks || []).find((x) => x.key === key);
      if (added) selectVirtualTrack(added);
    }
    app().showToast?.(`Faixa "${label}" criada!`);
  }

  /* ==================== LIVE SONG-SYNCED ENGINE (CONTINUOUS BEATS + 60FPS PLAYHEAD) ==================== */
  function playSyncedMetroClick(accent) {
    const ctx = getCtx();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = accent ? 1050 : 720;
    const t0 = ctx.currentTime;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(accent ? 0.16 : 0.08, t0 + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.048);
    osc.connect(g); g.connect(ctx.destination);
    osc.start(t0); osc.stop(t0 + 0.06);
  }

  function updatePlayheadVisuals(curSec) {
    const beatSec = 60 / getBpm();
    const pxPerBeat = pro.prPxPerBeat || 64;
    // Piano Roll smooth playhead (uses curSec directly so notes BEFORE Tempo 1 align!)
    const prHead = $("pr-playhead");
    const prTrack = getSelectedTrack("midi");
    const prPane = $("dock-pane-pianoroll");
    if (prHead && prPane && !prPane.classList.contains("hidden")) {
      if (prTrack) {
        const totalBeats = Math.max(1, Number(prTrack.bars || 1)) * getTimeSigBeats();
        const localSec = curSec - Math.max(0, Number(prTrack.offset || 0));
        if (localSec >= 0) {
          const localBeat = (localSec / beatSec) % totalBeats;
          prHead.style.transform = `translateX(${(localBeat * pxPerBeat).toFixed(1)}px)`;
        } else {
          prHead.style.transform = "translateX(0px)";
        }
      } else {
        prHead.style.transform = "translateX(0px)";
      }
    }
    // Drum smooth playhead
    const drumHead = $("drum-playhead");
    const drumTrack = getSelectedTrack("drums");
    const grid = $("drum-grid");
    const drumPane = $("dock-pane-drums");
    if (drumHead && grid && drumPane && !drumPane.classList.contains("hidden")) {
      const firstRow = grid.querySelector(".drum-row");
      const firstStep = firstRow?.querySelector(".drum-step");
      if (drumTrack && firstStep && curSec >= Math.max(0, Number(drumTrack.offset || 0))) {
        const stepsCount = Object.values(drumTrack.pattern || {})[0]?.length || pro.drumStepsCount || 16;
        const stepSec = beatSec / 4;
        const localStep = ((curSec - Math.max(0, Number(drumTrack.offset || 0))) / stepSec) % stepsCount;
        const gridRect = grid.getBoundingClientRect();
        const rowSteps = firstRow.querySelectorAll(".drum-step");
        if (rowSteps.length >= 2) {
          const r0 = rowSteps[0].getBoundingClientRect();
          const rLast = rowSteps[rowSteps.length - 1].getBoundingClientRect();
          const span = Math.max(1, (rLast.right - r0.left));
          const x = (r0.left - gridRect.left) + (localStep / stepsCount) * span;
          drumHead.style.transform = `translateX(${x.toFixed(1)}px)`;
          drumHead.classList.add("is-visible");
        }
      } else {
        drumHead.classList.remove("is-visible");
      }
    }
  }

  function onPlaybackTick(curSec, isPlaying) {
    if (!isPlaying) return;
    const st = app().state;
    const gridOff = Math.max(0, Number(st?.mixer?.gridOffset || 0));
    const tracks = st?.mixer?.tracks || [];
    const virtuals = tracks.filter((t) => t.kind === "midi" || t.kind === "drums");
    const metroOn = Boolean(st?.mixer?.metronomeEnabled);
    const relSongSec = curSec - gridOff;

    updatePlayheadVisuals(curSec);

    if (!virtuals.length && !metroOn) return;

    const beatSec = 60 / getBpm();
    const stepSec = beatSec / 4;
    const ctx = getCtx();
    const master = Number(st?.mixer?.master ?? 1);

    // Metronome follows Tempo 1 (gridOffset)
    if (relSongSec >= 0) {
      const globalStep = Math.floor(relSongSec / stepSec);
      if (globalStep !== pro.lastGlobalStep) {
        pro.lastGlobalStep = globalStep;
        const beatsPerBar = getTimeSigBeats();
        if (metroOn && globalStep % 4 === 0) {
          playSyncedMetroClick((globalStep / 4) % beatsPerBar === 0);
        }
      }
    }

    // Continuous beat triggering for MIDI & Drum tracks (works BEFORE Tempo 1 and loops cleanly!)
    for (const tr of virtuals) {
      if (!isTrackAudible(tr)) continue;
      const localSec = curSec - Math.max(0, Number(tr.offset || 0));
      const oneLoopSec = Math.max(1, Number(tr.bars || 1)) * getTimeSigBeats() * beatSec;
      const loopAll = tr.loopAll !== false; // default TRUE so drum/MIDI loops play across the whole song!
      const clipTotalSec = loopAll ? Infinity : oneLoopSec * Math.max(1, Number(tr.loopReps || 1));
      if (localSec < 0 || localSec >= clipTotalSec) { tr._lastLocalBeat = -1; tr._lastDrumStep = -1; continue; }
      const trVol = Math.max(0, Number(tr.volume ?? 0.75)) * master;
      if (trVol <= 0.005) continue;

      if (tr.kind === "midi") {
        const notes = ensureTrackNotes(tr);
        if (!notes.length) continue;
        const totalBeats = Math.max(1, Number(tr.bars || 1)) * getTimeSigBeats();
        const curBeat = (localSec / beatSec) % totalBeats;
        const prevBeat = typeof tr._lastLocalBeat === "number" ? tr._lastLocalBeat : -0.001;
        const wrapped = prevBeat > curBeat + totalBeats * 0.4;
        tr._lastLocalBeat = curBeat;

        for (const n of notes) {
          const ns = Number(n.start || 0) % totalBeats;
          const hit = wrapped
            ? (ns > prevBeat || ns <= curBeat)
            : (ns > prevBeat && ns <= curBeat);
          if (hit) {
            const vel = Math.max(0.05, Math.min(1, Number(n.velocity ?? 0.85)));
            playTrackNote(tr, n.midi, Math.max(0.08, Number(n.duration || 0.25) * beatSec), Math.max(0.1, vel * trVol));
            if (tr.key === pro.selectedTrackKey && !$("dock-pane-pianoroll")?.classList.contains("hidden")) {
              flashNoteEl(n.id, Math.max(140, Math.min(420, Number(n.duration || 0.25) * beatSec * 850)));
              flashKeyEl(n.midi, 200);
            }
          }
        }
      } else if (tr.kind === "drums" && tr.pattern) {
        const stepsCount = Object.values(tr.pattern)[0]?.length || 16;
        const swing = Math.max(0, Math.min(0.45, Number(tr.swing || 0)));
        const rawStepPos = (localSec / stepSec) % stepsCount;
        const baseStep = Math.floor(rawStepPos);
        const frac = rawStepPos - baseStep;
        // Apply swing delay on odd steps
        const isOdd = baseStep % 2 === 1;
        if (isOdd && frac < swing) continue;
        if (tr._lastDrumStep === baseStep) continue;
        tr._lastDrumStep = baseStep;

        DRUM_ROWS.forEach((r) => {
          const val = Number(tr.pattern[r.key]?.[baseStep] || 0);
          if (val > 0) {
            const mult = val >= 2 ? 1.32 : 0.92;
            playDrumHit(ctx, r.key, null, trVol * mult);
            if (tr.key === pro.selectedTrackKey && !$("dock-pane-drums")?.classList.contains("hidden")) {
              const cell = document.querySelector(`#drum-grid .drum-step[data-row="${r.key}"][data-step="${baseStep}"]`);
              if (cell) {
                cell.classList.remove("is-hit");
                void cell.offsetWidth;
                cell.classList.add("is-hit");
                setTimeout(() => cell.classList.remove("is-hit"), 170);
              }
            }
          }
        });
      }
    }
  }

  function onPlaybackStop() {
    pro.lastGlobalStep = -1;
    const tracks = app().state?.mixer?.tracks || [];
    tracks.forEach((t) => { t._lastLocalBeat = -1; t._lastDrumStep = -1; });
    const dh = $("drum-playhead");
    if (dh) dh.classList.remove("is-visible");
    sendRtPanic();
  }

  /* ==================== INTERACTIVE PIANO ROLL PRO (ZOOM / TOOLS / UNDO / CLIPBOARD / VELOCITY) ==================== */
  function getPrUndoBucket(trackKey) {
    const k = trackKey || "__default__";
    if (!pro.prUndoMap.has(k)) pro.prUndoMap.set(k, { undo: [], redo: [] });
    return pro.prUndoMap.get(k);
  }

  function snapshotNotes(notes) {
    return (notes || []).map((n) => ({
      id: n.id,
      midi: n.midi,
      start: n.start,
      duration: n.duration,
      velocity: n.velocity ?? 0.85,
    }));
  }

  function pushPrUndo(tr) {
    if (!tr) return;
    const b = getPrUndoBucket(tr.key);
    b.undo.push(snapshotNotes(ensureTrackNotes(tr)));
    if (b.undo.length > 50) b.undo.shift();
    b.redo.length = 0;
  }

  function undoPianoRoll() {
    const tr = getSelectedTrack("midi");
    if (!tr) return;
    const b = getPrUndoBucket(tr.key);
    if (!b.undo.length) { app().showToast?.("Nada para desfazer.", "info"); return; }
    b.redo.push(snapshotNotes(ensureTrackNotes(tr)));
    tr.notes = b.undo.pop();
    pro.selectedNoteIds.clear();
    renderPianoRoll();
    updateTrackPreviewLabel(tr);
    app().saveDawStateToServer?.(true);
  }

  function redoPianoRoll() {
    const tr = getSelectedTrack("midi");
    if (!tr) return;
    const b = getPrUndoBucket(tr.key);
    if (!b.redo.length) { app().showToast?.("Nada para refazer.", "info"); return; }
    b.undo.push(snapshotNotes(ensureTrackNotes(tr)));
    tr.notes = b.redo.pop();
    pro.selectedNoteIds.clear();
    renderPianoRoll();
    updateTrackPreviewLabel(tr);
    app().saveDawStateToServer?.(true);
  }

  function setPrTool(tool) {
    const allowed = ["draw", "select", "erase", "slice"];
    pro.prTool = allowed.includes(tool) ? tool : "draw";
    document.querySelectorAll(".pr-tool-btn[data-pr-tool]").forEach((b) => {
      const on = b.dataset.prTool === pro.prTool;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", String(on));
    });
    const wrap = $("pr-canvas-wrap");
    if (wrap) {
      wrap.dataset.tool = pro.prTool;
      wrap.style.cursor = pro.prTool === "select" ? "crosshair" : pro.prTool === "erase" ? "not-allowed" : pro.prTool === "slice" ? "col-resize" : "default";
    }
  }

  function syncPrRowHeightCss() {
    const pane = $("dock-pane-pianoroll");
    const vp = $("piano-roll-viewport");
    const v = `${pro.prRowH}px`;
    if (pane) pane.style.setProperty("--pr-row-h", v);
    if (vp) vp.style.setProperty("--pr-row-h", v);
  }

  function updatePrZoomLabel() {
    const lbl = $("pr-zoom-label");
    if (!lbl) return;
    const v = Number(pro.prPxPerBeat || 64);
    lbl.textContent = `${v < 10 ? v.toFixed(1) : Math.round(v)}px/b`;
  }

  function setPrZoom(nextPxPerBeat, anchorBeat = null, anchorViewportX = null) {
    const next = Math.max(PR_MIN_BEAT_W, Math.min(PR_MAX_BEAT_W, Math.round(Number(nextPxPerBeat) * 100) / 100));
    if (!Number.isFinite(next)) return;
    const sc = $("pr-scroll");
    const oldPx = pro.prPxPerBeat || 64;
    let keepBeat = anchorBeat;
    let keepX = anchorViewportX;
    if (sc && keepBeat === null) {
      const keysW = 56;
      keepX = Math.max(0, (sc.clientWidth - keysW) * 0.35);
      keepBeat = (sc.scrollLeft + keepX) / oldPx;
    }
    pro.prPxPerBeat = next;
    updatePrZoomLabel();
    renderPianoRoll();
    if (sc && keepBeat !== null) {
      sc.scrollLeft = Math.max(0, keepBeat * next - (keepX || 0));
      const ruler = $("pr-ruler");
      if (ruler) ruler.style.transform = `translateX(${-sc.scrollLeft}px)`;
      renderVelocityLane();
    }
  }

  function setPrRowHeight(nextRowH) {
    const next = Math.max(PR_MIN_ROW_H, Math.min(PR_MAX_ROW_H, Math.round(Number(nextRowH))));
    if (!Number.isFinite(next) || next === pro.prRowH) return;
    pro.prRowH = next;
    syncPrRowHeightCss();
    renderPianoRoll();
  }

  function fitAllPianoRoll() {
    const sc = $("pr-scroll");
    const tr = getSelectedTrack("midi");
    const bars = Math.max(4, Number(tr?.bars || 128));
    const totalBeats = bars * getTimeSigBeats();
    const availW = Math.max(200, (sc?.clientWidth || 720) - 60);
    const fitPx = Math.max(PR_MIN_BEAT_W, Math.min(PR_MAX_BEAT_W, Math.floor((availW / Math.max(1, totalBeats)) * 100) / 100));
    pro.prPxPerBeat = fitPx;
    updatePrZoomLabel();
    renderPianoRoll();
    if (sc) {
      sc.scrollLeft = 0;
      const ruler = $("pr-ruler");
      if (ruler) ruler.style.transform = "translateX(0px)";
    }
    renderVelocityLane();
    return fitPx;
  }

  function fitSelectionPianoRoll() {
    const sc = $("pr-scroll");
    const tr = getSelectedTrack("midi");
    const notes = tr ? ensureTrackNotes(tr) : [];
    const sel = pro.selectedNoteIds.size ? notes.filter((n) => pro.selectedNoteIds.has(n.id)) : notes;
    if (!sel.length) { fitAllPianoRoll(); return; }
    const minS = Math.min(...sel.map((n) => n.start));
    const maxE = Math.max(...sel.map((n) => n.start + n.duration));
    const span = Math.max(2, maxE - minS);
    const availW = Math.max(240, (sc?.clientWidth || 720) - 80);
    const nextPx = Math.max(PR_MIN_BEAT_W, Math.min(PR_MAX_BEAT_W, availW / (span * 1.15)));
    pro.prPxPerBeat = Math.round(nextPx * 10) / 10;
    updatePrZoomLabel();
    renderPianoRoll();
    if (sc) {
      sc.scrollLeft = Math.max(0, (minS - span * 0.05) * pro.prPxPerBeat);
      const ruler = $("pr-ruler");
      if (ruler) ruler.style.transform = `translateX(${-sc.scrollLeft}px)`;
      const avgMidi = sel.reduce((a, b) => a + b.midi, 0) / sel.length;
      const row = PR_HIGH_MIDI - avgMidi;
      sc.scrollTop = Math.max(0, row * pro.prRowH - sc.clientHeight * 0.45);
    }
    renderVelocityLane();
  }

  function scrollPianoRollToC4() {
    const sc = $("pr-scroll");
    if (!sc) return;
    syncPrRowHeightCss();
    const c4Row = PR_HIGH_MIDI - 60; // C4 = 60
    sc.scrollTop = Math.max(0, c4Row * pro.prRowH - sc.clientHeight * 0.45);
    pro.prScrolledOnce = true;
  }

  function renderVelocityLane() {
    const wrap = $("pr-vel-wrap");
    const canvas = $("pr-vel-canvas");
    if (!wrap || !canvas || !pro.prVelOpen || wrap.classList.contains("hidden")) return;
    const host = canvas.parentElement;
    const sc = $("pr-scroll");
    const tr = getSelectedTrack("midi");
    const w = Math.max(120, host?.clientWidth || (sc ? Math.max(120, sc.clientWidth - 56) : 400));
    const h = 44;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, w, h);
    if (!tr) return;

    const pxPerBeat = pro.prPxPerBeat || 64;
    const scrollX = sc?.scrollLeft || 0;
    const notes = ensureTrackNotes(tr);
    for (const n of notes) {
      const nx = n.start * pxPerBeat - scrollX;
      const nw = Math.max(4, Math.min(18, n.duration * pxPerBeat));
      if (nx + nw < 0 || nx > w) continue;
      const vel = Math.max(0.05, Math.min(1, Number(n.velocity ?? 0.85)));
      const bh = Math.max(3, Math.round(vel * (h - 6)));
      const isSel = pro.selectedNoteIds.has(n.id);
      ctx.fillStyle = isSel ? "#fbd38d" : "#68d391";
      ctx.fillRect(Math.round(nx), h - bh - 2, Math.max(3, Math.round(nw) - 1), bh);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(Math.round(nx), h - bh - 2, Math.max(3, Math.round(nw) - 1), 2);
    }
  }

  function renderPianoRoll() {
    const ruler = $("pr-ruler");
    const keysEl = $("pr-keys");
    const wrap = $("pr-canvas-wrap");
    const bgEl = $("pr-grid-bg");
    const notesLayer = $("pr-notes-layer");
    if (!ruler || !keysEl || !wrap || !bgEl || !notesLayer) return;

    syncPrRowHeightCss();
    updatePrZoomLabel();

    const tr = getSelectedTrack("midi");
    const bars = 128; // Always unlocked to 128 bars so user can compose the entire song!
    if (tr && Number(tr.bars || 0) < 128) tr.bars = 128;
    const beatsPerBar = getTimeSigBeats();
    const totalBeats = bars * beatsPerBar;
    const pxPerBeat = pro.prPxPerBeat || 64;
    const rowH = pro.prRowH || 18;
    const totalW = totalBeats * pxPerBeat;
    const totalH = PR_ROWS * rowH;

    wrap.style.width = `${totalW}px`;
    wrap.style.height = `${totalH}px`;
    ruler.style.width = `${totalW}px`;

    // Adaptive Ruler at deep zoom-out so labels NEVER overlap!
    const rulerFrag = document.createDocumentFragment();
    ruler.innerHTML = "";
    const barW = beatsPerBar * pxPerBeat;
    const steps = [1, 2, 4, 8, 16, 32, 64];
    const barStep = steps.find((s) => s * barW >= 44) || 64;
    for (let bar = 0; bar < bars; bar += barStep) {
      const tick = document.createElement("div");
      tick.className = "pr-ruler-tick bar";
      tick.style.left = `${bar * barW}px`;
      tick.textContent = String(bar + 1);
      rulerFrag.appendChild(tick);
    }
    ruler.appendChild(rulerFrag);

    // Piano Keys (left fixed column C1-C7)
    keysEl.innerHTML = "";
    const keyFrag = document.createDocumentFragment();
    for (let midi = PR_HIGH_MIDI; midi >= PR_LOW_MIDI; midi--) {
      const semi = midi % 12;
      const isBlack = BLACK_SEMITONES.has(semi);
      const inScale = pro.scaleLock && isMidiInScale(midi);
      const btn = document.createElement("div");
      btn.className = `pr-key-label${isBlack ? " is-black" : ""}${semi === 0 ? " is-c" : ""}${inScale ? " in-scale" : ""}`;
      btn.dataset.midi = String(midi);
      btn.textContent = semi === 0 || (!isBlack && rowH >= 15) ? midiToName(midi) : "";
      btn.title = midiToName(midi);
      btn.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        flashKeyEl(midi, 260);
        const activeTr = getSelectedTrack("midi");
        playTrackNote(activeTr, midi, 0.45, 0.86);
      });
      keyFrag.appendChild(btn);
    }
    keysEl.appendChild(keyFrag);

    // Adaptive Background Grid (pure CSS gradients — zero DOM lag for 128 bars!)
    const rowFrag = document.createDocumentFragment();
    bgEl.innerHTML = "";
    for (let midi = PR_HIGH_MIDI; midi >= PR_LOW_MIDI; midi--) {
      const semi = midi % 12;
      const isBlack = BLACK_SEMITONES.has(semi);
      const inScale = pro.scaleLock && isMidiInScale(midi);
      const row = document.createElement("div");
      row.className = `pr-grid-row${isBlack ? " is-black" : ""}${semi === 0 ? " is-c" : ""}${inScale ? " in-scale" : ""}`;
      rowFrag.appendChild(row);
    }
    bgEl.appendChild(rowFrag);

    const subW = pxPerBeat * (pro.quantizeDiv > 0 ? pro.quantizeDiv : 0.25);
    const beatW = pxPerBeat;
    const barPx = barW >= 10 ? barW : barW * barStep;
    const layers = [`repeating-linear-gradient(90deg, rgba(255,255,255,0.20) 0 1.5px, transparent 1.5px ${barPx}px)`];
    if (beatW >= 10) layers.push(`repeating-linear-gradient(90deg, rgba(255,255,255,0.09) 0 1px, transparent 1px ${beatW}px)`);
    if (subW >= 8) layers.push(`repeating-linear-gradient(90deg, rgba(255,255,255,0.035) 0 1px, transparent 1px ${subW}px)`);
    bgEl.style.backgroundImage = layers.join(",");

    // Notes Layer
    notesLayer.innerHTML = "";
    const notes = tr ? ensureTrackNotes(tr) : [];
    const notesFrag = document.createDocumentFragment();
    for (const n of notes) {
      if (n.midi < PR_LOW_MIDI || n.midi > PR_HIGH_MIDI) continue;
      notesFrag.appendChild(createNoteElement(n, tr, totalBeats));
    }
    notesLayer.appendChild(notesFrag);

    if ($("pr-status-hint")) {
      $("pr-status-hint").textContent = tr
        ? `${notes.length} nota(s) • ${pro.selectedNoteIds.size ? `${pro.selectedNoteIds.size} sel. • ` : ""}Ctrl+Wheel zoom • Marquee (2) • Slice (4)`
        : "Clique em + MIDI na barra superior para criar uma faixa";
    }
    renderVelocityLane();
    updatePlayheadVisuals(Number(app().getCurrentMixerTime?.() || app().state?.mixer?.currentTime || 0));
  }

  function sliceNoteAtBeat(tr, note, splitBeat) {
    const minSlice = 0.0625;
    if (!tr || !note || splitBeat <= note.start + minSlice || splitBeat >= note.start + note.duration - minSlice) return false;
    pushPrUndo(tr);
    const totalDur = note.duration;
    const leftDur = Math.round((splitBeat - note.start) * 64) / 64;
    const rightDur = Math.max(minSlice, Math.round((totalDur - leftDur) * 64) / 64);
    note.duration = Math.max(minSlice, leftDur);
    const rightNote = {
      id: makeNoteId(),
      midi: note.midi,
      start: Math.round((note.start + note.duration) * 64) / 64,
      duration: rightDur,
      velocity: note.velocity ?? 0.85,
    };
    ensureTrackNotes(tr).push(rightNote);
    pro.selectedNoteIds.clear();
    pro.selectedNoteIds.add(rightNote.id);
    renderPianoRoll();
    updateTrackPreviewLabel(tr);
    app().saveDawStateToServer?.(true);
    return true;
  }

  function createNoteElement(note, tr, totalBeats) {
    const pxPerBeat = pro.prPxPerBeat || 64;
    const rowH = pro.prRowH || 18;
    const el = document.createElement("div");
    el.className = `pr-note${pro.selectedNoteIds.has(note.id) ? " is-selected" : ""}`;
    el.dataset.noteId = note.id;
    const x = note.start * pxPerBeat;
    const y = (PR_HIGH_MIDI - note.midi) * rowH;
    const minW = pxPerBeat < 16 ? 4 : 6;
    const w = Math.max(minW, note.duration * pxPerBeat);
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.width = `${w}px`;
    el.style.opacity = String(0.65 + (note.velocity ?? 0.85) * 0.35);

    const lbl = document.createElement("span");
    lbl.className = "pr-note-label";
    lbl.textContent = (w >= 26 && rowH >= 13) ? midiToName(note.midi) : "";

    const handle = document.createElement("div");
    handle.className = "pr-note-resize";
    handle.title = "Arraste para diminuir / aumentar duração";

    el.append(lbl, handle);

    // Right click deletes note instantly
    el.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const notes = ensureTrackNotes(tr);
      const idx = notes.findIndex((x) => x.id === note.id);
      if (idx >= 0) {
        pushPrUndo(tr);
        notes.splice(idx, 1);
        pro.selectedNoteIds.delete(note.id);
        el.remove();
        renderVelocityLane();
        updateTrackPreviewLabel(tr);
        app().saveDawStateToServer?.(true);
      }
    });

    // Resize duration via right handle
    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || pro.prTool === "erase" || pro.prTool === "slice") return;
      e.stopPropagation();
      e.preventDefault();
      pushPrUndo(tr);
      handle.setPointerCapture?.(e.pointerId);
      el.classList.add("is-dragging");
      const startX = e.clientX;
      const origDur = Number(note.duration || 0.25);

      const onMove = (ev) => {
        const curPx = pro.prPxPerBeat || 64;
        const dx = ev.clientX - startX;
        const deltaBeat = dx / curPx;
        const rawEnd = note.start + origDur + deltaBeat;
        const snappedEnd = ev.altKey || pro.prSnapEnabled === false || !pro.quantizeDiv
          ? Math.max(note.start + 0.0625, Math.min(totalBeats, rawEnd))
          : Math.max(note.start + Math.max(0.125, pro.quantizeDiv), Math.min(totalBeats, snapBeat(rawEnd, false)));
        note.duration = Math.max(0.125, Math.round((snappedEnd - note.start) * 64) / 64);
        const nw = Math.max(curPx < 16 ? 4 : 6, note.duration * curPx);
        el.style.width = `${nw}px`;
        lbl.textContent = (nw >= 26 && (pro.prRowH || 18) >= 13) ? midiToName(note.midi) : "";
        pro.lastNoteDur = note.duration;
      };
      const onUp = (ev) => {
        handle.releasePointerCapture?.(ev.pointerId);
        handle.removeEventListener("pointermove", onMove);
        handle.removeEventListener("pointerup", onUp);
        handle.removeEventListener("pointercancel", onUp);
        el.classList.remove("is-dragging");
        renderVelocityLane();
        updateTrackPreviewLabel(tr);
        app().saveDawStateToServer?.(true);
      };
      handle.addEventListener("pointermove", onMove);
      handle.addEventListener("pointerup", onUp);
      handle.addEventListener("pointercancel", onUp);
    });

    // Body interaction (Draw/Select drag, Erase delete, Slice split)
    el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.target === handle) return;
      e.stopPropagation();
      e.preventDefault();
      if (pro.prTool === "erase") {
        const notes = ensureTrackNotes(tr);
        const idx = notes.findIndex((x) => x.id === note.id);
        if (idx >= 0) {
          pushPrUndo(tr);
          notes.splice(idx, 1);
          pro.selectedNoteIds.delete(note.id);
          el.remove();
          renderVelocityLane();
          updateTrackPreviewLabel(tr);
          app().saveDawStateToServer?.(true);
        }
        return;
      }
      if (pro.prTool === "slice") {
        const wrapRect = $("pr-canvas-wrap")?.getBoundingClientRect();
        const curPx = pro.prPxPerBeat || 64;
        const clickBeat = wrapRect ? (e.clientX - wrapRect.left) / curPx : note.start + note.duration * 0.5;
        const sBeat = (e.altKey || pro.prSnapEnabled === false) ? Math.round(clickBeat * 64) / 64 : snapBeat(clickBeat, false);
        sliceNoteAtBeat(tr, note, sBeat);
        return;
      }

      if (e.shiftKey) {
        if (pro.selectedNoteIds.has(note.id)) pro.selectedNoteIds.delete(note.id);
        else pro.selectedNoteIds.add(note.id);
        el.classList.toggle("is-selected", pro.selectedNoteIds.has(note.id));
      } else if (!pro.selectedNoteIds.has(note.id)) {
        pro.selectedNoteIds.clear();
        document.querySelectorAll(".pr-note.is-selected").forEach((x) => x.classList.remove("is-selected"));
        pro.selectedNoteIds.add(note.id);
        el.classList.add("is-selected");
      }

      const notes = ensureTrackNotes(tr);
      const movingNotes = notes.filter((n) => pro.selectedNoteIds.has(n.id));
      const origStates = movingNotes.map((n) => ({
        note: n,
        start: n.start,
        midi: n.midi,
        el: document.querySelector(`.pr-note[data-note-id="${n.id}"]`),
      }));

      el.setPointerCapture?.(e.pointerId);
      el.classList.add("is-dragging");
      const startX = e.clientX;
      const startY = e.clientY;
      const origStart = note.start;
      const origMidi = note.midi;
      let lastPreviewMidi = origMidi;
      let moved = false;

      const onMove = (ev) => {
        const curPx = pro.prPxPerBeat || 64;
        const curRowH = pro.prRowH || 18;
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!moved && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) {
          moved = true;
          pushPrUndo(tr);
        }
        if (!moved) return;

        const dBeatRaw = dx / curPx;
        const rawPrimaryStart = Math.max(0, Math.min(totalBeats - note.duration, origStart + dBeatRaw));
        const snappedPrimary = (ev.altKey || pro.prSnapEnabled === false)
          ? Math.round(rawPrimaryStart * 64) / 64
          : Math.max(0, Math.min(totalBeats - 0.125, snapBeat(rawPrimaryStart, false)));
        const deltaBeat = snappedPrimary - origStart;
        const dRow = Math.round(dy / curRowH);

        for (const item of origStates) {
          item.note.start = Math.max(0, Math.min(totalBeats - 0.125, Math.round((item.start + deltaBeat) * 64) / 64));
          item.note.midi = Math.max(PR_LOW_MIDI, Math.min(PR_HIGH_MIDI, item.midi - dRow));
          if (item.el) {
            item.el.style.left = `${item.note.start * curPx}px`;
            item.el.style.top = `${(PR_HIGH_MIDI - item.note.midi) * curRowH}px`;
            const lblEl = item.el.querySelector(".pr-note-label");
            if (lblEl) lblEl.textContent = (item.el.offsetWidth >= 26 && curRowH >= 13) ? midiToName(item.note.midi) : "";
          }
        }

        if (note.midi !== lastPreviewMidi) {
          lastPreviewMidi = note.midi;
          flashKeyEl(note.midi, 180);
          playTrackNote(tr, note.midi, 0.22, 0.78);
        }
      };

      const onUp = (ev) => {
        el.releasePointerCapture?.(ev.pointerId);
        el.removeEventListener("pointermove", onMove);
        el.removeEventListener("pointerup", onUp);
        el.removeEventListener("pointercancel", onUp);
        el.classList.remove("is-dragging");
        if (moved) {
          renderVelocityLane();
          updateTrackPreviewLabel(tr);
          app().saveDawStateToServer?.(true);
        } else {
          flashKeyEl(note.midi, 180);
          playTrackNote(tr, note.midi, 0.25, 0.78);
        }
      };
      el.addEventListener("pointermove", onMove);
      el.addEventListener("pointerup", onUp);
      el.addEventListener("pointercancel", onUp);
    });

    return el;
  }

  function bindPianoRollCanvas() {
    const wrap = $("pr-canvas-wrap");
    const sc = $("pr-scroll");
    const ruler = $("pr-ruler");
    if (!wrap) return;

    wrap.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.target.closest(".pr-note")) return;
      const tr = getSelectedTrack("midi");
      if (!tr) {
        app().showToast?.("Clique no ícone + MIDI na barra superior para criar uma faixa MIDI.", "info");
        return;
      }
      const rect = wrap.getBoundingClientRect();
      const pxPerBeat = pro.prPxPerBeat || 64;
      const rowH = pro.prRowH || 18;
      const x0 = e.clientX - rect.left;
      const y0 = e.clientY - rect.top;

      // Marquee Box Selection when in Select tool (or Shift+drag on empty canvas)
      if (pro.prTool === "select" || e.shiftKey) {
        e.preventDefault();
        const box = $("pr-marquee-box");
        const startX = x0;
        const startY = y0;
        const additive = e.shiftKey;
        const prevSelected = additive ? new Set(pro.selectedNoteIds) : new Set();
        if (!additive) {
          pro.selectedNoteIds.clear();
          document.querySelectorAll(".pr-note.is-selected").forEach((el) => el.classList.remove("is-selected"));
        }
        if (box) {
          box.classList.remove("hidden");
          box.style.left = `${startX}px`;
          box.style.top = `${startY}px`;
          box.style.width = "0px";
          box.style.height = "0px";
        }
        wrap.setPointerCapture?.(e.pointerId);
        const onMove = (ev) => {
          const curX = Math.max(0, ev.clientX - rect.left);
          const curY = Math.max(0, ev.clientY - rect.top);
          const minX = Math.min(startX, curX);
          const maxX = Math.max(startX, curX);
          const minY = Math.min(startY, curY);
          const maxY = Math.max(startY, curY);
          if (box) {
            box.style.left = `${minX}px`;
            box.style.top = `${minY}px`;
            box.style.width = `${maxX - minX}px`;
            box.style.height = `${maxY - minY}px`;
          }
          const minBeat = minX / pxPerBeat;
          const maxBeat = maxX / pxPerBeat;
          const maxMidi = PR_HIGH_MIDI - Math.floor(minY / rowH);
          const minMidi = PR_HIGH_MIDI - Math.floor(maxY / rowH);
          const nextSel = new Set(prevSelected);
          for (const n of ensureTrackNotes(tr)) {
            const nEnd = n.start + n.duration;
            if (nEnd >= minBeat && n.start <= maxBeat && n.midi >= minMidi && n.midi <= maxMidi) {
              nextSel.add(n.id);
            }
          }
          pro.selectedNoteIds = nextSel;
          document.querySelectorAll(".pr-note").forEach((nel) => {
            nel.classList.toggle("is-selected", pro.selectedNoteIds.has(nel.dataset.noteId));
          });
        };
        const onUp = (ev) => {
          wrap.releasePointerCapture?.(ev.pointerId);
          wrap.removeEventListener("pointermove", onMove);
          wrap.removeEventListener("pointerup", onUp);
          wrap.removeEventListener("pointercancel", onUp);
          if (box) box.classList.add("hidden");
          renderVelocityLane();
          if ($("pr-status-hint")) {
            $("pr-status-hint").textContent = `${ensureTrackNotes(tr).length} nota(s) • ${pro.selectedNoteIds.size} selecionada(s)`;
          }
        };
        wrap.addEventListener("pointermove", onMove);
        wrap.addEventListener("pointerup", onUp);
        wrap.addEventListener("pointercancel", onUp);
        return;
      }

      if (pro.prTool === "erase" || pro.prTool === "slice") return;

      const beatsPerBar = getTimeSigBeats();
      const totalBeats = Math.max(1, Number(tr.bars || 1)) * beatsPerBar;
      const rawBeat = Math.max(0, x0 / pxPerBeat);
      const startBeat = Math.max(0, Math.min(totalBeats - 0.125, e.altKey || pro.prSnapEnabled === false ? Math.round(rawBeat * 64) / 64 : snapBeat(rawBeat, false)));
      const rowIdx = Math.floor(y0 / rowH);
      const midi = Math.max(PR_LOW_MIDI, Math.min(PR_HIGH_MIDI, PR_HIGH_MIDI - rowIdx));
      const dur = Math.max(0.125, Math.min(totalBeats - startBeat, pro.lastNoteDur || 0.5));

      pushPrUndo(tr);
      const note = { id: makeNoteId(), midi, start: startBeat, duration: dur, velocity: 0.85 };
      const notes = ensureTrackNotes(tr);
      notes.push(note);
      pro.selectedNoteIds.clear();
      pro.selectedNoteIds.add(note.id);
      document.querySelectorAll(".pr-note.is-selected").forEach((el) => el.classList.remove("is-selected"));
      const noteEl = createNoteElement(note, tr, totalBeats);
      noteEl.classList.add("is-new");
      $("pr-notes-layer")?.appendChild(noteEl);
      flashKeyEl(midi, 220);
      playTrackNote(tr, midi, Math.min(0.6, dur * (60 / getBpm()) + 0.1), 0.85);
      updateTrackPreviewLabel(tr);
      renderVelocityLane();
      if ($("pr-status-hint")) $("pr-status-hint").textContent = `${notes.length} nota(s) • ${midiToName(midi)} em ${(startBeat + 1).toFixed(2)}`;
      app().saveDawStateToServer?.(true);
    });

    // Horizontal ruler sync & Velocity Lane horizontal sync
    sc?.addEventListener("scroll", () => {
      if (ruler) ruler.style.transform = `translateX(${-sc.scrollLeft}px)`;
      renderVelocityLane();
    });

    // Smooth Ctrl+Wheel horizontal zoom (anchored on mouse beat) + Alt/Ctrl+Shift vertical zoom
    sc?.addEventListener("wheel", (e) => {
      if (e.ctrlKey && !e.shiftKey) {
        e.preventDefault();
        const rect = sc.getBoundingClientRect();
        const cursorXInCanvas = Math.max(0, e.clientX - rect.left - 56);
        const oldPx = pro.prPxPerBeat || 64;
        const anchorBeat = (sc.scrollLeft + cursorXInCanvas) / oldPx;
        const factor = e.deltaY < 0 ? 1 / 0.85 : 0.85;
        setPrZoom(oldPx * factor, anchorBeat, cursorXInCanvas);
      } else if (e.altKey || (e.ctrlKey && e.shiftKey)) {
        e.preventDefault();
        setPrRowHeight(pro.prRowH + (e.deltaY < 0 ? 2 : -2));
      }
    }, { passive: false });

    // Ruler scrub to seek DAW playhead
    if (ruler) {
      let scrubbing = null;
      const seekFromClientX = (clientX) => {
        const scRect = sc?.getBoundingClientRect();
        const leftEdge = scRect ? scRect.left + 56 : ruler.getBoundingClientRect().left;
        const pxPerBeat = pro.prPxPerBeat || 64;
        const scrollX = sc?.scrollLeft || 0;
        const beat = Math.max(0, (clientX - leftEdge + scrollX) / pxPerBeat);
        const tr = getSelectedTrack("midi");
        const offSec = Math.max(0, Number(tr?.offset || 0));
        const sec = offSec + beat * (60 / getBpm());
        app().seekMixerTo?.(sec);
      };
      ruler.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        scrubbing = { id: e.pointerId };
        ruler.setPointerCapture?.(e.pointerId);
        seekFromClientX(e.clientX);
      });
      ruler.addEventListener("pointermove", (e) => {
        if (!scrubbing || e.pointerId !== scrubbing.id) return;
        seekFromClientX(e.clientX);
      });
      const endScrub = (e) => {
        if (!scrubbing || (e && e.pointerId !== scrubbing.id)) return;
        scrubbing = null;
      };
      ruler.addEventListener("pointerup", endScrub);
      ruler.addEventListener("pointercancel", endScrub);
    }

    // Velocity lane pointer editing
    const velCanvas = $("pr-vel-canvas");
    if (velCanvas) {
      let vDrag = null;
      const applyVelAt = (ev) => {
        const tr = getSelectedTrack("midi");
        if (!tr) return;
        const notes = ensureTrackNotes(tr);
        if (!notes.length) return;
        const rect = velCanvas.getBoundingClientRect();
        const pxPerBeat = pro.prPxPerBeat || 64;
        const scrollX = sc?.scrollLeft || 0;
        const beat = Math.max(0, (ev.clientX - rect.left + scrollX) / pxPerBeat);
        const vel = Math.max(0.05, Math.min(1, 1 - (ev.clientY - rect.top) / Math.max(20, rect.height)));
        let target = null;
        let bestDist = Infinity;
        for (const n of notes) {
          const mid = n.start + n.duration * 0.5;
          const d = Math.abs(beat - mid);
          if (d < bestDist && (beat >= n.start - 0.25 && beat <= n.start + n.duration + 0.25 || d < 16 / pxPerBeat)) {
            bestDist = d;
            target = n;
          }
        }
        if (target) {
          const targets = pro.selectedNoteIds.has(target.id)
            ? notes.filter((n) => pro.selectedNoteIds.has(n.id))
            : [target];
          for (const tNote of targets) {
            tNote.velocity = Math.round(vel * 100) / 100;
            const nel = document.querySelector(`.pr-note[data-note-id="${tNote.id}"]`);
            if (nel) nel.style.opacity = String(0.65 + tNote.velocity * 0.35);
          }
          renderVelocityLane();
        }
      };
      velCanvas.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        const tr = getSelectedTrack("midi");
        if (tr) pushPrUndo(tr);
        vDrag = { id: e.pointerId };
        velCanvas.setPointerCapture?.(e.pointerId);
        applyVelAt(e);
      });
      velCanvas.addEventListener("pointermove", (e) => {
        if (!vDrag || e.pointerId !== vDrag.id) return;
        applyVelAt(e);
      });
      const endV = (e) => {
        if (!vDrag || (e && e.pointerId !== vDrag.id)) return;
        vDrag = null;
        app().saveDawStateToServer?.(true);
      };
      velCanvas.addEventListener("pointerup", endV);
      velCanvas.addEventListener("pointercancel", endV);
    }
  }

  /* ==================== QUANTIZER, CLIPBOARD & NOTE TRANSFORMS ==================== */
  function quantizeSelectedOrAll() {
    const tr = getSelectedTrack("midi");
    if (!tr) { app().showToast?.("Abra uma faixa MIDI para quantizar.", "info"); return; }
    const notes = ensureTrackNotes(tr);
    if (!notes.length) { app().showToast?.("Nenhuma nota para quantizar.", "info"); return; }
    pushPrUndo(tr);
    const div = pro.quantizeDiv > 0 ? pro.quantizeDiv : 0.25;
    const strength = Math.max(0.1, Math.min(1.0, pro.quantizeStrength || 1.0));
    const totalBeats = Math.max(1, Number(tr.bars || 1)) * getTimeSigBeats();
    const targetNotes = pro.selectedNoteIds.size
      ? notes.filter((n) => pro.selectedNoteIds.has(n.id))
      : notes;
    let count = 0;
    for (const n of targetNotes) {
      const snapped = Math.round(n.start / div) * div;
      const next = Math.max(0, Math.min(totalBeats - 0.125, n.start + (snapped - n.start) * strength));
      if (Math.abs(next - n.start) > 0.001) {
        n.start = Math.round(next * 10000) / 10000;
        count++;
      }
    }
    renderPianoRoll();
    updateTrackPreviewLabel(tr);
    app().saveDawStateToServer?.(true);
    const label = div === 1 ? "1/4" : div === 0.5 ? "1/8" : div === 0.25 ? "1/16" : div === 0.125 ? "1/32" : "1/8T";
    app().showToast?.(`${count || targetNotes.length} nota(s) quantizada(s) para ${label} (${Math.round(strength * 100)}%)!`);
  }

  function selectAllNotes() {
    const tr = getSelectedTrack("midi");
    if (!tr) return;
    pro.selectedNoteIds = new Set(ensureTrackNotes(tr).map((n) => n.id));
    document.querySelectorAll(".pr-note").forEach((el) => el.classList.add("is-selected"));
    renderVelocityLane();
  }

  function copySelectedNotes(silent = false) {
    const tr = getSelectedTrack("midi");
    if (!tr) return false;
    const notes = ensureTrackNotes(tr);
    const sel = pro.selectedNoteIds.size ? notes.filter((n) => pro.selectedNoteIds.has(n.id)) : [];
    if (!sel.length) {
      if (!silent) app().showToast?.("Selecione notas para copiar.", "info");
      return false;
    }
    const minStart = Math.min(...sel.map((n) => n.start));
    pro.prClipboard = sel.map((n) => ({
      midi: n.midi,
      offset: Math.round((n.start - minStart) * 10000) / 10000,
      duration: n.duration,
      velocity: n.velocity ?? 0.85,
    }));
    if (!silent) app().showToast?.(`${sel.length} nota(s) copiada(s)!`, "info");
    return true;
  }

  function cutSelectedNotes() {
    const tr = getSelectedTrack("midi");
    if (!tr || !pro.selectedNoteIds.size) return;
    if (!copySelectedNotes(true)) return;
    pushPrUndo(tr);
    const notes = ensureTrackNotes(tr);
    tr.notes = notes.filter((n) => !pro.selectedNoteIds.has(n.id));
    pro.selectedNoteIds.clear();
    renderPianoRoll();
    updateTrackPreviewLabel(tr);
    app().saveDawStateToServer?.(true);
    app().showToast?.(`${pro.prClipboard.length} nota(s) recortada(s).`, "info");
  }

  function pasteNotesAtPlayhead() {
    const tr = getSelectedTrack("midi");
    if (!tr || !pro.prClipboard.length) {
      app().showToast?.("Nada copiado para colar no Piano Roll.", "info");
      return;
    }
    pushPrUndo(tr);
    const bpm = getBpm();
    const curSec = Number(app().getCurrentMixerTime?.() || app().state?.mixer?.currentTime || 0);
    const localSec = Math.max(0, curSec - Math.max(0, Number(tr.offset || 0)));
    const rawBeat = localSec / (60 / bpm);
    const anchorBeat = pro.prSnapEnabled === false ? Math.round(rawBeat * 64) / 64 : snapBeat(rawBeat, false);
    const totalBeats = Math.max(1, Number(tr.bars || 1)) * getTimeSigBeats();
    const notes = ensureTrackNotes(tr);
    const newIds = new Set();
    for (const item of pro.prClipboard) {
      const start = Math.max(0, Math.min(totalBeats - 0.125, Math.round((anchorBeat + item.offset) * 10000) / 10000));
      const copy = {
        id: makeNoteId(),
        midi: item.midi,
        start,
        duration: item.duration,
        velocity: item.velocity,
      };
      notes.push(copy);
      newIds.add(copy.id);
    }
    pro.selectedNoteIds = newIds;
    renderPianoRoll();
    updateTrackPreviewLabel(tr);
    app().saveDawStateToServer?.(true);
    app().showToast?.(`${newIds.size} nota(s) colada(s) no compasso ${(anchorBeat / getTimeSigBeats() + 1).toFixed(2)}!`);
  }

  function deleteSelectedNotes() {
    const tr = getSelectedTrack("midi");
    if (!tr || !pro.selectedNoteIds.size) return;
    pushPrUndo(tr);
    const notes = ensureTrackNotes(tr);
    tr.notes = notes.filter((n) => !pro.selectedNoteIds.has(n.id));
    pro.selectedNoteIds.clear();
    renderPianoRoll();
    updateTrackPreviewLabel(tr);
    app().saveDawStateToServer?.(true);
  }

  function duplicateSelectedNotes() {
    const tr = getSelectedTrack("midi");
    if (!tr || !pro.selectedNoteIds.size) return;
    const notes = ensureTrackNotes(tr);
    const sel = notes.filter((n) => pro.selectedNoteIds.has(n.id));
    if (!sel.length) return;
    pushPrUndo(tr);
    const totalBeats = Math.max(1, Number(tr.bars || 1)) * getTimeSigBeats();
    const minS = Math.min(...sel.map((n) => n.start));
    const maxE = Math.max(...sel.map((n) => n.start + n.duration));
    const shift = Math.max(pro.quantizeDiv || 0.25, maxE - minS);
    const newIds = new Set();
    for (const n of sel) {
      const ns = Math.min(totalBeats - 0.125, n.start + shift);
      const copy = { id: makeNoteId(), midi: n.midi, start: Math.round(ns * 10000) / 10000, duration: n.duration, velocity: n.velocity };
      notes.push(copy);
      newIds.add(copy.id);
    }
    pro.selectedNoteIds = newIds;
    renderPianoRoll();
    updateTrackPreviewLabel(tr);
    app().saveDawStateToServer?.(true);
  }

  function transposeSelectedNotes(deltaSemi) {
    const tr = getSelectedTrack("midi");
    if (!tr || !pro.selectedNoteIds.size) return;
    pushPrUndo(tr);
    const notes = ensureTrackNotes(tr);
    let lastMidi = null;
    for (const n of notes) {
      if (pro.selectedNoteIds.has(n.id)) {
        n.midi = Math.max(PR_LOW_MIDI, Math.min(PR_HIGH_MIDI, n.midi + deltaSemi));
        lastMidi = n.midi;
      }
    }
    if (lastMidi !== null) {
      flashKeyEl(lastMidi, 180);
      playTrackNote(tr, lastMidi, 0.22, 0.75);
    }
    renderPianoRoll();
    updateTrackPreviewLabel(tr);
    app().saveDawStateToServer?.(true);
  }

  function nudgeSelectedNotes(deltaBeat) {
    const tr = getSelectedTrack("midi");
    if (!tr || !pro.selectedNoteIds.size) return;
    pushPrUndo(tr);
    const totalBeats = Math.max(1, Number(tr.bars || 1)) * getTimeSigBeats();
    for (const n of ensureTrackNotes(tr)) {
      if (pro.selectedNoteIds.has(n.id)) {
        n.start = Math.max(0, Math.min(totalBeats - 0.125, Math.round((n.start + deltaBeat) * 64) / 64));
      }
    }
    renderPianoRoll();
    updateTrackPreviewLabel(tr);
    app().saveDawStateToServer?.(true);
  }

  function scaleNoteLengths(factor) {
    const tr = getSelectedTrack("midi");
    if (!tr) return;
    const notes = ensureTrackNotes(tr);
    const targets = pro.selectedNoteIds.size ? notes.filter((n) => pro.selectedNoteIds.has(n.id)) : notes;
    if (!targets.length) return;
    pushPrUndo(tr);
    const totalBeats = Math.max(1, Number(tr.bars || 1)) * getTimeSigBeats();
    for (const n of targets) {
      n.duration = Math.max(0.0625, Math.min(totalBeats - n.start, Math.round(n.duration * factor * 64) / 64));
    }
    renderPianoRoll();
    updateTrackPreviewLabel(tr);
    app().saveDawStateToServer?.(true);
  }

  function legatoSelectedNotes() {
    const tr = getSelectedTrack("midi");
    if (!tr) return;
    const notes = ensureTrackNotes(tr);
    const targets = (pro.selectedNoteIds.size ? notes.filter((n) => pro.selectedNoteIds.has(n.id)) : notes)
      .slice()
      .sort((a, b) => a.start - b.start);
    if (targets.length < 2) return;
    pushPrUndo(tr);
    for (let i = 0; i < targets.length - 1; i++) {
      let nextStart = null;
      for (let j = i + 1; j < targets.length; j++) {
        if (targets[j].start > targets[i].start + 0.01) { nextStart = targets[j].start; break; }
      }
      if (nextStart !== null) {
        targets[i].duration = Math.max(0.0625, Math.round((nextStart - targets[i].start) * 64) / 64);
      }
    }
    renderPianoRoll();
    updateTrackPreviewLabel(tr);
    app().saveDawStateToServer?.(true);
    app().showToast?.("Legato aplicado!");
  }

  function humanizeSelectedNotes() {
    const tr = getSelectedTrack("midi");
    if (!tr) return;
    const notes = ensureTrackNotes(tr);
    const targets = pro.selectedNoteIds.size ? notes.filter((n) => pro.selectedNoteIds.has(n.id)) : notes;
    if (!targets.length) return;
    pushPrUndo(tr);
    const totalBeats = Math.max(1, Number(tr.bars || 1)) * getTimeSigBeats();
    for (const n of targets) {
      const jitterBeat = (Math.random() - 0.5) * 0.04;
      const jitterVel = (Math.random() - 0.5) * 0.16;
      n.start = Math.max(0, Math.min(totalBeats - 0.125, Math.round((n.start + jitterBeat) * 1000) / 1000));
      n.velocity = Math.max(0.25, Math.min(1, Math.round(((n.velocity ?? 0.85) + jitterVel) * 100) / 100));
    }
    renderPianoRoll();
    updateTrackPreviewLabel(tr);
    app().saveDawStateToServer?.(true);
    app().showToast?.("Humanização de timing e velocity aplicada!");
  }

  function togglePcMidi() {
    pro.pcMidiEnabled = !pro.pcMidiEnabled;
    const btn = $("btn-pr-pc-keys");
    if (btn) {
      btn.classList.toggle("is-active", pro.pcMidiEnabled);
      btn.setAttribute("aria-pressed", String(pro.pcMidiEnabled));
    }
    app().showToast?.(pro.pcMidiEnabled ? "Teclado PC → Piano ativado (A–K). Alt+K para desligar." : "Teclado PC → Piano desligado (atalhos DAW livres).", "info");
  }

  function recordLiveMidiNote(midi, velocity = 0.85) {
    const tr = getSelectedTrack("midi");
    const st = app().state;
    const isRec = Boolean(st?.mixer?.recording || pro.prMidiRec);
    if (!tr || !isRec || !st?.mixer?.playing) return;
    const beatSec = 60 / getBpm();
    const totalBeats = 128 * getTimeSigBeats();
    const latSec = Number(pro.midiConfig?.latency_ms || 0) / 1000;
    const localSec = Math.max(0, Number(st.mixer.currentTime || 0) - Number(tr.offset || 0) + latSec);
    let b = Math.max(0, Math.min(totalBeats - 0.125, localSec / beatSec));
    if (pro.prSnapEnabled !== false && pro.autoQuantize && pro.quantizeDiv > 0) b = snapBeat(b, false);
    const note = {
      id: makeNoteId(),
      midi,
      start: Math.round(b * 64) / 64,
      duration: Math.max(0.25, pro.quantizeDiv || 0.25),
      velocity,
    };
    const notes = ensureTrackNotes(tr);
    notes.push(note);
    updateTrackPreviewLabel(tr);
    // Append single DOM node for instant 0-lag chord recording!
    const layer = $("pr-notes-layer");
    if (layer && !$("dock-pane-pianoroll")?.classList.contains("hidden")) {
      const nel = createNoteElement(note, tr, totalBeats);
      nel.classList.add("is-new");
      layer.appendChild(nel);
    }
  }

  /* ==================== ENHANCED DRUM SEQUENCER (16/32 + ACCENTS) ==================== */
  function renderDrumGrid() {
    const grid = $("drum-grid");
    if (!grid) return;
    const tr = getSelectedTrack("drums");
    const stepsCount = pro.drumStepsCount === 32 ? 32 : 16;
    if (tr) {
      if (!tr.pattern) tr.pattern = clonePattern(DRUM_PRESETS.pop, stepsCount);
      // resize smoothly if user changed 16 <-> 32
      DRUM_ROWS.forEach((r) => {
        const cur = Array.isArray(tr.pattern[r.key]) ? tr.pattern[r.key] : [];
        if (cur.length !== stepsCount) {
          const next = Array(stepsCount).fill(0);
          for (let i = 0; i < stepsCount; i++) next[i] = cur.length ? Number(cur[i % cur.length] || 0) : 0;
          tr.pattern[r.key] = next;
        }
      });
    }
    const pat = tr?.pattern || clonePattern(DRUM_PRESETS.pop, stepsCount);
    grid.innerHTML = "";
    for (const r of DRUM_ROWS) {
      const row = document.createElement("div");
      row.className = "drum-row";
      const lbl = document.createElement("span");
      lbl.className = "drum-lbl";
      lbl.textContent = r.label;
      lbl.title = `Clique para ouvir ${r.label}`;
      lbl.addEventListener("click", () => playDrumHit(getCtx(), r.key, null, 1.0));
      row.appendChild(lbl);

      const arr = pat[r.key] || Array(stepsCount).fill(0);
      for (let s = 0; s < stepsCount; s++) {
        const val = Number(arr[s] || 0);
        const b = document.createElement("button");
        b.type = "button";
        b.dataset.row = r.key;
        b.dataset.step = String(s);
        b.className = `drum-step${s % 4 === 0 ? " beat-start" : ""}${val > 0 ? " active" : ""}${val >= 2 ? " is-accent" : ""}`;
        b.title = `Step ${s + 1} • Clique liga/desliga • Shift+clique = acento`;
        b.addEventListener("click", (e) => {
          if (!tr) { app().showToast?.("Clique em + Bateria na barra superior primeiro.", "info"); return; }
          const curVal = Number(tr.pattern[r.key][s] || 0);
          const nextVal = e.shiftKey ? (curVal === 2 ? 0 : 2) : (curVal > 0 ? 0 : 1);
          tr.pattern[r.key][s] = nextVal;
          b.classList.toggle("active", nextVal > 0);
          b.classList.toggle("is-accent", nextVal >= 2);
          if (nextVal > 0) playDrumHit(getCtx(), r.key, null, nextVal >= 2 ? 1.3 : 0.95);
          updateTrackPreviewLabel(tr);
          app().saveDawStateToServer?.(true);
        });
        b.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          if (!tr) return;
          tr.pattern[r.key][s] = 0;
          b.classList.remove("active", "is-accent");
          updateTrackPreviewLabel(tr);
          app().saveDawStateToServer?.(true);
        });
        row.appendChild(b);
      }
      grid.appendChild(row);
    }
  }

  /* ==================== VSTi HELPERS & BOUNCE DRUMS / MIDI TO AUDIO TRACK (WITH OFFSET) ==================== */
  function populateVstiSelects() {
    const plugins = app().getVstPlugins ? app().getVstPlugins() : (app().state?.vstPlugins || []);
    [
      ["pr-vsti-select", "Synth Interno"],
      ["drum-vsti-select", "808 Interno"],
    ].forEach(([selId, defLabel]) => {
      const sel = $(selId);
      if (!sel) return;
      const cur = sel.value;
      sel.innerHTML = `<option value="">${defLabel}</option>`;
      plugins.forEach((p) => {
        const opt = document.createElement("option");
        opt.value = p.path;
        opt.textContent = p.status === "quarantined"
          ? `${p.name} [Quarentena]`
          : p.arch === "x86"
            ? `${p.name} [x86 incompatível]`
            : p.name;
        if (p.arch === "x86" || p.status === "quarantined") opt.disabled = true;
        sel.appendChild(opt);
      });
      if (cur && [...sel.options].some((o) => o.value === cur)) sel.value = cur;
      sel.disabled = isWebMode();
    });
  }

  async function openVstiGui(selectId) {
    if (isWebMode()) {
      app().showToast?.("Plugins VST3 nativos estão disponíveis apenas no app para PC.", "info");
      return;
    }
    const sel = $(selectId);
    const p = sel?.value;
    if (!p) { app().showToast?.("Selecione um plugin VSTi (.vst3) na lista ao lado primeiro.", "info"); return; }
    const tr = getSelectedTrack(selectId === "drum-vsti-select" ? "drums" : "midi");
    const tk = tr?.vstStateKey || tr?.key || "";
    try {
      app().showToast?.("Abrindo interface nativa do VSTi... Feche a janela do plugin para aplicar.", "info");
      const data = await app().apiJson("/api/daw/vst/open-editor", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: p, track_key: tk }),
      });
      invalidateVstCaches(p);
      app().invalidateVstCachesFor?.(p);
      if (data?.warning === "silence_detected") {
        app().showToast?.(`VSTi ${data.name} carregado, mas sem áudio detectado (verifique preset/samples).`, "warning");
      } else {
        app().showToast?.(`VSTi ${data.name} fechado e pronto para renderizar!`);
      }
    } catch (err) {
      if (err?.quarantined || err?.status === 422) app().scanVstPlugins?.(false, false);
      app().showToast?.(err.message || "Falha ao abrir interface VSTi.", "error");
    }
  }

  async function renderSelectedVirtualToWav(kind) {
    const tr = getSelectedTrack(kind);
    if (!tr || !app().state?.mixer?.folder) { app().showToast?.("Selecione uma faixa primeiro.", "info"); return; }
    const loopSel = $(kind === "drums" ? "drum-bounce-loops" : "midi-bounce-loops");
    const vstiSel = $(kind === "drums" ? "drum-vsti-select" : "pr-vsti-select");
    const vstiPath = tr.vstiPath || vstiSel?.value || "";
    const loopMode = loopSel?.value || "4";
    const bpm = getBpm();
    const beatSec = 60 / bpm;
    const stepSec = beatSec / 4;
    const stepsCount = kind === "drums"
      ? (Object.values(tr.pattern || {})[0]?.length || 16)
      : (Math.max(1, Number(tr.bars || 1)) * getTimeSigBeats() * 4);
    const oneLoopSec = stepsCount * stepSec;

    let loopCount = Number(loopMode);
    if (loopMode === "full" || !Number.isFinite(loopCount) || loopCount < 1) {
      const songDur = Math.max(oneLoopSec, Number(app().getMasterDuration?.() || oneLoopSec * 4));
      loopCount = Math.max(1, Math.min(64, Math.ceil(songDur / oneLoopSec)));
    }
    const targetOffset = Math.max(0, Number(tr.offset || 0)) > 0.01
      ? Number(tr.offset || 0)
      : Math.max(0, Number(app().getCurrentMixerTime?.() || 0));

    const btn = $(kind === "drums" ? "btn-drum-render" : "btn-midi-render");
    if (btn) btn.disabled = true;
    try {
      // Real VSTi rendering on PC via pedalboard!
      if (vstiPath && !isWebMode()) {
        const tk = tr.vstStateKey || tr.key || "";
        const payload = {
          folder: app().state.mixer.folder,
          plugin_path: vstiPath,
          track_key: tk,
          params: (tr.vstParams && typeof tr.vstParams === "object") ? tr.vstParams : {},
          bpm,
          bars: Math.max(1, Number(tr.bars || 1)),
          loop_count: loopCount,
          label: `${tr.label} (VSTi)`,
          offset: targetOffset,
          sample_rate: Math.min(48000, pro.projectConfig.sample_rate || 44100),
          notes: kind === "midi" ? ensureTrackNotes(tr) : null,
          drum_pattern: kind === "drums" ? (tr.pattern || {}) : null,
          drum_steps: stepsCount,
          drum_map: pro.midiConfig?.drum_map || "gm",
          swing: Number(tr.swing || 0),
        };
        app().showToast?.("Renderizando com plugin VSTi real...", "info");
        const data = await app().apiJson("/api/daw/vst/render-midi", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
        });
        await app().loadLibrary?.();
        if (data.stems) app().openMixer?.(data.stems);
        if (data?.warning === "silence_detected") {
          app().showToast?.("Aviso: VSTi renderizou silêncio (verifique preset, samples ou oitava).", "warning");
        } else {
          app().showToast?.(`"${data.track?.label || tr.label}" renderizada via VSTi e jogada na timeline!`);
        }
        return;
      }

      const dur = Math.min(360, oneLoopSec * loopCount + 0.6);
      const sr = Math.min(48000, pro.projectConfig.sample_rate || 44100);
      const off = new OfflineAudioContext(2, Math.ceil(sr * dur), sr);

      if (kind === "midi") {
        const notes = ensureTrackNotes(tr);
        if (!notes.length) { app().showToast?.("Crie pelo menos uma nota antes de jogar na faixa.", "info"); return; }
        const totalBeats = Math.max(1, Number(tr.bars || 1)) * getTimeSigBeats();
        for (let lp = 0; lp < loopCount; lp++) {
          const baseT = lp * totalBeats * beatSec;
          for (const n of notes) {
            const t0 = baseT + Number(n.start || 0) * beatSec;
            if (t0 >= dur) continue;
            const vel = Math.max(0.05, Math.min(1, Number(n.velocity ?? 0.85)));
            playSynthNote(off, n.midi, tr.instrument || "piano", t0, Math.max(0.08, Number(n.duration || 0.25) * beatSec), 0.42 * vel);
          }
        }
      } else {
        const swing = Math.max(0, Math.min(0.45, Number(tr.swing || 0)));
        for (let lp = 0; lp < loopCount; lp++) {
          const baseT = lp * oneLoopSec;
          for (let s = 0; s < stepsCount; s++) {
            const t0 = baseT + s * stepSec + (s % 2 === 1 ? swing * stepSec : 0);
            if (t0 >= dur) continue;
            DRUM_ROWS.forEach((r) => {
              const val = Number(tr.pattern?.[r.key]?.[s] || 0);
              if (val > 0) playDrumHit(off, r.key, t0, val >= 2 ? 1.32 : 0.92);
            });
          }
        }
      }

      const wav = encodeAudioBufferToWavBlob(await off.startRendering());
      const fd = new FormData();
      fd.append("folder", app().state.mixer.folder);
      fd.append("label", `${tr.label} (Áudio)`);
      fd.append("offset", targetOffset.toFixed(3));
      fd.append("file", wav, `${tr.label.replace(/\s+/g, "_")}_${bpm}bpm.wav`);
      const res = await fetch("/api/daw/track/upload", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Falha ao renderizar WAV.");
      await app().loadLibrary?.();
      if (data.stems) app().openMixer?.(data.stems);
      app().showToast?.(`"${tr.label} (Áudio)" adicionada na timeline (${loopCount}x) — arraste a onda para alinhar!`);
    } catch (err) {
      app().showToast?.(err.message || "Erro ao jogar faixa na timeline.", "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  /* ==================== REAL AUDIO / ASIO DRIVER SETTINGS ==================== */
  function fillSelect(el, items, current, fallbackLabel) {
    if (!el) return;
    el.innerHTML = "";
    const def = document.createElement("option");
    def.value = ""; def.textContent = fallbackLabel;
    el.appendChild(def);
    items.forEach((name) => {
      const o = document.createElement("option");
      o.value = name; o.textContent = name;
      el.appendChild(o);
    });
    if (current && [...el.options].some((o) => o.value === current)) el.value = current;
  }

  async function resolveMediaDeviceId(kind, label) {
    if (!label || !navigator.mediaDevices?.enumerateDevices) return "";
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      const target = String(label).trim().toLowerCase();
      const candidates = devs.filter((d) => d.kind === kind && d.deviceId);
      const exact = candidates.find((d) => (d.label || "").trim().toLowerCase() === target);
      if (exact) return exact.deviceId;
      const partial = candidates.find((d) => {
        const dl = (d.label || "").trim().toLowerCase();
        return dl && (dl.includes(target) || target.includes(dl));
      });
      return partial ? partial.deviceId : "";
    } catch {
      return "";
    }
  }

  async function applyAudioOutputDevice(outputLabel = null, notify = false) {
    const label = outputLabel !== null
      ? String(outputLabel || "")
      : String(pro.audioSettings?.audio_output || "");
    const targetId = label ? await resolveMediaDeviceId("audiooutput", label) : "";
    const sinkId = targetId || "";
    let applied = false;
    try {
      const ctx = app().state?.mixer?.audioCtx || pro.ctx;
      if (ctx && typeof ctx.setSinkId === "function") {
        await ctx.setSinkId(sinkId);
        applied = true;
      }
    } catch {}
    try {
      const tracks = app().state?.mixer?.tracks || [];
      for (const t of tracks) {
        if (t?.audio && typeof t.audio.setSinkId === "function") {
          await t.audio.setSinkId(sinkId).catch(() => {});
          applied = true;
        }
      }
    } catch {}
    if (notify) {
      app().showToast?.(
        applied
          ? (label ? `Saída alterada para: ${label}` : "Saída restaurada para: Padrão do sistema")
          : (label ? `Saída salva: ${label} (será aplicada ao tocar áudio)` : "Saída salva: Padrão do sistema"),
        "info",
      );
    }
    return applied;
  }

  async function getPreferredAudioInputConstraint() {
    const label = String(pro.audioSettings?.audio_input || "").trim();
    if (!label) return {};
    const id = await resolveMediaDeviceId("audioinput", label);
    if (!id) return {};
    return { deviceId: { ideal: id } };
  }

  function _syncAudioSettingSelects(s) {
    [
      ["settings-audio-driver", "settings-asio-driver", "settings-audio-in", "settings-audio-out", "settings-sample-rate", "settings-buffer-size"],
      ["proj-cfg-driver", "proj-cfg-asio", "proj-cfg-audio-in", "proj-cfg-audio-out", "proj-cfg-sr", "proj-cfg-buffer"],
    ].forEach(([drvId, asioId, inId, outId, srId, bsId]) => {
      if ($(drvId) && s.audio_driver) $(drvId).value = s.audio_driver;
      if ($(asioId) && s.asio_driver !== undefined && [...$(asioId).options].some((o) => o.value === s.asio_driver)) $(asioId).value = s.asio_driver;
      if ($(inId) && s.audio_input !== undefined) {
        if (s.audio_input && ![...$(inId).options].some((o) => o.value === s.audio_input)) {
          const o = document.createElement("option"); o.value = s.audio_input; o.textContent = s.audio_input; $(inId).appendChild(o);
        }
        $(inId).value = s.audio_input || "";
      }
      if ($(outId) && s.audio_output !== undefined) {
        if (s.audio_output && ![...$(outId).options].some((o) => o.value === s.audio_output)) {
          const o = document.createElement("option"); o.value = s.audio_output; o.textContent = s.audio_output; $(outId).appendChild(o);
        }
        $(outId).value = s.audio_output || "";
      }
      if ($(srId) && s.sample_rate) $(srId).value = String(s.sample_rate);
      if ($(bsId) && s.buffer_size) $(bsId).value = String(s.buffer_size);
    });
  }

  async function loadAudioDevices(refresh = false) {
    try {
      const d = await app().apiJson(`/api/audio/devices${refresh ? "?refresh=true" : ""}`);
      let localBackup = {};
      try { localBackup = JSON.parse(localStorage.getItem("musique_audio_settings_v1") || "{}"); } catch {}
      const s = Object.assign({}, localBackup, d.settings || {});
      pro.audioSettings = s;
      const asioList = Array.isArray(d.asio_drivers) ? d.asio_drivers : [];
      const hwList = Array.isArray(d.hardware_devices) ? d.hardware_devices : [];
      let inputs = [...hwList];
      let outputs = [...hwList];
      if (navigator.mediaDevices?.enumerateDevices) {
        try {
          const devs = await navigator.mediaDevices.enumerateDevices();
          devs.forEach((dev) => {
            if (!dev.label) return;
            if (dev.kind === "audioinput" && !inputs.includes(dev.label)) inputs.push(dev.label);
            if (dev.kind === "audiooutput" && !outputs.includes(dev.label)) outputs.push(dev.label);
          });
        } catch {}
      }
      // Ensure saved device stays selectable even if currently unplugged
      if (s.audio_input && !inputs.includes(s.audio_input)) inputs.unshift(s.audio_input);
      if (s.audio_output && !outputs.includes(s.audio_output)) outputs.unshift(s.audio_output);

      [
        ["settings-audio-driver", "settings-asio-driver", "settings-audio-in", "settings-audio-out", "settings-sample-rate", "settings-buffer-size"],
        ["proj-cfg-driver", "proj-cfg-asio", "proj-cfg-audio-in", "proj-cfg-audio-out", "proj-cfg-sr", "proj-cfg-buffer"],
      ].forEach(([drvId, asioId, inId, outId, srId, bsId]) => {
        if ($(drvId)) $(drvId).value = s.audio_driver || "WASAPI";
        fillSelect($(asioId), asioList, s.asio_driver || "", asioList.length ? "Selecionar driver ASIO..." : "Nenhum driver ASIO encontrado");
        fillSelect($(inId), inputs, s.audio_input || "", "Padrão do sistema");
        fillSelect($(outId), outputs, s.audio_output || "", "Padrão do sistema");
        if ($(srId)) $(srId).value = String(s.sample_rate || 48000);
        if ($(bsId)) $(bsId).value = String(s.buffer_size || 256);
      });

      pro.projectConfig.sample_rate = Number(s.sample_rate || 48000);
      updateLcd();
      if (s.audio_output) applyAudioOutputDevice(s.audio_output, false);
      if ($("settings-asio-status")) {
        $("settings-asio-status").textContent = asioList.length
          ? `${asioList.length} driver(s) ASIO detectado(s): ${asioList.join(", ")}`
          : "Nenhum driver ASIO no Registro do Windows — usando WASAPI/DirectSound.";
      }
      if (refresh) app().showToast?.(`Drivers atualizados (${asioList.length} ASIO • ${inputs.length} ent. • ${outputs.length} saí.).`);
    } catch {}
  }

  async function saveAudioSettings(prefix = "settings", silent = false) {
    const isProj = prefix === "proj-cfg";
    const prevOut = String(pro.audioSettings?.audio_output || "");
    const payload = {
      audio_driver: $(isProj ? "proj-cfg-driver" : "settings-audio-driver")?.value || "WASAPI",
      asio_driver: $(isProj ? "proj-cfg-asio" : "settings-asio-driver")?.value || "",
      audio_input: $(isProj ? "proj-cfg-audio-in" : "settings-audio-in")?.value || "",
      audio_output: $(isProj ? "proj-cfg-audio-out" : "settings-audio-out")?.value || "",
      sample_rate: Number($(isProj ? "proj-cfg-sr" : "settings-sample-rate")?.value || 48000),
      buffer_size: Number($(isProj ? "proj-cfg-buffer" : "settings-buffer-size")?.value || 256),
    };
    pro.audioSettings = Object.assign({}, pro.audioSettings, payload);
    try { localStorage.setItem("musique_audio_settings_v1", JSON.stringify(pro.audioSettings)); } catch {}
    _syncAudioSettingSelects(payload);
    try {
      await app().apiJson("/api/audio/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      pro.projectConfig.sample_rate = payload.sample_rate;
      updateLcd();
      const outChanged = payload.audio_output !== prevOut;
      if (outChanged || !silent) {
        await applyAudioOutputDevice(payload.audio_output, outChanged);
      }
      if (!isProj && !silent && !outChanged) app().showToast?.("Configurações de Áudio / ASIO salvas!");
    } catch (err) {
      app().showToast?.(err.message || "Falha ao salvar áudio.", "error");
    }
  }

  /* ==================== CLOUD DRAWER (SEARCH + PUBLISHED BADGE + COMMENTS) ==================== */
  let cachedCloudTracks = [];

  function renderCloudDrawerItems(query = "") {
    const list = $("daw-cloud-drawer-list");
    if (!list) return;
    const q = String(query || "").trim().toLowerCase();
    const curTitle = String($("mixer-title")?.textContent || "").trim().toLowerCase();
    const curMatch = cachedCloudTracks.find((t) => String(t.title || "").trim().toLowerCase() === curTitle) || null;
    const badge = $("daw-cloud-current-badge");
    const commBtn = $("btn-daw-cloud-comments");
    if (badge) {
      if (curMatch) {
        badge.classList.remove("hidden");
        badge.textContent = "✓ Publicado na Comunidade";
      } else {
        badge.classList.add("hidden");
      }
    }
    if (commBtn) {
      commBtn.classList.toggle("hidden", !curMatch);
      commBtn.onclick = () => { if (curMatch) app().openTrackComments?.(curMatch); };
    }

    const rows = cachedCloudTracks
      .filter((t) => !q || String(t.title || "").toLowerCase().includes(q) || String(t.shared_by || "").toLowerCase().includes(q))
      .slice(0, 16);
    if (!rows.length) { list.innerHTML = '<small class="muted-sm">Nenhuma sessão encontrada.</small>'; return; }
    list.innerHTML = "";
    rows.forEach((tr) => {
      const chip = document.createElement("div"); chip.className = "daw-cloud-chip";
      const st = document.createElement("strong"); st.textContent = tr.title || "Sem título";
      const sm = document.createElement("small"); sm.className = "muted-sm";
      sm.textContent = `por ${tr.shared_by || "Anônimo"}${tr.bpm ? ` • ${Math.round(tr.bpm)} BPM` : ""}`;
      const row = document.createElement("div"); row.style.display = "flex"; row.style.gap = "5px";
      const btn = document.createElement("button"); btn.type = "button"; btn.className = "btn btn-secondary btn-xs";
      btn.textContent = tr.installed ? "Abrir" : "Baixar & Abrir";
      btn.addEventListener("click", async () => {
        try {
          const res = await app().apiJson(`/api/community/import/${encodeURIComponent(tr.id)}`, { method: "POST" });
          await app().loadLibrary?.();
          if (res.stems) app().openMixer?.(res.stems);
          $("daw-cloud-drawer")?.classList.add("hidden");
          app().showToast?.(`"${tr.title}" aberta no Studio!`);
        } catch (e) { app().showToast?.(e.message || "Erro ao abrir da nuvem.", "error"); }
      });
      const cBtn = document.createElement("button"); cBtn.type = "button"; cBtn.className = "btn btn-ghost btn-xs";
      cBtn.textContent = "💬"; cBtn.title = "Comentários desta sessão";
      cBtn.addEventListener("click", () => app().openTrackComments?.(tr));
      row.append(btn, cBtn);
      chip.append(st, sm, row);
      list.appendChild(chip);
    });
  }

  async function toggleCloudDrawer() {
    const dr = $("daw-cloud-drawer");
    if (!dr) return;
    dr.classList.toggle("hidden");
    if (dr.classList.contains("hidden")) return;
    try {
      const d = await app().apiJson("/api/community/tracks");
      cachedCloudTracks = Array.isArray(d.tracks) ? d.tracks : [];
      renderCloudDrawerItems($("daw-cloud-search")?.value || "");
    } catch {
      const list = $("daw-cloud-drawer-list");
      if (list) list.innerHTML = '<small class="muted-sm">Falha ao carregar nuvem.</small>';
    }
  }

  /* ==================== DETACHABLE FLOATING WINDOWS (Z-INDEX STACKING, PIANO ROLL, DRUMS & TOOLS) ==================== */
  const DETACHABLE_PANES = {
    "dock-pane-pianoroll": { tab: "pianoroll", left: "72px", top: "78px" },
    "dock-pane-drums": { tab: "drums", left: "110px", top: "116px" },
    "dock-pane-rack": { tab: "rack", left: "92px", top: "98px" },
    "dock-pane-tools": { tab: "tools", left: "152px", top: "148px" },
  };

  function getFloatingWindows() {
    return [
      "daw-virtual-midi-kb",
      "daw-fx-window",
      "dock-pane-pianoroll",
      "dock-pane-drums",
      "dock-pane-rack",
      "dock-pane-tools",
    ].map((id) => $(id)).filter(Boolean);
  }

  function bringFloatingWindowToFront(win, focusEl = null) {
    if (!win) return;
    if (pro.topFloatZ >= 1690) {
      const sorted = getFloatingWindows()
        .slice()
        .sort((a, b) => (Number(a.style.zIndex || 1480) - Number(b.style.zIndex || 1480)));
      let z = 1481;
      sorted.forEach((w) => { w.style.zIndex = String(z++); });
      pro.topFloatZ = z;
    } else {
      pro.topFloatZ += 1;
    }
    win.style.zIndex = String(pro.topFloatZ);
    getFloatingWindows().forEach((w) => w.classList.toggle("is-win-focused", w === win));
    const target = focusEl || win;
    try { target.focus?.({ preventScroll: true }); } catch {}
  }

  function toggleDetachPane(paneId) {
    const pane = $(paneId);
    const meta = DETACHABLE_PANES[paneId];
    if (!pane || !meta) return;
    const willDetach = !pane.classList.contains("daw-detached-win");
    if (willDetach) {
      pane.classList.remove("hidden");
      pane.classList.add("daw-detached-win");
      if (!pane.style.left) pane.style.left = meta.left;
      if (!pane.style.top) pane.style.top = meta.top;
      bringFloatingWindowToFront(pane);
      if (paneId === "dock-pane-pianoroll") {
        renderPianoRoll();
        if (!pro.prScrolledOnce) scrollPianoRollToC4();
      } else if (paneId === "dock-pane-drums") {
        renderDrumGrid();
      } else if (paneId === "dock-pane-tools") {
        renderChordHelper();
      }
      // Keep console mixer visible in the bottom dock while floating window stays open!
      openDockTab("console");
    } else {
      pane.classList.remove("daw-detached-win", "is-win-focused");
      pane.style.left = ""; pane.style.top = ""; pane.style.zIndex = "";
      openDockTab(meta.tab);
    }
  }

  function dockAllDetached() {
    Object.entries(DETACHABLE_PANES).forEach(([id, meta]) => {
      const el = $(id);
      if (el && el.classList.contains("daw-detached-win")) {
        el.classList.remove("daw-detached-win", "is-win-focused");
        el.style.left = ""; el.style.top = ""; el.style.zIndex = "";
        if (pro.activeDockTab !== meta.tab) {
          el.classList.add("hidden");
        }
      }
    });
  }

  function initDetachedWindowDragging() {
    const fxWin = $("daw-fx-window");
    if (fxWin && !fxWin.dataset.zWired) {
      fxWin.dataset.zWired = "1";
      fxWin.addEventListener("pointerdown", () => bringFloatingWindowToFront(fxWin));
    }
    const fxPiano = $("fx-win-virtual-piano");
    if (fxPiano && !fxPiano.dataset.focusWired) {
      fxPiano.dataset.focusWired = "1";
      fxPiano.addEventListener("pointerdown", () => {
        if (fxWin) bringFloatingWindowToFront(fxWin, fxPiano);
        else try { fxPiano.focus({ preventScroll: true }); } catch {}
        updateVmidiCaptureBadge();
      });
    }

    document.querySelectorAll(".daw-detach-hdr").forEach((hdr) => {
      const paneId = hdr.dataset.dragPane;
      const pane = $(paneId);
      if (!pane) return;
      if (!pane.dataset.zWired) {
        pane.dataset.zWired = "1";
        pane.addEventListener("pointerdown", () => {
          if (pane.classList.contains("daw-detached-win")) bringFloatingWindowToFront(pane);
        });
      }
      let drag = null;
      hdr.addEventListener("pointerdown", (e) => {
        if (e.target.closest("button") || !pane.classList.contains("daw-detached-win")) return;
        bringFloatingWindowToFront(pane);
        const r = pane.getBoundingClientRect();
        drag = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top };
        hdr.setPointerCapture?.(e.pointerId);
      });
      hdr.addEventListener("pointermove", (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        pane.style.left = `${Math.max(8, Math.min(window.innerWidth - 180, e.clientX - drag.dx))}px`;
        pane.style.top = `${Math.max(8, Math.min(window.innerHeight - 80, e.clientY - drag.dy))}px`;
      });
      const end = (e) => { if (drag && e.pointerId === drag.id) drag = null; };
      hdr.addEventListener("pointerup", end);
      hdr.addEventListener("pointercancel", end);

      // Explicit bottom-right resize handle (reliable in WebView2 and all browsers)
      if (!pane.querySelector(".daw-win-resizer")) {
        const res = document.createElement("div");
        res.className = "daw-win-resizer";
        res.title = "Arraste para redimensionar janela";
        let rDrag = null;
        res.addEventListener("pointerdown", (e) => {
          if (e.button !== 0 || !pane.classList.contains("daw-detached-win")) return;
          e.preventDefault(); e.stopPropagation();
          const r = pane.getBoundingClientRect();
          rDrag = { id: e.pointerId, startX: e.clientX, startY: e.clientY, startW: r.width, startH: r.height };
          res.setPointerCapture?.(e.pointerId);
        });
        res.addEventListener("pointermove", (e) => {
          if (!rDrag || e.pointerId !== rDrag.id) return;
          const nw = Math.max(420, Math.min(window.innerWidth - 24, rDrag.startW + (e.clientX - rDrag.startX)));
          const nh = Math.max(240, Math.min(window.innerHeight - 40, rDrag.startH + (e.clientY - rDrag.startY)));
          pane.style.width = `${Math.round(nw)}px`;
          pane.style.height = `${Math.round(nh)}px`;
        });
        const endR = (e) => { if (rDrag && e.pointerId === rDrag.id) rDrag = null; };
        res.addEventListener("pointerup", endR);
        res.addEventListener("pointercancel", endR);
        pane.appendChild(res);
      }
    });
  }

  function updateLcd() {
    const cfg = pro.projectConfig;
    const scLabel = (SCALES[cfg.scale] || SCALES.major).label;
    if ($("daw-lcd-sig")) $("daw-lcd-sig").textContent = cfg.time_sig || "4/4";
    if ($("daw-lcd-sr")) {
      const khz = cfg.sample_rate === 44100 ? "44.1k" : `${Math.round(cfg.sample_rate / 1000)}k`;
      const bits = cfg.master_format === "wav24" ? "24b" : cfg.master_format === "flac" ? "FLAC" : cfg.master_format === "mp3" ? "320k" : "16b";
      $("daw-lcd-sr").textContent = `${khz}/${bits}`;
    }
    if ($("chord-helper-key")) $("chord-helper-key").textContent = `${NOTE_NAMES[cfg.key_root]} ${scLabel}`;
  }

  function fmtMixerDb(vol) {
    if (vol <= 0.001) return "-∞";
    const db = 20 * Math.log10(vol);
    return `${db >= 0 ? "+" : ""}${db.toFixed(1)}dB`;
  }

  function makeDbScaleEl() {
    const sc = document.createElement("div");
    sc.className = "mixer-db-scale";
    ["0", "-6", "-12", "-24", "-∞"].forEach((lbl) => {
      const sp = document.createElement("span");
      sp.textContent = lbl;
      sc.appendChild(sp);
    });
    return sc;
  }

  function createStudioFader({ value = 0.5, defaultValue = 0.5, color = "#e89c4f", onChange = () => {} }) {
    let cur = Math.max(0, Math.min(1, Number(value)));
    const el = document.createElement("div");
    el.className = "studio-fader";
    el.style.setProperty("--track-color", color);
    el.title = "Arraste vertical • Roda do mouse ajuste fino • Duplo clique reseta";

    const groove = document.createElement("div");
    groove.className = "sfader-groove";
    const fill = document.createElement("div");
    fill.className = "sfader-fill";
    groove.appendChild(fill);

    const unity = document.createElement("div");
    unity.className = "sfader-unity";
    unity.title = "Referência 0dB / 70%";

    const cap = document.createElement("div");
    cap.className = "sfader-cap";
    el.append(groove, unity, cap);

    const render = (v) => {
      const clamped = Math.max(0, Math.min(1, Number(v)));
      cur = clamped;
      const trackPct = 6 + clamped * 88;
      fill.style.height = `${trackPct.toFixed(1)}%`;
      cap.style.bottom = `${trackPct.toFixed(1)}%`;
    };
    render(cur);

    let drag = null;
    const setFromClientY = (clientY) => {
      const r = el.getBoundingClientRect();
      const h = Math.max(20, r.height - 14);
      const ratio = 1 - (clientY - (r.top + 7)) / h;
      const next = Math.max(0, Math.min(1, Math.round(ratio * 100) / 100));
      render(next);
      onChange(next);
    };

    el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      drag = { id: e.pointerId };
      el.classList.add("is-dragging");
      el.setPointerCapture?.(e.pointerId);
      setFromClientY(e.clientY);
    });
    el.addEventListener("pointermove", (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      setFromClientY(e.clientY);
    });
    const endDrag = (e) => {
      if (!drag || (e && e.pointerId !== drag.id)) return;
      drag = null;
      el.classList.remove("is-dragging");
    };
    el.addEventListener("pointerup", endDrag);
    el.addEventListener("pointercancel", endDrag);
    el.addEventListener("dblclick", (e) => {
      e.preventDefault(); e.stopPropagation();
      render(defaultValue);
      onChange(defaultValue);
    });
    el.addEventListener("wheel", (e) => {
      e.preventDefault(); e.stopPropagation();
      const step = e.shiftKey ? 0.01 : 0.03;
      const next = Math.max(0, Math.min(1, Math.round((cur + (e.deltaY < 0 ? step : -step)) * 100) / 100));
      render(next);
      onChange(next);
    }, { passive: false });

    return { el, setValue: render };
  }

  function makeStereoVuPair(fillIdL, fillIdR) {
    const pair = document.createElement("div");
    pair.className = "studio-vu-pair";
    const colL = document.createElement("div"); colL.className = "studio-vu-col";
    const fillL = document.createElement("div"); fillL.className = "studio-vu-fill"; if (fillIdL) fillL.id = fillIdL;
    const peakL = document.createElement("div"); peakL.className = "studio-vu-peak";
    colL.append(fillL, peakL);
    const colR = document.createElement("div"); colR.className = "studio-vu-col";
    const fillR = document.createElement("div"); fillR.className = "studio-vu-fill"; if (fillIdR) fillR.id = fillIdR;
    const peakR = document.createElement("div"); peakR.className = "studio-vu-peak";
    colR.append(fillR, peakR);
    pair.append(colL, colR);
    return { pair, fillL, fillR, peakL, peakR };
  }

  function isTrackFxActive(t) {
    if (!t) return false;
    if (t.vstiPath) return true;
    const eqActive = Array.isArray(t.eqGains) && t.eqGains.some((g) => Math.abs(Number(g || 0)) > 0.05);
    const fx = t.fx || {};
    const rtActive = !t.fxBypass && (
      Number(fx.drive || 0) > 0.01
      || Number(fx.comp || 0) > 0.01
      || Number(fx.delay || 0) > 0.01
      || Number(fx.reverb || 0) > 0.01
      || Number(fx.chorus || 0) > 0.01
      || Number(fx.filter ?? 1) < 0.99
    );
    return eqActive || rtActive;
  }

  function syncMixerStripState(trackKey) {
    if (!trackKey) return;
    const st = app().state;
    const tracks = st?.mixer?.tracks || [];
    const t = tracks.find((x) => x.key === trackKey);
    const box = $("daw-console-strips");
    if (!t || !box) return;
    const ch = Array.from(box.querySelectorAll(".reaper-strip[data-track-key]")).find((el) => el.dataset.trackKey === trackKey);
    if (!ch || !ch._syncRefs) return;
    const r = ch._syncRefs;
    ch.classList.toggle("is-selected-track", st?.mixer?.selectedTrackKey === t.key);
    if (r.mBtn) r.mBtn.classList.toggle("active-mute", Boolean(t.muted));
    if (r.sBtn) r.sBtn.classList.toggle("active-solo", Boolean(t.solo));
    if (r.armBtn) r.armBtn.classList.toggle("is-armed", st?.mixer?.armedTrackKey === t.key);
    if (r.fxBtn) {
      const active = isTrackFxActive(t);
      r.fxBtn.classList.toggle("is-active", active);
      r.fxBtn.classList.toggle("active", active);
    }
    const nv = Math.max(0, Math.min(1, Number(t.volume ?? 0.5)));
    r.fader?.setValue?.(nv);
    if (r.val) r.val.textContent = fmtMixerDb(nv);
    const np = Math.max(-1, Math.min(1, Number(t.pan || 0)));
    r.panKnob?.setValue?.(np);
    if (r.panTxt && r.fmtPan) r.panTxt.textContent = r.fmtPan(np);
  }

  function renderConsoleMixer() {
    const box = $("daw-console-strips");
    if (!box) return;
    const st = app().state;
    const tracks = st?.mixer?.tracks || [];
    const mkKnob = app().createRotaryKnob;
    box.innerHTML = "";

    // Master Bus Strip (equal 76px .reaper-strip-top height!)
    const mast = document.createElement("div"); mast.className = "reaper-strip master";
    mast.style.setProperty("--track-color", "#e89c4f");
    const mTop = document.createElement("div"); mTop.className = "reaper-strip-top";
    const mBadge = document.createElement("span"); mBadge.className = "badge"; mBadge.style.padding = "1px 8px"; mBadge.style.fontSize = "0.6rem"; mBadge.textContent = "MASTER BUS";
    const mBtns = document.createElement("div"); mBtns.className = "reaper-strip-btns";
    const mEqBtn = document.createElement("button"); mEqBtn.type = "button"; mEqBtn.className = `ms-btn${st?.mixer?.eqEnabled ? " is-active" : ""}`; mEqBtn.textContent = "EQ";
    mEqBtn.title = "EQ Master 5 Bandas";
    mEqBtn.addEventListener("click", () => {
      $("btn-eq-toggle")?.click();
      mEqBtn.classList.toggle("is-active", Boolean(st?.mixer?.eqEnabled));
    });
    const mDimBtn = document.createElement("button"); mDimBtn.type = "button"; mDimBtn.className = `ms-btn${st?.mixer?.masterDim ? " is-active" : ""}`; mDimBtn.textContent = "Dim";
    mDimBtn.title = "Atenuar Master (-12 dB)";
    const mVal = document.createElement("span"); mVal.className = "reaper-strip-db"; mVal.textContent = fmtMixerDb(st?.mixer?.master ?? 1);
    const mMid = document.createElement("div"); mMid.className = "reaper-strip-mid";
    const mVu = makeStereoVuPair("reaper-master-vu-l", "reaper-master-vu-r");
    const mFader = createStudioFader({
      value: st?.mixer?.master ?? 1,
      defaultValue: 1.0,
      color: "#e89c4f",
      onChange: (nv) => {
        st.mixer.master = nv;
        st.mixer.masterDim = false;
        mDimBtn.classList.remove("is-active");
        mVal.textContent = fmtMixerDb(nv);
        app().applyMixerVolumes?.();
      },
    });
    mDimBtn.addEventListener("click", () => {
      if (!st?.mixer) return;
      st.mixer.masterDim = !st.mixer.masterDim;
      if (st.mixer.masterDim) {
        st.mixer._preDimMaster = Number(st.mixer.master ?? 1);
        st.mixer.master = Math.max(0.1, Math.round(st.mixer._preDimMaster * 0.25 * 100) / 100);
      } else {
        st.mixer.master = Number(st.mixer._preDimMaster ?? 1);
      }
      mDimBtn.classList.toggle("is-active", st.mixer.masterDim);
      mFader.setValue(st.mixer.master);
      mVal.textContent = fmtMixerDb(st.mixer.master);
      app().applyMixerVolumes?.();
    });
    mBtns.append(mEqBtn, mDimBtn);
    mTop.append(mBadge, mBtns, mVal);
    mMid.append(makeDbScaleEl(), mFader.el, mVu.pair);
    const mFoot = document.createElement("div"); mFoot.className = "reaper-strip-foot"; mFoot.textContent = "MASTER";
    mast.append(mTop, mMid, mFoot);
    box.appendChild(mast);

    // Aux Buses (Reverb & Delay)
    const buses = app().getAuxBuses?.() || {};
    [["bus_a", "AUX A", "#818cf8"], ["bus_b", "AUX B", "#38bdf8"]].forEach(([bid, lbl, bCol]) => {
      const bc = buses[bid];
      if (!bc) return;
      const bs = document.createElement("div"); bs.className = "reaper-strip aux-bus";
      bs.style.setProperty("--track-color", bCol);
      const bTop = document.createElement("div"); bTop.className = "reaper-strip-top";
      const bBadge = document.createElement("span"); bBadge.className = "badge"; bBadge.style.padding = "1px 6px"; bBadge.style.fontSize = "0.56rem"; bBadge.textContent = bc.kind === "reverb" ? "REV" : "DLY";
      const bMute = document.createElement("button"); bMute.type = "button"; bMute.className = `ms-btn${bc.muted ? " active-mute" : ""}`; bMute.textContent = "M";
      bMute.title = `Silenciar ${bc.label}`;
      bMute.addEventListener("click", () => {
        bc.muted = !bc.muted;
        bMute.classList.toggle("active-mute", Boolean(bc.muted));
        app().setAuxBusParam?.(bid, { muted: bc.muted });
      });
      const bVal = document.createElement("span"); bVal.className = "reaper-strip-db"; bVal.textContent = fmtMixerDb(bc.volume ?? 0.6);
      bTop.append(bBadge, bMute, bVal);
      const bMid = document.createElement("div"); bMid.className = "reaper-strip-mid";
      const bVuWrap = document.createElement("div"); bVuWrap.className = "reaper-strip-vu stereo";
      const bVuCol = document.createElement("div"); bVuCol.className = "reaper-vu-col";
      const bVuFill = document.createElement("div"); bVuFill.className = "reaper-strip-vu-fill"; bVuFill.id = `aux-vu-${bid}`;
      bVuCol.appendChild(bVuFill); bVuWrap.appendChild(bVuCol);
      const bFader = createStudioFader({
        value: bc.volume ?? 0.6,
        defaultValue: 0.6,
        color: bCol,
        onChange: (nv) => {
          bVal.textContent = fmtMixerDb(nv);
          app().setAuxBusParam?.(bid, { volume: nv });
        },
      });
      bMid.append(makeDbScaleEl(), bFader.el, bVuWrap);
      const bFoot = document.createElement("div"); bFoot.className = "reaper-strip-foot"; bFoot.textContent = lbl;
      bs.append(bTop, bMid, bFoot);
      box.appendChild(bs);
    });

    tracks.forEach((t, idx) => {
      const chColor = t.color || "#e89c4f";
      const ch = document.createElement("div");
      ch.className = `reaper-strip${st?.mixer?.selectedTrackKey === t.key ? " is-selected-track" : ""}`;
      ch.dataset.trackKey = t.key;
      ch.style.setProperty("--track-color", chColor);
      ch.addEventListener("pointerdown", () => {
        if (!st?.mixer) return;
        const prevKey = st.mixer.selectedTrackKey;
        if (prevKey !== t.key) {
          st.mixer.selectedTrackKey = t.key;
          document.querySelectorAll(".stem-strip.is-selected-track").forEach((el) => el.classList.remove("is-selected-track"));
          t.stripEl?.classList.add("is-selected-track");
          if (prevKey) syncMixerStripState(prevKey);
          syncMixerStripState(t.key);
        }
      });

      const top = document.createElement("div"); top.className = "reaper-strip-top";
      const val = document.createElement("span"); val.className = "reaper-strip-db"; val.textContent = fmtMixerDb(t.volume ?? 0.5);
      const btns = document.createElement("div"); btns.className = "reaper-strip-btns";
      const mBtn = document.createElement("button"); mBtn.type = "button"; mBtn.className = `ms-btn${t.muted ? " active-mute" : ""}`; mBtn.textContent = "M";
      mBtn.title = "Mute (M)";
      mBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        t.muted = !t.muted;
        mBtn.classList.toggle("active-mute", t.muted);
        t.syncTcpControls?.();
        app().applyMixerVolumes?.();
      });
      const sBtn = document.createElement("button"); sBtn.type = "button"; sBtn.className = `ms-btn${t.solo ? " active-solo" : ""}`; sBtn.textContent = "S";
      sBtn.title = "Solo (S)";
      sBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        t.solo = !t.solo;
        sBtn.classList.toggle("active-solo", t.solo);
        t.syncTcpControls?.();
        app().applyMixerVolumes?.();
      });
      const armBtn = document.createElement("button"); armBtn.type = "button";
      armBtn.className = `ms-btn ms-btn-arm${st?.mixer?.armedTrackKey === t.key ? " is-armed" : ""}`;
      armBtn.textContent = "●";
      armBtn.title = "Armar faixa para gravação";
      armBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        app().toggleTrackRecordArm?.(t);
        t.syncTcpControls?.();
        syncMixerStripState(t.key);
      });
      const fxActive = isTrackFxActive(t);
      const fxBtn = document.createElement("button"); fxBtn.type = "button";
      fxBtn.className = `ms-btn${fxActive ? " is-active active" : ""}`;
      fxBtn.textContent = "FX";
      fxBtn.title = "Abrir janela FX / VST3 desta faixa";
      fxBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        app().openTrackFxWindow?.(t, t.vstiPath ? "vst" : "rt");
      });
      btns.append(mBtn, sBtn, armBtn, fxBtn);

      let pk = null;
      let panTxt = null;
      const fmtPan = (p) => Math.abs(p) < 0.04 ? "C" : (p < 0 ? `L${Math.round(-p * 100)}` : `R${Math.round(p * 100)}`);
      if (typeof mkKnob === "function") {
        const panRow = document.createElement("div"); panRow.className = "reaper-strip-pan-row";
        panTxt = document.createElement("small"); panTxt.className = "muted-sm"; panTxt.style.fontFamily = "var(--font-mono)"; panTxt.style.fontSize = "0.62rem";
        panTxt.textContent = fmtPan(Number(t.pan || 0));
        pk = mkKnob({
          min: -1, max: 1, value: Number(t.pan || 0), defaultValue: 0, small: true, title: "Pan Stereo",
          onChange: (nv) => {
            t.pan = nv;
            panTxt.textContent = fmtPan(nv);
            t.syncTcpControls?.();
            app().applyMixerVolumes?.();
          },
        });
        panRow.append(pk.el, panTxt);
        top.append(btns, panRow, val);
      } else {
        top.append(btns, val);
      }

      const mid = document.createElement("div"); mid.className = "reaper-strip-mid";
      const fader = createStudioFader({
        value: t.volume ?? 0.5,
        defaultValue: 0.5,
        color: chColor,
        onChange: (nv) => {
          t.volume = nv;
          if (t.slider) t.slider.value = String(nv);
          if (t.pctEl) t.pctEl.textContent = `${Math.round(nv * 100)}%`;
          val.textContent = fmtMixerDb(nv);
          t.syncTcpControls?.();
          app().applyMixerVolumes?.();
        },
      });
      t.updateConsoleFader = (nv) => { fader.setValue(nv); val.textContent = fmtMixerDb(nv); };
      const vu = makeStereoVuPair("", "");
      t.consoleVuFill = vu.fillL;
      t.consoleVuFillL = vu.fillL;
      t.consoleVuFillR = vu.fillR;
      t.consoleVuPeakL = vu.peakL;
      t.consoleVuPeakR = vu.peakR;
      mid.append(makeDbScaleEl(), fader.el, vu.pair);

      const foot = document.createElement("div"); foot.className = "reaper-strip-foot";
      foot.title = t.label || t.key;
      const fn = document.createElement("span"); fn.className = "reaper-strip-foot-name";
      const fdot = document.createElement("span"); fdot.className = "reaper-strip-foot-dot";
      const ftxt = document.createElement("span"); ftxt.style.overflow = "hidden"; ftxt.style.textOverflow = "ellipsis";
      ftxt.textContent = String(t.label || t.key);
      fn.append(fdot, ftxt);
      const fnum = document.createElement("span"); fnum.className = "reaper-strip-num"; fnum.textContent = String(idx + 1).padStart(2, "0");
      foot.append(fn, fnum);
      const sendsRow = document.createElement("div");
      sendsRow.className = "reaper-strip-sends";
      sendsRow.title = "Sends auxiliares (A = Reverb • B = Delay)";
      [["bus_a", "A"], ["bus_b", "B"]].forEach(([bid, shortLbl]) => {
        const lblS = document.createElement("label");
        lblS.className = "send-mini";
        const sp = document.createElement("span"); sp.textContent = shortLbl;
        const inp = document.createElement("input");
        inp.type = "range"; inp.min = "0"; inp.max = "1"; inp.step = "0.02";
        inp.value = String((t.sends && t.sends[bid]) || 0);
        inp.addEventListener("pointerdown", (e) => e.stopPropagation());
        inp.addEventListener("input", (e) => {
          e.stopPropagation();
          app().setTrackSend?.(t.key, bid, Number(inp.value));
        });
        lblS.append(sp, inp);
        sendsRow.appendChild(lblS);
      });
      ch.append(top, sendsRow, mid, foot);
      ch._syncRefs = { mBtn, sBtn, armBtn, fxBtn, val, panKnob: pk, panTxt, fader, fmtPan };
      t.consoleStripEl = ch;
      box.appendChild(ch);
    });
  }

  function renderChordHelper() {
    const grid = $("chord-helper-grid");
    if (!grid) return;
    const sc = SCALES[pro.projectConfig.scale] || SCALES.major;
    const root = pro.projectConfig.key_root;
    const baseMidi = 60 + root;
    const romans = ["I", "II", "III", "IV", "V", "VI", "VII"];
    grid.innerHTML = "";
    sc.intervals.forEach((semi, idx) => {
      const n = (root + semi) % 12;
      const card = document.createElement("div"); card.className = "chord-card";
      const st = document.createElement("strong"); st.textContent = `${NOTE_NAMES[n]}${sc.qualities[idx] || ""}`;
      const sm = document.createElement("small"); sm.textContent = `${romans[idx] || idx + 1} • ${NOTE_NAMES_PT[n]}`;
      const pb = document.createElement("button"); pb.type = "button"; pb.className = "btn btn-secondary btn-xs"; pb.textContent = "Ouvir";
      pb.addEventListener("click", () => {
        const ctx = getCtx();
        [0, 2, 4].forEach((t) => {
          const ti = (idx + t) % sc.intervals.length;
          const oct = idx + t >= sc.intervals.length ? 12 : 0;
          playSynthNote(ctx, baseMidi + sc.intervals[ti] + oct, "piano", null, 0.85, 0.2);
        });
      });
      card.append(st, sm, pb);
      grid.appendChild(card);
    });
  }

  function autoCorrelate(buf, sr) {
    let rms = 0; for (let i = 0; i < buf.length; i++) rms += buf[i] * buf[i];
    if (Math.sqrt(rms / buf.length) < 0.015) return -1;
    let bestOff = -1; let bestC = 0;
    for (let off = Math.floor(sr / 1100); off <= Math.floor(sr / 65); off++) {
      let sum = 0; for (let i = 0; i < buf.length - off; i++) sum += buf[i] * buf[i + off];
      if (sum > bestC) { bestC = sum; bestOff = off; }
    }
    return bestOff > 0 ? sr / bestOff : -1;
  }

  async function toggleTuner() {
    const btn = $("btn-tuner-toggle");
    if (pro.tuner.active) {
      pro.tuner.active = false;
      cancelAnimationFrame(pro.tuner.raf);
      pro.tuner.stream?.getTracks().forEach((t) => t.stop());
      pro.tuner.ctx?.close().catch(() => {});
      if (btn) btn.textContent = "Ligar Mic";
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser(); analyser.fftSize = 2048;
      src.connect(analyser);
      pro.tuner = { active: true, stream, ctx, analyser, raf: null };
      if (btn) btn.textContent = "Parar";
      const buf = new Float32Array(analyser.fftSize);
      const loop = () => {
        if (!pro.tuner.active) return;
        analyser.getFloatTimeDomainData(buf);
        const f = autoCorrelate(buf, ctx.sampleRate);
        if (f > 50 && f < 1400) {
          const mf = 69 + 12 * Math.log2(f / 440);
          const m = Math.round(mf);
          const cents = Math.round((mf - m) * 100);
          if ($("tuner-note")) $("tuner-note").textContent = midiToName(m);
          if ($("tuner-freq")) $("tuner-freq").textContent = `${f.toFixed(1)} Hz`;
          if ($("tuner-needle")) $("tuner-needle").style.left = `${Math.max(4, Math.min(96, 50 + cents))}%`;
          if ($("tuner-cents")) $("tuner-cents").textContent = Math.abs(cents) <= 5 ? "Afinado" : `${cents > 0 ? "+" : ""}${cents} cents`;
        }
        pro.tuner.raf = requestAnimationFrame(loop);
      };
      loop();
    } catch (e) { app().showToast?.(`Sem acesso ao microfone: ${e.message}`, "error"); }
  }

  let ledTimer = null;
  function flashMidiLed() {
    const led = $("daw-midi-led");
    if (!led) return;
    led.classList.add("active");
    clearTimeout(ledTimer);
    ledTimer = setTimeout(() => led.classList.remove("active"), 130);
  }

  function applyVelocityCurve(rawVel) {
    const x = Math.max(0.01, Math.min(1, Number(rawVel) / 127));
    const curve = pro.midiConfig?.velocity_curve || "linear";
    if (curve === "soft") return Math.pow(x, 0.55);
    if (curve === "hard") return Math.pow(x, 1.75);
    if (curve === "fixed") return 1.0;
    return x;
  }

  function loadMidiConfigUI() {
    const mc = pro.midiConfig || {};
    if ($("proj-cfg-midi-ch")) $("proj-cfg-midi-ch").value = String(mc.channel ?? 0);
    if ($("proj-cfg-midi-vel")) $("proj-cfg-midi-vel").value = mc.velocity_curve || "linear";
    if ($("proj-cfg-midi-transpose")) $("proj-cfg-midi-transpose").value = String(mc.transpose ?? 0);
    if ($("proj-cfg-midi-drum-map")) $("proj-cfg-midi-drum-map").value = mc.drum_map || "gm";
    if ($("proj-cfg-midi-latency")) $("proj-cfg-midi-latency").value = String(mc.latency_ms ?? 0);
    if ($("proj-cfg-midi-sustain")) $("proj-cfg-midi-sustain").checked = mc.sustain !== false;
    if ($("proj-cfg-midi-thru")) $("proj-cfg-midi-thru").checked = Boolean(mc.thru);
    if ($("proj-cfg-midi-cc")) $("proj-cfg-midi-cc").checked = mc.cc_enabled !== false;
    if ($("proj-cfg-midi-in") && mc.input_id) {
      $("proj-cfg-midi-in").value = mc.input_id;
      pro.selectedMidiInputId = mc.input_id;
    }
    if ($("proj-cfg-midi-out") && mc.output_id) $("proj-cfg-midi-out").value = mc.output_id;
  }

  function saveMidiConfigUI() {
    pro.midiConfig = {
      channel: Number($("proj-cfg-midi-ch")?.value || 0),
      velocity_curve: $("proj-cfg-midi-vel")?.value || "linear",
      transpose: Math.max(-24, Math.min(24, Number($("proj-cfg-midi-transpose")?.value || 0))),
      drum_map: $("proj-cfg-midi-drum-map")?.value || "gm",
      latency_ms: Math.max(-100, Math.min(100, Number($("proj-cfg-midi-latency")?.value || 0))),
      sustain: $("proj-cfg-midi-sustain") ? $("proj-cfg-midi-sustain").checked : true,
      thru: Boolean($("proj-cfg-midi-thru")?.checked),
      cc_enabled: $("proj-cfg-midi-cc") ? $("proj-cfg-midi-cc").checked : true,
      input_id: $("proj-cfg-midi-in")?.value || "",
      output_id: $("proj-cfg-midi-out")?.value || "",
    };
    pro.projectConfig.midi = Object.assign({}, pro.midiConfig);
    try { localStorage.setItem("musique_midi_cfg_v1", JSON.stringify(pro.midiConfig)); } catch {}
  }

  function updateMidiMonitor(msg) {
    const el = $("proj-midi-monitor");
    if (el) {
      el.textContent = msg;
      el.classList.add("is-active");
      clearTimeout(el._t);
      el._t = setTimeout(() => el.classList.remove("is-active"), 900);
    }
    const prBadge = $("pr-midi-status");
    if (prBadge) {
      prBadge.textContent = msg;
      prBadge.classList.add("is-connected", "is-active");
      clearTimeout(prBadge._t);
      prBadge._t = setTimeout(() => prBadge.classList.remove("is-active"), 900);
    }
  }

  function updateMidiConnectionBadge() {
    const prBadge = $("pr-midi-status");
    if (!prBadge) return;
    const count = pro.midiAccess ? pro.midiAccess.inputs.size : 0;
    if (count > 0) {
      const first = Array.from(pro.midiAccess.inputs.values())[0];
      prBadge.textContent = count === 1 ? `MIDI: ${(first?.name || "Conectado").slice(0, 18)}` : `MIDI: ${count} disp.`;
      prBadge.classList.add("is-connected");
    } else if (pro.midiAccess) {
      prBadge.textContent = "MIDI: Sem teclado";
      prBadge.classList.remove("is-connected");
    } else {
      prBadge.textContent = "MIDI: Off";
      prBadge.classList.remove("is-connected");
    }
  }

  function bindMidiInputs() {
    const sel = $("proj-cfg-midi-in");
    const outSel = $("proj-cfg-midi-out");
    if (!pro.midiAccess) return;
    updateMidiConnectionBadge();
    const outputs = Array.from(pro.midiAccess.outputs.values());
    if (outSel) {
      outSel.innerHTML = '<option value="">Nenhuma saída</option>';
      outputs.forEach((out) => {
        const o = document.createElement("option");
        o.value = out.id; o.textContent = out.name || "Saída MIDI";
        outSel.appendChild(o);
      });
      if (pro.midiConfig.output_id) outSel.value = pro.midiConfig.output_id;
    }
    if (!sel) return;
    const inputs = Array.from(pro.midiAccess.inputs.values());
    const prSel = $("pr-midi-in-select");
    [sel, prSel].filter(Boolean).forEach((sEl) => {
      sEl.innerHTML = "";
      if (!inputs.length) {
        sEl.innerHTML = '<option value="">Nenhum MIDI</option>';
        return;
      }
      const all = document.createElement("option");
      all.value = "";
      all.textContent = `Todos (${inputs.length})`;
      sEl.appendChild(all);
      inputs.forEach((inp) => {
        const o = document.createElement("option");
        o.value = inp.id;
        o.textContent = inp.name || "MIDI";
        sEl.appendChild(o);
      });
      if (pro.selectedMidiInputId && [...sEl.options].some((o) => o.value === pro.selectedMidiInputId)) {
        sEl.value = pro.selectedMidiInputId;
      }
    });
    inputs.forEach((inp) => {
      inp.onmidimessage = (ev) => {
        if (pro.selectedMidiInputId && inp.id !== pro.selectedMidiInputId) return;
        const data = ev.data || [];
        const [st, d1, d2] = data;
        const cmd = st & 0xf0;
        const ch = (st & 0x0f) + 1;
        const wantCh = Number(pro.midiConfig?.channel || 0);
        if (wantCh > 0 && ch !== wantCh) return;

        // Forward MIDI Thru if enabled
        if (pro.midiConfig?.thru && pro.midiConfig.output_id) {
          const outDev = outputs.find((x) => x.id === pro.midiConfig.output_id);
          if (outDev) { try { outDev.send(data); } catch {} }
        }

        if (cmd === 0x90 && d2 > 0) {
          const tr = getSelectedTrack("midi");
          const trans = Number(pro.midiConfig?.transpose || 0);
          const note = Math.max(0, Math.min(127, d1 + trans));
          const vel = applyVelocityCurve(d2);
          flashMidiLed();
          updateMidiMonitor(`CH${ch} • ${midiToName(note)} • vel ${Math.round(vel * 127)}`);
          playTrackNote(tr, note, pro.midiSustainDown ? 1.4 : 0.55, Math.max(0.08, vel));
          flashKeyEl(note, 200);
          recordLiveMidiNote(note, Math.max(0.08, vel));
        } else if (cmd === 0xb0 && d1 === 64 && pro.midiConfig?.sustain !== false) {
          pro.midiSustainDown = d2 >= 64;
          updateMidiMonitor(`CH${ch} • Sustain ${pro.midiSustainDown ? "ON" : "OFF"}`);
        } else if ((cmd === 0xe0 || cmd === 0xb0) && pro.midiConfig?.cc_enabled !== false) {
          updateMidiMonitor(`CH${ch} • ${cmd === 0xe0 ? "Pitch Bend" : `CC${d1}=${d2}`}`);
        }
      };
    });
  }

  async function initWebMidi(notify = false) {
    if (!navigator.requestMIDIAccess) {
      if (notify) app().showToast?.("Web MIDI não disponível neste navegador.", "info");
      return;
    }
    try {
      pro.midiAccess = await navigator.requestMIDIAccess();
      pro.midiAccess.onstatechange = bindMidiInputs;
      bindMidiInputs();
      updateMidiConnectionBadge();
      if (notify) app().showToast?.(`${pro.midiAccess.inputs.size} dispositivo(s) MIDI conectado(s)!`);
    } catch {
      if (notify) app().showToast?.("Permissão MIDI negada.", "info");
    }
  }

  function promptMidiPermission() {
    if (pro.midiAccess) {
      bindMidiInputs();
      updateMidiConnectionBadge();
      app().showToast?.(`${pro.midiAccess.inputs.size} dispositivo(s) MIDI ativo(s)!`);
      return;
    }
    const modal = $("modal-midi-permission");
    if (!modal) { initWebMidi(true); return; }
    modal.classList.remove("hidden");
  }

  const heldVmidiKeys = new Map(); // KeyboardEvent.code -> { midi, tr }

  function isVirtualPianoCaptureActive() {
    if (document.querySelector(".modal-backdrop:not(.hidden)")) return false;
    const kbWin = $("daw-virtual-midi-kb");
    if (kbWin && !kbWin.classList.contains("hidden")) {
      if (pro.vmidiCaptureAll || kbWin.contains(document.activeElement) || document.activeElement === kbWin) {
        return true;
      }
    }
    const fxWin = $("daw-fx-window");
    const fxPiano = $("fx-win-virtual-piano");
    if (fxWin && !fxWin.classList.contains("hidden") && fxPiano) {
      if (fxPiano.contains(document.activeElement) || document.activeElement === fxPiano) {
        return true;
      }
    }
    return false;
  }

  function updateVmidiCaptureBadge() {
    const badge = $("vmidi-capture-badge");
    if (!badge) return;
    const active = isVirtualPianoCaptureActive();
    badge.classList.toggle("is-active", active);
    badge.textContent = active ? "⌨ Captura Ativa" : "⌨ Clique p/ Capturar";
  }

  function startHeldVmidiNote(code, midi, tr, sourceLabel = "Teclado") {
    if (heldVmidiKeys.has(code)) return;
    heldVmidiKeys.set(code, { midi, tr });
    flashMidiLed();
    flashKeyEl(midi, 260);
    updateMidiMonitor(`${sourceLabel} • ${midiToName(midi)} • vel 108`);
    document.querySelectorAll(`.vp-key-white[data-midi="${midi}"], .vp-key-black[data-midi="${midi}"]`).forEach((el) => el.classList.add("is-down"));

    const vp = tr?.vstiPath || $("pr-vsti-select")?.value || "";
    const tk = tr?.vstStateKey || tr?.key || "";
    if (vp && !isWebMode()) {
      if (_rtLoadedVstPath === vp && _rtLoadedTrackKey === tk) {
        fetch("/api/rt/note-on", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ note: midi, velocity: 108 }),
        }).catch(() => {});
      } else {
        playTrackNote(tr, midi, 0.55, 0.85);
      }
    } else {
      playSynthNote(getCtx(), midi, tr?.instrument || "piano", null, 0.55, 0.36);
    }
    recordLiveMidiNote(midi, 0.85);
  }

  function stopHeldVmidiNote(code) {
    const info = heldVmidiKeys.get(code);
    if (!info) return;
    heldVmidiKeys.delete(code);
    const { midi, tr } = info;
    document.querySelectorAll(`.vp-key-white[data-midi="${midi}"], .vp-key-black[data-midi="${midi}"]`).forEach((el) => el.classList.remove("is-down"));
    const vp = tr?.vstiPath || $("pr-vsti-select")?.value || "";
    if (vp && !isWebMode() && _rtLoadedVstPath === vp) {
      fetch("/api/rt/note-off", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: midi }),
      }).catch(() => {});
    }
  }

  function releaseAllHeldVmidiKeys() {
    for (const code of Array.from(heldVmidiKeys.keys())) {
      stopHeldVmidiNote(code);
    }
    sendRtPanic();
  }

  let vmidiOctave = 4;
  let vmidiSelectedVst = "";
  function renderFloatingVmidiKeyboard() {
    const host = $("daw-vmidi-keys");
    if (!host) return;
    if ($("vmidi-center-label")) $("vmidi-center-label").textContent = `C${vmidiOctave}`;
    const tr = getSelectedTrack("midi");
    if ($("vmidi-target-label")) {
      $("vmidi-target-label").textContent = tr
        ? `Faixa ativa: ${tr.label}${tr.vstiPath ? " (VST3)" : ""}`
        : "Faixa ativa: Synth interno";
    }
    host.innerHTML = "";
    const whiteOffsets = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21, 23, 24]; // 2 full octaves C..C
    const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
    const baseMidi = (vmidiOctave + 1) * 12;
    const pcLabels = { 0: "A", 2: "S", 4: "D", 5: "F", 7: "G", 9: "H", 11: "J", 12: "K" };
    const playVKey = (midi, el) => {
      el.classList.add("is-down");
      setTimeout(() => el.classList.remove("is-down"), 220);
      const curTr = getSelectedTrack("midi");
      flashMidiLed();
      flashKeyEl(midi, 220);
      updateMidiMonitor(`Alt+B • ${midiToName(midi)} • vel 108`);
      playTrackNote(curTr, midi, 0.55, 0.85);
      recordLiveMidiNote(midi, 0.85);
    };
    whiteOffsets.forEach((off) => {
      const midi = baseMidi + off;
      const k = document.createElement("div");
      k.className = "vp-key-white";
      k.dataset.midi = String(midi);
      const noteTxt = off % 12 === 0 ? `C${vmidiOctave + Math.floor(off / 12)}` : names[off % 12];
      k.textContent = pcLabels[off] ? `${noteTxt} (${pcLabels[off]})` : noteTxt;
      k.addEventListener("pointerdown", (e) => { e.preventDefault(); playVKey(midi, k); });
      host.appendChild(k);
    });
    const whiteW = 100 / whiteOffsets.length;
    const blackMap = [
      { after: 0, off: 1 }, { after: 1, off: 3 },
      { after: 3, off: 6 }, { after: 4, off: 8 }, { after: 5, off: 10 },
      { after: 7, off: 13 }, { after: 8, off: 15 },
      { after: 10, off: 18 }, { after: 11, off: 20 }, { after: 12, off: 22 },
    ];
    blackMap.forEach(({ after, off }) => {
      const midi = baseMidi + off;
      const bk = document.createElement("div");
      bk.className = "vp-key-black";
      bk.dataset.midi = String(midi);
      bk.style.left = `${((after + 1) * whiteW).toFixed(2)}%`;
      bk.addEventListener("pointerdown", (e) => { e.preventDefault(); e.stopPropagation(); playVKey(midi, bk); });
      host.appendChild(bk);
    });
  }

  function toggleFloatingVmidiKeyboard(forceShow = null) {
    const win = $("daw-virtual-midi-kb");
    if (!win) return;
    const show = forceShow !== null ? forceShow : win.classList.contains("hidden");
    win.classList.toggle("hidden", !show);
    if (show) {
      pro.pcMidiEnabled = true;
      pro.vmidiCaptureAll = true;
      renderFloatingVmidiKeyboard();
      bringFloatingWindowToFront(win, win);
      updateVmidiCaptureBadge();
    } else {
      pro.vmidiCaptureAll = false;
      releaseAllHeldVmidiKeys();
      win.classList.remove("is-win-focused");
      updateVmidiCaptureBadge();
    }
  }

  function initReaperMenuBar() {
    const bar = $("daw-reaper-menubar");
    if (!bar || bar.dataset.wired) return;
    bar.dataset.wired = "1";
    const closeAll = () => {
      bar.querySelectorAll(".rmenu-drop").forEach((d) => d.classList.add("hidden"));
      bar.querySelectorAll(".rmenu-btn").forEach((b) => b.classList.remove("is-open"));
    };
    bar.querySelectorAll(".rmenu-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const name = btn.dataset.rmenu;
        const drop = bar.querySelector(`[data-rmenu-drop="${name}"]`);
        const wasOpen = drop && !drop.classList.contains("hidden");
        closeAll();
        if (!wasOpen && drop) {
          drop.classList.remove("hidden");
          btn.classList.add("is-open");
        }
      });
    });
    bar.querySelectorAll("[data-raction]").forEach((item) => {
      item.addEventListener("click", (e) => {
        e.stopPropagation();
        const act = item.dataset.raction;
        closeAll();
        if (act === "save") app().saveDawStateToServer?.(false);
        else if (act === "save-as") app().saveDawProjectAs?.();
        else if (act === "export") $("btn-daw-export-open")?.click();
        else if (act === "close") $("btn-mixer-close")?.click();
        else if (act === "undo") app().undoTimeline?.();
        else if (act === "redo") app().redoTimeline?.();
        else if (act === "cut") app().cutSelectedClip?.();
        else if (act === "copy") app().copySelectedClip?.();
        else if (act === "paste") app().pasteCopiedClip?.();
        else if (act === "dup") app().duplicateSelectedClip?.();
        else if (act === "split") app().splitSelectedTrackAtPlayhead?.();
        else if (act === "view-mixer") openDockTab("console");
        else if (act === "view-rack") openDockTab("rack");
        else if (act === "view-pr") openDockTab("pianoroll");
        else if (act === "view-drums") openDockTab("drums");
        else if (act === "view-vmidi") toggleFloatingVmidiKeyboard(true);
        else if (act === "insert-vsti") openInsertVstiModal();
        else if (act === "insert-midi") addVirtualTrack("midi");
        else if (act === "insert-drums") addVirtualTrack("drums");
        else if (act === "insert-media") $("btn-daw-add-audio")?.click();
        else if (act === "insert-empty") app().addEmptyDawTrack?.();
        else if (act === "insert-marker") app().addDawMarkerAtPlayhead?.();
      });
    });
    document.addEventListener("click", (e) => {
      if (!e.target.closest("#daw-reaper-menubar")) closeAll();
    });
  }

  function initVmidiDragging() {
    const hdr = $("daw-vmidi-hdr");
    const win = $("daw-virtual-midi-kb");
    if (!hdr || !win || hdr.dataset.dragWired) return;
    hdr.dataset.dragWired = "1";
    win.addEventListener("pointerdown", () => {
      pro.vmidiCaptureAll = true;
      bringFloatingWindowToFront(win, win);
      updateVmidiCaptureBadge();
    });
    document.addEventListener("pointerdown", (e) => {
      if (win.classList.contains("hidden")) return;
      if (win.contains(e.target)) return;
      if (pro.vmidiCaptureAll) {
        pro.vmidiCaptureAll = false;
        win.classList.remove("is-win-focused");
        updateVmidiCaptureBadge();
      }
    }, true);
    let d = null;
    hdr.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button")) return;
      const r = win.getBoundingClientRect();
      d = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top };
      hdr.setPointerCapture?.(e.pointerId);
    });
    hdr.addEventListener("pointermove", (e) => {
      if (!d || e.pointerId !== d.id) return;
      win.style.left = `${Math.max(8, Math.min(window.innerWidth - 180, e.clientX - d.dx))}px`;
      win.style.top = `${Math.max(8, Math.min(window.innerHeight - 80, e.clientY - d.dy))}px`;
    });
    const end = (e) => { if (d && e.pointerId === d.id) d = null; };
    hdr.addEventListener("pointerup", end);
    hdr.addEventListener("pointercancel", end);
  }

  function renderVstiPickerList(vsts, query = "") {
    const listEl = $("add-vsti-list");
    if (!listEl) return;
    const q = String(query || "").trim().toLowerCase();
    const kindFilter = app().state?.vstiFilterKind || "all";
    const filtered = vsts.filter((v) => {
      if (q && !`${v.name} ${v.path}`.toLowerCase().includes(q)) return false;
      if (kindFilter === "instrument") return v.kind === "instrument" || v.kind === "hybrid" || Boolean(v.is_instrument);
      if (kindFilter === "effect") return v.kind === "effect" || v.kind === "hybrid" || Boolean(v.is_effect);
      return true;
    });
    listEl.innerHTML = "";
    if (!filtered.length) {
      listEl.innerHTML = isWebMode()
        ? '<div class="muted-sm" style="padding:16px;text-align:center;">Plugins VST3 nativos estão disponíveis apenas no app para PC.</div>'
        : '<div class="muted-sm" style="padding:16px;text-align:center;">Nenhum plugin VST3 encontrado. Clique em ↻ Re-escanear ou verifique suas pastas VST3.</div>';
      return;
    }
    const isSelectable = (p) => p.arch !== "x86" && p.status !== "quarantined";
    if (!filtered.some((p) => p.path === vmidiSelectedVst && isSelectable(p))) {
      vmidiSelectedVst = filtered.find(isSelectable)?.path || "";
    }
    filtered.forEach((p) => {
      const disabled = !isSelectable(p);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.dataset.vstPath = p.path;
      const isSel = Boolean(vmidiSelectedVst && vmidiSelectedVst === p.path && !disabled);
      btn.className = `vsti-picker-item${isSel ? " is-selected" : ""}${disabled ? " is-disabled" : ""}`;
      if (p.warning) btn.title = p.warning;

      const nameSpan = document.createElement("span");
      nameSpan.textContent = p.name || p.path;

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
        const sb = document.createElement("span");
        sb.className = "vst-status-badge vst-status-quarantined";
        sb.textContent = "Quarentena";
        if (p.warning) sb.title = p.warning;
        badges.appendChild(sb);
        const rBtn = document.createElement("span");
        rBtn.role = "button";
        rBtn.tabIndex = 0;
        rBtn.className = "btn btn-ghost btn-xs";
        rBtn.textContent = "Re-testar";
        rBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          app().retryVstPlugin?.(p.path, rBtn)?.then(() => {
            ensureVstListCached(true).then((fresh) => renderVstiPickerList(fresh, $("add-vsti-filter")?.value || ""));
          });
        });
        badges.appendChild(rBtn);
      } else if (p.status === "warning") {
        const sb = document.createElement("span");
        sb.className = "vst-status-badge vst-status-warning";
        sb.textContent = "Aviso";
        if (p.warning) sb.title = p.warning;
        badges.appendChild(sb);
      }

      btn.append(nameSpan, badges);
      btn.addEventListener("click", () => {
        if (disabled) {
          app().showToast?.(p.warning || "Este plugin está em quarentena ou é 32-bit incompatível.", "error");
          return;
        }
        vmidiSelectedVst = p.path;
        listEl.querySelectorAll(".vsti-picker-item").forEach((x) => x.classList.remove("is-selected"));
        btn.classList.add("is-selected");
      });
      btn.addEventListener("dblclick", () => {
        if (disabled) return;
        vmidiSelectedVst = p.path;
        $("btn-add-vsti-confirm")?.click();
      });
      listEl.appendChild(btn);
    });
  }

  async function openInsertVstiModal() {
    if (isWebMode()) {
      app().showToast?.("Inserção de plugins VST3 nativos está disponível apenas no app para PC.", "info");
      return;
    }
    const modal = $("modal-add-vsti");
    if (!modal) return;
    vmidiSelectedVst = "";
    modal.classList.remove("hidden");
    $("add-vsti-filter")?.focus?.({ preventScroll: true });
    const vsts = await ensureVstListCached(false);
    renderVstiPickerList(vsts, $("add-vsti-filter")?.value || "");
    $("add-vsti-filter")?.focus?.({ preventScroll: true });
  }

  let vpianoOctave = 4;
  function renderVirtualPiano() {
    const host = $("fx-win-virtual-piano");
    if (!host) return;
    if ($("vpiano-oct-label")) $("vpiano-oct-label").textContent = `C${vpianoOctave}`;
    host.innerHTML = "";
    const whiteOffsets = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19]; // C..G (12 white keys)
    const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
    const baseMidi = (vpianoOctave + 1) * 12;
    const playKey = (midi, el) => {
      el.classList.add("is-down");
      setTimeout(() => el.classList.remove("is-down"), 220);
      const tr = getSelectedTrack("midi");
      flashMidiLed();
      flashKeyEl(midi, 220);
      updateMidiMonitor(`Virtual • ${midiToName(midi)} • vel 102`);
      playTrackNote(tr, midi, 0.55, 0.85);
      recordLiveMidiNote(midi, 0.8);
    };
    whiteOffsets.forEach((off, idx) => {
      const midi = baseMidi + off;
      const k = document.createElement("div");
      k.className = "vp-key-white";
      k.dataset.midi = String(midi);
      k.textContent = off % 12 === 0 ? `C${vpianoOctave + Math.floor(off / 12)}` : names[off % 12];
      k.addEventListener("pointerdown", (e) => { e.preventDefault(); playKey(midi, k); });
      host.appendChild(k);
    });
    const whiteW = 100 / whiteOffsets.length;
    const blackMap = [
      { after: 0, off: 1 }, { after: 1, off: 3 },
      { after: 3, off: 6 }, { after: 4, off: 8 }, { after: 5, off: 10 },
      { after: 7, off: 13 }, { after: 8, off: 15 },
      { after: 10, off: 18 },
    ];
    blackMap.forEach(({ after, off }) => {
      const midi = baseMidi + off;
      const bk = document.createElement("div");
      bk.className = "vp-key-black";
      bk.dataset.midi = String(midi);
      bk.style.left = `${((after + 1) * whiteW).toFixed(2)}%`;
      bk.addEventListener("pointerdown", (e) => { e.preventDefault(); e.stopPropagation(); playKey(midi, bk); });
      host.appendChild(bk);
    });
  }

  const FALLBACK_FREE_VSTS = [
    { name: "Vital", category: "Sintetizador Wavetable", license: "Free Tier / GPLv3", description: "Sintetizador wavetable poderoso com modulação visual.", url: "https://vital.audio/" },
    { name: "Surge XT", category: "Sintetizador Híbrido", license: "GPLv3 Open Source", description: "Sintetizador profissional gratuito com +2.000 presets e efeitos.", url: "https://surge-synthesizer.github.io/" },
    { name: "Valhalla Supermassive", category: "Reverb & Delay", license: "Freeware Oficial", description: "Reverbs e delays gigantes para vocais, guitarras e pads.", url: "https://valhalladsp.com/shop/reverb/valhalla-supermassive/" },
    { name: "TDR Nova", category: "EQ Dinâmico", license: "Freeware Oficial", description: "Equalizador paramétrico dinâmico de estúdio para mix e master.", url: "https://www.tokyodawn.net/tdr-nova/" },
    { name: "Xfer OTT", category: "Compressor Multibanda", license: "Freeware Oficial", description: "Compressor up/down multibanda para presença e peso imediato.", url: "https://xferrecords.com/freeware" },
    { name: "Dragonfly Reverb", category: "Hall / Room / Plate Reverb", license: "GPLv3 Open Source", description: "Pacote completo de reverbs acústicos leves e realistas.", url: "https://michaelwillis.github.io/dragonfly-reverb/" },
    { name: "Spitfire LABS", category: "Instrumentos Acústicos", license: "Freeware Oficial", description: "Pianos, cordas, guitarras e texturas gravadas por músicos reais.", url: "https://labs.spitfireaudio.com/" },
    { name: "ChowTapeModel", category: "Saturação de Fita", license: "GPLv3 Open Source", description: "Emulação física de gravador de fita analógico.", url: "https://chowdsp.com/products.html" },
  ];

  function renderFreeVstCatalog(list) {
    const grid = $("vst-free-catalog");
    if (!grid) return;
    grid.innerHTML = "";
    list.forEach((p) => {
      const c = document.createElement("div"); c.className = "vst-cat-card";
      c.innerHTML = `<div style="display:flex;justify-content:space-between;gap:6px;"><strong>${p.name}</strong><span class="badge">${p.license}</span></div><small class="muted-sm">${p.category}</small><p>${p.description}</p><a href="${p.url}" target="_blank" rel="noopener" class="btn btn-secondary btn-xs">Site Oficial ↗</a>`;
      grid.appendChild(c);
    });
  }

  async function loadFreeVstCatalog() {
    try {
      const d = await app().apiJson("/api/daw/vst/free-catalog");
      const items = Array.isArray(d?.plugins) && d.plugins.length ? d.plugins : FALLBACK_FREE_VSTS;
      renderFreeVstCatalog(items);
    } catch {
      renderFreeVstCatalog(FALLBACK_FREE_VSTS);
    }
  }

  function bindProUi() {
    $("btn-daw-pro-rewind")?.addEventListener("click", () => app().seekMixerTo?.(0));
    $("btn-daw-pro-play")?.addEventListener("click", () => app().toggleMixerPlay?.());
    $("btn-daw-pro-stop")?.addEventListener("click", () => app().stopAndResetMixer?.());
    $("btn-daw-pro-rec")?.addEventListener("click", () => app().toggleDawRecording?.());
    $("btn-daw-pro-metro")?.addEventListener("click", () => app().toggleMetronome?.());

    $("btn-daw-project-config")?.addEventListener("click", () => {
      loadAudioDevices(false);
      loadMidiConfigUI();
      $("daw-project-config-panel")?.classList.toggle("hidden");
      if ($("proj-cfg-countin")) $("proj-cfg-countin").value = String(pro.projectConfig.count_in_bars || 0);
      if ($("proj-cfg-rec-latency")) {
        $("proj-cfg-rec-latency").value = String(pro.projectConfig.rec_latency_ms || 0);
        const ctx = app().state?.mixer?.audioCtx;
        if (ctx) {
          const estMs = Math.round(((ctx.baseLatency || 0) + (ctx.outputLatency || 0)) * 1000);
          $("proj-cfg-rec-latency").title = `0 = automático (~${estMs} ms detectado no driver atual)`;
        }
      }
    });
    $("btn-proj-cfg-save")?.addEventListener("click", async () => {
      pro.projectConfig.sample_rate = Number($("proj-cfg-sr")?.value || 48000);
      pro.projectConfig.master_format = $("proj-cfg-fmt")?.value || "wav24";
      pro.projectConfig.time_sig = $("proj-cfg-sig")?.value || "4/4";
      pro.projectConfig.key_root = Number($("proj-cfg-root")?.value || 0);
      pro.projectConfig.scale = $("proj-cfg-scale")?.value || "major";
      pro.projectConfig.count_in_bars = Math.max(0, Math.min(2, Number($("proj-cfg-countin")?.value || 0)));
      pro.projectConfig.rec_latency_ms = Math.max(-200, Math.min(400, Number($("proj-cfg-rec-latency")?.value || 0)));
      saveMidiConfigUI();
      await saveAudioSettings("proj-cfg");
      updateLcd(); renderPianoRoll(); renderChordHelper();
      await app().saveDawStateToServer?.(true);
      $("daw-project-config-panel")?.classList.add("hidden");
      app().showToast?.("Configurações de Áudio, ASIO, MIDI e Projeto salvas!");
    });
    $("btn-settings-audio-save")?.addEventListener("click", () => saveAudioSettings("settings", false));
    $("btn-settings-audio-refresh")?.addEventListener("click", () => loadAudioDevices(true));
    // Auto-save & live-apply whenever user changes any input/output dropdown!
    ["settings-audio-driver", "settings-asio-driver", "settings-audio-in", "settings-audio-out", "settings-sample-rate", "settings-buffer-size"].forEach((id) => {
      $(id)?.addEventListener("change", () => saveAudioSettings("settings", true));
    });
    ["proj-cfg-driver", "proj-cfg-asio", "proj-cfg-audio-in", "proj-cfg-audio-out", "proj-cfg-sr", "proj-cfg-buffer"].forEach((id) => {
      $(id)?.addEventListener("change", () => saveAudioSettings("proj-cfg", true));
    });
    $("btn-rack-add-vst")?.addEventListener("click", openInsertVstiModal);
    $("btn-rack-vmidi-kb")?.addEventListener("click", () => toggleFloatingVmidiKeyboard());
    $("btn-vmidi-close")?.addEventListener("click", () => toggleFloatingVmidiKeyboard(false));
    $("btn-vmidi-oct-down")?.addEventListener("click", () => {
      vmidiOctave = Math.max(1, vmidiOctave - 1);
      renderFloatingVmidiKeyboard();
    });
    $("btn-vmidi-oct-up")?.addEventListener("click", () => {
      vmidiOctave = Math.min(6, vmidiOctave + 1);
      renderFloatingVmidiKeyboard();
    });
    $("btn-add-vsti-close")?.addEventListener("click", () => $("modal-add-vsti")?.classList.add("hidden"));
    $("btn-add-vsti-cancel")?.addEventListener("click", () => $("modal-add-vsti")?.classList.add("hidden"));
    $("add-vsti-filter")?.addEventListener("input", async (e) => {
      const vsts = await ensureVstListCached(false);
      renderVstiPickerList(vsts, e.target.value || "");
    });
    $("btn-add-vsti-rescan")?.addEventListener("click", async () => {
      const vsts = await ensureVstListCached(true);
      renderVstiPickerList(vsts, $("add-vsti-filter")?.value || "");
    });
    $("btn-add-vsti-confirm")?.addEventListener("click", async () => {
      const selPath = vmidiSelectedVst;
      if (!selPath) {
        app().showToast?.("Selecione um plugin VST3 válido.", "info");
        return;
      }
      const openGui = Boolean($("add-vsti-open-gui")?.checked);
      $("modal-add-vsti")?.classList.add("hidden");
      await addVirtualTrack("midi");
      const st = app().state;
      const newest = (st?.mixer?.tracks || []).filter((t) => t.kind === "midi").slice(-1)[0];
      if (newest && selPath) {
        const vName = (cachedVstList.find((v) => v.path === selPath)?.name) || "VST3";
        newest.vstiPath = selPath;
        newest.vstStateKey = newest.vstStateKey || newest.key || "";
        newest.label = vName;
        if ($("pr-vsti-select")) $("pr-vsti-select").value = selPath;
        st.mixer.armedTrackKey = newest.key;
        st.mixer.selectedTrackKey = newest.key;
        renderChannelRack();
        syncMixerStripState(newest.key);
        app().saveDawStateToServer?.(true);
        loadRtVst(selPath, newest.vstStateKey).then(async (okRt) => {
          if (openGui && !isWebMode()) {
            toggleFloatingVmidiKeyboard(true);
            app().showToast?.(`"${vName}" AO VIVO! Troque presets e toque no Alt+B ao mesmo tempo!`, "info");
            try {
              if (okRt) {
                await app().apiJson("/api/rt/open-editor", { method: "POST" });
              } else {
                await app().apiJson("/api/daw/vst/open-editor", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ path: selPath, track_key: newest.vstStateKey }),
                });
                invalidateVstCaches(selPath);
              }
            } catch (err) {
              if (err?.quarantined || err?.status === 422) app().scanVstPlugins?.(false, false);
              app().showToast?.(err.message || "Falha ao abrir plugin VST3.", "error");
            }
          } else {
            app().showToast?.(`Faixa "${vName}" criada, armada (●) e carregada no motor em tempo real!`);
          }
        });
      }
    });
    // Authoritative CAPTURE-PHASE Keyboard Gate for Virtual Piano (#daw-virtual-midi-kb & #fx-win-virtual-piano)
    if (!window.__musiqueVmidiCaptureWired) {
      window.__musiqueVmidiCaptureWired = true;
      window.addEventListener("keydown", (e) => {
        const vstiModal = $("modal-add-vsti");
        if (e.key === "Escape" && vstiModal && !vstiModal.classList.contains("hidden")) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          vstiModal.classList.add("hidden");
          return;
        }
        const tag = (e.target && e.target.tagName) || "";
        const inField = ["INPUT", "TEXTAREA", "SELECT"].includes(tag);
        if (isVirtualPianoCaptureActive()) {
          if (inField && !$("daw-virtual-midi-kb")?.contains(e.target)) return;
          if (e.altKey && e.code === "KeyB" && !e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            toggleFloatingVmidiKeyboard();
            return;
          }
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            const kbWin = $("daw-virtual-midi-kb");
            if (kbWin && !kbWin.classList.contains("hidden")) {
              toggleFloatingVmidiKeyboard(false);
            } else {
              pro.vmidiCaptureAll = false;
              $("fx-win-virtual-piano")?.blur?.();
              updateVmidiCaptureBadge();
            }
            return;
          }
          // Unconditionally swallow ALL keys so NO background DAW shortcut leaks!
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
          const k = (e.key || "").toLowerCase();
          const fxPianoFocused = $("fx-win-virtual-piano")?.contains(document.activeElement);
          if (k === "z" || e.key === "-") {
            if (fxPianoFocused) { vpianoOctave = Math.max(1, vpianoOctave - 1); renderVirtualPiano(); }
            else { vmidiOctave = Math.max(1, vmidiOctave - 1); renderFloatingVmidiKeyboard(); }
            return;
          }
          if (k === "x" || e.key === "=" || e.key === "+") {
            if (fxPianoFocused) { vpianoOctave = Math.min(6, vpianoOctave + 1); renderVirtualPiano(); }
            else { vmidiOctave = Math.min(6, vmidiOctave + 1); renderFloatingVmidiKeyboard(); }
            return;
          }
          if (k in PC_KEY_MAP) {
            const oct = fxPianoFocused ? vpianoOctave : vmidiOctave;
            const baseMidi = (oct + 1) * 12;
            const midi = Math.max(0, Math.min(127, baseMidi + PC_KEY_MAP[k]));
            startHeldVmidiNote(e.code, midi, getSelectedTrack("midi"), fxPianoFocused ? "Virtual" : "Alt+B");
          }
          return;
        }
        if (e.altKey && e.code === "KeyB" && !e.ctrlKey && !e.metaKey) {
          if (inField) return;
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          toggleFloatingVmidiKeyboard();
        }
      }, true);

      window.addEventListener("keyup", (e) => {
        if (heldVmidiKeys.has(e.code)) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          stopHeldVmidiNote(e.code);
          return;
        }
        if (isVirtualPianoCaptureActive()) {
          const tag = (e.target && e.target.tagName) || "";
          if (!["INPUT", "TEXTAREA", "SELECT"].includes(tag)) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
          }
        }
      }, true);

      window.addEventListener("blur", () => {
        releaseAllHeldVmidiKeys();
      });
    }
    initVmidiDragging();
    initReaperMenuBar();
    $("btn-pr-rec")?.addEventListener("click", () => {
      const st = app().state;
      if (!st?.mixer) return;
      pro.prMidiRec = !pro.prMidiRec;
      const b = $("btn-pr-rec");
      if (b) b.classList.toggle("is-recording", pro.prMidiRec);
      if (pro.prMidiRec) {
        st.mixer.recording = true;
        if (!st.mixer.playing) app().toggleMixerPlay?.();
        app().showToast?.("● Gravando MIDI ao vivo no Piano Roll! Toque suas notas.", "info");
      } else {
        st.mixer.recording = false;
        if (st.mixer.playing) app().toggleMixerPlay?.();
        app().saveDawStateToServer?.(true);
        app().showToast?.("Gravação MIDI finalizada e salva!");
      }
    });
    $("btn-pr-oct-down")?.addEventListener("click", () => transposeSelectedNotes(-12));
    $("btn-pr-oct-up")?.addEventListener("click", () => transposeSelectedNotes(12));
    $("btn-pr-snap")?.addEventListener("click", () => {
      pro.prSnapEnabled = pro.prSnapEnabled === false ? true : false;
      const b = $("btn-pr-snap");
      if (b) {
        b.classList.toggle("is-active", pro.prSnapEnabled !== false);
        b.setAttribute("aria-pressed", String(pro.prSnapEnabled !== false));
        b.textContent = pro.prSnapEnabled !== false ? "Grid" : "Livre";
      }
      app().showToast?.(pro.prSnapEnabled !== false ? "Piano Roll: Grade (Snap) ativada." : "Piano Roll: Modo Livre (mova notas para qualquer posição!).", "info");
    });
    $("btn-rack-add-midi")?.addEventListener("click", () => addVirtualTrack("midi"));
    $("btn-rack-add-drum")?.addEventListener("click", () => addVirtualTrack("drums"));
    $("btn-rack-add-empty")?.addEventListener("click", () => app().addEmptyDawTrack?.());
    $("btn-rack-scan-vst")?.addEventListener("click", async () => {
      await ensureVstListCached(true);
      renderChannelRack();
      app().showToast?.(`${cachedVstList.length} plugin(s) VST3 carregado(s) no Channel Rack!`);
    });
    $("btn-rack-win-close")?.addEventListener("click", () => {
      $("dock-pane-rack")?.classList.add("hidden");
      $("dock-pane-rack")?.classList.remove("daw-detached-win");
    });
    $("btn-rack-dock-back")?.addEventListener("click", () => toggleDetachPane("dock-pane-rack"));
    $("btn-proj-midi-refresh")?.addEventListener("click", () => { loadAudioDevices(true); promptMidiPermission(); });
    $("proj-cfg-midi-in")?.addEventListener("change", (e) => {
      pro.selectedMidiInputId = e.target.value || "";
      if ($("pr-midi-in-select")) $("pr-midi-in-select").value = pro.selectedMidiInputId;
      pro.midiConfig = Object.assign({}, pro.midiConfig, { input_id: pro.selectedMidiInputId });
      try { localStorage.setItem("musique_midi_cfg_v1", JSON.stringify(pro.midiConfig)); } catch {}
      app().showToast?.(`Entrada MIDI: ${e.target.options[e.target.selectedIndex]?.text || "Todos"}`, "info");
    });
    $("pr-midi-in-select")?.addEventListener("change", (e) => {
      pro.selectedMidiInputId = e.target.value || "";
      if ($("proj-cfg-midi-in")) $("proj-cfg-midi-in").value = pro.selectedMidiInputId;
      pro.midiConfig = Object.assign({}, pro.midiConfig, { input_id: pro.selectedMidiInputId });
      try { localStorage.setItem("musique_midi_cfg_v1", JSON.stringify(pro.midiConfig)); } catch {}
      app().showToast?.(`Teclado MIDI: ${e.target.options[e.target.selectedIndex]?.text || "Todos"}`, "info");
    });
    $("proj-cfg-midi-out")?.addEventListener("change", (e) => {
      pro.midiConfig = Object.assign({}, pro.midiConfig, { output_id: e.target.value || "" });
      try { localStorage.setItem("musique_midi_cfg_v1", JSON.stringify(pro.midiConfig)); } catch {}
      app().showToast?.(`Saída MIDI: ${e.target.options[e.target.selectedIndex]?.text || "Nenhuma"}`, "info");
    });
    $("btn-pr-midi-enable")?.addEventListener("click", promptMidiPermission);
    $("btn-midi-perm-allow")?.addEventListener("click", () => {
      $("modal-midi-permission")?.classList.add("hidden");
      initWebMidi(true);
    });
    $("btn-midi-perm-cancel")?.addEventListener("click", () => {
      $("modal-midi-permission")?.classList.add("hidden");
    });
    $("btn-vpiano-oct-down")?.addEventListener("click", () => {
      vpianoOctave = Math.max(1, vpianoOctave - 1);
      renderVirtualPiano();
    });
    $("btn-vpiano-oct-up")?.addEventListener("click", () => {
      vpianoOctave = Math.min(6, vpianoOctave + 1);
      renderVirtualPiano();
    });
    $("btn-pr-fit-song")?.addEventListener("click", () => {
      const st = app().state;
      const bpm = Math.max(40, Number(st?.mixer?.targetBpm || 120));
      const beatsPerBar = getTimeSigBeats();
      const barSec = (60 / bpm) * beatsPerBar;
      const projDur = Math.max(16, Number(app().getMasterDuration?.() || 60));
      const needBars = Math.max(4, Math.min(128, Math.ceil(projDur / Math.max(0.5, barSec))));
      const tr = getSelectedTrack("midi");
      if (tr) {
        tr.bars = needBars;
        tr.loopReps = 1;
        app().saveDawStateToServer?.(true);
      }
      const sel = $("midi-bars");
      if (sel) {
        if (!Array.from(sel.options).some((o) => Number(o.value) === needBars)) {
          const opt = document.createElement("option");
          opt.value = String(needBars);
          opt.textContent = `${needBars} comp.`;
          sel.appendChild(opt);
        }
        sel.value = String(needBars);
      }
      renderPianoRoll();
      app().showToast?.(`Piano Roll expandido para ${needBars} compassos (música inteira)!`);
    });
    $("proj-cfg-midi-in")?.addEventListener("change", (e) => { pro.selectedMidiInputId = e.target.value || ""; });

    $("btn-daw-set-grid-origin")?.addEventListener("click", () => {
      const cur = Number(app().state?.mixer?.currentTime || 0);
      app().setGridOffset?.(cur);
      app().showToast?.(`Compasso 1.1 alinhado em ${cur.toFixed(2)}s!`);
    });
    $("btn-daw-reset-grid-origin")?.addEventListener("click", () => {
      app().setGridOffset?.(0);
      app().showToast?.("Origem do compasso 1.1 zerada (0.00s).");
    });

    const toggleExpand = () => {
      const dock = $("daw-studio-dock");
      if (!dock) return;
      $("daw-dock-body")?.classList.remove("hidden");
      dock.classList.remove("is-collapsed");
      dock.classList.toggle("is-expanded");
      if (pro.activeDockTab === "pianoroll" && !pro.prScrolledOnce) scrollPianoRollToC4();
    };
    $("btn-dock-expand")?.addEventListener("click", toggleExpand);
    $("btn-pr-popout")?.addEventListener("click", () => toggleDetachPane("dock-pane-pianoroll"));
    $("btn-pr-dock-back")?.addEventListener("click", () => toggleDetachPane("dock-pane-pianoroll"));
    $("btn-pr-win-close")?.addEventListener("click", () => { stopPrPreview(); $("dock-pane-pianoroll")?.classList.add("hidden"); });
    $("btn-drum-popout")?.addEventListener("click", () => toggleDetachPane("dock-pane-drums"));
    $("btn-drum-dock-back")?.addEventListener("click", () => toggleDetachPane("dock-pane-drums"));
    $("btn-drum-win-close")?.addEventListener("click", () => { stopDrumPreview(); $("dock-pane-drums")?.classList.add("hidden"); });
    $("btn-drum-preview-play")?.addEventListener("click", toggleDrumPreview);
    $("btn-pr-preview-play")?.addEventListener("click", togglePrPreview);
    $("btn-drum-loop-all")?.addEventListener("click", () => {
      const tr = getSelectedTrack("drums");
      if (!tr) return;
      tr.loopAll = tr.loopAll === false ? true : false;
      const b = $("btn-drum-loop-all");
      if (b) { b.classList.toggle("is-active", tr.loopAll !== false); b.setAttribute("aria-pressed", String(tr.loopAll !== false)); }
      app().positionVirtualClip?.(tr, app().getMasterDuration?.());
    });
    $("btn-pr-loop-all")?.addEventListener("click", () => {
      const tr = getSelectedTrack("midi");
      if (!tr) return;
      tr.loopAll = tr.loopAll === false ? true : false;
      const b = $("btn-pr-loop-all");
      if (b) { b.classList.toggle("is-active", tr.loopAll !== false); b.setAttribute("aria-pressed", String(tr.loopAll !== false)); }
      app().positionVirtualClip?.(tr, app().getMasterDuration?.());
    });
    $("btn-tools-popout")?.addEventListener("click", () => toggleDetachPane("dock-pane-tools"));
    $("btn-tools-dock-back")?.addEventListener("click", () => toggleDetachPane("dock-pane-tools"));
    $("btn-pr-vsti-gui")?.addEventListener("click", () => openVstiGui("pr-vsti-select"));
    $("btn-drum-vsti-gui")?.addEventListener("click", () => openVstiGui("drum-vsti-select"));
    $("daw-cloud-search")?.addEventListener("input", (e) => renderCloudDrawerItems(e.target.value));
    initDetachedWindowDragging();
    $("btn-dock-collapse")?.addEventListener("click", () => {
      const dock = $("daw-studio-dock");
      const body = $("daw-dock-body");
      if (!dock || !body) return;
      dock.classList.remove("is-expanded");
      const collapsed = body.classList.toggle("hidden");
      dock.classList.toggle("is-collapsed", collapsed);
    });
    document.querySelectorAll(".dock-tab").forEach((b) => {
      b.addEventListener("click", () => openDockTab(b.dataset.dock));
    });

    // Piano Roll Controls
    $("midi-instrument")?.addEventListener("change", (e) => {
      const tr = getSelectedTrack("midi");
      if (tr) { tr.instrument = e.target.value; updateTrackPreviewLabel(tr); app().saveDawStateToServer?.(true); }
    });
    $("midi-bars")?.addEventListener("change", (e) => {
      const tr = getSelectedTrack("midi");
      if (tr) { tr.bars = Number(e.target.value || 1); app().saveDawStateToServer?.(true); }
      renderPianoRoll();
    });
    $("pr-quantize-grid")?.addEventListener("change", (e) => {
      pro.quantizeDiv = Number(e.target.value || 0);
      app().setGridDiv?.(pro.quantizeDiv);
      renderPianoRoll();
    });
    $("pr-quantize-strength")?.addEventListener("change", (e) => {
      pro.quantizeStrength = Number(e.target.value || 1.0);
    });
    $("btn-pr-quantize")?.addEventListener("click", quantizeSelectedOrAll);
    $("btn-pr-auto-quantize")?.addEventListener("click", () => {
      pro.autoQuantize = !pro.autoQuantize;
      $("btn-pr-auto-quantize")?.classList.toggle("is-active", pro.autoQuantize);
      $("btn-pr-auto-quantize")?.setAttribute("aria-pressed", String(pro.autoQuantize));
    });
    $("btn-pr-scale-lock")?.addEventListener("click", () => {
      pro.scaleLock = !pro.scaleLock;
      if ($("midi-scale-lock")) $("midi-scale-lock").checked = pro.scaleLock;
      $("btn-pr-scale-lock")?.classList.toggle("is-active", pro.scaleLock);
      $("btn-pr-scale-lock")?.setAttribute("aria-pressed", String(pro.scaleLock));
      renderPianoRoll();
    });
    $("btn-pr-pc-keys")?.addEventListener("click", togglePcMidi);
    $("btn-pr-dup")?.addEventListener("click", duplicateSelectedNotes);
    $("btn-pr-del")?.addEventListener("click", deleteSelectedNotes);
    $("btn-midi-auto-chords")?.addEventListener("click", () => {
      const tr = getSelectedTrack("midi");
      if (!tr) { app().showToast?.("Crie uma faixa MIDI primeiro.", "info"); return; }
      const sc = SCALES[pro.projectConfig.scale] || SCALES.major;
      const beatsPerBar = getTimeSigBeats();
      const totalBeats = Math.max(1, Number(tr.bars || 1)) * beatsPerBar;
      const chordDur = totalBeats / 4;
      const base = 60 + pro.projectConfig.key_root;
      const newNotes = [];
      [0, 4, 5, 3].forEach((rd, ci) => {
        const d = rd % sc.intervals.length;
        const st = ci * chordDur;
        [0, 2, 4].forEach((tri) => {
          const i = (d + tri) % sc.intervals.length;
          const midi = base + sc.intervals[i] + (d + tri >= sc.intervals.length ? 12 : 0);
          newNotes.push({ id: makeNoteId(), midi, start: Math.round(st * 64) / 64, duration: Math.round(chordDur * 0.96 * 64) / 64, velocity: 0.82 });
        });
      });
      tr.notes = newNotes;
      pro.selectedNoteIds.clear();
      updateTrackPreviewLabel(tr);
      renderPianoRoll();
      app().saveDawStateToServer?.(true);
    });
    $("btn-midi-clear")?.addEventListener("click", () => {
      const tr = getSelectedTrack("midi");
      if (tr) { tr.notes = []; pro.selectedNoteIds.clear(); updateTrackPreviewLabel(tr); renderPianoRoll(); app().saveDawStateToServer?.(true); }
    });
    $("btn-midi-render")?.addEventListener("click", () => renderSelectedVirtualToWav("midi"));

    // Drum Controls
    $("drum-preset")?.addEventListener("change", (e) => {
      const p = DRUM_PRESETS[e.target.value];
      const tr = getSelectedTrack("drums");
      if (!p || !tr) return;
      tr.pattern = clonePattern(p, pro.drumStepsCount);
      updateTrackPreviewLabel(tr);
      renderDrumGrid();
      app().saveDawStateToServer?.(true);
      e.target.value = "";
    });
    $("drum-steps-count")?.addEventListener("change", (e) => {
      pro.drumStepsCount = Number(e.target.value) === 32 ? 32 : 16;
      renderDrumGrid();
      const tr = getSelectedTrack("drums");
      if (tr) { updateTrackPreviewLabel(tr); app().saveDawStateToServer?.(true); }
    });
    $("drum-swing")?.addEventListener("input", (e) => {
      const tr = getSelectedTrack("drums");
      if (tr) tr.swing = Number(e.target.value || 0);
    });
    $("btn-drum-humanize")?.addEventListener("click", () => {
      const tr = getSelectedTrack("drums");
      if (!tr || !tr.pattern) return;
      DRUM_ROWS.forEach((r) => {
        const arr = tr.pattern[r.key] || [];
        for (let i = 0; i < arr.length; i++) {
          if (arr[i] > 0) arr[i] = (i % 4 === 0) ? 2 : 1;
        }
      });
      renderDrumGrid();
      app().saveDawStateToServer?.(true);
      app().showToast?.("Acentos de groove aplicados nos tempos fortes!");
    });
    $("btn-drum-clear")?.addEventListener("click", () => {
      const tr = getSelectedTrack("drums");
      if (!tr) return;
      tr.pattern = clonePattern({}, pro.drumStepsCount);
      updateTrackPreviewLabel(tr);
      renderDrumGrid();
      app().saveDawStateToServer?.(true);
    });
    $("btn-drum-render")?.addEventListener("click", () => renderSelectedVirtualToWav("drums"));

    $("btn-tuner-toggle")?.addEventListener("click", toggleTuner);

    // Piano Roll Pro Toolset & Zoom Bindings
    document.querySelectorAll(".pr-tool-btn[data-pr-tool]").forEach((btn) => {
      btn.addEventListener("click", () => setPrTool(btn.dataset.prTool));
    });
    $("btn-pr-undo")?.addEventListener("click", undoPianoRoll);
    $("btn-pr-redo")?.addEventListener("click", redoPianoRoll);
    $("btn-pr-cut")?.addEventListener("click", cutSelectedNotes);
    $("btn-pr-copy")?.addEventListener("click", () => copySelectedNotes(false));
    $("btn-pr-paste")?.addEventListener("click", pasteNotesAtPlayhead);
    $("btn-pr-select-all")?.addEventListener("click", selectAllNotes);
    $("btn-pr-zoom-out")?.addEventListener("click", () => setPrZoom((pro.prPxPerBeat || 64) * 0.72));
    $("btn-pr-zoom-in")?.addEventListener("click", () => setPrZoom((pro.prPxPerBeat || 64) / 0.72));
    $("btn-pr-fit-all")?.addEventListener("click", () => {
      fitAllPianoRoll();
      app().showToast?.("Piano Roll ajustado para visualizar todos os compassos.", "info");
    });
    $("btn-pr-fit-sel")?.addEventListener("click", fitSelectionPianoRoll);
    $("btn-pr-semi-down")?.addEventListener("click", () => transposeSelectedNotes(-1));
    $("btn-pr-semi-up")?.addEventListener("click", () => transposeSelectedNotes(1));
    $("btn-pr-half-len")?.addEventListener("click", () => scaleNoteLengths(0.5));
    $("btn-pr-double-len")?.addEventListener("click", () => scaleNoteLengths(2.0));
    $("btn-pr-legato")?.addEventListener("click", legatoSelectedNotes);
    $("btn-pr-humanize")?.addEventListener("click", humanizeSelectedNotes);
    $("btn-pr-vel-toggle")?.addEventListener("click", () => {
      pro.prVelOpen = !pro.prVelOpen;
      $("pr-vel-wrap")?.classList.toggle("hidden", !pro.prVelOpen);
      const b = $("btn-pr-vel-toggle");
      if (b) {
        b.classList.toggle("is-active", pro.prVelOpen);
        b.setAttribute("aria-pressed", String(pro.prVelOpen));
      }
      if (pro.prVelOpen) requestAnimationFrame(renderVelocityLane);
    });
    $("pr-vsti-select")?.addEventListener("change", async (e) => {
      const tr = getSelectedTrack("midi");
      if (!tr) return;
      const prev = tr.vstiPath || "";
      tr.vstiPath = e.target.value || "";
      tr.vstStateKey = tr.vstStateKey || tr.key || "";
      if (prev && prev !== tr.vstiPath && _rtLoadedVstPath === prev) {
        await closeRtEditorIfOpen();
      }
      if (tr.vstiPath && !isWebMode()) {
        loadRtVst(tr.vstiPath, tr.vstStateKey);
      }
      syncMixerStripState(tr.key);
      app().saveDawStateToServer?.(true);
    });

    // Keyboard editing inside Piano Roll + optional PC-keyboard piano
    document.addEventListener("keydown", (e) => {
      if (isVirtualPianoCaptureActive()) return;
      if (["INPUT", "TEXTAREA", "SELECT"].includes((e.target && e.target.tagName) || "")) return;
      const prPane = $("dock-pane-pianoroll");
      const inPianoRoll = prPane && !prPane.classList.contains("hidden");

      if (inPianoRoll) {
        const mod = e.ctrlKey || e.metaKey;
        const kl = (e.key || "").toLowerCase();
        if (mod && kl === "z" && !e.shiftKey) { e.preventDefault(); undoPianoRoll(); return; }
        if ((mod && kl === "y") || (mod && e.shiftKey && kl === "z")) { e.preventDefault(); redoPianoRoll(); return; }
        if (mod && kl === "a") { e.preventDefault(); selectAllNotes(); return; }
        if (mod && kl === "c" && pro.selectedNoteIds.size) { e.preventDefault(); copySelectedNotes(false); return; }
        if (mod && kl === "x" && pro.selectedNoteIds.size) { e.preventDefault(); cutSelectedNotes(); return; }
        if (mod && kl === "v" && pro.prClipboard.length) { e.preventDefault(); pasteNotesAtPlayhead(); return; }
        if (mod && kl === "d" && pro.selectedNoteIds.size) { e.preventDefault(); duplicateSelectedNotes(); return; }
        if (!mod && !e.altKey) {
          if (e.key === "1") { setPrTool("draw"); return; }
          if (e.key === "2") { setPrTool("select"); return; }
          if (e.key === "3") { setPrTool("erase"); return; }
          if (e.key === "4") { setPrTool("slice"); return; }
        }
        if ((e.key === "Delete" || e.key === "Backspace") && pro.selectedNoteIds.size) {
          e.preventDefault(); deleteSelectedNotes(); return;
        }
        if (e.key === "ArrowUp" && pro.selectedNoteIds.size) {
          e.preventDefault(); transposeSelectedNotes(e.shiftKey ? 12 : 1); return;
        }
        if (e.key === "ArrowDown" && pro.selectedNoteIds.size) {
          e.preventDefault(); transposeSelectedNotes(e.shiftKey ? -12 : -1); return;
        }
        if (e.key === "ArrowLeft" && pro.selectedNoteIds.size) {
          e.preventDefault(); nudgeSelectedNotes(-(pro.quantizeDiv || 0.25)); return;
        }
        if (e.key === "ArrowRight" && pro.selectedNoteIds.size) {
          e.preventDefault(); nudgeSelectedNotes(pro.quantizeDiv || 0.25); return;
        }
      }

      if (!pro.pcMidiEnabled || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = (e.key || "").toLowerCase();
      if (!(k in PC_KEY_MAP) || !inPianoRoll) return;
      const tr = getSelectedTrack("midi");
      const midi = 60 + PC_KEY_MAP[k];
      flashMidiLed();
      flashKeyEl(midi, 200);
      playTrackNote(tr, midi, 0.45, 0.85);
      recordLiveMidiNote(midi, 0.85);
    });

    bindPianoRollCanvas();
    populateVstiSelects();
    renderVirtualPiano();
    loadAudioDevices(false);
    updateMidiConnectionBadge();
    updateLcd();
  }

  window.MusiqueStudioPro = {
    onMixerOpened(meta) {
      if (meta?.project_config) pro.projectConfig = Object.assign({}, pro.projectConfig, meta.project_config);
      else if (meta?.daw_state?.project_config) pro.projectConfig = Object.assign({}, pro.projectConfig, meta.daw_state.project_config);
      updateLcd();
      populateVstiSelects();
      renderConsoleMixer();
      renderChordHelper();
      openDockTab("console");
      if (pro.audioSettings?.audio_output) applyAudioOutputDevice(pro.audioSettings.audio_output, false);
      if ($("dock-active-track-label")) $("dock-active-track-label").textContent = "Console Master & Faixas";
    },
    onTick(curSec) {
      if ($("daw-lcd-time")) $("daw-lcd-time").textContent = fmtLcdTime(curSec);
    },
    onSeek(sec) {
      pro.lastGlobalStep = -1;
      const tracks = app().state?.mixer?.tracks || [];
      tracks.forEach((t) => { t._lastLocalBeat = -1; t._lastDrumStep = -1; });
      sendRtPanic();
      updatePlayheadVisuals(Number(sec || 0));
    },
    onPlaybackTick,
    onPlaybackStop,
    selectVirtualTrack,
    openDockTab,
    dockAllDetached,
    renderMidiClipPreview,
    populateVstiSelects,
    addMidiTrack: () => addVirtualTrack("midi"),
    addDrumTrack: () => addVirtualTrack("drums"),
    quantizeNow: quantizeSelectedOrAll,
    togglePcMidi,
    syncGridDivFromTimeline(divVal) {
      pro.quantizeDiv = Number(divVal || 0);
      if ($("pr-quantize-grid")) $("pr-quantize-grid").value = String(pro.quantizeDiv);
      if (!$("dock-pane-pianoroll")?.classList.contains("hidden")) renderPianoRoll();
    },
    isVirtualPianoCaptureActive,
    isPcKeyboardMidiActive(key) {
      if (isVirtualPianoCaptureActive()) return true;
      if (!pro.pcMidiEnabled || $("dock-pane-pianoroll")?.classList.contains("hidden")) return false;
      return String(key || "").toLowerCase() in PC_KEY_MAP;
    },
    isPianoRollFocused() {
      return !$("dock-pane-pianoroll")?.classList.contains("hidden") && pro.selectedNoteIds.size > 0;
    },
    bringFloatingWindowToFront,
    syncMixerStripState,
    invalidateVstCaches,
    refreshVstiPicker() {
      renderVstiPickerList(cachedVstList, $("add-vsti-filter")?.value || "");
    },
    toggleCloudDrawer,
    loadAudioDevices,
    renderChannelRack,
    previewVstiNote,
    applyAudioOutputDevice,
    getPreferredAudioInputConstraint,
    renderConsoleMixer,
    loadFreeVstCatalog,
    getProjectConfig: () => Object.assign({}, pro.projectConfig),
    getTimeSig: () => String(pro.projectConfig?.time_sig || "4/4"),
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bindProUi);
  else bindProUi();
})();
