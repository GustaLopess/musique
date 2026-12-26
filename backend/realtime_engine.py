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
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import queue
import sys
import threading
from pathlib import Path

from backend.vst_worker import _resolve_vst3_binary, _restore_state, _save_state

SAMPLE_RATE = 44100
BLOCK_SIZE = 512

CALLBACK_FUNCTION = 0x00030000
MIM_DATA = 0x3C3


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
        self.plugin_path = ""
        self.plugin_name = ""
        self.state_file = ""
        self.sample_rate = SAMPLE_RATE
        self.block_size = BLOCK_SIZE
        self.midi_queue: queue.Queue[bytes] = queue.Queue(maxsize=2048)
        self.stream = None
        self.stream_running = False
        self.midi_handles: list[int] = []
        self.midi_names: list[str] = []
        self._midi_cb_ref = None
        self.editor_open = False
        self.last_error = ""
        self.cmd_queue: queue.Queue[tuple[dict, dict, threading.Event]] = queue.Queue()
        self.running = True
        self.last_midi_note = ""


STATE = _EngineState()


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


def _audio_callback(outdata, frames: int, _time_info, _status) -> None:
    import numpy as np  # type: ignore

    plugin = STATE.plugin
    if plugin is None:
        outdata.fill(0)
        return

    msgs: list[tuple[bytes, float]] = []
    while True:
        try:
            raw = STATE.midi_queue.get_nowait()
            msgs.append((raw, 0.0))
        except queue.Empty:
            break

    try:
        dur = float(frames) / float(STATE.sample_rate)
        rendered = plugin(
            msgs,
            duration=dur,
            sample_rate=STATE.sample_rate,
            num_channels=2,
            reset=False,
        )
        arr = np.asarray(rendered, dtype=np.float32)
        if arr.ndim == 1:
            block = np.column_stack((arr, arr))
        elif arr.shape[0] == 1:
            block = np.column_stack((arr[0], arr[0]))
        elif arr.shape[0] >= 2:
            block = arr[:2].T
        else:
            block = np.zeros((frames, 2), dtype=np.float32)

        if len(block) < frames:
            pad = np.zeros((frames - len(block), 2), dtype=np.float32)
            block = np.vstack((block, pad))
        outdata[:] = np.clip(block[:frames], -1.0, 1.0)
    except Exception as exc:
        STATE.last_error = str(exc)
        outdata.fill(0)


def _ensure_audio_stream() -> None:
    import sounddevice as sd  # type: ignore

    if STATE.stream_running and STATE.stream is not None:
        return
    st = sd.OutputStream(
        samplerate=STATE.sample_rate,
        blocksize=STATE.block_size,
        channels=2,
        dtype="float32",
        callback=_audio_callback,
    )
    st.start()
    STATE.stream = st
    STATE.stream_running = True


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


def _load_vst(path_str: str, state_file: str = "") -> dict:
    import pedalboard  # type: ignore

    p = Path(path_str)
    bin_path = _resolve_vst3_binary(p)
    plugin = pedalboard.load_plugin(str(bin_path))
    if state_file:
        _restore_state(plugin, state_file)
    with STATE.lock:
        STATE.plugin = plugin
        STATE.plugin_path = str(p.resolve())
        STATE.plugin_name = p.stem
        STATE.state_file = state_file
        STATE.last_error = ""
    _ensure_audio_stream()
    if not STATE.midi_handles:
        _open_winmm_midi(-1)
    return {
        "ok": True,
        "name": p.stem,
        "path": str(p.resolve()),
        "is_instrument": bool(getattr(plugin, "is_instrument", False)),
        "is_effect": bool(getattr(plugin, "is_effect", True)),
        "midi_devices": list(STATE.midi_names),
        "audio_running": STATE.stream_running,
    }


def _status_dict() -> dict:
    return {
        "ok": True,
        "plugin_name": STATE.plugin_name,
        "plugin_path": STATE.plugin_path,
        "audio_running": STATE.stream_running,
        "editor_open": STATE.editor_open,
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

        if self.path == "/midi-select":
            names = _open_winmm_midi(int(req.get("index", -1)))
            self._reply({"ok": True, "open": names})
            return

        if self.path == "/quit":
            STATE.running = False
            ev = threading.Event()
            STATE.cmd_queue.put(({"action": "quit"}, {}, ev))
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
    plugin = STATE.plugin
    if plugin is None:
        resp_box.update({"ok": False, "error": "Nenhum plugin carregado no motor em tempo real."})
        ev.set()
        return
    if sys.platform == "win32":
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass
    STATE.editor_open = True
    resp_box.update({"ok": True, "editor_open": True, "name": STATE.plugin_name})
    ev.set()
    try:
        from backend.vst_worker import _fit_win32_editor_window

        stop_ev = threading.Event()
        t = threading.Thread(
            target=_fit_win32_editor_window,
            args=(STATE.plugin_name, stop_ev),
            daemon=True,
        )
        t.start()
        try:
            plugin.show_editor()
        finally:
            stop_ev.set()
            t.join(timeout=0.3)
        if STATE.state_file:
            _save_state(plugin, STATE.state_file)
    except Exception as exc:
        STATE.last_error = str(exc)
    finally:
        STATE.editor_open = False


def main() -> int:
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
                    res = _load_vst(str(req.get("path") or ""), str(req.get("state_file") or ""))
                    resp_box.update(res)
                    ev.set()
                elif action == "open_editor":
                    _open_editor_on_main(resp_box, ev)
                elif action == "stop":
                    _stop_audio_stream()
                    _close_winmm_midi()
                    STATE.plugin = None
                    STATE.plugin_path = ""
                    STATE.plugin_name = ""
                    resp_box.update({"ok": True})
                    ev.set()
                elif action == "quit":
                    ev.set()
                    break
            except Exception as exc:
                STATE.last_error = str(exc)
                resp_box.update({"ok": False, "error": str(exc)})
                ev.set()
    finally:
        _stop_audio_stream()
        _close_winmm_midi()
        try:
            srv.shutdown()
        except Exception:
            pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
