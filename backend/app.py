from __future__ import annotations

import array
import atexit
import ctypes
import gc
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unicodedata
import uuid
import zipfile
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from starlette.background import BackgroundTask

from .config import (
    ALLOWED_AUDIO_EXTENSIONS,
    AUTH_SESSION_FILE,
    BASE_DIR,
    DEFAULT_UPDATE_SOURCE,
    DOWNLOADS_DIR,
    FRONTEND_DIR,
    STEMS_DIR,
    SUPABASE_PUBLISHABLE_KEY,
    SUPABASE_URL,
    TEMP_DIR,
    detect_gpu,
    get_ai_dir,
    get_downloads_dir,
    get_drive_free_gb,
    get_ffmpeg_path,
    get_python_executable,
    get_settings,
    safe_resolve,
    sanitize_filename,
    save_settings,
)
from .daw_export import (
    DAW_PROFILES,
    build_ableton_als_bytes,
    build_daw_guide,
    build_dawproject_bytes,
    build_flp_bytes,
    build_tempo_midi,
)
from .jobs import job_manager
from .separator import STEM_MODES, separate_audio
from .youtube import (
    detect_platform,
    download_mp3,
    download_mp4,
    expand_playlist_urls,
    fetch_video_info,
)

app = FastAPI(title="Musique", version="5.19.0")

app.add_middleware(GZipMiddleware, minimum_size=500)


@app.middleware("http")
async def _static_cache_headers(request, call_next):
    response = await call_next(request)
    path = request.url.path
    if path.startswith("/static/") and response.status_code == 200:
        response.headers.setdefault("Cache-Control", "public, max-age=3600")
    return response

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:8765",
        "http://localhost:8765",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.middleware("http")
async def _disable_shell_cache(request: Request, call_next):
    response = await call_next(request)
    path = request.url.path
    if path == "/" or path == "/sw.js" or path.endswith((".js", ".css", ".html")):
        response.headers["Cache-Control"] = "no-store, max-age=0"
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(), geolocation=()")
    return response


_RATE_LIMIT_LOCK = threading.Lock()
_RATE_LIMIT_BUCKETS: dict[str, list[float]] = {}


def _check_rate_limit(bucket: str, key: str, max_hits: int, window_sec: int) -> None:
    import time

    now = time.time()
    bkey = f"{bucket}:{key or 'anon'}"
    cutoff = now - window_sec
    with _RATE_LIMIT_LOCK:
        hits = [t for t in _RATE_LIMIT_BUCKETS.get(bkey, []) if t > cutoff]
        if len(hits) >= max_hits:
            raise HTTPException(
                status_code=429,
                detail="Muitas tentativas seguidas. Aguarde alguns instantes e tente novamente.",
            )
        hits.append(now)
        _RATE_LIMIT_BUCKETS[bkey] = hits
        if len(_RATE_LIMIT_BUCKETS) > 1000:
            stale = [k for k, v in _RATE_LIMIT_BUCKETS.items() if not v or v[-1] <= cutoff]
            for k in stale[:500]:
                _RATE_LIMIT_BUCKETS.pop(k, None)


_APP_CONFIG_CACHE: tuple[float, dict] | None = None
_APP_CONFIG_DEFAULT = {
    "announcement_text": "",
    "announcement_type": "info",
    "announcement_active": False,
    "community_uploads_enabled": True,
    "community_chat_enabled": True,
    "max_upload_mb": 50,
    "storage_quota_mb": 1024,
}


@app.get("/api/app-config")
def api_get_app_config() -> dict:
    import time

    global _APP_CONFIG_CACHE
    now = time.time()
    if _APP_CONFIG_CACHE and (now - _APP_CONFIG_CACHE[0]) < 10:
        return _APP_CONFIG_CACHE[1]
    try:
        rows = _supabase_http_json(
            f"{SUPABASE_URL}/rest/v1/app_config?id=eq.1&select=announcement_text,announcement_type,announcement_active,community_uploads_enabled,community_chat_enabled,max_upload_mb,storage_quota_mb",
            timeout=6,
        )
        if isinstance(rows, list) and rows and isinstance(rows[0], dict):
            cfg = {**_APP_CONFIG_DEFAULT, **rows[0]}
            _APP_CONFIG_CACHE = (now, cfg)
            return cfg
    except Exception:
        pass
    return dict(_APP_CONFIG_DEFAULT)


if FRONTEND_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")


class InfoRequest(BaseModel):
    url: str


STEM_MODE_LITERAL = Literal[
    "6stems",
    "4stems",
    "4stems_ft",
    "4stems_mdx",
    "bs_roformer_sw",
    "2stems",
    "2stems_guitar",
    "2stems_piano",
    "2stems_drums",
    "2stems_bass",
]


class DownloadRequest(BaseModel):
    url: str = ""
    urls: list[str] | None = None
    format: Literal["mp3", "mp4"] = "mp3"
    bitrate: Literal["128", "192", "320"] = "192"
    video_quality: Literal["best", "1080", "720", "480", "360"] = "best"
    start_time: str | None = None
    end_time: str | None = None
    embed_metadata: bool = True
    expand_playlist: bool = True
    separate: bool = False
    stem_mode: STEM_MODE_LITERAL = "4stems_ft"
    stem_format: Literal["mp3", "wav"] = "mp3"
    stem_quality: Literal["fast", "high", "max"] = "high"
    device: Literal["auto", "cpu", "cuda"] = "auto"


class SeparateExistingRequest(BaseModel):
    filename: str
    stem_mode: STEM_MODE_LITERAL = "4stems_ft"
    stem_format: Literal["mp3", "wav"] = "mp3"
    stem_quality: Literal["fast", "high", "max"] = "high"
    device: Literal["auto", "cpu", "cuda"] = "auto"


class MixerTrackSetting(BaseModel):
    filename: str = ""
    volume: float = 1.0
    muted: bool = False
    pan: float = 0.0
    solo: bool = False
    label: str = ""
    eq: list[float] | None = None
    empty: bool = False
    offset: float = 0.0
    trim_start: float = 0.0
    trim_end: float | None = None
    clips: list[dict] | None = None


class MixerExportRequest(BaseModel):
    folder: str
    tracks: list[MixerTrackSetting]
    output_format: Literal["mp3", "wav", "wav24", "flac"] = "mp3"
    sample_rate: int = 48000
    speed: float = 1.0
    pitch_semitones: int = 0
    eq_gains: list[float] | None = None
    eq_enabled: bool = True
    save_to_disk: bool = False


class MixerReaperExportRequest(BaseModel):
    folder: str
    tracks: list[MixerTrackSetting]
    master_volume: float = 1.0
    bpm: float = 120.0
    speed: float = 1.0
    pitch_semitones: int = 0
    eq_gains: list[float] | None = None
    eq_enabled: bool = True
    bake_fx: bool = False
    save_to_disk: bool = False
    markers: list[dict] | None = None


class DawStateSaveRequest(BaseModel):
    folder: str
    daw_state: dict
    stems: list[dict] | None = None
    markers: list[dict] | None = None


class DawSaveAsRequest(BaseModel):
    folder: str
    new_name: str
    daw_state: dict | None = None
    stems: list[dict] | None = None
    markers: list[dict] | None = None


class DawTrackDeleteRequest(BaseModel):
    folder: str
    key: str = ""
    filename: str = ""


class DawAddEmptyTrackRequest(BaseModel):
    folder: str
    label: str = "Nova Track"


class DawCreateProjectRequest(BaseModel):
    name: str = "Novo Projeto"
    bpm: int = 120
    tracks: int = 4
    time_sig: str = "4/4"
    sample_rate: int = 48000
    key_root: int = 0
    scale: str = "major"


class VstQuarantinedError(Exception):
    def __init__(self, detail: str, path: str = "") -> None:
        super().__init__(detail)
        self.detail = detail
        self.path = path


@app.exception_handler(VstQuarantinedError)
def _vst_quarantined_handler(_request: Request, exc: VstQuarantinedError) -> JSONResponse:
    return JSONResponse(
        status_code=422,
        content={"ok": False, "quarantined": True, "detail": exc.detail, "path": exc.path},
    )


class VstInspectRequest(BaseModel):
    path: str
    track_key: str = ""
    folder: str = ""
    plugin_name: str = ""


class VstRenderTrackRequest(BaseModel):
    folder: str
    filename: str
    plugin_path: str
    params: dict = {}
    dry_wet: float = 1.0
    track_key: str = ""
    plugin_name: str = ""


class VstRevertTrackRequest(BaseModel):
    folder: str
    filename: str


class VstOpenEditorRequest(BaseModel):
    path: str
    track_key: str = ""
    folder: str = ""
    plugin_name: str = ""


class VstRenderChainRequest(BaseModel):
    folder: str
    filename: str
    chain: list[dict] = []


class VstRenderMidiRequest(BaseModel):
    folder: str
    plugin_path: str
    params: dict = {}
    bpm: float = 120.0
    notes: list | None = None
    drum_pattern: dict | None = None
    drum_steps: int = 16
    drum_map: str = "gm"
    swing: float = 0.0
    bars: int = 1
    loop_count: int = 4
    label: str = ""
    offset: float = 0.0
    sample_rate: int = 44100
    track_key: str = ""


class AudioSettingsRequest(BaseModel):
    audio_driver: str | None = None
    asio_driver: str | None = None
    audio_input: str | None = None
    audio_output: str | None = None
    sample_rate: int | None = None
    buffer_size: int | None = None


class MixerDawExportRequest(MixerReaperExportRequest):
    daw: Literal["reaper", "fl_studio", "ableton", "logic", "dawproject", "cubase_protools"] = "reaper"


class MixerPitchStemsRequest(BaseModel):
    folder: str
    semitones: int = 0


class CommunityShareDownloadRequest(BaseModel):
    filename: str
    shared_by: str = "AnÃ´nimo"
    title: str = ""


class CommunityShareStemsRequest(BaseModel):
    folder: str
    shared_by: str = "AnÃ´nimo"
    title: str = ""
    daw_state: dict | None = None


class AuthSignupRequest(BaseModel):
    email: str
    password: str
    username: str


class AuthLoginRequest(BaseModel):
    email: str
    password: str


class AuthProfileUpdateRequest(BaseModel):
    username: str
    bio: str = ""
    avatar_color: str = ""


class CommunityChatCreateRequest(BaseModel):
    body: str
    track_id: str | None = None


class HeartbeatRequest(BaseModel):
    current_tab: str = "home"
    platform: str = "windows"


class OpenFolderRequest(BaseModel):
    target: Literal["downloads", "stems", "ai"]
    folder: str | None = None
    reveal_file: str | None = None


class SettingsUpdateRequest(BaseModel):
    downloads_dir: str | None = None
    ai_dir: str | None = None
    update_source: str | None = None
    theme: str | None = None
    palette: str | None = None
    christmas: bool | None = None
    ui_zoom: float | None = None


def _remove_file_quiet(path: Path) -> None:
    try:
        path.unlink(missing_ok=True)
    except Exception:
        pass


def _resolve_frontend_dir() -> Path:
    for cand in (FRONTEND_DIR, BASE_DIR / "frontend", Path.cwd() / "frontend"):
        if (cand / "index.html").is_file():
            return cand
    return FRONTEND_DIR


@app.get("/admin", response_model=None)
def serve_admin_dashboard() -> FileResponse | HTMLResponse:
    admin_path = BASE_DIR / "docs" / "index.html"
    if not admin_path.is_file():
        return HTMLResponse("<h1>Painel Admin ainda não disponível localmente.</h1><p>Acesse <a href='https://gustalopess.github.io/musique/'>https://gustalopess.github.io/musique/</a></p>", status_code=404)
    return FileResponse(admin_path, media_type="text/html")


@app.get("/", response_model=None)
def serve_index() -> FileResponse | HTMLResponse:
    fe_dir = _resolve_frontend_dir()
    index_path = fe_dir / "index.html"
    if not index_path.is_file():
        html = f"""<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Musique — Reparar Interface</title>
  <style>
    body {{ margin:0; min-height:100vh; display:grid; place-items:center; background:#0a0a0a; color:#f5f5f5; font-family: "Futura","Jost","Segoe UI",sans-serif; padding:24px; }}
    .box {{ max-width:460px; background:#141414; border:1px solid #2d2d2d; border-radius:16px; padding:26px; text-align:center; }}
    h1 {{ font-size:1.35rem; margin:0 0 10px; }}
    p {{ color:#a3a3a3; font-size:0.92rem; line-height:1.5; margin:0 0 14px; }}
    code {{ display:block; background:#0f0f0f; border:1px solid #262626; border-radius:8px; padding:8px; font-size:0.76rem; color:#d4d4d4; margin-bottom:16px; word-break:break-all; }}
    button {{ background:#f5f5f5; color:#0a0a0a; border:none; border-radius:10px; padding:11px 20px; font-weight:700; font-size:0.95rem; cursor:pointer; width:100%; }}
    button:disabled {{ opacity:0.6; cursor:wait; }}
    #msg {{ margin-top:12px; font-size:0.86rem; color:#a3a3a3; }}
  </style>
</head>
<body>
  <div class="box">
    <h1>Interface não encontrada</h1>
    <p>O arquivo <strong>frontend/index.html</strong> não foi localizado nesta instalação. Clique abaixo para baixar e restaurar a interface automaticamente.</p>
    <code>{index_path}</code>
    <button id="btn" type="button">Reparar Interface Agora</button>
    <div id="msg"></div>
  </div>
  <script>
    document.getElementById("btn").addEventListener("click", async () => {{
      const b = document.getElementById("btn");
      const m = document.getElementById("msg");
      b.disabled = true; b.textContent = "Reparando..."; m.textContent = "Baixando arquivos oficiais do Musique...";
      try {{
        const r = await fetch("/api/updates/repair", {{ method: "POST" }});
        const d = await r.json().catch(() => ({{}}));
        if (!r.ok) throw new Error(d.detail || ("HTTP " + r.status));
        m.textContent = "Interface restaurada! Recarregando...";
        setTimeout(() => location.reload(), 1200);
      }} catch (e) {{
        b.disabled = false; b.textContent = "Tentar Novamente";
        m.textContent = "Erro: " + e.message + " — você também pode rodar o Musique-Setup.exe.";
      }}
    }});
  </script>
</body>
</html>"""
        return HTMLResponse(content=html, status_code=503)
    return FileResponse(index_path)


@app.get("/manifest.json")
def serve_manifest() -> FileResponse:
    manifest_path = FRONTEND_DIR / "manifest.json"
    if not manifest_path.exists():
        raise HTTPException(status_code=404, detail="Manifest nÃ£o encontrado.")
    return FileResponse(manifest_path, media_type="application/manifest+json")


@app.get("/sw.js")
def serve_sw() -> FileResponse:
    sw_path = FRONTEND_DIR / "sw.js"
    if not sw_path.exists():
        raise HTTPException(status_code=404, detail="Service Worker nÃ£o encontrado.")
    return FileResponse(sw_path, media_type="application/javascript")


def _get_active_port(request: Request | None = None) -> int:
    env_port = os.environ.get("MUSIQUE_PORT")
    if env_port:
        try:
            p = int(env_port)
            if 1 <= p <= 65535:
                return p
        except ValueError:
            pass
    if request is not None and request.url.port:
        return int(request.url.port)
    return 8765


@app.get("/api/mobile/info")
def api_mobile_info(request: Request) -> dict:
    import socket

    lan_ip = "127.0.0.1"
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.connect(("8.8.8.8", 80))
        cand = sock.getsockname()[0]
        sock.close()
        if cand and not cand.startswith(("127.", "169.254.")):
            lan_ip = cand
    except Exception:
        pass
    if lan_ip == "127.0.0.1":
        try:
            _, _, addrs = socket.gethostbyname_ex(socket.gethostname())
            for addr in addrs:
                if addr and not addr.startswith(("127.", "169.254.")):
                    lan_ip = addr
                    break
        except Exception:
            pass
    port = _get_active_port(request)
    return {
        "lan_ip": lan_ip,
        "port": port,
        "url": f"http://{lan_ip}:{port}",
        "lan_enabled": True,
    }


@app.post("/api/mobile/firewall-allow")
def api_mobile_firewall_allow(request: Request) -> dict:
    port = _get_active_port(request)
    if sys.platform != "win32":
        return {"ok": True, "port": port}
    import ctypes

    rule_name = f"Musique LAN {port}"
    try:
        # Run single netsh add command directly (no cmd shell) via UAC elevation
        netsh_args = (
            f'advfirewall firewall add rule name="{rule_name}" dir=in action=allow '
            f'protocol=TCP localport={port} profile=private'
        )
        rc = ctypes.windll.shell32.ShellExecuteW(None, "runas", "netsh", netsh_args, None, 0)
        return {"ok": int(rc) > 32, "port": port}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Não foi possível solicitar permissão do Firewall: {exc}") from exc


_FFMPEG_RUBBERBAND_CACHE: dict[str, bool] = {}


def _ffmpeg_has_rubberband(ffmpeg_path: str | None) -> bool:
    """Probe once per ffmpeg binary whether rubberband runs cleanly with formant=preserved."""
    if not ffmpeg_path:
        return False
    if ffmpeg_path in _FFMPEG_RUBBERBAND_CACHE:
        return _FFMPEG_RUBBERBAND_CACHE[ffmpeg_path]
    has_rb = False
    try:
        res = subprocess.run(
            [
                ffmpeg_path,
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "anullsrc=r=44100:cl=stereo",
                "-t",
                "0.05",
                "-af",
                "rubberband=pitch=1.059463:formant=preserved",
                "-f",
                "null",
                "-",
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=8,
            check=False,
        )
        has_rb = res.returncode == 0
    except Exception:
        has_rb = False
    _FFMPEG_RUBBERBAND_CACHE[ffmpeg_path] = has_rb
    return has_rb


def _build_pitch_filters(
    pitch_semitones: int,
    speed: float,
    ffmpeg_path: str | None,
    force_fallback: bool = False,
) -> list[str]:
    """Build FFmpeg pitch/speed filters preferring Rubber Band with universal fallback."""
    pitch = max(-12, min(12, int(pitch_semitones or 0)))
    spd = max(0.5, min(2.0, float(speed or 1.0)))
    filters: list[str] = []
    if pitch != 0:
        pitch_ratio = 2.0 ** (pitch / 12.0)
        if not force_fallback and _ffmpeg_has_rubberband(ffmpeg_path):
            rb = f"rubberband=pitch={pitch_ratio:.6f}:formant=preserved"
            if abs(spd - 1.0) > 0.005:
                rb += f":tempo={spd:.6f}"
            filters.append(rb)
        else:
            filters.append("aresample=44100")
            filters.append(f"asetrate=44100*{pitch_ratio:.6f}")
            filters.append("aresample=44100")
            filters.extend(_build_atempo_chain(spd / pitch_ratio))
    elif abs(spd - 1.0) > 0.005:
        filters.extend(_build_atempo_chain(spd))
    return filters


def _pitch_cache_dir(folder: str, semitones: int) -> Path:
    digest = hashlib.md5(folder.encode("utf-8", errors="replace")).hexdigest()[:10]
    safe_folder = sanitize_filename(folder, max_length=48)
    return TEMP_DIR / "pitch_cache_v2" / f"{safe_folder}_{digest}" / f"{int(semitones):+d}st"


def _get_stem_display_name(folder_path: Path, fallback: str) -> str:
    meta_file = folder_path / "meta.json"
    if meta_file.is_file():
        try:
            meta = json.loads(meta_file.read_text(encoding="utf-8"))
            name = str(meta.get("source_name") or "").strip()
            if name:
                return name
        except Exception:
            pass
    return fallback


def _build_atempo_chain(ratio: float) -> list[str]:
    """Chain ffmpeg atempo filters to support ratios outside 0.5..2.0."""
    filters: list[str] = []
    remaining = max(0.25, min(4.0, ratio))
    while remaining > 2.0:
        filters.append("atempo=2.0")
        remaining /= 2.0
    while remaining < 0.5:
        filters.append("atempo=0.5")
        remaining /= 0.5
    if abs(remaining - 1.0) > 0.005:
        filters.append(f"atempo={remaining:.4f}")
    return filters


def _compute_peaks(audio_path: Path, bins: int = 180) -> list[float]:
    ffmpeg_path = get_ffmpeg_path()
    if not ffmpeg_path:
        return []
    cmd = [
        ffmpeg_path,
        "-v",
        "error",
        "-i",
        str(audio_path),
        "-ac",
        "1",
        "-ar",
        "2000",
        "-f",
        "s16le",
        "-",
    ]
    proc = subprocess.run(cmd, capture_output=True, check=False)
    if proc.returncode != 0 or not proc.stdout:
        return []
    usable = len(proc.stdout) - (len(proc.stdout) % 2)
    if usable <= 0:
        return []
    bins = max(24, min(400, bins))

    # Fast vectorized path using numpy (always present with PyTorch/Demucs)
    try:
        import numpy as np  # type: ignore

        arr = np.frombuffer(proc.stdout[:usable], dtype=np.int16)
        if arr.size == 0:
            return []
        trim_len = (arr.size // bins) * bins
        if trim_len > 0:
            reshaped = np.abs(arr[:trim_len].astype(np.int32)).reshape(bins, -1)
            raw_peaks = reshaped.max(axis=1)
            max_val = float(raw_peaks.max()) or 1.0
            return [round(float(p) / max_val, 3) for p in raw_peaks]
    except Exception:
        pass

    # Zero-copy fallback without numpy
    samples = array.array("h")
    samples.frombytes(proc.stdout[:usable])
    total = len(samples)
    if total == 0:
        return []
    chunk = max(1, total // bins)
    peaks: list[float] = []
    max_val = 1.0
    for i in range(bins):
        start = i * chunk
        if start >= total:
            peaks.append(0.0)
            continue
        end = total if i == bins - 1 else min(total, start + chunk)
        local_max = 0
        idx = start
        step = max(1, (end - start) // 32)
        while idx < end:
            val = abs(samples[idx])
            if val > local_max:
                local_max = val
            idx += step
        peaks.append(float(local_max))
        if local_max > max_val:
            max_val = float(local_max)
    return [round(p / max_val, 3) for p in peaks]


class UpdateInstallRequest(BaseModel):
    download_url: str


class RenameDownloadRequest(BaseModel):
    filename: str
    new_title: str


class RenameStemsRequest(BaseModel):
    folder: str
    new_title: str


def _torch_has_cuda_libs(torch_dir: Path) -> bool:
    """Detect real CUDA runtime libraries inside torch/lib even if version.py omits cuda."""
    lib_dir = torch_dir / "lib"
    if not lib_dir.is_dir():
        return False
    for name in ("torch_cuda.dll", "c10_cuda.dll", "libtorch_cuda.so"):
        if (lib_dir / name).is_file():
            return True
    try:
        if any(lib_dir.glob("cudart64_*.dll")):
            return True
    except Exception:
        pass
    return False


def _parse_torch_version_file(torch_dir: Path) -> tuple[str | None, str | None]:
    """Read torch/version.py and inspect torch/lib for CUDA DLLs (instant & zero RAM)."""
    ver_file = torch_dir / "version.py"
    version: str | None = None
    cuda_ver: str | None = None
    if ver_file.is_file():
        try:
            text = ver_file.read_text(encoding="utf-8", errors="ignore")
            import re

            v_match = re.search(r"__version__\s*=\s*['\"]([^'\"]+)['\"]", text)
            c_match = re.search(r"cuda(?:\s*:\s*[^=]+)?\s*=\s*['\"]([^'\"]+)['\"]", text)
            version = v_match.group(1) if v_match else None
            cuda_ver = c_match.group(1) if c_match else None
            if version and "+cu" in version and not cuda_ver:
                cuda_ver = version.split("+cu", 1)[1]
            if cuda_ver and cuda_ver.lower() == "none":
                cuda_ver = None
        except Exception:
            pass
    if not cuda_ver and _torch_has_cuda_libs(torch_dir):
        cuda_ver = "CUDA"
    return version, cuda_ver


def _ai_status() -> dict:
    """Fast, accurate check of the EXACT torch/demucs/roformer that separation will import."""
    import importlib.util

    ai_dir = get_ai_dir()
    torch_spec = importlib.util.find_spec("torch")
    demucs_spec = importlib.util.find_spec("demucs")
    roformer_spec = importlib.util.find_spec("audio_separator")

    has_torch = torch_spec is not None
    has_demucs = demucs_spec is not None
    has_roformer = roformer_spec is not None
    torch_version: str | None = None
    cuda_build: str | None = None
    location = "default"

    if torch_spec and torch_spec.origin:
        torch_version, cuda_build = _parse_torch_version_file(Path(torch_spec.origin).parent)

    # Check custom ai_dir ONLY if explicitly configured (so status strictly matches separate_audio())
    if ai_dir is not None:
        r_torch = (ai_dir / "torch" / "__init__.py").is_file()
        r_demucs = (ai_dir / "demucs" / "__init__.py").is_file()
        r_rof = (ai_dir / "audio_separator" / "__init__.py").is_file()
        if r_torch:
            torch_version, cuda_build = _parse_torch_version_file(ai_dir / "torch")
            has_torch = True
            location = str(ai_dir)
        if r_demucs:
            has_demucs = True
        if r_rof:
            has_roformer = True
    elif not cuda_build:
        # Only fall back to external D: installs if we also add that path in separate_audio()
        for fallback in (Path(r"D:\MusiqueAI"), Path(r"D:\video-mp3-env\.venv\Lib\site-packages")):
            if fallback.is_dir() and (fallback / "torch" / "__init__.py").is_file():
                r_ver, r_cuda = _parse_torch_version_file(fallback / "torch")
                if r_cuda:
                    has_torch = True
                    torch_version = r_ver
                    cuda_build = r_cuda
                    location = str(fallback)
                    if (fallback / "demucs" / "__init__.py").is_file():
                        has_demucs = True
                    if (fallback / "audio_separator" / "__init__.py").is_file():
                        has_roformer = True
                    break

    engine_type = "none"
    if has_torch and has_demucs:
        engine_type = "cuda" if cuda_build else "cpu"

    gpu_info = detect_gpu()
    install_target = ai_dir if ai_dir is not None else Path(get_python_executable()).parent
    return {
        "installed": has_torch and has_demucs,
        "torch": has_torch,
        "demucs": has_demucs,
        "has_roformer": has_roformer,
        "torch_version": torch_version,
        "cuda_build": cuda_build,
        "engine_type": engine_type,  # "cuda" | "cpu" | "none"
        "has_cpu": engine_type == "cpu",
        "has_cuda": engine_type == "cuda",
        "gpu_available": bool(gpu_info.get("available")),
        "gpu_name": gpu_info.get("name"),
        "location": location,
        "ai_dir": str(ai_dir) if ai_dir else "",
        "ai_free_gb": get_drive_free_gb(install_target),
        "downloads_free_gb": get_drive_free_gb(get_downloads_dir()),
    }


@app.get("/api/health")
def health() -> dict:
    yt_ver = ""
    try:
        from importlib import metadata as importlib_metadata

        yt_ver = importlib_metadata.version("yt-dlp")
    except Exception:
        pass
    return {
        "status": "ok",
        "app_version": app.version,
        "ffmpeg": get_ffmpeg_path() is not None,
        "gpu": detect_gpu(),
        "ai": _ai_status(),
        "stem_modes": STEM_MODES,
        "yt_dlp_version": yt_ver,
    }


def _parse_driver_major(driver_ver: str) -> int | None:
    try:
        return int(driver_ver.strip().split(".")[0])
    except Exception:
        return None


def _pick_cuda_wheel() -> tuple[str, str, float | None]:
    """Select the exact PyTorch CUDA wheel compatible with the user's NVIDIA GPU & driver.

    Returns (index_url, label, compute_cap).
    """
    gpu = detect_gpu()
    gpu_name = str(gpu.get("name") or "").upper()
    cc: float | None = None
    driver_ver = ""

    smi = shutil.which("nvidia-smi")
    if smi:
        try:
            cc_proc = subprocess.run(
                [smi, "--query-gpu=compute_cap,driver_version", "--format=csv,noheader"],
                capture_output=True,
                text=True,
                timeout=5,
                check=False,
            )
            if cc_proc.returncode == 0 and cc_proc.stdout.strip():
                first = cc_proc.stdout.strip().splitlines()[0].strip()
                parts = [p.strip() for p in first.split(",")]
                if parts and parts[0]:
                    cc = float(parts[0])
                if len(parts) > 1:
                    driver_ver = parts[1]
        except Exception:
            cc = None

    drv_major = _parse_driver_major(driver_ver)

    # Primary check: exact compute capability + driver compatibility
    if cc is not None:
        if cc >= 10.0:
            # RTX 50xx / Blackwell (sm_120) requires CUDA 12.8+
            return "https://download.pytorch.org/whl/cu128", "CUDA 12.8", cc
        if cc >= 7.5:
            # RTX 20xx/30xx/40xx & GTX 16xx
            if drv_major is not None and drv_major < 530:
                return "https://download.pytorch.org/whl/cu118", "CUDA 11.8", cc
            if drv_major is not None and drv_major < 550:
                return "https://download.pytorch.org/whl/cu121", "CUDA 12.1", cc
            return "https://download.pytorch.org/whl/cu124", "CUDA 12.4", cc
        if cc >= 5.0:
            # GTX 9xx / 10xx (Maxwell/Pascal/Volta) — full kernel support in cu118
            return "https://download.pytorch.org/whl/cu118", "CUDA 11.8", cc
        return "https://download.pytorch.org/whl/cpu", "CPU", cc

    # Fallback check by GPU model name if compute_cap query failed (e.g. older driver)
    if "RTX 50" in gpu_name:
        return "https://download.pytorch.org/whl/cu128", "CUDA 12.8", None
    if any(tag in gpu_name for tag in ("GTX 9", "GTX 10", "GTX 7", "GTX 8", "MX", "GT 10")):
        return "https://download.pytorch.org/whl/cu118", "CUDA 11.8", None
    if drv_major is not None and drv_major < 550:
        return "https://download.pytorch.org/whl/cu118", "CUDA 11.8", None
    return "https://download.pytorch.org/whl/cu124", "CUDA 12.4", None
class InstallAiRequest(BaseModel):
    mode: Literal["auto", "cpu", "cuda"] = "cuda"
    ai_dir: str | None = None
    force: bool = False


def _run_pip_with_progress(
    cmd: list[str],
    job_id: str,
    start_pct: float,
    end_pct: float,
    stage_label: str,
) -> tuple[int, list[str]]:
    """Run pip streaming stdout line-by-line so the UI progress bar updates in real time."""
    env = os.environ.copy()
    env["PYTHONUNBUFFERED"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"

    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=env,
    )

    lines: list[str] = []
    pct = start_pct
    span = max(1.0, end_pct - start_pct)
    download_count = 0
    assert proc.stdout is not None

    for raw in proc.stdout:
        line = raw.strip()
        if not line:
            continue
        lines.append(line)
        if len(lines) > 60:
            lines.pop(0)
        low = line.lower()

        if low.startswith("collecting "):
            pkg = line[11:].split()[0].split(">")[0].split("=")[0]
            pct = min(end_pct - span * 0.65, pct + span * 0.04)
            job_manager.update(
                job_id,
                status="downloading",
                progress=round(pct, 1),
                message=f"{stage_label}: preparando {pkg}...",
            )
        elif low.startswith("downloading "):
            download_count += 1
            detail = line[12:]
            if len(detail) > 68:
                detail = detail[:65] + "..."
            pct = min(start_pct + span * 0.72, start_pct + span * (0.15 + min(0.57, download_count * 0.06)))
            job_manager.update(
                job_id,
                status="downloading",
                progress=round(pct, 1),
                message=f"{stage_label}: baixando {detail}",
            )
        elif low.startswith("using cached "):
            pct = min(start_pct + span * 0.72, pct + span * 0.05)
            job_manager.update(
                job_id,
                status="downloading",
                progress=round(pct, 1),
                message=f"{stage_label}: usando cache local...",
            )
        elif "installing collected packages" in low:
            pct = start_pct + span * 0.85
            job_manager.update(
                job_id,
                status="downloading",
                progress=round(pct, 1),
                message=f"{stage_label}: extraindo e instalando pacotes (pode levar 1â€“3 min)...",
            )
        elif "successfully installed" in low:
            pct = end_pct
            job_manager.update(
                job_id,
                status="downloading",
                progress=round(pct, 1),
                message=f"{stage_label}: concluÃ­do!",
            )

    return proc.wait(), lines


@app.post("/api/ai/install")
def api_ai_install(payload: InstallAiRequest) -> dict:
    # Optional custom AI directory update
    if payload.ai_dir is not None and payload.ai_dir.strip():
        try:
            save_settings({"ai_dir": payload.ai_dir.strip()})
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Pasta de IA invÃ¡lida: {exc}") from exc

    current_ai = _ai_status()
    target_mode = payload.mode
    if target_mode == "auto":
        target_mode = "cuda" if detect_gpu().get("available") else "cpu"

    # Block redundant reinstall if the exact requested engine is already installed
    if not payload.force and current_ai["installed"]:
        if target_mode == "cuda" and current_ai["engine_type"] == "cuda":
            raise HTTPException(
                status_code=409,
                detail="O motor de IA para GPU (CUDA) jÃ¡ estÃ¡ instalado!",
            )
        if target_mode == "cpu" and current_ai["engine_type"] in {"cpu", "cuda"}:
            raise HTTPException(
                status_code=409,
                detail="O motor de IA jÃ¡ estÃ¡ instalado (CPU/GPU pronto para uso)!",
            )

    if target_mode == "cuda" and not detect_gpu().get("available"):
        raise HTTPException(
            status_code=400,
            detail="Nenhuma GPU NVIDIA detectada neste computador. Escolha o modo CPU leve.",
        )

    ai_dir = get_ai_dir()
    disk_check_path = ai_dir if ai_dir is not None else Path(get_python_executable()).parent
    free_gb = get_drive_free_gb(disk_check_path)
    drive_label = disk_check_path.resolve().anchor or str(disk_check_path)

    def _estimate_existing_torch_gb() -> float:
        """Estimate space freed by uninstalling existing torch/torchaudio on the target drive."""
        import importlib.util

        total = 0
        target_root = disk_check_path.resolve().anchor.lower()
        seen: set[Path] = set()
        for pkg_name in ("torch", "torchaudio"):
            cand_dirs: list[Path] = []
            if ai_dir is not None:
                cand_dirs.append(ai_dir / pkg_name)
            else:
                spec = importlib.util.find_spec(pkg_name)
                if spec and spec.origin:
                    cand_dirs.append(Path(spec.origin).parent)
            for d in cand_dirs:
                try:
                    rd = d.resolve()
                    if rd in seen or not rd.is_dir():
                        continue
                    if rd.anchor.lower() != target_root:
                        continue
                    seen.add(rd)
                    for f in rd.rglob("*"):
                        if f.is_file():
                            total += f.stat().st_size
                except Exception:
                    pass
        return round(total / (1024 ** 3), 2)

    will_uninstall_old = bool(ai_dir is None and current_ai["torch"])
    reclaim_gb = _estimate_existing_torch_gb() if (will_uninstall_old or ai_dir is not None) else 0.0

    # STRICT: never silently downgrade CUDA to CPU when the user asked for GPU!
    # Account for space reclaimed by uninstalling the existing torch/torchaudio BEFORE downloading.
    min_gb = 7.0 if target_mode == "cuda" else 1.5
    effective_free = (free_gb + reclaim_gb) if free_gb is not None else None
    if effective_free is not None and effective_free < min_gb:
        kind_label = "GPU (CUDA)" if target_mode == "cuda" else "CPU leve"
        reclaim_note = (
            f" (mesmo liberando ~{reclaim_gb:.1f} GB do PyTorch antigo)"
            if reclaim_gb >= 0.2
            else ""
        )
        raise HTTPException(
            status_code=400,
            detail=(
                f"Espaço insuficiente em {drive_label} ({free_gb:.1f} GB livres{reclaim_note}). "
                f"O modo {kind_label} precisa de pelo menos {min_gb:.0f} GB. "
                "Clique em 'Trocar Disco' para instalar em outro disco."
            ),
        )

    job = job_manager.create_job("install_ai")

    def _worker() -> None:
        try:
            use_cuda = target_mode == "cuda"
            index_url = "https://download.pytorch.org/whl/cpu"
            cuda_label = "CPU leve"

            if use_cuda:
                index_url, cuda_label, cc = _pick_cuda_wheel()
                if index_url.endswith("/cpu"):
                    use_cuda = False
                elif cc is not None:
                    cuda_label = f"{cuda_label} (sm_{int(round(cc * 10))})"

            label = f"GPU {cuda_label}" if use_cuda else "CPU leve"
            target_args = ["--target", str(ai_dir), "--upgrade"] if ai_dir is not None else ["--force-reinstall"]

            # ALWAYS remove previous torch/torchaudio FIRST (and purge pip cache) to free disk space before downloading
            if current_ai["torch"] and (payload.force or (use_cuda and not current_ai["has_cuda"]) or (free_gb is not None and free_gb < min_gb)):
                job_manager.update(
                    job.id,
                    status="downloading",
                    progress=6.0,
                    message=f"Liberando espaço: removendo versão anterior do PyTorch antes de instalar {label}...",
                )
                if ai_dir is None:
                    subprocess.run(
                        [get_python_executable(), "-m", "pip", "uninstall", "-y", "torch", "torchaudio"],
                        capture_output=True,
                        check=False,
                    )
                else:
                    for old_name in ("torch", "torchaudio"):
                        old_p = ai_dir / old_name
                        if old_p.is_dir():
                            shutil.rmtree(old_p, ignore_errors=True)
                subprocess.run(
                    [get_python_executable(), "-m", "pip", "cache", "purge"],
                    capture_output=True,
                    check=False,
                )

                # Re-check real free space after freeing old PyTorch
                post_free = get_drive_free_gb(disk_check_path)
                if post_free is not None and post_free < min_gb:
                    raise RuntimeError(
                        f"Espaço ainda insuficiente em {drive_label} ({post_free:.1f} GB livres após remover o PyTorch antigo). "
                        f"O modo {label} precisa de pelo menos {min_gb:.0f} GB — clique em 'Trocar Disco' para usar outro disco."
                    )

            # Try installing uv (~10 MB) first for 5-10x faster parallel CUDA downloads & extraction
            use_uv = False
            job_manager.update(
                job.id,
                status="downloading",
                progress=11.0,
                message=f"Preparando acelerador de download (uv) para {label}...",
            )
            try:
                uv_prep = subprocess.run(
                    [get_python_executable(), "-m", "pip", "install", "--no-cache-dir", "--quiet", "--prefer-binary", "uv"],
                    capture_output=True,
                    timeout=45,
                    check=False,
                )
                if uv_prep.returncode == 0:
                    use_uv = True
            except Exception:
                use_uv = False

            job_manager.update(
                job.id,
                status="downloading",
                progress=14.0,
                message=f"Baixando e instalando PyTorch ({label}) em {drive_label}{' (modo turbo uv)' if use_uv else ''}...",
            )

            if use_uv:
                uv_target = ["--target", str(ai_dir)] if ai_dir is not None else []
                torch_cmd = [
                    get_python_executable(),
                    "-m",
                    "uv",
                    "pip",
                    "install",
                    "--no-cache",
                    "--python",
                    get_python_executable(),
                    *uv_target,
                    "torch",
                    "torchaudio",
                    "--index-url",
                    index_url,
                ]
            else:
                torch_cmd = [
                    get_python_executable(),
                    "-m",
                    "pip",
                    "install",
                    "--no-cache-dir",
                    "--no-compile",
                    "--prefer-binary",
                    "--default-timeout=120",
                    "--progress-bar",
                    "off",
                    *target_args,
                    "torch",
                    "torchaudio",
                    "--index-url",
                    index_url,
                ]

            rc, tail = _run_pip_with_progress(torch_cmd, job.id, 14.0, 74.0, f"PyTorch {label}")
            # Automatic fallback to pip if uv exited non-zero
            if rc != 0 and use_uv:
                job_manager.update(
                    job.id,
                    status="downloading",
                    progress=16.0,
                    message=f"Alternando para instalador padrÃ£o ({label})...",
                )
                fallback_cmd = [
                    get_python_executable(),
                    "-m",
                    "pip",
                    "install",
                    "--no-cache-dir",
                    "--no-compile",
                    "--prefer-binary",
                    "--default-timeout=120",
                    "--progress-bar",
                    "off",
                    *target_args,
                    "torch",
                    "torchaudio",
                    "--index-url",
                    index_url,
                ]
                rc, tail = _run_pip_with_progress(fallback_cmd, job.id, 16.0, 74.0, f"PyTorch {label}")
            if rc != 0:
                raise RuntimeError(" | ".join(tail[-8:])[-500:] or f"pip retornou cÃ³digo {rc}")

            job_manager.update(
                job.id,
                status="downloading",
                progress=75.0,
                message=f"Instalando Demucs em {drive_label}...",
            )
            if use_uv:
                demucs_cmd = [
                    get_python_executable(),
                    "-m",
                    "uv",
                    "pip",
                    "install",
                    "--no-cache",
                    "--python",
                    get_python_executable(),
                    *(["--target", str(ai_dir)] if ai_dir is not None else []),
                    "demucs>=4.0.1",
                ]
            else:
                demucs_cmd = [
                    get_python_executable(),
                    "-m",
                    "pip",
                    "install",
                    "--no-cache-dir",
                    "--no-compile",
                    "--prefer-binary",
                    "--progress-bar",
                    "off",
                    *(["--target", str(ai_dir)] if ai_dir is not None else []),
                    "demucs>=4.0.1",
                ]
            rc2, tail2 = _run_pip_with_progress(demucs_cmd, job.id, 75.0, 98.0, "Demucs")
            if rc2 != 0:
                raise RuntimeError(" | ".join(tail2[-8:])[-500:] or f"pip retornou cÃ³digo {rc2}")

            if ai_dir is not None:
                (ai_dir / "torch_cache").mkdir(parents=True, exist_ok=True)

            job_manager.update(
                job.id,
                status="done",
                progress=100.0,
                message=f"Motor de IA instalado com sucesso ({label})!",
                result={"ai": _ai_status()},
            )
        except Exception as exc:
            job_manager.update(
                job.id,
                status="error",
                message="Falha ao instalar motor de IA.",
                error=str(exc),
            )

    threading.Thread(target=_worker, daemon=True).start()
    return {"job_id": job.id}


@app.post("/api/settings/pick-ai-folder")
def api_pick_ai_folder() -> dict:
    ps_script = (
        "Add-Type -AssemblyName System.Windows.Forms; "
        "$d = New-Object System.Windows.Forms.FolderBrowserDialog; "
        "$d.Description = 'Escolha o disco/pasta para instalar o Motor de IA do Musique (ex.: D:\\MusiqueAI)'; "
        "if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }"
    )
    try:
        proc = subprocess.run(
            ["powershell.exe", "-NoProfile", "-STA", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=120,
            check=False,
        )
        chosen = (proc.stdout or "").strip()
        if chosen:
            save_settings({"ai_dir": chosen})
            return {"ok": True, "ai_dir": chosen, "ai": _ai_status()}
        return {"cancelled": True, "ai": _ai_status()}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"NÃ£o foi possÃ­vel abrir o seletor: {exc}") from exc


_AI_PACKAGE_PREFIXES = (
    "torch",
    "torchaudio",
    "demucs",
    "functorch",
    "torchgen",
    "dora",
    "openunmix",
    "julius",
    "lameenc",
    "einops",
    "diffq",
    "treetable",
    "submitit",
    "retrying",
    "torch_cache",
    ".musique_ai_managed",
)


def _is_safe_ai_entry(name: str) -> bool:
    """Strictly allow deleting ONLY known PyTorch/Demucs package entries."""
    low = name.lower()
    if low in {"torch", "torchaudio", "demucs", "functorch", "torchgen", "torch_cache", ".musique_ai_managed"}:
        return True
    return any(low.startswith(f"{pfx}-") or low.startswith(f"{pfx}_") or low.startswith(f"{pfx}.") for pfx in _AI_PACKAGE_PREFIXES)


class InstallRoformerRequest(BaseModel):
    force: bool = False


@app.get("/api/ai/roformer-log")
def api_roformer_log() -> dict:
    from .separator import get_roformer_log_path

    log_path = get_roformer_log_path()
    if not log_path.is_file():
        return {"exists": False, "path": str(log_path), "log": "Nenhum erro do BS-RoFormer registrado ainda."}
    return {
        "exists": True,
        "path": str(log_path),
        "log": log_path.read_text(encoding="utf-8", errors="replace")[-12000:],
    }


@app.post("/api/ai/install-roformer")
def api_ai_install_roformer(payload: InstallRoformerRequest | None = None) -> dict:
    """Install or reinstall audio-separator (BS-RoFormer SW 6-stem engine) WITHOUT clobbering CUDA torch."""
    import traceback
    from .separator import append_roformer_log

    force = bool(payload.force) if payload else False
    current = _ai_status()
    if current.get("has_roformer") and not force:
        raise HTTPException(status_code=409, detail="O motor Estúdio (BS-RoFormer) já está instalado!")

    ai_dir = get_ai_dir()
    want_gpu = bool(current.get("gpu_available")) and (
        bool(current.get("has_cuda")) or current.get("engine_type") != "cpu"
    )
    pkg = "audio-separator[gpu]" if want_gpu else "audio-separator[cpu]"
    cuda_index_url = ""
    cuda_label = ""
    if want_gpu:
        cuda_index_url, cuda_label, _cc = _pick_cuda_wheel()
        if cuda_index_url.endswith("/cpu"):
            want_gpu = False
            pkg = "audio-separator[cpu]"

    job = job_manager.create_job("install_ai")

    def _worker() -> None:
        constraint_file = TEMP_DIR / f"torch_constraint_{job.id}.txt"
        try:
            extra_args: list[str] = []
            # CRITICAL: protect an existing CUDA torch/torchaudio from being replaced by CPU-only PyPI torch!
            torch_ver = str(current.get("torch_version") or "").strip()
            if want_gpu and cuda_index_url:
                extra_args.extend(["--extra-index-url", cuda_index_url])
            if current.get("has_cuda") and torch_ver and "+cu" in torch_ver:
                constraint_file.write_text(
                    f"torch=={torch_ver}\ntorchaudio=={torch_ver}\n",
                    encoding="utf-8",
                )
                extra_args.extend(["-c", str(constraint_file)])
                # Avoid --force-reinstall wiping torch+cuXXX when reinstalling audio-separator
                reinstall_flags = ["--upgrade", "--upgrade-strategy", "only-if-needed"] if force else []
            else:
                reinstall_flags = ["--force-reinstall"] if force else []

            job_manager.update(
                job.id,
                status="downloading",
                progress=10.0,
                message=f"{'Reinstalando' if force else 'Instalando'} {pkg} (BS-RoFormer SW{' • ' + cuda_label if want_gpu else ''})...",
            )
            cmd = [
                get_python_executable(),
                "-m",
                "pip",
                "install",
                "--no-cache-dir",
                "--no-compile",
                "--prefer-binary",
                *reinstall_flags,
                "--progress-bar",
                "off",
                *extra_args,
                *(["--target", str(ai_dir)] if ai_dir is not None else []),
                pkg,
            ]
            append_roformer_log(f"INSTALL CMD: {' '.join(cmd)}")
            rc, tail = _run_pip_with_progress(cmd, job.id, 12.0, 96.0, "BS-RoFormer SW")
            append_roformer_log(f"INSTALL EXIT rc={rc}\n" + "\n".join(tail[-30:]))
            if rc != 0:
                raise RuntimeError(" | ".join(tail[-8:])[-500:] or f"pip retornou código {rc}")

            # Safety guard: if a GPU machine ended up with CPU-only torch after installing audio-separator,
            # automatically restore the exact GPU-compatible PyTorch CUDA wheel!
            after_status = _ai_status()
            if want_gpu and cuda_index_url and not after_status.get("has_cuda"):
                job_manager.update(
                    job.id,
                    status="downloading",
                    progress=90.0,
                    message=f"Restaurando PyTorch {cuda_label} compatível com sua GPU...",
                )
                restore_cmd = [
                    get_python_executable(),
                    "-m",
                    "pip",
                    "install",
                    "--no-cache-dir",
                    "--no-compile",
                    "--prefer-binary",
                    "--force-reinstall",
                    "--progress-bar",
                    "off",
                    *(["--target", str(ai_dir)] if ai_dir is not None else []),
                    "torch",
                    "torchaudio",
                    "--index-url",
                    cuda_index_url,
                ]
                append_roformer_log(f"RESTORE CUDA CMD: {' '.join(restore_cmd)}")
                rc_r, tail_r = _run_pip_with_progress(restore_cmd, job.id, 90.0, 99.0, f"PyTorch {cuda_label}")
                append_roformer_log(f"RESTORE CUDA EXIT rc={rc_r}\n" + "\n".join(tail_r[-20:]))

            job_manager.update(
                job.id,
                status="done",
                progress=100.0,
                message="Motor Estúdio (BS-RoFormer SW) pronto!",
                result={"ai": _ai_status()},
            )
        except Exception as exc:
            append_roformer_log(f"ERRO INSTALL BS-RoFormer SW: {exc}\n{traceback.format_exc()}")
            job_manager.update(
                job.id,
                status="error",
                message="Falha ao instalar BS-RoFormer SW.",
                error=str(exc),
            )
        finally:
            constraint_file.unlink(missing_ok=True)

    threading.Thread(target=_worker, daemon=True).start()
    return {"job_id": job.id}


@app.post("/api/ai/uninstall")
def api_ai_uninstall() -> dict:
    """Safely uninstall ONLY PyTorch and Demucs packages (never deletes unrelated user files!)."""
    ai_dir = get_ai_dir()
    removed_any = False

    # 1. Remove from default venv via pip (only touches torch/torchaudio/demucs)
    proc = subprocess.run(
        [get_python_executable(), "-m", "pip", "uninstall", "-y", "demucs", "torch", "torchaudio"],
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode == 0:
        removed_any = True

    # 2. Remove ONLY allowlisted AI package entries from custom ai_dir (never touches drive roots or other files!)
    if ai_dir is not None and ai_dir.is_dir():
        resolved = ai_dir.resolve()
        is_drive_root = resolved == Path(resolved.anchor)
        is_user_home = resolved == Path.home().resolve()
        if not is_drive_root and not is_user_home:
            for entry in list(resolved.iterdir()):
                if not _is_safe_ai_entry(entry.name):
                    continue
                try:
                    if entry.is_dir() and not entry.is_symlink():
                        shutil.rmtree(entry, ignore_errors=True)
                    else:
                        entry.unlink(missing_ok=True)
                    removed_any = True
                except Exception:
                    pass
        save_settings({"ai_dir": ""})

    return {"ok": removed_any, "ai": _ai_status()}


def _safe_dir_size(path: Path, exclude_dirs: set[Path] | None = None) -> tuple[int, int]:
    """Return (bytes, file_count) for a directory tree, skipping excluded subdirs."""
    total = 0
    count = 0
    if not path or not path.exists():
        return 0, 0
    excl = set()
    for d in (exclude_dirs or set()):
        try:
            excl.add(d.resolve())
        except Exception:
            pass
    root_resolved = path.resolve()
    stack = [root_resolved]
    while stack:
        cur = stack.pop()
        if cur in excl:
            continue
        try:
            with os.scandir(cur) as it:
                for entry in it:
                    try:
                        if entry.is_symlink():
                            continue
                        if entry.is_dir(follow_symlinks=False):
                            p_res = Path(entry.path).resolve()
                            if p_res not in excl:
                                stack.append(p_res)
                        elif entry.is_file(follow_symlinks=False):
                            total += entry.stat(follow_symlinks=False).st_size
                            count += 1
                    except Exception:
                        pass
        except Exception:
            pass
    return total, count


@app.get("/api/system/storage-usage")
def api_system_storage_usage() -> dict:
    """Measure disk usage of the app, AI engine/models, downloads, stems and cache."""
    dl_dir = get_downloads_dir()
    ai_dir = get_ai_dir()
    home = Path.home()
    model_dirs = [
        BASE_DIR / "models",
        home / ".cache" / "torch",
        home / ".cache" / "huggingface",
        home / ".cache" / "audio-separator",
        home / ".cache" / "demucs",
        TEMP_DIR / "audio-separator-models",
    ]
    # Deduplicate model dirs and avoid double-counting ai_dir
    resolved_ai = ai_dir.resolve() if ai_dir and ai_dir.exists() else None
    unique_model_dirs: list[Path] = []
    seen_models: set[Path] = set()
    for md in model_dirs:
        if not md.exists():
            continue
        rmd = md.resolve()
        if rmd in seen_models:
            continue
        if resolved_ai and (rmd == resolved_ai or resolved_ai in rmd.parents):
            continue
        seen_models.add(rmd)
        unique_model_dirs.append(rmd)

    excl_from_app = {STEMS_DIR, TEMP_DIR}
    if dl_dir.exists():
        excl_from_app.add(dl_dir)
    if resolved_ai:
        excl_from_app.add(resolved_ai)
    for md in unique_model_dirs:
        excl_from_app.add(md)

    app_bytes, app_files = _safe_dir_size(BASE_DIR, exclude_dirs=excl_from_app)
    ai_engine_bytes, ai_engine_files = _safe_dir_size(ai_dir, exclude_dirs=set()) if resolved_ai else (0, 0)
    models_bytes = 0
    models_files = 0
    for md in unique_model_dirs:
        b, c = _safe_dir_size(md)
        models_bytes += b
        models_files += c

    downloads_bytes, downloads_files = _safe_dir_size(dl_dir)
    stems_bytes, stems_files = _safe_dir_size(STEMS_DIR)
    temp_bytes, temp_files = _safe_dir_size(TEMP_DIR, exclude_dirs=set(unique_model_dirs))

    total_bytes = app_bytes + ai_engine_bytes + models_bytes + downloads_bytes + stems_bytes + temp_bytes
    return {
        "ok": True,
        "total_bytes": total_bytes,
        "app_bytes": app_bytes,
        "app_files": app_files,
        "ai_engine_bytes": ai_engine_bytes,
        "ai_engine_files": ai_engine_files,
        "models_bytes": models_bytes,
        "models_files": models_files,
        "ai_total_bytes": ai_engine_bytes + models_bytes,
        "downloads_bytes": downloads_bytes,
        "downloads_files": downloads_files,
        "stems_bytes": stems_bytes,
        "stems_files": stems_files,
        "temp_bytes": temp_bytes,
        "temp_files": temp_files,
        "paths": {
            "app": str(BASE_DIR),
            "ai": str(ai_dir) if ai_dir else "",
            "downloads": str(dl_dir),
            "stems": str(STEMS_DIR),
            "temp": str(TEMP_DIR),
        },
    }


@app.post("/api/cache/clear")
def api_cache_clear() -> dict:
    freed = 0
    if TEMP_DIR.exists():
        for entry in list(TEMP_DIR.iterdir()):
            try:
                if entry.is_file():
                    freed += entry.stat().st_size
                    entry.unlink(missing_ok=True)
                elif entry.is_dir():
                    for f in entry.rglob("*"):
                        if f.is_file():
                            freed += f.stat().st_size
                    shutil.rmtree(entry, ignore_errors=True)
            except Exception:
                pass
    return {"ok": True, "freed_bytes": freed}


@app.post("/api/update-ytdlp")
def api_update_ytdlp() -> dict:
    try:
        proc = subprocess.run(
            [get_python_executable(), "-m", "pip", "install", "--no-cache-dir", "-U", "yt-dlp"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=120,
            check=False,
        )
        if proc.returncode != 0:
            raise RuntimeError((proc.stderr or proc.stdout)[-400:])
        ver_proc = subprocess.run(
            [get_python_executable(), "-c", "import yt_dlp; print(yt_dlp.version.__version__)"],
            capture_output=True,
            text=True,
            check=False,
        )
        version = ver_proc.stdout.strip() if ver_proc.returncode == 0 else ""
        return {"ok": True, "version": version}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Falha ao atualizar yt-dlp: {exc}") from exc


_WINDOW_SHOW_CB = None
_APP_EXIT_CB = None


def register_desktop_hooks(show_cb=None, exit_cb=None) -> None:
    """Register callbacks from the desktop launcher (pywebview + Windows tray)."""
    global _WINDOW_SHOW_CB, _APP_EXIT_CB
    if show_cb is not None:
        _WINDOW_SHOW_CB = show_cb
    if exit_cb is not None:
        def _wrapped_exit() -> None:
            try:
                _cleanup_vst_subprocesses()
            except Exception:
                pass
            exit_cb()
        _APP_EXIT_CB = _wrapped_exit


def _has_active_jobs() -> bool:
    try:
        with job_manager._lock:
            return any(
                j.status in {"queued", "running"} and not j.cancelled
                for j in job_manager._jobs.values()
            )
    except Exception:
        return False


def trim_process_memory() -> dict:
    """Release unused Python heap and trim the Windows working set safely when idle."""
    collected = gc.collect()
    trimmed = False
    if sys.platform == "win32":
        try:
            kernel32 = ctypes.windll.kernel32
            kernel32.GetCurrentProcess.restype = ctypes.c_void_p
            hproc = kernel32.GetCurrentProcess()
            try:
                psapi = ctypes.windll.psapi
                psapi.EmptyWorkingSet.argtypes = [ctypes.c_void_p]
                psapi.EmptyWorkingSet.restype = ctypes.c_int
                trimmed = bool(psapi.EmptyWorkingSet(hproc))
            except Exception:
                trimmed = False
            if not trimmed:
                kernel32.SetProcessWorkingSetSize.argtypes = [
                    ctypes.c_void_p,
                    ctypes.c_size_t,
                    ctypes.c_size_t,
                ]
                kernel32.SetProcessWorkingSetSize.restype = ctypes.c_int
                trimmed = bool(kernel32.SetProcessWorkingSetSize(hproc, ctypes.c_size_t(-1), ctypes.c_size_t(-1)))
        except Exception:
            trimmed = False
    return {"ok": True, "gc_collected": collected, "trimmed": trimmed}


def _idle_memory_trimmer_loop() -> None:
    """Periodically trim unused RAM every 90s while no job is running."""
    import time

    while True:
        time.sleep(90)
        try:
            if not _has_active_jobs():
                trim_process_memory()
        except Exception:
            pass


_TRIMMER_THREAD_STARTED = False


def _ensure_idle_trimmer() -> None:
    global _TRIMMER_THREAD_STARTED
    if _TRIMMER_THREAD_STARTED:
        return
    _TRIMMER_THREAD_STARTED = True
    threading.Thread(target=_idle_memory_trimmer_loop, daemon=True, name="musique-ram-trimmer").start()


_ensure_idle_trimmer()


@app.post("/api/system/trim-memory")
def api_trim_memory() -> dict:
    return trim_process_memory()


@app.post("/api/window/show")
def api_window_show() -> dict:
    if _WINDOW_SHOW_CB is not None:
        try:
            _WINDOW_SHOW_CB()
            return {"ok": True, "shown": True}
        except Exception:
            pass
    return {"ok": True, "shown": False}


@app.post("/api/shutdown")
def api_shutdown() -> dict:
    def _exit_soon() -> None:
        time.sleep(0.25)
        try:
            _cleanup_vst_subprocesses()
        except Exception:
            pass
        if _APP_EXIT_CB is not None:
            try:
                _APP_EXIT_CB()
                return
            except Exception:
                pass
        os._exit(0)

    threading.Thread(target=_exit_soon, daemon=True).start()
    return {"ok": True}


@app.post("/api/info")
def api_info(payload: InfoRequest) -> dict:
    try:
        return fetch_video_info(payload.url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao analisar link: {exc}") from exc


def _estimate_bpm(audio_path: Path) -> int | None:
    """Fast BPM estimation using ffmpeg mono PCM energy envelope autocorrelation."""
    ffmpeg_path = get_ffmpeg_path()
    if not ffmpeg_path:
        return None
    # Sample first 90 seconds at 4000 Hz mono for speed
    cmd = [
        ffmpeg_path,
        "-v",
        "error",
        "-t",
        "90",
        "-i",
        str(audio_path),
        "-ac",
        "1",
        "-ar",
        "4000",
        "-f",
        "s16le",
        "-",
    ]
    proc = subprocess.run(cmd, capture_output=True, check=False)
    if proc.returncode != 0 or not proc.stdout:
        return None
    usable = len(proc.stdout) - (len(proc.stdout) % 2)
    if usable < 8000:
        return None

    try:
        import numpy as np  # type: ignore

        samples = np.frombuffer(proc.stdout[:usable], dtype=np.int16).astype(np.float32)
        hop = 80  # 50 Hz envelope (20 ms per frame)
        n_frames = samples.size // hop
        if n_frames < 150:
            return None
        frames = np.abs(samples[: n_frames * hop]).reshape(n_frames, hop)
        env = frames.mean(axis=1)
        # Onset strength (positive frame differences)
        onset = np.maximum(0.0, np.diff(env))
        if onset.size < 100 or float(onset.max()) <= 0:
            return None
        onset = onset - onset.mean()
        # Autocorrelation over BPM 65..185 (lag in frames at 50 Hz)
        env_sr = 50.0
        min_lag = int(round(env_sr * 60.0 / 185.0))
        max_lag = int(round(env_sr * 60.0 / 65.0))
        fft_size = 1 << int(np.ceil(np.log2(onset.size * 2)))
        spec = np.fft.rfft(onset, n=fft_size)
        ac = np.fft.irfft(spec * np.conj(spec), n=fft_size)[: max_lag + 1]
        if min_lag >= ac.size:
            return None
        region = ac[min_lag : max_lag + 1]
        best_lag = int(np.argmax(region)) + min_lag
        bpm = env_sr * 60.0 / best_lag
        # Normalize into comfortable musical range 70..175
        while bpm < 70:
            bpm *= 2.0
        while bpm > 175:
            bpm /= 2.0
        return int(round(bpm))
    except Exception:
        return None


@app.get("/api/settings")
def api_get_settings() -> dict:
    return get_settings()


@app.post("/api/settings")
def api_save_settings(payload: SettingsUpdateRequest) -> dict:
    try:
        updates: dict = {}
        if payload.downloads_dir is not None:
            updates["downloads_dir"] = payload.downloads_dir
        if payload.ai_dir is not None:
            updates["ai_dir"] = payload.ai_dir
        if payload.theme is not None:
            updates["theme"] = payload.theme
        if payload.palette is not None:
            updates["palette"] = payload.palette
        if payload.christmas is not None:
            updates["christmas"] = payload.christmas
        if payload.ui_zoom is not None:
            updates["ui_zoom"] = payload.ui_zoom
        # update_source is locked to the official repository (DEFAULT_UPDATE_SOURCE)
        return save_settings(updates)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"ConfiguraÃ§Ã£o invÃ¡lida: {exc}") from exc


def _parse_version_tuple(ver: str) -> tuple[int, ...]:
    import re

    nums = re.findall(r"\d+", ver or "")
    return tuple(int(n) for n in nums[:4]) if nums else (0,)


_UPDATE_CACHE_LOCK = threading.Lock()
_UPDATE_CACHE_TTL_SEC = 180.0
_UPDATE_CACHE: dict[str, object] = {
    "source": "",
    "ts": 0.0,
    "result": None,
    "etag": "",
}


def _build_update_result(
    latest_ver: str,
    notes: str,
    download_url: str,
    *,
    rate_limited: bool = False,
) -> dict:
    clean_latest = str(latest_ver or "").lstrip("vV").strip()
    update_available = bool(clean_latest) and (
        _parse_version_tuple(clean_latest) > _parse_version_tuple(app.version)
    )
    out: dict = {
        "configured": True,
        "current_version": app.version,
        "latest_version": clean_latest or app.version,
        "update_available": update_available,
        "notes": (notes or "").strip(),
        "download_url": (download_url or "").strip(),
    }
    if rate_limited:
        out["rate_limited"] = True
    return out


def _resolve_github_latest_tag(owner_repo: str) -> str:
    """Resolve latest GitHub release tag via web redirect (0 api.github.com quota)."""
    import re
    import urllib.error
    import urllib.request

    class _NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            return None

    opener = urllib.request.build_opener(_NoRedirect())
    url = f"https://github.com/{owner_repo}/releases/latest"
    tag_re = re.compile(r"/releases/tag/([^/?#]+)")

    for method in ("HEAD", "GET"):
        req = urllib.request.Request(
            url,
            method=method,
            headers={"User-Agent": "Musique-Updater/4.5"},
        )
        try:
            with opener.open(req, timeout=10) as resp:
                loc = str(resp.headers.get("Location") or "") or str(resp.geturl() or "")
                m = tag_re.search(loc)
                if m:
                    return m.group(1)
        except urllib.error.HTTPError as exc:
            if exc.code in (301, 302, 303, 307, 308):
                loc = str(exc.headers.get("Location") or "") if exc.headers else ""
                m = tag_re.search(loc)
                if m:
                    return m.group(1)
            if method == "HEAD" and exc.code in (400, 403, 405, 501):
                continue
            break
        except Exception:
            if method == "HEAD":
                continue
            break

    # Final fallback: follow redirect normally via GET and inspect final URL
    try:
        req = urllib.request.Request(
            url,
            method="GET",
            headers={"User-Agent": "Musique-Updater/4.5"},
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            m = tag_re.search(str(resp.geturl() or ""))
            if m:
                return m.group(1)
    except Exception:
        pass
    return ""


def _fetch_raw_version_json(owner_repo: str, ref: str) -> dict | None:
    """Fetch version.json from raw.githubusercontent.com CDN (0 api.github.com quota)."""
    import urllib.request

    url = f"https://raw.githubusercontent.com/{owner_repo}/{ref}/version.json"
    req = urllib.request.Request(url, headers={"User-Agent": "Musique-Updater/4.5"})
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            return data if isinstance(data, dict) else None
    except Exception:
        return None


def _store_update_cache(source: str, result: dict, etag: str | None = None) -> None:
    import time

    with _UPDATE_CACHE_LOCK:
        _UPDATE_CACHE["source"] = source
        _UPDATE_CACHE["ts"] = time.monotonic()
        _UPDATE_CACHE["result"] = dict(result)
        if etag is not None:
            _UPDATE_CACHE["etag"] = etag


def _get_cached_update_result(source: str, *, allow_stale: bool = False) -> tuple[dict | None, str]:
    import time

    with _UPDATE_CACHE_LOCK:
        cached_source = str(_UPDATE_CACHE.get("source") or "")
        cached_ts = float(_UPDATE_CACHE.get("ts") or 0.0)
        cached_result = _UPDATE_CACHE.get("result")
        cached_etag = str(_UPDATE_CACHE.get("etag") or "")
    if cached_source != source or not isinstance(cached_result, dict):
        return None, ""
    if not allow_stale and (time.monotonic() - cached_ts) >= _UPDATE_CACHE_TTL_SEC:
        return None, cached_etag
    recomputed = _build_update_result(
        str(cached_result.get("latest_version") or ""),
        str(cached_result.get("notes") or ""),
        str(cached_result.get("download_url") or ""),
    )
    return recomputed, cached_etag


def _fetch_latest_release(source: str, force: bool = False) -> dict:
    import time
    import urllib.error
    import urllib.request

    src = (source or "").strip()
    if not src:
        return {"configured": False}

    if not force:
        cached, _ = _get_cached_update_result(src, allow_stale=False)
        if cached is not None:
            return cached

    # Direct https://.../version.json or explicit API URL
    if src.startswith("http://") or src.startswith("https://"):
        is_github_api = "api.github.com/repos/" in src
        headers = {"User-Agent": "Musique-Updater/4.5"}
        stale_cached, cached_etag = _get_cached_update_result(src, allow_stale=True)
        if is_github_api and cached_etag:
            headers["If-None-Match"] = cached_etag
        req = urllib.request.Request(src, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=12) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                new_etag = str(resp.headers.get("ETag") or "")
        except urllib.error.HTTPError as exc:
            if exc.code == 304 and stale_cached is not None:
                _store_update_cache(src, stale_cached, etag=cached_etag)
                return stale_cached
            if exc.code in (403, 429):
                if stale_cached is not None:
                    out = dict(stale_cached)
                    out["rate_limited"] = True
                    return out
                return _build_update_result(app.version, "", "", rate_limited=True)
            raise

        if is_github_api:
            latest_ver = str(data.get("tag_name") or "").lstrip("vV")
            notes = str(data.get("body") or "").strip()
            download_url = ""
            for asset in data.get("assets") or []:
                name = str(asset.get("name") or "").lower()
                if name.endswith(".zip") and "musique-update" in name:
                    download_url = str(asset.get("browser_download_url") or "")
                    break
            if not download_url:
                for asset in data.get("assets") or []:
                    name = str(asset.get("name") or "").lower()
                    if name.endswith(".exe"):
                        download_url = str(asset.get("browser_download_url") or "")
                        break
            if not download_url:
                download_url = str(data.get("html_url") or "")
            res = _build_update_result(latest_ver, notes, download_url)
            _store_update_cache(src, res, etag=new_etag)
            return res

        latest_ver = str(data.get("version") or "").lstrip("vV")
        notes = str(data.get("notes") or "").strip()
        download_url = str(data.get("download_url") or "").strip()
        res = _build_update_result(latest_ver, notes, download_url)
        _store_update_cache(src, res)
        return res

    if "/" not in src or " " in src:
        raise ValueError("Use um repositório GitHub (ex.: usuario/musique) ou URL https://.../version.json.")

    repo = src.strip("/")

    # Primary (0 api.github.com quota, no CDN lag): follow /releases/latest redirect
    tag = _resolve_github_latest_tag(repo)
    if tag:
        latest_ver = tag.lstrip("vV")
        download_url = f"https://github.com/{repo}/releases/download/{tag}/musique-update.zip"
        notes = ""
        manifest = _fetch_raw_version_json(repo, tag)
        if manifest:
            notes = str(manifest.get("notes") or "").strip()
            m_dl = str(manifest.get("download_url") or "").strip()
            if m_dl and _is_official_update_url(m_dl):
                download_url = m_dl
        res = _build_update_result(latest_ver, notes, download_url)
        _store_update_cache(src, res)
        return res

    # Fallback 1 (0 api.github.com quota): raw.githubusercontent.com main/version.json
    manifest = _fetch_raw_version_json(repo, "main")
    if manifest:
        m_ver = str(manifest.get("version") or "").lstrip("vV").strip()
        m_dl = str(manifest.get("download_url") or "").strip()
        m_notes = str(manifest.get("notes") or "").strip()
        if m_ver and m_dl:
            res = _build_update_result(m_ver, m_notes, m_dl)
            _store_update_cache(src, res)
            return res

    # Fallback 2: api.github.com with ETag (If-None-Match) — NO ?_t= cache buster
    stale_cached, cached_etag = _get_cached_update_result(src, allow_stale=True)
    api_url = f"https://api.github.com/repos/{repo}/releases/latest"
    headers = {
        "User-Agent": "Musique-Updater/4.5",
        "Accept": "application/vnd.github+json",
    }
    if cached_etag:
        headers["If-None-Match"] = cached_etag
    req = urllib.request.Request(api_url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=12) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            new_etag = str(resp.headers.get("ETag") or "")
    except urllib.error.HTTPError as exc:
        if exc.code == 304 and stale_cached is not None:
            _store_update_cache(src, stale_cached, etag=cached_etag)
            return stale_cached
        if exc.code in (403, 429):
            if stale_cached is not None:
                out = dict(stale_cached)
                out["rate_limited"] = True
                return out
            return _build_update_result(app.version, "", "", rate_limited=True)
        if stale_cached is not None:
            return stale_cached
        raise

    latest_ver = str(data.get("tag_name") or "").lstrip("vV")
    notes = str(data.get("body") or "").strip()
    download_url = ""
    # Prefer lightweight in-app update ZIP (no installer popup) over .exe setup
    for asset in data.get("assets") or []:
        name = str(asset.get("name") or "").lower()
        if name.endswith(".zip") and "musique-update" in name:
            download_url = str(asset.get("browser_download_url") or "")
            break
    if not download_url:
        for asset in data.get("assets") or []:
            name = str(asset.get("name") or "").lower()
            if name.endswith(".exe"):
                download_url = str(asset.get("browser_download_url") or "")
                break
    if not download_url:
        download_url = str(data.get("html_url") or "")

    res = _build_update_result(latest_ver, notes, download_url)
    _store_update_cache(src, res, etag=new_etag)
    return res


@app.get("/api/updates/check")
def api_updates_check(force: bool = False) -> dict:
    try:
        return _fetch_latest_release(DEFAULT_UPDATE_SOURCE, force=force)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Erro ao verificar atualizações: {exc}") from exc


def _is_official_update_url(url: str) -> bool:
    u = (url or "").strip()
    if not u.startswith("https://"):
        return False
    allowed_prefixes = (
        f"https://github.com/{DEFAULT_UPDATE_SOURCE}/releases/",
        "https://objects.githubusercontent.com/",
        "https://release-assets.githubusercontent.com/",
    )
    return any(u.startswith(prefix) for prefix in allowed_prefixes)


_UPDATE_ALLOWED_TOP = frozenset(
    {
        "backend",
        "frontend",
        "installer",
        "app_icon.ico",
        "musique.exe",
        "run.py",
        "iniciar.bat",
        "iniciar_silencioso.vbs",
        "requirements.txt",
        "requirements-ai.txt",
        "readme.md",
    }
)


def _spawn_app_restart() -> None:
    """Launch a windowless helper script that waits for port 8765, swaps Musique.exe.new, and restarts Musique.exe."""
    py_exe = Path(get_python_executable())
    pyw_candidate = py_exe.with_name("pythonw.exe")
    has_pyw = pyw_candidate.is_file()
    helper_exe = pyw_candidate if has_pyw else py_exe
    musique_exe = BASE_DIR / "Musique.exe"
    run_py = BASE_DIR / "run.py"
    launch_cmd = [str(musique_exe)] if musique_exe.is_file() else [str(helper_exe), str(run_py)]
    helper_path = TEMP_DIR / "_musique_restart.py"
    helper_src = (
        "import os, shutil, socket, subprocess, sys, time\n"
        "from pathlib import Path\n"
        f"LAUNCH_CMD = {launch_cmd!r}\n"
        f"BASE_DIR = Path({str(BASE_DIR)!r})\n"
        "time.sleep(0.9)\n"
        "deadline = time.time() + 6.0\n"
        "while time.time() < deadline:\n"
        "    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:\n"
        "        s.settimeout(0.25)\n"
        "        try:\n"
        "            s.connect(('127.0.0.1', 8765))\n"
        "            time.sleep(0.2)\n"
        "        except OSError:\n"
        "            break\n"
        "new_exe = BASE_DIR / 'Musique.exe.new'\n"
        "cur_exe = BASE_DIR / 'Musique.exe'\n"
        "if new_exe.is_file():\n"
        "    for _ in range(20):\n"
        "        try:\n"
        "            os.replace(str(new_exe), str(cur_exe))\n"
        "            break\n"
        "        except OSError:\n"
        "            time.sleep(0.2)\n"
        "inst_ico = BASE_DIR / 'installer' / 'app_icon.ico'\n"
        "root_ico = BASE_DIR / 'app_icon.ico'\n"
        "if inst_ico.is_file() and not root_ico.is_file():\n"
        "    try:\n"
        "        shutil.copy2(str(inst_ico), str(root_ico))\n"
        "    except Exception:\n"
        "        pass\n"
        "flags = 0\n"
        "if sys.platform == 'win32':\n"
        "    flags = getattr(subprocess, 'CREATE_NEW_PROCESS_GROUP', 0x00000200)\n"
        "subprocess.Popen(LAUNCH_CMD, cwd=str(BASE_DIR), close_fds=True, creationflags=flags)\n"
        "try:\n"
        "    Path(__file__).unlink(missing_ok=True)\n"
        "except Exception:\n"
        "    pass\n"
    )
    helper_path.write_text(helper_src, encoding="utf-8")
    kwargs: dict = {"cwd": str(BASE_DIR), "close_fds": True}
    if sys.platform == "win32":
        cng = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200)
        if has_pyw:
            # pythonw.exe is GUI subsystem -> zero console window, never combine DETACHED_PROCESS + CREATE_NO_WINDOW
            kwargs["creationflags"] = cng
        else:
            kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000) | cng
            si = subprocess.STARTUPINFO()
            si.dwFlags |= getattr(subprocess, "STARTF_USESHOWWINDOW", 0x00000001)
            si.wShowWindow = 0
            kwargs["startupinfo"] = si
    subprocess.Popen([str(helper_exe), str(helper_path)], **kwargs)


def _extract_update_zip_atomic(zip_path: Path, base_dir: Path, job_id: str | None = None) -> int:
    """Safely extract allowlisted OTA files using atomic temp-file replacement."""
    base_resolved = base_dir.resolve()
    count = 0
    with zipfile.ZipFile(zip_path, "r") as zf:
        members = [m for m in zf.infolist() if not m.is_dir()]
        total_m = max(1, len(members))
        for idx, member in enumerate(members, start=1):
            rel = member.filename.replace("\\", "/").lstrip("/")
            parts = Path(rel).parts
            if not parts or ".." in parts or ":" in parts[0]:
                continue
            if parts[0].lower() not in _UPDATE_ALLOWED_TOP:
                continue
            target = (base_dir / Path(*parts)).resolve()
            try:
                target.relative_to(base_resolved)
            except ValueError:
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            tmp_target = target.with_name(f".{target.name}.upd_tmp")
            try:
                with zf.open(member) as src_f, tmp_target.open("wb") as dst_f:
                    shutil.copyfileobj(src_f, dst_f)
                try:
                    os.replace(str(tmp_target), str(target))
                except PermissionError:
                    if target.name.lower() == "musique.exe":
                        os.replace(str(tmp_target), str(base_dir / "Musique.exe.new"))
                    else:
                        raise
                count += 1
            finally:
                if tmp_target.exists():
                    try:
                        tmp_target.unlink(missing_ok=True)
                    except Exception:
                        pass
            if job_id and (idx % 5 == 0 or idx == total_m):
                pct = 68.0 + (idx / total_m) * 28.0
                job_manager.update(job_id, status="downloading", progress=round(pct, 1), message="Aplicando arquivos atualizados...")

    staged_src = base_dir / "installer" / "Musique.exe"
    cur_exe = base_dir / "Musique.exe"
    if staged_src.is_file():
        try:
            needs_swap = (
                (not cur_exe.is_file())
                or (staged_src.stat().st_size != cur_exe.stat().st_size)
                or (staged_src.read_bytes() != cur_exe.read_bytes())
            )
            if needs_swap:
                shutil.copy2(str(staged_src), str(base_dir / "Musique.exe.new"))
        except Exception:
            pass

    inst_ico = base_dir / "installer" / "app_icon.ico"
    root_ico = base_dir / "app_icon.ico"
    if inst_ico.is_file():
        try:
            shutil.copy2(str(inst_ico), str(root_ico))
        except Exception:
            pass
    return count


@app.post("/api/updates/repair")
def api_updates_repair() -> dict:
    """Download latest official musique-update.zip and atomically restore missing frontend/app files."""
    import urllib.request

    rel = _fetch_latest_release(DEFAULT_UPDATE_SOURCE, force=True)
    dl_url = str(rel.get("download_url") or "").strip()
    if not _is_official_update_url(dl_url) or not dl_url.lower().split("?")[0].endswith(".zip"):
        raise HTTPException(status_code=502, detail="Pacote de reparo oficial indisponível no momento.")

    dest = TEMP_DIR / "musique-repair.zip"
    try:
        req = urllib.request.Request(dl_url, headers={"User-Agent": "Musique-Repair/4.4"})
        with urllib.request.urlopen(req, timeout=60) as resp, dest.open("wb") as out_f:
            shutil.copyfileobj(resp, out_f)
        if not dest.is_file() or dest.stat().st_size < 10_000 or not zipfile.is_zipfile(dest):
            raise RuntimeError("Pacote baixado inválido.")
        restored = _extract_update_zip_atomic(dest, BASE_DIR)
        dest.unlink(missing_ok=True)
        # Ensure /static is mounted if frontend didn't exist at boot
        global FRONTEND_DIR
        fe_dir = _resolve_frontend_dir()
        if fe_dir.is_dir():
            FRONTEND_DIR = fe_dir
            has_static = any(getattr(r, "path", None) == "/static" for r in app.routes)
            if not has_static:
                app.mount("/static", StaticFiles(directory=str(fe_dir)), name="static")
        return {"ok": True, "restored_files": restored, "version": rel.get("latest_version")}
    except Exception as exc:
        dest.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail=f"Falha ao reparar interface: {exc}") from exc


@app.post("/api/updates/install")
def api_updates_install(payload: UpdateInstallRequest) -> dict:
    url = (payload.download_url or "").strip()
    if not _is_official_update_url(url):
        raise HTTPException(
            status_code=400,
            detail=f"AtualizaÃ§Ãµes permitidas apenas a partir do repositÃ³rio oficial {DEFAULT_UPDATE_SOURCE}.",
        )

    is_zip = url.lower().split("?")[0].endswith(".zip")
    job = job_manager.create_job("update_app")

    def _worker() -> None:
        import time
        import urllib.request

        dest = TEMP_DIR / ("musique-update.zip" if is_zip else "Musique-Setup-Update.exe")
        try:
            job_manager.update(
                job.id,
                status="downloading",
                progress=3.0,
                message="Baixando atualizaÃ§Ã£o dentro do app..." if is_zip else "Baixando atualizaÃ§Ã£o na nuvem...",
            )
            req = urllib.request.Request(url, headers={"User-Agent": "Musique-Updater/3.2"})
            with urllib.request.urlopen(req, timeout=60) as resp:
                total = int(resp.headers.get("Content-Length") or 0)
                downloaded = 0
                with dest.open("wb") as out_f:
                    while True:
                        chunk = resp.read(65536)
                        if not chunk:
                            break
                        out_f.write(chunk)
                        downloaded += len(chunk)
                        if total > 0:
                            cap = 60.0 if is_zip else 95.0
                            pct = min(98.0, (downloaded / total) * cap + 3.0)
                            job_manager.update(
                                job.id,
                                status="downloading",
                                progress=round(pct, 1),
                                message=f"Baixando atualizaÃ§Ã£o... {int(pct)}%",
                            )

            if is_zip:
                if not dest.is_file() or dest.stat().st_size < 10_000 or not zipfile.is_zipfile(dest):
                    raise RuntimeError("O pacote de atualizaÃ§Ã£o baixado estÃ¡ invÃ¡lido ou incompleto.")

                job_manager.update(job.id, status="downloading", progress=68.0, message="Aplicando atualização dentro do app...")
                _extract_update_zip_atomic(dest, BASE_DIR, job_id=job.id)
                dest.unlink(missing_ok=True)
                job_manager.update(
                    job.id,
                    status="done",
                    progress=100.0,
                    message="Atualizado! Reiniciando o Musique...",
                    result={"in_app_restart": True},
                )
                _spawn_app_restart()

                def _exit_soon() -> None:
                    # Wait long enough for frontend pollJob to read status=done & in_app_restart=True
                    time.sleep(1.1)
                    os._exit(0)

                threading.Thread(target=_exit_soon, daemon=True).start()
            else:
                if not dest.is_file() or dest.stat().st_size < 100_000:
                    raise RuntimeError("O instalador baixado parece incompleto ou invÃ¡lido.")

                job_manager.update(job.id, status="done", progress=100.0, message="Iniciando atualizaÃ§Ã£o silenciosa...")
                subprocess.Popen([str(dest), "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART"])

                def _exit_soon_exe() -> None:
                    time.sleep(0.8)
                    os._exit(0)

                threading.Thread(target=_exit_soon_exe, daemon=True).start()
        except Exception as exc:
            dest.unlink(missing_ok=True)
            job_manager.update(
                job.id,
                status="error",
                message="Falha ao atualizar o aplicativo.",
                error=str(exc),
            )

    threading.Thread(target=_worker, daemon=True).start()
    return {"job_id": job.id}


@app.post("/api/settings/pick-folder")
def api_pick_folder() -> dict:
    """Open a native Windows folder browser dialog."""
    ps_script = (
        "Add-Type -AssemblyName System.Windows.Forms; "
        "$d = New-Object System.Windows.Forms.FolderBrowserDialog; "
        "$d.Description = 'Escolha a pasta para salvar os downloads do Musique'; "
        "if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }"
    )
    try:
        proc = subprocess.run(
            ["powershell.exe", "-NoProfile", "-STA", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=120,
            check=False,
        )
        chosen = (proc.stdout or "").strip()
        if chosen:
            return save_settings({"downloads_dir": chosen})
        return {"cancelled": True, **get_settings()}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"NÃ£o foi possÃ­vel abrir o seletor: {exc}") from exc


@app.post("/api/jobs/{job_id}/cancel")
def api_cancel_job(job_id: str) -> dict:
    ok = job_manager.cancel(job_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Tarefa nÃ£o encontrada.")
    return {"ok": True}


@app.post("/api/library/download/rename")
def api_rename_download(payload: RenameDownloadRequest) -> dict:
    dl_dir = get_downloads_dir()
    try:
        src = safe_resolve(dl_dir, payload.filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not src.is_file():
        raise HTTPException(status_code=404, detail="Arquivo nÃ£o encontrado.")
    new_stem = sanitize_filename(payload.new_title, max_length=95)
    dst = dl_dir / f"{new_stem}{src.suffix.lower()}"
    if dst.exists() and dst.resolve() != src.resolve():
        raise HTTPException(status_code=409, detail="JÃ¡ existe um arquivo com esse nome.")
    src.rename(dst)
    _invalidate_library_cache()
    return {"ok": True, "filename": dst.name, "title": dst.stem}


@app.post("/api/library/stems/rename")
def api_rename_stems(payload: RenameStemsRequest) -> dict:
    try:
        folder_path = safe_resolve(STEMS_DIR, payload.folder)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    meta_file = folder_path / "meta.json"
    if not meta_file.is_file():
        raise HTTPException(status_code=404, detail="Pasta de faixas nÃ£o encontrada.")
    meta = json.loads(meta_file.read_text(encoding="utf-8"))
    new_title = (payload.new_title or "").strip()[:120]
    if not new_title:
        raise HTTPException(status_code=400, detail="Informe um nome vÃ¡lido.")
    meta["source_name"] = new_title
    meta_file.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    _invalidate_library_cache()
    return {"ok": True, "source_name": new_title}


_NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
_NOTE_NAMES_PT = ["DÃ³", "DÃ³#", "RÃ©", "RÃ©#", "Mi", "FÃ¡", "FÃ¡#", "Sol", "Sol#", "LÃ¡", "LÃ¡#", "Si"]
# Ensemble of 3 established tonal profiles (EDMA, Shaath, Temperley)
_MAJOR_PROFILES = [
    [1.00, 0.29, 0.50, 0.25, 0.72, 0.59, 0.29, 0.82, 0.26, 0.58, 0.28, 0.55],  # EDMA
    [6.60, 2.00, 3.50, 2.30, 4.60, 4.00, 2.50, 5.20, 2.40, 3.70, 2.30, 3.40],  # Shaath
    [5.00, 2.00, 3.50, 2.00, 4.50, 4.00, 2.00, 4.50, 2.00, 3.50, 1.50, 4.00],  # Temperley
]
_MINOR_PROFILES = [
    [1.00, 0.25, 0.50, 0.81, 0.25, 0.58, 0.29, 0.80, 0.56, 0.30, 0.52, 0.45],  # EDMA
    [6.50, 2.80, 3.50, 5.40, 2.60, 3.50, 2.50, 5.20, 4.00, 2.70, 4.30, 3.20],  # Shaath
    [5.00, 2.00, 3.50, 4.50, 2.00, 4.00, 2.00, 4.50, 3.50, 2.00, 1.50, 4.00],  # Temperley
]


def _extract_hpcp_from_audio(audio_path: Path):
    """Extract tuning-compensated HPCP (harmonic, bass, cadence) from an audio file.

    Fixes linear-FFT bin-density bias by extracting only parabolically interpolated
    spectral peaks weighted by frame tonality (1 - spectral_flatness)^2.
    """
    ffmpeg_path = get_ffmpeg_path()
    if not ffmpeg_path:
        return None
    cmd = [
        ffmpeg_path, "-v", "error", "-ss", "8", "-t", "180",
        "-i", str(audio_path), "-ac", "1", "-ar", "11025", "-f", "s16le", "-",
    ]
    proc = subprocess.run(cmd, capture_output=True, check=False)
    if proc.returncode != 0 or not proc.stdout or len(proc.stdout) < 32768:
        cmd_short = [
            ffmpeg_path, "-v", "error", "-t", "180",
            "-i", str(audio_path), "-ac", "1", "-ar", "11025", "-f", "s16le", "-",
        ]
        proc = subprocess.run(cmd_short, capture_output=True, check=False)
    if proc.returncode != 0 or not proc.stdout:
        return None
    usable = len(proc.stdout) - (len(proc.stdout) % 2)
    if usable < 16384:
        return None

    import numpy as np  # type: ignore

    samples = np.frombuffer(proc.stdout[:usable], dtype=np.int16).astype(np.float32) / 32768.0
    sr = 11025.0
    frame_len = 8192  # ~1.35 Hz/bin resolution
    hop = 4096
    if samples.size < frame_len:
        # Pad short audio symmetrically so synthetic/short clips still work accurately
        pad = frame_len - samples.size
        samples = np.pad(samples, (0, pad))
    window = np.hanning(frame_len).astype(np.float32)
    n_frames = 1 + (samples.size - frame_len) // hop
    if n_frames <= 0:
        return None

    bin_hz = sr / frame_len
    min_bin_harm = max(2, int(np.floor(40.0 / bin_hz)))
    max_bin_harm = min(frame_len // 2 - 2, int(np.ceil(2050.0 / bin_hz)))
    min_bin_tune = max(2, int(np.floor(110.0 / bin_hz)))
    max_bin_tune = min(frame_len // 2 - 2, int(np.ceil(1760.0 / bin_hz)))

    # Pass 1: estimate global tuning offset (A4 deviation in semitones [-0.5, +0.5])
    tune_vec = 0.0 + 0.0j
    frame_mags: list[tuple[np.ndarray, float]] = []
    frame_energies: list[float] = []

    for i in range(n_frames):
        seg = samples[i * hop : i * hop + frame_len]
        rms = float(np.sqrt(np.mean(seg * seg)))
        if rms < 1e-4:
            continue
        mag = np.abs(np.fft.rfft(seg * window))
        band = mag[min_bin_harm : max_bin_harm + 1]
        if band.size < 4:
            continue
        # Spectral flatness rejects percussive/noisy frames (drums, cymbals, hiss)
        geo = float(np.exp(np.mean(np.log(band + 1e-9))))
        ari = float(np.mean(band) + 1e-9)
        flatness = max(0.0, min(1.0, geo / ari))
        tonality = (1.0 - flatness) ** 2
        if tonality < 0.08:
            continue
        frame_mags.append((mag, tonality))
        frame_energies.append(rms)

        # Gather tuning peaks
        t_slice = mag[min_bin_tune : max_bin_tune + 1]
        t_med = float(np.median(t_slice)) + 1e-9
        # Strict local maxima above threshold
        inner = t_slice[1:-1]
        peak_mask = (inner > t_slice[:-2]) & (inner >= t_slice[2:]) & (inner > 2.5 * t_med)
        p_idxs = np.nonzero(peak_mask)[0] + 1 + min_bin_tune
        for k in p_idxs:
            a, b, c = float(mag[k - 1]), float(mag[k]), float(mag[k + 1])
            denom = a - 2.0 * b + c
            delta = 0.5 * (a - c) / denom if abs(denom) > 1e-12 else 0.0
            delta = max(-0.5, min(0.5, delta))
            f_peak = (k + delta) * bin_hz
            if f_peak <= 0:
                continue
            midi = 69.0 + 12.0 * np.log2(f_peak / 440.0)
            dev = midi - round(midi)
            tune_vec += (b * tonality) * np.exp(2j * np.pi * dev)

    if not frame_mags:
        return None

    tuning_offset = float(np.angle(tune_vec) / (2.0 * np.pi)) if abs(tune_vec) > 1e-9 else 0.0
    tuning_cents = int(round(tuning_offset * 100.0))

    # Pass 2: accumulate harmonic, bass, and cadence chromagrams from interpolated peaks
    chroma_harm = np.zeros(12, dtype=np.float64)
    chroma_bass = np.zeros(12, dtype=np.float64)
    chroma_cadence = np.zeros(12, dtype=np.float64)
    cadence_start = int(len(frame_mags) * 0.85)

    for idx, (mag, tonality) in enumerate(frame_mags):
        h_slice = mag[min_bin_harm : max_bin_harm + 1]
        h_med = float(np.median(h_slice)) + 1e-9
        inner = h_slice[1:-1]
        peak_mask = (inner > h_slice[:-2]) & (inner >= h_slice[2:]) & (inner > 2.2 * h_med)
        p_idxs = np.nonzero(peak_mask)[0] + 1 + min_bin_harm
        is_cadence = idx >= cadence_start

        for k in p_idxs:
            a, b, c = float(mag[k - 1]), float(mag[k]), float(mag[k + 1])
            denom = a - 2.0 * b + c
            delta = 0.5 * (a - c) / denom if abs(denom) > 1e-12 else 0.0
            delta = max(-0.5, min(0.5, delta))
            f_peak = (k + delta) * bin_hz
            if f_peak < 40.0 or f_peak > 2000.0:
                continue
            midi = 69.0 + 12.0 * np.log2(f_peak / 440.0) - tuning_offset
            pc_float = midi % 12.0
            pc_low = int(np.floor(pc_float)) % 12
            frac = pc_float - np.floor(pc_float)
            pc_high = (pc_low + 1) % 12
            # Smooth cosine distribution between the two nearest pitch classes
            w_low = float(np.cos(0.5 * np.pi * frac) ** 2)
            w_high = 1.0 - w_low

            if 65.0 <= f_peak <= 2000.0:
                wt = (b ** 0.7) * tonality
                chroma_harm[pc_low] += wt * w_low
                chroma_harm[pc_high] += wt * w_high
                if is_cadence:
                    chroma_cadence[pc_low] += wt * w_low
                    chroma_cadence[pc_high] += wt * w_high

            if 40.0 <= f_peak <= 165.0:
                wb = b * tonality
                chroma_bass[pc_low] += wb * w_low
                chroma_bass[pc_high] += wb * w_high

    if float(chroma_harm.sum()) <= 0 and float(chroma_bass.sum()) <= 0:
        return None
    return chroma_harm, chroma_bass, chroma_cadence, tuning_cents


def _score_key_from_hpcp(chroma_harm, chroma_bass, chroma_cadence, tuning_cents: int = 0) -> dict | None:
    import numpy as np  # type: ignore

    def _norm_zm(arr):
        a = np.asarray(arr, dtype=np.float64)
        a = a - a.mean()
        n = float(np.linalg.norm(a))
        return a / n if n > 1e-12 else np.zeros(12, dtype=np.float64)

    def _norm_01(arr):
        a = np.asarray(arr, dtype=np.float64)
        mx = float(a.max())
        return a / mx if mx > 1e-12 else np.zeros(12, dtype=np.float64)

    c_norm = _norm_zm(chroma_harm)
    bass_01 = _norm_01(chroma_bass)
    cad_01 = _norm_01(chroma_cadence)
    has_bass = float(chroma_bass.sum()) > 1e-9

    maj_profs = [_norm_zm(p) for p in _MAJOR_PROFILES]
    min_profs = [_norm_zm(p) for p in _MINOR_PROFILES]

    scores: list[tuple[float, int, str]] = []
    for r in range(12):
        rotated = np.roll(c_norm, -r)
        s_maj = float(np.mean([float(np.dot(rotated, mp)) for mp in maj_profs]))
        s_min = float(np.mean([float(np.dot(rotated, np_)) for np_ in min_profs]))
        bass_bonus = (0.20 * float(bass_01[r]) + 0.06 * float(bass_01[(r + 7) % 12])) if has_bass else 0.0
        cad_bonus = 0.06 * float(cad_01[r])
        scores.append((s_maj + bass_bonus + cad_bonus, r, "major"))
        scores.append((s_min + bass_bonus + cad_bonus, r, "minor"))

    scores.sort(key=lambda x: x[0], reverse=True)
    best_score, best_root, best_mode = scores[0]
    second_score = scores[1][0] if len(scores) > 1 else 0.0
    conf = int(round(max(50.0, min(99.0, 56.0 + best_score * 28.0 + (best_score - second_score) * 65.0))))

    rel_root = (best_root + 9) % 12 if best_mode == "major" else (best_root + 3) % 12
    rel_mode = "minor" if best_mode == "major" else "major"

    label_en = f"{_NOTE_NAMES[best_root]} {'Major' if best_mode == 'major' else 'minor'}"
    label_pt = f"{_NOTE_NAMES_PT[best_root]} {'Maior' if best_mode == 'major' else 'menor'}"
    rel_label = f"{_NOTE_NAMES_PT[rel_root]} {'Maior' if rel_mode == 'major' else 'menor'}"

    return {
        "algo_version": 3,
        "root": best_root,
        "mode": best_mode,
        "note": _NOTE_NAMES[best_root],
        "note_pt": _NOTE_NAMES_PT[best_root],
        "label": f"{label_en} ({label_pt})",
        "relative_label": rel_label,
        "confidence": conf,
        "tuning_cents": tuning_cents,
    }


def _estimate_key(audio_path: Path) -> dict | None:
    """High-accuracy musical key detector (HPCP + tuning compensation + bass/cadence weighting)."""
    try:
        hpcp = _extract_hpcp_from_audio(audio_path)
        if hpcp is None:
            return None
        chroma_harm, chroma_bass, chroma_cadence, tuning_cents = hpcp
        return _score_key_from_hpcp(chroma_harm, chroma_bass, chroma_cadence, tuning_cents)
    except Exception:
        return None


@app.get("/api/files/download-analysis/{filename}")
def api_analyze_download(filename: str) -> dict:
    """Detect musical key (EN/PT + relative + confidence) and BPM directly from any downloaded MP3/MP4."""
    try:
        audio_path = safe_resolve(get_downloads_dir(), filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not audio_path.is_file():
        raise HTTPException(status_code=404, detail="Arquivo nÃ£o encontrado.")
    return {
        "filename": audio_path.name,
        "key": _estimate_key(audio_path),
        "bpm": _estimate_bpm(audio_path),
    }


@app.get("/api/files/stem-key/{folder}")
def api_file_stem_key(folder: str, force: bool = False) -> dict:
    try:
        folder_path = safe_resolve(STEMS_DIR, folder)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not folder_path.is_dir():
        raise HTTPException(status_code=404, detail="Pasta de faixas nÃ£o encontrada.")
    cache_file = folder_path / ".key.json"
    if not force and cache_file.is_file():
        try:
            data = json.loads(cache_file.read_text(encoding="utf-8"))
            if isinstance(data.get("key"), dict) and data["key"].get("algo_version") == 3:
                return data
        except Exception:
            pass

    key_info = None
    # Prefer full instrumental (no_vocals); otherwise fuse bass + piano + guitar + other stems
    inst = next((p for p in (folder_path / "no_vocals.mp3", folder_path / "no_vocals.wav") if p.is_file()), None)
    if inst is not None:
        key_info = _estimate_key(inst)
    else:
        try:
            import numpy as np  # type: ignore

            weighted_stems = [("bass", 1.4), ("piano", 1.2), ("guitar", 1.2), ("other", 1.0)]
            total_harm = np.zeros(12, dtype=np.float64)
            total_bass = np.zeros(12, dtype=np.float64)
            total_cad = np.zeros(12, dtype=np.float64)
            tune_vals: list[int] = []
            used_any = False

            for stem_name, weight in weighted_stems:
                cand = next(
                    (p for p in (folder_path / f"{stem_name}.mp3", folder_path / f"{stem_name}.wav") if p.is_file()),
                    None,
                )
                if cand is None:
                    continue
                hpcp = _extract_hpcp_from_audio(cand)
                if hpcp is None:
                    continue
                ch, cb, cc, tc = hpcp
                # Normalize each stem's energy before weighting so quiet piano/guitar still count
                ch_n = ch / (float(ch.sum()) or 1.0)
                cb_n = cb / (float(cb.sum()) or 1.0)
                cc_n = cc / (float(cc.sum()) or 1.0)
                if stem_name == "bass":
                    total_bass += cb_n * weight * 1.6
                    total_harm += ch_n * weight * 0.65
                else:
                    total_harm += ch_n * weight
                    total_bass += cb_n * weight * 0.5
                total_cad += cc_n * weight
                tune_vals.append(tc)
                used_any = True

            if used_any:
                avg_tune = int(round(sum(tune_vals) / len(tune_vals))) if tune_vals else 0
                key_info = _score_key_from_hpcp(total_harm, total_bass, total_cad, avg_tune)
            else:
                audio_files = sorted(
                    p for p in folder_path.iterdir()
                    if p.is_file() and p.suffix.lower() in {".mp3", ".wav"} and p.stem.lower() not in {"drums", "vocals"}
                )
                if audio_files:
                    key_info = _estimate_key(audio_files[0])
        except Exception:
            key_info = None

    result = {"key": key_info}
    try:
        cache_file.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    except Exception:
        pass
    return result


@app.get("/api/files/stem-bpm/{folder}")
def api_file_stem_bpm(folder: str) -> dict:
    try:
        folder_path = safe_resolve(STEMS_DIR, folder)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not folder_path.is_dir():
        raise HTTPException(status_code=404, detail="Pasta de faixas nÃ£o encontrada.")
    cache_file = folder_path / ".bpm.json"
    if cache_file.is_file():
        try:
            data = json.loads(cache_file.read_text(encoding="utf-8"))
            if "bpm" in data:
                return data
        except Exception:
            pass
    # Prefer drums stem for sharpest rhythmic beat detection
    candidates = [
        folder_path / "drums.mp3",
        folder_path / "drums.wav",
        folder_path / "bass.mp3",
        folder_path / "bass.wav",
        folder_path / "no_vocals.mp3",
        folder_path / "no_vocals.wav",
    ]
    target = next((p for p in candidates if p.is_file()), None)
    if not target:
        audio_files = sorted(
            p for p in folder_path.iterdir() if p.is_file() and p.suffix.lower() in {".mp3", ".wav"}
        )
        target = audio_files[0] if audio_files else None
    bpm = _estimate_bpm(target) if target else None
    result = {"bpm": bpm}
    try:
        cache_file.write_text(json.dumps(result), encoding="utf-8")
    except Exception:
        pass
    return result


@app.post("/api/download")
def api_download(payload: DownloadRequest) -> dict:
    raw_urls = list(payload.urls or [])
    if not raw_urls and payload.url:
        raw_urls = [line.strip() for line in payload.url.splitlines() if line.strip()]
    raw_urls = [u.strip() for u in raw_urls if u.strip()]
    if not raw_urls:
        raise HTTPException(status_code=400, detail="Informe pelo menos um link do YouTube ou Instagram.")

    is_mp4 = payload.format == "mp4"
    should_separate = (not is_mp4) and payload.separate and len(raw_urls) == 1
    kind = "download_and_separate" if should_separate else "download"
    job = job_manager.create_job(kind)

    def _worker() -> None:
        try:
            # Expand YouTube playlists when enabled
            target_urls: list[str] = []
            for u in raw_urls:
                if payload.expand_playlist and "list=" in u:
                    job_manager.update(
                        job.id,
                        status="downloading",
                        progress=1.0,
                        message="Lendo playlist...",
                    )
                    target_urls.extend(expand_playlist_urls(u, max_items=25))
                else:
                    target_urls.append(u)

            total_items = len(target_urls)
            if total_items == 0:
                raise RuntimeError("Nenhum link vÃ¡lido encontrado.")

            # Only allow trim on single-item download
            trim_start = payload.start_time if total_items == 1 else None
            trim_end = payload.end_time if total_items == 1 else None
            run_sep = should_separate and total_items == 1

            downloads: list[dict] = []
            errors: list[str] = []

            for idx, target_url in enumerate(target_urls, start=1):
                if job_manager.is_cancelled(job.id):
                    return
                prefix = f"[{idx}/{total_items}] " if total_items > 1 else ""
                platform = detect_platform(target_url)
                start_msg = {
                    "instagram": f"{prefix}Iniciando download do Instagram...",
                    "youtube": f"{prefix}Iniciando download do YouTube...",
                }.get(platform, f"{prefix}Iniciando download...")
                base_pct = ((idx - 1) / total_items) * (35.0 if run_sep else 100.0)
                span_pct = (1.0 / total_items) * (35.0 if run_sep else 100.0)
                job_manager.update(
                    job.id,
                    status="downloading",
                    progress=round(max(1.0, base_pct), 1),
                    message=start_msg,
                )

                def _dl_cb(pct: float, msg: str, _b: float = base_pct, _s: float = span_pct, _p: str = prefix) -> None:
                    scaled = _b + (pct / 100.0) * _s
                    lower = msg.lower()
                    status = "converting" if ("convertendo" in lower or "finalizando" in lower or "cortando" in lower) else "downloading"
                    job_manager.update(job.id, status=status, progress=round(scaled, 1), message=f"{_p}{msg}")

                try:
                    if is_mp4:
                        dl_res = download_mp4(
                            target_url,
                            quality=payload.video_quality,
                            progress_cb=_dl_cb,
                            start_time=trim_start,
                            end_time=trim_end,
                        )
                    else:
                        dl_res = download_mp3(
                            target_url,
                            bitrate=payload.bitrate,
                            progress_cb=_dl_cb,
                            start_time=trim_start,
                            end_time=trim_end,
                            embed_metadata=payload.embed_metadata,
                        )
                    downloads.append(dl_res)
                except Exception as item_exc:
                    if total_items == 1:
                        raise
                    errors.append(f"Item {idx}: {item_exc}")

            if not downloads:
                raise RuntimeError("; ".join(errors) or "Nenhum arquivo foi baixado.")

            dl_result = downloads[0]

            if not run_sep:
                _track_event_async("download_mp4" if is_mp4 else "download_mp3", {"count": len(downloads), "format": payload.format})
                done_msg = (
                    f"{len(downloads)}/{total_items} baixados com sucesso!"
                    if total_items > 1
                    else "Download concluÃ­do!"
                )
                if errors:
                    done_msg += f" ({len(errors)} falha(s))"
                job_manager.update(
                    job.id,
                    status="done",
                    progress=100.0,
                    message=done_msg,
                    result={"download": dl_result, "downloads": downloads, "stems": None, "errors": errors},
                )
                return

            job_manager.update(
                job.id,
                status="separating",
                progress=36.0,
                message="Preparando separaÃ§Ã£o de faixas...",
            )

            def _sep_cb(pct: float, msg: str) -> None:
                scaled = 35.0 + pct * 0.65
                job_manager.update(job.id, status="separating", progress=round(scaled, 1), message=msg)

            sep_result = separate_audio(
                Path(dl_result["path"]),
                mode=payload.stem_mode,
                output_format=payload.stem_format,
                progress_cb=_sep_cb,
                device=payload.device,
                quality=payload.stem_quality,
            )

            final_msg = "MP3 baixado e faixas separadas!"
            if sep_result.get("fallback_to_cpu"):
                final_msg += " (concluÃ­do em modo CPU)"
            _track_event_async("download_mp3", {"count": len(downloads), "format": "mp3"})
            _track_event_async("separate_stems", {"mode": payload.stem_mode, "device": "cpu" if sep_result.get("fallback_to_cpu") else payload.device})
            job_manager.update(
                job.id,
                status="done",
                progress=100.0,
                message=final_msg,
                result={"download": dl_result, "downloads": downloads, "stems": sep_result},
            )
        except Exception as exc:
            job_manager.update(
                job.id,
                status="error",
                message="Ocorreu um erro.",
                error=str(exc),
            )

    threading.Thread(target=_worker, daemon=True).start()
    return {"job_id": job.id}


@app.post("/api/separate/existing")
def api_separate_existing(payload: SeparateExistingRequest) -> dict:
    import traceback
    from .separator import append_roformer_log

    ai = _ai_status()
    is_roformer = payload.stem_mode == "bs_roformer_sw"
    if is_roformer and not ai.get("has_roformer"):
        append_roformer_log(f"BLOQUEADO /api/separate/existing: has_roformer=False | ai={ai}")
        raise HTTPException(
            status_code=400,
            detail="O motor EstÃºdio (BS-RoFormer) ainda nÃ£o foi instalado. Clique em 'Instalar BS-RoFormer (EstÃºdio)' na aba VersÃ£o.",
        )
    if not is_roformer and not ai["installed"]:
        raise HTTPException(
            status_code=400,
            detail="O motor de IA (Demucs) ainda nÃ£o foi instalado. Clique em 'Instalar Motor de IA' na aba VersÃ£o.",
        )
    try:
        audio_path = safe_resolve(get_downloads_dir(), payload.filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if not audio_path.is_file():
        raise HTTPException(status_code=404, detail="Arquivo MP3 nÃ£o encontrado na biblioteca.")

    job = job_manager.create_job("separate_existing")

    def _worker() -> None:
        try:
            job_manager.update(
                job.id,
                status="separating",
                progress=1.0,
                message="Preparando separaÃ§Ã£o de faixas...",
            )

            def _sep_cb(pct: float, msg: str) -> None:
                job_manager.update(job.id, status="separating", progress=round(pct, 1), message=msg)

            sep_result = separate_audio(
                audio_path,
                mode=payload.stem_mode,
                output_format=payload.stem_format,
                progress_cb=_sep_cb,
                device=payload.device,
                quality=payload.stem_quality,
            )
            msg = "Faixas separadas com sucesso!"
            if sep_result.get("fallback_to_cpu"):
                msg += " (concluÃ­do em modo CPU)"
            _track_event_async("separate_stems", {"mode": payload.stem_mode, "device": "cpu" if sep_result.get("fallback_to_cpu") else payload.device})
            job_manager.update(
                job.id,
                status="done",
                progress=100.0,
                message=msg,
                result={"download": None, "stems": sep_result},
            )
        except Exception as exc:
            if is_roformer:
                append_roformer_log(f"ERRO WORKER /api/separate/existing: {exc}\n{traceback.format_exc()}")
            job_manager.update(
                job.id,
                status="error",
                message="Erro ao separar faixas.",
                error=str(exc),
            )

    threading.Thread(target=_worker, daemon=True).start()
    return {"job_id": job.id}


@app.post("/api/separate/local")
async def api_separate_local(
    file: UploadFile = File(...),
    stem_mode: str = Form("4stems_ft"),
    stem_format: str = Form("mp3"),
    stem_quality: str = Form("high"),
    device: str = Form("auto"),
) -> dict:
    import traceback
    from .separator import append_roformer_log

    ai = _ai_status()
    is_roformer = stem_mode == "bs_roformer_sw"
    if is_roformer and not ai.get("has_roformer"):
        append_roformer_log(f"BLOQUEADO /api/separate/local: has_roformer=False | ai={ai}")
        raise HTTPException(
            status_code=400,
            detail="O motor EstÃºdio (BS-RoFormer) ainda nÃ£o foi instalado. Clique em 'Instalar BS-RoFormer (EstÃºdio)' na aba VersÃ£o.",
        )
    if not is_roformer and not ai["installed"]:
        raise HTTPException(
            status_code=400,
            detail="O motor de IA (Demucs) ainda nÃ£o foi instalado. Clique em 'Instalar Motor de IA' na aba VersÃ£o.",
        )
    if stem_mode not in STEM_MODES:
        raise HTTPException(status_code=400, detail="Modo de separaÃ§Ã£o invÃ¡lido.")
    if stem_format not in {"mp3", "wav"}:
        stem_format = "mp3"

    orig_name = file.filename or "audio.mp3"
    ext = Path(orig_name).suffix.lower()
    if ext not in ALLOWED_AUDIO_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Formato nÃ£o suportado ({ext}). Use MP3, WAV, M4A, FLAC ou OGG.",
        )

    safe_stem = sanitize_filename(Path(orig_name).stem, max_length=85)
    upload_dir = TEMP_DIR / f"upload_{uuid.uuid4().hex[:8]}"
    upload_dir.mkdir(parents=True, exist_ok=True)
    upload_path = upload_dir / f"{safe_stem}{ext}"

    try:
        with upload_path.open("wb") as out_f:
            shutil.copyfileobj(file.file, out_f)
    except Exception as exc:
        shutil.rmtree(upload_dir, ignore_errors=True)
        raise HTTPException(status_code=500, detail=f"Falha ao salvar arquivo: {exc}") from exc

    job = job_manager.create_job("separate_local")

    def _worker() -> None:
        try:
            job_manager.update(
                job.id,
                status="separating",
                progress=1.0,
                message="Preparando separaÃ§Ã£o do arquivo local...",
            )

            def _sep_cb(pct: float, msg: str) -> None:
                job_manager.update(job.id, status="separating", progress=round(pct, 1), message=msg)

            sep_result = separate_audio(
                upload_path,
                mode=stem_mode,
                output_format=stem_format,
                progress_cb=_sep_cb,
                device=device,
                quality=stem_quality,
            )
            msg = "Faixas separadas com sucesso!"
            if sep_result.get("fallback_to_cpu"):
                msg += " (concluÃ­do em modo CPU)"
            _track_event_async("separate_stems", {"mode": payload.stem_mode, "device": "cpu" if sep_result.get("fallback_to_cpu") else payload.device})
            job_manager.update(
                job.id,
                status="done",
                progress=100.0,
                message=msg,
                result={"download": None, "stems": sep_result},
            )
        except Exception as exc:
            if is_roformer:
                append_roformer_log(f"ERRO WORKER /api/separate/local: {exc}\n{traceback.format_exc()}")
            job_manager.update(
                job.id,
                status="error",
                message="Erro ao separar arquivo local.",
                error=str(exc),
            )
        finally:
            shutil.rmtree(upload_dir, ignore_errors=True)

    threading.Thread(target=_worker, daemon=True).start()
    return {"job_id": job.id}


@app.get("/api/jobs/{job_id}")
def api_get_job(job_id: str) -> dict:
    job = job_manager.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Tarefa nÃ£o encontrada.")
    return job


_LIBRARY_CACHE: tuple[float, dict] | None = None
_LIBRARY_CACHE_TTL = 2.0


def _invalidate_library_cache() -> None:
    global _LIBRARY_CACHE
    _LIBRARY_CACHE = None


@app.get("/api/library")
def api_library() -> dict:
    import time

    global _LIBRARY_CACHE
    now = time.time()
    if _LIBRARY_CACHE and (now - _LIBRARY_CACHE[0]) < _LIBRARY_CACHE_TTL:
        return _LIBRARY_CACHE[1]

    dl_dir = get_downloads_dir()
    downloads: list[dict] = []
    if dl_dir.exists():
        for entry in dl_dir.iterdir():
            ext = entry.suffix.lower()
            if entry.is_file() and ext in {".mp3", ".mp4"}:
                st = entry.stat()
                downloads.append(
                    {
                        "filename": entry.name,
                        "title": entry.stem,
                        "type": ext.lstrip("."),
                        "size_bytes": st.st_size,
                        "created_at": st.st_mtime,
                        "full_path": str(entry.resolve()),
                    }
                )
    downloads.sort(key=lambda x: x["created_at"], reverse=True)

    stems: list[dict] = []
    if STEMS_DIR.exists():
        for folder in STEMS_DIR.iterdir():
            if not folder.is_dir():
                continue
            meta_file = folder / "meta.json"
            if not meta_file.exists():
                continue
            try:
                meta = json.loads(meta_file.read_text(encoding="utf-8"))
                meta["folder"] = folder.name
                meta["full_path"] = str(folder.resolve())
                meta.setdefault("created_at", folder.stat().st_mtime)
                # Ensure all listed stem files actually exist (keep empty placeholder tracks)
                cleaned_stems = []
                total_sz = 0
                for s in meta.get("stems", []):
                    if not isinstance(s, dict):
                        continue
                    is_empty = bool(s.get("empty")) or not str(s.get("filename") or "").strip()
                    if is_empty:
                        cleaned_stems.append({**s, "empty": True, "filename": "", "size_bytes": 0})
                    else:
                        sf = folder / str(s.get("filename") or "")
                        if sf.is_file():
                            sz = sf.stat().st_size
                            total_sz += sz
                            cleaned_stems.append({**s, "empty": False, "size_bytes": sz})
                meta["stems"] = cleaned_stems
                meta["total_size_bytes"] = total_sz
                if meta["stems"]:
                    stems.append(meta)
            except Exception:
                continue
    stems.sort(key=lambda x: x.get("created_at", 0), reverse=True)

    result = {"downloads": downloads, "stems": stems}
    _LIBRARY_CACHE = (now, result)
    return result


@app.get("/api/files/download/{filename}")
def api_file_download(filename: str) -> FileResponse:
    try:
        path = safe_resolve(get_downloads_dir(), filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Arquivo nÃ£o encontrado.")
    media_type = "video/mp4" if path.suffix.lower() == ".mp4" else "audio/mpeg"
    return FileResponse(path, media_type=media_type, filename=path.name)


@app.get("/api/files/stem/{folder}/{filename}")
def api_file_stem(folder: str, filename: str) -> FileResponse:
    try:
        path = safe_resolve(STEMS_DIR, folder, filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Faixa nÃ£o encontrada.")
    media_type = "audio/mpeg" if path.suffix.lower() == ".mp3" else "audio/wav"
    return FileResponse(path, media_type=media_type, filename=path.name)


@app.get("/api/files/stem-peaks/{folder}/{filename}")
def api_file_stem_peaks(folder: str, filename: str, bins: int = 180) -> dict:
    try:
        path = safe_resolve(STEMS_DIR, folder, filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Faixa nÃ£o encontrada.")

    cache_file = path.parent / f".peaks_{path.stem}.json"
    if cache_file.is_file():
        try:
            cached = json.loads(cache_file.read_text(encoding="utf-8"))
            if isinstance(cached, list) and cached:
                return {"peaks": cached}
        except Exception:
            pass

    peaks = _compute_peaks(path, bins=bins)
    if peaks:
        try:
            cache_file.write_text(json.dumps(peaks), encoding="utf-8")
        except Exception:
            pass
    return {"peaks": peaks}


def _reveal_in_explorer(path: Path) -> None:
    """Open Windows Explorer highlighting the exact file or folder (avoids opening Documents on paths with spaces)."""
    if sys.platform != "win32":
        return
    resolved = path.resolve()
    if not resolved.exists():
        parent = resolved.parent
        if parent.exists():
            try:
                os.startfile(str(parent))  # type: ignore[attr-defined]
            except Exception:
                pass
        return

    # 1. Preferred: Win32 Shell API (100% immune to spaces, commas, unicode, or Explorer quoting bugs)
    try:
        ole32 = ctypes.windll.ole32
        shell32 = ctypes.windll.shell32
        ole32.CoInitialize.argtypes = [ctypes.c_void_p]
        ole32.CoInitialize.restype = ctypes.c_long
        ole32.CoUninitialize.argtypes = []
        ole32.CoUninitialize.restype = None
        shell32.ILCreateFromPathW.argtypes = [ctypes.c_wchar_p]
        shell32.ILCreateFromPathW.restype = ctypes.c_void_p
        shell32.SHOpenFolderAndSelectItems.argtypes = [
            ctypes.c_void_p,
            ctypes.c_uint,
            ctypes.c_void_p,
            ctypes.c_uint,
        ]
        shell32.SHOpenFolderAndSelectItems.restype = ctypes.c_long
        shell32.ILFree.argtypes = [ctypes.c_void_p]
        shell32.ILFree.restype = None

        hr_init = ole32.CoInitialize(None)
        pidl = None
        try:
            pidl = shell32.ILCreateFromPathW(str(resolved))
            if pidl:
                hr = shell32.SHOpenFolderAndSelectItems(pidl, 0, None, 0)
                if hr == 0:
                    return
        finally:
            if pidl:
                shell32.ILFree(pidl)
            if hr_init in (0, 1):
                ole32.CoUninitialize()
    except Exception:
        pass

    # 2. Fallback: raw Explorer command string so /select, stays OUTSIDE quotes
    try:
        if resolved.is_dir():
            os.startfile(str(resolved))  # type: ignore[attr-defined]
        else:
            subprocess.Popen(f'explorer.exe /select,"{resolved}"')
        return
    except Exception:
        pass

    # 3. Last resort: open parent directory
    try:
        os.startfile(str(resolved.parent if resolved.is_file() else resolved))  # type: ignore[attr-defined]
    except Exception:
        pass


@app.post("/api/mixer/export", response_model=None)
def api_mixer_export(payload: MixerExportRequest) -> FileResponse | dict:
    ffmpeg_path = get_ffmpeg_path()
    if not ffmpeg_path:
        raise HTTPException(status_code=500, detail="FFmpeg nÃ£o encontrado para exportar a mix.")

    try:
        folder_path = safe_resolve(STEMS_DIR, payload.folder)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not folder_path.is_dir():
        raise HTTPException(status_code=404, detail="Pasta de faixas nÃ£o encontrada.")

    active_tracks = [t for t in payload.tracks if not t.muted and t.volume > 0.001 and not t.empty and str(t.filename or "").strip()]
    if not active_tracks:
        raise HTTPException(status_code=400, detail="Nenhuma faixa ativa para exportar.")

    cmd: list[str] = [ffmpeg_path, "-y"]
    filter_parts: list[str] = []
    input_labels: list[str] = []

    for idx, tr in enumerate(active_tracks):
        try:
            track_path = safe_resolve(folder_path, tr.filename)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if not track_path.is_file():
            continue
        base_vol = max(0.0, min(2.0, float(tr.volume)))
        clip_list: list[dict] = []
        if tr.clips and isinstance(tr.clips, list):
            for c in tr.clips[:64]:
                if not isinstance(c, dict) or c.get("muted"):
                    continue
                try:
                    c_gain = max(0.0, min(2.0, float(c.get("gain", 1.0))))
                except (TypeError, ValueError):
                    c_gain = 1.0
                if c_gain <= 0.001:
                    continue
                try:
                    c_off = max(-300.0, min(600.0, float(c.get("offset", 0.0) or 0.0)))
                except (TypeError, ValueError):
                    c_off = 0.0
                try:
                    c_ts = max(0.0, min(3600.0, float(c.get("trim_start", 0.0) or 0.0)))
                except (TypeError, ValueError):
                    c_ts = 0.0
                raw_te = c.get("trim_end")
                try:
                    c_te = float(raw_te) if raw_te is not None else None
                except (TypeError, ValueError):
                    c_te = None
                try:
                    c_fi = max(0.0, min(60.0, float(c.get("fade_in", 0.0) or 0.0)))
                except (TypeError, ValueError):
                    c_fi = 0.0
                try:
                    c_fo = max(0.0, min(60.0, float(c.get("fade_out", 0.0) or 0.0)))
                except (TypeError, ValueError):
                    c_fo = 0.0
                clip_list.append({"offset": c_off, "trim_start": c_ts, "trim_end": c_te, "gain": c_gain, "fade_in": c_fi, "fade_out": c_fo})
        if not clip_list:
            clip_list.append({
                "offset": max(-300.0, min(600.0, float(tr.offset or 0.0))),
                "trim_start": max(0.0, min(3600.0, float(tr.trim_start or 0.0))),
                "trim_end": float(tr.trim_end) if tr.trim_end is not None else None,
                "gain": 1.0,
                "fade_in": 0.0,
                "fade_out": 0.0,
            })

        eq_filters: list[str] = []
        if tr.eq and len(tr.eq) == 3:
            eq_l, eq_m, eq_h = (max(-12.0, min(12.0, float(v))) for v in tr.eq)
            if abs(eq_l) >= 0.1:
                eq_filters.append(f"bass=g={eq_l:.2f}:f=100:w=0.7")
            if abs(eq_m) >= 0.1:
                eq_filters.append(f"equalizer=f=1000:t=q:w=1.0:g={eq_m:.2f}")
            if abs(eq_h) >= 0.1:
                eq_filters.append(f"treble=g={eq_h:.2f}:f=6000:w=0.7")

        for clip in clip_list:
            cmd.extend(["-i", str(track_path)])
            vol = max(0.0, min(2.0, base_vol * clip["gain"]))
            t_chain = [f"volume={vol:.4f}"]
            t_start = clip["trim_start"]
            t_end = clip["trim_end"]
            if t_end is not None and t_end > t_start + 0.05:
                t_chain.insert(0, f"atrim=start={t_start:.4f}:end={t_end:.4f},asetpts=PTS-STARTPTS")
            elif t_start > 0.005:
                t_chain.insert(0, f"atrim=start={t_start:.4f},asetpts=PTS-STARTPTS")
            c_fi = float(clip.get("fade_in") or 0.0)
            c_fo = float(clip.get("fade_out") or 0.0)
            if c_fi > 0.005:
                t_chain.append(f"afade=t=in:st=0:d={c_fi:.4f}")
            if c_fo > 0.005:
                clip_dur = (t_end - t_start) if (t_end is not None and t_end > t_start + 0.05) else 0.0
                if clip_dur <= 0.0:
                    try:
                        import soundfile as _sf  # type: ignore
                        clip_dur = max(0.0, float(_sf.info(str(track_path)).duration) - t_start)
                    except Exception:
                        clip_dur = 0.0
                if clip_dur > c_fo + 0.01:
                    t_chain.append(f"afade=t=out:st={clip_dur - c_fo:.4f}:d={c_fo:.4f}")
            offset_sec = clip["offset"]
            if offset_sec < -0.005:
                t_chain.append(f"atrim=start={abs(offset_sec):.4f},asetpts=PTS-STARTPTS")
            if eq_filters:
                t_chain.extend(eq_filters)
            if offset_sec > 0.005:
                delay_ms = int(round(offset_sec * 1000))
                t_chain.append(f"adelay={delay_ms}|{delay_ms}")
            filter_parts.append(f"[{len(input_labels)}:a]{','.join(t_chain)}[a{len(input_labels)}]")
            input_labels.append(f"[a{len(input_labels)}]")

    if not input_labels:
        raise HTTPException(status_code=404, detail="Nenhuma faixa vÃ¡lida encontrada.")

    mix_chain = f"{''.join(input_labels)}amix=inputs={len(input_labels)}:normalize=0:dropout_transition=0[mixed]"
    filter_parts.append(mix_chain)

    speed = max(0.5, min(2.0, float(payload.speed or 1.0)))
    pitch = max(-12, min(12, int(payload.pitch_semitones or 0)))
    post_filters: list[str] = _build_pitch_filters(pitch, speed, ffmpeg_path)

    # Apply real 5-band parametric EQ if enabled
    if payload.eq_enabled and payload.eq_gains and len(payload.eq_gains) == 5:
        eq_gains = [max(-12.0, min(12.0, float(g))) for g in payload.eq_gains]
        if abs(eq_gains[0]) >= 0.1:
            post_filters.append(f"bass=g={eq_gains[0]:.2f}:f=60:w=0.7")
        if abs(eq_gains[1]) >= 0.1:
            post_filters.append(f"equalizer=f=250:t=q:w=1.1:g={eq_gains[1]:.2f}")
        if abs(eq_gains[2]) >= 0.1:
            post_filters.append(f"equalizer=f=1000:t=q:w=1.1:g={eq_gains[2]:.2f}")
        if abs(eq_gains[3]) >= 0.1:
            post_filters.append(f"equalizer=f=4000:t=q:w=1.2:g={eq_gains[3]:.2f}")
        if abs(eq_gains[4]) >= 0.1:
            post_filters.append(f"treble=g={eq_gains[4]:.2f}:f=12000:w=0.7")

    if post_filters:
        filter_parts.append(f"[mixed]{','.join(post_filters)}[outa]")
        out_label = "[outa]"
    else:
        out_label = "[mixed]"

    out_fmt = str(payload.output_format or "mp3").lower()
    sr = int(payload.sample_rate or 48000)
    if sr not in (44100, 48000, 96000):
        sr = 48000
    if out_fmt == "flac":
        ext = "flac"
        media_type = "audio/flac"
    elif out_fmt in ("wav", "wav24"):
        ext = "wav"
        media_type = "audio/wav"
    else:
        ext = "mp3"
        media_type = "audio/mpeg"
    tmp_out = tempfile.NamedTemporaryFile(delete=False, suffix=f".{ext}", dir=str(TEMP_DIR))
    tmp_out_path = Path(tmp_out.name)
    tmp_out.close()

    cmd.extend(["-filter_complex", ";".join(filter_parts), "-map", out_label, "-ar", str(sr)])
    if out_fmt == "mp3":
        cmd.extend(["-codec:a", "libmp3lame", "-b:a", "320k"])
    elif out_fmt == "wav24":
        cmd.extend(["-codec:a", "pcm_s24le"])
    elif out_fmt == "flac":
        cmd.extend(["-codec:a", "flac", "-compression_level", "5"])
    else:
        cmd.extend(["-codec:a", "pcm_s16le"])
    cmd.append(str(tmp_out_path))

    proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", check=False)
    if proc.returncode != 0 or not tmp_out_path.is_file():
        _remove_file_quiet(tmp_out_path)
        raise HTTPException(status_code=500, detail=f"Erro ao exportar mix: {proc.stderr[-300:]}")

    display_name = _get_stem_display_name(folder_path, payload.folder)
    download_name = f"{sanitize_filename(display_name, max_length=75)}_mix.{ext}"
    _track_event_async("export_mix", {"format": ext})
    if payload.save_to_disk:
        dest_dir = get_downloads_dir()
        dest_dir.mkdir(parents=True, exist_ok=True)
        final_path = dest_dir / download_name
        shutil.move(str(tmp_out_path), str(final_path))
        _invalidate_library_cache()
        _reveal_in_explorer(final_path)
        return {
            "ok": True,
            "saved_path": str(final_path),
            "filename": final_path.name,
            "folder": str(dest_dir),
        }
    return FileResponse(
        tmp_out_path,
        media_type=media_type,
        filename=download_name,
        background=BackgroundTask(_remove_file_quiet, tmp_out_path),
    )


@app.post("/api/mixer/export-stems", response_model=None)
def api_mixer_export_stems(payload: MixerExportRequest):
    """Render each active non-muted track individually with clips/fades/EQ/volume into a ZIP."""
    try:
        folder_path = safe_resolve(STEMS_DIR, payload.folder)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not folder_path.is_dir():
        raise HTTPException(status_code=404, detail="Pasta de faixas não encontrada.")

    ffmpeg_path = shutil.which("ffmpeg")
    if not ffmpeg_path:
        raise HTTPException(status_code=500, detail="FFmpeg não encontrado no sistema.")

    active_tracks = [t for t in payload.tracks if not t.muted and float(t.volume) > 0.001]
    if not active_tracks:
        raise HTTPException(status_code=400, detail="Nenhuma faixa ativa para exportar.")

    out_fmt = str(payload.output_format or "wav24").lower()
    sr = int(payload.sample_rate or 48000)
    if sr not in (44100, 48000, 96000):
        sr = 48000
    ext = "flac" if out_fmt == "flac" else ("mp3" if out_fmt == "mp3" else "wav")
    codec_args = (
        ["-codec:a", "libmp3lame", "-b:a", "320k"] if out_fmt == "mp3"
        else (["-codec:a", "pcm_s24le"] if out_fmt == "wav24"
              else (["-codec:a", "flac", "-compression_level", "5"] if out_fmt == "flac"
                    else ["-codec:a", "pcm_s16le"]))
    )

    temp_files: list[Path] = []
    rendered: list[tuple[str, Path]] = []
    for idx, tr in enumerate(active_tracks):
        try:
            track_path = safe_resolve(folder_path, tr.filename)
        except ValueError:
            continue
        if not track_path.is_file():
            continue

        base_vol = max(0.0, min(2.0, float(tr.volume)))
        clip_list: list[dict] = []
        if tr.clips and isinstance(tr.clips, list):
            for c in tr.clips[:64]:
                if not isinstance(c, dict) or c.get("muted"):
                    continue
                try:
                    c_gain = max(0.0, min(2.0, float(c.get("gain", 1.0))))
                except (TypeError, ValueError):
                    c_gain = 1.0
                if c_gain <= 0.001:
                    continue
                try:
                    c_off = max(0.0, min(600.0, float(c.get("offset", 0.0) or 0.0)))
                except (TypeError, ValueError):
                    c_off = 0.0
                try:
                    c_ts = max(0.0, min(3600.0, float(c.get("trim_start", 0.0) or 0.0)))
                except (TypeError, ValueError):
                    c_ts = 0.0
                raw_te = c.get("trim_end")
                try:
                    c_te = float(raw_te) if raw_te is not None else None
                except (TypeError, ValueError):
                    c_te = None
                try:
                    c_fi = max(0.0, min(60.0, float(c.get("fade_in", 0.0) or 0.0)))
                except (TypeError, ValueError):
                    c_fi = 0.0
                try:
                    c_fo = max(0.0, min(60.0, float(c.get("fade_out", 0.0) or 0.0)))
                except (TypeError, ValueError):
                    c_fo = 0.0
                clip_list.append({"offset": c_off, "trim_start": c_ts, "trim_end": c_te, "gain": c_gain, "fade_in": c_fi, "fade_out": c_fo})
        if not clip_list:
            clip_list.append({
                "offset": max(0.0, min(600.0, float(tr.offset or 0.0))),
                "trim_start": max(0.0, min(3600.0, float(tr.trim_start or 0.0))),
                "trim_end": float(tr.trim_end) if tr.trim_end is not None else None,
                "gain": 1.0,
                "fade_in": 0.0,
                "fade_out": 0.0,
            })

        eq_filters: list[str] = []
        if tr.eq and len(tr.eq) == 3:
            eq_l, eq_m, eq_h = (max(-12.0, min(12.0, float(v))) for v in tr.eq)
            if abs(eq_l) >= 0.1:
                eq_filters.append(f"bass=g={eq_l:.2f}:f=100:w=0.7")
            if abs(eq_m) >= 0.1:
                eq_filters.append(f"equalizer=f=1000:t=q:w=1.0:g={eq_m:.2f}")
            if abs(eq_h) >= 0.1:
                eq_filters.append(f"treble=g={eq_h:.2f}:f=6000:w=0.7")

        cmd: list[str] = [ffmpeg_path, "-y", "-hide_banner", "-loglevel", "error"]
        filter_parts: list[str] = []
        labels: list[str] = []
        for ci, clip in enumerate(clip_list):
            cmd.extend(["-i", str(track_path)])
            vol = max(0.0, min(2.0, base_vol * clip["gain"]))
            t_chain: list[str] = []
            t_start = clip["trim_start"]
            t_end = clip["trim_end"]
            if t_end is not None and t_end > t_start + 0.05:
                t_chain.append(f"atrim=start={t_start:.4f}:end={t_end:.4f},asetpts=PTS-STARTPTS")
            elif t_start > 0.005:
                t_chain.append(f"atrim=start={t_start:.4f},asetpts=PTS-STARTPTS")
            if clip["fade_in"] > 0.005:
                t_chain.append(f"afade=t=in:st=0:d={clip['fade_in']:.4f}")
            if clip["fade_out"] > 0.005:
                clip_dur = (t_end - t_start) if (t_end is not None and t_end > t_start + 0.05) else 0.0
                if clip_dur <= 0.0:
                    try:
                        import soundfile as _sf  # type: ignore
                        clip_dur = max(0.0, float(_sf.info(str(track_path)).duration) - t_start)
                    except Exception:
                        clip_dur = 0.0
                if clip_dur > clip["fade_out"] + 0.01:
                    t_chain.append(f"afade=t=out:st={clip_dur - clip['fade_out']:.4f}:d={clip['fade_out']:.4f}")
            t_chain.append(f"volume={vol:.4f}")
            if eq_filters:
                t_chain.extend(eq_filters)
            if clip["offset"] > 0.005:
                d_ms = int(round(clip["offset"] * 1000))
                t_chain.append(f"adelay={d_ms}|{d_ms}")
            filter_parts.append(f"[{ci}:a]{','.join(t_chain)}[c{ci}]")
            labels.append(f"[c{ci}]")

        if len(labels) == 1:
            out_label = labels[0]
        else:
            filter_parts.append(f"{''.join(labels)}amix=inputs={len(labels)}:normalize=0:dropout_transition=0[stout]")
            out_label = "[stout]"

        tmp_stem = tempfile.NamedTemporaryFile(delete=False, suffix=f".{ext}", dir=str(TEMP_DIR))
        tmp_stem_path = Path(tmp_stem.name)
        tmp_stem.close()
        temp_files.append(tmp_stem_path)
        cmd.extend(["-filter_complex", ";".join(filter_parts), "-map", out_label, "-ar", str(sr), *codec_args, str(tmp_stem_path)])
        proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", check=False)
        if proc.returncode == 0 and tmp_stem_path.is_file():
            stem_slug = sanitize_filename(Path(tr.filename).stem, max_length=60) or f"track_{idx + 1}"
            rendered.append((f"{idx + 1:02d}_{stem_slug}.{ext}", tmp_stem_path))

    if not rendered:
        _cleanup_paths(temp_files)
        raise HTTPException(status_code=500, detail="Falha ao renderizar os stems.")

    tmp_zip = tempfile.NamedTemporaryFile(delete=False, suffix=".zip", dir=str(TEMP_DIR))
    tmp_zip_path = Path(tmp_zip.name)
    tmp_zip.close()
    temp_files.append(tmp_zip_path)
    with zipfile.ZipFile(tmp_zip_path, mode="w", compression=zipfile.ZIP_DEFLATED, compresslevel=5) as zf:
        for arc, src_p in rendered:
            zf.write(src_p, arcname=arc)

    display_name = _get_stem_display_name(folder_path, payload.folder)
    zip_name = f"{sanitize_filename(display_name, max_length=68)}_stems_{out_fmt}.zip"
    return FileResponse(
        tmp_zip_path,
        media_type="application/zip",
        filename=zip_name,
        background=BackgroundTask(_cleanup_paths, temp_files),
    )


def _probe_audio_duration(audio_path: Path, ffmpeg_path: str | None) -> float:
    """Return audio duration in seconds via ffprobe or ffmpeg stderr, defaulting to 180.0."""
    import re

    ffprobe_cmd = None
    if ffmpeg_path:
        cand = Path(ffmpeg_path).with_name("ffprobe.exe" if sys.platform == "win32" else "ffprobe")
        if cand.is_file():
            ffprobe_cmd = str(cand)
    if not ffprobe_cmd:
        ffprobe_cmd = shutil.which("ffprobe")

    if ffprobe_cmd:
        try:
            res = subprocess.run(
                [ffprobe_cmd, "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", str(audio_path)],
                capture_output=True,
                text=True,
                timeout=10,
                check=False,
            )
            val = float((res.stdout or "").strip())
            if val > 0.1:
                return val
        except Exception:
            pass

    if ffmpeg_path:
        try:
            res = subprocess.run(
                [ffmpeg_path, "-i", str(audio_path)],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=10,
                check=False,
            )
            m = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", res.stderr or "")
            if m:
                val = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))
                if val > 0.1:
                    return val
        except Exception:
            pass
    return 180.0


def _rpp_escape(text: str) -> str:
    return str(text or "").replace("\\", "/").replace('"', "'").replace("\r", " ").replace("\n", " ").strip()


def _sanitize_markers(raw_markers: list | None) -> list[dict]:
    if not isinstance(raw_markers, list):
        return []
    out: list[dict] = []
    for m in raw_markers[:100]:
        if not isinstance(m, dict):
            continue
        try:
            t_val = max(0.0, round(float(m.get("time", 0.0)), 3))
        except (TypeError, ValueError):
            continue
        name = str(m.get("name") or "Marcador").strip()[:60] or "Marcador"
        mk_id = str(m.get("id") or f"mk_{uuid.uuid4().hex[:6]}").strip()[:32]
        color = str(m.get("color") or "").strip()[:24]
        out.append({"id": mk_id, "time": t_val, "name": name, "color": color})
    out.sort(key=lambda x: x["time"])
    return out


def _resolve_rpp_audio_path(raw_file: str, base_dir: Path | None) -> Path | None:
    cleaned = str(raw_file or "").strip().strip('"').strip("'").replace("\\", "/")
    if not cleaned:
        return None
    filename = Path(cleaned).name
    if base_dir and base_dir.is_dir():
        candidates = [
            base_dir / cleaned,
            base_dir / "Audio" / filename,
            base_dir / "Media" / filename,
            base_dir / filename,
        ]
        for cand in candidates:
            try:
                if cand.is_file():
                    return cand.resolve()
            except Exception:
                pass
        # Shallow case-insensitive search (max depth 2)
        fn_lower = filename.lower()
        for root_dir in (base_dir,):
            for child in root_dir.iterdir():
                if child.is_file() and child.name.lower() == fn_lower:
                    return child.resolve()
                if child.is_dir():
                    for sub in child.iterdir():
                        if sub.is_file() and sub.name.lower() == fn_lower:
                            return sub.resolve()
                        if sub.is_dir():
                            for sub2 in sub.iterdir():
                                if sub2.is_file() and sub2.name.lower() == fn_lower:
                                    return sub2.resolve()
    p = Path(raw_file.strip().strip('"').strip("'"))
    if p.is_absolute() and p.is_file():
        return p.resolve()
    return None


def _parse_rpp_tokens(line: str) -> list[str]:
    import shlex

    try:
        return shlex.split(line, posix=True)
    except ValueError:
        return re.findall(r'"[^"]*"|\S+', line)


def _parse_reaper_rpp(rpp_text: str, base_dir: Path | None = None) -> dict:
    """Parse a REAPER .RPP project file extracting tempo, master volume, markers, tracks and audio sources."""
    bpm = 120.0
    master_vol = 1.0
    raw_markers: list[dict] = []
    seen_markers: set[tuple[float, str]] = set()
    tracks: list[dict] = []

    stack: list[str] = []
    cur_track: dict | None = None

    for raw_line in (rpp_text or "").splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("<"):
            tag = line[1:].split()[0].upper()
            stack.append(tag)
            if tag == "TRACK" and len(stack) == 2:
                cur_track = {
                    "label": f"Track {len(tracks) + 1}",
                    "volume": 0.5,
                    "pan": 0.0,
                    "muted": False,
                    "solo": False,
                    "source_file": None,
                    "raw_file": "",
                    "empty": True,
                }
            continue
        if line == ">":
            if stack:
                closed = stack.pop()
                if closed == "TRACK" and len(stack) == 1 and cur_track is not None:
                    tracks.append(cur_track)
                    cur_track = None
            continue

        tokens = _parse_rpp_tokens(line)
        if not tokens:
            continue
        cmd = tokens[0].upper()
        depth = len(stack)

        if depth == 1 and stack[0] == "REAPER_PROJECT":
            if cmd == "TEMPO" and len(tokens) >= 2:
                try:
                    bpm = max(20.0, min(320.0, float(tokens[1])))
                except ValueError:
                    pass
            elif cmd == "MASTER_VOLUME" and len(tokens) >= 2:
                try:
                    master_vol = max(0.0, min(1.0, float(tokens[1])))
                except ValueError:
                    pass
            elif cmd == "MARKER" and len(tokens) >= 3:
                try:
                    m_time = max(0.0, round(float(tokens[2]), 3))
                except ValueError:
                    continue
                m_name = (tokens[3] if len(tokens) >= 4 else f"Marcador {tokens[1]}").strip('"').strip()
                if not m_name:
                    continue
                key = (m_time, m_name.lower())
                if key in seen_markers:
                    continue
                seen_markers.add(key)
                raw_markers.append({"id": f"mk_{uuid.uuid4().hex[:6]}", "time": m_time, "name": m_name, "color": ""})
        elif cur_track is not None:
            if depth == 2 and stack[-1] == "TRACK":
                if cmd == "NAME" and len(tokens) >= 2:
                    nm = tokens[1].strip('"').strip()
                    if nm:
                        cur_track["label"] = nm[:80]
                elif cmd == "VOLPAN" and len(tokens) >= 3:
                    try:
                        cur_track["volume"] = max(0.0, min(1.0, float(tokens[1])))
                        cur_track["pan"] = max(-1.0, min(1.0, float(tokens[2])))
                    except ValueError:
                        pass
                elif cmd == "MUTESOLO" and len(tokens) >= 3:
                    cur_track["muted"] = tokens[1] != "0"
                    cur_track["solo"] = tokens[2] != "0"
            elif cmd == "FILE" and "SOURCE" in stack and cur_track["source_file"] is None and len(tokens) >= 2:
                raw_f = " ".join(tokens[1:]).strip().strip('"')
                if raw_f and not cur_track["raw_file"]:
                    cur_track["raw_file"] = raw_f
                    resolved = _resolve_rpp_audio_path(raw_f, base_dir)
                    if resolved is not None:
                        cur_track["source_file"] = resolved
                        cur_track["empty"] = False

    return {
        "bpm": bpm,
        "master": master_vol,
        "markers": _sanitize_markers(raw_markers),
        "tracks": tracks,
    }


def _prepare_track_audio_file(src_path: Path, dest_dir: Path, preferred_stem: str) -> Path:
    dest_dir.mkdir(parents=True, exist_ok=True)
    base = sanitize_filename(preferred_stem or src_path.stem, max_length=65)
    ext = src_path.suffix.lower()
    direct_exts = {".mp3", ".wav", ".m4a", ".ogg"}
    ffmpeg_path = get_ffmpeg_path()

    out_ext = ext if (ext in direct_exts or not ffmpeg_path) else ".mp3"
    candidate = dest_dir / f"{base}{out_ext}"
    counter = 2
    while candidate.exists():
        candidate = dest_dir / f"{base}_{counter}{out_ext}"
        counter += 1

    if ext in direct_exts or not ffmpeg_path:
        shutil.copy2(str(src_path), str(candidate))
        return candidate

    cmd = [
        ffmpeg_path, "-y", "-i", str(src_path),
        "-codec:a", "libmp3lame", "-b:a", "320k", "-ac", "2", "-ar", "44100",
        str(candidate),
    ]
    proc = subprocess.run(cmd, capture_output=True, check=False)
    if proc.returncode == 0 and candidate.is_file() and candidate.stat().st_size > 0:
        return candidate
    fallback = dest_dir / f"{base}{ext}"
    if fallback.exists():
        fallback = dest_dir / f"{base}_{uuid.uuid4().hex[:4]}{ext}"
    shutil.copy2(str(src_path), str(fallback))
    return fallback


def _import_daw_project_from_dir(source_dir: Path, rpp_file: Path | None, project_title: str) -> dict:
    import time

    title = (project_title or (rpp_file.stem if rpp_file else source_dir.name) or "Projeto DAW").strip()[:120]
    base_folder = sanitize_filename(title, max_length=70)
    folder_name = base_folder
    dest_dir = STEMS_DIR / folder_name
    if dest_dir.exists():
        folder_name = f"{base_folder}__{uuid.uuid4().hex[:4]}"
        dest_dir = STEMS_DIR / folder_name
    dest_dir.mkdir(parents=True, exist_ok=True)

    stems: list[dict] = []
    daw_tracks: list[dict] = []
    markers: list[dict] = []
    master_vol = 1.0
    bpm = 120.0
    is_rpp = rpp_file is not None and rpp_file.is_file()

    try:
        if is_rpp and rpp_file is not None:
            parsed = _parse_reaper_rpp(rpp_file.read_text(encoding="utf-8", errors="replace"), rpp_file.parent)
            bpm = float(parsed.get("bpm") or 120.0)
            master_vol = float(parsed.get("master") or 1.0)
            markers = parsed.get("markers") or []
            for idx, tr in enumerate(parsed.get("tracks") or [], start=1):
                label = str(tr.get("label") or f"Track {idx}").strip()[:80]
                key_slug = _storage_safe_slug(label, 24) or f"track_{idx}"
                tr_key = f"{key_slug}_{idx}" if any(s["key"] == key_slug for s in stems) else key_slug
                src_p = tr.get("source_file")
                if isinstance(src_p, Path) and src_p.is_file():
                    out_p = _prepare_track_audio_file(src_p, dest_dir, label)
                    stems.append({
                        "key": tr_key,
                        "label": label,
                        "filename": out_p.name,
                        "size_bytes": out_p.stat().st_size,
                        "empty": False,
                    })
                    daw_tracks.append({
                        "key": tr_key,
                        "label": label,
                        "filename": out_p.name,
                        "volume": float(tr.get("volume", 0.5)),
                        "pan": float(tr.get("pan", 0.0)),
                        "muted": bool(tr.get("muted", False)),
                        "solo": bool(tr.get("solo", False)),
                        "eq": [0, 0, 0],
                        "empty": False,
                    })
                else:
                    stems.append({
                        "key": tr_key,
                        "label": label,
                        "filename": "",
                        "size_bytes": 0,
                        "empty": True,
                    })
                    daw_tracks.append({
                        "key": tr_key,
                        "label": label,
                        "filename": "",
                        "volume": float(tr.get("volume", 0.5)),
                        "pan": float(tr.get("pan", 0.0)),
                        "muted": bool(tr.get("muted", False)),
                        "solo": bool(tr.get("solo", False)),
                        "eq": [0, 0, 0],
                        "empty": True,
                    })
        else:
            search_dirs = [source_dir]
            audio_sub = source_dir / "Audio"
            if audio_sub.is_dir():
                search_dirs.append(audio_sub)
            found_files: list[Path] = []
            seen_names: set[Path] = set()
            for d in search_dirs:
                for p in sorted(d.iterdir()):
                    if p.is_file() and p.suffix.lower() in ALLOWED_AUDIO_EXTENSIONS and p.resolve() not in seen_names:
                        seen_names.add(p.resolve())
                        found_files.append(p)
            for idx, src_p in enumerate(found_files, start=1):
                label = src_p.stem[:80]
                key_slug = _storage_safe_slug(label, 24) or f"track_{idx}"
                tr_key = f"{key_slug}_{idx}" if any(s["key"] == key_slug for s in stems) else key_slug
                out_p = _prepare_track_audio_file(src_p, dest_dir, label)
                stems.append({
                    "key": tr_key,
                    "label": label,
                    "filename": out_p.name,
                    "size_bytes": out_p.stat().st_size,
                    "empty": False,
                })
                daw_tracks.append({
                    "key": tr_key,
                    "label": label,
                    "filename": out_p.name,
                    "volume": 0.5,
                    "pan": 0.0,
                    "muted": False,
                    "solo": False,
                    "eq": [0, 0, 0],
                    "empty": False,
                })

        if not stems:
            shutil.rmtree(dest_dir, ignore_errors=True)
            raise HTTPException(
                status_code=400,
                detail="Nenhuma track ou arquivo de áudio encontrado no projeto selecionado.",
            )

        if bpm and 20.0 <= bpm <= 320.0:
            (dest_dir / ".bpm.json").write_text(json.dumps({"bpm": round(bpm, 2)}, indent=2), encoding="utf-8")

        daw_state = {
            "master": master_vol,
            "speed": 1.0,
            "pitch": 0,
            "eq_enabled": True,
            "eq_gains": [0, 0, 0, 0, 0],
            "loopA": None,
            "loopB": None,
            "key_info": None,
            "markers": markers,
            "tracks": daw_tracks,
        }
        has_wav = any(s["filename"].lower().endswith(".wav") for s in stems if s["filename"])
        meta = {
            "folder": folder_name,
            "full_path": str(dest_dir.resolve()),
            "source_name": title,
            "mode": "daw_project",
            "mode_label": "Projeto REAPER (.RPP)" if is_rpp else "Projeto DAW",
            "format": "wav" if has_wav else "mp3",
            "created_at": time.time(),
            "stems": stems,
            "markers": markers,
            "daw_state": daw_state,
        }
        (dest_dir / "daw_state.json").write_text(json.dumps(daw_state, ensure_ascii=False, indent=2), encoding="utf-8")
        (dest_dir / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
        _invalidate_library_cache()
        _track_event_async("import_daw", {"type": "rpp" if is_rpp else "audio_folder", "tracks": len(stems)})
        return {"ok": True, "stems": meta}
    except HTTPException:
        raise
    except Exception as exc:
        shutil.rmtree(dest_dir, ignore_errors=True)
        raise HTTPException(status_code=500, detail=f"Erro ao importar projeto DAW: {exc}") from exc


def _extract_zip_safely(zip_path: Path, dest_dir: Path, max_files: int = 200, max_total_bytes: int = 524288000) -> None:
    dest_resolved = dest_dir.resolve()
    total_bytes = 0
    file_count = 0
    with zipfile.ZipFile(zip_path, "r") as zf:
        for member in zf.infolist():
            if member.is_dir():
                continue
            file_count += 1
            if file_count > max_files:
                raise HTTPException(status_code=400, detail="Arquivo ZIP contém arquivos demais (limite de segurança).")
            total_bytes += max(0, int(member.file_size or 0))
            if total_bytes > max_total_bytes:
                raise HTTPException(status_code=400, detail="Arquivo ZIP excede o limite de segurança ao descompactar.")
            rel = member.filename.replace("\\", "/").lstrip("/")
            parts = Path(rel).parts
            if not parts or ".." in parts or ":" in parts[0]:
                continue
            target = (dest_dir / Path(*parts)).resolve()
            if not target.is_relative_to(dest_resolved):
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            with zf.open(member) as src_f, target.open("wb") as dst_f:
                shutil.copyfileobj(src_f, dst_f)


def _find_first_rpp(root_dir: Path) -> Path | None:
    for p in sorted(root_dir.rglob("*.rpp")):
        if len(p.relative_to(root_dir).parts) <= 3:
            return p
    return None


@app.post("/api/daw/import-local")
def api_daw_import_local() -> dict:
    """Open a native Windows file picker to import a .RPP project or .ZIP DAW package."""
    ps_script = (
        "Add-Type -AssemblyName System.Windows.Forms; "
        "$d = New-Object System.Windows.Forms.OpenFileDialog; "
        "$d.Title = 'Abrir projeto do REAPER (.RPP) ou pacote ZIP no Musique'; "
        "$d.Filter = 'Projetos REAPER e ZIP (*.rpp;*.zip)|*.rpp;*.zip|Projeto REAPER (*.rpp)|*.rpp|Pacote ZIP (*.zip)|*.zip'; "
        "if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.FileName }"
    )
    try:
        proc = subprocess.run(
            ["powershell.exe", "-NoProfile", "-STA", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=180,
            check=False,
        )
        chosen_raw = (proc.stdout or "").strip()
        if not chosen_raw:
            return {"cancelled": True}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Não foi possível abrir o seletor de arquivos: {exc}") from exc

    chosen = Path(chosen_raw)
    if not chosen.is_file():
        raise HTTPException(status_code=404, detail="Arquivo selecionado não encontrado.")

    ext = chosen.suffix.lower()
    if ext == ".rpp":
        return _import_daw_project_from_dir(chosen.parent, chosen, chosen.stem)
    if ext == ".zip":
        tmp_dir = TEMP_DIR / f"dawimp_{uuid.uuid4().hex[:8]}"
        tmp_dir.mkdir(parents=True, exist_ok=True)
        try:
            _extract_zip_safely(chosen, tmp_dir)
            rpp = _find_first_rpp(tmp_dir)
            return _import_daw_project_from_dir(rpp.parent if rpp else tmp_dir, rpp, rpp.stem if rpp else chosen.stem)
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)
    raise HTTPException(status_code=400, detail="Selecione um arquivo .rpp ou .zip.")


@app.post("/api/daw/import-upload")
async def api_daw_import_upload(
    files: list[UploadFile] = File(...),
    title: str = Form(""),
) -> dict:
    if not files:
        raise HTTPException(status_code=400, detail="Nenhum arquivo enviado.")
    tmp_dir = TEMP_DIR / f"dawup_{uuid.uuid4().hex[:8]}"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    try:
        saved_paths: list[Path] = []
        for uf in files:
            safe_name = Path(uf.filename or "arquivo").name
            if not safe_name or safe_name.startswith(".."):
                continue
            dst = tmp_dir / safe_name
            data = await uf.read()
            dst.write_bytes(data)
            saved_paths.append(dst)

        if len(saved_paths) == 1 and saved_paths[0].suffix.lower() == ".zip":
            ext_dir = tmp_dir / "extracted"
            ext_dir.mkdir(parents=True, exist_ok=True)
            _extract_zip_safely(saved_paths[0], ext_dir)
            rpp = _find_first_rpp(ext_dir)
            proj_title = title.strip() or (rpp.stem if rpp else saved_paths[0].stem)
            return _import_daw_project_from_dir(rpp.parent if rpp else ext_dir, rpp, proj_title)

        rpp = _find_first_rpp(tmp_dir)
        proj_title = title.strip() or (rpp.stem if rpp else (saved_paths[0].stem if saved_paths else "Projeto DAW"))
        return _import_daw_project_from_dir(tmp_dir, rpp, proj_title)
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


DAW_SCHEMA_VERSION = 2


def _migrate_daw_meta(meta: dict) -> dict:
    """Non-destructive in-memory migration of legacy DAW session metadata to schema v2."""
    if not isinstance(meta, dict):
        return {}
    meta.setdefault("schema_version", DAW_SCHEMA_VERSION)
    try:
        ver = int(meta.get("schema_version") or 1)
    except (TypeError, ValueError):
        ver = 1
    if ver < DAW_SCHEMA_VERSION:
        meta["schema_version"] = DAW_SCHEMA_VERSION
    ds = meta.get("daw_state")
    if isinstance(ds, dict):
        if not isinstance(ds.get("buses"), dict):
            ds["buses"] = {
                "bus_a": {"label": "AUX A • Reverb", "volume": 0.65, "muted": False, "kind": "reverb"},
                "bus_b": {"label": "AUX B • Delay", "volume": 0.55, "muted": False, "kind": "delay"},
            }
        tracks = ds.get("tracks")
        if isinstance(tracks, list):
            for tr in tracks:
                if isinstance(tr, dict):
                    if not isinstance(tr.get("sends"), dict):
                        tr["sends"] = {"bus_a": 0.0, "bus_b": 0.0}
    return meta


def _read_stem_meta_or_404(folder_path: Path) -> dict:
    meta_path = folder_path / "meta.json"
    if not meta_path.is_file():
        raise HTTPException(status_code=404, detail="meta.json da sessão não encontrado.")
    try:
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        if not isinstance(meta, dict):
            raise ValueError("Formato inválido")
        return _migrate_daw_meta(meta)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao ler sessão: {exc}") from exc


def _write_stem_meta_and_state(folder_path: Path, meta: dict) -> None:
    import time

    meta["folder"] = folder_path.name
    meta["full_path"] = str(folder_path.resolve())
    meta["schema_version"] = DAW_SCHEMA_VERSION
    meta["saved_at"] = time.time()
    meta_path = folder_path / "meta.json"
    if meta_path.is_file():
        try:
            shutil.copy2(str(meta_path), str(folder_path / "meta.backup.json"))
        except Exception:
            pass
    if isinstance(meta.get("daw_state"), dict):
        (folder_path / "daw_state.json").write_text(
            json.dumps(meta["daw_state"], ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    _invalidate_library_cache()


@app.post("/api/daw/state")
def api_daw_save_state(payload: DawStateSaveRequest) -> dict:
    try:
        folder_path = safe_resolve(STEMS_DIR, payload.folder)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not folder_path.is_dir():
        raise HTTPException(status_code=404, detail="Pasta da sessão não encontrada.")

    meta = _read_stem_meta_or_404(folder_path)
    daw_state = dict(payload.daw_state or {})
    if payload.markers is not None:
        sanitized_mk = _sanitize_markers(payload.markers)
        meta["markers"] = sanitized_mk
        daw_state["markers"] = sanitized_mk
    elif "markers" in daw_state:
        sanitized_mk = _sanitize_markers(daw_state.get("markers"))
        meta["markers"] = sanitized_mk
        daw_state["markers"] = sanitized_mk

    if payload.stems is not None:
        cleaned_stems: list[dict] = []
        total_sz = 0
        for s in payload.stems:
            if not isinstance(s, dict):
                continue
            raw_kind = str(s.get("kind") or "").strip().lower()
            fn = str(s.get("filename") or "").strip()
            key = str(s.get("key") or f"tr_{uuid.uuid4().hex[:6]}").strip()
            label = str(s.get("label") or key.capitalize()).strip()[:80]
            try:
                offset_val = max(0.0, min(600.0, round(float(s.get("offset") or 0.0), 3)))
            except (TypeError, ValueError):
                offset_val = 0.0
            vsti_path_val = str(s.get("vsti_path") or s.get("vstiPath") or "").strip()[:400]
            vst_state_key_val = str(s.get("vst_state_key") or s.get("vstStateKey") or "").strip()[:64]
            if raw_kind in ("midi", "drums"):
                entry: dict = {
                    "key": key,
                    "label": label,
                    "filename": "",
                    "size_bytes": 0,
                    "empty": False,
                    "kind": raw_kind,
                    "offset": offset_val,
                    "bars": max(1, min(128, int(s.get("bars") or 1))),
                    "loop_reps": max(1, min(32, int(s.get("loop_reps") or 1))),
                }
                if vsti_path_val:
                    entry["vsti_path"] = vsti_path_val
                if vst_state_key_val:
                    entry["vst_state_key"] = vst_state_key_val
                if raw_kind == "midi":
                    entry["instrument"] = str(s.get("instrument") or "piano")[:32]
                    entry["octave"] = max(1, min(6, int(s.get("octave") or 4)))
                    raw_notes = s.get("notes")
                    cleaned_notes: list = []
                    if isinstance(raw_notes, list):
                        for idx_n, n in enumerate(raw_notes[:4000]):
                            if isinstance(n, dict):
                                try:
                                    n_midi = max(0, min(127, int(n.get("midi", 60))))
                                    n_start = max(0.0, min(512.0, round(float(n.get("start", 0.0)), 4)))
                                    n_dur = max(0.0625, min(64.0, round(float(n.get("duration", 0.25)), 4)))
                                    n_vel = max(0.05, min(1.0, round(float(n.get("velocity", 0.85)), 3)))
                                    n_id = str(n.get("id") or f"n{idx_n}_{uuid.uuid4().hex[:6]}")[:24]
                                    cleaned_notes.append({
                                        "id": n_id,
                                        "midi": n_midi,
                                        "start": n_start,
                                        "duration": n_dur,
                                        "velocity": n_vel,
                                    })
                                except (TypeError, ValueError):
                                    continue
                            elif isinstance(n, str) and ":" in n:
                                parts = n.split(":", 1)
                                try:
                                    n_midi = max(0, min(127, int(parts[0])))
                                    n_step = max(0, min(2048, int(parts[1])))
                                    cleaned_notes.append({
                                        "id": f"lg_{n_midi}_{n_step}",
                                        "midi": n_midi,
                                        "start": round(n_step * 0.25, 4),
                                        "duration": 0.25,
                                        "velocity": 0.85,
                                    })
                                except (TypeError, ValueError):
                                    continue
                    entry["notes"] = cleaned_notes
                else:
                    entry["swing"] = max(0.0, min(0.5, float(s.get("swing") or 0.0)))
                    raw_pat = s.get("pattern")
                    entry["pattern"] = raw_pat if isinstance(raw_pat, dict) else {}
                cleaned_stems.append(entry)
                continue
            is_empty = raw_kind == "empty" or bool(s.get("empty")) or not fn
            if is_empty:
                entry_empty: dict = {
                    "key": key,
                    "label": label,
                    "filename": "",
                    "size_bytes": 0,
                    "empty": True,
                    "kind": "empty",
                    "offset": offset_val,
                }
                if vsti_path_val:
                    entry_empty["vsti_path"] = vsti_path_val
                if vst_state_key_val:
                    entry_empty["vst_state_key"] = vst_state_key_val
                cleaned_stems.append(entry_empty)
            else:
                sf = safe_resolve(folder_path, fn)
                if sf.is_file():
                    sz = sf.stat().st_size
                    total_sz += sz
                    try:
                        ts_val = max(0.0, min(3600.0, round(float(s.get("trim_start") or 0.0), 3)))
                    except (TypeError, ValueError):
                        ts_val = 0.0
                    raw_te = s.get("trim_end")
                    te_val: float | None = None
                    if raw_te is not None:
                        try:
                            cand_te = round(float(raw_te), 3)
                            if cand_te > ts_val + 0.05:
                                te_val = min(3600.0, cand_te)
                        except (TypeError, ValueError):
                            te_val = None
                    raw_clips = s.get("clips")
                    cleaned_clips: list[dict] = []
                    if isinstance(raw_clips, list):
                        for ci, cl in enumerate(raw_clips[:64]):
                            if not isinstance(cl, dict):
                                continue
                            try:
                                c_off = max(0.0, min(600.0, round(float(cl.get("offset") or 0.0), 3)))
                            except (TypeError, ValueError):
                                c_off = 0.0
                            try:
                                c_ts = max(0.0, min(3600.0, round(float(cl.get("trim_start") or 0.0), 3)))
                            except (TypeError, ValueError):
                                c_ts = 0.0
                            c_raw_te = cl.get("trim_end")
                            c_te: float | None = None
                            if c_raw_te is not None:
                                try:
                                    cand = round(float(c_raw_te), 3)
                                    if cand > c_ts + 0.05:
                                        c_te = min(3600.0, cand)
                                except (TypeError, ValueError):
                                    c_te = None
                            try:
                                c_gain = max(0.0, min(2.0, round(float(cl.get("gain", 1.0)), 3)))
                            except (TypeError, ValueError):
                                c_gain = 1.0
                            try:
                                c_fi = max(0.0, min(60.0, round(float(cl.get("fade_in") or 0.0), 3)))
                            except (TypeError, ValueError):
                                c_fi = 0.0
                            try:
                                c_fo = max(0.0, min(60.0, round(float(cl.get("fade_out") or 0.0), 3)))
                            except (TypeError, ValueError):
                                c_fo = 0.0
                            c_id = str(cl.get("id") or f"c{ci}_{uuid.uuid4().hex[:6]}")[:32]
                            cleaned_clips.append({
                                "id": c_id,
                                "offset": c_off,
                                "trim_start": c_ts,
                                "trim_end": c_te,
                                "gain": c_gain,
                                "fade_in": c_fi,
                                "fade_out": c_fo,
                                "muted": bool(cl.get("muted", False)),
                            })
                    entry_audio = {
                        "key": key,
                        "label": label,
                        "filename": sf.name,
                        "size_bytes": sz,
                        "empty": False,
                        "kind": "audio",
                        "offset": offset_val,
                        "trim_start": ts_val,
                        "trim_end": te_val,
                    }
                    if vsti_path_val:
                        entry_audio["vsti_path"] = vsti_path_val
                    if vst_state_key_val:
                        entry_audio["vst_state_key"] = vst_state_key_val
                    if cleaned_clips:
                        entry_audio["clips"] = cleaned_clips
                    cleaned_stems.append(entry_audio)
        meta["stems"] = cleaned_stems
        meta["total_size_bytes"] = total_sz

    meta["daw_state"] = daw_state
    _write_stem_meta_and_state(folder_path, meta)
    return {"ok": True, "stems": meta}


@app.post("/api/daw/project/save-as")
def api_daw_save_as(payload: DawSaveAsRequest) -> dict:
    """Duplicate the current DAW session folder under a new name (Save As)."""
    try:
        src_dir = safe_resolve(STEMS_DIR, payload.folder)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not src_dir.is_dir():
        raise HTTPException(status_code=404, detail="Sessão de origem não encontrada.")

    clean_name = (payload.new_name or "").strip()[:80]
    if not clean_name:
        raise HTTPException(status_code=400, detail="Informe um nome válido para a nova sessão.")

    base_slug = sanitize_filename(clean_name, max_length=64) or "Projeto_Copia"
    dst_name = base_slug
    dst_dir = STEMS_DIR / dst_name
    suffix = 2
    while dst_dir.exists():
        dst_name = f"{base_slug}_{suffix}"
        dst_dir = STEMS_DIR / dst_name
        suffix += 1

    try:
        shutil.copytree(str(src_dir), str(dst_dir))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao copiar sessão: {exc}") from exc

    meta = _read_stem_meta_or_404(dst_dir)
    meta["source_name"] = clean_name
    if payload.markers is not None:
        sanitized_mk = _sanitize_markers(payload.markers)
        meta["markers"] = sanitized_mk
    if isinstance(payload.daw_state, dict):
        meta["daw_state"] = dict(payload.daw_state)
        if payload.markers is not None:
            meta["daw_state"]["markers"] = meta["markers"]
    if isinstance(payload.stems, list):
        meta["stems"] = [s for s in payload.stems if isinstance(s, dict)]
    _write_stem_meta_and_state(dst_dir, meta)
    return {"ok": True, "folder": dst_name, "stems": meta}


_audio_hw_cache: list[str] | None = None


def _scan_asio_drivers() -> list[str]:
    """Read installed Windows ASIO drivers from the registry (safe no-op on non-Windows)."""
    if sys.platform != "win32":
        return []
    found: list[str] = []
    seen: set[str] = set()
    try:
        import winreg

        for reg_path in (r"SOFTWARE\ASIO", r"SOFTWARE\WOW6432Node\ASIO"):
            try:
                with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, reg_path) as key:
                    i = 0
                    while True:
                        try:
                            name = winreg.EnumKey(key, i).strip()
                            i += 1
                            if name and name.lower() not in seen:
                                seen.add(name.lower())
                                found.append(name)
                        except OSError:
                            break
            except OSError:
                pass
    except Exception:
        pass
    found.sort(key=str.lower)
    return found


def _scan_audio_hardware_devices() -> list[str]:
    global _audio_hw_cache
    if _audio_hw_cache is not None:
        return list(_audio_hw_cache)
    devices: list[str] = []
    seen: set[str] = set()
    try:
        import sounddevice as sd  # type: ignore

        for d in sd.query_devices():
            nm = str(d.get("name") or "").strip()
            if nm and nm.lower() not in seen:
                seen.add(nm.lower())
                devices.append(nm)
    except Exception:
        pass
    if not devices and sys.platform == "win32":
        try:
            proc = subprocess.run(
                ["powershell.exe", "-NoProfile", "-Command", "Get-CimInstance Win32_SoundDevice | Select-Object -ExpandProperty Name"],
                capture_output=True,
                text=True,
                timeout=5,
                check=False,
            )
            for line in (proc.stdout or "").splitlines():
                nm = line.strip()
                if nm and nm.lower() not in seen:
                    seen.add(nm.lower())
                    devices.append(nm)
        except Exception:
            pass
    _audio_hw_cache = devices[:40]
    return list(_audio_hw_cache)


@app.get("/api/audio/devices")
def api_audio_devices(refresh: bool = False) -> dict:
    global _audio_hw_cache
    if refresh:
        _audio_hw_cache = None
    s = get_settings()
    return {
        "ok": True,
        "drivers": ["WASAPI", "ASIO", "DirectSound"],
        "asio_drivers": _scan_asio_drivers(),
        "hardware_devices": _scan_audio_hardware_devices(),
        "settings": {
            "audio_driver": s.get("audio_driver", "WASAPI"),
            "asio_driver": s.get("asio_driver", ""),
            "audio_input": s.get("audio_input", ""),
            "audio_output": s.get("audio_output", ""),
            "sample_rate": int(s.get("sample_rate") or 48000),
            "buffer_size": int(s.get("buffer_size") or 256),
        },
    }


@app.post("/api/audio/settings")
def api_audio_settings(payload: AudioSettingsRequest) -> dict:
    updates = {k: v for k, v in payload.dict().items() if v is not None}
    s = save_settings(updates)
    return {
        "ok": True,
        "settings": {
            "audio_driver": s.get("audio_driver", "WASAPI"),
            "asio_driver": s.get("asio_driver", ""),
            "audio_input": s.get("audio_input", ""),
            "audio_output": s.get("audio_output", ""),
            "sample_rate": int(s.get("sample_rate") or 48000),
            "buffer_size": int(s.get("buffer_size") or 256),
        },
    }


@app.post("/api/daw/project/create")
def api_daw_create_project(payload: DawCreateProjectRequest) -> dict:
    """Create a fresh empty DAW project folder with empty tracks ready for recording/FX/VST3."""
    import time

    raw_name = (payload.name or "Novo Projeto").strip()[:80] or "Novo Projeto"
    bpm = max(40, min(240, int(payload.bpm or 120)))
    track_count = max(1, min(12, int(payload.tracks or 4)))
    time_sig = payload.time_sig if payload.time_sig in ("4/4", "3/4", "6/8", "5/4") else "4/4"
    sample_rate = int(payload.sample_rate or 48000)
    if sample_rate not in (44100, 48000, 96000):
        sample_rate = 48000
    key_root = max(0, min(11, int(payload.key_root or 0)))
    scale = payload.scale if payload.scale in ("major", "minor", "pentatonic_minor", "pentatonic_major", "dorian", "blues", "harmonic_minor") else "major"
    project_config = {
        "time_sig": time_sig,
        "sample_rate": sample_rate,
        "master_format": "wav24",
        "key_root": key_root,
        "scale": scale,
        "count_in_bars": 0,
    }

    base_slug = sanitize_filename(raw_name, max_length=64) or "Novo_Projeto"
    folder_name = base_slug
    folder_path = STEMS_DIR / folder_name
    suffix = 2
    while folder_path.exists():
        folder_name = f"{base_slug}_{suffix}"
        folder_path = STEMS_DIR / folder_name
        suffix += 1
    folder_path.mkdir(parents=True, exist_ok=True)

    stems_list = [
        {
            "key": f"track_{i}",
            "label": f"Track {i}",
            "filename": "",
            "size_bytes": 0,
            "empty": True,
            "offset": 0.0,
        }
        for i in range(1, track_count + 1)
    ]
    meta = {
        "folder": folder_name,
        "source_name": raw_name,
        "mode": "daw_project",
        "format": "wav",
        "bpm": bpm,
        "created_at": time.time(),
        "stems": stems_list,
        "total_size_bytes": 0,
        "markers": [],
        "project_config": project_config,
        "daw_state": {
            "master": 1.0,
            "speed": 1.0,
            "pitch": 0,
            "eq_enabled": True,
            "eq_gains": [0, 0, 0, 0, 0],
            "markers": [],
            "tracks": [],
            "project_config": project_config,
        },
    }
    _write_stem_meta_and_state(folder_path, meta)
    return {"ok": True, "folder": folder_name, "stems": meta}


def _default_vst3_dirs() -> list[Path]:
    """Return existing Windows standard VST3 directories plus user-configured paths."""
    candidates: list[Path] = []
    if sys.platform == "win32":
        for env_var in ("CommonProgramFiles", "CommonProgramFiles(x86)"):
            val = os.environ.get(env_var)
            if val:
                candidates.append(Path(val) / "VST3")
        local_app = os.environ.get("LOCALAPPDATA")
        if local_app:
            candidates.append(Path(local_app) / "Programs" / "Common" / "VST3")
    for raw in (get_settings().get("vst3_dirs") or []):
        s = str(raw or "").strip()
        if s:
            candidates.append(Path(s))

    result: list[Path] = []
    seen: set[str] = set()
    for p in candidates:
        try:
            if not p.exists() or not p.is_dir():
                continue
            rp = p.resolve()
            key = str(rp).lower()
            if key not in seen:
                seen.add(key)
                result.append(rp)
        except Exception:
            pass
    return result


def _is_allowed_vst3_path(p: Path) -> bool:
    try:
        if not p.exists() or p.suffix.lower() != ".vst3":
            return False
        rp = p.resolve()
        ap = Path(os.path.abspath(os.path.normpath(str(p))))
        for base in _default_vst3_dirs():
            if rp.is_relative_to(base) or ap.is_relative_to(base):
                return True
        with _vst_meta_lock:
            scan_cache = _load_json_dict(_vst_scan_cache_file())
        if str(rp).lower() in scan_cache:
            return True
        return False
    except Exception:
        return False


def _ensure_pedalboard_site_packages() -> None:
    try:
        py_exe = Path(get_python_executable())
        candidates = [
            py_exe.parent.parent / "Lib" / "site-packages",
            BASE_DIR / ".venv" / "Lib" / "site-packages",
        ]
        for sp in candidates:
            if sp.is_dir():
                sp_str = str(sp.resolve())
                if sp_str not in sys.path:
                    sys.path.append(sp_str)
    except Exception:
        pass


def _pedalboard_status() -> tuple[bool, str | None]:
    import importlib

    try:
        import pedalboard  # type: ignore

        return True, str(getattr(pedalboard, "__version__", "ok"))
    except Exception:
        try:
            importlib.invalidate_caches()
            _ensure_pedalboard_site_packages()
            import pedalboard  # type: ignore

            return True, str(getattr(pedalboard, "__version__", "ok"))
        except Exception:
            return False, None


def _detect_vst3_arch(p: Path) -> str:
    """Detect PE binary architecture (x64 / x86) for a .vst3 file or bundle folder."""
    import struct

    candidates: list[Path] = []
    if p.is_file():
        candidates = [p]
    elif p.is_dir():
        x64_dir = p / "Contents" / "x86_64-win"
        x86_dir = p / "Contents" / "x86-win"
        if x64_dir.is_dir():
            candidates.extend(sorted(x64_dir.glob("*.vst3")))
        if not candidates and x86_dir.is_dir():
            candidates.extend(sorted(x86_dir.glob("*.vst3")))
        if not candidates:
            candidates = list(p.rglob("*.vst3"))[:4]
    for c in candidates:
        if not c.is_file():
            continue
        try:
            with c.open("rb") as f:
                data = f.read(4096)
            if data[:2] != b"MZ" or len(data) < 0x40:
                continue
            pe_off = struct.unpack_from("<I", data, 0x3C)[0]
            if pe_off + 6 <= len(data) and data[pe_off:pe_off + 4] == b"PE\0\0":
                mach = struct.unpack_from("<H", data, pe_off + 4)[0]
                if mach == 0x8664:
                    return "x64"
                if mach == 0x014C:
                    return "x86"
        except Exception:
            pass
    return "unknown"


_vst_meta_lock = threading.Lock()
_vst_scan_lock = threading.Lock()
_vst_bg_scan_running = False


def _vst_scan_cache_file() -> Path:
    return TEMP_DIR / "vst_scan_cache.json"


def _vst_quarantine_file() -> Path:
    return TEMP_DIR / "vst_quarantine.json"


def _load_json_dict(path: Path) -> dict:
    try:
        if path.is_file():
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
    except Exception:
        pass
    return {}


def _save_json_dict(path: Path, data: dict) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass


def _quarantine_key(p: Path) -> str:
    try:
        return str(p.resolve()).lower()
    except Exception:
        return str(p).lower()


def _path_mtime_ns(p: Path) -> int:
    try:
        st = p.stat()
        mtime = int(st.st_mtime_ns)
        if p.is_dir():
            x64_dir = p / "Contents" / "x86_64-win"
            if x64_dir.is_dir():
                for cand in x64_dir.glob("*.vst3"):
                    try:
                        mtime = max(mtime, int(cand.stat().st_mtime_ns))
                    except Exception:
                        pass
        return mtime
    except Exception:
        return 0


def _record_vst_quarantine(p: Path, error: str, exit_code: int | None = None) -> None:
    key = _quarantine_key(p)
    mtime_ns = _path_mtime_ns(p)
    with _vst_meta_lock:
        q = _load_json_dict(_vst_quarantine_file())
        q[key] = {
            "path": str(p.resolve()) if p.exists() else str(p),
            "mtime_ns": mtime_ns,
            "error": str(error)[:400],
            "exit_code": exit_code,
            "timestamp": time.time(),
        }
        _save_json_dict(_vst_quarantine_file(), q)


def _clear_vst_quarantine(p: Path | None = None) -> None:
    with _vst_meta_lock:
        qf = _vst_quarantine_file()
        if p is None:
            _save_json_dict(qf, {})
            return
        q = _load_json_dict(qf)
        key = _quarantine_key(p)
        if key in q:
            q.pop(key, None)
            _save_json_dict(qf, q)


def _get_quarantine_entry(p: Path, mtime_ns: int | None = None, q_map: dict | None = None) -> dict | None:
    key = _quarantine_key(p)
    if q_map is None:
        with _vst_meta_lock:
            q_map = _load_json_dict(_vst_quarantine_file())
    entry = q_map.get(key)
    if not isinstance(entry, dict):
        return None
    # Auto-ignore legacy false-positive timeout entries (no native crash exit code)
    if entry.get("exit_code") is None and "timed out" in str(entry.get("error") or "").lower():
        return None
    cur_mtime = _path_mtime_ns(p) if mtime_ns is None else mtime_ns
    rec_mtime = int(entry.get("mtime_ns") or 0)
    if rec_mtime and cur_mtime and rec_mtime != cur_mtime:
        return None
    return entry


def _raise_if_quarantined(p: Path) -> None:
    entry = _get_quarantine_entry(p)
    if entry is not None:
        err = str(entry.get("error") or "Plugin VST3 em quarentena por falha anterior.")
        raise VstQuarantinedError(
            detail=f"Plugin em quarentena ({p.stem}): {err} Use 'Tentar Novamente' no Gerenciador VST3 para reavaliar.",
            path=str(p.resolve()) if p.exists() else str(p),
        )


def _walk_vst3_paths() -> list[tuple[str, Path, Path]]:
    """Discover .vst3 files/bundles across standard + user dirs, safely following symlinks."""
    discovered: list[tuple[str, Path, Path]] = []
    seen_plugins: set[str] = set()
    for base in _default_vst3_dirs():
        visited_dirs: set[str] = {os.path.realpath(str(base)).lower()}
        stack: list[Path] = [base]
        while stack:
            cur = stack.pop()
            try:
                with os.scandir(cur) as it:
                    for entry in it:
                        try:
                            ep = Path(entry.path)
                            if ep.suffix.lower() == ".vst3":
                                rp = Path(os.path.realpath(str(ep)))
                                key = str(rp).lower()
                                if key not in seen_plugins:
                                    seen_plugins.add(key)
                                    discovered.append((ep.stem, rp, base))
                                # Never recurse inside .vst3 bundle directories
                                continue
                            if entry.is_dir(follow_symlinks=True):
                                real_sub = os.path.realpath(entry.path)
                                real_key = real_sub.lower()
                                if real_key not in visited_dirs:
                                    visited_dirs.add(real_key)
                                    stack.append(Path(real_sub))
                        except Exception:
                            pass
            except Exception:
                pass
    return discovered


def _build_plugin_entries_from_probe(
    stem: str,
    rp: Path,
    base: Path,
    arch: str,
    sub_plugins: list[dict],
    default_status: str = "ok",
    default_warning: str = "",
) -> list[dict]:
    out: list[dict] = []
    items = sub_plugins or [{"name": stem, "plugin_name": stem, "is_instrument": False, "is_effect": True, "kind": "unknown"}]
    multi = len(items) > 1
    for sub in items:
        p_name = str(sub.get("plugin_name") or sub.get("name") or stem)
        disp_name = p_name if multi else stem
        is_inst = bool(sub.get("is_instrument", False))
        is_fx = bool(sub.get("is_effect", True))
        kind = str(sub.get("kind") or ("hybrid" if is_inst and is_fx else "instrument" if is_inst else "effect" if is_fx else "unknown"))
        out.append({
            "name": disp_name,
            "plugin_name": p_name,
            "path": str(rp),
            "folder": str(base),
            "arch": arch,
            "kind": kind,
            "is_instrument": is_inst,
            "is_effect": is_fx,
            "status": str(sub.get("status") or default_status),
            "warning": str(sub.get("warning") if sub.get("warning") is not None else default_warning),
        })
    return out


def _scan_vst3_plugins(force_refresh: bool = False) -> list[dict]:
    with _vst_scan_lock:
        discovered = _walk_vst3_paths()
        host_ok, _ = _pedalboard_status()
        if force_refresh:
            _clear_vst_quarantine(None)

        with _vst_meta_lock:
            scan_cache = {} if force_refresh else _load_json_dict(_vst_scan_cache_file())
            q_map = _load_json_dict(_vst_quarantine_file())

        plugins: list[dict] = []
        cache_dirty = bool(force_refresh)

        for stem, rp, base in discovered:
            rp_key = str(rp).lower()
            mtime_ns = _path_mtime_ns(rp)
            arch = _detect_vst3_arch(rp)

            q_entry = None if force_refresh else _get_quarantine_entry(rp, mtime_ns, q_map)
            if q_entry is not None:
                plugins.append({
                    "name": stem,
                    "plugin_name": stem,
                    "path": str(rp),
                    "folder": str(base),
                    "arch": arch,
                    "kind": "unknown",
                    "is_instrument": False,
                    "is_effect": False,
                    "status": "quarantined",
                    "warning": str(q_entry.get("error") or "Plugin em quarentena após falha nativa."),
                })
                continue

            if arch == "x86":
                plugins.append({
                    "name": stem,
                    "plugin_name": stem,
                    "path": str(rp),
                    "folder": str(base),
                    "arch": "x86",
                    "kind": "unknown",
                    "is_instrument": False,
                    "is_effect": False,
                    "status": "incompatible_x86",
                    "warning": "Plugin 32-bit (x86) incompatível com o host 64-bit.",
                })
                continue

            cached_rec = scan_cache.get(rp_key)
            if (
                not force_refresh
                and isinstance(cached_rec, dict)
                and int(cached_rec.get("mtime_ns") or 0) == mtime_ns
                and isinstance(cached_rec.get("sub_plugins"), list)
            ):
                plugins.extend(_build_plugin_entries_from_probe(
                    stem,
                    rp,
                    base,
                    arch,
                    cached_rec["sub_plugins"],
                    default_status=str(cached_rec.get("status") or "ok"),
                    default_warning=str(cached_rec.get("warning") or ""),
                ))
                continue

            if not host_ok:
                plugins.append({
                    "name": stem,
                    "plugin_name": stem,
                    "path": str(rp),
                    "folder": str(base),
                    "arch": arch,
                    "kind": "unknown",
                    "is_instrument": False,
                    "is_effect": False,
                    "status": "ok",
                    "warning": "",
                })
                continue

            try:
                probe_res = _run_vst_worker("probe", {"path": str(rp)}, timeout=20)
                sub_plugins = probe_res.get("sub_plugins") or [{
                    "name": str(probe_res.get("name") or stem),
                    "plugin_name": str(probe_res.get("plugin_name") or stem),
                    "is_instrument": bool(probe_res.get("is_instrument", False)),
                    "is_effect": bool(probe_res.get("is_effect", True)),
                    "kind": str(probe_res.get("kind") or "unknown"),
                }]
                scan_cache[rp_key] = {
                    "path": str(rp),
                    "mtime_ns": mtime_ns,
                    "arch": arch,
                    "status": "ok",
                    "warning": "",
                    "sub_plugins": sub_plugins,
                }
                cache_dirty = True
                plugins.extend(_build_plugin_entries_from_probe(stem, rp, base, arch, sub_plugins))
            except VstQuarantinedError as exc:
                plugins.append({
                    "name": stem,
                    "plugin_name": stem,
                    "path": str(rp),
                    "folder": str(base),
                    "arch": arch,
                    "kind": "unknown",
                    "is_instrument": False,
                    "is_effect": False,
                    "status": "quarantined",
                    "warning": exc.detail,
                })
            except Exception as exc:
                err_detail = str(getattr(exc, "detail", exc))
                warn_sub = [{
                    "name": stem,
                    "plugin_name": stem,
                    "is_instrument": False,
                    "is_effect": False,
                    "kind": "unknown",
                    "status": "warning",
                    "warning": err_detail,
                }]
                scan_cache[rp_key] = {
                    "path": str(rp),
                    "mtime_ns": mtime_ns,
                    "arch": arch,
                    "status": "warning",
                    "warning": err_detail,
                    "sub_plugins": warn_sub,
                }
                cache_dirty = True
                plugins.extend(_build_plugin_entries_from_probe(
                    stem, rp, base, arch, warn_sub, default_status="warning", default_warning=err_detail,
                ))

        if cache_dirty:
            with _vst_meta_lock:
                _save_json_dict(_vst_scan_cache_file(), scan_cache)

        status_rank = {"ok": 0, "warning": 1, "quarantined": 2, "incompatible_x86": 3}
        plugins.sort(key=lambda x: (
            status_rank.get(str(x.get("status") or "ok"), 1),
            0 if x.get("arch") == "x64" else 1 if x.get("arch") == "unknown" else 2,
            x["name"].lower(),
        ))
        return plugins


def _trigger_bg_vst_scan() -> None:
    global _vst_bg_scan_running
    if _vst_bg_scan_running:
        return
    _vst_bg_scan_running = True

    def _run() -> None:
        global _vst_bg_scan_running
        try:
            _scan_vst3_plugins(force_refresh=False)
        except Exception:
            pass
        finally:
            _vst_bg_scan_running = False

    threading.Thread(target=_run, daemon=True, name="musique-vst-scan").start()


def _invalidate_stem_peak_cache(track_path: Path) -> None:
    cache_file = track_path.parent / f".peaks_{track_path.stem}.json"
    if cache_file.exists():
        try:
            cache_file.unlink(missing_ok=True)
        except Exception:
            pass


@app.get("/api/daw/vst/status")
def api_daw_vst_status() -> dict:
    host_ok, host_ver = _pedalboard_status()
    dirs = _default_vst3_dirs()
    with _vst_meta_lock:
        scan_cache = _load_json_dict(_vst_scan_cache_file())
        q_map = _load_json_dict(_vst_quarantine_file())
    if scan_cache:
        plugins_count = sum(len(v.get("sub_plugins") or [1]) for v in scan_cache.values() if isinstance(v, dict))
    else:
        plugins_count = len(_walk_vst3_paths())
        if host_ok and plugins_count > 0:
            _trigger_bg_vst_scan()
    return {
        "ok": True,
        "host_installed": host_ok,
        "host_version": host_ver,
        "vst3_dirs": [str(d) for d in dirs],
        "plugins_count": plugins_count,
        "quarantined_count": len(q_map),
        "cached": bool(scan_cache),
    }


@app.get("/api/daw/vst/scan")
def api_daw_vst_scan(refresh: bool = False) -> dict:
    host_ok, host_ver = _pedalboard_status()
    dirs = _default_vst3_dirs()
    plugins = _scan_vst3_plugins(force_refresh=refresh)
    return {
        "ok": True,
        "host_installed": host_ok,
        "host_version": host_ver,
        "vst3_dirs": [str(d) for d in dirs],
        "plugins": plugins,
    }


@app.get("/api/daw/vst/diagnostics")
def api_daw_vst_diagnostics() -> dict:
    """Return full diagnostic snapshot of VST3 host, license, failed/x86 plugins and RT engine."""
    import platform as _plat
    import struct as _struct

    host_ok, host_ver = _pedalboard_status()
    dirs = _default_vst3_dirs()
    with _vst_meta_lock:
        scan_cache = _load_json_dict(_vst_scan_cache_file())
        q_map = _load_json_dict(_vst_quarantine_file())

    failed: list[dict] = []
    seen_failed: set[str] = set()
    for k, entry in q_map.items():
        if not isinstance(entry, dict):
            continue
        if entry.get("exit_code") is None and "timed out" in str(entry.get("error") or "").lower():
            continue
        failed.append({
            "path": entry.get("path", k),
            "name": Path(str(entry.get("path") or k)).stem,
            "reason": "crash",
            "exit_code": entry.get("exit_code"),
            "error": entry.get("error", ""),
        })
        seen_failed.add(k)
    for k, rec in scan_cache.items():
        if not isinstance(rec, dict) or k in seen_failed:
            continue
        if str(rec.get("status") or "ok") in ("warning", "quarantined", "incompatible_x86"):
            failed.append({
                "path": rec.get("path", k),
                "name": Path(str(rec.get("path") or k)).stem,
                "reason": rec.get("status"),
                "exit_code": None,
                "error": rec.get("warning", ""),
            })

    rt_st = api_rt_status()
    return {
        "ok": True,
        "platform": _plat.platform(),
        "arch": _plat.machine(),
        "bits": _struct.calcsize("P") * 8,
        "host_installed": host_ok,
        "host_version": host_ver,
        "license": "pedalboard GPL-3.0 • sounddevice MIT • FastAPI MIT",
        "supported_formats": ["VST3 (64-bit x64)"],
        "vst3_dirs": [str(d) for d in dirs],
        "cached_count": len(scan_cache),
        "failed_plugins": failed,
        "rt_status": rt_st,
    }


@app.post("/api/daw/vst/clear-quarantine")
def api_daw_vst_clear_quarantine() -> dict:
    _clear_vst_quarantine(None)
    return {"ok": True}


@app.post("/api/daw/vst/retry")
def api_daw_vst_retry(payload: dict) -> dict:
    host_ok, _ = _pedalboard_status()
    if not host_ok:
        raise HTTPException(status_code=400, detail="Host VST3 não instalado.")
    p = Path(str(payload.get("path") or "").strip())
    if not _is_allowed_vst3_path(p):
        raise HTTPException(status_code=400, detail="Caminho VST3 inválido ou fora das pastas permitidas.")
    rp = Path(os.path.realpath(str(p)))
    rp_key = str(rp).lower()
    _clear_vst_quarantine(rp)
    with _vst_meta_lock:
        scan_cache = _load_json_dict(_vst_scan_cache_file())
        scan_cache.pop(rp_key, None)
        _save_json_dict(_vst_scan_cache_file(), scan_cache)

    arch = _detect_vst3_arch(rp)
    if arch == "x86":
        return {
            "ok": True,
            "plugin": {
                "name": rp.stem,
                "plugin_name": rp.stem,
                "path": str(rp),
                "folder": str(rp.parent),
                "arch": "x86",
                "kind": "unknown",
                "is_instrument": False,
                "is_effect": False,
                "status": "incompatible_x86",
                "warning": "Plugin 32-bit (x86) incompatível com o host 64-bit.",
            },
        }

    probe_res = _run_vst_worker("probe", {"path": str(rp)}, timeout=25)
    sub_plugins = probe_res.get("sub_plugins") or [{
        "name": str(probe_res.get("name") or rp.stem),
        "plugin_name": str(probe_res.get("plugin_name") or rp.stem),
        "is_instrument": bool(probe_res.get("is_instrument", False)),
        "is_effect": bool(probe_res.get("is_effect", True)),
        "kind": str(probe_res.get("kind") or "unknown"),
    }]
    mtime_ns = _path_mtime_ns(rp)
    with _vst_meta_lock:
        scan_cache = _load_json_dict(_vst_scan_cache_file())
        scan_cache[rp_key] = {
            "path": str(rp),
            "mtime_ns": mtime_ns,
            "arch": arch,
            "sub_plugins": sub_plugins,
        }
        _save_json_dict(_vst_scan_cache_file(), scan_cache)
    entries = _build_plugin_entries_from_probe(rp.stem, rp, rp.parent, arch, sub_plugins)
    return {"ok": True, "plugin": entries[0], "plugins": entries}


@app.post("/api/daw/vst/pick-folder")
def api_daw_vst_pick_folder() -> dict:
    ps_script = (
        "Add-Type -AssemblyName System.Windows.Forms; "
        "$d = New-Object System.Windows.Forms.FolderBrowserDialog; "
        "$d.Description = 'Escolha uma pasta contendo plugins VST3'; "
        "if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }"
    )
    try:
        proc = subprocess.run(
            ["powershell.exe", "-NoProfile", "-STA", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=120,
            check=False,
        )
        chosen = (proc.stdout or "").strip()
        if chosen:
            cur_dirs = list(get_settings().get("vst3_dirs") or [])
            cur_dirs.append(chosen)
            save_settings({"vst3_dirs": cur_dirs})
        return {
            "ok": True,
            "cancelled": not bool(chosen),
            "vst3_dirs": [str(d) for d in _default_vst3_dirs()],
            "plugins": _scan_vst3_plugins(),
        }
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Não foi possível abrir o seletor: {exc}") from exc


@app.get("/api/daw/vst/free-catalog")
def api_daw_vst_free_catalog() -> dict:
    """Curated list of 100% legal, free/open-source VST3 plugins from official sources."""
    return {
        "ok": True,
        "plugins": [
            {
                "name": "Vital",
                "category": "Sintetizador Wavetable",
                "license": "Free Tier / GPLv3",
                "description": "Sintetizador wavetable poderoso com modulação visual e ótimo som para pop, eletrônico e trap.",
                "url": "https://vital.audio/",
            },
            {
                "name": "Surge XT",
                "category": "Sintetizador Híbrido",
                "license": "GPLv3 Open Source",
                "description": "Sintetizador profissional gratuito com mais de 2.000 presets e efeitos integrados.",
                "url": "https://surge-synthesizer.github.io/",
            },
            {
                "name": "Valhalla Supermassive",
                "category": "Reverb & Delay",
                "license": "Freeware Oficial",
                "description": "Reverbs e delays gigantes para vocais, guitarras ambiente e pads.",
                "url": "https://valhalladsp.com/shop/reverb/valhalla-supermassive/",
            },
            {
                "name": "TDR Nova",
                "category": "EQ Dinâmico",
                "license": "Freeware Oficial",
                "description": "Equalizador paramétrico dinâmico de nível de estúdio para mix e master.",
                "url": "https://www.tokyodawn.net/tdr-nova/",
            },
            {
                "name": "Xfer OTT",
                "category": "Compressor Multibanda",
                "license": "Freeware Oficial",
                "description": "O famoso compressor up/down multibanda para dar presença e peso imediato.",
                "url": "https://xferrecords.com/freeware",
            },
            {
                "name": "Dragonfly Reverb",
                "category": "Hall / Room / Plate Reverb",
                "license": "GPLv3 Open Source",
                "description": "Pacote completo de reverbs acústicos leves e realistas para voz e bateria.",
                "url": "https://michaelwillis.github.io/dragonfly-reverb/",
            },
            {
                "name": "Spitfire LABS",
                "category": "Instrumentos Acústicos",
                "license": "Freeware Oficial",
                "description": "Pianos, cordas, guitarras e texturas gravadas por músicos reais.",
                "url": "https://labs.spitfireaudio.com/",
            },
            {
                "name": "ChowTapeModel",
                "category": "Saturação de Fita",
                "license": "GPLv3 Open Source",
                "description": "Emulação física de gravador de fita analógico para calor e textura.",
                "url": "https://chowdsp.com/products.html",
            },
        ],
    }


@app.post("/api/daw/vst/install-host")
def api_daw_vst_install_host() -> dict:
    job = job_manager.create_job("vst_install")
    job_manager.update(job.id, status="downloading", progress=5.0, message="Preparando instalação do Host VST3 (pedalboard)...")

    def _worker() -> None:
        try:
            import importlib

            job_manager.update(job.id, status="downloading", progress=20.0, message="Baixando e instalando pedalboard...")
            run_kwargs: dict = {
                "capture_output": True,
                "text": True,
                "timeout": 300,
                "check": False,
            }
            if sys.platform == "win32":
                run_kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
            py_exe = get_python_executable()
            proc = subprocess.run(
                [py_exe, "-m", "pip", "install", "--upgrade", "--prefer-binary", "--no-input", "pedalboard"],
                **run_kwargs,
            )
            if proc.returncode != 0:
                tail = (proc.stderr or proc.stdout or "").strip()[-320:]
                job_manager.update(job.id, status="error", progress=0.0, message=f"Falha ao instalar pedalboard: {tail}")
                return
            importlib.invalidate_caches()
            _ensure_pedalboard_site_packages()
            ok, ver = _pedalboard_status()
            if not ok:
                # Double-check inside the target venv python itself
                chk = subprocess.run(
                    [py_exe, "-c", "import pedalboard; print(getattr(pedalboard, '__version__', 'ok'))"],
                    **run_kwargs,
                )
                if chk.returncode == 0 and (chk.stdout or "").strip():
                    ver = (chk.stdout or "").strip().splitlines()[-1]
                    job_manager.update(
                        job.id,
                        status="done",
                        progress=100.0,
                        message=f"Host VST3 instalado (pedalboard {ver}). Reinicie o Musique se não ativar imediatamente.",
                        result={"vst_host_installed": True, "host_version": ver},
                    )
                    return
                tail_chk = (chk.stderr or chk.stdout or "").strip()[-240:]
                job_manager.update(job.id, status="error", progress=0.0, message=f"Instalado mas falha ao importar pedalboard: {tail_chk}")
                return
            job_manager.update(
                job.id,
                status="done",
                progress=100.0,
                message=f"Host VST3 pronto (pedalboard {ver})! Você já pode abrir plugins .vst3.",
                result={"vst_host_installed": True, "host_version": ver},
            )
        except Exception as exc:
            job_manager.update(job.id, status="error", progress=0.0, message=f"Erro ao instalar Host VST3: {exc}")

    threading.Thread(target=_worker, daemon=True).start()
    return {"job_id": job.id}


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


def _sanitize_track_key(track_key: str | None) -> str:
    clean = re.sub(r"[^A-Za-z0-9_-]", "_", str(track_key or "").strip())
    return clean[:48].strip("_")


def _vst_state_file(plugin_path: Path, track_key: str = "", folder: str = "") -> Path:
    digest = hashlib.sha1(str(plugin_path.resolve()).lower().encode("utf-8")).hexdigest()[:16]
    legacy_dir = TEMP_DIR / "vst_states"
    legacy_dir.mkdir(parents=True, exist_ok=True)
    clean_tk = _sanitize_track_key(track_key)
    st_dir = legacy_dir
    if folder:
        try:
            fp = safe_resolve(STEMS_DIR, folder)
            if fp.is_dir():
                st_dir = fp / ".vst_states"
                st_dir.mkdir(parents=True, exist_ok=True)
        except Exception:
            st_dir = legacy_dir

    fname = f"{digest}_{clean_tk}.vststate" if clean_tk else f"{digest}.vststate"
    target = st_dir / fname
    if not target.is_file():
        # Fallback migration from legacy global temp dir (per-track or global)
        for cand in (legacy_dir / fname, legacy_dir / f"{digest}.vststate"):
            if cand != target and cand.is_file():
                try:
                    shutil.copy2(cand, target)
                    break
                except Exception:
                    return cand
    return target


def _invalidate_vst_caches(plugin_path: Path, state_file: Path | None = None) -> None:
    rp_str = str(plugin_path.resolve())
    for k in [k for k in _vst_inspect_cache if k[0] == rp_str]:
        _vst_inspect_cache.pop(k, None)
    for k in [k for k in _vst_preview_cache if k[0] == rp_str]:
        _vst_preview_cache.pop(k, None)
    if _vst_daemon_proc is not None and _vst_daemon_proc.poll() is None:
        try:
            _call_vst_daemon(
                {
                    "action": "invalidate",
                    "path": rp_str,
                    "state_file": str(state_file) if state_file else "",
                },
                timeout=3.0,
            )
        except Exception:
            pass


def _run_vst_worker(action: str, req: dict, timeout: int = 45) -> dict:
    """Execute a VST3 operation in an isolated child process (main thread GUI & crash sandbox)."""
    req_path_str = str(req.get("path") or "").strip()
    if req_path_str and action != "probe":
        _raise_if_quarantined(Path(req_path_str))

    tmp_id = uuid.uuid4().hex[:10]
    req_file = TEMP_DIR / f"vst_req_{tmp_id}.json"
    resp_file = TEMP_DIR / f"vst_resp_{tmp_id}.json"
    TEMP_DIR.mkdir(parents=True, exist_ok=True)
    try:
        req_file.write_text(json.dumps(req, ensure_ascii=False), encoding="utf-8")
        run_kwargs: dict = {
            "cwd": str(BASE_DIR),
            "stdin": subprocess.DEVNULL,
            "capture_output": True,
            "text": True,
            "encoding": "utf-8",
            "errors": "replace",
            "timeout": timeout,
            "check": False,
        }
        if sys.platform == "win32":
            run_kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        proc = subprocess.run(
            [get_python_executable(), "-m", "backend.vst_worker", action, str(req_file), str(resp_file)],
            **run_kwargs,
        )
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(
            status_code=504,
            detail="O plugin VST3 demorou demais para responder.",
        ) from exc
    finally:
        if req_file.exists():
            try:
                req_file.unlink(missing_ok=True)
            except Exception:
                pass

    resp_data: dict | None = None
    if resp_file.is_file():
        try:
            resp_data = json.loads(resp_file.read_text(encoding="utf-8"))
        except Exception:
            resp_data = None
        try:
            resp_file.unlink(missing_ok=True)
        except Exception:
            pass

    if resp_data and resp_data.get("ok"):
        if action == "open-editor" and req_path_str:
            sf_val = Path(req["state_file"]) if req.get("state_file") else None
            _invalidate_vst_caches(Path(req_path_str), sf_val)
        return resp_data
    if resp_data and not resp_data.get("ok"):
        sc = int(resp_data.get("status_code") or 500)
        err_msg = str(resp_data.get("error") or "Erro ao executar plugin VST3.")
        raise HTTPException(status_code=sc, detail=err_msg)
    rc = proc.returncode
    detail = f"O plugin VST3 fechou inesperadamente (código {rc}). O Musique protegeu sua sessão e continuou aberto!"
    if req_path_str:
        p_obj = Path(req_path_str)
        _record_vst_quarantine(p_obj, detail, exit_code=rc)
        raise VstQuarantinedError(detail=detail, path=str(p_obj.resolve()) if p_obj.exists() else req_path_str)
    raise HTTPException(status_code=500, detail=detail)


_rt_proc: subprocess.Popen | None = None
_rt_port: int | None = None
_rt_lock = threading.Lock()


def _rt_port_file_path() -> Path:
    return TEMP_DIR / "musique_rt_engine.port"


def _reset_rt_engine_state() -> None:
    global _rt_proc, _rt_port
    _rt_proc = None
    _rt_port = None
    try:
        _rt_port_file_path().unlink(missing_ok=True)
    except Exception:
        pass


def _cleanup_vst_subprocesses() -> None:
    global _rt_proc, _rt_port, _vst_daemon_proc
    import urllib.request

    proc = _rt_proc
    port = _rt_port
    if proc is not None and proc.poll() is None:
        if port:
            try:
                req = urllib.request.Request(
                    f"http://127.0.0.1:{port}/quit",
                    data=b"{}",
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=1.5):
                    pass
                proc.wait(timeout=1.5)
            except Exception:
                pass
        if proc.poll() is None:
            try:
                proc.terminate()
                proc.wait(timeout=1.0)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass
    _reset_rt_engine_state()

    dproc = _vst_daemon_proc
    _vst_daemon_proc = None
    if dproc is not None and dproc.poll() is None:
        try:
            if dproc.stdin:
                dproc.stdin.close()
        except Exception:
            pass
        try:
            dproc.terminate()
            dproc.wait(timeout=1.0)
        except Exception:
            try:
                dproc.kill()
            except Exception:
                pass


atexit.register(_cleanup_vst_subprocesses)


def _ensure_rt_engine() -> int:
    global _rt_proc, _rt_port

    with _rt_lock:
        if _rt_proc is not None and _rt_proc.poll() is None and _rt_port:
            return _rt_port
        port_file = _rt_port_file_path()
        port_file.parent.mkdir(parents=True, exist_ok=True)
        try:
            port_file.unlink(missing_ok=True)
        except Exception:
            pass
        py_exe = get_python_executable()
        popen_kwargs: dict = {
            "cwd": str(BASE_DIR),
            "stdout": subprocess.DEVNULL,
            "stderr": subprocess.DEVNULL,
        }
        if sys.platform == "win32":
            popen_kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        _rt_proc = subprocess.Popen(
            [py_exe, "-m", "backend.realtime_engine", str(port_file)],
            **popen_kwargs,
        )
        for _ in range(60):
            if port_file.is_file():
                txt = port_file.read_text(encoding="utf-8").strip()
                if txt.isdigit():
                    _rt_port = int(txt)
                    return _rt_port
            if _rt_proc.poll() is not None:
                break
            time.sleep(0.08)
        _reset_rt_engine_state()
        raise HTTPException(status_code=500, detail="Não foi possível iniciar o motor de áudio em tempo real.")


def _rt_http(method: str, path: str, payload: dict | None = None, timeout: float = 30.0) -> dict:
    import urllib.request

    port = _ensure_rt_engine()
    data = json.dumps(payload or {}).encode("utf-8") if method == "POST" else None
    headers = {"Content-Type": "application/json"} if method == "POST" else {}
    req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception:
        if _rt_proc is not None and _rt_proc.poll() is not None:
            raise
        raise


@app.get("/api/rt/status")
def api_rt_status() -> dict:
    if _rt_proc is None or _rt_proc.poll() is not None or not _rt_port:
        return {"ok": True, "audio_running": False, "plugin_name": "", "plugin_path": "", "midi_devices": []}
    try:
        return _rt_http("GET", "/status", timeout=5.0)
    except Exception:
        if _rt_proc is not None and _rt_proc.poll() is not None:
            _reset_rt_engine_state()
        return {"ok": True, "audio_running": False, "plugin_name": "", "plugin_path": "", "midi_devices": []}


@app.get("/api/rt/midi-devices")
def api_rt_midi_devices() -> dict:
    try:
        return _rt_http("GET", "/midi", timeout=5.0)
    except Exception as exc:
        return {"ok": False, "devices": [], "open": [], "error": str(exc)}


@app.post("/api/rt/load-vst")
def api_rt_load_vst(payload: dict) -> dict:
    host_ok, _ = _pedalboard_status()
    if not host_ok:
        raise HTTPException(status_code=400, detail="Host VST3 não instalado.")
    p = Path(str(payload.get("path") or "").strip())
    if not _is_allowed_vst3_path(p):
        raise HTTPException(status_code=400, detail="Caminho VST3 inválido.")
    _raise_if_quarantined(p)
    track_key = str(payload.get("track_key") or "").strip()
    folder = str(payload.get("folder") or "").strip()
    plugin_name = str(payload.get("plugin_name") or "").strip()
    sf = _vst_state_file(p, track_key, folder)
    s = get_settings()
    # Recycle stuck editor before loading next VST3 so it never deadlocks
    if _rt_proc is not None and _rt_proc.poll() is None and _rt_port:
        try:
            cur_st = _rt_http("GET", "/status", timeout=2.5)
            if cur_st.get("editor_open"):
                c_res = _rt_http("POST", "/close-editor", {}, timeout=3.5)
                if not c_res.get("closed"):
                    _reset_rt_engine_state()
        except Exception:
            _reset_rt_engine_state()
    rt_payload = {
        "path": str(p.resolve()),
        "plugin_name": plugin_name,
        "state_file": str(sf),
        "track_key": track_key,
        "sample_rate": int(payload.get("sample_rate") or s.get("sample_rate") or 48000),
        "buffer_size": int(payload.get("buffer_size") or s.get("buffer_size") or 512),
        "audio_output": str(payload.get("audio_output") if payload.get("audio_output") is not None else (s.get("audio_output") or "")),
    }
    try:
        res = _rt_http("POST", "/load-vst", rt_payload, timeout=45.0)
        if not res.get("ok"):
            if res.get("editor_stuck"):
                _reset_rt_engine_state()
                res = _rt_http("POST", "/load-vst", rt_payload, timeout=45.0)
            if not res.get("ok"):
                raise HTTPException(status_code=422, detail=str(res.get("error") or "Falha ao carregar VST3 no motor em tempo real."))
        return res
    except HTTPException:
        raise
    except Exception as exc:
        proc = _rt_proc
        rc = None
        if proc is not None:
            rc = proc.poll()
            if rc is None:
                time.sleep(0.15)
                rc = proc.poll()
        _reset_rt_engine_state()
        # Only quarantine on ACTUAL native crash exit codes (NOT timeouts or audio device errors!)
        if rc not in (None, 0):
            detail = f"O plugin VST3 ({p.stem}) fechou inesperadamente no motor em tempo real (código {rc})."
            _record_vst_quarantine(p, detail, exit_code=rc)
            raise VstQuarantinedError(detail=detail, path=str(p.resolve())) from exc
        raise HTTPException(
            status_code=504,
            detail=f"Tempo esgotado ao abrir {p.stem} no motor em tempo real ({exc}). O plugin NÃO foi colocado em quarentena — tente novamente.",
        ) from exc


@app.post("/api/rt/bypass")
def api_rt_bypass(payload: dict) -> dict:
    if _rt_proc is None or _rt_proc.poll() is not None or not _rt_port:
        return {"ok": True, "bypass": bool(payload.get("bypass", False))}
    return _rt_http("POST", "/bypass", {"bypass": bool(payload.get("bypass", False))}, timeout=3.0)


@app.post("/api/rt/activate")
def api_rt_activate(payload: dict) -> dict:
    if _rt_proc is None or _rt_proc.poll() is not None or not _rt_port:
        return {"ok": True, "audio_running": False}
    return _rt_http("POST", "/activate", {"active": bool(payload.get("active", True))}, timeout=5.0)


@app.post("/api/rt/open-editor")
def api_rt_open_editor() -> dict:
    return _rt_http("POST", "/open-editor", {}, timeout=12.0)


@app.post("/api/rt/close-editor")
def api_rt_close_editor() -> dict:
    if _rt_proc is None or _rt_proc.poll() is not None or not _rt_port:
        return {"ok": True, "editor_open": False}
    res = _rt_http("POST", "/close-editor", {}, timeout=8.0)
    pp = str(res.get("plugin_path") or "").strip()
    if pp:
        p = Path(pp)
        tk = str(res.get("track_key") or "").strip()
        _invalidate_vst_caches(p, _vst_state_file(p, tk))
    return res


@app.post("/api/rt/focus-editor")
def api_rt_focus_editor() -> dict:
    if _rt_proc is None or _rt_proc.poll() is not None or not _rt_port:
        return {"ok": False, "editor_open": False}
    return _rt_http("POST", "/focus-editor", {}, timeout=5.0)


@app.post("/api/rt/panic")
def api_rt_panic() -> dict:
    if _rt_proc is None or _rt_proc.poll() is not None or not _rt_port:
        return {"ok": True}
    try:
        return _rt_http("POST", "/panic", {}, timeout=3.0)
    except Exception:
        return {"ok": True}


@app.post("/api/rt/set-params")
def api_rt_set_params(payload: dict) -> dict:
    if _rt_proc is None or _rt_proc.poll() is not None or not _rt_port:
        raise HTTPException(status_code=400, detail="Motor em tempo real não está ativo.")
    res = _rt_http("POST", "/set-params", {"params": payload.get("params") or {}}, timeout=5.0)
    if not res.get("ok"):
        raise HTTPException(status_code=400, detail=str(res.get("error") or "Erro ao atualizar parâmetros."))
    return res


@app.post("/api/rt/note-on")
def api_rt_note_on(payload: dict) -> dict:
    if _rt_proc is None or _rt_proc.poll() is not None or not _rt_port:
        return {"ok": False, "audio_running": False}
    try:
        return _rt_http(
            "POST",
            "/note-on",
            {
                "note": int(payload.get("note", 60)),
                "velocity": int(payload.get("velocity", 108)),
                "channel": int(payload.get("channel", 0)),
            },
            timeout=2.0,
        )
    except Exception:
        return {"ok": False}


@app.post("/api/rt/note-off")
def api_rt_note_off(payload: dict) -> dict:
    if _rt_proc is None or _rt_proc.poll() is not None or not _rt_port:
        return {"ok": False}
    try:
        return _rt_http(
            "POST",
            "/note-off",
            {"note": int(payload.get("note", 60)), "channel": int(payload.get("channel", 0))},
            timeout=2.0,
        )
    except Exception:
        return {"ok": False}


@app.post("/api/rt/midi-select")
def api_rt_midi_select(payload: dict) -> dict:
    return _rt_http("POST", "/midi-select", {"index": int(payload.get("index", -1))}, timeout=5.0)


@app.post("/api/rt/stop")
def api_rt_stop() -> dict:
    if _rt_proc is None or _rt_proc.poll() is not None or not _rt_port:
        return {"ok": True}
    return _rt_http("POST", "/stop", {}, timeout=8.0)


_vst_preview_cache: dict[tuple, str] = {}
_vst_inspect_cache: dict[tuple, dict] = {}
_vst_daemon_proc: subprocess.Popen | None = None
_vst_daemon_lock = threading.Lock()


def _call_vst_daemon(payload: dict, timeout: float = 30.0) -> dict | None:
    """Send a request to the persistent warm VST3 daemon (crash-isolated, with watchdog timer)."""
    global _vst_daemon_proc
    req_path_str = str(payload.get("path") or "").strip()
    action = str(payload.get("action") or "")
    if req_path_str and action not in ("ping", "invalidate"):
        _raise_if_quarantined(Path(req_path_str))

    with _vst_daemon_lock:
        timed_out = False
        timer: threading.Timer | None = None

        def _kill_proc_on_timeout(proc_ref: subprocess.Popen | None) -> None:
            nonlocal timed_out
            timed_out = True
            if proc_ref is not None:
                try:
                    proc_ref.kill()
                except Exception:
                    pass

        try:
            if _vst_daemon_proc is None or _vst_daemon_proc.poll() is not None:
                py_exe = get_python_executable()
                popen_kwargs: dict = {
                    "cwd": str(BASE_DIR),
                    "stdin": subprocess.PIPE,
                    "stdout": subprocess.PIPE,
                    "stderr": subprocess.DEVNULL,
                    "text": True,
                }
                if sys.platform == "win32":
                    popen_kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
                _vst_daemon_proc = subprocess.Popen(
                    [py_exe, "-u", "-m", "backend.vst_daemon"],
                    **popen_kwargs,
                )
            proc = _vst_daemon_proc
            assert proc.stdin is not None and proc.stdout is not None
            timer = threading.Timer(timeout, _kill_proc_on_timeout, args=(proc,))
            timer.daemon = True
            timer.start()
            proc.stdin.write(json.dumps(payload, ensure_ascii=False) + "\n")
            proc.stdin.flush()
            while True:
                line = proc.stdout.readline()
                if not line:
                    rc = proc.poll()
                    try:
                        proc.kill()
                    except Exception:
                        pass
                    _vst_daemon_proc = None
                    if timed_out:
                        return {"ok": False, "timed_out": True, "error": "O plugin VST3 demorou demais no daemon."}
                    if req_path_str and rc not in (None, 0):
                        detail = f"O plugin VST3 fechou inesperadamente no daemon (código {rc})."
                        _record_vst_quarantine(Path(req_path_str), detail, exit_code=rc)
                        return {"ok": False, "crashed": True, "exit_code": rc, "error": detail}
                    return None
                if line.startswith("__MUSIQUE_VST__:"):
                    return json.loads(line[len("__MUSIQUE_VST__:"):])
        except Exception:
            proc = _vst_daemon_proc
            rc = proc.poll() if proc is not None else None
            try:
                if proc is not None:
                    proc.kill()
            except Exception:
                pass
            _vst_daemon_proc = None
            if req_path_str and rc not in (None, 0):
                detail = f"O plugin VST3 fechou inesperadamente no daemon (código {rc})."
                _record_vst_quarantine(Path(req_path_str), detail, exit_code=rc)
                return {"ok": False, "crashed": True, "exit_code": rc, "error": detail}
            return None
        finally:
            if timer is not None:
                timer.cancel()


@app.post("/api/daw/vst/warmup")
def api_daw_vst_warmup(payload: dict) -> dict:
    host_ok, _ = _pedalboard_status()
    if not host_ok:
        return {"ok": False, "detail": "Host VST3 não instalado."}
    p = Path(str(payload.get("path") or "").strip())
    if not _is_allowed_vst3_path(p):
        raise HTTPException(status_code=400, detail="Caminho VST3 inválido.")
    _raise_if_quarantined(p)
    track_key = str(payload.get("track_key") or "").strip()
    sf = _vst_state_file(p, track_key, str(payload.get("folder") or "").strip())
    res = _call_vst_daemon({"action": "warmup", "path": str(p.resolve()), "state_file": str(sf), "plugin_name": str(payload.get("plugin_name") or "")})
    if res and res.get("crashed"):
        raise VstQuarantinedError(detail=str(res.get("error") or "Falha nativa no plugin."), path=str(p.resolve()))
    if res and res.get("ok"):
        return res
    return {"ok": False, "detail": (res or {}).get("error", "Falha ao pré-carregar VST3.")}


@app.post("/api/daw/vst/inspect")
def api_daw_vst_inspect(payload: VstInspectRequest) -> dict:
    host_ok, _ = _pedalboard_status()
    if not host_ok:
        raise HTTPException(
            status_code=400,
            detail="Host VST3 não instalado. Clique em 'Instalar Host VST3' no gerenciador de plugins.",
        )
    p = Path((payload.path or "").strip())
    if not _is_allowed_vst3_path(p):
        raise HTTPException(status_code=400, detail="Caminho VST3 inválido ou fora das pastas permitidas.")
    _raise_if_quarantined(p)
    sf = _vst_state_file(p, payload.track_key, payload.folder)
    st_mtime = round(sf.stat().st_mtime, 2) if sf.is_file() else 0.0
    ck = (str(p.resolve()), str(sf), st_mtime)
    cached = _vst_inspect_cache.get(ck)
    if cached is not None:
        return cached
    res = _run_vst_worker(
        "inspect",
        {"path": str(p.resolve()), "state_file": str(sf), "track_key": payload.track_key, "plugin_name": payload.plugin_name},
        timeout=60,
    )
    if res.get("ok"):
        _vst_inspect_cache[ck] = res
        if len(_vst_inspect_cache) > 64:
            _vst_inspect_cache.pop(next(iter(_vst_inspect_cache)))
    return res


@app.post("/api/daw/vst/open-editor")
def api_daw_vst_open_editor(payload: VstOpenEditorRequest) -> dict:
    host_ok, _ = _pedalboard_status()
    if not host_ok:
        raise HTTPException(
            status_code=400,
            detail="Host VST3 não instalado. Clique em 'Instalar Host VST3' primeiro.",
        )
    p = Path((payload.path or "").strip())
    if not _is_allowed_vst3_path(p):
        raise HTTPException(status_code=400, detail="Caminho VST3 inválido ou fora das pastas permitidas.")
    _raise_if_quarantined(p)
    sf = _vst_state_file(p, payload.track_key, payload.folder)
    return _run_vst_worker(
        "open-editor",
        {"path": str(p.resolve()), "state_file": str(sf), "track_key": payload.track_key, "plugin_name": payload.plugin_name},
        timeout=600,
    )


@app.post("/api/daw/vst/render-midi")
def api_daw_vst_render_midi(payload: VstRenderMidiRequest) -> dict:
    host_ok, _ = _pedalboard_status()
    if not host_ok:
        raise HTTPException(
            status_code=400,
            detail="Host VST3 não instalado. Clique em 'Instalar Host VST3' primeiro.",
        )
    p = Path((payload.plugin_path or "").strip())
    if not _is_allowed_vst3_path(p):
        raise HTTPException(status_code=400, detail="Caminho VST3 inválido ou fora das pastas permitidas.")
    _raise_if_quarantined(p)
    try:
        folder_path = safe_resolve(STEMS_DIR, payload.folder)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not folder_path.is_dir():
        raise HTTPException(status_code=404, detail="Pasta da sessão não encontrada.")

    bpm = max(40.0, min(240.0, float(payload.bpm or 120.0)))
    beat_sec = 60.0 / bpm
    step_sec = beat_sec / 4.0
    sr = max(22050, min(48000, int(payload.sample_rate or 44100)))
    loop_count = max(1, min(64, int(payload.loop_count or 4)))
    clean_offset = max(0.0, min(600.0, round(float(payload.offset or 0.0), 3)))
    midi_msgs: list[list] = []
    total_dur = 2.0

    if payload.notes:
        bars = max(1, min(128, int(payload.bars or 1)))
        max_end_beat = 0.0
        for n in payload.notes[:4000]:
            if isinstance(n, dict):
                try:
                    end_b = float(n.get("start", 0.0)) + max(0.05, float(n.get("duration", 0.25)))
                    if end_b > max_end_beat:
                        max_end_beat = end_b
                except (TypeError, ValueError):
                    pass
        # Automatically trim trailing silence past the last note!
        effective_bars = max(1, min(bars, int(math.ceil(max(1.0, max_end_beat) / 4.0))))
        one_loop_sec = effective_bars * 4 * beat_sec
        eff_loops = 1 if effective_bars > 8 else loop_count
        for lp in range(eff_loops):
            base_t = lp * one_loop_sec
            for n in payload.notes[:4000]:
                if not isinstance(n, dict):
                    continue
                try:
                    midi_n = max(0, min(127, int(n.get("midi", 60))))
                    t_on = max(0.0, base_t + float(n.get("start", 0.0)) * beat_sec)
                    dur_s = max(0.05, float(n.get("duration", 0.25)) * beat_sec)
                    vel = max(1, min(127, int(round(float(n.get("velocity", 0.85)) * 127))))
                except (TypeError, ValueError) as exc:
                    raise HTTPException(status_code=400, detail=f"Parâmetro numérico de nota MIDI inválido: {exc}") from exc
                midi_msgs.append([0x90, midi_n, vel, t_on])
                midi_msgs.append([0x80, midi_n, 0, t_on + dur_s])
        total_dur = min(360.0, one_loop_sec * eff_loops + 1.2)
    elif payload.drum_pattern:
        drum_maps = {
            "gm": {"kick": 36, "snare": 38, "clap": 39, "ch": 42, "oh": 46, "perc": 47},
            "alt": {"kick": 35, "snare": 40, "clap": 37, "ch": 44, "oh": 46, "perc": 48},
            "extended": {"kick": 36, "snare": 38, "clap": 39, "ch": 42, "oh": 46, "perc": 50},
        }
        gm_map = drum_maps.get(str(payload.drum_map or "gm").lower(), drum_maps["gm"])
        steps_count = max(16, min(64, int(payload.drum_steps or 16)))
        swing = max(0.0, min(0.45, float(payload.swing or 0.0)))
        one_loop_sec = steps_count * step_sec
        for lp in range(loop_count):
            base_t = lp * one_loop_sec
            for key, note_num in gm_map.items():
                row = payload.drum_pattern.get(key) or []
                for s_idx in range(min(steps_count, len(row))):
                    try:
                        val = int(row[s_idx] or 0)
                    except (TypeError, ValueError) as exc:
                        raise HTTPException(status_code=400, detail=f"Valor inválido no padrão de bateria: {exc}") from exc
                    if val > 0:
                        t_on = base_t + s_idx * step_sec + (swing * step_sec if (s_idx % 2 == 1) else 0.0)
                        vel = 120 if val >= 2 else 92
                        midi_msgs.append([0x90, note_num, vel, t_on])
                        midi_msgs.append([0x80, note_num, 0, t_on + 0.14])
        total_dur = min(360.0, one_loop_sec * loop_count + 1.2)
    else:
        raise HTTPException(status_code=400, detail="Envie notas MIDI ou padrão de bateria para renderizar.")

    if not midi_msgs:
        raise HTTPException(status_code=400, detail="Nenhuma nota/batida ativa para renderizar com o VSTi.")

    meta = _read_stem_meta_or_404(folder_path)
    clean_label = (payload.label or f"{p.stem} (VSTi)").strip()[:80]
    fname_base = sanitize_filename(clean_label, max_length=60) or "vsti_track"
    out_path = folder_path / f"{fname_base}.wav"
    counter = 1
    while out_path.exists():
        out_path = folder_path / f"{fname_base}_{counter}.wav"
        counter += 1

    sf = _vst_state_file(p, payload.track_key, payload.folder)
    render_res = _run_vst_worker(
        "render-midi",
        {
            "path": str(p.resolve()),
            "state_file": str(sf),
            "params": payload.params or {},
            "midi_msgs": midi_msgs,
            "duration": total_dur,
            "sample_rate": sr,
            "out_wav_path": str(out_path),
        },
        timeout=180,
    )

    new_key = f"tr_{uuid.uuid4().hex[:6]}"
    new_stem = {
        "key": new_key,
        "label": clean_label,
        "filename": out_path.name,
        "size_bytes": out_path.stat().st_size,
        "empty": False,
        "kind": "audio",
        "offset": clean_offset,
    }
    stems = list(meta.get("stems") or [])
    stems.append(new_stem)
    meta["stems"] = stems
    daw_state = dict(meta.get("daw_state") or {})
    ds_tracks = list(daw_state.get("tracks") or [])
    ds_tracks.append({
        "key": new_key, "label": clean_label, "filename": out_path.name,
        "volume": 0.65, "pan": 0.0, "muted": False, "solo": False,
        "eq": [0, 0, 0], "empty": False, "offset": clean_offset,
    })
    daw_state["tracks"] = ds_tracks
    meta["daw_state"] = daw_state
    meta["total_size_bytes"] = int(meta.get("total_size_bytes") or 0) + out_path.stat().st_size
    _write_stem_meta_and_state(folder_path, meta)
    out_resp: dict = {"ok": True, "track": new_stem, "stems": meta}
    if render_res.get("warning"):
        out_resp["warning"] = render_res["warning"]
    return out_resp


@app.post("/api/daw/vst/preview-note")
def api_daw_vst_preview_note(payload: dict) -> dict:
    """Render a short real audio note preview from a VST3 instrument (uses saved raw_state)."""
    import base64

    host_ok, _ = _pedalboard_status()
    if not host_ok:
        raise HTTPException(status_code=400, detail="Host VST3 não instalado.")
    p = Path(str(payload.get("plugin_path") or "").strip())
    if not _is_allowed_vst3_path(p):
        raise HTTPException(status_code=400, detail="Caminho VST3 inválido.")
    _raise_if_quarantined(p)
    track_key = str(payload.get("track_key") or "").strip()
    midi_n = max(0, min(127, int(payload.get("midi", 60))))
    vel = max(1, min(127, int(payload.get("velocity", 108))))
    dur_s = max(0.2, min(2.0, float(payload.get("duration", 0.7))))
    folder_s = str(payload.get("folder") or "").strip()
    pname_s = str(payload.get("plugin_name") or "").strip()
    sf = _vst_state_file(p, track_key, folder_s)
    st_mtime = round(sf.stat().st_mtime, 2) if sf.is_file() else 0.0
    ck = (str(p.resolve()), str(sf), st_mtime, midi_n, vel, round(dur_s, 2))
    if ck in _vst_preview_cache:
        return {"ok": True, "mime": "audio/wav", "audio_b64": _vst_preview_cache[ck], "cached": True}
    # Fast path: persistent warm VST3 daemon (~200ms vs 4,500ms!)
    dres = _call_vst_daemon({
        "action": "preview-note",
        "path": str(p.resolve()),
        "plugin_name": pname_s,
        "state_file": str(sf),
        "midi": midi_n,
        "velocity": vel,
        "duration": dur_s,
    })
    if dres and dres.get("crashed"):
        raise VstQuarantinedError(detail=str(dres.get("error") or "Falha nativa no plugin."), path=str(p.resolve()))
    if dres and dres.get("ok") and dres.get("audio_b64"):
        b64 = str(dres["audio_b64"])
        _vst_preview_cache[ck] = b64
        if len(_vst_preview_cache) > 128:
            _vst_preview_cache.pop(next(iter(_vst_preview_cache)))
        resp: dict = {"ok": True, "mime": "audio/wav", "audio_b64": b64, "cached": False, "daemon": True}
        if dres.get("warning"):
            resp["warning"] = dres["warning"]
        return resp
    total_dur = dur_s + 0.65
    tmp_wav = TEMP_DIR / f"vstprev_{uuid.uuid4().hex[:8]}.wav"
    try:
        wres = _run_vst_worker(
            "render-midi",
            {
                "path": str(p.resolve()),
                "state_file": str(sf),
                "params": {},
                "midi_msgs": [[0x90, midi_n, vel, 0.0], [0x80, midi_n, 0, dur_s]],
                "duration": total_dur,
                "sample_rate": 44100,
                "out_wav_path": str(tmp_wav),
            },
            timeout=30,
        )
        raw = tmp_wav.read_bytes()
        b64 = base64.b64encode(raw).decode("ascii")
        _vst_preview_cache[ck] = b64
        if len(_vst_preview_cache) > 96:
            _vst_preview_cache.pop(next(iter(_vst_preview_cache)))
        resp = {"ok": True, "mime": "audio/wav", "audio_b64": b64, "cached": False}
        if wres.get("warning"):
            resp["warning"] = wres["warning"]
        return resp
    finally:
        _remove_file_quiet(tmp_wav)


@app.post("/api/daw/vst/render-track")
def api_daw_vst_render_track(payload: VstRenderTrackRequest) -> dict:
    host_ok, _ = _pedalboard_status()
    if not host_ok:
        raise HTTPException(status_code=400, detail="Host VST3 não instalado.")
    p = Path((payload.plugin_path or "").strip())
    if not _is_allowed_vst3_path(p):
        raise HTTPException(status_code=400, detail="Caminho VST3 inválido ou fora das pastas permitidas.")
    _raise_if_quarantined(p)
    try:
        folder_path = safe_resolve(STEMS_DIR, payload.folder)
        track_path = safe_resolve(folder_path, payload.filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not track_path.is_file():
        raise HTTPException(status_code=404, detail="Arquivo de áudio da faixa não encontrado.")

    orig_dir = folder_path / "originals"
    orig_dir.mkdir(parents=True, exist_ok=True)
    orig_path = orig_dir / track_path.name
    if not orig_path.is_file():
        shutil.copy2(track_path, orig_path)

    src_audio_path = orig_path if orig_path.is_file() else track_path
    tmp_in_wav: Path | None = None
    tmp_out_wav: Path | None = None
    try:
        in_path_for_worker = src_audio_path
        if src_audio_path.suffix.lower() != ".wav":
            ffmpeg = get_ffmpeg_path()
            if not ffmpeg:
                raise HTTPException(status_code=500, detail="FFmpeg não encontrado para decodificar este formato de áudio.")
            tmp_in_wav = TEMP_DIR / f"vst_in_{uuid.uuid4().hex[:8]}.wav"
            subprocess.run(
                [ffmpeg, "-y", "-i", str(src_audio_path), "-ar", "44100", "-ac", "2", str(tmp_in_wav)],
                check=True,
                capture_output=True,
            )
            in_path_for_worker = tmp_in_wav

        tmp_out_wav = TEMP_DIR / f"vst_out_{uuid.uuid4().hex[:8]}.wav"
        render_res = _run_vst_worker(
            "render-track",
            {
                "path": str(p.resolve()),
                "plugin_name": payload.plugin_name,
                "state_file": str(_vst_state_file(p, payload.track_key, payload.folder)),
                "params": payload.params or {},
                "in_wav_path": str(in_path_for_worker),
                "out_wav_path": str(tmp_out_wav),
                "dry_wet": float(payload.dry_wet if payload.dry_wet is not None else 1.0),
            },
            timeout=180,
        )

        ext = track_path.suffix.lower()
        if ext == ".wav":
            shutil.move(str(tmp_out_wav), str(track_path))
            tmp_out_wav = None
        else:
            ffmpeg = get_ffmpeg_path()
            if not ffmpeg:
                raise HTTPException(status_code=500, detail="FFmpeg não encontrado para re-encodar o áudio.")
            tmp_enc = track_path.with_name(f".vst_tmp_{track_path.name}")
            cmd = [ffmpeg, "-y", "-i", str(tmp_out_wav)]
            if ext == ".mp3":
                cmd += ["-b:a", "320k"]
            cmd.append(str(tmp_enc))
            subprocess.run(cmd, check=True, capture_output=True)
            os.replace(str(tmp_enc), str(track_path))

        _invalidate_stem_peak_cache(track_path)
        _invalidate_library_cache()
        return {"ok": True, "filename": track_path.name, "has_original": True, "plugin": p.stem}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao renderizar VST3: {exc}") from exc
    finally:
        for t in (tmp_in_wav, tmp_out_wav):
            if t and t.exists():
                try:
                    t.unlink(missing_ok=True)
                except Exception:
                    pass


@app.post("/api/daw/vst/revert-track")
def api_daw_vst_revert_track(payload: VstRevertTrackRequest) -> dict:
    try:
        folder_path = safe_resolve(STEMS_DIR, payload.folder)
        track_path = safe_resolve(folder_path, payload.filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    orig_path = folder_path / "originals" / track_path.name
    if not orig_path.is_file():
        raise HTTPException(status_code=404, detail="Nenhum backup original encontrado para esta faixa.")
    shutil.copy2(orig_path, track_path)
    _invalidate_stem_peak_cache(track_path)
    _invalidate_library_cache()
    return {"ok": True, "filename": track_path.name, "has_original": True}


@app.post("/api/daw/vst/render-chain")
def api_daw_vst_render_chain(payload: VstRenderChainRequest) -> dict:
    """Render an ordered multi-slot VST3 effect chain non-destructively from originals/ with PDC."""
    host_ok, _ = _pedalboard_status()
    if not host_ok:
        raise HTTPException(status_code=400, detail="Host VST3 não instalado.")
    try:
        folder_path = safe_resolve(STEMS_DIR, payload.folder)
        track_path = safe_resolve(folder_path, payload.filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not track_path.is_file():
        raise HTTPException(status_code=404, detail="Arquivo de áudio da faixa não encontrado.")

    orig_dir = folder_path / "originals"
    orig_dir.mkdir(parents=True, exist_ok=True)
    orig_path = orig_dir / track_path.name
    if not orig_path.is_file():
        shutil.copy2(track_path, orig_path)

    chain_req: list[dict] = []
    for slot in (payload.chain or [])[:16]:
        if not isinstance(slot, dict):
            continue
        p = Path(str(slot.get("path") or "").strip())
        if not _is_allowed_vst3_path(p):
            continue
        if slot.get("bypass") or slot.get("enabled") is False:
            continue
        _raise_if_quarantined(p)
        skey = str(slot.get("state_key") or slot.get("id") or "").strip()
        chain_req.append({
            "path": str(p.resolve()),
            "plugin_name": str(slot.get("plugin_name") or "").strip(),
            "state_file": str(_vst_state_file(p, skey, payload.folder)),
            "params": slot.get("params") or {},
            "dry_wet": max(0.0, min(1.0, float(slot.get("dry_wet", 1.0)))),
            "bypass": False,
        })

    if not chain_req:
        # All slots bypassed or empty -> restore untouched original!
        shutil.copy2(orig_path, track_path)
        _invalidate_stem_peak_cache(track_path)
        _invalidate_library_cache()
        return {"ok": True, "filename": track_path.name, "slots_applied": 0, "total_latency_samples": 0}

    tmp_in_wav: Path | None = None
    tmp_out_wav: Path | None = None
    try:
        in_path = orig_path
        if orig_path.suffix.lower() != ".wav":
            ffmpeg = get_ffmpeg_path()
            if not ffmpeg:
                raise HTTPException(status_code=500, detail="FFmpeg não encontrado.")
            tmp_in_wav = TEMP_DIR / f"vstc_in_{uuid.uuid4().hex[:8]}.wav"
            subprocess.run([ffmpeg, "-y", "-i", str(orig_path), "-ar", "44100", "-ac", "2", str(tmp_in_wav)], check=True, capture_output=True)
            in_path = tmp_in_wav

        tmp_out_wav = TEMP_DIR / f"vstc_out_{uuid.uuid4().hex[:8]}.wav"
        res = _run_vst_worker(
            "render-chain",
            {"in_wav_path": str(in_path), "out_wav_path": str(tmp_out_wav), "chain": chain_req},
            timeout=240,
        )
        ext = track_path.suffix.lower()
        if ext == ".wav":
            shutil.move(str(tmp_out_wav), str(track_path))
            tmp_out_wav = None
        else:
            ffmpeg = get_ffmpeg_path()
            if not ffmpeg:
                raise HTTPException(status_code=500, detail="FFmpeg não encontrado.")
            tmp_enc = track_path.with_name(f".vstc_tmp_{track_path.name}")
            cmd = [ffmpeg, "-y", "-i", str(tmp_out_wav)]
            if ext == ".mp3":
                cmd += ["-b:a", "320k"]
            cmd.append(str(tmp_enc))
            subprocess.run(cmd, check=True, capture_output=True)
            os.replace(str(tmp_enc), str(track_path))
        _invalidate_stem_peak_cache(track_path)
        _invalidate_library_cache()
        return {
            "ok": True,
            "filename": track_path.name,
            "slots_applied": int(res.get("slots_applied") or 0),
            "total_latency_samples": int(res.get("total_latency_samples") or 0),
            "peak": float(res.get("peak") or 0.0),
        }
    finally:
        for t in (tmp_in_wav, tmp_out_wav):
            if t and t.exists():
                try:
                    t.unlink(missing_ok=True)
                except Exception:
                    pass


def _vst_preset_dir(plugin_path: Path) -> Path:
    digest = hashlib.sha1(str(plugin_path.resolve()).lower().encode("utf-8")).hexdigest()[:12]
    d = BASE_DIR / "vst_presets" / digest
    d.mkdir(parents=True, exist_ok=True)
    return d


@app.get("/api/daw/vst/presets")
def api_daw_vst_presets(path: str) -> dict:
    p = Path((path or "").strip())
    if not _is_allowed_vst3_path(p):
        return {"ok": True, "presets": []}
    pdir = _vst_preset_dir(p)
    items = sorted(f.stem for f in pdir.glob("*.vststate") if f.is_file())
    return {"ok": True, "presets": items}


@app.post("/api/daw/vst/presets/save")
def api_daw_vst_presets_save(payload: dict) -> dict:
    p = Path(str(payload.get("path") or "").strip())
    if not _is_allowed_vst3_path(p):
        raise HTTPException(status_code=400, detail="Caminho VST3 inválido.")
    pname = sanitize_filename(str(payload.get("preset_name") or "").strip(), max_length=60)
    if not pname:
        raise HTTPException(status_code=400, detail="Informe um nome para o preset.")
    sf = _vst_state_file(p, str(payload.get("track_key") or ""), str(payload.get("folder") or ""))
    if not sf.is_file():
        raise HTTPException(status_code=404, detail="Abra ou altere o plugin antes de salvar um preset.")
    dst = _vst_preset_dir(p) / f"{pname}.vststate"
    shutil.copy2(sf, dst)
    items = sorted(f.stem for f in _vst_preset_dir(p).glob("*.vststate") if f.is_file())
    return {"ok": True, "preset_name": pname, "presets": items}


@app.post("/api/daw/vst/presets/load")
def api_daw_vst_presets_load(payload: dict) -> dict:
    p = Path(str(payload.get("path") or "").strip())
    if not _is_allowed_vst3_path(p):
        raise HTTPException(status_code=400, detail="Caminho VST3 inválido.")
    pname = sanitize_filename(str(payload.get("preset_name") or "").strip(), max_length=60)
    src = _vst_preset_dir(p) / f"{pname}.vststate"
    if not src.is_file():
        raise HTTPException(status_code=404, detail="Preset não encontrado.")
    sf = _vst_state_file(p, str(payload.get("track_key") or ""), str(payload.get("folder") or ""))
    sf.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, sf)
    _invalidate_vst_caches(p, sf)
    return {"ok": True, "preset_name": pname}


@app.post("/api/daw/track/add-empty")
def api_daw_add_empty_track(payload: DawAddEmptyTrackRequest) -> dict:
    try:
        folder_path = safe_resolve(STEMS_DIR, payload.folder)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not folder_path.is_dir():
        raise HTTPException(status_code=404, detail="Pasta da sessão não encontrada.")

    meta = _read_stem_meta_or_404(folder_path)
    label = (payload.label or "Nova Track").strip()[:80] or "Nova Track"
    new_key = f"empty_{uuid.uuid4().hex[:6]}"
    new_stem = {"key": new_key, "label": label, "filename": "", "size_bytes": 0, "empty": True, "offset": 0.0}

    stems = list(meta.get("stems") or [])
    stems.append(new_stem)
    meta["stems"] = stems

    daw_state = dict(meta.get("daw_state") or {})
    ds_tracks = list(daw_state.get("tracks") or [])
    ds_tracks.append({
        "key": new_key,
        "label": label,
        "filename": "",
        "volume": 0.5,
        "pan": 0.0,
        "muted": False,
        "solo": False,
        "eq": [0, 0, 0],
        "empty": True,
    })
    daw_state["tracks"] = ds_tracks
    meta["daw_state"] = daw_state
    _write_stem_meta_and_state(folder_path, meta)
    return {"ok": True, "track": new_stem, "stems": meta}


@app.post("/api/daw/track/delete")
def api_daw_delete_track(payload: DawTrackDeleteRequest) -> dict:
    try:
        folder_path = safe_resolve(STEMS_DIR, payload.folder)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not folder_path.is_dir():
        raise HTTPException(status_code=404, detail="Pasta da sessão não encontrada.")

    meta = _read_stem_meta_or_404(folder_path)
    target_key = str(payload.key or "").strip()
    target_fn = str(payload.filename or "").strip()
    removed_files: set[str] = set()
    kept_stems: list[dict] = []
    removed_any = False

    for s in (meta.get("stems") or []):
        if not isinstance(s, dict):
            continue
        sk = str(s.get("key") or "")
        sf = str(s.get("filename") or "")
        match = (target_key and sk == target_key) or (target_fn and sf == target_fn and not target_key)
        if match and not removed_any:
            removed_any = True
            if sf:
                removed_files.add(sf)
            continue
        kept_stems.append(s)

    if not removed_any:
        raise HTTPException(status_code=404, detail="Track não encontrada na sessão.")

    meta["stems"] = kept_stems
    if isinstance(meta.get("daw_state"), dict):
        ds = dict(meta["daw_state"])
        ds_tracks = []
        removed_ds = False
        for t in (ds.get("tracks") or []):
            if not isinstance(t, dict):
                continue
            tk = str(t.get("key") or "")
            tf = str(t.get("filename") or "")
            if not removed_ds and ((target_key and tk == target_key) or (target_fn and tf == target_fn and not target_key)):
                removed_ds = True
                continue
            ds_tracks.append(t)
        ds["tracks"] = ds_tracks
        meta["daw_state"] = ds

    still_used = {str(s.get("filename") or "") for s in kept_stems if s.get("filename")}
    for fn in removed_files:
        if fn and fn not in still_used:
            try:
                p = safe_resolve(folder_path, fn)
                _remove_file_quiet(p)
                _remove_file_quiet(folder_path / f".peaks_{fn}.json")
                _remove_file_quiet(folder_path / f".peaks_{Path(fn).stem}.json")
            except Exception:
                pass

    _write_stem_meta_and_state(folder_path, meta)
    return {"ok": True, "stems": meta}


@app.post("/api/daw/track/upload")
async def api_daw_upload_track(
    folder: str = Form(...),
    file: UploadFile = File(...),
    replace_key: str = Form(""),
    label: str = Form(""),
    offset: float = Form(0.0),
    trim_start: float = Form(0.0),
    force_replace: str = Form("0"),
) -> dict:
    try:
        folder_path = safe_resolve(STEMS_DIR, folder)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not folder_path.is_dir():
        raise HTTPException(status_code=404, detail="Pasta da sessão não encontrada.")

    orig_name = Path(file.filename or "track.mp3").name
    if Path(orig_name).suffix.lower() not in ALLOWED_AUDIO_EXTENSIONS:
        raise HTTPException(status_code=400, detail="Formato de áudio não suportado.")

    try:
        clean_offset = max(0.0, min(600.0, round(float(offset or 0.0), 3)))
    except (TypeError, ValueError):
        clean_offset = 0.0
    try:
        clean_trim_start = max(0.0, min(60.0, round(float(trim_start or 0.0), 3)))
    except (TypeError, ValueError):
        clean_trim_start = 0.0

    meta = _read_stem_meta_or_404(folder_path)
    tmp_src = TEMP_DIR / f"trup_{uuid.uuid4().hex[:8]}_{sanitize_filename(orig_name, max_length=60)}"
    try:
        tmp_src.write_bytes(await file.read())
        clean_label = (label or Path(orig_name).stem).strip()[:80] or Path(orig_name).stem
        out_path = _prepare_track_audio_file(tmp_src, folder_path, clean_label)
    finally:
        _remove_file_quiet(tmp_src)

    stems = list(meta.get("stems") or [])
    daw_state = dict(meta.get("daw_state") or {})
    ds_tracks = list(daw_state.get("tracks") or [])
    target_stem: dict | None = None
    old_fn_to_remove = ""

    if replace_key.strip():
        rk = replace_key.strip()
        for s in stems:
            if isinstance(s, dict) and str(s.get("key") or "") == rk:
                # Safety lock: never silently overwrite a non-empty track!
                if not bool(s.get("empty")) and str(s.get("filename") or "").strip() and force_replace != "1":
                    break
                old_fn_to_remove = str(s.get("filename") or "")
                s["filename"] = out_path.name
                s["size_bytes"] = out_path.stat().st_size
                s["empty"] = False
                s["kind"] = "audio"
                s["offset"] = clean_offset
                s["trim_start"] = clean_trim_start
                s["trim_end"] = None
                s.pop("clips", None)
                if label.strip():
                    s["label"] = clean_label
                target_stem = s
                break
        for t in ds_tracks:
            if isinstance(t, dict) and str(t.get("key") or "") == rk:
                t["filename"] = out_path.name
                t["empty"] = False
                t["kind"] = "audio"
                t["offset"] = clean_offset
                t["trim_start"] = clean_trim_start
                t["trim_end"] = None
                t.pop("clips", None)
                if label.strip():
                    t["label"] = clean_label
                break

    if target_stem is None:
        new_key = f"tr_{uuid.uuid4().hex[:6]}"
        target_stem = {
            "key": new_key,
            "label": clean_label,
            "filename": out_path.name,
            "size_bytes": out_path.stat().st_size,
            "empty": False,
            "kind": "audio",
            "offset": clean_offset,
            "trim_start": clean_trim_start,
        }
        stems.append(target_stem)
        ds_tracks.append({
            "key": new_key,
            "label": clean_label,
            "filename": out_path.name,
            "volume": 0.5,
            "pan": 0.0,
            "muted": False,
            "solo": False,
            "eq": [0, 0, 0],
            "empty": False,
            "offset": clean_offset,
            "trim_start": clean_trim_start,
        })

    if old_fn_to_remove and old_fn_to_remove != out_path.name:
        still_used = {str(s.get("filename") or "") for s in stems if s.get("filename")}
        if old_fn_to_remove not in still_used:
            try:
                _remove_file_quiet(safe_resolve(folder_path, old_fn_to_remove))
                _remove_file_quiet(folder_path / f".peaks_{old_fn_to_remove}.json")
                _remove_file_quiet(folder_path / f".peaks_{Path(old_fn_to_remove).stem}.json")
            except Exception:
                pass

    meta["stems"] = stems
    daw_state["tracks"] = ds_tracks
    meta["daw_state"] = daw_state
    _write_stem_meta_and_state(folder_path, meta)
    return {"ok": True, "track": target_stem, "stems": meta}


def _build_reaper_rpp(
    tracks_info: list[dict],
    bpm: float,
    speed: float,
    pitch_semitones: int,
    master_volume: float,
    baked: bool,
    markers: list[dict] | None = None,
) -> str:
    """Generate a valid REAPER 7 .RPP project file referencing Audio/<filename> stems, markers and empty tracks."""
    # BGR integer palette for visual separation in REAPER
    peakcols = [
        23309026, 20013775, 29795410, 22962815, 28617315, 25008568,
        19773045, 26711955, 24024215, 21261145, 27503178, 22108090,
    ]
    eff_bpm = max(20.0, min(320.0, float(bpm or 120.0) * float(speed or 1.0)))
    m_vol = max(0.0, min(2.0, float(master_volume if master_volume is not None else 1.0)))
    item_rate = 1.0 if baked else max(0.25, min(4.0, float(speed or 1.0)))
    item_pitch = 0.0 if baked else float(max(-12, min(12, int(pitch_semitones or 0))))

    lines = [
        '<REAPER_PROJECT 0.1 "7.0/win64" 1700000000',
        "  RIPPLE 0",
        "  GROUPOVERRIDE 0 0 0",
        "  AUTOXFADE 1",
        "  SAMPLERATE 44100 0 0",
        f"  TEMPO {eff_bpm:.2f} 4 4",
        "  PLAYRATE 1 0 0.25 4",
        '  RECORD_PATH "Audio" ""',
        f"  MASTER_VOLUME {m_vol:.6f} 0 -1 -1 1",
        "  MASTER_NCH 2 2",
    ]
    for idx, m in enumerate(_sanitize_markers(markers)):
        mk_guid = str(uuid.uuid4()).upper()
        mk_name = _rpp_escape(m["name"])
        lines.append(f'  MARKER {idx + 1} {m["time"]:.6f} "{mk_name}" 0 0 1 R {{{mk_guid}}} 0')

    for idx, tr in enumerate(tracks_info):
        tr_guid = str(uuid.uuid4()).upper()
        col = peakcols[idx % len(peakcols)]
        name = _rpp_escape(tr.get("name") or f"Track {idx + 1}")
        is_empty = bool(tr.get("empty")) or not str(tr.get("file") or "").strip()
        vol = max(0.0, min(2.0, float(tr.get("volume", 1.0))))
        pan = max(-1.0, min(1.0, float(tr.get("pan", 0.0))))
        muted = 1 if tr.get("muted") else 0
        solo = 1 if tr.get("solo") else 0

        if is_empty:
            lines.extend(
                [
                    f"  <TRACK {{{tr_guid}}}",
                    f'    NAME "{name}"',
                    f"    PEAKCOL {col}",
                    f"    VOLPAN {vol:.6f} {pan:.6f} -1 -1 1",
                    f"    MUTESOLO {muted} {solo} 0",
                    "    IPHASE 0",
                    "    REC 0 0 1 0 0 0 0",
                    "    NCHAN 2",
                    "    FX 1",
                    f"    TRACKID {{{tr_guid}}}",
                    "  >",
                ]
            )
            continue

        item_guid = str(uuid.uuid4()).upper()
        rel_file = _rpp_escape(tr["file"])
        raw_dur = max(0.5, float(tr.get("duration", 180.0)))
        offset_sec = float(tr.get("offset") or 0.0)
        item_pos = max(0.0, offset_sec)
        item_soffs = max(0.0, -offset_sec)
        length = max(0.25, (raw_dur if baked else (raw_dur / item_rate)) - item_soffs)
        src_type = "MP3" if rel_file.lower().endswith(".mp3") else "WAVE"
        lines.extend(
            [
                f"  <TRACK {{{tr_guid}}}",
                f'    NAME "{name}"',
                f"    PEAKCOL {col}",
                f"    VOLPAN {vol:.6f} {pan:.6f} -1 -1 1",
                f"    MUTESOLO {muted} {solo} 0",
                "    IPHASE 0",
                "    NCHAN 2",
                "    FX 1",
                f"    TRACKID {{{tr_guid}}}",
                "    <ITEM",
                f"      POSITION {item_pos:.6f}",
                "      SNAPOFFS 0",
                f"      LENGTH {length:.6f}",
                "      LOOP 0",
                "      ALLTAKES 0",
                "      FADEIN 1 0.005 0 1 0 0 0",
                "      FADEOUT 1 0.005 0 1 0 0 0",
                "      MUTE 0 0",
                f"      IGUID {{{item_guid}}}",
                f'      NAME "{name}"',
                "      VOLPAN 1 0 1 -1",
                f"      SOFFS {item_soffs:.6f}",
                f"      PLAYRATE {item_rate:.6f} 1 {item_pitch:.4f} -1 0 0.0025",
                "      CHANMODE 0",
                f"      <SOURCE {src_type}",
                f'        FILE "Audio/{rel_file}"',
                "      >",
                "    >",
                "  >",
            ]
        )
    lines.append(">")
    return "\n".join(lines) + "\n"


def _cleanup_paths(paths: list[Path]) -> None:
    for p in paths:
        _remove_file_quiet(p)


def _run_daw_export(payload: MixerDawExportRequest) -> FileResponse | dict:
    try:
        folder_path = safe_resolve(STEMS_DIR, payload.folder)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not folder_path.is_dir():
        raise HTTPException(status_code=404, detail="Pasta de faixas não encontrada.")

    daw_id = payload.daw if payload.daw in DAW_PROFILES else "reaper"
    profile = DAW_PROFILES[daw_id]
    is_reaper = daw_id == "reaper"
    is_dawproject = daw_id == "dawproject"
    force_wav = not is_reaper

    ffmpeg_path = get_ffmpeg_path()
    speed = max(0.5, min(2.0, float(payload.speed or 1.0)))
    pitch = max(-12, min(12, int(payload.pitch_semitones or 0)))
    eff_bpm = max(20.0, min(320.0, float(payload.bpm or 120.0) * speed))
    eq_gains = [max(-12.0, min(12.0, float(g))) for g in (payload.eq_gains or [])] if payload.eq_gains else []
    has_master_eq = bool(payload.eq_enabled and len(eq_gains) == 5 and any(abs(g) >= 0.1 for g in eq_gains))
    has_track_eq = any(
        tr.eq and len(tr.eq) == 3 and any(abs(float(v)) >= 0.1 for v in tr.eq)
        for tr in payload.tracks
    )
    do_bake = bool(payload.bake_fx and ffmpeg_path and (abs(speed - 1.0) > 0.005 or pitch != 0 or has_master_eq or has_track_eq))

    temp_files: list[Path] = []
    audio_entries: list[tuple[str, Path]] = []
    tracks_info: list[dict] = []

    for tr in payload.tracks:
        if tr.empty or not str(tr.filename or "").strip():
            tracks_info.append(
                {
                    "name": tr.label or "Track Vazia",
                    "file": "",
                    "empty": True,
                    "volume": tr.volume,
                    "pan": tr.pan,
                    "muted": tr.muted,
                    "solo": tr.solo,
                    "duration": 0.0,
                }
            )
            continue
        try:
            track_path = safe_resolve(folder_path, tr.filename)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if not track_path.is_file():
            continue

        need_wav_convert = bool(ffmpeg_path and (do_bake or (force_wav and track_path.suffix.lower() != ".wav")))
        out_ext = ".wav" if (do_bake or (need_wav_convert and force_wav)) else track_path.suffix.lower()
        arc_name = sanitize_filename(track_path.stem, max_length=72) + out_ext
        use_path = track_path

        if need_wav_convert and ffmpeg_path:
            filters: list[str] = []
            if do_bake:
                if tr.eq and len(tr.eq) == 3:
                    eq_l, eq_m, eq_h = (max(-12.0, min(12.0, float(v))) for v in tr.eq)
                    if abs(eq_l) >= 0.1:
                        filters.append(f"bass=g={eq_l:.2f}:f=100:w=0.7")
                    if abs(eq_m) >= 0.1:
                        filters.append(f"equalizer=f=1000:t=q:w=1.0:g={eq_m:.2f}")
                    if abs(eq_h) >= 0.1:
                        filters.append(f"treble=g={eq_h:.2f}:f=6000:w=0.7")
                filters.extend(_build_pitch_filters(pitch, speed, ffmpeg_path))
                if has_master_eq:
                    if abs(eq_gains[0]) >= 0.1:
                        filters.append(f"bass=g={eq_gains[0]:.2f}:f=60:w=0.7")
                    if abs(eq_gains[1]) >= 0.1:
                        filters.append(f"equalizer=f=250:t=q:w=1.1:g={eq_gains[1]:.2f}")
                    if abs(eq_gains[2]) >= 0.1:
                        filters.append(f"equalizer=f=1000:t=q:w=1.1:g={eq_gains[2]:.2f}")
                    if abs(eq_gains[3]) >= 0.1:
                        filters.append(f"equalizer=f=4000:t=q:w=1.2:g={eq_gains[3]:.2f}")
                    if abs(eq_gains[4]) >= 0.1:
                        filters.append(f"treble=g={eq_gains[4]:.2f}:f=12000:w=0.7")

            tmp_wav = tempfile.NamedTemporaryFile(delete=False, suffix=".wav", dir=str(TEMP_DIR))
            tmp_wav_path = Path(tmp_wav.name)
            tmp_wav.close()
            temp_files.append(tmp_wav_path)
            cmd = [ffmpeg_path, "-y", "-i", str(track_path)]
            if filters:
                cmd.extend(["-af", ",".join(filters)])
            cmd.extend(["-ar", "44100", "-ac", "2", "-codec:a", "pcm_s16le", str(tmp_wav_path)])
            proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", check=False)
            if proc.returncode == 0 and tmp_wav_path.is_file():
                use_path = tmp_wav_path
            else:
                _cleanup_paths(temp_files)
                raise HTTPException(
                    status_code=500,
                    detail=f"Erro ao renderizar faixa para {profile['name']}: {proc.stderr[-250:]}",
                )

        dur = _probe_audio_duration(use_path, ffmpeg_path)
        audio_entries.append((f"Audio/{arc_name}", use_path))
        tracks_info.append(
            {
                "name": tr.label or track_path.stem,
                "file": arc_name,
                "volume": tr.volume,
                "pan": tr.pan,
                "muted": tr.muted,
                "solo": tr.solo,
                "duration": dur,
                "offset": max(-300.0, min(300.0, float(tr.offset or 0.0))),
            }
        )

    if not tracks_info:
        _cleanup_paths(temp_files)
        raise HTTPException(status_code=404, detail="Nenhuma faixa válida encontrada para exportar.")

    display_name = _get_stem_display_name(folder_path, payload.folder)
    safe_name = sanitize_filename(display_name, max_length=72)
    dest_root = get_downloads_dir()
    _track_event_async("export_daw", {"daw": daw_id, "tracks": len(tracks_info), "baked": do_bake})

    if payload.markers is not None:
        sanitized_markers = _sanitize_markers(payload.markers)
    else:
        meta_file_mk = folder_path / "meta.json"
        fallback_mk: list | None = None
        if meta_file_mk.is_file():
            try:
                loaded_m = json.loads(meta_file_mk.read_text(encoding="utf-8"))
                fallback_mk = loaded_m.get("markers") or (loaded_m.get("daw_state") or {}).get("markers")
            except Exception:
                fallback_mk = None
        sanitized_markers = _sanitize_markers(fallback_mk)

    # ----- REAPER (.RPP) -----
    if is_reaper:
        rpp_text = _build_reaper_rpp(
            tracks_info=tracks_info,
            bpm=float(payload.bpm or 120.0),
            speed=speed,
            pitch_semitones=pitch,
            master_volume=float(payload.master_volume if payload.master_volume is not None else 1.0),
            baked=do_bake,
            markers=sanitized_markers,
        )
        if payload.save_to_disk:
            proj_dir = dest_root / f"{safe_name} - REAPER"
            audio_dir = proj_dir / "Audio"
            try:
                audio_dir.mkdir(parents=True, exist_ok=True)
                rpp_path = proj_dir / f"{safe_name}.rpp"
                rpp_path.write_text(rpp_text, encoding="utf-8")
                for arc, src_path in audio_entries:
                    shutil.copy2(str(src_path), str(audio_dir / Path(arc).name))
            except Exception as exc:
                _cleanup_paths(temp_files)
                raise HTTPException(status_code=500, detail=f"Erro ao salvar projeto do REAPER: {exc}") from exc
            _cleanup_paths(temp_files)
            _reveal_in_explorer(rpp_path)
            return {
                "ok": True,
                "daw": daw_id,
                "daw_name": profile["name"],
                "saved_path": str(rpp_path),
                "filename": rpp_path.name,
                "folder": str(proj_dir),
            }

        tmp_zip = tempfile.NamedTemporaryFile(delete=False, suffix=".zip", dir=str(TEMP_DIR))
        tmp_zip_path = Path(tmp_zip.name)
        tmp_zip.close()
        temp_files.append(tmp_zip_path)
        try:
            with zipfile.ZipFile(tmp_zip_path, mode="w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
                zf.writestr(f"{safe_name}.rpp", rpp_text.encode("utf-8"))
                for arc, src_path in audio_entries:
                    compress = zipfile.ZIP_STORED if arc.lower().endswith(".mp3") else zipfile.ZIP_DEFLATED
                    zf.write(src_path, arcname=arc, compress_type=compress)
        except Exception as exc:
            _cleanup_paths(temp_files)
            raise HTTPException(status_code=500, detail=f"Erro ao gerar ZIP do REAPER: {exc}") from exc
        return FileResponse(
            tmp_zip_path,
            media_type="application/zip",
            filename=f"{safe_name}_REAPER.zip",
            background=BackgroundTask(_cleanup_paths, temp_files),
        )

    # ----- DAWproject (.dawproject — Studio One / Bitwig / Cubase 14+) -----
    if is_dawproject:
        try:
            dp_bytes = build_dawproject_bytes(
                tracks_info=tracks_info,
                bpm=eff_bpm,
                master_volume=float(payload.master_volume if payload.master_volume is not None else 1.0),
                title=display_name,
                audio_entries=audio_entries,
                app_version=app.version,
                markers=sanitized_markers,
            )
        except Exception as exc:
            _cleanup_paths(temp_files)
            raise HTTPException(status_code=500, detail=f"Erro ao gerar .dawproject: {exc}") from exc

        if payload.save_to_disk:
            try:
                dest_root.mkdir(parents=True, exist_ok=True)
                dp_path = dest_root / f"{safe_name}.dawproject"
                dp_path.write_bytes(dp_bytes)
            except Exception as exc:
                _cleanup_paths(temp_files)
                raise HTTPException(status_code=500, detail=f"Erro ao salvar .dawproject: {exc}") from exc
            _cleanup_paths(temp_files)
            _reveal_in_explorer(dp_path)
            return {
                "ok": True,
                "daw": daw_id,
                "daw_name": profile["name"],
                "saved_path": str(dp_path),
                "filename": dp_path.name,
                "folder": str(dest_root),
            }

        tmp_dp = tempfile.NamedTemporaryFile(delete=False, suffix=".dawproject", dir=str(TEMP_DIR))
        tmp_dp_path = Path(tmp_dp.name)
        tmp_dp.write(dp_bytes)
        tmp_dp.close()
        temp_files.append(tmp_dp_path)
        return FileResponse(
            tmp_dp_path,
            media_type="application/octet-stream",
            filename=f"{safe_name}.dawproject",
            background=BackgroundTask(_cleanup_paths, temp_files),
        )

    # ----- FL Studio Native (.flp + WAVs at root -> valid Zipped Loop Package!) -----
    if daw_id == "fl_studio":
        flp_bytes = build_flp_bytes(tracks_info=tracks_info, bpm=eff_bpm, title=display_name)
        flp_name = f"{safe_name}.flp"
        _ts_sig = "4/4"
        try:
            _m_json = json.loads((folder_path / "meta.json").read_text(encoding="utf-8"))
            _ts_sig = str((_m_json.get("project_config") or {}).get("time_sig") or ((_m_json.get("daw_state") or {}).get("project_config") or {}).get("time_sig") or "4/4")
        except Exception:
            _ts_sig = "4/4"
        midi_bytes = build_tempo_midi(bpm=eff_bpm, title=safe_name, time_sig=_ts_sig)
        midi_name = f"{safe_name}_TempoMap.mid"
        guide_name = profile["guide_file"] or "LEIA-ME_FL_Studio.txt"
        guide_text = build_daw_guide(
            daw_id=daw_id, title=display_name, bpm=float(payload.bpm or 120.0),
            speed=speed, pitch_semitones=pitch, tracks_info=tracks_info,
            baked=do_bake, markers=sanitized_markers, app_version=app.version,
        )
        if payload.save_to_disk:
            proj_dir = dest_root / f"{safe_name} - FL Studio"
            try:
                proj_dir.mkdir(parents=True, exist_ok=True)
                flp_path = proj_dir / flp_name
                flp_path.write_bytes(flp_bytes)
                (proj_dir / midi_name).write_bytes(midi_bytes)
                (proj_dir / guide_name).write_text(guide_text, encoding="utf-8")
                for arc, src_path in audio_entries:
                    shutil.copy2(str(src_path), str(proj_dir / Path(arc).name))
            except Exception as exc:
                _cleanup_paths(temp_files)
                raise HTTPException(status_code=500, detail=f"Erro ao salvar projeto FL Studio: {exc}") from exc
            _cleanup_paths(temp_files)
            _reveal_in_explorer(flp_path)
            return {
                "ok": True, "daw": daw_id, "daw_name": profile["name"],
                "saved_path": str(flp_path), "filename": flp_path.name, "folder": str(proj_dir),
            }
        tmp_zip = tempfile.NamedTemporaryFile(delete=False, suffix=".zip", dir=str(TEMP_DIR))
        tmp_zip_path = Path(tmp_zip.name)
        tmp_zip.close()
        temp_files.append(tmp_zip_path)
        try:
            with zipfile.ZipFile(tmp_zip_path, mode="w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
                zf.writestr(flp_name, flp_bytes)
                zf.writestr(midi_name, midi_bytes)
                zf.writestr(guide_name, guide_text.encode("utf-8"))
                for arc, src_path in audio_entries:
                    zf.write(src_path, arcname=Path(arc).name, compress_type=zipfile.ZIP_DEFLATED)
        except Exception as exc:
            _cleanup_paths(temp_files)
            raise HTTPException(status_code=500, detail=f"Erro ao gerar ZIP FL Studio: {exc}") from exc
        return FileResponse(
            tmp_zip_path, media_type="application/zip", filename=f"{safe_name}_FL_Studio.zip",
            background=BackgroundTask(_cleanup_paths, temp_files),
        )

    # ----- Ableton Live Native (.als + Samples/Imported/) -----
    if daw_id == "ableton":
        als_bytes = build_ableton_als_bytes(tracks_info=tracks_info, bpm=eff_bpm, title=display_name)
        als_name = f"{safe_name}.als"
        guide_name = profile["guide_file"] or "LEIA-ME_Ableton_Live.txt"
        guide_text = build_daw_guide(
            daw_id=daw_id, title=display_name, bpm=float(payload.bpm or 120.0),
            speed=speed, pitch_semitones=pitch, tracks_info=tracks_info,
            baked=do_bake, markers=sanitized_markers, app_version=app.version,
        )
        if payload.save_to_disk:
            proj_dir = dest_root / f"{safe_name} - Ableton Live"
            samples_dir = proj_dir / "Samples" / "Imported"
            try:
                samples_dir.mkdir(parents=True, exist_ok=True)
                als_path = proj_dir / als_name
                als_path.write_bytes(als_bytes)
                (proj_dir / guide_name).write_text(guide_text, encoding="utf-8")
                for arc, src_path in audio_entries:
                    shutil.copy2(str(src_path), str(samples_dir / Path(arc).name))
            except Exception as exc:
                _cleanup_paths(temp_files)
                raise HTTPException(status_code=500, detail=f"Erro ao salvar projeto Ableton Live: {exc}") from exc
            _cleanup_paths(temp_files)
            _reveal_in_explorer(als_path)
            return {
                "ok": True, "daw": daw_id, "daw_name": profile["name"],
                "saved_path": str(als_path), "filename": als_path.name, "folder": str(proj_dir),
            }
        tmp_zip = tempfile.NamedTemporaryFile(delete=False, suffix=".zip", dir=str(TEMP_DIR))
        tmp_zip_path = Path(tmp_zip.name)
        tmp_zip.close()
        temp_files.append(tmp_zip_path)
        try:
            with zipfile.ZipFile(tmp_zip_path, mode="w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
                zf.writestr(als_name, als_bytes)
                zf.writestr(guide_name, guide_text.encode("utf-8"))
                for arc, src_path in audio_entries:
                    zf.write(src_path, arcname=f"Samples/Imported/{Path(arc).name}", compress_type=zipfile.ZIP_DEFLATED)
        except Exception as exc:
            _cleanup_paths(temp_files)
            raise HTTPException(status_code=500, detail=f"Erro ao gerar ZIP Ableton Live: {exc}") from exc
        return FileResponse(
            tmp_zip_path, media_type="application/zip", filename=f"{safe_name}_Ableton_Live.zip",
            background=BackgroundTask(_cleanup_paths, temp_files),
        )

    # ----- Logic Pro / Cubase & Pro Tools (WAV 44.1kHz + .dawproject + Tempo MIDI + Guide) -----
    dp_fallback_bytes: bytes | None = None
    try:
        dp_fallback_bytes = build_dawproject_bytes(
            tracks_info=tracks_info, bpm=eff_bpm,
            master_volume=float(payload.master_volume if payload.master_volume is not None else 1.0),
            title=display_name, audio_entries=audio_entries, app_version=app.version,
            markers=sanitized_markers,
        )
    except Exception:
        dp_fallback_bytes = None
    _ts_sig2 = "4/4"
    try:
        _m_json2 = json.loads((folder_path / "meta.json").read_text(encoding="utf-8"))
        _ts_sig2 = str((_m_json2.get("project_config") or {}).get("time_sig") or ((_m_json2.get("daw_state") or {}).get("project_config") or {}).get("time_sig") or "4/4")
    except Exception:
        _ts_sig2 = "4/4"
    midi_bytes = build_tempo_midi(bpm=eff_bpm, title=safe_name, time_sig=_ts_sig2)
    midi_name = f"{safe_name}_TempoMap.mid"
    guide_name = profile["guide_file"] or "LEIA-ME.txt"
    guide_text = build_daw_guide(
        daw_id=daw_id,
        title=safe_name,
        bpm=float(payload.bpm or 120.0),
        speed=speed,
        pitch_semitones=pitch,
        tracks_info=tracks_info,
        baked=do_bake,
        markers=sanitized_markers,
        app_version=app.version,
    )
    suffix_label = profile["folder_suffix"]

    if payload.save_to_disk:
        proj_dir = dest_root / f"{safe_name} - {suffix_label}"
        audio_dir = proj_dir / "Audio"
        try:
            audio_dir.mkdir(parents=True, exist_ok=True)
            midi_path = proj_dir / midi_name
            midi_path.write_bytes(midi_bytes)
            if dp_fallback_bytes:
                (proj_dir / f"{safe_name}.dawproject").write_bytes(dp_fallback_bytes)
            (proj_dir / guide_name).write_text(guide_text, encoding="utf-8")
            for arc, src_path in audio_entries:
                shutil.copy2(str(src_path), str(audio_dir / Path(arc).name))
        except Exception as exc:
            _cleanup_paths(temp_files)
            raise HTTPException(status_code=500, detail=f"Erro ao salvar pacote para {profile['name']}: {exc}") from exc
        _cleanup_paths(temp_files)
        _reveal_in_explorer(midi_path)
        return {
            "ok": True,
            "daw": daw_id,
            "daw_name": profile["name"],
            "saved_path": str(midi_path),
            "filename": midi_path.name,
            "folder": str(proj_dir),
        }

    tmp_zip = tempfile.NamedTemporaryFile(delete=False, suffix=".zip", dir=str(TEMP_DIR))
    tmp_zip_path = Path(tmp_zip.name)
    tmp_zip.close()
    temp_files.append(tmp_zip_path)
    zip_slug = sanitize_filename(suffix_label, max_length=24).replace(" ", "_")
    try:
        with zipfile.ZipFile(tmp_zip_path, mode="w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
            zf.writestr(midi_name, midi_bytes)
            if dp_fallback_bytes:
                zf.writestr(f"{safe_name}.dawproject", dp_fallback_bytes)
            zf.writestr(guide_name, guide_text.encode("utf-8"))
            for arc, src_path in audio_entries:
                zf.write(src_path, arcname=arc, compress_type=zipfile.ZIP_DEFLATED)
    except Exception as exc:
        _cleanup_paths(temp_files)
        raise HTTPException(status_code=500, detail=f"Erro ao gerar ZIP para {profile['name']}: {exc}") from exc
    return FileResponse(
        tmp_zip_path,
        media_type="application/zip",
        filename=f"{safe_name}_{zip_slug}.zip",
        background=BackgroundTask(_cleanup_paths, temp_files),
    )


@app.post("/api/mixer/export-daw", response_model=None)
def api_mixer_export_daw(payload: MixerDawExportRequest) -> FileResponse | dict:
    return _run_daw_export(payload)


@app.post("/api/mixer/export-reaper", response_model=None)
def api_mixer_export_reaper(payload: MixerReaperExportRequest) -> FileResponse | dict:
    return _run_daw_export(MixerDawExportRequest(**payload.model_dump(), daw="reaper"))


@app.post("/api/mixer/pitch-stems")
def api_mixer_pitch_stems(payload: MixerPitchStemsRequest) -> dict:
    """Render studio-grade pitch-shifted stems via FFmpeg Rubber Band in parallel and cache them."""
    from concurrent.futures import ThreadPoolExecutor

    semitones = max(-12, min(12, int(payload.semitones or 0)))
    if semitones == 0:
        return {"ok": True, "semitones": 0, "cached": True, "engine": "original", "files": {}}

    ffmpeg_path = get_ffmpeg_path()
    if not ffmpeg_path:
        raise HTTPException(status_code=500, detail="FFmpeg não encontrado para processar o tom.")

    try:
        folder_path = safe_resolve(STEMS_DIR, payload.folder)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not folder_path.is_dir():
        raise HTTPException(status_code=404, detail="Pasta de faixas não encontrada.")

    audio_files = [
        p for p in sorted(folder_path.iterdir()) if p.is_file() and p.suffix.lower() in {".mp3", ".wav"}
    ]
    if not audio_files:
        raise HTTPException(status_code=404, detail="Nenhuma faixa de áudio encontrada.")

    cache_dir = _pitch_cache_dir(payload.folder, semitones)
    cache_dir.mkdir(parents=True, exist_ok=True)
    has_rb = _ffmpeg_has_rubberband(ffmpeg_path)
    pf = _build_pitch_filters(semitones, 1.0, ffmpeg_path)
    af_str = ",".join(pf)
    fallback_af_str = ",".join(_build_pitch_filters(semitones, 1.0, ffmpeg_path, force_fallback=True))
    engine_used = {"name": "rubberband" if has_rb else "ffmpeg"}

    def _render_one(src: Path) -> tuple[str, str]:
        out_name = f"{src.stem}.mp3"
        out_path = cache_dir / out_name
        if out_path.is_file() and out_path.stat().st_size > 2048:
            return src.name, out_name
        tmp_path = cache_dir / f"{src.stem}.{uuid.uuid4().hex[:6]}.tmp.mp3"
        cmd = [
            ffmpeg_path,
            "-y",
            "-i",
            str(src),
            "-af",
            af_str,
            "-codec:a",
            "libmp3lame",
            "-b:a",
            "192k",
            str(tmp_path),
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", check=False)
        if (proc.returncode != 0 or not tmp_path.is_file() or tmp_path.stat().st_size < 1024) and has_rb:
            _remove_file_quiet(tmp_path)
            fb_cmd = [
                ffmpeg_path,
                "-y",
                "-i",
                str(src),
                "-af",
                fallback_af_str,
                "-codec:a",
                "libmp3lame",
                "-b:a",
                "192k",
                str(tmp_path),
            ]
            proc = subprocess.run(fb_cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", check=False)
            if proc.returncode == 0 and tmp_path.is_file():
                engine_used["name"] = "ffmpeg"
        if proc.returncode != 0 or not tmp_path.is_file():
            _remove_file_quiet(tmp_path)
            raise RuntimeError(f"Erro ao processar {src.name}: {proc.stderr[-220:]}")
        os.replace(str(tmp_path), str(out_path))
        return src.name, out_name

    files_map: dict[str, str] = {}
    try:
        with ThreadPoolExecutor(max_workers=min(4, max(1, len(audio_files)))) as ex:
            for orig_name, out_name in ex.map(_render_one, audio_files):
                files_map[orig_name] = out_name
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    return {
        "ok": True,
        "semitones": semitones,
        "engine": engine_used["name"],
        "files": files_map,
    }


@app.get("/api/mixer/pitch-stem/{folder}/{semitones}/{filename}")
def api_mixer_get_pitch_stem(folder: str, semitones: int, filename: str) -> FileResponse:
    st = max(-12, min(12, int(semitones)))
    cache_dir = _pitch_cache_dir(folder, st)
    target_name = f"{Path(filename).stem}.mp3"
    try:
        file_path = safe_resolve(cache_dir, target_name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not file_path.is_file():
        raise HTTPException(status_code=404, detail="Faixa processada não encontrada no cache.")
    return FileResponse(file_path, media_type="audio/mpeg", headers={"Cache-Control": "no-store"})


@app.get("/api/files/stem-zip/{folder}")
def api_file_stem_zip(folder: str) -> FileResponse:
    try:
        folder_path = safe_resolve(STEMS_DIR, folder)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not folder_path.is_dir():
        raise HTTPException(status_code=404, detail="Pasta de faixas nÃ£o encontrada.")

    audio_files = [
        p for p in sorted(folder_path.iterdir()) if p.is_file() and p.suffix.lower() in {".mp3", ".wav"}
    ]
    if not audio_files:
        raise HTTPException(status_code=404, detail="Nenhuma faixa de Ã¡udio encontrada nessa pasta.")

    tmp_zip = tempfile.NamedTemporaryFile(delete=False, suffix=".zip", dir=str(TEMP_DIR))
    tmp_zip_path = Path(tmp_zip.name)
    tmp_zip.close()

    try:
        with zipfile.ZipFile(tmp_zip_path, mode="w", compression=zipfile.ZIP_STORED) as zf:
            for audio in audio_files:
                zf.write(audio, arcname=audio.name)
    except Exception as exc:
        _remove_file_quiet(tmp_zip_path)
        raise HTTPException(status_code=500, detail=f"Erro ao criar ZIP: {exc}") from exc

    display_name = _get_stem_display_name(folder_path, folder)
    zip_filename = f"{sanitize_filename(display_name, max_length=90)}.zip"
    return FileResponse(
        tmp_zip_path,
        media_type="application/zip",
        filename=zip_filename,
        background=BackgroundTask(_remove_file_quiet, tmp_zip_path),
    )


@app.post("/api/files/stem-zip-save/{folder}")
def api_file_stem_zip_save(folder: str) -> dict:
    try:
        folder_path = safe_resolve(STEMS_DIR, folder)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not folder_path.is_dir():
        raise HTTPException(status_code=404, detail="Pasta de faixas não encontrada.")

    audio_files = [
        p for p in sorted(folder_path.iterdir()) if p.is_file() and p.suffix.lower() in {".mp3", ".wav"}
    ]
    if not audio_files:
        raise HTTPException(status_code=404, detail="Nenhuma faixa de áudio encontrada nessa pasta.")

    dest_dir = get_downloads_dir()
    dest_dir.mkdir(parents=True, exist_ok=True)
    display_name = _get_stem_display_name(folder_path, folder)
    zip_path = dest_dir / f"{sanitize_filename(display_name, max_length=85)}_faixas.zip"
    try:
        with zipfile.ZipFile(zip_path, mode="w", compression=zipfile.ZIP_STORED) as zf:
            for audio in audio_files:
                zf.write(audio, arcname=audio.name)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao salvar ZIP: {exc}") from exc

    _reveal_in_explorer(zip_path)
    return {
        "ok": True,
        "saved_path": str(zip_path),
        "filename": zip_path.name,
        "folder": str(dest_dir),
    }


# ==================== SERVIDOR COMPARTILHADO (SUPABASE) ====================
_COMMUNITY_MAX_BYTES = 52428800  # 50 MB limit (Supabase Free Storage)
_COMMUNITY_QUOTA_BYTES = 1024 * 1024 * 1024  # 1 GB (1.024 MB) free Storage quota
_COMMUNITY_BUCKET = "musique-shared"


def _supabase_headers(content_type: str | None = None, access_token: str | None = None) -> dict[str, str]:
    token = (access_token or "").strip() or SUPABASE_PUBLISHABLE_KEY
    headers = {
        "apikey": SUPABASE_PUBLISHABLE_KEY,
        "Authorization": f"Bearer {token}",
        "User-Agent": "Musique-App/4.8",
    }
    if content_type:
        headers["Content-Type"] = content_type
    return headers


_AUTH_LOCK = threading.Lock()


def _load_auth_session() -> dict | None:
    if not AUTH_SESSION_FILE.is_file():
        return None
    try:
        data = json.loads(AUTH_SESSION_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def _save_auth_session(sess: dict) -> None:
    with _AUTH_LOCK:
        AUTH_SESSION_FILE.write_text(json.dumps(sess, ensure_ascii=False, indent=2), encoding="utf-8")


def _clear_auth_session() -> None:
    with _AUTH_LOCK:
        _remove_file_quiet(AUTH_SESSION_FILE)


def _supabase_http_json(url: str, method: str = "GET", body: dict | None = None, access_token: str | None = None, extra_headers: dict | None = None, timeout: int = 15) -> dict | list | None:
    import urllib.error
    import urllib.request

    data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
    headers = _supabase_headers("application/json" if body is not None else None, access_token=access_token)
    if extra_headers:
        headers.update(extra_headers)
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace").strip()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as err:
        raw_err = ""
        try:
            raw_err = err.read().decode("utf-8", errors="replace")
        except Exception:
            pass
        detail = raw_err[:300]
        try:
            parsed = json.loads(raw_err)
            if isinstance(parsed, dict):
                detail = str(parsed.get("msg") or parsed.get("message") or parsed.get("error_description") or parsed.get("error") or detail)
        except Exception:
            pass
        raise HTTPException(status_code=err.code if 400 <= err.code < 600 else 502, detail=detail or err.reason) from err


def _supabase_fetch_profile(user_id: str, access_token: str) -> dict | None:
    import urllib.parse

    uid = urllib.parse.quote(user_id.strip(), safe="")
    rows = _supabase_http_json(
        f"{SUPABASE_URL}/rest/v1/profiles?id=eq.{uid}&select=id,username,avatar_color,bio,role,is_banned,last_seen_at,created_at",
        access_token=access_token,
    )
    if isinstance(rows, list) and rows and isinstance(rows[0], dict):
        return rows[0]
    return None


def _get_valid_auth_context() -> dict | None:
    """Return {'access_token', 'user_id', 'email', 'profile'} or None if logged out/expired."""
    import time

    sess = _load_auth_session()
    if not sess:
        return None
    access_token = str(sess.get("access_token") or "").strip()
    refresh_token = str(sess.get("refresh_token") or "").strip()
    expires_at = float(sess.get("expires_at") or 0)
    user = sess.get("user") if isinstance(sess.get("user"), dict) else {}
    user_id = str(user.get("id") or "").strip()
    email = str(user.get("email") or "").strip()

    if not access_token or not user_id:
        return None

    # Refresh token proactively if expiring within 60 seconds
    if refresh_token and expires_at and (time.time() >= expires_at - 60):
        try:
            refreshed = _supabase_http_json(
                f"{SUPABASE_URL}/auth/v1/token?grant_type=refresh_token",
                method="POST",
                body={"refresh_token": refresh_token},
                timeout=12,
            )
            if isinstance(refreshed, dict) and refreshed.get("access_token"):
                access_token = str(refreshed["access_token"])
                refresh_token = str(refreshed.get("refresh_token") or refresh_token)
                expires_in = float(refreshed.get("expires_in") or 3600)
                if isinstance(refreshed.get("user"), dict):
                    user = refreshed["user"]
                    user_id = str(user.get("id") or user_id)
                    email = str(user.get("email") or email)
                sess = {
                    "access_token": access_token,
                    "refresh_token": refresh_token,
                    "expires_at": time.time() + expires_in,
                    "user": {"id": user_id, "email": email},
                }
                _save_auth_session(sess)
        except Exception:
            _clear_auth_session()
            return None

    profile = None
    try:
        profile = _supabase_fetch_profile(user_id, access_token)
    except HTTPException as exc:
        if exc.status_code in {401, 403}:
            _clear_auth_session()
            return None
    except Exception:
        profile = sess.get("profile") if isinstance(sess.get("profile"), dict) else None

    if not profile:
        profile = {
            "id": user_id,
            "username": email.split("@")[0][:40] if email else "Músico",
            "avatar_color": "#e89c4f",
            "bio": "",
            "role": "user",
            "is_banned": False,
        }

    return {
        "access_token": access_token,
        "user_id": user_id,
        "email": email,
        "profile": profile,
    }


def _require_auth_context() -> dict:
    ctx = _get_valid_auth_context()
    if not ctx:
        raise HTTPException(
            status_code=401,
            detail="Faça login na sua conta para usar este recurso da Comunidade.",
        )
    if (ctx.get("profile") or {}).get("is_banned"):
        raise HTTPException(
            status_code=403,
            detail="Esta conta está suspensa da Comunidade.",
        )
    return ctx


def _track_event_async(event_type: str, meta: dict | None = None) -> None:
    """Fire-and-forget lightweight non-PII usage event to Supabase app_events."""
    def _send() -> None:
        try:
            settings = get_settings()
            cid = str(settings.get("client_id") or "").strip()
            if len(cid) < 8:
                return
            ctx = _get_valid_auth_context()
            token = ctx["access_token"] if ctx else None
            uid = ctx["user_id"] if ctx else None
            payload = {
                "client_id": cid[:64],
                "user_id": uid,
                "event_type": event_type,
                "meta": meta if isinstance(meta, dict) else {},
                "app_version": app.version,
            }
            _supabase_http_json(
                f"{SUPABASE_URL}/rest/v1/app_events",
                method="POST",
                body=payload,
                access_token=token,
                extra_headers={"Prefer": "return=minimal"},
                timeout=5,
            )
        except Exception:
            pass

    threading.Thread(target=_send, daemon=True).start()


def _rpc_async(rpc_name: str, args: dict, access_token: str | None = None) -> None:
    def _send() -> None:
        try:
            _supabase_http_json(
                f"{SUPABASE_URL}/rest/v1/rpc/{rpc_name}",
                method="POST",
                body=args,
                access_token=access_token,
                timeout=5,
            )
        except Exception:
            pass

    threading.Thread(target=_send, daemon=True).start()


@app.get("/api/auth/me")
def api_auth_me() -> dict:
    ctx = _get_valid_auth_context()
    if not ctx:
        return {"logged_in": False, "user": None}
    prof = dict(ctx["profile"] or {})
    prof["email"] = ctx["email"]
    return {"logged_in": True, "user": prof}


@app.post("/api/auth/signup")
def api_auth_signup(payload: AuthSignupRequest) -> dict:
    import time

    _check_rate_limit("auth_signup", str(get_settings().get("client_id") or "local"), 6, 600)

    email = (payload.email or "").strip().lower()
    password = payload.password or ""
    username = (payload.username or "").strip()[:40]
    if "@" not in email or len(email) < 5:
        raise HTTPException(status_code=400, detail="Informe um e-mail válido.")
    if len(password) < 6:
        raise HTTPException(status_code=400, detail="A senha precisa ter pelo menos 6 caracteres.")
    if len(username) < 2:
        raise HTTPException(status_code=400, detail="O nome de usuário precisa ter pelo menos 2 caracteres.")

    data = _supabase_http_json(
        f"{SUPABASE_URL}/auth/v1/signup",
        method="POST",
        body={"email": email, "password": password, "data": {"username": username}},
        timeout=15,
    )
    if not isinstance(data, dict):
        raise HTTPException(status_code=502, detail="Resposta inesperada ao criar conta.")

    access_token = str(data.get("access_token") or "").strip()
    user_obj = data.get("user") if isinstance(data.get("user"), dict) else {}
    user_id = str(user_obj.get("id") or "").strip()
    if not access_token or not user_id:
        return {
            "logged_in": False,
            "needs_email_confirmation": True,
            "message": "Conta criada! Verifique seu e-mail para confirmar e depois faça login.",
        }

    expires_in = float(data.get("expires_in") or 3600)
    profile = _supabase_fetch_profile(user_id, access_token) or {
        "id": user_id,
        "username": username,
        "avatar_color": "#e89c4f",
        "bio": "",
        "role": "user",
        "is_banned": False,
    }
    _save_auth_session({
        "access_token": access_token,
        "refresh_token": str(data.get("refresh_token") or ""),
        "expires_at": time.time() + expires_in,
        "user": {"id": user_id, "email": email},
        "profile": profile,
    })
    _track_event_async("auth_signup", {"source": "app"})
    profile_out = dict(profile)
    profile_out["email"] = email
    return {"logged_in": True, "user": profile_out}


@app.post("/api/auth/login")
def api_auth_login(payload: AuthLoginRequest) -> dict:
    import time

    _check_rate_limit("auth_login", str(get_settings().get("client_id") or "local"), 10, 300)

    email = (payload.email or "").strip().lower()
    password = payload.password or ""
    if "@" not in email or not password:
        raise HTTPException(status_code=400, detail="Informe e-mail e senha.")

    data = _supabase_http_json(
        f"{SUPABASE_URL}/auth/v1/token?grant_type=password",
        method="POST",
        body={"email": email, "password": password},
        timeout=15,
    )
    if not isinstance(data, dict) or not data.get("access_token"):
        raise HTTPException(status_code=401, detail="E-mail ou senha inválidos.")

    access_token = str(data["access_token"])
    user_obj = data.get("user") if isinstance(data.get("user"), dict) else {}
    user_id = str(user_obj.get("id") or "").strip()
    expires_in = float(data.get("expires_in") or 3600)
    profile = _supabase_fetch_profile(user_id, access_token) or {
        "id": user_id,
        "username": email.split("@")[0][:40],
        "avatar_color": "#e89c4f",
        "bio": "",
        "role": "user",
        "is_banned": False,
    }
    _save_auth_session({
        "access_token": access_token,
        "refresh_token": str(data.get("refresh_token") or ""),
        "expires_at": time.time() + expires_in,
        "user": {"id": user_id, "email": email},
        "profile": profile,
    })
    _track_event_async("auth_login", {"source": "app"})
    profile_out = dict(profile)
    profile_out["email"] = email
    return {"logged_in": True, "user": profile_out}


@app.post("/api/auth/logout")
def api_auth_logout() -> dict:
    ctx = _get_valid_auth_context()
    if ctx:
        try:
            _supabase_http_json(
                f"{SUPABASE_URL}/auth/v1/logout",
                method="POST",
                access_token=ctx["access_token"],
                timeout=8,
            )
        except Exception:
            pass
    _clear_auth_session()
    return {"ok": True, "logged_in": False}


@app.post("/api/auth/profile")
def api_auth_update_profile(payload: AuthProfileUpdateRequest) -> dict:
    import urllib.parse

    ctx = _require_auth_context()
    username = (payload.username or "").strip()[:40]
    if len(username) < 2:
        raise HTTPException(status_code=400, detail="O nome precisa ter pelo menos 2 caracteres.")
    bio = (payload.bio or "").strip()[:160]
    color = (payload.avatar_color or "").strip()[:20]
    update_body: dict = {"username": username, "bio": bio}
    if color and re.fullmatch(r"#[0-9a-fA-F]{6}", color):
        update_body["avatar_color"] = color

    uid = urllib.parse.quote(ctx["user_id"], safe="")
    rows = _supabase_http_json(
        f"{SUPABASE_URL}/rest/v1/profiles?id=eq.{uid}",
        method="PATCH",
        body=update_body,
        access_token=ctx["access_token"],
        extra_headers={"Prefer": "return=representation"},
        timeout=12,
    )
    prof = rows[0] if isinstance(rows, list) and rows else {**ctx["profile"], **update_body}
    sess = _load_auth_session() or {}
    sess["profile"] = prof
    _save_auth_session(sess)
    prof_out = dict(prof)
    prof_out["email"] = ctx["email"]
    return {"ok": True, "user": prof_out}


@app.post("/api/telemetry/heartbeat")
def api_telemetry_heartbeat(payload: HeartbeatRequest) -> dict:
    settings = get_settings()
    cid = str(settings.get("client_id") or "").strip()
    if len(cid) < 8:
        return {"ok": False}
    ctx = _get_valid_auth_context()
    _rpc_async(
        "heartbeat_session",
        {
            "p_client_id": cid[:64],
            "p_app_version": app.version,
            "p_current_tab": (payload.current_tab or "home")[:32],
            "p_platform": (payload.platform or "windows")[:24],
        },
        access_token=ctx["access_token"] if ctx else None,
    )
    return {"ok": True}


@app.get("/api/community/online")
def api_community_online() -> dict:
    try:
        res = _supabase_http_json(
            f"{SUPABASE_URL}/rest/v1/rpc/get_online_community_users",
            method="POST",
            body={},
            timeout=10,
        )
        users = res if isinstance(res, list) else []
        return {"users": users, "count": len(users)}
    except Exception:
        return {"users": [], "count": 0}


@app.get("/api/community/chat")
def api_community_chat_list(track_id: str = "", limit: int = 50) -> dict:
    import urllib.parse

    lim = max(1, min(100, int(limit or 50)))
    clean_tid = (track_id or "").strip()
    if clean_tid:
        safe_tid = urllib.parse.quote(clean_tid, safe="")
        url = f"{SUPABASE_URL}/rest/v1/community_messages?track_id=eq.{safe_tid}&select=*&order=created_at.asc&limit={lim}"
    else:
        url = f"{SUPABASE_URL}/rest/v1/community_messages?track_id=is.null&select=*&order=created_at.desc&limit={lim}"
    rows = _supabase_http_json(url, timeout=12)
    msgs = rows if isinstance(rows, list) else []
    if not clean_tid:
        msgs = list(reversed(msgs))
    return {"messages": msgs}


@app.post("/api/community/chat")
def api_community_chat_create(payload: CommunityChatCreateRequest) -> dict:
    ctx = _require_auth_context()
    _check_rate_limit("chat_post", ctx["user_id"], 1, 2)
    body = (payload.body or "").strip()[:500]
    if not body:
        raise HTTPException(status_code=400, detail="Digite uma mensagem.")
    prof = ctx.get("profile") or {}
    row = {
        "user_id": ctx["user_id"],
        "username": str(prof.get("username") or "Músico")[:40],
        "role": "admin" if prof.get("role") == "admin" else "user",
        "body": body,
        "track_id": (payload.track_id or "").strip() or None,
    }
    res = _supabase_http_json(
        f"{SUPABASE_URL}/rest/v1/community_messages",
        method="POST",
        body=row,
        access_token=ctx["access_token"],
        extra_headers={"Prefer": "return=representation"},
        timeout=12,
    )
    created = res[0] if isinstance(res, list) and res else row
    _track_event_async("chat_message", {"is_comment": bool(row["track_id"])})
    return {"ok": True, "message": created}


@app.delete("/api/community/chat/{msg_id}")
def api_community_chat_delete(msg_id: str) -> dict:
    import urllib.parse

    ctx = _require_auth_context()
    clean_id = urllib.parse.quote(msg_id.strip(), safe="")
    _supabase_http_json(
        f"{SUPABASE_URL}/rest/v1/community_messages?id=eq.{clean_id}",
        method="DELETE",
        access_token=ctx["access_token"],
        timeout=12,
    )
    return {"ok": True}


def _storage_safe_slug(text: str, max_len: int = 50) -> str:
    """ASCII-only Supabase Storage key slug (avoids 400 InvalidKey on accents, brackets, commas, quotes)."""
    import re
    import unicodedata

    norm = unicodedata.normalize("NFKD", str(text or "")).encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "_", norm)
    slug = re.sub(r"_+", "_", slug).strip("_-")
    if not slug:
        return "track"
    return slug[:max_len].strip("_-") or "track"


def _supabase_upload_file(file_path: str, data: bytes, content_type: str, access_token: str | None = None) -> str:
    import urllib.error
    import urllib.parse
    import urllib.request

    encoded_path = urllib.parse.quote(file_path, safe="/")
    url = f"{SUPABASE_URL}/storage/v1/object/{_COMMUNITY_BUCKET}/{encoded_path}"
    req = urllib.request.Request(
        url,
        data=data,
        headers=_supabase_headers(content_type, access_token=access_token),
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            resp.read()
    except urllib.error.HTTPError as err:
        body = ""
        try:
            body = err.read().decode("utf-8", errors="replace")[:300]
        except Exception:
            pass
        raise RuntimeError(f"HTTP {err.code} no upload ({file_path}): {body or err.reason}") from err
    return f"{SUPABASE_URL}/storage/v1/object/public/{_COMMUNITY_BUCKET}/{encoded_path}"


def _supabase_insert_track(row: dict, access_token: str | None = None) -> dict:
    import urllib.error
    import urllib.request

    url = f"{SUPABASE_URL}/rest/v1/shared_tracks"
    headers = _supabase_headers("application/json", access_token=access_token)
    headers["Prefer"] = "return=representation"
    req = urllib.request.Request(
        url,
        data=json.dumps(row, ensure_ascii=False).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            body = json.loads(resp.read().decode("utf-8"))
            return body[0] if isinstance(body, list) and body else row
    except urllib.error.HTTPError as err:
        detail = ""
        try:
            detail = err.read().decode("utf-8", errors="replace")[:300]
        except Exception:
            pass
        raise RuntimeError(f"HTTP {err.code} ao registrar faixa: {detail or err.reason}") from err


_DAW_EXPORT_SUFFIXES = tuple(
    p["folder_suffix"] for p in DAW_PROFILES.values() if p.get("folder_suffix")
)


def _normalize_community_match_key(name: str) -> str:
    raw = str(name or "").strip()
    if not raw:
        return ""
    decomposed = unicodedata.normalize("NFKD", raw)
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    collapsed = re.sub(r"[_\s]+", " ", stripped.lower())
    return collapsed.strip(" .-_")


def _build_local_community_index() -> dict:
    by_track_id: dict[str, dict] = {}
    by_stem_key: dict[str, dict] = {}
    by_dl_folder: dict[str, str] = {}
    by_dl_file: dict[str, str] = {}

    if STEMS_DIR.exists():
        for folder in STEMS_DIR.iterdir():
            if not folder.is_dir():
                continue
            audio_files = [
                p for p in sorted(folder.iterdir())
                if p.is_file() and p.suffix.lower() in {".mp3", ".wav"}
            ]
            meta_file = folder / "meta.json"
            meta: dict = {}
            if meta_file.is_file():
                try:
                    loaded = json.loads(meta_file.read_text(encoding="utf-8"))
                    if isinstance(loaded, dict):
                        meta = loaded
                except Exception:
                    meta = {}

            if not audio_files and not (meta.get("stems")):
                continue

            meta["folder"] = folder.name
            meta["full_path"] = str(folder.resolve())
            meta.setdefault("created_at", folder.stat().st_mtime)
            existing_stems = []
            total_sz = 0
            for s in (meta.get("stems") or []):
                if not isinstance(s, dict):
                    continue
                if bool(s.get("empty")) or not str(s.get("filename") or "").strip():
                    existing_stems.append({**s, "empty": True, "filename": "", "size_bytes": 0})
                else:
                    sf = folder / str(s.get("filename"))
                    if sf.is_file():
                        sz = sf.stat().st_size
                        total_sz += sz
                        existing_stems.append({**s, "empty": False, "size_bytes": sz})
            if not existing_stems and audio_files:
                existing_stems = [
                    {
                        "key": p.stem.lower(),
                        "label": p.stem.capitalize(),
                        "filename": p.name,
                        "size_bytes": p.stat().st_size,
                        "empty": False,
                    }
                    for p in audio_files
                ]
                total_sz = sum(p.stat().st_size for p in audio_files)
            meta["stems"] = existing_stems
            meta["total_size_bytes"] = total_sz
            meta.setdefault("source_name", folder.name.split("__")[0])

            track_id = str(meta.get("community_track_id") or "").strip()
            if track_id and track_id not in by_track_id:
                by_track_id[track_id] = meta

            source_name = str(meta.get("source_name") or "")
            candidates = (
                folder.name,
                folder.name.split("__")[0],
                source_name,
                sanitize_filename(source_name, max_length=70) if source_name else "",
            )
            for cand in candidates:
                key = _normalize_community_match_key(cand)
                if key and key not in by_stem_key:
                    by_stem_key[key] = meta

    dl_dir = get_downloads_dir()
    if dl_dir.exists():
        for entry in dl_dir.iterdir():
            if entry.is_dir():
                dir_key = _normalize_community_match_key(entry.name)
                if dir_key and dir_key not in by_dl_folder:
                    by_dl_folder[dir_key] = entry.name
                entry_lower = entry.name.lower()
                for suffix in _DAW_EXPORT_SUFFIXES:
                    marker = f" - {suffix.lower()}"
                    if entry_lower.endswith(marker):
                        stripped = entry.name[: len(entry.name) - len(marker)]
                        stripped_key = _normalize_community_match_key(stripped)
                        if stripped_key and stripped_key not in by_dl_folder:
                            by_dl_folder[stripped_key] = entry.name
            elif entry.is_file() and entry.suffix.lower() in ALLOWED_AUDIO_EXTENSIONS:
                file_key = _normalize_community_match_key(entry.stem)
                if file_key and file_key not in by_dl_file:
                    by_dl_file[file_key] = entry.name
                if re.fullmatch(r".+_[0-9a-f]{4}", entry.stem, re.IGNORECASE):
                    stripped = entry.stem[:-5]
                    stripped_key = _normalize_community_match_key(stripped)
                    if stripped_key:
                        by_dl_file.setdefault(stripped_key, entry.name)

    return {
        "by_track_id": by_track_id,
        "by_stem_key": by_stem_key,
        "by_dl_folder": by_dl_folder,
        "by_dl_file": by_dl_file,
    }


def _find_local_community_match(track: dict, index: dict) -> dict:
    title = str(track.get("title") or "").strip()
    raw_keys = (
        _normalize_community_match_key(title),
        _normalize_community_match_key(sanitize_filename(title, max_length=70)) if title else "",
        _normalize_community_match_key(sanitize_filename(title, max_length=85)) if title else "",
    )
    keys: list[str] = []
    for k in raw_keys:
        if k and k not in keys:
            keys.append(k)

    track_id = str(track.get("id") or "").strip()
    kind = str(track.get("kind") or "mp3")

    if kind == "stems_zip":
        if track_id and track_id in index["by_track_id"]:
            meta = index["by_track_id"][track_id]
            return {
                "installed": True,
                "installed_in": "stems",
                "local_folder": meta["folder"],
                "local_filename": "",
                "local_stems": meta,
            }
        for k in keys:
            if k in index["by_stem_key"]:
                meta = index["by_stem_key"][k]
                return {
                    "installed": True,
                    "installed_in": "stems",
                    "local_folder": meta["folder"],
                    "local_filename": "",
                    "local_stems": meta,
                }
        for k in keys:
            if k in index["by_dl_folder"]:
                folder_name = index["by_dl_folder"][k]
                return {
                    "installed": True,
                    "installed_in": "downloads_folder",
                    "local_folder": folder_name,
                    "local_filename": "",
                    "local_stems": None,
                }
    else:
        for k in keys:
            if k in index["by_dl_file"]:
                fname = index["by_dl_file"][k]
                return {
                    "installed": True,
                    "installed_in": "downloads",
                    "local_folder": "",
                    "local_filename": fname,
                    "local_stems": None,
                }

    return {
        "installed": False,
        "installed_in": "",
        "local_folder": "",
        "local_filename": "",
        "local_stems": None,
    }


@app.get("/api/community/tracks")
def api_community_tracks(q: str = "", kind: str = "") -> dict:
    import urllib.parse
    import urllib.request

    params = ["select=*", "order=created_at.desc", "limit=60"]
    if kind in {"mp3", "stems_zip"}:
        params.append(f"kind=eq.{kind}")
    clean_q = (q or "").strip()
    if clean_q:
        safe_q = urllib.parse.quote(f"*{clean_q}*")
        params.append(f"title=ilike.{safe_q}")

    url = f"{SUPABASE_URL}/rest/v1/shared_tracks?{'&'.join(params)}"
    req = urllib.request.Request(url, headers=_supabase_headers())
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            tracks = json.loads(resp.read().decode("utf-8"))
        tracks_list = tracks if isinstance(tracks, list) else []

        local_index = _build_local_community_index()
        installed_count = 0
        pending_count = 0
        for tr in tracks_list:
            if not isinstance(tr, dict):
                continue
            m = _find_local_community_match(tr, local_index)
            tr["installed"] = m["installed"]
            tr["installed_in"] = m["installed_in"]
            tr["local_folder"] = m["local_folder"]
            tr["local_filename"] = m["local_filename"]
            if m["installed"]:
                installed_count += 1
            else:
                pending_count += 1

        # Calculate total storage used across all shared tracks
        if not clean_q and kind not in {"mp3", "stems_zip"} and len(tracks_list) < 60:
            used_bytes = sum(int(t.get("size_bytes") or 0) for t in tracks_list)
        else:
            used_bytes = sum(int(t.get("size_bytes") or 0) for t in tracks_list)
            try:
                q_req = urllib.request.Request(
                    f"{SUPABASE_URL}/rest/v1/shared_tracks?select=size_bytes&limit=1000",
                    headers=_supabase_headers(),
                )
                with urllib.request.urlopen(q_req, timeout=10) as q_resp:
                    all_rows = json.loads(q_resp.read().decode("utf-8"))
                if isinstance(all_rows, list):
                    used_bytes = sum(int(r.get("size_bytes") or 0) for r in all_rows)
            except Exception:
                pass

        return {
            "tracks": tracks_list,
            "storage": {
                "used_bytes": used_bytes,
                "quota_bytes": _COMMUNITY_QUOTA_BYTES,
                "free_bytes": max(0, _COMMUNITY_QUOTA_BYTES - used_bytes),
            },
            "local_summary": {
                "installed_count": installed_count,
                "pending_count": pending_count,
                "downloads_dir": str(get_downloads_dir()),
                "stems_dir": str(STEMS_DIR),
            },
        }
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Erro ao conectar ao servidor compartilhado: {exc}") from exc


def _validate_community_author(raw: str) -> str:
    name = str(raw or "").strip()[:60]
    if len(name) < 2 or name.lower() in {"anonimo", "anÃ´nimo", "unknown"}:
        raise HTTPException(
            status_code=400,
            detail="Defina seu apelido antes de compartilhar na Comunidade.",
        )
    return name


@app.delete("/api/community/tracks/{track_id}")
def api_community_delete(track_id: str) -> dict:
    import urllib.error
    import urllib.parse
    import urllib.request

    ctx = _require_auth_context()
    is_admin = (ctx.get("profile") or {}).get("role") == "admin"
    clean_id = urllib.parse.quote(track_id.strip(), safe="")
    try:
        get_req = urllib.request.Request(
            f"{SUPABASE_URL}/rest/v1/shared_tracks?id=eq.{clean_id}&select=id,file_path,user_id",
            headers=_supabase_headers(access_token=ctx["access_token"]),
        )
        with urllib.request.urlopen(get_req, timeout=15) as resp:
            rows = json.loads(resp.read().decode("utf-8"))
        if not rows:
            raise HTTPException(status_code=404, detail="MÃºsica nÃ£o encontrada no servidor.")
        owner_id = str(rows[0].get("user_id") or "")
        if not is_admin and owner_id != ctx["user_id"]:
            raise HTTPException(status_code=403, detail="Apenas o autor ou um administrador pode excluir esta faixa.")
        file_path = str(rows[0].get("file_path") or "").strip()

        if file_path:
            encoded_path = urllib.parse.quote(file_path, safe="/")
            del_obj_req = urllib.request.Request(
                f"{SUPABASE_URL}/storage/v1/object/{_COMMUNITY_BUCKET}/{encoded_path}",
                headers=_supabase_headers(access_token=ctx["access_token"]),
                method="DELETE",
            )
            try:
                with urllib.request.urlopen(del_obj_req, timeout=20) as resp:
                    resp.read()
            except urllib.error.HTTPError as err:
                if err.code != 404:
                    pass

        del_row_req = urllib.request.Request(
            f"{SUPABASE_URL}/rest/v1/shared_tracks?id=eq.{clean_id}",
            headers=_supabase_headers(access_token=ctx["access_token"]),
            method="DELETE",
        )
        with urllib.request.urlopen(del_row_req, timeout=15) as resp:
            resp.read()
        return {"ok": True}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Erro ao excluir mÃºsica compartilhada: {exc}") from exc


@app.post("/api/community/share-download")
def api_community_share_download(payload: CommunityShareDownloadRequest) -> dict:
    ctx = _require_auth_context()
    _check_rate_limit("share_upload", ctx["user_id"], 6, 600)
    shared_by = str((ctx.get("profile") or {}).get("username") or payload.shared_by or "Músico").strip()[:60]
    try:
        file_path = safe_resolve(get_downloads_dir(), payload.filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not file_path.is_file():
        raise HTTPException(status_code=404, detail="Arquivo nÃ£o encontrado na biblioteca.")
    if file_path.suffix.lower() not in {".mp3", ".wav", ".m4a"}:
        raise HTTPException(status_code=400, detail="Por enquanto, apenas Ã¡udios (MP3/WAV/M4A) podem ser compartilhados.")

    size = file_path.stat().st_size
    if size <= 0 or size > _COMMUNITY_MAX_BYTES:
        raise HTTPException(status_code=400, detail="O arquivo precisa ter atÃ© 50 MB para compartilhar no servidor gratuito.")

    title = (payload.title or file_path.stem).strip()[:180]
    key_info = _estimate_key(file_path)
    bpm = _estimate_bpm(file_path)

    remote_name = f"mp3/{uuid.uuid4().hex[:10]}_{_storage_safe_slug(file_path.stem, 50)}{file_path.suffix.lower()}"
    mime = "audio/mpeg" if file_path.suffix.lower() == ".mp3" else ("audio/wav" if file_path.suffix.lower() == ".wav" else "audio/mp4")

    try:
        public_url = _supabase_upload_file(remote_name, file_path.read_bytes(), mime, access_token=ctx["access_token"])
        row = _supabase_insert_track({
            "title": title,
            "artist": "",
            "shared_by": shared_by,
            "user_id": ctx["user_id"],
            "kind": "mp3",
            "stem_mode": "",
            "key_label": key_info["label"] if key_info else "",
            "bpm": float(bpm) if bpm else None,
            "file_path": remote_name,
            "public_url": public_url,
            "size_bytes": size,
        }, access_token=ctx["access_token"])
        _track_event_async("community_share", {"kind": "mp3", "size_bytes": size})
        return {"ok": True, "track": row}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Falha ao enviar para o servidor compartilhado: {exc}") from exc


def _compress_stem_for_cloud(src: Path, dst: Path, bitrate: str, ffmpeg_path: str | None) -> Path:
    """Compress a stem to lightweight MP3 (128k or 96k) for community ZIP sharing, with safe copy fallback."""
    if not ffmpeg_path:
        target = dst.with_suffix(src.suffix.lower())
        shutil.copy2(str(src), str(target))
        return target
    mp3_dst = dst.with_suffix(".mp3")
    cmd = [
        ffmpeg_path, "-y", "-threads", "0", "-i", str(src),
        "-codec:a", "libmp3lame", "-b:a", bitrate, "-ac", "2", "-ar", "44100",
        str(mp3_dst),
    ]
    proc = subprocess.run(cmd, capture_output=True, check=False)
    if proc.returncode == 0 and mp3_dst.is_file() and mp3_dst.stat().st_size > 0:
        return mp3_dst
    target = dst.with_suffix(src.suffix.lower())
    shutil.copy2(str(src), str(target))
    return target


def _normalize_daw_state_for_pack(daw_state: dict | None, filename_map: dict[str, str]) -> dict | None:
    if not isinstance(daw_state, dict):
        return None
    cleaned = dict(daw_state)
    tracks = daw_state.get("tracks")
    if isinstance(tracks, list):
        norm_tracks = []
        for t in tracks:
            if not isinstance(t, dict):
                continue
            nt = dict(t)
            orig_fn = str(t.get("filename") or "")
            if orig_fn in filename_map:
                nt["filename"] = filename_map[orig_fn]
            elif orig_fn:
                nt["filename"] = Path(orig_fn).with_suffix(".mp3").name
            norm_tracks.append(nt)
        cleaned["tracks"] = norm_tracks
    return cleaned


@app.post("/api/community/share-stems")
def api_community_share_stems(payload: CommunityShareStemsRequest) -> dict:
    from concurrent.futures import ThreadPoolExecutor

    ctx = _require_auth_context()
    _check_rate_limit("share_upload", ctx["user_id"], 6, 600)
    shared_by = str((ctx.get("profile") or {}).get("username") or payload.shared_by or "Músico").strip()[:60]

    try:
        folder_path = safe_resolve(STEMS_DIR, payload.folder)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not folder_path.is_dir():
        raise HTTPException(status_code=404, detail="Pasta de faixas nÃ£o encontrada.")

    audio_files = [
        p for p in sorted(folder_path.iterdir())
        if p.is_file() and p.suffix.lower() in {".mp3", ".wav"}
    ]
    if not audio_files:
        raise HTTPException(status_code=404, detail="Nenhuma faixa encontrada nessa pasta.")

    meta: dict = {}
    meta_path = folder_path / "meta.json"
    if meta_path.is_file():
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
        except Exception:
            meta = {}

    ffmpeg_path = get_ffmpeg_path()
    pack_dir = TEMP_DIR / f"pack_{uuid.uuid4().hex[:8]}"
    tmp_zip = tempfile.NamedTemporaryFile(delete=False, suffix=".zip", dir=str(TEMP_DIR))
    tmp_zip_path = Path(tmp_zip.name)
    tmp_zip.close()

    def _build_pack(bitrate: str) -> tuple[int, dict[str, str], dict]:
        if pack_dir.exists():
            shutil.rmtree(pack_dir, ignore_errors=True)
        pack_dir.mkdir(parents=True, exist_ok=True)
        fn_map: dict[str, str] = {}

        def _do_one(src: Path) -> tuple[str, Path]:
            out = _compress_stem_for_cloud(src, pack_dir / src.stem, bitrate, ffmpeg_path)
            return src.name, out

        with ThreadPoolExecutor(max_workers=min(4, max(1, len(audio_files)))) as pool:
            packed_list = list(pool.map(_do_one, audio_files))

        meta_out = dict(meta)
        orig_stems_by_fn = {str(s.get("filename") or ""): s for s in (meta.get("stems") or []) if isinstance(s, dict) and s.get("filename")}
        packed_by_orig = {orig_name: packed_path for orig_name, packed_path in packed_list}
        for orig_name, packed_path in packed_list:
            fn_map[orig_name] = packed_path.name
        new_stems_meta = []
        used_orig: set[str] = set()
        for prev_s in (meta.get("stems") or []):
            if not isinstance(prev_s, dict):
                continue
            orig_fn = str(prev_s.get("filename") or "")
            if bool(prev_s.get("empty")) or not orig_fn:
                new_stems_meta.append({
                    "key": prev_s.get("key") or f"empty_{uuid.uuid4().hex[:6]}",
                    "label": prev_s.get("label") or "Track Vazia",
                    "filename": "",
                    "size_bytes": 0,
                    "empty": True,
                })
            elif orig_fn in packed_by_orig:
                packed_path = packed_by_orig[orig_fn]
                used_orig.add(orig_fn)
                new_stems_meta.append({
                    "key": prev_s.get("key") or packed_path.stem.lower(),
                    "label": prev_s.get("label") or packed_path.stem.capitalize(),
                    "filename": packed_path.name,
                    "size_bytes": packed_path.stat().st_size,
                    "empty": False,
                })
        for orig_name, packed_path in packed_list:
            if orig_name not in used_orig:
                prev_s = orig_stems_by_fn.get(orig_name, {})
                new_stems_meta.append({
                    "key": prev_s.get("key") or packed_path.stem.lower(),
                    "label": prev_s.get("label") or packed_path.stem.capitalize(),
                    "filename": packed_path.name,
                    "size_bytes": packed_path.stat().st_size,
                    "empty": False,
                })
        meta_out["format"] = "mp3" if all(p.suffix.lower() == ".mp3" for _, p in packed_list) else str(meta.get("format") or "mp3")
        meta_out["stems"] = new_stems_meta

        daw_state_norm = _normalize_daw_state_for_pack(payload.daw_state, fn_map)
        if daw_state_norm is not None:
            if "markers" in daw_state_norm:
                meta_out["markers"] = _sanitize_markers(daw_state_norm.get("markers"))
                daw_state_norm["markers"] = meta_out["markers"]
            elif meta.get("markers"):
                meta_out["markers"] = _sanitize_markers(meta.get("markers"))
                daw_state_norm["markers"] = meta_out["markers"]
            meta_out["daw_state"] = daw_state_norm
            (pack_dir / "daw_state.json").write_text(json.dumps(daw_state_norm, ensure_ascii=False, indent=2), encoding="utf-8")

        (pack_dir / "meta.json").write_text(json.dumps(meta_out, ensure_ascii=False, indent=2), encoding="utf-8")
        for extra_name in (".key.json", ".bpm.json"):
            extra_f = folder_path / extra_name
            if extra_f.is_file():
                shutil.copy2(str(extra_f), str(pack_dir / extra_name))

        with zipfile.ZipFile(tmp_zip_path, mode="w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
            for f in sorted(pack_dir.iterdir()):
                if f.is_file():
                    zf.write(f, arcname=f.name)
        return tmp_zip_path.stat().st_size, fn_map, meta_out

    try:
        # Compress to lightweight MP3 128k first; if still > 50 MB (very long track), retry at 96k
        size, _, meta_out = _build_pack("128k")
        if size > _COMMUNITY_MAX_BYTES and ffmpeg_path:
            size, _, meta_out = _build_pack("96k")

        if size <= 0 or size > _COMMUNITY_MAX_BYTES:
            raise HTTPException(
                status_code=400,
                detail=f"Mesmo comprimido em ZIP + MP3, o pacote ficou com {size / (1024*1024):.1f} MB (limite: 50 MB).",
            )

        # Prefer author's manual key from DAW state if available
        key_label = ""
        daw_key = (meta_out.get("daw_state") or {}).get("key_info") if isinstance(meta_out.get("daw_state"), dict) else None
        if isinstance(daw_key, dict) and daw_key.get("label"):
            key_label = str(daw_key["label"])
        else:
            key_data = api_file_stem_key(payload.folder, force=False)
            key_label = key_data["key"]["label"] if key_data.get("key") else ""

        bpm_val = None
        bpm_file = folder_path / ".bpm.json"
        if bpm_file.is_file():
            try:
                bpm_val = json.loads(bpm_file.read_text(encoding="utf-8")).get("bpm")
            except Exception:
                bpm_val = None

        title = (payload.title or meta.get("source_name") or payload.folder).strip()[:180]
        remote_name = f"stems/{uuid.uuid4().hex[:10]}_{_storage_safe_slug(title, 50)}.zip"
        public_url = _supabase_upload_file(remote_name, tmp_zip_path.read_bytes(), "application/zip", access_token=ctx["access_token"])
        row = _supabase_insert_track({
            "title": title,
            "artist": "",
            "shared_by": shared_by,
            "user_id": ctx["user_id"],
            "kind": "stems_zip",
            "stem_mode": str(meta.get("mode") or ""),
            "key_label": key_label,
            "bpm": float(bpm_val) if bpm_val else None,
            "file_path": remote_name,
            "public_url": public_url,
            "size_bytes": size,
        }, access_token=ctx["access_token"])
        _track_event_async("community_share", {"kind": "stems_zip", "size_bytes": size})
        if isinstance(row, dict) and row.get("id") and meta_path.is_file():
            try:
                local_meta = json.loads(meta_path.read_text(encoding="utf-8"))
                if isinstance(local_meta, dict):
                    local_meta["community_track_id"] = str(row["id"])
                    meta_path.write_text(json.dumps(local_meta, ensure_ascii=False, indent=2), encoding="utf-8")
                    _invalidate_library_cache()
            except Exception:
                pass
        return {"ok": True, "track": row, "zip_bytes": size}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Falha ao compartilhar sessÃ£o DAW: {exc}") from exc
    finally:
        _remove_file_quiet(tmp_zip_path)
        shutil.rmtree(pack_dir, ignore_errors=True)


@app.post("/api/community/import/{track_id}")
def api_community_import(track_id: str) -> dict:
    import time
    import urllib.parse
    import urllib.request

    clean_id = urllib.parse.quote(track_id.strip(), safe="")
    url = f"{SUPABASE_URL}/rest/v1/shared_tracks?id=eq.{clean_id}&select=*"
    try:
        req = urllib.request.Request(url, headers=_supabase_headers())
        with urllib.request.urlopen(req, timeout=15) as resp:
            rows = json.loads(resp.read().decode("utf-8"))
        if not rows:
            raise HTTPException(status_code=404, detail="MÃºsica nÃ£o encontrada no servidor.")
        track = rows[0]
        public_url = str(track.get("public_url") or "")
        expected_prefix = f"{SUPABASE_URL}/storage/v1/object/public/{_COMMUNITY_BUCKET}/"
        if not public_url.startswith(expected_prefix):
            raise HTTPException(status_code=400, detail="URL de arquivo invÃ¡lida.")

        kind = str(track.get("kind") or "mp3")
        title = str(track.get("title") or "musica").strip()
        resolved_track_id = str(track.get("id") or track_id).strip()

        local_match = _find_local_community_match(track, _build_local_community_index())
        if local_match["installed"]:
            if kind == "stems_zip":
                return {
                    "ok": True,
                    "already_installed": True,
                    "kind": "stems_zip",
                    "installed_in": local_match["installed_in"],
                    "folder": local_match["local_folder"],
                    "stems": local_match["local_stems"],
                }
            return {
                "ok": True,
                "already_installed": True,
                "kind": "mp3",
                "installed_in": "downloads",
                "filename": local_match["local_filename"],
            }

        dl_dir = get_downloads_dir()
        ext = Path(str(track.get("file_path") or ".mp3")).suffix.lower() or ".mp3"
        if kind != "stems_zip":
            out_name = f"{sanitize_filename(title, max_length=85)}{ext}"
            out_path = safe_resolve(dl_dir, out_name)
            if out_path.exists():
                return {
                    "ok": True,
                    "already_installed": True,
                    "kind": "mp3",
                    "installed_in": "downloads",
                    "filename": out_name,
                }

        dl_req = urllib.request.Request(public_url, headers={"User-Agent": "Musique-App/4.8"})
        with urllib.request.urlopen(dl_req, timeout=120) as dl_resp:
            data = dl_resp.read()

        if resolved_track_id:
            _rpc_async("increment_track_downloads", {"p_track_id": resolved_track_id})
        _track_event_async("community_import", {"kind": kind, "track_id": resolved_track_id})

        if kind == "stems_zip":
            base_name = sanitize_filename(title, max_length=70)
            folder_name = base_name
            dest_dir = STEMS_DIR / folder_name
            has_audio = dest_dir.exists() and any(
                p.is_file() and p.suffix.lower() in {".mp3", ".wav"}
                for p in dest_dir.iterdir()
            )
            if has_audio:
                suffix = resolved_track_id[:8] if resolved_track_id else uuid.uuid4().hex[:5]
                folder_name = f"{base_name}__{suffix}"
                dest_dir = STEMS_DIR / folder_name
            dest_dir.mkdir(parents=True, exist_ok=True)
            tmp_zip = TEMP_DIR / f"imp_{uuid.uuid4().hex[:8]}.zip"
            tmp_zip.write_bytes(data)
            try:
                with zipfile.ZipFile(tmp_zip, "r") as zf:
                    for member in zf.infolist():
                        if member.is_dir():
                            continue
                        safe_name = Path(member.filename).name
                        if not safe_name or safe_name.startswith(".."):
                            continue
                        out_file = safe_resolve(dest_dir, safe_name)
                        with zf.open(member) as src_f, out_file.open("wb") as dst_f:
                            shutil.copyfileobj(src_f, dst_f)
            finally:
                _remove_file_quiet(tmp_zip)

            meta_path = dest_dir / "meta.json"
            daw_state_file = dest_dir / "daw_state.json"
            loaded_daw_state = None
            if daw_state_file.is_file():
                try:
                    loaded_daw_state = json.loads(daw_state_file.read_text(encoding="utf-8"))
                except Exception:
                    loaded_daw_state = None

            if meta_path.is_file():
                meta = json.loads(meta_path.read_text(encoding="utf-8"))
                meta["folder"] = folder_name
                meta["source_name"] = title
                if resolved_track_id:
                    meta["community_track_id"] = resolved_track_id
                if loaded_daw_state is not None and not meta.get("daw_state"):
                    meta["daw_state"] = loaded_daw_state
                if not meta.get("markers") and isinstance(meta.get("daw_state"), dict) and meta["daw_state"].get("markers"):
                    meta["markers"] = _sanitize_markers(meta["daw_state"].get("markers"))
                elif meta.get("markers"):
                    meta["markers"] = _sanitize_markers(meta.get("markers"))
                meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
            else:
                stems = [
                    {
                        "key": p.stem.lower(),
                        "label": p.stem.capitalize(),
                        "filename": p.name,
                        "size_bytes": p.stat().st_size,
                    }
                    for p in sorted(dest_dir.iterdir())
                    if p.is_file() and p.suffix.lower() in {".mp3", ".wav"}
                ]
                meta = {
                    "folder": folder_name,
                    "source_name": title,
                    "mode": str(track.get("stem_mode") or "6stems"),
                    "format": "mp3",
                    "created_at": time.time(),
                    "stems": stems,
                }
                if resolved_track_id:
                    meta["community_track_id"] = resolved_track_id
                if loaded_daw_state is not None:
                    meta["daw_state"] = loaded_daw_state
                meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
            _invalidate_library_cache()
            return {
                "ok": True,
                "already_installed": False,
                "kind": "stems_zip",
                "installed_in": "stems",
                "folder": folder_name,
                "stems": meta,
            }
        else:
            out_name = f"{sanitize_filename(title, max_length=85)}{ext}"
            out_path = safe_resolve(dl_dir, out_name)
            if out_path.exists():
                return {
                    "ok": True,
                    "already_installed": True,
                    "kind": "mp3",
                    "installed_in": "downloads",
                    "filename": out_name,
                }
            out_path.write_bytes(data)
            _invalidate_library_cache()
            return {
                "ok": True,
                "already_installed": False,
                "kind": "mp3",
                "installed_in": "downloads",
                "filename": out_name,
            }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Falha ao baixar do servidor compartilhado: {exc}") from exc


@app.post("/api/open-folder")
def api_open_folder(payload: OpenFolderRequest) -> dict:
    if payload.target == "ai":
        ai_d = get_ai_dir()
        base = ai_d if ai_d is not None else Path(get_python_executable()).parent
    else:
        base = get_downloads_dir() if payload.target == "downloads" else STEMS_DIR

    if payload.reveal_file:
        try:
            if payload.folder:
                target_file = safe_resolve(base, payload.folder, payload.reveal_file)
            else:
                target_file = safe_resolve(base, payload.reveal_file)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if not target_file.exists():
            raise HTTPException(status_code=404, detail="Arquivo não encontrado.")
        _reveal_in_explorer(target_file)
        return {"ok": True}

    if payload.folder:
        try:
            target_path = safe_resolve(base, payload.folder)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    else:
        target_path = base.resolve()

    if not target_path.exists():
        raise HTTPException(status_code=404, detail="Pasta não encontrada.")

    try:
        os.startfile(str(target_path))  # type: ignore[attr-defined]
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Não foi possível abrir a pasta: {exc}") from exc
    return {"ok": True}


@app.delete("/api/library/download/{filename}")
def api_delete_download(filename: str) -> dict:
    try:
        path = safe_resolve(get_downloads_dir(), filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Arquivo nÃ£o encontrado.")
    path.unlink()
    _invalidate_library_cache()
    return {"ok": True}


@app.delete("/api/library/stems/{folder}")
def api_delete_stems(folder: str) -> dict:
    try:
        folder_path = safe_resolve(STEMS_DIR, folder)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not folder_path.is_dir():
        raise HTTPException(status_code=404, detail="Pasta de faixas nÃ£o encontrada.")
    shutil.rmtree(folder_path)
    _invalidate_library_cache()
    return {"ok": True}
