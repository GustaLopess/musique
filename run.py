from __future__ import annotations

import ctypes
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import webbrowser
from pathlib import Path

import uvicorn


def _get_icon_path() -> Path | None:
    base_dir = Path(__file__).resolve().parent
    ico_path = base_dir / "app_icon.ico"
    if not ico_path.is_file():
        ico_path = base_dir / "installer" / "app_icon.ico"
    return ico_path if ico_path.is_file() else None


def _apply_windows_icon_async(title: str = "Musique") -> None:
    """Ensure the desktop window titlebar and taskbar always display Musique's icon."""
    if sys.platform != "win32":
        return
    ico_path = _get_icon_path()
    if not ico_path:
        return

    def _worker() -> None:
        user32 = ctypes.windll.user32
        user32.LoadImageW.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_uint, ctypes.c_int, ctypes.c_int, ctypes.c_uint]
        user32.LoadImageW.restype = ctypes.c_void_p
        user32.FindWindowW.argtypes = [ctypes.c_wchar_p, ctypes.c_wchar_p]
        user32.FindWindowW.restype = ctypes.c_void_p
        user32.SendMessageW.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_size_t, ctypes.c_ssize_t]
        user32.SendMessageW.restype = ctypes.c_ssize_t
        WM_SETICON = 0x0080
        ICON_SMALL = 0
        ICON_BIG = 1
        IMAGE_ICON = 1
        LR_LOADFROMFILE = 0x0010
        h_small = user32.LoadImageW(None, str(ico_path), IMAGE_ICON, 16, 16, LR_LOADFROMFILE)
        h_big = user32.LoadImageW(None, str(ico_path), IMAGE_ICON, 48, 48, LR_LOADFROMFILE)
        if not h_small and not h_big:
            return
        deadline = time.time() + 8.0
        while time.time() < deadline:
            hwnd = user32.FindWindowW(None, title)
            if hwnd:
                if h_small:
                    user32.SendMessageW(hwnd, WM_SETICON, ICON_SMALL, h_small)
                if h_big:
                    user32.SendMessageW(hwnd, WM_SETICON, ICON_BIG, h_big)
                return
            time.sleep(0.1)

    threading.Thread(target=_worker, daemon=True).start()


def _ensure_stdio() -> None:
    """Guard against pythonw.exe where stdout/stderr may be None."""
    if sys.stdout is None:
        sys.stdout = open(os.devnull, "w", encoding="utf-8")
    if sys.stderr is None:
        sys.stderr = open(os.devnull, "w", encoding="utf-8")


def _try_restore_existing_instance(port: int = 8765) -> bool:
    """If Musique is already running in the system tray, restore its window instead of restarting."""
    import json
    import urllib.request

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.settimeout(0.2)
        if probe.connect_ex(("127.0.0.1", port)) != 0:
            return False
    try:
        req = urllib.request.Request(f"http://127.0.0.1:{port}/api/window/show", method="POST")
        with urllib.request.urlopen(req, timeout=0.6) as resp:
            if resp.status == 200:
                data = json.loads(resp.read().decode("utf-8", errors="ignore") or "{}")
                return bool(data.get("shown"))
    except Exception:
        return False
    return False


def _shutdown_stale_instance(port: int = 8765) -> None:
    """Ask any stale local Musique server on preferred port to exit before binding."""
    import urllib.request

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.settimeout(0.25)
        if probe.connect_ex(("127.0.0.1", port)) != 0:
            return
    try:
        req = urllib.request.Request(f"http://127.0.0.1:{port}/api/shutdown", method="POST")
        with urllib.request.urlopen(req, timeout=0.8):
            pass
    except Exception:
        return
    deadline = time.time() + 1.4
    while time.time() < deadline:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
            probe.settimeout(0.2)
            if probe.connect_ex(("127.0.0.1", port)) != 0:
                return
        time.sleep(0.1)


def _find_free_port(host: str, preferred: int) -> int:
    """Find a genuinely free port without SO_REUSEADDR (prevents Windows zombie-port hijacking)."""
    excl = getattr(socket, "SO_EXCLUSIVEADDRUSE", None)
    for port in range(preferred, preferred + 20):
        # 1. If anything is actively accepting connections on loopback, skip it!
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
            probe.settimeout(0.15)
            if probe.connect_ex(("127.0.0.1", port)) == 0:
                continue
        # 2. Verify exclusive bind on BOTH 127.0.0.1 and target host (no SO_REUSEADDR on Windows!)
        ok = True
        for bind_host in dict.fromkeys(("127.0.0.1", host)):
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
                if sys.platform == "win32" and excl is not None:
                    try:
                        sock.setsockopt(socket.SOL_SOCKET, excl, 1)
                    except OSError:
                        pass
                try:
                    sock.bind((bind_host, port))
                except OSError:
                    ok = False
                    break
        if ok:
            return port
    return preferred


def _wait_for_server(host: str, port: int, timeout: float = 8.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.settimeout(0.2)
            try:
                sock.connect((host, port))
                return True
            except OSError:
                time.sleep(0.03)
    return False


def _find_app_browser() -> str | None:
    """Locate Edge or Chrome to open a lightweight frameless --app window as fallback."""
    candidates = [
        shutil.which("msedge"),
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        shutil.which("chrome"),
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ]
    for path in candidates:
        if path and os.path.isfile(path):
            return path
    return None


def _run_server(host: str, port: int) -> uvicorn.Server:
    config = uvicorn.Config(
        "backend.app:app",
        host=host,
        port=port,
        log_level="warning",
        use_colors=False,
    )
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    return server


def main() -> None:
    _ensure_stdio()
    if sys.platform == "win32":
        try:
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("Musique.Studio.App")
        except Exception:
            pass
    # Activate global Windows anti-CMD patch immediately before any subprocess runs
    import backend  # noqa: F401
    local_only = "--local-only" in sys.argv
    host = "127.0.0.1" if local_only else "0.0.0.0"
    display_host = "127.0.0.1"
    force_browser = "--browser" in sys.argv
    if not force_browser and _try_restore_existing_instance(8765):
        return
    _shutdown_stale_instance(8765)
    port = _find_free_port(host, 8765)
    os.environ["MUSIQUE_PORT"] = str(port)
    url = f"http://{display_host}:{port}"

    print(f"\n  Musique rodando em: {url}")
    if not local_only:
        print("  Acesso Wi-Fi (celular) ativado por padrão — clique no ícone de celular no app para ver o QR Code.")
    print("  Feche a janela para minimizar na bandeja do Windows.\n")

    server = _run_server(host, port)
    _wait_for_server(display_host, port, timeout=10.0)

    # 1. Preferred: lightweight native desktop window via pywebview (Windows WebView2) + System Tray
    if not force_browser:
        try:
            import webview  # type: ignore

            try:
                webview.settings["ALLOW_DOWNLOADS"] = True
            except Exception:
                pass
            win = webview.create_window(
                "Musique",
                url,
                width=1240,
                height=840,
                min_size=(880, 600),
                background_color="#0b0d12",
            )
            _apply_windows_icon_async("Musique")

            exit_requested = threading.Event()
            balloon_state = {"shown": False}
            tray = None

            def _trim_ram_bg() -> None:
                try:
                    from backend.app import trim_process_memory

                    trim_process_memory()
                except Exception:
                    pass

            def _show_window() -> None:
                try:
                    win.show()
                except Exception:
                    pass
                try:
                    win.restore()
                except Exception:
                    pass
                if sys.platform == "win32":
                    try:
                        user32 = ctypes.windll.user32
                        user32.FindWindowW.argtypes = [ctypes.c_wchar_p, ctypes.c_wchar_p]
                        user32.FindWindowW.restype = ctypes.c_void_p
                        user32.ShowWindow.argtypes = [ctypes.c_void_p, ctypes.c_int]
                        user32.ShowWindow.restype = ctypes.c_int
                        user32.SetForegroundWindow.argtypes = [ctypes.c_void_p]
                        user32.SetForegroundWindow.restype = ctypes.c_int
                        hwnd = user32.FindWindowW(None, "Musique")
                        if hwnd:
                            user32.ShowWindow(hwnd, 9)  # SW_RESTORE
                            user32.SetForegroundWindow(hwnd)
                    except Exception:
                        pass

            def _open_downloads_dir() -> None:
                try:
                    from backend.config import get_downloads_dir

                    target = get_downloads_dir()
                    target.mkdir(parents=True, exist_ok=True)
                    if sys.platform == "win32":
                        os.startfile(str(target))  # type: ignore[attr-defined]
                except Exception:
                    pass

            def _quit_app() -> None:
                if exit_requested.is_set():
                    return
                exit_requested.set()
                if tray is not None:
                    tray.stop()
                server.should_exit = True
                try:
                    win.destroy()
                except Exception:
                    pass

                def _force_exit() -> None:
                    time.sleep(0.45)
                    os._exit(0)

                threading.Thread(target=_force_exit, daemon=True).start()

            def _on_closing() -> bool:
                if exit_requested.is_set() or sys.platform != "win32" or tray is None:
                    return True
                try:
                    win.hide()
                except Exception:
                    return True
                threading.Thread(target=_trim_ram_bg, daemon=True).start()
                if not balloon_state["shown"]:
                    balloon_state["shown"] = True
                    tray.show_balloon(
                        "Musique continua aberto",
                        "Ficou na bandeja do Windows. Clique no ícone para abrir ou clique com o botão direito para sair.",
                    )
                return False

            win.events.closing += _on_closing

            try:
                from backend.app import register_desktop_hooks

                register_desktop_hooks(show_cb=_show_window, exit_cb=_quit_app)
            except Exception:
                pass

            if sys.platform == "win32":
                try:
                    from backend.tray import WindowsTrayIcon

                    tray = WindowsTrayIcon(
                        icon_path=_get_icon_path(),
                        on_open=_show_window,
                        on_open_browser=lambda: webbrowser.open(url),
                        on_open_downloads=_open_downloads_dir,
                        on_trim_memory=_trim_ram_bg,
                        on_exit=_quit_app,
                    )
                    tray.start()
                except Exception as exc:
                    print(f"  [Aviso] Bandeja do Windows indisponível ({exc}).")
                    tray = None

            try:
                webview.start()
            finally:
                if tray is not None:
                    tray.stop()
                server.should_exit = True
            return
        except Exception as exc:
            print(f"  [Aviso] pywebview indisponível ({exc}). Usando janela de app...")

        # 2. Fallback: Edge/Chrome frameless --app window (no tabs or address bar)
        browser_exe = _find_app_browser()
        if browser_exe:
            try:
                started_at = time.time()
                proc = subprocess.Popen([browser_exe, f"--app={url}", "--window-size=1240,840"])
                proc.wait()
                # If Edge/Chrome handed off to an existing process it exits in <3s; keep server alive in that case
                if time.time() - started_at > 3.0:
                    server.should_exit = True
                    return
                while not server.should_exit:
                    time.sleep(0.5)
                return
            except Exception:
                pass

    # 3. Last resort: regular browser tab
    try:
        webbrowser.open(url)
    except Exception:
        pass
    try:
        while server.started or not server.should_exit:
            time.sleep(0.5)
    except KeyboardInterrupt:
        server.should_exit = True


if __name__ == "__main__":
    main()
