"""Isolated out-of-process VST3 worker for Musique.

Runs pedalboard VST3 loading, GUI editor (show_editor on main thread), and
audio/MIDI rendering in a dedicated child process so any native Win32/JUCE
crash or segfault inside a third-party .vst3 DLL cannot kill the main app.

CLI: python -m backend.vst_worker <action> <req_json> <resp_json>
"""

from __future__ import annotations

import json
import sys
from pathlib import Path


def _extract_vst_params(plugin) -> list[dict]:
    params: list[dict] = []
    for idx, (param_key, param_obj) in enumerate(plugin.parameters.items()):
        if idx >= 48:
            break
        try:
            raw_v = float(param_obj.raw_value)
        except Exception:
            raw_v = 0.0
        try:
            min_v = float(param_obj.min_value) if param_obj.min_value is not None else 0.0
        except Exception:
            min_v = 0.0
        try:
            max_v = float(param_obj.max_value) if param_obj.max_value is not None else 1.0
        except Exception:
            max_v = 1.0
        valid_vals = None
        try:
            vv = getattr(param_obj, "valid_values", None)
            if vv:
                valid_vals = [str(v) for v in list(vv)[:40]]
        except Exception:
            valid_vals = None
        is_bool = False
        try:
            is_bool = getattr(param_obj, "type", None) is bool
        except Exception:
            pass
        try:
            val_str = str(param_obj.string_value)
        except Exception:
            val_str = str(raw_v)
        params.append({
            "name": str(param_key),
            "label": str(getattr(param_obj, "name", None) or param_key),
            "raw_value": raw_v,
            "value": val_str,
            "min_value": min_v,
            "max_value": max_v,
            "valid_values": valid_vals,
            "is_boolean": is_bool,
        })
    return params


def _restore_state(plugin, state_file: str | None) -> None:
    if not state_file:
        return
    sp = Path(state_file)
    if not sp.is_file():
        return
    try:
        data = sp.read_bytes()
        if data and hasattr(plugin, "raw_state"):
            plugin.raw_state = data
    except Exception:
        pass


def _save_state(plugin, state_file: str | None) -> None:
    if not state_file or not hasattr(plugin, "raw_state"):
        return
    try:
        data = plugin.raw_state
        if data:
            sp = Path(state_file)
            sp.parent.mkdir(parents=True, exist_ok=True)
            sp.write_bytes(bytes(data))
    except Exception:
        pass


def _apply_params(plugin, params: dict | None) -> None:
    for k, v in (params or {}).items():
        try:
            if k in plugin.parameters:
                param_obj = plugin.parameters[k]
                if getattr(param_obj, "type", None) is bool:
                    setattr(plugin, k, bool(v))
                else:
                    param_obj.raw_value = float(v)
        except Exception:
            pass


def _write_resp(resp_path: Path, payload: dict) -> None:
    resp_path.parent.mkdir(parents=True, exist_ok=True)
    resp_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")


def _resolve_vst3_binary(p: Path) -> Path:
    """Resolve modern Windows .vst3 bundle folders to Contents/x86_64-win/*.vst3."""
    rp = p.resolve()
    if rp.is_dir():
        x64_dir = rp / "Contents" / "x86_64-win"
        if x64_dir.is_dir():
            preferred = x64_dir / rp.name
            if preferred.is_file():
                return preferred
            candidates = sorted(x for x in x64_dir.glob("*.vst3") if x.is_file())
            if candidates:
                return candidates[0]
    return rp


def _handle_inspect(req: dict) -> dict:
    import pedalboard  # type: ignore

    p = Path(req["path"])
    bin_path = _resolve_vst3_binary(p)
    plugin = pedalboard.load_plugin(str(bin_path))
    _restore_state(plugin, req.get("state_file"))
    return {
        "ok": True,
        "name": p.stem,
        "path": str(p.resolve()),
        "is_instrument": bool(getattr(plugin, "is_instrument", False)),
        "is_effect": bool(getattr(plugin, "is_effect", True)),
        "parameters": _extract_vst_params(plugin),
    }


def _handle_open_editor(req: dict) -> dict:
    import pedalboard  # type: ignore

    p = Path(req["path"])
    bin_path = _resolve_vst3_binary(p)
    plugin = pedalboard.load_plugin(str(bin_path))
    state_file = req.get("state_file")
    _restore_state(plugin, state_file)
    # Runs on this child process's main thread (Win32/JUCE GUI safe)
    if sys.platform == "win32":
        try:
            import ctypes

            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass
    plugin.show_editor()
    _save_state(plugin, state_file)
    return {
        "ok": True,
        "name": p.stem,
        "path": str(p.resolve()),
        "is_instrument": bool(getattr(plugin, "is_instrument", False)),
        "is_effect": bool(getattr(plugin, "is_effect", True)),
        "parameters": _extract_vst_params(plugin),
    }


def _handle_render_midi(req: dict) -> dict:
    import numpy as np  # type: ignore
    import pedalboard  # type: ignore
    from pedalboard.io import AudioFile  # type: ignore

    p = Path(req["path"])
    bin_path = _resolve_vst3_binary(p)
    plugin = pedalboard.load_plugin(str(bin_path))
    _restore_state(plugin, req.get("state_file"))
    _apply_params(plugin, req.get("params"))

    raw_msgs = req.get("midi_msgs") or []
    midi_msgs: list[tuple[bytes, float]] = [
        (bytes([int(m[0]), int(m[1]), int(m[2])]), float(m[3])) for m in raw_msgs
    ]
    midi_msgs.sort(key=lambda item: item[1])
    total_dur = max(0.5, min(360.0, float(req.get("duration") or 2.0)))
    sr = max(22050, min(48000, int(req.get("sample_rate") or 44100)))
    out_wav_path = Path(req["out_wav_path"])

    audio_out = plugin(midi_msgs, duration=total_dur, sample_rate=sr)
    arr = np.asarray(audio_out, dtype=np.float32)
    if arr.ndim == 1:
        arr = np.stack([arr, arr], axis=0)
    elif arr.shape[0] == 1:
        arr = np.concatenate([arr, arr], axis=0)
    elif arr.shape[0] > 2:
        arr = arr[:2]
    arr = np.clip(arr, -1.0, 1.0).astype(np.float32)

    out_wav_path.parent.mkdir(parents=True, exist_ok=True)
    with AudioFile(str(out_wav_path), "w", sr, arr.shape[0]) as f:
        f.write(arr)
    return {"ok": True, "out_wav_path": str(out_wav_path)}


def _handle_render_track(req: dict) -> dict:
    import numpy as np  # type: ignore
    import pedalboard  # type: ignore
    from pedalboard.io import AudioFile  # type: ignore

    p = Path(req["path"])
    bin_path = _resolve_vst3_binary(p)
    plugin = pedalboard.load_plugin(str(bin_path))
    if getattr(plugin, "is_instrument", False) and not getattr(plugin, "is_effect", True):
        return {
            "ok": False,
            "status_code": 400,
            "error": "Este plugin é um Instrumento (VSTi). Use-o no Piano Roll ou na Bateria para renderizar MIDI/Batida com ele!",
        }

    _restore_state(plugin, req.get("state_file"))
    _apply_params(plugin, req.get("params"))

    in_wav_path = Path(req["in_wav_path"])
    out_wav_path = Path(req["out_wav_path"])
    with AudioFile(str(in_wav_path)) as f:
        sr = int(f.samplerate)
        dry = f.read(f.frames)

    wet = plugin(dry.astype(np.float32, copy=False), sr)
    dw = max(0.0, min(1.0, float(req.get("dry_wet", 1.0))))
    if wet.shape == dry.shape:
        out = np.clip(dry * (1.0 - dw) + wet * dw, -1.0, 1.0).astype(np.float32)
    else:
        out = np.clip(wet, -1.0, 1.0).astype(np.float32)

    out_wav_path.parent.mkdir(parents=True, exist_ok=True)
    with AudioFile(str(out_wav_path), "w", sr, out.shape[0]) as f:
        f.write(out)
    return {"ok": True, "out_wav_path": str(out_wav_path)}


def main(argv: list[str]) -> int:
    if len(argv) != 4:
        print("Usage: python -m backend.vst_worker <action> <req_json> <resp_json>", file=sys.stderr)
        return 2
    action = argv[1]
    req_path = Path(argv[2])
    resp_path = Path(argv[3])
    try:
        req = json.loads(req_path.read_text(encoding="utf-8"))
        if action == "inspect":
            res = _handle_inspect(req)
        elif action == "open-editor":
            res = _handle_open_editor(req)
        elif action == "render-midi":
            res = _handle_render_midi(req)
        elif action == "render-track":
            res = _handle_render_track(req)
        else:
            res = {"ok": False, "status_code": 400, "error": f"Ação VST3 desconhecida: {action}"}
        _write_resp(resp_path, res)
        return 0 if res.get("ok") else 1
    except Exception as exc:
        try:
            _write_resp(resp_path, {"ok": False, "status_code": 500, "error": str(exc)})
        except Exception:
            pass
        return 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
