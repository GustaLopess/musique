"""Real-time low-latency VST3 + WinMM MIDI + PortAudio engine for Musique.

Runs in its own isolated child process so:
- The audio callback (sounddevice.OutputStream) processes continuous float32
  stereo blocks with `reset=False` (live envelopes, reverb tails, polyphony).
- Native Windows MIDI input keyboards (winmm.dll) feed MIDI events directly
  into the VST3 with ZERO browser permission popups.
- The VST3 native GUI editor (`show_editor()`) runs on the main thread while
  the audio callback and localhost HTTP control thread keep running — so users
  can tweak presets in real time AND hear every note simultaneously (like REAPER).

Usage:
  python -m backend.realtime_engine <port_file_path>
"""

from __future__ import annotations

import ctypes
from ctypes import wintypes
import gc
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import queue
import sys
import threading
from pathlib import Path

from backend.vst_worker import (
    _apply_params,
    _extract_vst_params,
    _focus_win32_hwnd,
    _resolve_vst3_binary,
    _restore_state,
    _save_state,
)

DEFAULT_SAMPLE_RATE = 44100
DEFAULT_BLOCK_SIZE = 512

CALLBACK_FUNCTION = 0x00030000
MIM_DATA = 0x3C3
WM_CLOSE = 0x0010


class MIDIINCAPSW(ctypes.Structure):
    _fields_ = [
        ("wMid", wintypes.WORD),
        ("wPid", wintypes.WORD),
        ("vDriverVersion", wintypes.UINT),
        ("szPname", wintypes.WCHAR * 32),
        ("dwSupport", wintypes.DWORD),
    ]


class _EngineState:
    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.plugin = None
        # Immutable snapshot swapped atomically off the audio thread:
        # (plugin, sample_rate, scratch_2ch, np_mod, bypass)
        self.active_slot = None
        self.bypass = False
        self.latency_samples = 0
        self.host_api_name = ""
        self._msg_buf: list[tuple[bytes, float]] = []
        self.plugin_path = ""
        self.plugin_name = ""
        self.track_key = ""
        self.state_file = ""
        self.sample_rate = DEFAULT_SAMPLE_RATE
        self.block_size = DEFAULT_BLOCK_SIZE
        self.audio_output = ""
        self.midi_queue: queue.Queue[bytes] = queue.Queue(maxsize=2048)
        self.stream = None
        self.stream_running = False
        self.midi_handles: list[int] = []
        self.midi_names: list[str] = []
        self._midi_cb_ref = None
        self.editor_open = False
        self.editor_hwnd = 0
        self.editor_closed_ev = threading.Event()
        self.editor_closed_ev.set()
        self.last_error = ""
        self.cmd_queue: queue.Queue[tuple[dict, dict, threading.Event]] = queue.Queue()
        self.running = True
        self.last_midi_note = ""


STATE = _EngineState()


def _init_settings_defaults() -> None:
    try:
        from backend.config import get_settings

        s = get_settings()
        sr = int(s.get("sample_rate") or DEFAULT_SAMPLE_RATE)
        bs = int(s.get("buffer_size") or DEFAULT_BLOCK_SIZE)
        if sr in (44100, 48000, 88200, 96000):
            STATE.sample_rate = sr
        if bs in (64, 128, 256, 512, 1024):
            STATE.block_size = bs
        STATE.audio_output = str(s.get("audio_output") or "").strip()
    except Exception:
        STATE.sample_rate = DEFAULT_SAMPLE_RATE
        STATE.block_size = DEFAULT_BLOCK_SIZE
        STATE.audio_output = ""


def _list_winmm_midi_inputs() -> list[dict]:
    if sys.platform != "win32":
        return []
    winmm = ctypes.windll.winmm
    count = int(winmm.midiInGetNumDevs())
    out: list[dict] = []
    for idx in range(count):
        caps = MIDIINCAPSW()
        if winmm.midiInGetDevCapsW(idx, ctypes.byref(caps), ctypes.sizeof(caps)) == 0:
            out.append({"index": idx, "name": str(caps.szPname)})
    return out


def _close_winmm_midi() -> None:
    if sys.platform != "win32":
        return
    winmm = ctypes.windll.winmm
    for h in STATE.midi_handles:
        try:
            winmm.midiInStop(h)
            winmm.midiInClose(h)
        except Exception:
            pass
    STATE.midi_handles.clear()
    STATE.midi_names.clear()


def _open_winmm_midi(device_index: int = -1) -> list[str]:
    if sys.platform != "win32":
        return []
    _close_winmm_midi()
    winmm = ctypes.windll.winmm
    devs = _list_winmm_midi_inputs()
    targets = devs if device_index < 0 else [d for d in devs if d["index"] == device_index]

    MIDIINPROC = ctypes.WINFUNCTYPE(
        None,
        wintypes.HANDLE,
        wintypes.UINT,
        ctypes.c_size_t,
        ctypes.c_size_t,
        ctypes.c_size_t,
    )

    def _on_midi(_h, wMsg, _dwInstance, dwParam1, _dwParam2):
        if wMsg != MIM_DATA:
            return
        status = dwParam1 & 0xFF
        d1 = (dwParam1 >> 8) & 0x7F
        d2 = (dwParam1 >> 16) & 0x7F
        cmd = status & 0xF0
        if cmd in (0x80, 0x90, 0xB0, 0xE0):
            try:
                STATE.midi_queue.put_nowait(bytes([status, d1, d2]))
            except queue.Full:
                pass
            if cmd == 0x90 and d2 > 0:
                STATE.last_midi_note = f"N{d1}:v{d2}"

    cb = MIDIINPROC(_on_midi)
    STATE._midi_cb_ref = cb

    for d in targets:
        h = wintypes.HANDLE()
        rc = winmm.midiInOpen(
            ctypes.byref(h),
            int(d["index"]),
            cb,
            0,
            CALLBACK_FUNCTION,
        )
        if rc == 0:
            winmm.midiInStart(h)
            STATE.midi_handles.append(h.value)
            STATE.midi_names.append(d["name"])
    return list(STATE.midi_names)


def _send_all_notes_off() -> None:
    while True:
        try:
            STATE.midi_queue.get_nowait()
        except queue.Empty:
            break
    for ch in range(16):
        for cc in (123, 64):
            try:
                STATE.midi_queue.put_nowait(bytes([0xB0 | ch, cc, 0]))
            except queue.Full:
                break


def _make_active_slot(plugin, sample_rate: int, block_size: int, bypass: bool = False):
    """Build an immutable slot tuple with pre-allocated scratch memory off the audio thread."""
    import numpy as np  # type: ignore

    scratch_2ch = np.zeros((max(2048, int(block_size or DEFAULT_BLOCK_SIZE)), 2), dtype=np.float32)
    return (plugin, int(sample_rate or DEFAULT_SAMPLE_RATE), scratch_2ch, np, bool(bypass))


def _audio_callback(outdata, frames: int, _time_info, _status) -> None:
    """Lock-free, allocation-minimal PortAudio output callback."""
    msgs = STATE._msg_buf
    msgs.clear()
    while True:
        try:
            raw = STATE.midi_queue.get_nowait()
            msgs.append((raw, 0.0))
        except queue.Empty:
            break

    # Atomic reference read — NO STATE.lock acquisition on the audio thread
    slot = STATE.active_slot
    if slot is None:
        outdata.fill(0.0)
        return

    plugin, sr, _scratch_2ch, np_mod, is_bypass = slot
    if is_bypass:
        outdata.fill(0.0)
        return
    try:
        rendered = plugin(
            msgs,
            duration=float(frames) / float(sr),
            sample_rate=sr,
            num_channels=2,
            reset=False,
        )
        arr = rendered if (getattr(rendered, "dtype", None) == np_mod.float32) else np_mod.asarray(rendered, dtype=np_mod.float32)
        np_mod.nan_to_num(arr, copy=False, nan=0.0, posinf=1.0, neginf=-1.0)
        ndim = arr.ndim
        n = 0
        if ndim == 1:
            n = min(frames, int(arr.shape[0]))
            if n > 0:
                outdata[:n, 0] = arr[:n]
                outdata[:n, 1] = arr[:n]
        elif ndim == 2 and arr.shape[0] == 1:
            n = min(frames, int(arr.shape[1]))
            if n > 0:
                outdata[:n, 0] = arr[0, :n]
                outdata[:n, 1] = arr[0, :n]
        elif ndim == 2 and arr.shape[0] >= 2:
            n = min(frames, int(arr.shape[1]))
            if n > 0:
                outdata[:n, 0] = arr[0, :n]
                outdata[:n, 1] = arr[1, :n]

        if n < frames:
            outdata[n:, :] = 0.0
        np_mod.clip(outdata, -1.0, 1.0, out=outdata)
    except Exception as exc:
        STATE.last_error = str(exc)
        outdata.fill(0.0)


def _resolve_output_device_index(sd_mod, output_name: str) -> int | None:
    """Prefer Windows WASAPI (low latency), then DirectSound, then MME."""
    if not output_name:
        return None
    target = output_name.strip().lower()
    if not target:
        return None
    # Strip trailing truncated parenthesis from MME labels like "SteelSeries Sonar - Gaming (Ste"
    short_target = target.split("(")[0].strip() if "(" in target else target
    try:
        devs = sd_mod.query_devices()
        ranked: list[tuple[int, int]] = []
        for idx, d in enumerate(devs):
            if int(d.get("max_output_channels") or 0) <= 0:
                continue
            nm = str(d.get("name") or "").strip().lower()
            exact = nm == target
            partial = (target in nm) or (short_target and len(short_target) >= 6 and short_target in nm)
            if not exact and not partial:
                continue
            try:
                api_name = str(sd_mod.query_hostapis(d["hostapi"])["name"] or "").lower()
            except Exception:
                api_name = ""
            if "wasapi" in api_name:
                api_rank = 0
            elif "directsound" in api_name:
                api_rank = 1
            elif "mme" in api_name:
                api_rank = 2
            else:
                api_rank = 3
            ranked.append((api_rank * 2 + (0 if exact else 1), idx))
        if ranked:
            ranked.sort(key=lambda x: x[0])
            return ranked[0][1]
    except Exception:
        pass
    return None


def _ensure_audio_stream(
    sample_rate: int | None = None,
    block_size: int | None = None,
    audio_output: str | None = None,
) -> None:
    import sounddevice as sd  # type: ignore

    req_sr = int(sample_rate) if sample_rate in (44100, 48000, 88200, 96000) else STATE.sample_rate
    req_bs = int(block_size) if block_size in (64, 128, 256, 512, 1024) else STATE.block_size
    req_out = STATE.audio_output if audio_output is None else str(audio_output).strip()

    changed = (req_sr != STATE.sample_rate) or (req_bs != STATE.block_size) or (req_out != STATE.audio_output)
    if STATE.stream_running and STATE.stream is not None and not changed:
        return
    if changed and STATE.stream is not None:
        _stop_audio_stream()

    dev_idx = _resolve_output_device_index(sd, req_out)
    attempts: list[tuple[int | None, int, int]] = [(dev_idx, req_sr, req_bs)]
    if dev_idx is not None:
        attempts.append((None, req_sr, req_bs))
    if (req_sr, req_bs) != (DEFAULT_SAMPLE_RATE, DEFAULT_BLOCK_SIZE):
        attempts.append((None, DEFAULT_SAMPLE_RATE, DEFAULT_BLOCK_SIZE))

    last_exc: Exception | None = None
    for d_idx, sr, bs in attempts:
        try:
            STATE.sample_rate = sr
            STATE.block_size = bs
            STATE.audio_output = req_out if d_idx == dev_idx else ""
            kwargs: dict = {
                "samplerate": sr,
                "blocksize": bs,
                "channels": 2,
                "dtype": "float32",
                "callback": _audio_callback,
            }
            if d_idx is not None:
                kwargs["device"] = d_idx
            st = sd.OutputStream(**kwargs)
            st.start()
            STATE.stream = st
            STATE.stream_running = True
            try:
                info = sd.query_devices(d_idx if d_idx is not None else sd.default.device[1])
                STATE.host_api_name = str(sd.query_hostapis(info["hostapi"])["name"] or "")
            except Exception:
                STATE.host_api_name = ""
            if STATE.plugin is not None:
                STATE.active_slot = _make_active_slot(STATE.plugin, STATE.sample_rate, STATE.block_size, STATE.bypass)
            if gc.isenabled():
                gc.disable()
            return
        except Exception as exc:
            last_exc = exc
    if last_exc is not None:
        raise last_exc


def _stop_audio_stream() -> None:
    st = STATE.stream
    STATE.stream = None
    STATE.stream_running = False
    if st is not None:
        try:
            st.stop()
            st.close()
        except Exception:
            pass
    if not gc.isenabled():
        gc.enable()
        gc.collect()


def _find_process_editor_hwnd() -> int:
    if sys.platform != "win32":
        return 0
    if STATE.editor_hwnd:
        try:
            if ctypes.windll.user32.IsWindow(STATE.editor_hwnd):
                return STATE.editor_hwnd
        except Exception:
            pass
    try:
        user32 = ctypes.windll.user32
        pid = os.getpid()
        found = 0
        WNDENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

        class RECT(ctypes.Structure):
            _fields_ = [("left", wintypes.LONG), ("top", wintypes.LONG), ("right", wintypes.LONG), ("bottom", wintypes.LONG)]

        def _cb(hwnd, _lp):
            nonlocal found
            if not user32.IsWindowVisible(hwnd):
                return True
            win_pid = wintypes.DWORD(0)
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(win_pid))
            if win_pid.value != pid:
                return True
            r = RECT()
            if user32.GetWindowRect(hwnd, ctypes.byref(r)) and (r.right - r.left) >= 120 and (r.bottom - r.top) >= 80:
                found = int(hwnd)
                return False
            return True

        user32.EnumWindows(WNDENUMPROC(_cb), 0)
        if found:
            STATE.editor_hwnd = found
        return found
    except Exception:
        return 0


def _close_editor_window(timeout: float = 3.0) -> bool:
    if not STATE.editor_open:
        return True
    if sys.platform == "win32":
        hwnd = _find_process_editor_hwnd()
        if hwnd:
            try:
                ctypes.windll.user32.PostMessageW(hwnd, WM_CLOSE, 0, 0)
            except Exception:
                pass
    return STATE.editor_closed_ev.wait(timeout=timeout)


def _load_vst(
    path_str: str,
    state_file: str = "",
    track_key: str = "",
    sample_rate: int | None = None,
    buffer_size: int | None = None,
    audio_output: str | None = None,
    plugin_name: str = "",
) -> dict:
    import pedalboard  # type: ignore

    p = Path(path_str)
    bin_path = _resolve_vst3_binary(p)
    _send_all_notes_off()
    with STATE.lock:
        if STATE.plugin is not None and STATE.state_file:
            _save_state(STATE.plugin, STATE.state_file)
    pname_arg = str(plugin_name or "").strip() or None
    plugin = pedalboard.load_plugin(str(bin_path), plugin_name=pname_arg) if pname_arg else pedalboard.load_plugin(str(bin_path))
    if state_file:
        _restore_state(plugin, state_file)
    try:
        lat_smp = max(0, int(getattr(plugin, "reported_latency_samples", 0) or 0))
    except Exception:
        lat_smp = 0
    with STATE.lock:
        STATE.plugin = plugin
        STATE.plugin_path = str(p.resolve())
        STATE.plugin_name = pname_arg or p.stem
        STATE.track_key = track_key
        STATE.state_file = state_file
        STATE.latency_samples = lat_smp
        STATE.bypass = False
        STATE.last_error = ""
    STATE.active_slot = _make_active_slot(plugin, STATE.sample_rate, STATE.block_size, False)
    _ensure_audio_stream(sample_rate=sample_rate, block_size=buffer_size, audio_output=audio_output)
    if not STATE.midi_handles:
        _open_winmm_midi(-1)
    return {
        "ok": True,
        "name": STATE.plugin_name,
        "path": str(p.resolve()),
        "track_key": track_key,
        "is_instrument": bool(getattr(plugin, "is_instrument", False)),
        "is_effect": bool(getattr(plugin, "is_effect", True)),
        "midi_devices": list(STATE.midi_names),
        "audio_running": STATE.stream_running,
        "host_api": STATE.host_api_name,
        "sample_rate": STATE.sample_rate,
        "block_size": STATE.block_size,
        "latency_samples": lat_smp,
        "bypass": False,
    }


def _status_dict() -> dict:
    return {
        "ok": True,
        "plugin_name": STATE.plugin_name,
        "plugin_path": STATE.plugin_path,
        "track_key": STATE.track_key,
        "audio_running": STATE.stream_running,
        "host_api": STATE.host_api_name,
        "bypass": STATE.bypass,
        "latency_samples": STATE.latency_samples,
        "editor_open": STATE.editor_open,
        "editor_hwnd": STATE.editor_hwnd,
        "midi_devices": list(STATE.midi_names),
        "available_midi": _list_winmm_midi_inputs(),
        "sample_rate": STATE.sample_rate,
        "block_size": STATE.block_size,
        "last_midi_note": STATE.last_midi_note,
        "last_error": STATE.last_error,
    }


class _Handler(BaseHTTPRequestHandler):
    def log_message(self, _fmt, *_args):
        return

    def _reply(self, payload: dict, code: int = 200) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        if self.path == "/status":
            self._reply(_status_dict())
        elif self.path == "/midi":
            self._reply({"ok": True, "devices": _list_winmm_midi_inputs(), "open": list(STATE.midi_names)})
        else:
            self._reply({"ok": False, "error": "Not found"}, 404)

    def do_POST(self):
        ln = int(self.headers.get("Content-Length") or "0")
        body = self.rfile.read(ln) if ln > 0 else b"{}"
        try:
            req = json.loads(body.decode("utf-8"))
        except Exception:
            req = {}

        if self.path == "/note-on":
            n = max(0, min(127, int(req.get("note", 60))))
            v = max(1, min(127, int(req.get("velocity", 108))))
            ch = max(0, min(15, int(req.get("channel", 0))))
            try:
                STATE.midi_queue.put_nowait(bytes([0x90 | ch, n, v]))
            except queue.Full:
                pass
            self._reply({"ok": True, "note": n})
            return

        if self.path == "/note-off":
            n = max(0, min(127, int(req.get("note", 60))))
            ch = max(0, min(15, int(req.get("channel", 0))))
            try:
                STATE.midi_queue.put_nowait(bytes([0x80 | ch, n, 0]))
            except queue.Full:
                pass
            self._reply({"ok": True, "note": n})
            return

        if self.path == "/panic":
            _send_all_notes_off()
            self._reply({"ok": True})
            return

        if self.path == "/bypass":
            bval = bool(req.get("bypass", False))
            STATE.bypass = bval
            if bval:
                _send_all_notes_off()
            if STATE.plugin is not None:
                STATE.active_slot = _make_active_slot(STATE.plugin, STATE.sample_rate, STATE.block_size, bval)
            self._reply({"ok": True, "bypass": bval})
            return

        if self.path == "/activate":
            active = bool(req.get("active", True))
            try:
                if active:
                    _ensure_audio_stream()
                else:
                    _send_all_notes_off()
                    _stop_audio_stream()
                self._reply({"ok": True, "audio_running": STATE.stream_running})
            except Exception as exc:
                self._reply({"ok": False, "error": str(exc)}, 500)
            return

        if self.path == "/set-params":
            with STATE.lock:
                plugin = STATE.plugin
                if plugin is None:
                    self._reply({"ok": False, "error": "Nenhum plugin carregado no motor em tempo real."}, 400)
                    return
                _apply_params(plugin, req.get("params"))
                if STATE.state_file:
                    _save_state(plugin, STATE.state_file)
                params_out = _extract_vst_params(plugin)
            self._reply({"ok": True, "parameters": params_out, "state_updated": True})
            return

        if self.path == "/close-editor":
            closed = _close_editor_window(timeout=3.0)
            params_out: list[dict] = []
            with STATE.lock:
                if STATE.plugin is not None:
                    params_out = _extract_vst_params(STATE.plugin)
            self._reply({
                "ok": True,
                "closed": closed,
                "editor_open": STATE.editor_open,
                "state_updated": True,
                "plugin_path": STATE.plugin_path,
                "track_key": STATE.track_key,
                "parameters": params_out,
            })
            return

        if self.path == "/focus-editor":
            if not STATE.editor_open:
                self._reply({"ok": False, "editor_open": False, "error": "Editor VST3 não está aberto."})
                return
            hwnd = _find_process_editor_hwnd()
            if hwnd:
                _focus_win32_hwnd(hwnd)
            self._reply({"ok": bool(hwnd), "editor_open": STATE.editor_open, "editor_hwnd": hwnd})
            return

        if self.path == "/midi-select":
            names = _open_winmm_midi(int(req.get("index", -1)))
            self._reply({"ok": True, "open": names})
            return

        if self.path == "/quit":
            if STATE.editor_open:
                _close_editor_window(timeout=3.0)
            STATE.running = False
            ev = threading.Event()
            STATE.cmd_queue.put(({"action": "quit"}, {}, ev))
            ev.wait(timeout=2.0)
            self._reply({"ok": True})
            return

        action_map = {
            "/load-vst": "load_vst",
            "/open-editor": "open_editor",
            "/stop": "stop",
        }
        action = action_map.get(self.path)
        if not action:
            self._reply({"ok": False, "error": "Unknown route"}, 404)
            return

        if action == "open_editor" and STATE.editor_open:
            hwnd = _find_process_editor_hwnd()
            if hwnd:
                _focus_win32_hwnd(hwnd)
            self._reply({"ok": True, "editor_open": True, "already_open": True, "name": STATE.plugin_name})
            return

        if action in ("load_vst", "stop") and STATE.editor_open:
            closed_ok = _close_editor_window(timeout=2.0)
            if not closed_ok:
                self._reply({"ok": False, "editor_stuck": True, "error": "Editor anterior não respondeu ao fechamento."}, 503)
                return

        req["action"] = action
        resp_box: dict = {}
        ev = threading.Event()
        STATE.cmd_queue.put((req, resp_box, ev))
        if action == "open_editor":
            ev.wait(timeout=10.0)
        else:
            ev.wait(timeout=45.0)
        self._reply(resp_box or {"ok": True, "pending": True})


def _open_editor_on_main(resp_box: dict, ev: threading.Event) -> None:
    with STATE.lock:
        plugin = STATE.plugin
        plugin_name = STATE.plugin_name
        state_file = STATE.state_file
    if plugin is None:
        resp_box.update({"ok": False, "error": "Nenhum plugin carregado no motor em tempo real."})
        ev.set()
        return
    if sys.platform == "win32":
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass
    STATE.editor_hwnd = 0
    STATE.editor_closed_ev.clear()
    STATE.editor_open = True
    resp_box.update({"ok": True, "editor_open": True, "name": plugin_name})
    ev.set()
    try:
        from backend.vst_worker import _fit_win32_editor_window

        stop_ev = threading.Event()
        hwnd_box: dict = {}

        def _fit_and_track() -> None:
            _fit_win32_editor_window(plugin_name, stop_ev, hwnd_box)
            if hwnd_box.get("hwnd"):
                STATE.editor_hwnd = int(hwnd_box["hwnd"])

        t = threading.Thread(target=_fit_and_track, daemon=True)
        t.start()
        try:
            plugin.show_editor()
        finally:
            stop_ev.set()
            t.join(timeout=0.3)
        if state_file:
            with STATE.lock:
                _save_state(plugin, state_file)
    except Exception as exc:
        STATE.last_error = str(exc)
    finally:
        STATE.editor_hwnd = 0
        STATE.editor_open = False
        STATE.editor_closed_ev.set()


def main() -> int:
    _init_settings_defaults()
    srv = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    port = int(srv.server_address[1])
    if len(sys.argv) >= 2 and sys.argv[1]:
        Path(sys.argv[1]).write_text(str(port), encoding="utf-8")
    else:
        sys.stdout.write(f"__MUSIQUE_RT_PORT__:{port}\n")
        sys.stdout.flush()

    http_thread = threading.Thread(target=srv.serve_forever, daemon=True)
    http_thread.start()

    try:
        while STATE.running:
            try:
                req, resp_box, ev = STATE.cmd_queue.get(timeout=0.1)
            except queue.Empty:
                continue
            action = str(req.get("action") or "")
            try:
                if action == "load_vst":
                    res = _load_vst(
                        str(req.get("path") or ""),
                        str(req.get("state_file") or ""),
                        str(req.get("track_key") or ""),
                        sample_rate=req.get("sample_rate"),
                        buffer_size=req.get("buffer_size"),
                        audio_output=req.get("audio_output"),
                        plugin_name=str(req.get("plugin_name") or ""),
                    )
                    resp_box.update(res)
                    ev.set()
                elif action == "open_editor":
                    _open_editor_on_main(resp_box, ev)
                elif action == "stop":
                    _send_all_notes_off()
                    STATE.active_slot = None
                    _stop_audio_stream()
                    _close_winmm_midi()
                    with STATE.lock:
                        if STATE.plugin is not None and STATE.state_file:
                            _save_state(STATE.plugin, STATE.state_file)
                        STATE.plugin = None
                        STATE.plugin_path = ""
                        STATE.plugin_name = ""
                        STATE.track_key = ""
                        STATE.state_file = ""
                    resp_box.update({"ok": True})
                    ev.set()
                elif action == "quit":
                    STATE.active_slot = None
                    with STATE.lock:
                        if STATE.plugin is not None and STATE.state_file:
                            _save_state(STATE.plugin, STATE.state_file)
                    ev.set()
                    break
            except Exception as exc:
                STATE.last_error = str(exc)
                resp_box.update({"ok": False, "error": str(exc)})
                ev.set()
    finally:
        STATE.active_slot = None
        _stop_audio_stream()
        _close_winmm_midi()
        try:
            srv.shutdown()
        except Exception:
            pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
