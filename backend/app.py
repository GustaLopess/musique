from __future__ import annotations

import array
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import uuid
import zipfile
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from starlette.background import BackgroundTask

from .config import (
    ALLOWED_AUDIO_EXTENSIONS,
    DEFAULT_UPDATE_SOURCE,
    DOWNLOADS_DIR,
    FRONTEND_DIR,
    STEMS_DIR,
    TEMP_DIR,
    detect_gpu,
    get_ai_dir,
    get_downloads_dir,
    get_drive_free_gb,
    get_ffmpeg_path,
    get_settings,
    safe_resolve,
    sanitize_filename,
    save_settings,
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

app = FastAPI(title="Musique", version="3.0.0")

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
    return response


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
    filename: str
    volume: float = 1.0
    muted: bool = False


class MixerExportRequest(BaseModel):
    folder: str
    tracks: list[MixerTrackSetting]
    output_format: Literal["mp3", "wav"] = "mp3"
    speed: float = 1.0
    pitch_semitones: int = 0


class OpenFolderRequest(BaseModel):
    target: Literal["downloads", "stems", "ai"]
    folder: str | None = None


class SettingsUpdateRequest(BaseModel):
    downloads_dir: str | None = None
    ai_dir: str | None = None
    update_source: str | None = None


def _remove_file_quiet(path: Path) -> None:
    try:
        path.unlink(missing_ok=True)
    except Exception:
        pass


@app.get("/")
def serve_index() -> FileResponse:
    index_path = FRONTEND_DIR / "index.html"
    if not index_path.exists():
        raise HTTPException(status_code=404, detail="Interface não encontrada.")
    return FileResponse(index_path)


@app.get("/manifest.json")
def serve_manifest() -> FileResponse:
    manifest_path = FRONTEND_DIR / "manifest.json"
    if not manifest_path.exists():
        raise HTTPException(status_code=404, detail="Manifest não encontrado.")
    return FileResponse(manifest_path, media_type="application/manifest+json")


@app.get("/sw.js")
def serve_sw() -> FileResponse:
    sw_path = FRONTEND_DIR / "sw.js"
    if not sw_path.exists():
        raise HTTPException(status_code=404, detail="Service Worker não encontrado.")
    return FileResponse(sw_path, media_type="application/javascript")


@app.get("/api/mobile/info")
def api_mobile_info() -> dict:
    import socket

    lan_ip = "127.0.0.1"
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.connect(("8.8.8.8", 80))
        lan_ip = sock.getsockname()[0]
        sock.close()
    except Exception:
        pass
    return {
        "lan_ip": lan_ip,
        "url": f"http://{lan_ip}:8765",
    }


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


def _parse_torch_version_file(torch_dir: Path) -> tuple[str | None, str | None]:
    """Read torch/version.py directly without importing torch (instant & zero RAM)."""
    ver_file = torch_dir / "version.py"
    if not ver_file.is_file():
        return None, None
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
        return version, cuda_ver
    except Exception:
        return None, None


def _ai_status() -> dict:
    """Fast check if torch (CPU or CUDA) + demucs are installed in site-packages or ai_dir."""
    import importlib.util

    search_roots: list[Path] = []
    ai_dir = get_ai_dir()
    if ai_dir is not None:
        search_roots.append(ai_dir)

    # Default python site-packages
    torch_spec = importlib.util.find_spec("torch")
    demucs_spec = importlib.util.find_spec("demucs")
    roformer_spec = importlib.util.find_spec("audio_separator")

    has_torch = torch_spec is not None
    has_demucs = demucs_spec is not None
    has_roformer = roformer_spec is not None
    torch_version: str | None = None
    cuda_build: str | None = None
    location = "default"

    # Prefer custom ai_dir if torch is installed there
    for root in search_roots:
        if (root / "torch" / "__init__.py").is_file():
            has_torch = True
            location = str(root)
            torch_version, cuda_build = _parse_torch_version_file(root / "torch")
        if (root / "demucs" / "__init__.py").is_file():
            has_demucs = True
        if (root / "audio_separator" / "__init__.py").is_file():
            has_roformer = True

    if torch_version is None and torch_spec and torch_spec.origin:
        torch_version, cuda_build = _parse_torch_version_file(Path(torch_spec.origin).parent)

    engine_type = "none"
    if has_torch and has_demucs:
        engine_type = "cuda" if cuda_build else "cpu"

    install_target = ai_dir if ai_dir is not None else Path(sys.executable).parent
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
        "location": location,
        "ai_dir": str(ai_dir) if ai_dir else "",
        "ai_free_gb": get_drive_free_gb(install_target),
        "downloads_free_gb": get_drive_free_gb(get_downloads_dir()),
    }


@app.get("/api/health")
def health() -> dict:
    yt_ver = ""
    try:
        import yt_dlp  # type: ignore

        yt_ver = getattr(yt_dlp.version, "__version__", "")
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


def _pick_cuda_wheel() -> tuple[str, str, float | None]:
    """Select the exact PyTorch CUDA wheel compatible with the user's NVIDIA GPU.

    Returns (index_url, label, compute_cap).
    """
    gpu = detect_gpu()
    gpu_name = str(gpu.get("name") or "").upper()
    cc: float | None = None

    smi = shutil.which("nvidia-smi")
    if smi:
        try:
            cc_proc = subprocess.run(
                [smi, "--query-gpu=compute_cap", "--format=csv,noheader"],
                capture_output=True,
                text=True,
                timeout=5,
                check=False,
            )
            if cc_proc.returncode == 0 and cc_proc.stdout.strip():
                first = cc_proc.stdout.strip().splitlines()[0].strip()
                cc = float(first)
        except Exception:
            cc = None

    # Primary check: exact compute capability
    if cc is not None:
        if cc >= 10.0:
            return "https://download.pytorch.org/whl/cu128", "CUDA 12.8", cc
        if cc >= 7.0:
            return "https://download.pytorch.org/whl/cu124", "CUDA 12.4", cc
        if cc >= 3.7:
            return "https://download.pytorch.org/whl/cu118", "CUDA 11.8", cc
        return "https://download.pytorch.org/whl/cpu", "CPU", cc

    # Fallback check by GPU model name if compute_cap query failed (e.g. older driver)
    if "RTX 50" in gpu_name:
        return "https://download.pytorch.org/whl/cu128", "CUDA 12.8", None
    if any(tag in gpu_name for tag in ("GTX 9", "GTX 10", "GTX 7", "GTX 8", "MX", "GT 10")):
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
                message=f"{stage_label}: extraindo e instalando pacotes (pode levar 1–3 min)...",
            )
        elif "successfully installed" in low:
            pct = end_pct
            job_manager.update(
                job_id,
                status="downloading",
                progress=round(pct, 1),
                message=f"{stage_label}: concluído!",
            )

    return proc.wait(), lines


@app.post("/api/ai/install")
def api_ai_install(payload: InstallAiRequest) -> dict:
    # Optional custom AI directory update
    if payload.ai_dir is not None and payload.ai_dir.strip():
        try:
            save_settings({"ai_dir": payload.ai_dir.strip()})
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Pasta de IA inválida: {exc}") from exc

    current_ai = _ai_status()
    target_mode = payload.mode
    if target_mode == "auto":
        target_mode = "cuda" if detect_gpu().get("available") else "cpu"

    # Block redundant reinstall if the exact requested engine is already installed
    if not payload.force and current_ai["installed"]:
        if target_mode == "cuda" and current_ai["engine_type"] == "cuda":
            raise HTTPException(
                status_code=409,
                detail="O motor de IA para GPU (CUDA) já está instalado!",
            )
        if target_mode == "cpu" and current_ai["engine_type"] in {"cpu", "cuda"}:
            raise HTTPException(
                status_code=409,
                detail="O motor de IA já está instalado (CPU/GPU pronto para uso)!",
            )

    if target_mode == "cuda" and not detect_gpu().get("available"):
        raise HTTPException(
            status_code=400,
            detail="Nenhuma GPU NVIDIA detectada neste computador. Escolha o modo CPU leve.",
        )

    ai_dir = get_ai_dir()
    disk_check_path = ai_dir if ai_dir is not None else Path(sys.executable).parent
    free_gb = get_drive_free_gb(disk_check_path)
    drive_label = disk_check_path.resolve().anchor or str(disk_check_path)

    # STRICT: never silently downgrade CUDA to CPU when the user asked for GPU!
    min_gb = 7.0 if target_mode == "cuda" else 1.5
    if free_gb is not None and free_gb < min_gb:
        kind_label = "GPU (CUDA)" if target_mode == "cuda" else "CPU leve"
        raise HTTPException(
            status_code=400,
            detail=(
                f"Espaço insuficiente em {drive_label} ({free_gb:.1f} GB livres). "
                f"O modo {kind_label} precisa de pelo menos {min_gb:.0f} GB. "
                "Clique em 'Escolher Pasta / Disco de IA' para instalar em outro disco."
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

            # Remove previous conflicting torch wheel in default venv when switching/reinstalling CUDA
            if ai_dir is None and current_ai["torch"] and (payload.force or (use_cuda and not current_ai["has_cuda"])):
                job_manager.update(
                    job.id,
                    status="downloading",
                    progress=10.0,
                    message=f"Removendo versão anterior do PyTorch antes de instalar {label}...",
                )
                subprocess.run(
                    [sys.executable, "-m", "pip", "uninstall", "-y", "torch", "torchaudio"],
                    capture_output=True,
                    check=False,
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
                    [sys.executable, "-m", "pip", "install", "--no-cache-dir", "--quiet", "--prefer-binary", "uv"],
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
                    sys.executable,
                    "-m",
                    "uv",
                    "pip",
                    "install",
                    "--no-cache",
                    "--python",
                    sys.executable,
                    *uv_target,
                    "torch",
                    "torchaudio",
                    "--index-url",
                    index_url,
                ]
            else:
                torch_cmd = [
                    sys.executable,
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
                    message=f"Alternando para instalador padrão ({label})...",
                )
                fallback_cmd = [
                    sys.executable,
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
                raise RuntimeError(" | ".join(tail[-8:])[-500:] or f"pip retornou código {rc}")

            job_manager.update(
                job.id,
                status="downloading",
                progress=75.0,
                message=f"Instalando Demucs em {drive_label}...",
            )
            if use_uv:
                demucs_cmd = [
                    sys.executable,
                    "-m",
                    "uv",
                    "pip",
                    "install",
                    "--no-cache",
                    "--python",
                    sys.executable,
                    *(["--target", str(ai_dir)] if ai_dir is not None else []),
                    "demucs>=4.0.1",
                ]
            else:
                demucs_cmd = [
                    sys.executable,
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
                raise RuntimeError(" | ".join(tail2[-8:])[-500:] or f"pip retornou código {rc2}")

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
        raise HTTPException(status_code=500, detail=f"Não foi possível abrir o seletor: {exc}") from exc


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
    """Install or reinstall audio-separator (BS-RoFormer SW 6-stem engine)."""
    import traceback
    from .separator import append_roformer_log

    force = bool(payload.force) if payload else False
    current = _ai_status()
    if current.get("has_roformer") and not force:
        raise HTTPException(status_code=409, detail="O motor Estúdio (BS-RoFormer) já está instalado!")

    ai_dir = get_ai_dir()
    pkg = "audio-separator[gpu]" if current.get("has_cuda") else "audio-separator[cpu]"
    job = job_manager.create_job("install_ai")

    def _worker() -> None:
        try:
            job_manager.update(
                job.id,
                status="downloading",
                progress=10.0,
                message=f"{'Reinstalando' if force else 'Instalando'} {pkg} (BS-RoFormer SW)...",
            )
            cmd = [
                sys.executable,
                "-m",
                "pip",
                "install",
                "--no-cache-dir",
                "--no-compile",
                "--prefer-binary",
                *(["--force-reinstall"] if force else []),
                "--progress-bar",
                "off",
                *(["--target", str(ai_dir)] if ai_dir is not None else []),
                pkg,
            ]
            append_roformer_log(f"INSTALL CMD: {' '.join(cmd)}")
            rc, tail = _run_pip_with_progress(cmd, job.id, 12.0, 96.0, "BS-RoFormer SW")
            append_roformer_log(f"INSTALL EXIT rc={rc}\n" + "\n".join(tail[-30:]))
            if rc != 0:
                raise RuntimeError(" | ".join(tail[-8:])[-500:] or f"pip retornou código {rc}")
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

    threading.Thread(target=_worker, daemon=True).start()
    return {"job_id": job.id}


@app.post("/api/ai/uninstall")
def api_ai_uninstall() -> dict:
    """Safely uninstall ONLY PyTorch and Demucs packages (never deletes unrelated user files!)."""
    ai_dir = get_ai_dir()
    removed_any = False

    # 1. Remove from default venv via pip (only touches torch/torchaudio/demucs)
    proc = subprocess.run(
        [sys.executable, "-m", "pip", "uninstall", "-y", "demucs", "torch", "torchaudio"],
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
            [sys.executable, "-m", "pip", "install", "--no-cache-dir", "-U", "yt-dlp"],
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
            [sys.executable, "-c", "import yt_dlp; print(yt_dlp.version.__version__)"],
            capture_output=True,
            text=True,
            check=False,
        )
        version = ver_proc.stdout.strip() if ver_proc.returncode == 0 else ""
        return {"ok": True, "version": version}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Falha ao atualizar yt-dlp: {exc}") from exc


@app.post("/api/shutdown")
def api_shutdown() -> dict:
    def _exit_soon() -> None:
        import time

        time.sleep(0.4)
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
        # update_source is locked to the official repository (DEFAULT_UPDATE_SOURCE)
        return save_settings(updates)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Configuração inválida: {exc}") from exc


def _parse_version_tuple(ver: str) -> tuple[int, ...]:
    import re

    nums = re.findall(r"\d+", ver or "")
    return tuple(int(n) for n in nums[:4]) if nums else (0,)


def _fetch_latest_release(source: str) -> dict:
    import urllib.request

    src = (source or "").strip()
    if not src:
        return {"configured": False}

    # Allow shorthand GitHub repo "owner/repo" or full https:// URL to a version.json manifest
    if src.startswith("http://") or src.startswith("https://"):
        url = src
        is_github_api = "api.github.com/repos/" in src
    elif "/" in src and " " not in src:
        url = f"https://api.github.com/repos/{src.strip('/')}/releases/latest"
        is_github_api = True
    else:
        raise ValueError("Use um repositório GitHub (ex.: usuario/musique) ou URL https://.../version.json.")

    import time

    sep = "&" if "?" in url else "?"
    no_cache_url = f"{url}{sep}_t={int(time.time())}"
    req = urllib.request.Request(
        no_cache_url,
        headers={
            "User-Agent": "Musique-Updater/2.2",
            "Cache-Control": "no-cache",
            "Pragma": "no-cache",
        },
    )
    with urllib.request.urlopen(req, timeout=12) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    if is_github_api:
        latest_ver = str(data.get("tag_name") or "").lstrip("vV")
        notes = str(data.get("body") or "").strip()
        download_url = ""
        for asset in data.get("assets") or []:
            name = str(asset.get("name") or "").lower()
            if name.endswith(".exe"):
                download_url = str(asset.get("browser_download_url") or "")
                break
        if not download_url:
            download_url = str(data.get("html_url") or "")
    else:
        latest_ver = str(data.get("version") or "").lstrip("vV")
        notes = str(data.get("notes") or "").strip()
        download_url = str(data.get("download_url") or "").strip()

    update_available = _parse_version_tuple(latest_ver) > _parse_version_tuple(app.version)
    return {
        "configured": True,
        "current_version": app.version,
        "latest_version": latest_ver,
        "update_available": update_available,
        "notes": notes,
        "download_url": download_url,
    }


@app.get("/api/updates/check")
def api_updates_check() -> dict:
    try:
        return _fetch_latest_release(DEFAULT_UPDATE_SOURCE)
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


@app.post("/api/updates/install")
def api_updates_install(payload: UpdateInstallRequest) -> dict:
    url = (payload.download_url or "").strip()
    if not _is_official_update_url(url):
        raise HTTPException(
            status_code=400,
            detail=f"Atualizações permitidas apenas a partir do repositório oficial {DEFAULT_UPDATE_SOURCE}.",
        )

    job = job_manager.create_job("update_app")

    def _worker() -> None:
        import time
        import urllib.request

        dest = TEMP_DIR / "Musique-Setup-Update.exe"
        try:
            job_manager.update(job.id, status="downloading", progress=3.0, message="Baixando atualização na nuvem...")
            req = urllib.request.Request(url, headers={"User-Agent": "Musique-Updater/2.0"})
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
                            pct = min(98.0, (downloaded / total) * 95.0 + 3.0)
                            job_manager.update(
                                job.id,
                                status="downloading",
                                progress=round(pct, 1),
                                message=f"Baixando atualização... {int(pct)}%",
                            )

            if not dest.is_file() or dest.stat().st_size < 100_000:
                raise RuntimeError("O instalador baixado parece incompleto ou inválido.")

            job_manager.update(job.id, status="done", progress=100.0, message="Iniciando instalador da atualização...")
            subprocess.Popen([str(dest), "/SILENT"])

            def _exit_soon() -> None:
                time.sleep(0.8)
                os._exit(0)

            threading.Thread(target=_exit_soon, daemon=True).start()
        except Exception as exc:
            dest.unlink(missing_ok=True)
            job_manager.update(
                job.id,
                status="error",
                message="Falha ao baixar atualização.",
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
        raise HTTPException(status_code=500, detail=f"Não foi possível abrir o seletor: {exc}") from exc


@app.post("/api/jobs/{job_id}/cancel")
def api_cancel_job(job_id: str) -> dict:
    ok = job_manager.cancel(job_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Tarefa não encontrada.")
    return {"ok": True}


@app.post("/api/library/download/rename")
def api_rename_download(payload: RenameDownloadRequest) -> dict:
    dl_dir = get_downloads_dir()
    try:
        src = safe_resolve(dl_dir, payload.filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not src.is_file():
        raise HTTPException(status_code=404, detail="Arquivo não encontrado.")
    new_stem = sanitize_filename(payload.new_title, max_length=95)
    dst = dl_dir / f"{new_stem}{src.suffix.lower()}"
    if dst.exists() and dst.resolve() != src.resolve():
        raise HTTPException(status_code=409, detail="Já existe um arquivo com esse nome.")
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
        raise HTTPException(status_code=404, detail="Pasta de faixas não encontrada.")
    meta = json.loads(meta_file.read_text(encoding="utf-8"))
    new_title = (payload.new_title or "").strip()[:120]
    if not new_title:
        raise HTTPException(status_code=400, detail="Informe um nome válido.")
    meta["source_name"] = new_title
    meta_file.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    _invalidate_library_cache()
    return {"ok": True, "source_name": new_title}


_NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
_NOTE_NAMES_PT = ["Dó", "Dó#", "Ré", "Ré#", "Mi", "Fá", "Fá#", "Sol", "Sol#", "Lá", "Lá#", "Si"]
# Ensemble of 3 established tonal profiles (Krumhansl-Schmuckler, Temperley, Shaath)
_MAJOR_PROFILES = [
    [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],  # Krumhansl
    [5.0, 2.0, 3.5, 2.0, 4.5, 4.0, 2.0, 4.5, 2.0, 3.5, 1.5, 4.0],              # Temperley
    [6.6, 2.0, 3.5, 2.3, 4.6, 4.0, 2.5, 5.2, 2.4, 3.7, 2.3, 3.4],              # Shaath
]
_MINOR_PROFILES = [
    [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],  # Krumhansl
    [5.0, 2.0, 3.5, 4.5, 2.0, 4.0, 2.0, 4.5, 3.5, 2.0, 1.5, 4.0],              # Temperley
    [6.5, 2.8, 3.5, 5.4, 2.6, 3.5, 2.5, 5.2, 4.0, 2.7, 4.3, 3.2],              # Shaath
]


def _estimate_key(audio_path: Path) -> dict | None:
    """High-accuracy musical key detector using log-magnitude FFT chromagram + 3-profile ensemble."""
    ffmpeg_path = get_ffmpeg_path()
    if not ffmpeg_path:
        return None
    # Skip first 10s (often intro/silence) and analyze up to 90s at 11025 Hz mono
    cmd = [
        ffmpeg_path,
        "-v",
        "error",
        "-ss",
        "10",
        "-t",
        "90",
        "-i",
        str(audio_path),
        "-ac",
        "1",
        "-ar",
        "11025",
        "-f",
        "s16le",
        "-",
    ]
    proc = subprocess.run(cmd, capture_output=True, check=False)
    # If the track is very short (<10s), retry from 0
    if proc.returncode != 0 or not proc.stdout or len(proc.stdout) < 22050:
        cmd_short = [
            ffmpeg_path, "-v", "error", "-t", "90", "-i", str(audio_path),
            "-ac", "1", "-ar", "11025", "-f", "s16le", "-",
        ]
        proc = subprocess.run(cmd_short, capture_output=True, check=False)
    if proc.returncode != 0 or not proc.stdout:
        return None
    usable = len(proc.stdout) - (len(proc.stdout) % 2)
    if usable < 22050:
        return None

    try:
        import numpy as np  # type: ignore

        samples = np.frombuffer(proc.stdout[:usable], dtype=np.int16).astype(np.float32)
        sr = 11025.0
        frame_len = 4096
        hop = 2048
        if samples.size < frame_len:
            return None
        window = np.hanning(frame_len).astype(np.float32)
        freqs = np.fft.rfftfreq(frame_len, d=1.0 / sr)
        valid = (freqs >= 82.0) & (freqs <= 1800.0)
        v_freqs = freqs[valid]
        midi = 69.0 + 12.0 * np.log2(v_freqs / 440.0)
        pitch_classes = (np.round(midi).astype(int)) % 12

        chroma = np.zeros(12, dtype=np.float64)
        n_frames = 1 + (samples.size - frame_len) // hop
        for i in range(0, n_frames, 2):
            seg = samples[i * hop : i * hop + frame_len] * window
            mag = np.log1p(10.0 * np.abs(np.fft.rfft(seg))[valid])
            np.add.at(chroma, pitch_classes, mag)

        if float(chroma.sum()) <= 0:
            return None

        c_norm = chroma - chroma.mean()
        c_norm = c_norm / (float(np.linalg.norm(c_norm)) or 1.0)

        def _norm_prof(vals: list[float]):
            arr = np.array(vals, dtype=np.float64)
            arr = arr - arr.mean()
            return arr / (float(np.linalg.norm(arr)) or 1.0)

        maj_profs = [_norm_prof(p) for p in _MAJOR_PROFILES]
        min_profs = [_norm_prof(p) for p in _MINOR_PROFILES]

        scores: list[tuple[float, int, str]] = []
        for r in range(12):
            rotated = np.roll(c_norm, -r)
            s_maj = float(np.mean([float(np.dot(rotated, mp)) for mp in maj_profs]))
            s_min = float(np.mean([float(np.dot(rotated, np_)) for np_ in min_profs]))
            scores.append((s_maj, r, "major"))
            scores.append((s_min, r, "minor"))

        scores.sort(key=lambda x: x[0], reverse=True)
        best_score, best_root, best_mode = scores[0]
        second_score = scores[1][0] if len(scores) > 1 else 0.0
        # Map correlation + margin to an intuitive 55-99% confidence score
        conf = int(round(max(50.0, min(99.0, 58.0 + best_score * 32.0 + (best_score - second_score) * 45.0))))

        rel_root = (best_root + 9) % 12 if best_mode == "major" else (best_root + 3) % 12
        rel_mode = "minor" if best_mode == "major" else "major"

        label_en = f"{_NOTE_NAMES[best_root]} {'Major' if best_mode == 'major' else 'minor'}"
        label_pt = f"{_NOTE_NAMES_PT[best_root]} {'Maior' if best_mode == 'major' else 'menor'}"
        rel_label = f"{_NOTE_NAMES_PT[rel_root]} {'Maior' if rel_mode == 'major' else 'menor'}"

        return {
            "root": best_root,
            "mode": best_mode,
            "note": _NOTE_NAMES[best_root],
            "note_pt": _NOTE_NAMES_PT[best_root],
            "label": f"{label_en} ({label_pt})",
            "relative_label": rel_label,
            "confidence": conf,
        }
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
        raise HTTPException(status_code=404, detail="Arquivo não encontrado.")
    return {
        "filename": audio_path.name,
        "key": _estimate_key(audio_path),
        "bpm": _estimate_bpm(audio_path),
    }


@app.get("/api/files/stem-key/{folder}")
def api_file_stem_key(folder: str) -> dict:
    try:
        folder_path = safe_resolve(STEMS_DIR, folder)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not folder_path.is_dir():
        raise HTTPException(status_code=404, detail="Pasta de faixas não encontrada.")
    cache_file = folder_path / ".key.json"
    if cache_file.is_file():
        try:
            data = json.loads(cache_file.read_text(encoding="utf-8"))
            if "key" in data:
                return data
        except Exception:
            pass
    # Prefer harmonic stems (piano/guitar/other/no_vocals) for cleanest key detection
    candidates = [
        folder_path / "no_vocals.mp3",
        folder_path / "no_vocals.wav",
        folder_path / "other.mp3",
        folder_path / "other.wav",
        folder_path / "guitar.mp3",
        folder_path / "guitar.wav",
        folder_path / "piano.mp3",
        folder_path / "piano.wav",
        folder_path / "bass.mp3",
        folder_path / "bass.wav",
    ]
    target = next((p for p in candidates if p.is_file()), None)
    if not target:
        audio_files = sorted(
            p for p in folder_path.iterdir() if p.is_file() and p.suffix.lower() in {".mp3", ".wav"}
        )
        target = audio_files[0] if audio_files else None
    key_info = _estimate_key(target) if target else None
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
        raise HTTPException(status_code=404, detail="Pasta de faixas não encontrada.")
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
                raise RuntimeError("Nenhum link válido encontrado.")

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
                done_msg = (
                    f"{len(downloads)}/{total_items} baixados com sucesso!"
                    if total_items > 1
                    else "Download concluído!"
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
                message="Preparando separação de faixas...",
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
                final_msg += " (concluído em modo CPU)"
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
            detail="O motor Estúdio (BS-RoFormer) ainda não foi instalado. Clique em 'Instalar BS-RoFormer (Estúdio)' na aba Versão.",
        )
    if not is_roformer and not ai["installed"]:
        raise HTTPException(
            status_code=400,
            detail="O motor de IA (Demucs) ainda não foi instalado. Clique em 'Instalar Motor de IA' na aba Versão.",
        )
    try:
        audio_path = safe_resolve(get_downloads_dir(), payload.filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if not audio_path.is_file():
        raise HTTPException(status_code=404, detail="Arquivo MP3 não encontrado na biblioteca.")

    job = job_manager.create_job("separate_existing")

    def _worker() -> None:
        try:
            job_manager.update(
                job.id,
                status="separating",
                progress=1.0,
                message="Preparando separação de faixas...",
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
                msg += " (concluído em modo CPU)"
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
            detail="O motor Estúdio (BS-RoFormer) ainda não foi instalado. Clique em 'Instalar BS-RoFormer (Estúdio)' na aba Versão.",
        )
    if not is_roformer and not ai["installed"]:
        raise HTTPException(
            status_code=400,
            detail="O motor de IA (Demucs) ainda não foi instalado. Clique em 'Instalar Motor de IA' na aba Versão.",
        )
    if stem_mode not in STEM_MODES:
        raise HTTPException(status_code=400, detail="Modo de separação inválido.")
    if stem_format not in {"mp3", "wav"}:
        stem_format = "mp3"

    orig_name = file.filename or "audio.mp3"
    ext = Path(orig_name).suffix.lower()
    if ext not in ALLOWED_AUDIO_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Formato não suportado ({ext}). Use MP3, WAV, M4A, FLAC ou OGG.",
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
                message="Preparando separação do arquivo local...",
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
                msg += " (concluído em modo CPU)"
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
        raise HTTPException(status_code=404, detail="Tarefa não encontrada.")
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
                meta.setdefault("created_at", folder.stat().st_mtime)
                # Ensure all listed stem files actually exist
                meta["stems"] = [
                    s for s in meta.get("stems", []) if (folder / s.get("filename", "")).is_file()
                ]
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
        raise HTTPException(status_code=404, detail="Arquivo não encontrado.")
    media_type = "video/mp4" if path.suffix.lower() == ".mp4" else "audio/mpeg"
    return FileResponse(path, media_type=media_type, filename=path.name)


@app.get("/api/files/stem/{folder}/{filename}")
def api_file_stem(folder: str, filename: str) -> FileResponse:
    try:
        path = safe_resolve(STEMS_DIR, folder, filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Faixa não encontrada.")
    media_type = "audio/mpeg" if path.suffix.lower() == ".mp3" else "audio/wav"
    return FileResponse(path, media_type=media_type, filename=path.name)


@app.get("/api/files/stem-peaks/{folder}/{filename}")
def api_file_stem_peaks(folder: str, filename: str, bins: int = 180) -> dict:
    try:
        path = safe_resolve(STEMS_DIR, folder, filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Faixa não encontrada.")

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


@app.post("/api/mixer/export")
def api_mixer_export(payload: MixerExportRequest) -> FileResponse:
    ffmpeg_path = get_ffmpeg_path()
    if not ffmpeg_path:
        raise HTTPException(status_code=500, detail="FFmpeg não encontrado para exportar a mix.")

    try:
        folder_path = safe_resolve(STEMS_DIR, payload.folder)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not folder_path.is_dir():
        raise HTTPException(status_code=404, detail="Pasta de faixas não encontrada.")

    active_tracks = [t for t in payload.tracks if not t.muted and t.volume > 0.001]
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
        cmd.extend(["-i", str(track_path)])
        vol = max(0.0, min(2.0, float(tr.volume)))
        filter_parts.append(f"[{len(input_labels)}:a]volume={vol:.4f}[a{len(input_labels)}]")
        input_labels.append(f"[a{len(input_labels)}]")

    if not input_labels:
        raise HTTPException(status_code=404, detail="Nenhuma faixa válida encontrada.")

    mix_chain = f"{''.join(input_labels)}amix=inputs={len(input_labels)}:normalize=0:dropout_transition=0[mixed]"
    filter_parts.append(mix_chain)

    speed = max(0.5, min(2.0, float(payload.speed or 1.0)))
    pitch = max(-12, min(12, int(payload.pitch_semitones or 0)))
    post_filters: list[str] = []
    if pitch != 0:
        pitch_ratio = 2.0 ** (pitch / 12.0)
        post_filters.append(f"asetrate=44100*{pitch_ratio:.6f}")
        post_filters.append("aresample=44100")
        post_filters.extend(_build_atempo_chain(speed / pitch_ratio))
    elif abs(speed - 1.0) > 0.005:
        post_filters.extend(_build_atempo_chain(speed))

    if post_filters:
        filter_parts.append(f"[mixed]{','.join(post_filters)}[outa]")
        out_label = "[outa]"
    else:
        out_label = "[mixed]"

    ext = "wav" if payload.output_format == "wav" else "mp3"
    tmp_out = tempfile.NamedTemporaryFile(delete=False, suffix=f".{ext}", dir=str(TEMP_DIR))
    tmp_out_path = Path(tmp_out.name)
    tmp_out.close()

    cmd.extend(["-filter_complex", ";".join(filter_parts), "-map", out_label])
    if ext == "mp3":
        cmd.extend(["-codec:a", "libmp3lame", "-b:a", "320k"])
    else:
        cmd.extend(["-codec:a", "pcm_s16le"])
    cmd.append(str(tmp_out_path))

    proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", check=False)
    if proc.returncode != 0 or not tmp_out_path.is_file():
        _remove_file_quiet(tmp_out_path)
        raise HTTPException(status_code=500, detail=f"Erro ao exportar mix: {proc.stderr[-300:]}")

    media_type = "audio/wav" if ext == "wav" else "audio/mpeg"
    download_name = f"{sanitize_filename(payload.folder, max_length=75)}_mix.{ext}"
    return FileResponse(
        tmp_out_path,
        media_type=media_type,
        filename=download_name,
        background=BackgroundTask(_remove_file_quiet, tmp_out_path),
    )


@app.get("/api/files/stem-zip/{folder}")
def api_file_stem_zip(folder: str) -> FileResponse:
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

    zip_filename = f"{sanitize_filename(folder, max_length=90)}.zip"
    return FileResponse(
        tmp_zip_path,
        media_type="application/zip",
        filename=zip_filename,
        background=BackgroundTask(_remove_file_quiet, tmp_zip_path),
    )


@app.post("/api/open-folder")
def api_open_folder(payload: OpenFolderRequest) -> dict:
    if payload.target == "ai":
        ai_d = get_ai_dir()
        base = ai_d if ai_d is not None else Path(sys.executable).parent
    else:
        base = get_downloads_dir() if payload.target == "downloads" else STEMS_DIR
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
        raise HTTPException(status_code=404, detail="Arquivo não encontrado.")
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
        raise HTTPException(status_code=404, detail="Pasta de faixas não encontrada.")
    shutil.rmtree(folder_path)
    _invalidate_library_cache()
    return {"ok": True}
