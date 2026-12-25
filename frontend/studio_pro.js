/* Musique Studio Pro — Piano Roll, Polyphonic Web Audio Synth, Web MIDI,
 * 16-Step 808 Beat Maker, Vertical Console Mixer, Chromatic Tuner,
 * Diatonic Chord Helper, Scales & Project Settings.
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
      kick:  [1,0,0,0, 1,0,0,0, 1,0,0,0, 1,0,0,0],
      snare: [0,0,0,0, 1,0,0,0, 0,0,0,0, 1,0,0,0],
      clap:  [0,0,0,0, 0,0,0,0, 0,0,0,0, 1,0,0,0],
      ch:    [1,0,1,0, 1,0,1,0, 1,0,1,0, 1,0,1,0],
      oh:    [0,0,0,0, 0,0,0,0, 0,0,0,0, 0,0,1,0],
      perc:  [0,0,0,0, 0,0,0,1, 0,0,0,0, 0,0,0,0],
    },
    trap: {
      kick:  [1,0,0,0, 0,0,1,0, 0,0,1,0, 0,0,0,0],
      snare: [0,0,0,0, 0,0,0,0, 1,0,0,0, 0,0,0,0],
      clap:  [0,0,0,0, 1,0,0,0, 1,0,0,0, 1,0,0,0],
      ch:    [1,1,1,1, 1,0,1,1, 1,1,1,1, 1,1,1,0],
      oh:    [0,0,0,0, 0,0,0,0, 0,0,0,0, 0,0,1,0],
      perc:  [0,0,0,1, 0,0,0,0, 0,0,0,1, 0,1,0,0],
    },
    lofi: {
      kick:  [1,0,0,0, 0,0,0,1, 0,0,1,0, 0,0,0,0],
      snare: [0,0,0,0, 1,0,0,0, 0,0,0,0, 1,0,0,0],
      clap:  [0,0,0,0, 0,0,0,0, 0,0,0,0, 0,0,0,0],
      ch:    [1,0,1,0, 1,0,1,0, 1,0,1,0, 1,0,1,0],
      oh:    [0,0,0,0, 0,0,0,0, 0,0,0,1, 0,0,0,0],
      perc:  [0,0,0,0, 0,0,1,0, 0,0,0,0, 0,0,1,0],
    },
    funkbr: {
      kick:  [1,0,0,1, 0,0,1,0, 1,0,0,1, 0,0,1,0],
      snare: [0,0,0,0, 1,0,0,0, 0,0,0,0, 1,0,0,1],
      clap:  [0,0,1,0, 0,0,0,1, 0,0,1,0, 0,0,0,0],
      ch:    [1,1,0,1, 1,1,0,1, 1,1,0,1, 1,1,0,1],
      oh:    [0,0,0,0, 0,0,0,0, 0,0,0,0, 0,0,0,1],
      perc:  [0,0,1,0, 0,1,0,0, 0,0,1,0, 0,1,0,0],
    },
    reggaeton: {
      kick:  [1,0,0,0, 1,0,0,0, 1,0,0,0, 1,0,0,0],
      snare: [0,0,0,1, 0,0,1,0, 0,0,0,1, 0,0,1,0],
      clap:  [0,0,0,0, 0,0,0,0, 0,0,0,0, 0,0,0,0],
      ch:    [1,0,1,0, 1,0,1,0, 1,0,1,0, 1,0,1,0],
      oh:    [0,0,0,0, 0,0,0,0, 0,0,0,0, 0,0,0,0],
      perc:  [0,0,0,0, 0,0,0,0, 0,0,0,0, 0,0,0,1],
    },
    house: {
      kick:  [1,0,0,0, 1,0,0,0, 1,0,0,0, 1,0,0,0],
      snare: [0,0,0,0, 1,0,0,0, 0,0,0,0, 1,0,0,0],
      clap:  [0,0,0,0, 1,0,0,0, 0,0,0,0, 1,0,0,0],
      ch:    [0,0,1,0, 0,0,1,0, 0,0,1,0, 0,0,1,0],
      oh:    [0,0,1,0, 0,0,1,0, 0,0,1,0, 0,0,1,0],
      perc:  [0,0,0,1, 0,0,0,0, 0,1,0,0, 0,0,1,0],
    },
  };

  const PC_KEY_MAP = {
    a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12,
  };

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
    midi: {
      instrument: "piano",
      octave: 4,
      bars: 1,
      scaleLock: true,
      notes: new Set(), // "midiNote:step"
      playing: false,
      step: 0,
      timer: null,
      access: null,
      selectedInputId: "",
    },
    drums: {
      pattern: {},
      swing: 0,
      playing: false,
      step: 0,
      timer: null,
    },
    tuner: {
      active: false,
      stream: null,
      ctx: null,
      analyser: null,
      raf: null,
    },
  };

  function initEmptyDrumPattern() {
    DRUM_ROWS.forEach((r) => {
      pro.drums.pattern[r.key] = Array(16).fill(0);
    });
  }
  initEmptyDrumPattern();
  Object.entries(DRUM_PRESETS.pop).forEach(([k, v]) => {
    pro.drums.pattern[k] = [...v];
  });

  function getCtx() {
    const a = app();
    if (a.ensureAudioContext) {
      const ctx = a.ensureAudioContext();
      if (ctx) return ctx;
    }
    if (!pro._fallbackCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) pro._fallbackCtx = new AC();
    }
    if (pro._fallbackCtx && pro._fallbackCtx.state === "suspended") {
      pro._fallbackCtx.resume().catch(() => {});
    }
    return pro._fallbackCtx;
  }

  function getBpm() {
    const st = app().state;
    return Math.max(40, Math.min(240, Number(st?.mixer?.targetBpm || 120)));
  }

  function midiToFreq(m) {
    return 440 * Math.pow(2, (m - 69) / 12);
  }

  function isMidiInScale(midi) {
    const scaleDef = SCALES[pro.projectConfig.scale] || SCALES.major;
    const rel = ((midi % 12) - pro.projectConfig.key_root + 12) % 12;
    return scaleDef.intervals.includes(rel);
  }

  function fmtLcdTime(sec) {
    sec = Math.max(0, Number(sec || 0));
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    const cs = Math.floor((sec - Math.floor(sec)) * 100);
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
  }

  /* ==================== SYNTH & DRUM ENGINE ==================== */
  function playSynthNote(ctx, midi, instrument = "piano", startTime = null, duration = 0.38, velocity = 0.25) {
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
      out.gain.exponentialRampToValueAtTime(0.001, t0 + duration * 1.45);
      oscs.push(o1, o2);
    } else if (instrument === "rhodes") {
      const o1 = ctx.createOscillator(); o1.type = "sine"; o1.frequency.setValueAtTime(freq, t0);
      const o2 = ctx.createOscillator(); o2.type = "sine"; o2.frequency.setValueAtTime(freq * 3, t0);
      const g2 = ctx.createGain(); g2.gain.setValueAtTime(0.14, t0); g2.gain.exponentialRampToValueAtTime(0.001, t0 + 0.12);
      o1.connect(out); o2.connect(g2); g2.connect(out);
      out.gain.linearRampToValueAtTime(velocity * 0.9, t0 + 0.012);
      out.gain.exponentialRampToValueAtTime(0.001, t0 + duration * 1.8);
      oscs.push(o1, o2);
    } else if (instrument === "lead") {
      const o1 = ctx.createOscillator(); o1.type = "sawtooth"; o1.frequency.setValueAtTime(freq, t0);
      const o2 = ctx.createOscillator(); o2.type = "square"; o2.frequency.setValueAtTime(freq * 1.004, t0);
      const flt = ctx.createBiquadFilter(); flt.type = "lowpass"; flt.frequency.setValueAtTime(2200, t0); flt.Q.value = 3;
      o1.connect(flt); o2.connect(flt); flt.connect(out);
      out.gain.linearRampToValueAtTime(velocity * 0.45, t0 + 0.015);
      out.gain.exponentialRampToValueAtTime(0.001, t0 + duration * 1.15);
      oscs.push(o1, o2);
    } else if (instrument === "bass") {
      const o1 = ctx.createOscillator(); o1.type = "sawtooth"; o1.frequency.setValueAtTime(freq / 2, t0);
      const flt = ctx.createBiquadFilter(); flt.type = "lowpass"; flt.frequency.setValueAtTime(340, t0);
      o1.connect(flt); flt.connect(out);
      out.gain.linearRampToValueAtTime(velocity * 0.95, t0 + 0.01);
      out.gain.exponentialRampToValueAtTime(0.001, t0 + duration * 1.2);
      oscs.push(o1);
    } else {
      // Warm Pad
      const o1 = ctx.createOscillator(); o1.type = "sawtooth"; o1.frequency.setValueAtTime(freq, t0);
      const o2 = ctx.createOscillator(); o2.type = "triangle"; o2.frequency.setValueAtTime(freq * 0.996, t0);
      const flt = ctx.createBiquadFilter(); flt.type = "lowpass"; flt.frequency.setValueAtTime(1100, t0);
      o1.connect(flt); o2.connect(flt); flt.connect(out);
      out.gain.linearRampToValueAtTime(velocity * 0.45, t0 + 0.09);
      out.gain.exponentialRampToValueAtTime(0.001, t0 + duration * 2.2);
      oscs.push(o1, o2);
    }

    const stopAt = t0 + duration * 2.3 + 0.05;
    oscs.forEach((o) => { o.start(t0); o.stop(stopAt); });
  }

  function makeNoiseBuffer(ctx, dur = 0.25) {
    const len = Math.max(1, Math.floor((ctx.sampleRate || 44100) * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate || 44100);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  function playDrumHit(ctx, key, startTime = null) {
    if (!ctx) return;
    const t0 = startTime !== null ? startTime : ctx.currentTime;
    if (key === "kick") {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.type = "sine"; o.frequency.setValueAtTime(145, t0); o.frequency.exponentialRampToValueAtTime(40, t0 + 0.14);
      g.gain.setValueAtTime(0.75, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.28);
      o.connect(g); g.connect(ctx.destination); o.start(t0); o.stop(t0 + 0.3);
    } else if (key === "snare") {
      const n = ctx.createBufferSource(); n.buffer = makeNoiseBuffer(ctx, 0.2);
      const flt = ctx.createBiquadFilter(); flt.type = "highpass"; flt.frequency.value = 1200;
      const g = ctx.createGain(); g.gain.setValueAtTime(0.32, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.16);
      n.connect(flt); flt.connect(g); g.connect(ctx.destination); n.start(t0);
      const o = ctx.createOscillator(); const og = ctx.createGain();
      o.type = "triangle"; o.frequency.setValueAtTime(190, t0); o.frequency.exponentialRampToValueAtTime(110, t0 + 0.08);
      og.gain.setValueAtTime(0.28, t0); og.gain.exponentialRampToValueAtTime(0.001, t0 + 0.1);
      o.connect(og); og.connect(ctx.destination); o.start(t0); o.stop(t0 + 0.12);
    } else if (key === "clap") {
      const n = ctx.createBufferSource(); n.buffer = makeNoiseBuffer(ctx, 0.18);
      const flt = ctx.createBiquadFilter(); flt.type = "bandpass"; flt.frequency.value = 1800; flt.Q.value = 1.6;
      const g = ctx.createGain(); g.gain.setValueAtTime(0.35, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.15);
      n.connect(flt); flt.connect(g); g.connect(ctx.destination); n.start(t0);
    } else if (key === "ch" || key === "oh") {
      const dur = key === "oh" ? 0.26 : 0.06;
      const n = ctx.createBufferSource(); n.buffer = makeNoiseBuffer(ctx, dur);
      const flt = ctx.createBiquadFilter(); flt.type = "highpass"; flt.frequency.value = 6500;
      const g = ctx.createGain(); g.gain.setValueAtTime(0.18, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
      n.connect(flt); flt.connect(g); g.connect(ctx.destination); n.start(t0);
    } else {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.type = "sine"; o.frequency.setValueAtTime(620, t0); o.frequency.exponentialRampToValueAtTime(340, t0 + 0.07);
      g.gain.setValueAtTime(0.22, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.09);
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

  async function uploadRenderedWav(blob, filename) {
    const st = app().state;
    if (!st?.mixer?.folder) {
      app().showToast?.("Abra ou crie um projeto antes de renderizar.", "info");
      return;
    }
    const fd = new FormData();
    fd.append("folder", st.mixer.folder);
    fd.append("file", blob, filename);
    const res = await fetch("/api/daw/track/upload", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Falha ao salvar faixa renderizada.");
    if (app().loadLibrary) await app().loadLibrary();
    if (data.stems && app().openMixer) app().openMixer(data.stems);
    app().showToast?.(`"${filename}" adicionada ao Studio DAW!`);
  }

  /* ==================== LCD & PROJECT CONFIG ==================== */
  function updateLcd() {
    const cfg = pro.projectConfig;
    const scLabel = (SCALES[cfg.scale] || SCALES.major).label;
    const keyStr = `${NOTE_NAMES[cfg.key_root]} ${scLabel}`;
    if ($("daw-lcd-bpm")) $("daw-lcd-bpm").textContent = `${getBpm()} BPM`;
    if ($("daw-lcd-sig")) $("daw-lcd-sig").textContent = cfg.time_sig || "4/4";
    if ($("daw-lcd-key")) $("daw-lcd-key").textContent = keyStr;
    if ($("daw-lcd-sr")) {
      const bitStr = cfg.master_format === "wav24" ? "24-bit" : cfg.master_format === "flac" ? "FLAC" : cfg.master_format === "mp3" ? "320k" : "16-bit";
      $("daw-lcd-sr").textContent = `${(cfg.sample_rate / 1000).toFixed(cfg.sample_rate === 44100 ? 1 : 0)} kHz • ${bitStr}`;
    }
    if ($("chord-helper-key")) $("chord-helper-key").textContent = keyStr;
  }

  function applyConfigToForm() {
    const cfg = pro.projectConfig;
    if ($("proj-cfg-sr")) $("proj-cfg-sr").value = String(cfg.sample_rate || 48000);
    if ($("proj-cfg-fmt")) $("proj-cfg-fmt").value = cfg.master_format || "wav24";
    if ($("proj-cfg-sig")) $("proj-cfg-sig").value = cfg.time_sig || "4/4";
    if ($("proj-cfg-root")) $("proj-cfg-root").value = String(cfg.key_root ?? 0);
    if ($("proj-cfg-scale")) $("proj-cfg-scale").value = cfg.scale || "major";
    if ($("proj-cfg-countin")) $("proj-cfg-countin").value = String(cfg.count_in_bars || 0);
    updateLcd();
  }

  async function saveProjectConfigFromForm() {
    pro.projectConfig.sample_rate = Number($("proj-cfg-sr")?.value || 48000);
    pro.projectConfig.master_format = $("proj-cfg-fmt")?.value || "wav24";
    pro.projectConfig.time_sig = $("proj-cfg-sig")?.value || "4/4";
    pro.projectConfig.key_root = Number($("proj-cfg-root")?.value || 0);
    pro.projectConfig.scale = $("proj-cfg-scale")?.value || "major";
    pro.projectConfig.count_in_bars = Number($("proj-cfg-countin")?.value || 0);
    updateLcd();
    renderPianoRoll();
    renderVirtualPiano();
    renderChordHelper();
    const st = app().state;
    if (st?.mixer) st.mixer.projectConfig = Object.assign({}, pro.projectConfig);
    if (app().saveDawStateToServer) await app().saveDawStateToServer(true);
    $("daw-project-config-panel")?.classList.add("hidden");
    app().showToast?.("Configurações do projeto aplicadas!");
  }

  /* ==================== PIANO ROLL & VIRTUAL PIANO ==================== */
  function renderPianoRoll() {
    const grid = $("piano-roll-grid");
    if (!grid) return;
    const totalSteps = pro.midi.bars * 16;
    const baseMidi = (pro.midi.octave + 1) * 12;
    grid.innerHTML = "";
    for (let offset = 15; offset >= 0; offset--) {
      const midi = baseMidi + offset;
      const semitone = midi % 12;
      const isBlack = BLACK_SEMITONES.has(semitone);
      const inScale = isMidiInScale(midi);
      const row = document.createElement("div");
      row.className = "pr-row";

      const keyBtn = document.createElement("button");
      keyBtn.type = "button";
      keyBtn.className = `pr-key${isBlack ? " is-black" : ""}${pro.midi.scaleLock && inScale ? " in-scale" : ""}`;
      keyBtn.textContent = `${NOTE_NAMES[semitone]}${Math.floor(midi / 12) - 1}`;
      keyBtn.addEventListener("pointerdown", () => playSynthNote(getCtx(), midi, pro.midi.instrument));

      const stepsWrap = document.createElement("div");
      stepsWrap.className = "pr-steps";
      for (let s = 0; s < totalSteps; s++) {
        const cell = document.createElement("button");
        cell.type = "button";
        const k = `${midi}:${s}`;
        cell.dataset.step = String(s);
        cell.className = "pr-cell"
          + (s % 4 === 0 ? " bar-start" : "")
          + (pro.midi.scaleLock && inScale ? " in-scale" : "")
          + (pro.midi.notes.has(k) ? " active" : "");
        cell.addEventListener("click", () => {
          if (pro.midi.notes.has(k)) {
            pro.midi.notes.delete(k);
            cell.classList.remove("active");
          } else {
            pro.midi.notes.add(k);
            cell.classList.add("active");
            playSynthNote(getCtx(), midi, pro.midi.instrument, null, 0.25);
          }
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
    wrap.innerHTML = "";
    const startMidi = (pro.midi.octave + 1) * 12;
    for (let i = 0; i < 25; i++) {
      const midi = startMidi + i;
      const semi = midi % 12;
      const isBlack = BLACK_SEMITONES.has(semi);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.dataset.midi = String(midi);
      btn.className = `vp-key${isBlack ? " black" : ""}${isMidiInScale(midi) ? " in-scale" : ""}`;
      if (!isBlack) btn.textContent = NOTE_NAMES[semi];
      btn.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        btn.classList.add("pressed");
        flashMidiLed();
        playSynthNote(getCtx(), midi, pro.midi.instrument, null, 0.55);
      });
      const release = () => btn.classList.remove("pressed");
      btn.addEventListener("pointerup", release);
      btn.addEventListener("pointerleave", release);
      btn.addEventListener("pointercancel", release);
      wrap.appendChild(btn);
    }
  }

  function fillAutoChordProgression() {
    pro.midi.notes.clear();
    const scaleDef = SCALES[pro.projectConfig.scale] || SCALES.major;
    const root = pro.projectConfig.key_root;
    const baseMidi = (pro.midi.octave + 1) * 12 + root;
    const degs = [0, 4, 5, 3]; // I - V - vi - IV (clamped to scale length)
    const stepPerChord = (pro.midi.bars * 16) / 4;
    degs.forEach((rawDeg, ci) => {
      const d = rawDeg % scaleDef.intervals.length;
      const st = Math.floor(ci * stepPerChord);
      [0, 2, 4].forEach((tri) => {
        const idx = (d + tri) % scaleDef.intervals.length;
        const octShift = d + tri >= scaleDef.intervals.length ? 12 : 0;
        const midi = baseMidi + scaleDef.intervals[idx] + octShift;
        pro.midi.notes.add(`${midi}:${st}`);
      });
    });
    renderPianoRoll();
    app().showToast?.("Progressão de acordes gerada no tom do projeto!");
  }

  function toggleMidiPlay() {
    const btn = $("btn-midi-play");
    if (pro.midi.playing) {
      pro.midi.playing = false;
      clearInterval(pro.midi.timer);
      pro.midi.timer = null;
      document.querySelectorAll("#piano-roll-grid .pr-cell.playhead").forEach((c) => c.classList.remove("playhead"));
      if (btn) btn.innerHTML = "&#9654; Tocar";
      return;
    }
    const ctx = getCtx();
    const totalSteps = pro.midi.bars * 16;
    const stepMs = Math.max(80, Math.round(60000 / getBpm() / 4));
    pro.midi.playing = true;
    pro.midi.step = 0;
    if (btn) btn.innerHTML = "&#9632; Parar";
    const tick = () => {
      if (!pro.midi.playing) return;
      const s = pro.midi.step;
      document.querySelectorAll("#piano-roll-grid .pr-cell.playhead").forEach((c) => c.classList.remove("playhead"));
      document.querySelectorAll(`#piano-roll-grid .pr-cell[data-step="${s}"]`).forEach((c) => c.classList.add("playhead"));
      pro.midi.notes.forEach((k) => {
        const [mStr, sStr] = k.split(":");
        if (Number(sStr) === s) playSynthNote(ctx, Number(mStr), pro.midi.instrument, null, stepMs * 2.4 / 1000);
      });
      pro.midi.step = (s + 1) % totalSteps;
    };
    tick();
    pro.midi.timer = setInterval(tick, stepMs);
  }

  async function renderMidiToTrack() {
    if (!pro.midi.notes.size) { app().showToast?.("Adicione notas no Piano Roll primeiro.", "info"); return; }
    const totalSteps = pro.midi.bars * 16;
    const stepSec = 60 / getBpm() / 4;
    const dur = totalSteps * stepSec + 1.4;
    const sr = pro.projectConfig.sample_rate || 48000;
    const off = new OfflineAudioContext(2, Math.ceil(sr * dur), sr);
    pro.midi.notes.forEach((k) => {
      const [mStr, sStr] = k.split(":");
      playSynthNote(off, Number(mStr), pro.midi.instrument, Number(sStr) * stepSec, stepSec * 2.5);
    });
    try {
      const rendered = await off.startRendering();
      const wav = encodeAudioBufferToWavBlob(rendered);
      await uploadRenderedWav(wav, `MIDI_${pro.midi.instrument}_${getBpm()}bpm.wav`);
    } catch (err) {
      app().showToast?.(err.message || "Falha ao renderizar MIDI.", "error");
    }
  }

  /* ==================== BEAT MAKER 808 ==================== */
  function renderDrumGrid() {
    const grid = $("drum-grid");
    if (!grid) return;
    grid.innerHTML = "";
    for (const r of DRUM_ROWS) {
      const row = document.createElement("div");
      row.className = "drum-row";
      const lbl = document.createElement("span");
      lbl.className = "drum-lbl";
      lbl.textContent = r.label;
      row.appendChild(lbl);
      const arr = pro.drums.pattern[r.key] || Array(16).fill(0);
      for (let s = 0; s < 16; s++) {
        const b = document.createElement("button");
        b.type = "button";
        b.dataset.step = String(s);
        b.className = `drum-step${s % 4 === 0 ? " beat-start" : ""}${arr[s] ? " active" : ""}`;
        b.addEventListener("click", () => {
          arr[s] = arr[s] ? 0 : 1;
          b.classList.toggle("active", Boolean(arr[s]));
          if (arr[s]) playDrumHit(getCtx(), r.key);
        });
        row.appendChild(b);
      }
      grid.appendChild(row);
    }
  }

  function toggleDrumPlay() {
    const btn = $("btn-drum-play");
    if (pro.drums.playing) {
      pro.drums.playing = false;
      clearTimeout(pro.drums.timer);
      pro.drums.timer = null;
      document.querySelectorAll("#drum-grid .drum-step.playhead").forEach((c) => c.classList.remove("playhead"));
      if (btn) btn.innerHTML = "&#9654; Tocar";
      return;
    }
    const ctx = getCtx();
    const baseMs = Math.max(80, Math.round(60000 / getBpm() / 4));
    pro.drums.playing = true;
    pro.drums.step = 0;
    if (btn) btn.innerHTML = "&#9632; Parar";
    const tick = () => {
      if (!pro.drums.playing) return;
      const s = pro.drums.step;
      document.querySelectorAll("#drum-grid .drum-step.playhead").forEach((c) => c.classList.remove("playhead"));
      document.querySelectorAll(`#drum-grid .drum-step[data-step="${s}"]`).forEach((c) => c.classList.add("playhead"));
      DRUM_ROWS.forEach((r) => {
        if (pro.drums.pattern[r.key]?.[s]) playDrumHit(ctx, r.key);
      });
      const swingMs = s % 2 === 0 ? Math.round(baseMs * pro.drums.swing) : -Math.round(baseMs * pro.drums.swing);
      pro.drums.step = (s + 1) % 16;
      pro.drums.timer = setTimeout(tick, Math.max(40, baseMs + swingMs));
    };
    tick();
  }

  async function renderDrumsToTrack() {
    const stepSec = 60 / getBpm() / 4;
    const dur = 16 * stepSec + 0.6;
    const sr = pro.projectConfig.sample_rate || 48000;
    const off = new OfflineAudioContext(2, Math.ceil(sr * dur), sr);
    for (let s = 0; s < 16; s++) {
      const swingOff = s % 2 === 1 ? stepSec * pro.drums.swing : 0;
      DRUM_ROWS.forEach((r) => {
        if (pro.drums.pattern[r.key]?.[s]) playDrumHit(off, r.key, s * stepSec + swingOff);
      });
    }
    try {
      const rendered = await off.startRendering();
      const wav = encodeAudioBufferToWavBlob(rendered);
      await uploadRenderedWav(wav, `Beat_808_${getBpm()}bpm.wav`);
    } catch (err) {
      app().showToast?.(err.message || "Falha ao renderizar batida.", "error");
    }
  }

  /* ==================== VERTICAL CONSOLE MIXER ==================== */
  function renderConsoleMixer() {
    const box = $("daw-console-strips");
    if (!box) return;
    const st = app().state;
    const tracks = st?.mixer?.tracks || [];
    if (!tracks.length) {
      box.innerHTML = '<p class="empty-state">Abra uma sessão para usar o console vertical.</p>';
      return;
    }
    box.innerHTML = "";
    tracks.forEach((t) => {
      const ch = document.createElement("div");
      ch.className = "console-strip";
      const name = document.createElement("span");
      name.className = "console-name";
      name.textContent = t.label || t.key;
      const fader = document.createElement("input");
      fader.type = "range";
      fader.className = "console-fader";
      fader.min = "0"; fader.max = "1"; fader.step = "0.01"; fader.value = String(t.volume ?? 0.5);
      const val = document.createElement("small");
      val.className = "muted-sm";
      val.textContent = `${Math.round((t.volume ?? 0.5) * 100)}%`;
      fader.addEventListener("input", () => {
        t.volume = Number(fader.value);
        if (t.slider) t.slider.value = String(t.volume);
        if (t.pctEl) t.pctEl.textContent = `${Math.round(t.volume * 100)}%`;
        val.textContent = `${Math.round(t.volume * 100)}%`;
        app().applyMixerVolumes?.();
      });
      const ms = document.createElement("div");
      ms.className = "console-ms";
      const mBtn = document.createElement("button");
      mBtn.type = "button"; mBtn.className = `ms-btn${t.muted ? " active-mute" : ""}`; mBtn.textContent = "M";
      mBtn.addEventListener("click", () => { t.muted = !t.muted; mBtn.classList.toggle("active-mute", t.muted); app().applyMixerVolumes?.(); });
      const sBtn = document.createElement("button");
      sBtn.type = "button"; sBtn.className = `ms-btn${t.solo ? " active-solo" : ""}`; sBtn.textContent = "S";
      sBtn.addEventListener("click", () => { t.solo = !t.solo; sBtn.classList.toggle("active-solo", t.solo); app().applyMixerVolumes?.(); });
      ms.append(mBtn, sBtn);
      ch.append(name, fader, val, ms);
      box.appendChild(ch);
    });

    // Master strip
    const mast = document.createElement("div");
    mast.className = "console-strip master";
    const mName = document.createElement("span"); mName.className = "console-name"; mName.textContent = "MASTER";
    const mf = document.createElement("input");
    mf.type = "range"; mf.className = "console-fader"; mf.min = "0"; mf.max = "1"; mf.step = "0.01"; mf.value = String(st.mixer.master ?? 1);
    const mv = document.createElement("small"); mv.className = "muted-sm"; mv.textContent = `${Math.round((st.mixer.master ?? 1) * 100)}%`;
    mf.addEventListener("input", () => {
      st.mixer.master = Number(mf.value);
      mv.textContent = `${Math.round(st.mixer.master * 100)}%`;
      app().applyMixerVolumes?.();
    });
    mast.append(mName, mf, mv);
    box.appendChild(mast);
  }

  /* ==================== CHORD HELPER & CHROMATIC TUNER ==================== */
  function renderChordHelper() {
    const grid = $("chord-helper-grid");
    if (!grid) return;
    const scaleDef = SCALES[pro.projectConfig.scale] || SCALES.major;
    const root = pro.projectConfig.key_root;
    const baseMidi = (pro.midi.octave + 1) * 12 + root;
    const romans = ["I", "II", "III", "IV", "V", "VI", "VII"];
    grid.innerHTML = "";
    scaleDef.intervals.forEach((semi, idx) => {
      const n = (root + semi) % 12;
      const q = scaleDef.qualities[idx] || "";
      const chordName = `${NOTE_NAMES[n]}${q}`;
      const chordMidis = [0, 2, 4].map((t) => {
        const ti = (idx + t) % scaleDef.intervals.length;
        const oct = idx + t >= scaleDef.intervals.length ? 12 : 0;
        return baseMidi + scaleDef.intervals[ti] + oct;
      });
      const card = document.createElement("div");
      card.className = "chord-card";
      const st = document.createElement("strong"); st.textContent = chordName;
      const sm = document.createElement("small"); sm.textContent = `${romans[idx] || idx + 1} • ${NOTE_NAMES_PT[n]}`;
      const playB = document.createElement("button"); playB.type = "button"; playB.className = "btn btn-secondary btn-xs"; playB.textContent = "Ouvir";
      playB.addEventListener("click", () => {
        const ctx = getCtx();
        chordMidis.forEach((m) => playSynthNote(ctx, m, pro.midi.instrument, null, 0.9, 0.2));
      });
      card.append(st, sm, playB);
      grid.appendChild(card);
    });
  }

  function autoCorrelate(buf, sr) {
    let rms = 0;
    for (let i = 0; i < buf.length; i++) rms += buf[i] * buf[i];
    rms = Math.sqrt(rms / buf.length);
    if (rms < 0.015) return -1;
    let bestOffset = -1; let bestCorr = 0;
    const maxOff = Math.floor(sr / 65);
    const minOff = Math.floor(sr / 1100);
    for (let off = minOff; off <= maxOff; off++) {
      let sum = 0;
      for (let i = 0; i < buf.length - off; i++) sum += buf[i] * buf[i + off];
      if (sum > bestCorr) { bestCorr = sum; bestOffset = off; }
    }
    return bestOffset > 0 ? sr / bestOffset : -1;
  }

  async function toggleTuner() {
    const btn = $("btn-tuner-toggle");
    if (pro.tuner.active) {
      pro.tuner.active = false;
      if (pro.tuner.raf) cancelAnimationFrame(pro.tuner.raf);
      pro.tuner.stream?.getTracks().forEach((t) => t.stop());
      pro.tuner.ctx?.close().catch(() => {});
      if (btn) btn.textContent = "Ligar Mic";
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AC = window.AudioContext || window.webkitAudioContext;
      const ctx = new AC();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      src.connect(analyser);
      pro.tuner = { active: true, stream, ctx, analyser, raf: null };
      if (btn) btn.textContent = "Parar Mic";
      const buf = new Float32Array(analyser.fftSize);
      const loop = () => {
        if (!pro.tuner.active) return;
        analyser.getFloatTimeDomainData(buf);
        const freq = autoCorrelate(buf, ctx.sampleRate);
        if (freq > 50 && freq < 1400) {
          const midiFloat = 69 + 12 * Math.log2(freq / 440);
          const midi = Math.round(midiFloat);
          const cents = Math.round((midiFloat - midi) * 100);
          if ($("tuner-note")) $("tuner-note").textContent = `${NOTE_NAMES[(midi % 12 + 12) % 12]}${Math.floor(midi / 12) - 1}`;
          if ($("tuner-freq")) $("tuner-freq").textContent = `${freq.toFixed(1)} Hz`;
          if ($("tuner-needle")) $("tuner-needle").style.left = `${Math.max(4, Math.min(96, 50 + cents))}%`;
          if ($("tuner-cents")) $("tuner-cents").textContent = Math.abs(cents) <= 5 ? "Afinado!" : `${cents > 0 ? "+" : ""}${cents} cents`;
        }
        pro.tuner.raf = requestAnimationFrame(loop);
      };
      loop();
    } catch (err) {
      app().showToast?.(`Sem acesso ao microfone: ${err.message}`, "error");
    }
  }

  /* ==================== WEB MIDI API ==================== */
  let ledTimer = null;
  function flashMidiLed() {
    const led = $("daw-midi-led");
    if (!led) return;
    led.classList.add("active");
    clearTimeout(ledTimer);
    ledTimer = setTimeout(() => led.classList.remove("active"), 140);
  }

  function bindMidiInputs() {
    const sel = $("proj-cfg-midi-in");
    if (!sel || !pro.midi.access) return;
    sel.innerHTML = "";
    const inputs = Array.from(pro.midi.access.inputs.values());
    if (!inputs.length) {
      sel.innerHTML = '<option value="">Nenhum dispositivo MIDI detectado</option>';
      return;
    }
    const allOpt = document.createElement("option");
    allOpt.value = ""; allOpt.textContent = `Todos os dispositivos (${inputs.length})`;
    sel.appendChild(allOpt);
    inputs.forEach((inp) => {
      const o = document.createElement("option");
      o.value = inp.id; o.textContent = inp.name || "Controlador MIDI";
      sel.appendChild(o);
      inp.onmidimessage = (ev) => {
        if (pro.midi.selectedInputId && inp.id !== pro.midi.selectedInputId) return;
        const [status, note, vel] = ev.data || [];
        if ((status & 0xf0) === 0x90 && vel > 0) {
          flashMidiLed();
          playSynthNote(getCtx(), note, pro.midi.instrument, null, 0.7, Math.max(0.08, vel / 127) * 0.45);
          if (pro.midi.playing) {
            const totalSteps = pro.midi.bars * 16;
            const s = (pro.midi.step - 1 + totalSteps) % totalSteps;
            pro.midi.notes.add(`${note}:${s}`);
          }
        }
      };
    });
  }

  async function initWebMidi(notify = false) {
    if (!navigator.requestMIDIAccess) {
      if (notify) app().showToast?.("Web MIDI não suportado neste navegador.", "info");
      return;
    }
    try {
      pro.midi.access = await navigator.requestMIDIAccess();
      pro.midi.access.onstatechange = bindMidiInputs;
      bindMidiInputs();
      if (notify) app().showToast?.(`${pro.midi.access.inputs.size} dispositivo(s) MIDI encontrado(s).`);
    } catch {
      if (notify) app().showToast?.("Permissão MIDI negada.", "info");
    }
  }

  /* ==================== FREE LEGAL VST3 CATALOG ==================== */
  async function loadFreeVstCatalog() {
    const grid = $("vst-free-catalog");
    if (!grid) return;
    try {
      const d = await app().apiJson("/api/daw/vst/free-catalog");
      const list = d?.plugins || [];
      grid.innerHTML = "";
      for (const p of list) {
        const c = document.createElement("div");
        c.className = "vst-cat-card";
        const top = document.createElement("div");
        top.style.display = "flex"; top.style.justifyContent = "space-between"; top.style.gap = "6px";
        const st = document.createElement("strong"); st.textContent = p.name;
        const b = document.createElement("span"); b.className = "badge"; b.textContent = p.license;
        top.append(st, b);
        const cat = document.createElement("small"); cat.className = "muted-sm"; cat.textContent = p.category;
        const desc = document.createElement("p"); desc.textContent = p.description;
        const link = document.createElement("a");
        link.href = p.url; link.target = "_blank"; link.rel = "noopener";
        link.className = "btn btn-secondary btn-xs";
        link.textContent = "Site Oficial ↗";
        c.append(top, cat, desc, link);
        grid.appendChild(c);
      }
    } catch {
      grid.innerHTML = '<small class="muted-sm">Catálogo indisponível.</small>';
    }
  }

  /* ==================== BIND UI ==================== */
  function bindProUi() {
    // Pro transport proxies
    $("btn-daw-pro-rewind")?.addEventListener("click", () => app().seekMixerTo?.(0));
    $("btn-daw-pro-play")?.addEventListener("click", () => app().toggleMixerPlay?.());
    $("btn-daw-pro-stop")?.addEventListener("click", () => app().stopAndResetMixer?.());
    $("btn-daw-pro-rec")?.addEventListener("click", () => app().toggleDawRecording?.());
    $("btn-daw-pro-metro")?.addEventListener("click", () => app().toggleMetronome?.());
    $("btn-daw-project-config")?.addEventListener("click", () => {
      applyConfigToForm();
      $("daw-project-config-panel")?.classList.toggle("hidden");
    });
    $("btn-proj-cfg-save")?.addEventListener("click", saveProjectConfigFromForm);
    $("btn-proj-midi-refresh")?.addEventListener("click", () => initWebMidi(true));
    $("proj-cfg-midi-in")?.addEventListener("change", (e) => { pro.midi.selectedInputId = e.target.value || ""; });

    // Dock collapse & tabs
    const toggleDock = () => {
      const body = $("daw-dock-body");
      if (!body) return;
      body.classList.toggle("hidden");
      if ($("btn-dock-collapse")) $("btn-dock-collapse").textContent = body.classList.contains("hidden") ? "+" : "−";
    };
    $("btn-dock-collapse")?.addEventListener("click", toggleDock);
    $("btn-daw-dock-toggle")?.addEventListener("click", () => {
      const body = $("daw-dock-body");
      if (body && body.classList.contains("hidden")) toggleDock();
      $("daw-studio-dock")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    document.querySelectorAll(".dock-tab").forEach((b) => {
      b.addEventListener("click", () => {
        const target = b.dataset.dock;
        document.querySelectorAll(".dock-tab").forEach((x) => x.classList.toggle("active", x === b));
        document.querySelectorAll(".dock-pane").forEach((p) => p.classList.toggle("hidden", p.id !== `dock-pane-${target}`));
        if (target === "console") renderConsoleMixer();
        if (target === "tools") renderChordHelper();
      });
    });

    // MIDI Piano Roll
    $("midi-instrument")?.addEventListener("change", (e) => { pro.midi.instrument = e.target.value; });
    $("midi-octave")?.addEventListener("change", (e) => { pro.midi.octave = Number(e.target.value || 4); renderPianoRoll(); renderVirtualPiano(); });
    $("midi-bars")?.addEventListener("change", (e) => { pro.midi.bars = Number(e.target.value || 1); renderPianoRoll(); });
    $("midi-scale-lock")?.addEventListener("change", (e) => { pro.midi.scaleLock = Boolean(e.target.checked); renderPianoRoll(); });
    $("btn-midi-auto-chords")?.addEventListener("click", fillAutoChordProgression);
    $("btn-midi-play")?.addEventListener("click", toggleMidiPlay);
    $("btn-midi-clear")?.addEventListener("click", () => { pro.midi.notes.clear(); renderPianoRoll(); });
    $("btn-midi-render")?.addEventListener("click", renderMidiToTrack);

    // Beat Maker 808
    $("drum-preset")?.addEventListener("change", (e) => {
      const p = DRUM_PRESETS[e.target.value];
      if (!p) return;
      Object.entries(p).forEach(([k, v]) => { pro.drums.pattern[k] = [...v]; });
      renderDrumGrid();
      e.target.value = "";
    });
    $("drum-swing")?.addEventListener("input", (e) => { pro.drums.swing = Number(e.target.value || 0); });
    $("btn-drum-play")?.addEventListener("click", toggleDrumPlay);
    $("btn-drum-clear")?.addEventListener("click", () => { initEmptyDrumPattern(); renderDrumGrid(); });
    $("btn-drum-render")?.addEventListener("click", renderDrumsToTrack);

    // Tuner
    $("btn-tuner-toggle")?.addEventListener("click", toggleTuner);

    // PC keyboard piano playback when Studio Dock is visible
    document.addEventListener("keydown", (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (["INPUT", "TEXTAREA", "SELECT"].includes((e.target && e.target.tagName) || "")) return;
      const k = e.key.toLowerCase();
      if (!(k in PC_KEY_MAP)) return;
      const pane = $("dock-pane-pianoroll");
      const tabDaw = $("tab-daw");
      if (!pane || pane.classList.contains("hidden") || !tabDaw || !tabDaw.classList.contains("active")) return;
      const midi = (pro.midi.octave + 1) * 12 + PC_KEY_MAP[k];
      flashMidiLed();
      playSynthNote(getCtx(), midi, pro.midi.instrument, null, 0.45);
    });

    renderPianoRoll();
    renderVirtualPiano();
    renderDrumGrid();
    renderChordHelper();
    updateLcd();
    initWebMidi(false);
  }

  window.MusiqueStudioPro = {
    onMixerOpened(meta) {
      if (meta?.project_config && typeof meta.project_config === "object") {
        pro.projectConfig = Object.assign({}, pro.projectConfig, meta.project_config);
      } else if (meta?.daw_state?.project_config && typeof meta.daw_state.project_config === "object") {
        pro.projectConfig = Object.assign({}, pro.projectConfig, meta.daw_state.project_config);
      }
      applyConfigToForm();
      renderPianoRoll();
      renderVirtualPiano();
      renderChordHelper();
      renderConsoleMixer();
    },
    onTick(curSec) {
      if ($("daw-lcd-time")) $("daw-lcd-time").textContent = fmtLcdTime(curSec);
      if ($("daw-lcd-bpm")) $("daw-lcd-bpm").textContent = `${getBpm()} BPM`;
    },
    renderConsoleMixer,
    loadFreeVstCatalog,
    getProjectConfig() {
      return Object.assign({}, pro.projectConfig);
    },
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindProUi);
  } else {
    bindProUi();
  }
})();
