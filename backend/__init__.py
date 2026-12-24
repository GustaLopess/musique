"""Musique backend package with global Windows anti-CMD subprocess patch."""
from __future__ import annotations

import os
import shlex
import subprocess
import sys

_GUI_EXES = frozenset(
    {
        "msedge.exe",
        "chrome.exe",
        "brave.exe",
        "firefox.exe",
        "explorer.exe",
        "wscript.exe",
        "musique-setup-update.exe",
        "musique-setup.exe",
        "musique.exe",
    }
)


def _extract_exe_basename(args: object) -> str:
    """Return lowercase basename of the executable in subprocess args."""
    first = ""
    if isinstance(args, (list, tuple)) and args:
        first = str(args[0])
    elif isinstance(args, os.PathLike):
        first = os.fspath(args)
    elif isinstance(args, str) and args.strip():
        try:
            parts = shlex.split(args, posix=False)
            first = parts[0] if parts else args.strip()
        except ValueError:
            first = args.strip().split()[0]
    first = first.strip().strip('"').strip("'")
    return os.path.basename(first).lower()


def _is_gui_command(args: object) -> bool:
    return _extract_exe_basename(args) in _GUI_EXES


def install_no_window_subprocess_patch() -> None:
    """Prevent any console/CMD window from ever flashing on Windows subprocess calls."""
    if sys.platform != "win32":
        return
    if getattr(subprocess.Popen.__init__, "_musique_no_window_patched", False):
        return

    orig_popen_init = subprocess.Popen.__init__
    create_no_window = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
    create_new_console = getattr(subprocess, "CREATE_NEW_CONSOLE", 0x00000010)
    startf_useshowwindow = getattr(subprocess, "STARTF_USESHOWWINDOW", 0x00000001)

    def _patched_popen_init(self, args, *pargs, **kwargs):
        flags = int(kwargs.get("creationflags", 0) or 0)
        if not _is_gui_command(args) and not (flags & create_new_console):
            kwargs["creationflags"] = flags | create_no_window
            if kwargs.get("startupinfo") is None:
                si = subprocess.STARTUPINFO()
                si.dwFlags |= startf_useshowwindow
                si.wShowWindow = 0  # SW_HIDE
                kwargs["startupinfo"] = si
        return orig_popen_init(self, args, *pargs, **kwargs)

    _patched_popen_init._musique_no_window_patched = True  # type: ignore[attr-defined]
    subprocess.Popen.__init__ = _patched_popen_init  # type: ignore[method-assign]


install_no_window_subprocess_patch()
