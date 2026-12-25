/* Musique Studio Pro v5.2 — Track-Bound Live-Synced MIDI Piano Roll & Drum Sequencer,
 * Real Windows Audio/ASIO Settings (Config + DAW), Integrated Project Cloud Drawer,
 * Chromatic Tuner, Diatonic Chord Helper & Vertical Console Mixer.
 */
(() => {
  const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const NOTE_NAMES_PT = ["Dó", "Dó#", "Ré", "Ré#", "Mi", "Fá", "Fá#", "Sol", "Sol#", "Lá", "Lá#", "Si"];
  const BLACK_SEMITONES = new Set([1, 3, 6, 8, 10]);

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
      kick: [1,0,0,0, 1,0,0,0, 1,0,0,0, 1,0,0,0],
      snare: [0,0,0,0, 1,0,0,0, 0,0,0,0, 1,0,0,0],
      clap: [0,0,0,0, 0,0,0,0, 0,0,0,0, 1,0,0,0],
      ch: [1,0,1,0, 1,0,1,0, 1,0,1,0, 1,0,1,0],
      oh: [0,0,0,0, 0,0,0,0, 0,0,0,0, 0,0,1,0],
      perc: [0,0,0,0, 0,0,0,1, 0,0,0,0, 0,0,0,0],
    },
    trap: {
      kick: [1,0,0,0, 0,0,1,0, 0,0,1,0, 0,0,0,0],
      snare: [0,0,0,0, 0,0,0,0, 1,0,0,0, 0,0,0,0],
      clap: [0,0,0,0, 1,0,0,0, 1,0,0,0, 1,0,0,0],
      ch: [1,1,1,1, 1,0,1,1, 1,1,1,1, 1,1,1,0],
      oh: [0,0,0,0, 0,0,0,0, 0,0,0,0, 0,0,1,0],
      perc: [0,0,0,1, 0,0,0,0, 0,0,0,1, 0,1,0,0],
    },
    lofi: {
      kick: [1,0,0,0, 0,0,0,1, 0,0,1,0, 0,0,0,0],
      snare: [0,0,0,0, 1,0,0,0, 0,0,0,0, 1,0,0,0],
      clap: [0,0,0,0, 0,0,0,0, 0,0,0,0, 0,0,0,0],
      ch: [1,0,1,0, 1,0,1,0, 1,0,1,0, 1,0,1,0],
      oh: [0,0,0,0, 0,0,0,0, 0,0,0,1, 0,0,0,0],
      perc: [0,0,0,0, 0,0,1,0, 0,0,0,0, 0,0,1,0],
    },
    funkbr: {
      kick: [1,0,0,1, 0,0,1,0, 1,0,0,1, 0,0,1,0],
      snare: [0,0,0,0, 1,0,0,0, 0,0,0,0, 1,0,0,1],
      clap: [0,0,1,0, 0,0,0,1, 0,0,1,0, 0,0,0,0],
      ch: [1,1,0,1, 1,1,0,1, 1,1,0,1, 1,1,0,1],
      oh: [0,0,0,0, 0,0,0,0, 0,0,0,0, 0,0,0,1],
      perc: [0,0,1,0, 0,1,0,0, 0,0,1,0, 0,1,0,0],
    },
    reggaeton: {
      kick: [1,0,0,0, 1,0,0,0, 1,0,0,0, 1,0,0,0],
      snare: [0,0,0,1, 0,0,1,0, 0,0,0,1, 0,0,1,0],
      clap: [0,0,0,0, 0,0,0,0, 0,0,0,0, 0,0,0,0],
      ch: [1,0,1,0, 1,0,1,0, 1,0,1,0, 1,0,1,0],
      oh: [0,0,0,0, 0,0,0,0, 0,0,0,0, 0,0,0,0],
      perc: [0,0,0,0, 0,0,0,0, 0,0,0,0, 0,0,0,1],
    },
    house: {
      kick: [1,0,0,0, 1,0,0,0, 1,0,0,0, 1,0,0,0],
      snare: [0,0,0,0, 1,0,0,0, 0,0,0,0, 1,0,0,0],
      clap: [0,0,0,0, 1,0,0,0, 0,0,0,0, 1,0,0,0],
      ch: [0,0,1,0, 0,0,1,0, 0,0,1,0, 0,0,1,0],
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
    },
    selectedTrackKey: "",
    scaleLock: true,
    lastGlobalStep: -1,
    midiAccess: null,
    selectedMidiInputId: "",
    tuner: { active: false, stream: null, ctx: null, analyser: null, raf: null },
  };

  function clonePattern(p) {
    const out = {};
    DRUM_ROWS.forEach((r) => {
      out[r.key] = Array.isArray(p?.[r.key]) && p[r.key].length === 16 ? [...p[r.key]] : Array(16).fill(0);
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

  function isTrackAudible(track) {
    const tracks = app().state?.mixer?.tracks || [];
    const anySolo = tracks.some((t) => t.solo);
    return anySolo ? Boolean(track.solo && !track.muted) : !track.muted;
  }

  function midiToFreq(m) {
    return 440 * Math.pow(2, (m - 69) / 12);
  }

  function isMidiInScale(midi) {
    const sc = SCALES[pro.projectConfig.scale] || SCALES.major;
    const rel = ((midi % 12) - pro.projectConfig.key_root + 12) % 12;
    return sc.intervals.includes(rel);
  }

  function fmtLcdTime(sec) {
    sec = Math.max(0, Number(sec || 0));
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    const cs = Math.floor((sec - Math.floor(sec)) * 100);
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
  }

  /* ==================== SYNTH & DRUM ENGINE ==================== */
  function playSynthNote(ctx, midi, instrument = "piano", startTime = null, duration = 0.36, velocity = 0.22) {
    if (!ctx) return;
    const t0 = startTime !== null ? startTime : ctx.currentTime;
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
      out.gain.exponentialRampToValueAtTime(0.001, t0 + duration * 1.4);
      oscs.push(o1, o2);
    } else if (instrument === "rhodes") {
      const o1 = ctx.createOscillator(); o1.type = "sine"; o1.frequency.setValueAtTime(freq, t0);
      const o2 = ctx.createOscillator(); o2.type = "sine"; o2.frequency.setValueAtTime(freq * 3, t0);
      const g2 = ctx.createGain(); g2.gain.setValueAtTime(0.14, t0); g2.gain.exponentialRampToValueAtTime(0.001, t0 + 0.12);
      o1.connect(out); o2.connect(g2); g2.connect(out);
      out.gain.linearRampToValueAtTime(velocity * 0.9, t0 + 0.012);
      out.gain.exponentialRampToValueAtTime(0.001, t0 + duration * 1.7);
      oscs.push(o1, o2);
    } else if (instrument === "lead") {
      const o1 = ctx.createOscillator(); o1.type = "sawtooth"; o1.frequency.setValueAtTime(freq, t0);
      const o2 = ctx.createOscillator(); o2.type = "square"; o2.frequency.setValueAtTime(freq * 1.004, t0);
      const flt = ctx.createBiquadFilter(); flt.type = "lowpass"; flt.frequency.setValueAtTime(2200, t0); flt.Q.value = 3;
      o1.connect(flt); o2.connect(flt); flt.connect(out);
      out.gain.linearRampToValueAtTime(velocity * 0.42, t0 + 0.012);
      out.gain.exponentialRampToValueAtTime(0.001, t0 + duration * 1.15);
      oscs.push(o1, o2);
    } else if (instrument === "bass") {
      const o1 = ctx.createOscillator(); o1.type = "sawtooth"; o1.frequency.setValueAtTime(freq / 2, t0);
      const flt = ctx.createBiquadFilter(); flt.type = "lowpass"; flt.frequency.setValueAtTime(340, t0);
      o1.connect(flt); flt.connect(out);
      out.gain.linearRampToValueAtTime(velocity * 0.95, t0 + 0.01);
      out.gain.exponentialRampToValueAtTime(0.001, t0 + duration * 1.15);
      oscs.push(o1);
    } else {
      const o1 = ctx.createOscillator(); o1.type = "sawtooth"; o1.frequency.setValueAtTime(freq, t0);
      const o2 = ctx.createOscillator(); o2.type = "triangle"; o2.frequency.setValueAtTime(freq * 0.996, t0);
      const flt = ctx.createBiquadFilter(); flt.type = "lowpass"; flt.frequency.setValueAtTime(1100, t0);
      o1.connect(flt); o2.connect(flt); flt.connect(out);
      out.gain.linearRampToValueAtTime(velocity * 0.4, t0 + 0.08);
      out.gain.exponentialRampToValueAtTime(0.001, t0 + duration * 2.0);
      oscs.push(o1, o2);
    }
    const stopAt = t0 + duration * 2.1 + 0.04;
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
    const gs = Math.max(0.02, Math.min(1.5, gainScale));
    if (key === "kick") {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.type = "sine"; o.frequency.setValueAtTime(145, t0); o.frequency.exponentialRampToValueAtTime(40, t0 + 0.14);
      g.gain.setValueAtTime(0.7 * gs, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.28);
      o.connect(g); g.connect(ctx.destination); o.start(t0); o.stop(t0 + 0.3);
    } else if (key === "snare") {
      const n = ctx.createBufferSource(); n.buffer = makeNoiseBuffer(ctx, 0.2);
      const flt = ctx.createBiquadFilter(); flt.type = "highpass"; flt.frequency.value = 1200;
      const g = ctx.createGain(); g.gain.setValueAtTime(0.3 * gs, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.16);
      n.connect(flt); flt.connect(g); g.connect(ctx.destination); n.start(t0);
      const o = ctx.createOscillator(); const og = ctx.createGain();
      o.type = "triangle"; o.frequency.setValueAtTime(190, t0); o.frequency.exponentialRampToValueAtTime(110, t0 + 0.08);
      og.gain.setValueAtTime(0.25 * gs, t0); og.gain.exponentialRampToValueAtTime(0.001, t0 + 0.1);
      o.connect(og); og.connect(ctx.destination); o.start(t0); o.stop(t0 + 0.12);
    } else if (key === "clap") {
      const n = ctx.createBufferSource(); n.buffer = makeNoiseBuffer(ctx, 0.18);
      const flt = ctx.createBiquadFilter(); flt.type = "bandpass"; flt.frequency.value = 1800; flt.Q.value = 1.6;
      const g = ctx.createGain(); g.gain.setValueAtTime(0.32 * gs, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.15);
      n.connect(flt); flt.connect(g); g.connect(ctx.destination); n.start(t0);
    } else if (key === "ch" || key === "oh") {
      const dur = key === "oh" ? 0.24 : 0.06;
      const n = ctx.createBufferSource(); n.buffer = makeNoiseBuffer(ctx, dur);
      const flt = ctx.createBiquadFilter(); flt.type = "highpass"; flt.frequency.value = 6500;
      const g = ctx.createGain(); g.gain.setValueAtTime(0.16 * gs, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
      n.connect(flt); flt.connect(g); g.connect(ctx.destination); n.start(t0);
    } else {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.type = "sine"; o.frequency.setValueAtTime(620, t0); o.frequency.exponentialRampToValueAtTime(340, t0 + 0.07);
      g.gain.setValueAtTime(0.2 * gs, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.09);
      o.connect(g); g.connect(ctx.destination); o.start(t0); o.stop(t0 + 0.1);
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

  function updateTrackPreviewLabel(t) {
    if (!t?.previewTitleEl) return;
    if (t.kind === "midi") {
      t.previewTitleEl.textContent = `MIDI • ${t.instrument || "piano"} (${t.notes ? t.notes.size : 0} notas)`;
    } else if (t.kind === "drums") {
      let hits = 0;
      if (t.pattern) Object.values(t.pattern).forEach((arr) => { if (Array.isArray(arr)) hits += arr.filter(Boolean).length; });
      t.previewTitleEl.textContent = `Bateria • ${hits} batida(s) (16 steps)`;
    }
  }

  function openDockTab(tabName) {
    const dock = $("daw-studio-dock");
    if (!dock) return;
    dock.classList.remove("hidden");
    $("daw-dock-body")?.classList.remove("hidden");
    document.querySelectorAll(".dock-tab").forEach((x) => x.classList.toggle("active", x.dataset.dock === tabName));
    document.querySelectorAll(".dock-pane").forEach((p) => p.classList.toggle("hidden", p.id !== `dock-pane-${tabName}`));
    if (tabName === "console") renderConsoleMixer();
    if (tabName === "tools") renderChordHelper();
  }

  function selectVirtualTrack(track) {
    if (!track) return;
    pro.selectedTrackKey = track.key;
    document.querySelectorAll(".midi-lane-preview, .drum-lane-preview").forEach((el) => {
      el.classList.toggle("is-selected", el.dataset.trackKey === track.key);
    });
    if (track.kind === "midi") {
      if (!track.notes) track.notes = new Set();
      if ($("midi-instrument")) $("midi-instrument").value = track.instrument || "piano";
      if ($("midi-octave")) $("midi-octave").value = String(track.octave || 4);
      if ($("midi-bars")) $("midi-bars").value = String(track.bars || 1);
      if ($("dock-active-track-label")) $("dock-active-track-label").textContent = `Editando: ${track.label} (sincronizado)`;
      openDockTab("pianoroll");
      renderPianoRoll();
      renderVirtualPiano();
    } else if (track.kind === "drums") {
      if (!track.pattern) track.pattern = clonePattern(DRUM_PRESETS.pop);
      if ($("drum-swing")) $("drum-swing").value = String(track.swing || 0);
      if ($("dock-active-track-label")) $("dock-active-track-label").textContent = `Editando: ${track.label} (sincronizado)`;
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
      ? { key, kind: "midi", label, filename: "", empty: false, offset: 0, instrument: "piano", octave: 4, bars: 1, notes: [] }
      : { key, kind: "drums", label, filename: "", empty: false, offset: 0, bars: 1, swing: 0, pattern: clonePattern(DRUM_PRESETS.pop) };

    if (app().saveDawStateToServer) {
      // Save current state plus new virtual track
      const curStateTracks = (st.mixer.tracks || []).map((t) => ({
        key: t.key, kind: t.kind || (t.empty ? "empty" : "audio"),
        label: t.label, filename: (t.empty || t.kind === "midi" || t.kind === "drums") ? "" : (t.filename || ""),
        empty: Boolean(t.empty && t.kind !== "midi" && t.kind !== "drums"),
        offset: Math.max(0, Number(t.offset || 0)),
        instrument: t.instrument, octave: t.octave, bars: t.bars,
        notes: t.kind === "midi" ? Array.from(t.notes || []) : undefined,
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
      app().showToast?.(`Faixa "${label}" criada! Dê Play para tocar junto com a música.`);
    }
  }

  /* ==================== LIVE SONG-SYNCED SEQUENCER (LOCKED TO GRID 1.1) ==================== */
  function playSyncedMetroClick(accent) {
    const ctx = getCtx();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = accent ? 1050 : 720;
    g.gain.setValueAtTime(accent ? 0.16 : 0.08, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.045);
    osc.connect(g); g.connect(ctx.destination);
    osc.start(); osc.stop(ctx.currentTime + 0.055);
  }

  function onPlaybackTick(curSec, isPlaying) {
    if (!isPlaying) return;
    const st = app().state;
    const gridOff = Math.max(0, Number(st?.mixer?.gridOffset || 0));
    const tracks = st?.mixer?.tracks || [];
    const virtuals = tracks.filter((t) => t.kind === "midi" || t.kind === "drums");
    const metroOn = Boolean(st?.mixer?.metronomeEnabled);
    if (!virtuals.length && !metroOn) return;

    const stepSec = 60 / getBpm() / 4;
    const relSongSec = curSec - gridOff;
    if (relSongSec < 0) return;

    const globalStep = Math.floor(relSongSec / stepSec);
    if (globalStep === pro.lastGlobalStep) return;
    pro.lastGlobalStep = globalStep;
    const ctx = getCtx();
    const master = Number(st?.mixer?.master ?? 1);

    // Sample-accurate metronome locked to Bar 1.1!
    if (metroOn && globalStep % 4 === 0) {
      playSyncedMetroClick((globalStep / 4) % 4 === 0);
    }

    for (const tr of virtuals) {
      if (!isTrackAudible(tr)) continue;
      const localSec = relSongSec - Math.max(0, Number(tr.offset || 0));
      if (localSec < 0) continue;
      const trVol = Math.max(0, Number(tr.volume ?? 0.6)) * master;
      if (trVol <= 0.005) continue;

      if (tr.kind === "midi" && tr.notes && tr.notes.size) {
        const totalSteps = Math.max(1, Number(tr.bars || 1)) * 16;
        const ls = Math.floor(localSec / stepSec) % totalSteps;
        tr.notes.forEach((k) => {
          const [mStr, sStr] = k.split(":");
          if (Number(sStr) === ls) {
            playSynthNote(ctx, Number(mStr), tr.instrument || "piano", null, stepSec * 2.2, 0.35 * trVol);
          }
        });
        if (tr.key === pro.selectedTrackKey) {
          document.querySelectorAll("#piano-roll-grid .pr-cell.playhead").forEach((c) => c.classList.remove("playhead"));
          document.querySelectorAll(`#piano-roll-grid .pr-cell[data-step="${ls}"]`).forEach((c) => c.classList.add("playhead"));
        }
      } else if (tr.kind === "drums" && tr.pattern) {
        const ls = Math.floor(localSec / stepSec) % 16;
        DRUM_ROWS.forEach((r) => {
          if (tr.pattern[r.key]?.[ls]) playDrumHit(ctx, r.key, null, trVol);
        });
        if (tr.key === pro.selectedTrackKey) {
          document.querySelectorAll("#drum-grid .drum-step.playhead").forEach((c) => c.classList.remove("playhead"));
          document.querySelectorAll(`#drum-grid .drum-step[data-step="${ls}"]`).forEach((c) => c.classList.add("playhead"));
        }
      }
    }
  }

  function onPlaybackStop() {
    pro.lastGlobalStep = -1;
    document.querySelectorAll("#piano-roll-grid .pr-cell.playhead, #drum-grid .drum-step.playhead").forEach((c) => c.classList.remove("playhead"));
  }

  /* ==================== PIANO ROLL & VIRTUAL PIANO ==================== */
  function renderPianoRoll() {
    const grid = $("piano-roll-grid");
    if (!grid) return;
    const tr = getSelectedTrack("midi");
    const bars = tr ? Math.max(1, Number(tr.bars || 1)) : 1;
    const octave = tr ? Number(tr.octave || 4) : 4;
    const notes = tr?.notes || new Set();
    const totalSteps = bars * 16;
    const baseMidi = (octave + 1) * 12;
    grid.innerHTML = "";
    for (let offset = 15; offset >= 0; offset--) {
      const midi = baseMidi + offset;
      const semi = midi % 12;
      const isBlack = BLACK_SEMITONES.has(semi);
      const inScale = isMidiInScale(midi);
      const row = document.createElement("div"); row.className = "pr-row";
      const keyBtn = document.createElement("button");
      keyBtn.type = "button";
      keyBtn.className = `pr-key${isBlack ? " is-black" : ""}${pro.scaleLock && inScale ? " in-scale" : ""}`;
      keyBtn.textContent = `${NOTE_NAMES[semi]}${Math.floor(midi / 12) - 1}`;
      keyBtn.addEventListener("pointerdown", () => playSynthNote(getCtx(), midi, tr?.instrument || "piano"));
      const stepsWrap = document.createElement("div"); stepsWrap.className = "pr-steps";
      for (let s = 0; s < totalSteps; s++) {
        const cell = document.createElement("button");
        cell.type = "button";
        const k = `${midi}:${s}`;
        cell.dataset.step = String(s);
        cell.className = "pr-cell" + (s % 4 === 0 ? " bar-start" : "") + (pro.scaleLock && inScale ? " in-scale" : "") + (notes.has(k) ? " active" : "");
        cell.addEventListener("click", () => {
          if (!tr) { app().showToast?.("Clique em '+ MIDI' no topo para criar uma faixa MIDI primeiro.", "info"); return; }
          if (!tr.notes) tr.notes = new Set();
          if (tr.notes.has(k)) { tr.notes.delete(k); cell.classList.remove("active"); }
          else { tr.notes.add(k); cell.classList.add("active"); playSynthNote(getCtx(), midi, tr.instrument || "piano", null, 0.25); }
          updateTrackPreviewLabel(tr);
          app().saveDawStateToServer?.(true);
        });
        stepsWrap.appendChild(cell);
      }
      row.append(keyBtn, stepsWrap);
      grid.appendChild(row);
    }
  }

  function renderVirtualPiano() {
    const wrap = $("virtual-piano-keys");
    if (!wrap) return;
    const tr = getSelectedTrack("midi");
    const octave = tr ? Number(tr.octave || 4) : 4;
    wrap.innerHTML = "";
    const startMidi = (octave + 1) * 12;
    for (let i = 0; i < 25; i++) {
      const midi = startMidi + i;
      const semi = midi % 12;
      const isBlack = BLACK_SEMITONES.has(semi);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `vp-key${isBlack ? " black" : ""}${isMidiInScale(midi) ? " in-scale" : ""}`;
      if (!isBlack) btn.textContent = NOTE_NAMES[semi];
      btn.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        btn.classList.add("pressed");
        flashMidiLed();
        const activeTr = getSelectedTrack("midi");
        playSynthNote(getCtx(), midi, activeTr?.instrument || "piano", null, 0.5);
        // Live recording onto MIDI track while song plays!
        const st = app().state;
        if (activeTr && st?.mixer?.playing && st?.mixer?.recording) {
          const stepSec = 60 / getBpm() / 4;
          const totalSteps = Math.max(1, Number(activeTr.bars || 1)) * 16;
          const ls = Math.floor(Math.max(0, Number(st.mixer.currentTime || 0) - Number(activeTr.offset || 0)) / stepSec) % totalSteps;
          activeTr.notes.add(`${midi}:${ls}`);
          updateTrackPreviewLabel(activeTr);
          renderPianoRoll();
        }
      });
      const rel = () => btn.classList.remove("pressed");
      btn.addEventListener("pointerup", rel); btn.addEventListener("pointerleave", rel); btn.addEventListener("pointercancel", rel);
      wrap.appendChild(btn);
    }
  }

  function renderDrumGrid() {
    const grid = $("drum-grid");
    if (!grid) return;
    const tr = getSelectedTrack("drums");
    if (tr && !tr.pattern) tr.pattern = clonePattern(DRUM_PRESETS.pop);
    const pat = tr?.pattern || clonePattern(DRUM_PRESETS.pop);
    grid.innerHTML = "";
    for (const r of DRUM_ROWS) {
      const row = document.createElement("div"); row.className = "drum-row";
      const lbl = document.createElement("span"); lbl.className = "drum-lbl"; lbl.textContent = r.label;
      row.appendChild(lbl);
      const arr = pat[r.key] || Array(16).fill(0);
      for (let s = 0; s < 16; s++) {
        const b = document.createElement("button");
        b.type = "button"; b.dataset.step = String(s);
        b.className = `drum-step${s % 4 === 0 ? " beat-start" : ""}${arr[s] ? " active" : ""}`;
        b.addEventListener("click", () => {
          if (!tr) { app().showToast?.("Clique em '+ Bateria' no topo para criar uma faixa primeiro.", "info"); return; }
          tr.pattern[r.key][s] = tr.pattern[r.key][s] ? 0 : 1;
          b.classList.toggle("active", Boolean(tr.pattern[r.key][s]));
          if (tr.pattern[r.key][s]) playDrumHit(getCtx(), r.key);
          updateTrackPreviewLabel(tr);
          app().saveDawStateToServer?.(true);
        });
        row.appendChild(b);
      }
      grid.appendChild(row);
    }
  }

  async function renderSelectedVirtualToWav(kind) {
    const tr = getSelectedTrack(kind);
    if (!tr || !app().state?.mixer?.folder) { app().showToast?.("Selecione uma faixa primeiro.", "info"); return; }
    const stepSec = 60 / getBpm() / 4;
    const totalSteps = kind === "midi" ? Math.max(1, Number(tr.bars || 1)) * 16 : 16;
    const dur = totalSteps * stepSec + 1.0;
    const sr = pro.projectConfig.sample_rate || 48000;
    const off = new OfflineAudioContext(2, Math.ceil(sr * dur), sr);
    if (kind === "midi") {
      (tr.notes || new Set()).forEach((k) => {
        const [mStr, sStr] = k.split(":");
        playSynthNote(off, Number(mStr), tr.instrument || "piano", Number(sStr) * stepSec, stepSec * 2.2);
      });
    } else {
      for (let s = 0; s < 16; s++) {
        DRUM_ROWS.forEach((r) => { if (tr.pattern?.[r.key]?.[s]) playDrumHit(off, r.key, s * stepSec); });
      }
    }
    const wav = encodeAudioBufferToWavBlob(await off.startRendering());
    const fd = new FormData();
    fd.append("folder", app().state.mixer.folder);
    fd.append("file", wav, `${tr.label.replace(/\s+/g, "_")}_${getBpm()}bpm.wav`);
    const res = await fetch("/api/daw/track/upload", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Falha ao congelar WAV.");
    await app().loadLibrary?.();
    if (data.stems) app().openMixer?.(data.stems);
    app().showToast?.("Faixa congelada em WAV!");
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

  async function loadAudioDevices(refresh = false) {
    try {
      const d = await app().apiJson(`/api/audio/devices${refresh ? "?refresh=true" : ""}`);
      const s = d.settings || {};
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
      if ($("settings-asio-status")) {
        $("settings-asio-status").textContent = asioList.length
          ? `${asioList.length} driver(s) ASIO detectado(s): ${asioList.join(", ")}`
          : "Nenhum driver ASIO no Registro do Windows — usando WASAPI/DirectSound.";
      }
      if (refresh) app().showToast?.(`Drivers atualizados (${asioList.length} ASIO).`);
    } catch {}
  }

  async function saveAudioSettings(prefix = "settings") {
    const isProj = prefix === "proj-cfg";
    const payload = {
      audio_driver: $(isProj ? "proj-cfg-driver" : "settings-audio-driver")?.value || "WASAPI",
      asio_driver: $(isProj ? "proj-cfg-asio" : "settings-asio-driver")?.value || "",
      audio_input: $(isProj ? "proj-cfg-audio-in" : "settings-audio-in")?.value || "",
      audio_output: $(isProj ? "proj-cfg-audio-out" : "settings-audio-out")?.value || "",
      sample_rate: Number($(isProj ? "proj-cfg-sr" : "settings-sample-rate")?.value || 48000),
      buffer_size: Number($(isProj ? "proj-cfg-buffer" : "settings-buffer-size")?.value || 256),
    };
    try {
      await app().apiJson("/api/audio/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      pro.projectConfig.sample_rate = payload.sample_rate;
      updateLcd();
      if (!isProj) app().showToast?.("Configurações de Áudio / ASIO salvas!");
    } catch (err) {
      app().showToast?.(err.message || "Falha ao salvar áudio.", "error");
    }
  }

  /* ==================== INTEGRATED PROJECT CLOUD DRAWER ==================== */
  async function toggleCloudDrawer() {
    const dr = $("daw-cloud-drawer");
    if (!dr) return;
    dr.classList.toggle("hidden");
    if (dr.classList.contains("hidden")) return;
    const list = $("daw-cloud-drawer-list");
    if (!list) return;
    try {
      const d = await app().apiJson("/api/community/tracks");
      const rows = (d.tracks || []).slice(0, 12);
      if (!rows.length) {
        list.innerHTML = '<small class="muted-sm">Nenhuma sessão na nuvem ainda.</small>';
        return;
      }
      list.innerHTML = "";
      rows.forEach((tr) => {
        const chip = document.createElement("div");
        chip.className = "daw-cloud-chip";
        const st = document.createElement("strong"); st.textContent = tr.title || "Sem título";
        const sm = document.createElement("small"); sm.className = "muted-sm";
        sm.textContent = `por ${tr.shared_by || "Anônimo"}${tr.bpm ? ` • ${Math.round(tr.bpm)} BPM` : ""}`;
        const btn = document.createElement("button");
        btn.type = "button"; btn.className = "btn btn-secondary btn-xs";
        btn.textContent = tr.installed ? "Abrir Sessão" : "Baixar & Abrir";
        btn.addEventListener("click", async () => {
          try {
            const res = await app().apiJson(`/api/community/import/${encodeURIComponent(tr.id)}`, { method: "POST" });
            await app().loadLibrary?.();
            if (res.stems) app().openMixer?.(res.stems);
            dr.classList.add("hidden");
            app().showToast?.(`"${tr.title}" aberta no Studio!`);
          } catch (e) {
            app().showToast?.(e.message || "Erro ao abrir da nuvem.", "error");
          }
        });
        chip.append(st, sm, btn);
        list.appendChild(chip);
      });
    } catch {
      list.innerHTML = '<small class="muted-sm">Falha ao carregar nuvem.</small>';
    }
  }

  /* ==================== LCD, CONSOLE, CHORDS, TUNER, MIDI & CATALOG ==================== */
  function updateLcd() {
    const cfg = pro.projectConfig;
    const scLabel = (SCALES[cfg.scale] || SCALES.major).label;
    if ($("daw-lcd-sr")) {
      const khz = cfg.sample_rate === 44100 ? "44.1k" : `${Math.round(cfg.sample_rate / 1000)}k`;
      const bits = cfg.master_format === "wav24" ? "24b" : cfg.master_format === "flac" ? "FLAC" : cfg.master_format === "mp3" ? "320k" : "16b";
      $("daw-lcd-sr").textContent = `${khz}/${bits}`;
    }
    if ($("chord-helper-key")) $("chord-helper-key").textContent = `${NOTE_NAMES[cfg.key_root]} ${scLabel}`;
  }

  function renderConsoleMixer() {
    const box = $("daw-console-strips");
    if (!box) return;
    const st = app().state;
    const tracks = st?.mixer?.tracks || [];
    box.innerHTML = "";

    // Pinned left MASTER strip (REAPER style!)
    const mast = document.createElement("div");
    mast.className = "reaper-strip master";
    const mTop = document.createElement("div"); mTop.className = "reaper-strip-top";
    const mVal = document.createElement("small"); mVal.className = "muted-sm"; mVal.textContent = `${Math.round((st?.mixer?.master ?? 1) * 100)}%`;
    mTop.appendChild(mVal);
    const mMid = document.createElement("div"); mMid.className = "reaper-strip-mid";
    const mVu = document.createElement("div"); mVu.className = "reaper-vu-track";
    const mVuFill = document.createElement("div"); mVuFill.className = "reaper-vu-fill"; mVuFill.id = "reaper-master-vu";
    mVu.appendChild(mVuFill);
    const mFader = document.createElement("input");
    mFader.type = "range"; mFader.className = "console-fader"; mFader.min = "0"; mFader.max = "1"; mFader.step = "0.01"; mFader.value = String(st?.mixer?.master ?? 1);
    mFader.addEventListener("input", () => {
      st.mixer.master = Number(mFader.value);
      mVal.textContent = `${Math.round(st.mixer.master * 100)}%`;
      app().applyMixerVolumes?.();
    });
    mMid.append(mFader, mVu);
    const mFoot = document.createElement("div"); mFoot.className = "reaper-strip-foot"; mFoot.textContent = "MASTER";
    mast.append(mTop, mMid, mFoot);
    box.appendChild(mast);

    if (!tracks.length) return;
    tracks.forEach((t, idx) => {
      const ch = document.createElement("div");
      ch.className = "reaper-strip";
      ch.style.setProperty("--track-color", t.color || "#e89c4f");

      const top = document.createElement("div"); top.className = "reaper-strip-top";
      const val = document.createElement("small"); val.className = "muted-sm"; val.textContent = `${Math.round((t.volume ?? 0.5) * 100)}%`;
      const btns = document.createElement("div"); btns.className = "reaper-strip-btns";
      const mBtn = document.createElement("button"); mBtn.type = "button"; mBtn.className = `ms-btn${t.muted ? " active-mute" : ""}`; mBtn.textContent = "M";
      mBtn.addEventListener("click", () => { t.muted = !t.muted; mBtn.classList.toggle("active-mute", t.muted); app().applyMixerVolumes?.(); });
      const sBtn = document.createElement("button"); sBtn.type = "button"; sBtn.className = `ms-btn${t.solo ? " active-solo" : ""}`; sBtn.textContent = "S";
      sBtn.addEventListener("click", () => { t.solo = !t.solo; sBtn.classList.toggle("active-solo", t.solo); app().applyMixerVolumes?.(); });
      const fxBtn = document.createElement("button"); fxBtn.type = "button"; fxBtn.className = "ms-btn"; fxBtn.textContent = "FX";
      fxBtn.title = "Abrir FX / VST3 desta faixa";
      fxBtn.addEventListener("click", () => t.fxBtn?.click());
      btns.append(mBtn, sBtn, fxBtn);
      top.append(val, btns);

      const mid = document.createElement("div"); mid.className = "reaper-strip-mid";
      const f = document.createElement("input"); f.type = "range"; f.className = "console-fader"; f.min = "0"; f.max = "1"; f.step = "0.01"; f.value = String(t.volume ?? 0.5);
      f.addEventListener("input", () => {
        t.volume = Number(f.value);
        if (t.slider) t.slider.value = String(t.volume);
        if (t.pctEl) t.pctEl.textContent = `${Math.round(t.volume * 100)}%`;
        val.textContent = `${Math.round(t.volume * 100)}%`;
        app().applyMixerVolumes?.();
      });
      const vu = document.createElement("div"); vu.className = "reaper-vu-track";
      const vuFill = document.createElement("div"); vuFill.className = "reaper-vu-fill";
      t.consoleVuFill = vuFill;
      vu.appendChild(vuFill);
      mid.append(f, vu);

      const foot = document.createElement("div"); foot.className = "reaper-strip-foot";
      foot.innerHTML = `${String(t.label || t.key).replace(/</g, "&lt;")}<span class="reaper-strip-num">${idx + 1}</span>`;
      ch.append(top, mid, foot);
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
          if ($("tuner-note")) $("tuner-note").textContent = `${NOTE_NAMES[(m % 12 + 12) % 12]}${Math.floor(m / 12) - 1}`;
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

  function bindMidiInputs() {
    const sel = $("proj-cfg-midi-in");
    if (!sel || !pro.midiAccess) return;
    sel.innerHTML = "";
    const inputs = Array.from(pro.midiAccess.inputs.values());
    if (!inputs.length) { sel.innerHTML = '<option value="">Nenhum MIDI</option>'; return; }
    const all = document.createElement("option"); all.value = ""; all.textContent = `Todos (${inputs.length})`; sel.appendChild(all);
    inputs.forEach((inp) => {
      const o = document.createElement("option"); o.value = inp.id; o.textContent = inp.name || "MIDI"; sel.appendChild(o);
      inp.onmidimessage = (ev) => {
        if (pro.selectedMidiInputId && inp.id !== pro.selectedMidiInputId) return;
        const [st, note, vel] = ev.data || [];
        if ((st & 0xf0) === 0x90 && vel > 0) {
          flashMidiLed();
          const tr = getSelectedTrack("midi");
          playSynthNote(getCtx(), note, tr?.instrument || "piano", null, 0.6, Math.max(0.1, vel / 127) * 0.4);
          if (tr && app().state?.mixer?.playing && app().state?.mixer?.recording) {
            const stepSec = 60 / getBpm() / 4;
            const totalSteps = Math.max(1, Number(tr.bars || 1)) * 16;
            const ls = Math.floor(Math.max(0, Number(app().state.mixer.currentTime || 0) - Number(tr.offset || 0)) / stepSec) % totalSteps;
            tr.notes.add(`${note}:${ls}`);
            updateTrackPreviewLabel(tr);
            renderPianoRoll();
          }
        }
      };
    });
  }

  async function initWebMidi(notify = false) {
    if (!navigator.requestMIDIAccess) return;
    try {
      pro.midiAccess = await navigator.requestMIDIAccess();
      pro.midiAccess.onstatechange = bindMidiInputs;
      bindMidiInputs();
      if (notify) app().showToast?.(`${pro.midiAccess.inputs.size} dispositivo(s) MIDI.`);
    } catch {}
  }

  async function loadFreeVstCatalog() {
    const grid = $("vst-free-catalog");
    if (!grid) return;
    try {
      const d = await app().apiJson("/api/daw/vst/free-catalog");
      grid.innerHTML = "";
      (d?.plugins || []).forEach((p) => {
        const c = document.createElement("div"); c.className = "vst-cat-card";
        c.innerHTML = `<div style="display:flex;justify-content:space-between;gap:6px;"><strong>${p.name}</strong><span class="badge">${p.license}</span></div><small class="muted-sm">${p.category}</small><p>${p.description}</p><a href="${p.url}" target="_blank" rel="noopener" class="btn btn-secondary btn-xs">Site Oficial ↗</a>`;
        grid.appendChild(c);
      });
    } catch {}
  }

  function bindProUi() {
    $("btn-daw-pro-rewind")?.addEventListener("click", () => app().seekMixerTo?.(0));
    $("btn-daw-pro-play")?.addEventListener("click", () => app().toggleMixerPlay?.());
    $("btn-daw-pro-stop")?.addEventListener("click", () => app().stopAndResetMixer?.());
    $("btn-daw-pro-rec")?.addEventListener("click", () => app().toggleDawRecording?.());
    $("btn-daw-pro-metro")?.addEventListener("click", () => app().toggleMetronome?.());

    $("btn-daw-project-config")?.addEventListener("click", () => {
      loadAudioDevices(false);
      $("daw-project-config-panel")?.classList.toggle("hidden");
    });
    $("btn-proj-cfg-save")?.addEventListener("click", async () => {
      pro.projectConfig.sample_rate = Number($("proj-cfg-sr")?.value || 48000);
      pro.projectConfig.master_format = $("proj-cfg-fmt")?.value || "wav24";
      pro.projectConfig.time_sig = $("proj-cfg-sig")?.value || "4/4";
      pro.projectConfig.key_root = Number($("proj-cfg-root")?.value || 0);
      pro.projectConfig.scale = $("proj-cfg-scale")?.value || "major";
      await saveAudioSettings("proj-cfg");
      updateLcd(); renderPianoRoll(); renderVirtualPiano(); renderChordHelper();
      await app().saveDawStateToServer?.(true);
      $("daw-project-config-panel")?.classList.add("hidden");
      app().showToast?.("Configurações de Áudio, ASIO e Projeto salvas!");
    });
    $("btn-settings-audio-save")?.addEventListener("click", () => saveAudioSettings("settings"));
    $("btn-settings-audio-refresh")?.addEventListener("click", () => loadAudioDevices(true));
    $("btn-proj-midi-refresh")?.addEventListener("click", () => { loadAudioDevices(true); initWebMidi(true); });
    $("proj-cfg-midi-in")?.addEventListener("change", (e) => { pro.selectedMidiInputId = e.target.value || ""; });

    $("btn-daw-set-grid-origin")?.addEventListener("click", () => {
      const cur = Number(app().state?.mixer?.currentTime || 0);
      app().setGridOffset?.(cur);
      app().showToast?.(`Compasso 1.1 alinhado em ${cur.toFixed(2)}s! Metrônomo, MIDI e Bateria sincronizados.`);
    });
    $("btn-daw-reset-grid-origin")?.addEventListener("click", () => {
      app().setGridOffset?.(0);
      app().showToast?.("Início do compasso 1.1 zerado (0.00s).");
    });

    $("btn-dock-collapse")?.addEventListener("click", () => {
      const dock = $("daw-studio-dock");
      const body = $("daw-dock-body");
      if (!dock || !body) return;
      const collapsed = body.classList.toggle("hidden");
      dock.classList.toggle("is-collapsed", collapsed);
    });
    document.querySelectorAll(".dock-tab").forEach((b) => {
      b.addEventListener("click", () => openDockTab(b.dataset.dock));
    });

    // MIDI track controls
    $("midi-instrument")?.addEventListener("change", (e) => {
      const tr = getSelectedTrack("midi");
      if (tr) { tr.instrument = e.target.value; updateTrackPreviewLabel(tr); app().saveDawStateToServer?.(true); }
    });
    $("midi-octave")?.addEventListener("change", (e) => {
      const tr = getSelectedTrack("midi");
      if (tr) { tr.octave = Number(e.target.value || 4); app().saveDawStateToServer?.(true); }
      renderPianoRoll(); renderVirtualPiano();
    });
    $("midi-bars")?.addEventListener("change", (e) => {
      const tr = getSelectedTrack("midi");
      if (tr) { tr.bars = Number(e.target.value || 1); app().saveDawStateToServer?.(true); }
      renderPianoRoll();
    });
    $("midi-scale-lock")?.addEventListener("change", (e) => { pro.scaleLock = Boolean(e.target.checked); renderPianoRoll(); });
    $("btn-midi-auto-chords")?.addEventListener("click", () => {
      const tr = getSelectedTrack("midi");
      if (!tr) { app().showToast?.("Crie uma faixa MIDI primeiro.", "info"); return; }
      tr.notes = new Set();
      const sc = SCALES[pro.projectConfig.scale] || SCALES.major;
      const base = (Number(tr.octave || 4) + 1) * 12 + pro.projectConfig.key_root;
      const sp = (Math.max(1, Number(tr.bars || 1)) * 16) / 4;
      [0, 4, 5, 3].forEach((rd, ci) => {
        const d = rd % sc.intervals.length;
        const st = Math.floor(ci * sp);
        [0, 2, 4].forEach((tri) => {
          const i = (d + tri) % sc.intervals.length;
          tr.notes.add(`${base + sc.intervals[i] + (d + tri >= sc.intervals.length ? 12 : 0)}:${st}`);
        });
      });
      updateTrackPreviewLabel(tr);
      renderPianoRoll();
      app().saveDawStateToServer?.(true);
    });
    $("btn-midi-clear")?.addEventListener("click", () => {
      const tr = getSelectedTrack("midi");
      if (tr) { tr.notes = new Set(); updateTrackPreviewLabel(tr); renderPianoRoll(); app().saveDawStateToServer?.(true); }
    });
    $("btn-midi-render")?.addEventListener("click", () => renderSelectedVirtualToWav("midi"));

    // Drum track controls
    $("drum-preset")?.addEventListener("change", (e) => {
      const p = DRUM_PRESETS[e.target.value];
      const tr = getSelectedTrack("drums");
      if (!p || !tr) return;
      tr.pattern = clonePattern(p);
      updateTrackPreviewLabel(tr);
      renderDrumGrid();
      app().saveDawStateToServer?.(true);
      e.target.value = "";
    });
    $("drum-swing")?.addEventListener("input", (e) => {
      const tr = getSelectedTrack("drums");
      if (tr) tr.swing = Number(e.target.value || 0);
    });
    $("btn-drum-clear")?.addEventListener("click", () => {
      const tr = getSelectedTrack("drums");
      if (!tr) return;
      tr.pattern = clonePattern({});
      updateTrackPreviewLabel(tr);
      renderDrumGrid();
      app().saveDawStateToServer?.(true);
    });
    $("btn-drum-render")?.addEventListener("click", () => renderSelectedVirtualToWav("drums"));

    $("btn-tuner-toggle")?.addEventListener("click", toggleTuner);

    document.addEventListener("keydown", (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (["INPUT", "TEXTAREA", "SELECT"].includes((e.target && e.target.tagName) || "")) return;
      const k = e.key.toLowerCase();
      if (!(k in PC_KEY_MAP)) return;
      const dock = $("daw-studio-dock");
      const pane = $("dock-pane-pianoroll");
      if (!dock || dock.classList.contains("hidden") || !pane || pane.classList.contains("hidden")) return;
      const tr = getSelectedTrack("midi");
      const midi = (Number(tr?.octave || 4) + 1) * 12 + PC_KEY_MAP[k];
      flashMidiLed();
      playSynthNote(getCtx(), midi, tr?.instrument || "piano", null, 0.45);
    });

    loadAudioDevices(false);
    initWebMidi(false);
    updateLcd();
  }

  window.MusiqueStudioPro = {
    onMixerOpened(meta) {
      if (meta?.project_config) pro.projectConfig = Object.assign({}, pro.projectConfig, meta.project_config);
      else if (meta?.daw_state?.project_config) pro.projectConfig = Object.assign({}, pro.projectConfig, meta.daw_state.project_config);
      updateLcd();
      renderConsoleMixer();
      renderChordHelper();
      openDockTab("console");
      if ($("dock-active-track-label")) $("dock-active-track-label").textContent = "Console Master & Faixas";
    },
    onTick(curSec) {
      if ($("daw-lcd-time")) $("daw-lcd-time").textContent = fmtLcdTime(curSec);
    },
    onPlaybackTick,
    onPlaybackStop,
    selectVirtualTrack,
    addMidiTrack: () => addVirtualTrack("midi"),
    addDrumTrack: () => addVirtualTrack("drums"),
    toggleCloudDrawer,
    loadAudioDevices,
    renderConsoleMixer,
    loadFreeVstCatalog,
    getProjectConfig: () => Object.assign({}, pro.projectConfig),
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bindProUi);
  else bindProUi();
})();
