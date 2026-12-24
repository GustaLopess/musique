from __future__ import annotations

import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import webbrowser

import uvicorn


def _ensure_stdio() -> None:
    """Guard against pythonw.exe where stdout/stderr may be None."""
    if sys.stdout is None:
        sys.stdout = open(os.devnull, "w", encoding="utf-8")
    if sys.stderr is None:
        sys.stderr = open(os.devnull, "w", encoding="utf-8")


def _find_free_port(host: str, preferred: int) -> int:
    for port in range(preferred, preferred + 20):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind((host, port))
                return port
            except OSError:
                continue
    return preferred


def _wait_for_server(host: str, port: int, timeout: float = 8.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.settimeout(0.25)
            try:
                sock.connect((host, port))
                return True
            except OSError:
                time.sleep(0.1)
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
    # Activate global Windows anti-CMD patch immediately before any subprocess runs
    import backend  # noqa: F401
    use_lan = "--lan" in sys.argv
    host = "0.0.0.0" if use_lan else "127.0.0.1"
    display_host = "127.0.0.1"
    port = _find_free_port(host, 8765)
    url = f"http://{display_host}:{port}"
    force_browser = "--browser" in sys.argv

    print(f"\n  Musique rodando em: {url}")
    if use_lan:
        print("  Modo Wi-Fi (celular) ativado: use o IP local exibido na aba Versão.")
    print("  Feche a janela do app para encerrar.\n")

    server = _run_server(host, port)
    _wait_for_server(display_host, port, timeout=10.0)

    # 1. Preferred: lightweight native desktop window via pywebview (Windows WebView2)
    if not force_browser:
        try:
            import webview  # type: ignore

            webview.create_window(
                "Musique",
                url,
                width=1240,
                height=840,
                min_size=(880, 600),
                background_color="#0b0d12",
            )
            webview.start()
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
