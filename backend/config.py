from __future__ import annotations

import json
import re
import shutil
import subprocess
from functools import lru_cache
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DOWNLOADS_DIR = BASE_DIR / "downloads"
STEMS_DIR = BASE_DIR / "stems"
TEMP_DIR = BASE_DIR / "temp"
_CAND_FRONTEND = BASE_DIR / "frontend"
_CWD_FRONTEND = Path.cwd() / "frontend"
if (_CAND_FRONTEND / "index.html").is_file():
    FRONTEND_DIR = _CAND_FRONTEND
elif (_CWD_FRONTEND / "index.html").is_file():
    FRONTEND_DIR = _CWD_FRONTEND
else:
    FRONTEND_DIR = _CAND_FRONTEND
SETTINGS_FILE = BASE_DIR / "settings.json"
AUTH_SESSION_FILE = BASE_DIR / "auth_session.json"

for _directory in (DOWNLOADS_DIR, STEMS_DIR, TEMP_DIR):
    _directory.mkdir(parents=True, exist_ok=True)


DEFAULT_UPDATE_SOURCE = "GustaLopess/musique"
SUPABASE_URL = "https://zywclozlehmkqsaiwdmb.supabase.co"
SUPABASE_PUBLISHABLE_KEY = "sb_publishable_MpZ1-fSX9EQMja_W-97-xw_r7X8ufdK"


_VALID_THEMES = frozenset({"dark", "light"})
_VALID_PALETTES = frozenset({"mono", "graphite", "amber", "emerald", "sapphire", "ruby"})


def get_settings() -> dict:
    """Load persisted app settings (paths and appearance). Update source is always locked to official repo."""
    defaults = {
        "downloads_dir": str(DOWNLOADS_DIR),
        "ai_dir": "",
        "update_source": DEFAULT_UPDATE_SOURCE,
        "theme": "dark",
        "palette": "mono",
        "christmas": False,
        "ui_zoom": 1.0,
        "client_id": "",
        "vst3_dirs": [],
        "audio_driver": "WASAPI",
        "asio_driver": "",
        "audio_input": "",
        "audio_output": "",
        "sample_rate": 48000,
        "buffer_size": 256,
    }
    needs_save = False
    if SETTINGS_FILE.is_file():
        try:
            data = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                custom = str(data.get("downloads_dir") or "").strip()
                if custom:
                    defaults["downloads_dir"] = custom
                ai_custom = str(data.get("ai_dir") or "").strip()
                if ai_custom:
                    defaults["ai_dir"] = ai_custom
                theme = str(data.get("theme") or "").strip().lower()
                if theme in _VALID_THEMES:
                    defaults["theme"] = theme
                palette = str(data.get("palette") or "").strip().lower()
                if palette in _VALID_PALETTES:
                    defaults["palette"] = palette
                if "christmas" in data:
                    defaults["christmas"] = bool(data.get("christmas"))
                if "ui_zoom" in data:
                    try:
                        z = float(data["ui_zoom"])
                        defaults["ui_zoom"] = max(0.7, min(1.5, round(z, 2)))
                    except (TypeError, ValueError):
                        pass
                cid = str(data.get("client_id") or "").strip()
                if len(cid) >= 8:
                    defaults["client_id"] = cid[:64]
                if isinstance(data.get("vst3_dirs"), list):
                    defaults["vst3_dirs"] = [str(p).strip() for p in data["vst3_dirs"] if str(p).strip()][:30]
                drv = str(data.get("audio_driver") or "").strip()
                if drv in ("WASAPI", "ASIO", "DirectSound"):
                    defaults["audio_driver"] = drv
                defaults["asio_driver"] = str(data.get("asio_driver") or "").strip()[:160]
                defaults["audio_input"] = str(data.get("audio_input") or "").strip()[:160]
                defaults["audio_output"] = str(data.get("audio_output") or "").strip()[:160]
                try:
                    sr = int(data.get("sample_rate") or 48000)
                    if sr in (44100, 48000, 88200, 96000):
                        defaults["sample_rate"] = sr
                except (TypeError, ValueError):
                    pass
                try:
                    bs = int(data.get("buffer_size") or 256)
                    if bs in (64, 128, 256, 512, 1024):
                        defaults["buffer_size"] = bs
                except (TypeError, ValueError):
                    pass
        except Exception:
            pass
    if not defaults["client_id"]:
        import uuid

        defaults["client_id"] = uuid.uuid4().hex
        needs_save = True
    # Always enforce official repository regardless of persisted settings
    defaults["update_source"] = DEFAULT_UPDATE_SOURCE
    if needs_save:
        try:
            SETTINGS_FILE.write_text(json.dumps(defaults, ensure_ascii=False, indent=2), encoding="utf-8")
        except Exception:
            pass
    return defaults


def _normalize_ai_dir(raw_path: str) -> Path:
    """Never allow a drive root (like D:\\) or system folder as ai_dir; put AI in a dedicated subfolder."""
    p = Path(raw_path.strip()).resolve()
    # If user picked a drive root (e.g. D:\), nest inside D:\MusiqueAI
    if p == Path(p.anchor):
        p = p / "MusiqueAI"
    return p


def save_settings(updates: dict) -> dict:
    current = get_settings()
    if "downloads_dir" in updates and updates["downloads_dir"]:
        target = Path(str(updates["downloads_dir"]).strip())
        target.mkdir(parents=True, exist_ok=True)
        current["downloads_dir"] = str(target.resolve())
    if "ai_dir" in updates:
        raw_ai = str(updates["ai_dir"] or "").strip()
        if raw_ai:
            target = _normalize_ai_dir(raw_ai)
            target.mkdir(parents=True, exist_ok=True)
            current["ai_dir"] = str(target.resolve())
        else:
            current["ai_dir"] = ""
    if "theme" in updates and updates["theme"] is not None:
        theme = str(updates["theme"]).strip().lower()
        if theme in _VALID_THEMES:
            current["theme"] = theme
    if "palette" in updates and updates["palette"] is not None:
        palette = str(updates["palette"]).strip().lower()
        if palette in _VALID_PALETTES:
            current["palette"] = palette
    if "christmas" in updates and updates["christmas"] is not None:
        current["christmas"] = bool(updates["christmas"])
    if "ui_zoom" in updates and updates["ui_zoom"] is not None:
        try:
            z = float(updates["ui_zoom"])
            current["ui_zoom"] = max(0.7, min(1.5, round(z, 2)))
        except (TypeError, ValueError):
            pass
    if "vst3_dirs" in updates and isinstance(updates["vst3_dirs"], list):
        cleaned: list[str] = []
        seen: set[str] = set()
        for raw_d in updates["vst3_dirs"]:
            s = str(raw_d or "").strip()
            if not s:
                continue
            low = s.lower()
            if low not in seen:
                seen.add(low)
                cleaned.append(s)
        current["vst3_dirs"] = cleaned[:30]
    if "audio_driver" in updates and updates["audio_driver"] is not None:
        drv = str(updates["audio_driver"]).strip()
        if drv in ("WASAPI", "ASIO", "DirectSound"):
            current["audio_driver"] = drv
    for key in ("asio_driver", "audio_input", "audio_output"):
        if key in updates and updates[key] is not None:
            current[key] = str(updates[key]).strip()[:160]
    if "sample_rate" in updates and updates["sample_rate"] is not None:
        try:
            sr = int(updates["sample_rate"])
            if sr in (44100, 48000, 88200, 96000):
                current["sample_rate"] = sr
        except (TypeError, ValueError):
            pass
    if "buffer_size" in updates and updates["buffer_size"] is not None:
        try:
            bs = int(updates["buffer_size"])
            if bs in (64, 128, 256, 512, 1024):
                current["buffer_size"] = bs
        except (TypeError, ValueError):
            pass
    current["update_source"] = DEFAULT_UPDATE_SOURCE
    SETTINGS_FILE.write_text(json.dumps(current, ensure_ascii=False, indent=2), encoding="utf-8")
    return current


def get_ai_dir() -> Path | None:
    custom = get_settings().get("ai_dir")
    if custom:
        p = Path(custom)
        if p.exists() and p.is_dir():
            return p
    return None


def get_drive_free_gb(path: Path) -> float | None:
    try:
        root = path.resolve().anchor or str(path)
        usage = shutil.disk_usage(root)
        return round(usage.free / (1024 ** 3), 2)
    except Exception:
        return None


def get_downloads_dir() -> Path:
    custom = get_settings().get("downloads_dir")
    if custom:
        p = Path(custom)
        if p.exists() and p.is_dir():
            return p
    return DOWNLOADS_DIR

STEM_LABELS_PT: dict[str, str] = {
    "vocals": "Voz",
    "drums": "Bateria",
    "bass": "Baixo",
    "piano": "Teclado / Piano",
    "guitar": "Guitarra / Violão",
    "other": "Outros",
    "no_vocals": "Instrumental (Sem Voz)",
    "no_drums": "Sem Bateria",
    "no_bass": "Sem Baixo",
    "no_guitar": "Sem Guitarra / Violão",
    "no_piano": "Sem Teclado / Piano",
}

STEM_ORDER: list[str] = [
    "vocals",
    "drums",
    "bass",
    "piano",
    "guitar",
    "other",
    "no_vocals",
    "no_drums",
    "no_bass",
    "no_guitar",
    "no_piano",
]

ALLOWED_AUDIO_EXTENSIONS: set[str] = {
    ".mp3",
    ".wav",
    ".m4a",
    ".flac",
    ".ogg",
    ".opus",
    ".aac",
    ".webm",
    ".wma",
    ".aiff",
    ".aif",
    ".alac",
    ".caf",
    ".m4r",
}

_INVALID_CHARS_RE = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
_WHITESPACE_RE = re.compile(r"\s+")


_ffmpeg_cache: str | None = None


def get_ffmpeg_path() -> str | None:
    """Locate ffmpeg executable inside app bin/, on PATH, or in common Windows install dirs (cached)."""
    global _ffmpeg_cache
    if _ffmpeg_cache and Path(_ffmpeg_cache).is_file():
        return _ffmpeg_cache

    local_bin = BASE_DIR / "bin" / "ffmpeg.exe"
    if local_bin.is_file():
        _ffmpeg_cache = str(local_bin)
        return _ffmpeg_cache

    found = shutil.which("ffmpeg")
    if found:
        _ffmpeg_cache = found
        return found

    # Check common Windows / WinGet / Scoop / Chocolatey paths
    import os

    candidates: list[Path] = []
    local_app_data = os.environ.get("LOCALAPPDATA")
    if local_app_data:
        lad = Path(local_app_data)
        candidates.append(lad / "Microsoft" / "WinGet" / "Links" / "ffmpeg.exe")
        winget_pkgs = lad / "Microsoft" / "WinGet" / "Packages"
        if winget_pkgs.is_dir():
            for match in winget_pkgs.glob("Gyan.FFmpeg*/*/bin/ffmpeg.exe"):
                candidates.append(match)
            for match in winget_pkgs.glob("*FFmpeg*/*/*/ffmpeg.exe"):
                candidates.append(match)

    for env_var, rel in (
        ("ProgramFiles", "ffmpeg/bin/ffmpeg.exe"),
        ("ProgramData", "chocolatey/bin/ffmpeg.exe"),
        ("USERPROFILE", "scoop/shims/ffmpeg.exe"),
    ):
        root = os.environ.get(env_var)
        if root:
            candidates.append(Path(root) / rel)
    candidates.append(Path("C:/ffmpeg/bin/ffmpeg.exe"))

    for cand in candidates:
        if cand.is_file():
            _ffmpeg_cache = str(cand)
            return _ffmpeg_cache
    return None


@lru_cache(maxsize=1)
def detect_gpu() -> dict[str, object]:
    """Detect NVIDIA GPU via nvidia-smi without importing torch."""
    smi = shutil.which("nvidia-smi")
    if not smi:
        return {"available": False, "name": None}
    try:
        proc = subprocess.run(
            [smi, "--query-gpu=name,memory.total", "--format=csv,noheader"],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        if proc.returncode == 0 and proc.stdout.strip():
            first_line = proc.stdout.strip().splitlines()[0].strip()
            return {"available": True, "name": first_line}
    except Exception:
        pass
    return {"available": False, "name": None}


def sanitize_filename(name: str, max_length: int = 100) -> str:
    """Sanitize a string into a safe Windows file/folder name."""
    cleaned = _INVALID_CHARS_RE.sub("_", name or "")
    cleaned = _WHITESPACE_RE.sub(" ", cleaned).strip(" .")
    if not cleaned:
        cleaned = "audio"
    if len(cleaned) > max_length:
        cleaned = cleaned[:max_length].rstrip(" .")
    return cleaned or "audio"


def safe_resolve(base_dir: Path, *parts: str) -> Path:
    """Resolve a path strictly inside base_dir, raising ValueError on traversal."""
    base_resolved = base_dir.resolve()
    candidate = base_resolved.joinpath(*parts).resolve()
    if not candidate.is_relative_to(base_resolved) or candidate == base_resolved:
        raise ValueError("Caminho inválido ou fora do diretório permitido.")
    return candidate


def get_python_executable() -> str:
    """Return console python.exe even when hosted inside Musique.exe or pythonw.exe."""
    import sys

    exe = Path(sys.executable)
    if exe.name.lower() in {"musique.exe", "pythonw.exe"}:
        candidates = [
            BASE_DIR / ".venv" / "Scripts" / "python.exe",
            Path(r"D:\video-mp3-env\.venv\Scripts\python.exe"),
            exe.with_name("python.exe"),
        ]
        for cand in candidates:
            if cand.is_file():
                return str(cand)
    return str(exe)
