"""Isolated out-of-process VST3 worker for Musique.

Runs pedalboard VST3 loading, probing, GUI editor (show_editor on main thread),
and audio/MIDI rendering in a dedicated child process so any native Win32/JUCE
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


def _normalize_audio_array(audio_out):
    import numpy as np  # type: ignore

    arr = np.asarray(audio_out, dtype=np.float32)
    arr = np.nan_to_num(arr, nan=0.0, posinf=1.0, neginf=-1.0)
    if arr.ndim == 1:
        arr = np.stack([arr, arr], axis=0)
    elif arr.ndim == 2:
        if arr.shape[0] == 1:
            arr = np.concatenate([arr, arr], axis=0)
        elif arr.shape[0] > 2:
            arr = arr[:2]
    else:
        arr = arr.reshape(1, -1)
        arr = np.concatenate([arr, arr], axis=0)
    return np.clip(arr, -1.0, 1.0).astype(np.float32)


def _get_latency_samples(plugin) -> int:
    try:
        return max(0, int(getattr(plugin, "reported_latency_samples", 0) or 0))
    except Exception:
        return 0


def _apply_pdc(wet, target_frames: int, latency_samples: int):
    """Trim plugin-reported latency samples and match exact target_frames (0-sample shift)."""
    import numpy as np  # type: ignore

    lat = max(0, int(latency_samples or 0))
    tgt = max(0, int(target_frames or 0))
    arr = _normalize_audio_array(wet)
    if lat > 0 and arr.shape[1] > lat:
        arr = arr[:, lat:]
    if arr.shape[1] > tgt:
        arr = arr[:, :tgt]
    elif arr.shape[1] < tgt:
        pad = np.zeros((arr.shape[0], tgt - arr.shape[1]), dtype=np.float32)
        arr = np.concatenate([arr, pad], axis=1)
    return arr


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


def _classify_kind(is_inst: bool, is_fx: bool) -> str:
    if is_inst and is_fx:
        return "hybrid"
    if is_inst:
        return "instrument"
    if is_fx:
        return "effect"
    return "unknown"


def _handle_probe(req: dict) -> dict:
    import pedalboard  # type: ignore

    p = Path(req["path"])
    bin_path = _resolve_vst3_binary(p)
    sub_names: list[str] = []
    try:
        sub_names = [str(n) for n in (pedalboard.VST3Plugin.get_plugin_names_for_file(str(bin_path)) or []) if str(n).strip()]
    except Exception:
        sub_names = []

    target_names = sub_names or [p.stem]
    probed: list[dict] = []
    for sub_name in target_names[:16]:
        if sub_names and len(sub_names) > 1:
            plugin = pedalboard.load_plugin(str(bin_path), plugin_name=sub_name)
        else:
            plugin = pedalboard.load_plugin(str(bin_path))
        is_inst = bool(getattr(plugin, "is_instrument", False))
        is_fx = bool(getattr(plugin, "is_effect", True))
        p_name = str(getattr(plugin, "name", None) or sub_name or p.stem)
        probed.append({
            "name": p_name,
            "plugin_name": sub_name,
            "is_instrument": is_inst,
            "is_effect": is_fx,
            "kind": _classify_kind(is_inst, is_fx),
            "latency_samples": _get_latency_samples(plugin),
        })

    primary = probed[0]
    return {
        "ok": True,
        "name": primary["name"],
        "plugin_name": primary["plugin_name"],
        "path": str(p.resolve()),
        "is_instrument": primary["is_instrument"],
        "is_effect": primary["is_effect"],
        "kind": primary["kind"],
        "latency_samples": primary["latency_samples"],
        "sub_plugins": probed,
    }


def _handle_inspect(req: dict) -> dict:
    import pedalboard  # type: ignore

    p = Path(req["path"])
    bin_path = _resolve_vst3_binary(p)
    plugin_name = str(req.get("plugin_name") or "").strip() or None
    plugin = pedalboard.load_plugin(str(bin_path), plugin_name=plugin_name) if plugin_name else pedalboard.load_plugin(str(bin_path))
    _restore_state(plugin, req.get("state_file"))
    is_inst = bool(getattr(plugin, "is_instrument", False))
    is_fx = bool(getattr(plugin, "is_effect", True))
    return {
        "ok": True,
        "name": p.stem,
        "plugin_name": str(getattr(plugin, "name", None) or p.stem),
        "path": str(p.resolve()),
        "is_instrument": is_inst,
        "is_effect": is_fx,
        "kind": _classify_kind(is_inst, is_fx),
        "latency_samples": _get_latency_samples(plugin),
        "parameters": _extract_vst_params(plugin),
    }


def _focus_win32_hwnd(hwnd: int) -> None:
    if sys.platform != "win32" or not hwnd:
        return
    try:
        import ctypes

        user32 = ctypes.windll.user32
        SW_RESTORE = 9
        SW_SHOW = 5
        HWND_TOP = 0
        SWP_NOMOVE = 0x0002
        SWP_NOSIZE = 0x0001
        SWP_SHOWWINDOW = 0x0040
        ASFW_ANY = -1

        try:
            user32.AllowSetForegroundWindow(ASFW_ANY)
        except Exception:
            pass
        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, SW_RESTORE)
        else:
            user32.ShowWindow(hwnd, SW_SHOW)
        user32.SetWindowPos(hwnd, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW)
        try:
            user32.BringWindowToTop(hwnd)
        except Exception:
            pass
        try:
            user32.SetForegroundWindow(hwnd)
        except Exception:
            pass
    except Exception:
        pass


def _fit_win32_editor_window(plugin_name: str, stop_event, hwnd_box: dict | None = None) -> None:
    """Keep third-party VST3 editor windows movable, resizable, centered, foregrounded, and inside screen bounds."""
    if sys.platform != "win32":
        return
    try:
        import ctypes
        from ctypes import wintypes
        import os

        user32 = ctypes.windll.user32
        pid = os.getpid()

        GWL_STYLE = -16
        WS_CAPTION = 0x00C00000
        WS_SYSMENU = 0x00080000
        WS_THICKFRAME = 0x00040000
        WS_MINIMIZEBOX = 0x00020000
        HWND_TOP = 0
        SWP_FRAMECHANGED = 0x0020
        SWP_SHOWWINDOW = 0x0040
        SW_RESTORE = 9
        SPI_GETWORKAREA = 0x0030
        ASFW_ANY = -1

        class RECT(ctypes.Structure):
            _fields_ = [("left", wintypes.LONG), ("top", wintypes.LONG), ("right", wintypes.LONG), ("bottom", wintypes.LONG)]

        wa = RECT()
        if not user32.SystemParametersInfoW(SPI_GETWORKAREA, 0, ctypes.byref(wa), 0):
            wa.left, wa.top, wa.right, wa.bottom = 0, 0, 1280, 720
        max_w = max(520, int((wa.right - wa.left) * 0.88))
        max_h = max(360, int((wa.bottom - wa.top) * 0.84))

        found_hwnds: set[int] = set()
        WNDENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

        def _cb(hwnd, _lp):
            if not user32.IsWindowVisible(hwnd):
                return True
            win_pid = wintypes.DWORD(0)
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(win_pid))
            if win_pid.value != pid or hwnd in found_hwnds:
                return True
            r = RECT()
            if not user32.GetWindowRect(hwnd, ctypes.byref(r)):
                return True
            w = r.right - r.left
            h = r.bottom - r.top
            if w < 120 or h < 80:
                return True
            found_hwnds.add(hwnd)
            if hwnd_box is not None:
                hwnd_box["hwnd"] = int(hwnd)
            if user32.IsIconic(hwnd):
                user32.ShowWindow(hwnd, SW_RESTORE)
            # Ensure clean movable/resizable window chrome
            style = user32.GetWindowLongW(hwnd, GWL_STYLE)
            want_style = style | WS_CAPTION | WS_SYSMENU | WS_THICKFRAME | WS_MINIMIZEBOX
            if want_style != style:
                user32.SetWindowLongW(hwnd, GWL_STYLE, want_style)
            nw = min(w, max_w)
            nh = min(h, max_h)
            cx = wa.left + max(0, ((wa.right - wa.left) - nw) // 2)
            cy = wa.top + max(0, ((wa.bottom - wa.top) - nh) // 2)
            try:
                user32.AllowSetForegroundWindow(ASFW_ANY)
            except Exception:
                pass
            user32.SetWindowPos(hwnd, HWND_TOP, cx, cy, nw, nh, SWP_FRAMECHANGED | SWP_SHOWWINDOW)
            try:
                user32.SetWindowTextW(hwnd, f"Musique VST3 — {plugin_name}")
            except Exception:
                pass
            try:
                user32.BringWindowToTop(hwnd)
                user32.SetForegroundWindow(hwnd)
            except Exception:
                pass
            return True

        cb_ref = WNDENUMPROC(_cb)
        # Poll up to 18s (120 * 0.15s) to accommodate heavy plugins like Surge XT
        for _ in range(120):
            if stop_event.is_set():
                return
            user32.EnumWindows(cb_ref, 0)
            if found_hwnds:
                return
            stop_event.wait(0.15)
    except Exception:
        return


def _handle_open_editor(req: dict) -> dict:
    import threading
    import pedalboard  # type: ignore

    p = Path(req["path"])
    bin_path = _resolve_vst3_binary(p)
    plugin_name = str(req.get("plugin_name") or "").strip() or None
    plugin = pedalboard.load_plugin(str(bin_path), plugin_name=plugin_name) if plugin_name else pedalboard.load_plugin(str(bin_path))
    state_file = req.get("state_file")
    _restore_state(plugin, state_file)
    # Runs on this child process's main thread (Win32/JUCE GUI safe)
    if sys.platform == "win32":
        try:
            import ctypes

            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass
    stop_ev = threading.Event()
    hwnd_box: dict = {}
    t = threading.Thread(target=_fit_win32_editor_window, args=(p.stem, stop_ev, hwnd_box), daemon=True)
    t.start()
    try:
        plugin.show_editor()
    finally:
        stop_ev.set()
        t.join(timeout=0.3)
    _save_state(plugin, state_file)
    is_inst = bool(getattr(plugin, "is_instrument", False))
    is_fx = bool(getattr(plugin, "is_effect", True))
    return {
        "ok": True,
        "name": p.stem,
        "plugin_name": str(getattr(plugin, "name", None) or p.stem),
        "path": str(p.resolve()),
        "is_instrument": is_inst,
        "is_effect": is_fx,
        "kind": _classify_kind(is_inst, is_fx),
        "state_updated": True,
        "parameters": _extract_vst_params(plugin),
    }


def _handle_render_midi(req: dict) -> dict:
    import numpy as np  # type: ignore
    import pedalboard  # type: ignore
    from pedalboard.io import AudioFile  # type: ignore

    p = Path(req["path"])
    bin_path = _resolve_vst3_binary(p)
    plugin_name = str(req.get("plugin_name") or "").strip() or None
    plugin = pedalboard.load_plugin(str(bin_path), plugin_name=plugin_name) if plugin_name else pedalboard.load_plugin(str(bin_path))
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

    lat = _get_latency_samples(plugin)
    extra_dur = float(lat) / float(sr) if lat > 0 else 0.0
    audio_out = plugin(midi_msgs, duration=total_dur + extra_dur, sample_rate=sr)
    target_frames = max(1, int(round(total_dur * sr)))
    arr = _apply_pdc(audio_out, target_frames, lat)
    peak = float(np.max(np.abs(arr))) if arr.size else 0.0

    out_wav_path.parent.mkdir(parents=True, exist_ok=True)
    with AudioFile(str(out_wav_path), "w", sr, arr.shape[0]) as f:
        f.write(arr)
    res: dict = {"ok": True, "out_wav_path": str(out_wav_path), "peak": peak, "latency_samples": lat}
    if peak < 1e-6:
        res["warning"] = "silence_detected"
    return res


def _handle_render_track(req: dict) -> dict:
    import numpy as np  # type: ignore
    import pedalboard  # type: ignore
    from pedalboard.io import AudioFile  # type: ignore

    p = Path(req["path"])
    bin_path = _resolve_vst3_binary(p)
    plugin_name = str(req.get("plugin_name") or "").strip() or None
    plugin = pedalboard.load_plugin(str(bin_path), plugin_name=plugin_name) if plugin_name else pedalboard.load_plugin(str(bin_path))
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

    dry_norm = _normalize_audio_array(dry)
    target_frames = int(dry_norm.shape[1])
    lat = _get_latency_samples(plugin)
    proc_in = np.pad(dry_norm, ((0, 0), (0, lat)), mode="constant") if lat > 0 else dry_norm
    wet = _apply_pdc(plugin(proc_in.astype(np.float32, copy=False), sr), target_frames, lat)
    dw = max(0.0, min(1.0, float(req.get("dry_wet", 1.0))))
    out = np.clip(dry_norm * (1.0 - dw) + wet * dw, -1.0, 1.0).astype(np.float32)

    out_wav_path.parent.mkdir(parents=True, exist_ok=True)
    with AudioFile(str(out_wav_path), "w", sr, out.shape[0]) as f:
        f.write(out)
    peak = float(np.max(np.abs(out))) if out.size else 0.0
    return {"ok": True, "out_wav_path": str(out_wav_path), "latency_samples": lat, "peak": peak}


def _handle_render_chain(req: dict) -> dict:
    """Process an ordered multi-slot VST3 effect chain with per-slot PDC and dry/wet."""
    import numpy as np  # type: ignore
    import pedalboard  # type: ignore
    from pedalboard.io import AudioFile  # type: ignore

    in_wav_path = Path(req["in_wav_path"])
    out_wav_path = Path(req["out_wav_path"])
    with AudioFile(str(in_wav_path)) as f:
        sr = int(f.samplerate)
        dry = f.read(f.frames)

    cur = _normalize_audio_array(dry)
    target_frames = int(cur.shape[1])
    total_lat = 0
    applied = 0
    slot_reports: list[dict] = []

    for slot in (req.get("chain") or [])[:16]:
        if not isinstance(slot, dict):
            continue
        if slot.get("bypass") or slot.get("enabled") is False:
            continue
        p_str = str(slot.get("path") or "").strip()
        if not p_str:
            continue
        p = Path(p_str)
        bin_path = _resolve_vst3_binary(p)
        pname = str(slot.get("plugin_name") or "").strip() or None
        plugin = pedalboard.load_plugin(str(bin_path), plugin_name=pname) if pname else pedalboard.load_plugin(str(bin_path))
        if getattr(plugin, "is_instrument", False) and not getattr(plugin, "is_effect", True):
            continue
        _restore_state(plugin, slot.get("state_file"))
        _apply_params(plugin, slot.get("params"))
        lat = _get_latency_samples(plugin)
        proc_in = np.pad(cur, ((0, 0), (0, lat)), mode="constant") if lat > 0 else cur
        wet = _apply_pdc(plugin(proc_in.astype(np.float32, copy=False), sr, reset=True), target_frames, lat)
        dw = max(0.0, min(1.0, float(slot.get("dry_wet", 1.0))))
        cur = np.clip(cur * (1.0 - dw) + wet * dw, -1.0, 1.0).astype(np.float32)
        total_lat += lat
        applied += 1
        slot_reports.append({"path": str(p), "name": p.stem, "latency_samples": lat, "dry_wet": dw})

    out_wav_path.parent.mkdir(parents=True, exist_ok=True)
    with AudioFile(str(out_wav_path), "w", sr, cur.shape[0]) as f:
        f.write(cur)
    peak = float(np.max(np.abs(cur))) if cur.size else 0.0
    return {
        "ok": True,
        "out_wav_path": str(out_wav_path),
        "total_latency_samples": total_lat,
        "slots_applied": applied,
        "slots": slot_reports,
        "peak": peak,
    }


def main(argv: list[str]) -> int:
    if len(argv) != 4:
        print("Usage: python -m backend.vst_worker <action> <req_json> <resp_json>", file=sys.stderr)
        return 2
    action = argv[1]
    req_path = Path(argv[2])
    resp_path = Path(argv[3])
    try:
        req = json.loads(req_path.read_text(encoding="utf-8"))
        if action == "probe":
            res = _handle_probe(req)
        elif action == "inspect":
            res = _handle_inspect(req)
        elif action == "open-editor":
            res = _handle_open_editor(req)
        elif action == "render-midi":
            res = _handle_render_midi(req)
        elif action == "render-track":
            res = _handle_render_track(req)
        elif action == "render-chain":
            res = _handle_render_chain(req)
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
