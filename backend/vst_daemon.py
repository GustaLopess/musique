"""Persistent crash-isolated VST3 daemon for Musique.

Keeps loaded pedalboard VST3 plugins warm in RAM so preview notes, inspect, and
rendering take ~15-30ms instead of 3-6 seconds per call (no Python/DLL reboot).

Protocol: newline-delimited JSON on stdin -> newline-delimited JSON on dedicated
protocol pipe (fd 1 duped at startup; OS fd 1 and sys.stdout redirected to stderr
so C++ plugin console prints like ABP/ABPL never corrupt IPC).
"""

from __future__ import annotations

import base64
import json
import os
import sys
import tempfile
from pathlib import Path

from backend.vst_worker import (
    _apply_params,
    _classify_kind,
    _extract_vst_params,
    _normalize_audio_array,
    _resolve_vst3_binary,
    _restore_state,
    _save_state,
)

_LOADED_PLUGINS: dict[tuple[str, str], tuple[object, int]] = {}


def _state_mtime_ns(state_file: str | None) -> int:
    if not state_file:
        return 0
    try:
        sp = Path(state_file)
        if sp.is_file():
            return sp.stat().st_mtime_ns
    except Exception:
        pass
    return 0


def _get_plugin(path_str: str, state_file: str | None = None, plugin_name: str | None = None):
    import pedalboard  # type: ignore

    p = Path(path_str)
    bin_path = _resolve_vst3_binary(p)
    pname = str(plugin_name or "").strip() or None
    key = (str(bin_path), str(state_file or ""), str(pname or ""))
    st_mtime = _state_mtime_ns(state_file)

    cached = _LOADED_PLUGINS.get(key)
    if cached is not None:
        plugin, prev_mtime = cached
        if st_mtime != prev_mtime and state_file:
            _restore_state(plugin, state_file)
            _LOADED_PLUGINS[key] = (plugin, st_mtime)
        return plugin, p

    plugin = pedalboard.load_plugin(str(bin_path), plugin_name=pname) if pname else pedalboard.load_plugin(str(bin_path))
    _restore_state(plugin, state_file)
    _LOADED_PLUGINS[key] = (plugin, st_mtime)
    return plugin, p


def _handle_request(req: dict) -> dict:
    action = str(req.get("action") or "")
    if action == "ping":
        return {"ok": True, "loaded_count": len(_LOADED_PLUGINS)}

    if action == "invalidate":
        path_str = str(req.get("path") or "")
        state_file = str(req.get("state_file") or "")
        if path_str:
            bin_path = str(_resolve_vst3_binary(Path(path_str)))
            dead = [k for k in _LOADED_PLUGINS if k[0] == bin_path and (not state_file or k[1] == state_file)]
            for k in dead:
                _LOADED_PLUGINS.pop(k, None)
        else:
            _LOADED_PLUGINS.clear()
        return {"ok": True}

    path_str = str(req.get("path") or "")
    state_file = req.get("state_file") or None
    plugin_name = req.get("plugin_name") or None
    plugin, p = _get_plugin(path_str, state_file, plugin_name=plugin_name)
    is_inst = bool(getattr(plugin, "is_instrument", False))
    is_fx = bool(getattr(plugin, "is_effect", True))
    try:
        lat_smp = max(0, int(getattr(plugin, "reported_latency_samples", 0) or 0))
    except Exception:
        lat_smp = 0

    if action == "warmup":
        return {
            "ok": True,
            "name": p.stem,
            "plugin_name": str(getattr(plugin, "name", None) or p.stem),
            "is_instrument": is_inst,
            "is_effect": is_fx,
            "kind": _classify_kind(is_inst, is_fx),
            "latency_samples": lat_smp,
        }

    if action == "inspect":
        return {
            "ok": True,
            "name": p.stem,
            "plugin_name": str(getattr(plugin, "name", None) or p.stem),
            "path": str(p.resolve()),
            "is_instrument": is_inst,
            "is_effect": is_fx,
            "kind": _classify_kind(is_inst, is_fx),
            "latency_samples": lat_smp,
            "parameters": _extract_vst_params(plugin),
        }

    if action == "set-params":
        _apply_params(plugin, req.get("params"))
        _save_state(plugin, state_file)
        return {
            "ok": True,
            "name": p.stem,
            "parameters": _extract_vst_params(plugin),
        }

    if action == "preview-note":
        import numpy as np  # type: ignore
        from pedalboard.io import AudioFile  # type: ignore

        midi_n = max(0, min(127, int(req.get("midi", 60))))
        vel = max(1, min(127, int(req.get("velocity", 108))))
        dur_s = max(0.15, min(2.0, float(req.get("duration", 0.65))))
        total_dur = dur_s + 0.45
        sr = 44100
        midi_msgs = [
            (bytes([0x90, midi_n, vel]), 0.0),
            (bytes([0x80, midi_n, 0]), dur_s),
        ]
        audio_out = plugin(midi_msgs, duration=total_dur, sample_rate=sr)
        arr = _normalize_audio_array(audio_out)
        peak = float(np.max(np.abs(arr))) if arr.size else 0.0

        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
            tmp_path = Path(tf.name)
        try:
            with AudioFile(str(tmp_path), "w", sr, arr.shape[0]) as f:
                f.write(arr)
            b64 = base64.b64encode(tmp_path.read_bytes()).decode("ascii")
        finally:
            try:
                tmp_path.unlink(missing_ok=True)
            except Exception:
                pass
        res: dict = {"ok": True, "mime": "audio/wav", "audio_b64": b64, "peak": peak}
        if peak < 1e-6:
            res["warning"] = "silence_detected"
        return res

    if action == "render-midi":
        import numpy as np  # type: ignore
        from pedalboard.io import AudioFile  # type: ignore

        _apply_params(plugin, req.get("params"))
        raw_msgs = req.get("midi_msgs") or []
        midi_msgs = [
            (bytes([int(m[0]), int(m[1]), int(m[2])]), float(m[3])) for m in raw_msgs
        ]
        midi_msgs.sort(key=lambda item: item[1])
        total_dur = max(0.5, min(360.0, float(req.get("duration") or 2.0)))
        sr = max(22050, min(48000, int(req.get("sample_rate") or 44100)))
        out_wav_path = Path(req["out_wav_path"])
        audio_out = plugin(midi_msgs, duration=total_dur, sample_rate=sr)
        arr = _normalize_audio_array(audio_out)
        peak = float(np.max(np.abs(arr))) if arr.size else 0.0
        out_wav_path.parent.mkdir(parents=True, exist_ok=True)
        with AudioFile(str(out_wav_path), "w", sr, arr.shape[0]) as f:
            f.write(arr)
        res = {"ok": True, "out_wav_path": str(out_wav_path), "peak": peak}
        if peak < 1e-6:
            res["warning"] = "silence_detected"
        return res

    return {"ok": False, "error": f"Ação desconhecida no daemon VST3: {action}"}


def _redirect_stdout_to_stderr():
    """Duplicate fd 1 for clean IPC and redirect OS fd 1 + sys.stdout to stderr/devnull."""
    proto_fd = os.dup(1)
    proto_out = os.fdopen(proto_fd, "w", encoding="utf-8", buffering=1)
    try:
        err_fd = sys.stderr.fileno() if sys.stderr is not None else -1
    except Exception:
        err_fd = -1
    if err_fd >= 0:
        os.dup2(err_fd, 1)
        sys.stdout = sys.stderr
    else:
        devnull_fd = os.open(os.devnull, os.O_WRONLY)
        try:
            os.dup2(devnull_fd, 1)
        finally:
            os.close(devnull_fd)
        sys.stdout = open(os.devnull, "w", encoding="utf-8")
    return proto_out


def main() -> int:
    proto_out = _redirect_stdout_to_stderr()
    try:
        while True:
            line = sys.stdin.readline()
            if not line:
                break
            raw = line.strip()
            if not raw:
                continue
            try:
                req = json.loads(raw)
                res = _handle_request(req)
            except Exception as exc:
                res = {"ok": False, "error": str(exc)}
            proto_out.write("__MUSIQUE_VST__:" + json.dumps(res, ensure_ascii=False) + "\n")
            proto_out.flush()
    finally:
        try:
            proto_out.close()
        except Exception:
            pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
