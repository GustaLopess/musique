/* Musique DAW Core Audio & Timebase Engine (UMD: browser + Node.js) */
(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.MusiqueDawEngine = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this), function () {
  "use strict";

  const MAX_DECODE_SEC = 900; // 15 min cap for WebAudio decodeAudioData RAM safety
  const MAX_DECODE_BYTES = 180 * 1024 * 1024;
  const DEFAULT_FADE_SEC = 0.003; // 3ms click-free fade-in/out on every clip edge

  /* ---------- Timebase (single pure conversion module, no hardcoded 4/4) ---------- */
  function parseTimeSig(timeSig) {
    if (timeSig && typeof timeSig === "object") {
      const n = Math.max(1, Math.min(32, Math.round(Number(timeSig.num) || 4)));
      const d = Math.max(1, Math.min(32, Math.round(Number(timeSig.den) || 4)));
      return { num: n, den: d };
    }
    const raw = String(timeSig || "4/4").trim();
    const parts = raw.split("/");
    const num = Math.max(1, Math.min(32, Math.round(Number(parts[0]) || 4)));
    const denRaw = Math.round(Number(parts[1]) || 4);
    const den = [1, 2, 4, 8, 16, 32].includes(denRaw) ? denRaw : 4;
    return { num, den };
  }

  function beatDurationSec(bpm, timeSig) {
    const safeBpm = Math.max(20, Math.min(400, Number(bpm) || 120));
    const { den } = parseTimeSig(timeSig);
    return (60 / safeBpm) * (4 / den);
  }

  function barDurationSec(bpm, timeSig) {
    const { num } = parseTimeSig(timeSig);
    return beatDurationSec(bpm, timeSig) * num;
  }

  function secondsToSamples(sec, sampleRate) {
    const sr = Math.max(8000, Number(sampleRate) || 44100);
    return Math.round(Math.max(0, Number(sec) || 0) * sr);
  }

  function samplesToSeconds(samples, sampleRate) {
    const sr = Math.max(8000, Number(sampleRate) || 44100);
    return Math.max(0, Number(samples) || 0) / sr;
  }

  function secondsToBeats(sec, bpm, timeSig, gridOffset) {
    const off = Math.max(0, Number(gridOffset) || 0);
    return ((Number(sec) || 0) - off) / beatDurationSec(bpm, timeSig);
  }

  function beatsToSeconds(beats, bpm, timeSig, gridOffset) {
    const off = Math.max(0, Number(gridOffset) || 0);
    return off + (Number(beats) || 0) * beatDurationSec(bpm, timeSig);
  }

  function secondsToBarBeat(sec, bpm, timeSig, gridOffset) {
    const { num } = parseTimeSig(timeSig);
    const off = Math.max(0, Number(gridOffset) || 0);
    const rel = Math.max(0, (Number(sec) || 0) - off);
    const bDur = beatDurationSec(bpm, timeSig);
    const totalBeats = rel / bDur;
    // Small epsilon prevents floating-point 3.999999 displaying as beat 3.99 instead of 4.00
    const epsBeats = totalBeats + 1e-6;
    const wholeBeats = Math.floor(epsBeats);
    const bar = Math.floor(wholeBeats / num) + 1;
    const beat = (wholeBeats % num) + 1;
    const frac = Math.max(0, Math.min(0.9999, totalBeats - Math.floor(totalBeats)));
    const sub = Math.floor(frac * 100);
    const text = `${bar}.${beat}.${String(sub).padStart(2, "0")}`;
    return { bar, beat, sub, totalBeats, text };
  }

  function secondsToPx(sec, pxPerSec, scrollLeftPx) {
    const pps = Math.max(1e-6, Number(pxPerSec) || 1);
    const scroll = Number(scrollLeftPx) || 0;
    return (Number(sec) || 0) * pps - scroll;
  }

  function pxToSeconds(px, pxPerSec, scrollLeftPx) {
    const pps = Math.max(1e-6, Number(pxPerSec) || 1);
    const scroll = Number(scrollLeftPx) || 0;
    return Math.max(0, ((Number(px) || 0) + scroll) / pps);
  }

  function snapSeconds(sec, opts) {
    const raw = Math.max(0, Number(sec) || 0);
    if (!opts || opts.enabled === false) return raw;
    const gridDiv = Number(opts.gridDiv);
    if (!Number.isFinite(gridDiv) || gridDiv <= 0) return raw;
    const gridOffset = Math.max(0, Number(opts.gridOffset) || 0);
    const stepSec = beatDurationSec(opts.bpm, opts.timeSig) * gridDiv;
    if (!Number.isFinite(stepSec) || stepSec <= 1e-6) return raw;
    // Allow snapping before gridOffset (clamped >= 0) so users can align pre-count / pickups
    const rel = raw - gridOffset;
    return Math.max(0, gridOffset + Math.round(rel / stepSec) * stepSec);
  }

  const Timebase = {
    parseTimeSig,
    beatDurationSec,
    barDurationSec,
    secondsToSamples,
    samplesToSeconds,
    secondsToBeats,
    beatsToSeconds,
    secondsToBarBeat,
    secondsToPx,
    pxToSeconds,
    snapSeconds,
  };

  /* ---------- DawTransport (single source of truth anchored to AudioContext.currentTime) ---------- */
  class DawTransport {
    constructor(getAudioContext) {
      this._getAudioContext = typeof getAudioContext === "function" ? getAudioContext : () => null;
      this.playing = false;
      this.songOriginSec = 0;
      this.ctxOriginSec = 0;
      this.pausedSec = 0;
      this.speed = 1.0;
      this.loopStart = null;
      this.loopEnd = null;
      this.loopEnabled = false;
    }

    _nowSec() {
      const ctx = this._getAudioContext();
      if (ctx && typeof ctx.currentTime === "number" && Number.isFinite(ctx.currentTime)) {
        return ctx.currentTime;
      }
      if (typeof performance !== "undefined" && typeof performance.now === "function") {
        return performance.now() / 1000;
      }
      return Date.now() / 1000;
    }

    _hasValidLoop() {
      return (
        this.loopEnabled &&
        typeof this.loopStart === "number" &&
        typeof this.loopEnd === "number" &&
        Number.isFinite(this.loopStart) &&
        Number.isFinite(this.loopEnd) &&
        this.loopEnd > this.loopStart + 0.05
      );
    }

    play(atSec) {
      const startPos = typeof atSec === "number" && Number.isFinite(atSec)
        ? Math.max(0, atSec)
        : this.pausedSec;
      this.songOriginSec = startPos;
      this.pausedSec = startPos;
      this.ctxOriginSec = this._nowSec();
      this.playing = true;
      return startPos;
    }

    pause() {
      const pos = this.getPosition();
      this.pausedSec = pos;
      this.songOriginSec = pos;
      this.playing = false;
      return pos;
    }

    seek(atSec) {
      const t = Math.max(0, Number(atSec) || 0);
      this.pausedSec = t;
      this.songOriginSec = t;
      if (this.playing) {
        this.ctxOriginSec = this._nowSec();
      }
      return t;
    }

    setSpeed(rate) {
      const safeRate = Math.max(0.25, Math.min(4.0, Number(rate) || 1.0));
      if (this.playing) {
        // Anchor current position before changing rate so playback never jumps
        const cur = this.getPosition();
        this.songOriginSec = cur;
        this.pausedSec = cur;
        this.ctxOriginSec = this._nowSec();
      }
      this.speed = safeRate;
      return safeRate;
    }

    setLoop(start, end, enabled) {
      this.loopStart = typeof start === "number" && Number.isFinite(start) ? Math.max(0, start) : null;
      this.loopEnd = typeof end === "number" && Number.isFinite(end) ? Math.max(0, end) : null;
      this.loopEnabled = Boolean(enabled);
    }

    getPosition() {
      if (!this.playing) {
        return Math.max(0, this.pausedSec);
      }
      const elapsedCtx = Math.max(0, this._nowSec() - this.ctxOriginSec);
      let pos = Math.max(0, this.songOriginSec + elapsedCtx * this.speed);
      if (this._hasValidLoop() && pos >= this.loopEnd) {
        const span = this.loopEnd - this.loopStart;
        pos = this.loopStart + ((pos - this.loopStart) % span);
      }
      return Math.max(0, pos);
    }
  }

  /* ---------- DawBufferPlayback (sample-accurate WebAudio clip scheduler) ---------- */
  function bufferCacheKey(folder, filename) {
    return `${String(folder || "")}::${String(filename || "")}`;
  }

  class DawBufferPlayback {
    constructor(opts) {
      const o = opts || {};
      this.maxDecodeSec = Math.max(30, Number(o.maxDecodeSec) || MAX_DECODE_SEC);
      this.maxDecodeBytes = Math.max(10 * 1024 * 1024, Number(o.maxDecodeBytes) || MAX_DECODE_BYTES);
      this.buffers = new Map();
      this.decoding = new Map();
      this.activeSources = [];
    }

    getBuffer(folder, filename) {
      return this.buffers.get(bufferCacheKey(folder, filename)) || null;
    }

    async decodeTrack(ctx, folder, filename, url) {
      if (!ctx || typeof ctx.decodeAudioData !== "function" || !filename || !url) return null;
      const key = bufferCacheKey(folder, filename);
      if (this.buffers.has(key)) return this.buffers.get(key);
      if (this.decoding.has(key)) return this.decoding.get(key);

      const p = (async () => {
        try {
          if (typeof fetch !== "function") return null;
          const res = await fetch(url);
          if (!res || !res.ok) return null;
          const cl = Number(res.headers?.get?.("content-length") || 0);
          if (cl > this.maxDecodeBytes) return null;
          const raw = await res.arrayBuffer();
          if (!raw || raw.byteLength === 0 || raw.byteLength > this.maxDecodeBytes) return null;
          const decoded = await ctx.decodeAudioData(raw.slice(0));
          if (!decoded || !Number.isFinite(decoded.duration) || decoded.duration <= 0) return null;
          if (decoded.duration > this.maxDecodeSec) return null;
          this.buffers.set(key, decoded);
          return decoded;
        } catch {
          return null;
        } finally {
          this.decoding.delete(key);
        }
      })();

      this.decoding.set(key, p);
      return p;
    }

    stopAll(ctx, fadeSec) {
      const old = this.activeSources;
      this.activeSources = [];
      if (!old.length) return;
      const fade = Math.max(0, Number(fadeSec ?? DEFAULT_FADE_SEC) || 0);
      const now = (ctx && typeof ctx.currentTime === "number") ? ctx.currentTime : 0;

      for (const entry of old) {
        const { source, clipGain } = entry;
        try {
          if (fade > 0 && clipGain && clipGain.gain && typeof clipGain.gain.setValueAtTime === "function") {
            const gParam = clipGain.gain;
            const curVal = Number.isFinite(gParam.value) ? gParam.value : 1;
            if (typeof gParam.cancelScheduledValues === "function") gParam.cancelScheduledValues(now);
            gParam.setValueAtTime(curVal, now);
            if (typeof gParam.linearRampToValueAtTime === "function") {
              gParam.linearRampToValueAtTime(0, now + fade);
            } else {
              gParam.setValueAtTime(0, now + fade);
            }
            source.stop(now + fade + 0.002);
          } else {
            source.stop(now);
          }
        } catch {
          try { source.stop(); } catch {}
        }
        const disconnectAll = () => {
          try { source.disconnect(); } catch {}
          try { clipGain?.disconnect?.(); } catch {}
        };
        if (fade > 0 && typeof setTimeout === "function") {
          setTimeout(disconnectAll, Math.ceil((fade + 0.04) * 1000));
        } else {
          disconnectAll();
        }
      }
    }

    scheduleTracks(ctx, folder, tracks, songSec, speed, lookaheadSec) {
      const scheduled = new Set();
      this.stopAll(ctx, DEFAULT_FADE_SEC);
      const rate = Number(speed ?? 1.0) || 1.0;
      // Preserve pitch via legacy <audio> when speed != 1.0 (AudioBufferSourceNode pitches on rate change)
      if (!ctx || typeof ctx.createBufferSource !== "function" || Math.abs(rate - 1.0) > 0.001) {
        return scheduled;
      }

      const lookahead = Math.max(0, Number(lookaheadSec ?? 0.015) || 0);
      const startCtx = (Number(ctx.currentTime) || 0) + lookahead;
      const curSong = Math.max(0, Number(songSec) || 0);
      const list = Array.isArray(tracks) ? tracks : [];

      for (const track of list) {
        if (!track || track.empty || !track.filename) continue;
        if (track.kind === "midi" || track.kind === "drums") continue;
        if (!track.gainNode) continue;

        const buf = track.audioBuffer || this.getBuffer(folder, track.filename);
        if (!buf || !Number.isFinite(buf.duration) || buf.duration <= 0) continue;

        // Pause legacy <audio> element so it never doubles with the scheduled AudioBuffer
        if (track.audio && !track.audio.paused) {
          try { track.audio.pause(); } catch {}
        }

        const clips = (Array.isArray(track.clips) && track.clips.length)
          ? track.clips
          : [{
            offset: track.offset || 0,
            trimStart: track.trimStart || 0,
            trimEnd: track.trimEnd ?? null,
            gain: 1,
            muted: false,
          }];

        for (const clip of clips) {
          if (!clip || clip.muted) continue;
          const trimStart = Math.max(0, Number(clip.trimStart ?? clip.trim_start ?? 0) || 0);
          const rawTrimEnd = clip.trimEnd ?? clip.trim_end;
          const effEnd = (rawTrimEnd !== null && rawTrimEnd !== undefined && Number(rawTrimEnd) > trimStart + 0.05)
            ? Math.min(buf.duration, Number(rawTrimEnd))
            : buf.duration;
          const clipDur = effEnd - trimStart;
          if (!Number.isFinite(clipDur) || clipDur <= 0.005) continue;

          const startOnTimeline = Math.max(0, Number(clip.offset || 0) || 0);
          const endOnTimeline = startOnTimeline + clipDur;
          if (endOnTimeline <= curSong + 0.001) continue;

          let when = startCtx;
          let bufOffset = trimStart;
          let playDur = clipDur;
          let elapsedInClip = 0;
          if (startOnTimeline >= curSong) {
            when = startCtx + (startOnTimeline - curSong);
          } else {
            elapsedInClip = curSong - startOnTimeline;
            bufOffset = trimStart + elapsedInClip;
            playDur = clipDur - elapsedInClip;
          }
          if (playDur <= 0.004 || bufOffset >= buf.duration - 0.001) continue;

          const source = ctx.createBufferSource();
          source.buffer = buf;
          if (source.playbackRate) source.playbackRate.value = rate;

          const clipGain = ctx.createGain();
          const targetVol = Math.max(0, Math.min(2, Number(clip.gain ?? 1)));
          const rawFadeIn = Math.max(0, Math.min(clipDur * 0.9, Number(clip.fadeIn ?? clip.fade_in ?? 0) || 0));
          const rawFadeOut = Math.max(0, Math.min(clipDur - rawFadeIn, Number(clip.fadeOut ?? clip.fade_out ?? 0) || 0));
          let effIn = Math.max(DEFAULT_FADE_SEC, rawFadeIn);
          let effOut = Math.max(DEFAULT_FADE_SEC, rawFadeOut);
          if (effIn + effOut > clipDur) {
            const scale = clipDur / (effIn + effOut);
            effIn *= scale;
            effOut *= scale;
          }
          const fadeOutStart = clipDur - effOut;
          const endWhen = when + playDur;

          if (clipGain.gain && typeof clipGain.gain.setValueAtTime === "function") {
            if (typeof clipGain.gain.linearRampToValueAtTime === "function") {
              if (elapsedInClip <= 0.0001) {
                clipGain.gain.setValueAtTime(0, when);
                clipGain.gain.linearRampToValueAtTime(targetVol, when + effIn);
                if (fadeOutStart > effIn + 0.0002) {
                  clipGain.gain.setValueAtTime(targetVol, when + fadeOutStart);
                }
                clipGain.gain.linearRampToValueAtTime(0, endWhen);
              } else {
                // Mid-clip seek: compute exact envelope gain at elapsedInClip and ramp cleanly
                let startGain = targetVol;
                if (elapsedInClip < effIn) {
                  startGain = effIn > 0 ? targetVol * (elapsedInClip / effIn) : targetVol;
                } else if (elapsedInClip >= fadeOutStart) {
                  startGain = effOut > 0 ? targetVol * Math.max(0, (clipDur - elapsedInClip) / effOut) : 0;
                }
                const micro = Math.min(DEFAULT_FADE_SEC, playDur * 0.4);
                if (rawFadeIn <= DEFAULT_FADE_SEC && elapsedInClip >= effIn && elapsedInClip < fadeOutStart) {
                  clipGain.gain.setValueAtTime(0, when);
                  clipGain.gain.linearRampToValueAtTime(startGain, when + micro);
                } else {
                  clipGain.gain.setValueAtTime(startGain, when);
                }
                if (elapsedInClip < effIn) {
                  const remIn = Math.max(0.0005, effIn - elapsedInClip);
                  clipGain.gain.linearRampToValueAtTime(targetVol, Math.min(endWhen, when + remIn));
                }
                if (elapsedInClip < fadeOutStart) {
                  const remToOut = fadeOutStart - elapsedInClip;
                  clipGain.gain.setValueAtTime(targetVol, Math.min(endWhen, when + remToOut));
                }
                clipGain.gain.linearRampToValueAtTime(0, endWhen);
              }
            } else {
              clipGain.gain.setValueAtTime(targetVol, when);
            }
          }

          source.connect(clipGain);
          clipGain.connect(track.gainNode);

          const entry = { source, clipGain, trackKey: track.key, when, bufOffset, playDur };
          source.onended = () => {
            try { source.disconnect(); } catch {}
            try { clipGain.disconnect(); } catch {}
            const idx = this.activeSources.indexOf(entry);
            if (idx >= 0) this.activeSources.splice(idx, 1);
          };

          source.start(when, bufOffset, playDur);
          this.activeSources.push(entry);
        }

        scheduled.add(track.key);
      }

      return scheduled;
    }

    disposeAll(ctx) {
      this.stopAll(ctx, 0);
      this.buffers.clear();
      this.decoding.clear();
    }
  }

  return {
    Timebase,
    DawTransport,
    DawBufferPlayback,
    MAX_DECODE_SEC,
    DEFAULT_FADE_SEC,
  };
});
