from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Callable

from .config import (
    STEM_LABELS_PT,
    STEM_ORDER,
    STEMS_DIR,
    TEMP_DIR,
    get_ai_dir,
    get_ffmpeg_path,
    sanitize_filename,
)

STEM_MODES: dict[str, dict] = {
    "6stems": {
        "engine": "demucs",
        "model": "htdemucs_6s",
        "extra_args": [],
        "label": "6 Faixas (Voz, Bateria, Baixo, Teclado, Guitarra/Violão, Outros)",
    },
    "4stems_ft": {
        "engine": "demucs",
        "model": "htdemucs_ft",
        "extra_args": [],
        "label": "4 Faixas Pro — Mais limpo (htdemucs_ft)",
    },
    "4stems": {
        "engine": "demucs",
        "model": "htdemucs",
        "extra_args": [],
        "label": "4 Faixas (Voz, Bateria, Baixo, Outros)",
    },
    "4stems_mdx": {
        "engine": "demucs",
        "model": "mdx_extra",
        "extra_args": [],
        "label": "4 Faixas MDX Extra (alternativo)",
    },
    "roformer_vocals": {
        "engine": "audio_separator",
        "model": "model_bs_roformer_ep_317_sdr_12.9755.ckpt",
        "extra_args": [],
        "label": "Estúdio: Voz + Instrumental (BS-RoFormer)",
    },
    "melband_vocals": {
        "engine": "audio_separator",
        "model": "vocals_mel_band_roformer.ckpt",
        "extra_args": [],
        "label": "Estúdio: Voz + Instrumental (Mel-Band RoFormer)",
    },
    "2stems": {
        "engine": "demucs",
        "model": "htdemucs",
        "extra_args": ["--two-stems", "vocals"],
        "label": "2 Faixas (Voz + Instrumental)",
    },
    "2stems_guitar": {
        "engine": "demucs",
        "model": "htdemucs_6s",
        "extra_args": ["--two-stems", "guitar"],
        "label": "2 Faixas (Guitarra/Violão + Restante)",
    },
    "2stems_piano": {
        "engine": "demucs",
        "model": "htdemucs_6s",
        "extra_args": ["--two-stems", "piano"],
        "label": "2 Faixas (Teclado/Piano + Restante)",
    },
    "2stems_drums": {
        "engine": "demucs",
        "model": "htdemucs",
        "extra_args": ["--two-stems", "drums"],
        "label": "2 Faixas (Bateria + Play-along)",
    },
    "2stems_bass": {
        "engine": "demucs",
        "model": "htdemucs",
        "extra_args": ["--two-stems", "bass"],
        "label": "2 Faixas (Baixo + Play-along)",
    },
}

DEMUCS_QUALITY_PRESETS: dict[str, tuple[str, str]] = {
    "fast": ("1", "0.25"),   # shifts, overlap
    "high": ("2", "0.5"),
    "max": ("4", "0.5"),
}

_PCT_RE = re.compile(r"(\d{1,3})%")
_CUDA_ERR_TOKENS = (
    "cuda error",
    "no kernel image is available",
    "cuda out of memory",
    "cudnn",
    "cublas",
    "not compiled with cuda",
    "torch.cuda",
)
ProgressCallback = Callable[[float, str], None]


def _is_cuda_failure(lines: list[str]) -> bool:
    joined = " ".join(lines).lower()
    return any(tok in joined for tok in _CUDA_ERR_TOKENS)


def _run_demucs_process(
    cmd: list[str],
    env: dict[str, str],
    progress_cb: ProgressCallback | None = None,
) -> tuple[int, list[str]]:
    tail_lines: list[str] = []
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=env,
    )

    # Read incrementally to capture tqdm \r progress updates smoothly
    buf = ""
    last_pct = 3.0
    assert proc.stdout is not None
    while True:
        ch = proc.stdout.read(64)
        if not ch:
            break
        buf += ch
        parts = re.split(r"[\r\n]+", buf)
        buf = parts[-1]
        for line in parts[:-1]:
            stripped = line.strip()
            if not stripped:
                continue
            tail_lines.append(stripped)
            if len(tail_lines) > 40:
                tail_lines.pop(0)
            match = _PCT_RE.search(stripped)
            if match and progress_cb:
                raw_pct = max(0, min(100, int(match.group(1))))
                if "downloading" in stripped.lower():
                    mapped = 3.0 + raw_pct * 0.12
                    progress_cb(mapped, f"Baixando modelo de IA... {raw_pct}%")
                else:
                    mapped = 15.0 + raw_pct * 0.72
                    if mapped >= last_pct or raw_pct == 0:
                        last_pct = mapped
                        progress_cb(mapped, f"Separando faixas com IA... {raw_pct}%")
            elif progress_cb and "separating track" in stripped.lower():
                progress_cb(15.0, "Analisando e separando faixas...")
    if buf.strip():
        tail_lines.append(buf.strip())

    return proc.wait(), tail_lines


def _convert_wav_to_mp3(src_wav: Path, dst_mp3: Path, ffmpeg_path: str) -> None:
    cmd = [
        ffmpeg_path,
        "-y",
        "-threads",
        "0",
        "-i",
        str(src_wav),
        "-codec:a",
        "libmp3lame",
        "-b:a",
        "320k",
        str(dst_mp3),
    ]
    proc = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"Falha ao converter {src_wav.name} para MP3: {proc.stderr[-300:]}")


def _separate_with_audio_separator(
    input_path: Path,
    model_filename: str,
    mode: str,
    mode_label: str,
    output_format: str,
    ffmpeg_path: str | None,
    tmp_out: Path,
    env: dict[str, str],
    progress_cb: ProgressCallback | None = None,
) -> dict:
    """Run BS-RoFormer / Mel-Band RoFormer via audio-separator for studio vocal/instrumental separation."""
    model_dir = Path(env.get("TORCH_HOME") or (TEMP_DIR / "models")) / "audio_separator"
    model_dir.mkdir(parents=True, exist_ok=True)

    cmd = [
        sys.executable,
        "-m",
        "audio_separator.utils.cli",
        str(input_path),
        "--model_filename",
        model_filename,
        "--output_dir",
        str(tmp_out),
        "--output_format",
        "WAV",
        "--model_file_dir",
        str(model_dir),
    ]

    if progress_cb:
        progress_cb(6.0, f"Iniciando {mode_label} (primeira vez baixa o modelo)...")

    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=env,
    )
    tail_lines: list[str] = []
    last_pct = 6.0
    assert proc.stdout is not None
    for raw in proc.stdout:
        stripped = raw.strip()
        if not stripped:
            continue
        tail_lines.append(stripped)
        if len(tail_lines) > 40:
            tail_lines.pop(0)
        low = stripped.lower()
        match = _PCT_RE.search(stripped)
        if match and progress_cb:
            p = max(0, min(100, int(match.group(1))))
            mapped = 8.0 + p * 0.78
            if mapped >= last_pct:
                last_pct = mapped
                lbl = "Baixando modelo Estúdio..." if "download" in low else "Separando em qualidade estúdio..."
                progress_cb(mapped, f"{lbl} {p}%")

    rc = proc.wait()
    if rc != 0:
        excerpt = " | ".join(tail_lines[-8:]) or f"código {rc}"
        raise RuntimeError(
            f"Erro ao executar audio-separator (verifique se está instalado na aba Versão): {excerpt}"
        )

    wav_files = sorted(tmp_out.glob("*.wav"))
    if not wav_files:
        raise RuntimeError("Nenhuma faixa foi gerada pelo modelo Estúdio (RoFormer).")

    folder_name = f"{sanitize_filename(input_path.stem, max_length=85)}__{mode}"
    dest_dir = STEMS_DIR / folder_name
    if dest_dir.exists():
        shutil.rmtree(dest_dir)
    dest_dir.mkdir(parents=True, exist_ok=True)

    stems_meta: list[dict] = []
    for idx, wav_file in enumerate(wav_files, start=1):
        low_name = wav_file.stem.lower()
        if "instrumental" in low_name or "no_vocal" in low_name or "accompaniment" in low_name:
            stem_key = "no_vocals"
        elif "vocal" in low_name:
            stem_key = "vocals"
        else:
            stem_key = sanitize_filename(wav_file.stem.lower(), max_length=30)
        label = STEM_LABELS_PT.get(stem_key, wav_file.stem.capitalize())
        if output_format == "mp3" and ffmpeg_path:
            out_name = f"{stem_key}.mp3"
            out_path = dest_dir / out_name
            _convert_wav_to_mp3(wav_file, out_path, ffmpeg_path)
        else:
            out_name = f"{stem_key}.wav"
            out_path = dest_dir / out_name
            shutil.move(str(wav_file), str(out_path))
        stems_meta.append(
            {
                "key": stem_key,
                "label": label,
                "filename": out_name,
                "size_bytes": out_path.stat().st_size,
            }
        )
        if progress_cb:
            progress_cb(88.0 + (idx / len(wav_files)) * 10.0, f"Salvando faixa: {label}...")

    def _order_key(item: dict) -> tuple[int, str]:
        k = item["key"]
        return (STEM_ORDER.index(k) if k in STEM_ORDER else 99, k)

    stems_meta.sort(key=_order_key)
    meta = {
        "folder": folder_name,
        "source_name": input_path.stem,
        "mode": mode,
        "mode_label": mode_label,
        "format": output_format,
        "engine": "audio_separator",
        "device": "auto",
        "fallback_to_cpu": False,
        "created_at": time.time(),
        "stems": stems_meta,
    }
    (dest_dir / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    if progress_cb:
        progress_cb(100.0, "Faixas separadas em qualidade estúdio!")
    return meta


def separate_audio(
    input_path: Path,
    mode: str = "6stems",
    output_format: str = "mp3",
    progress_cb: ProgressCallback | None = None,
    device: str = "auto",
    quality: str = "high",
) -> dict:
    """Separate an audio file into stems using Demucs or audio-separator (RoFormer)."""
    if not input_path.exists():
        raise FileNotFoundError(f"Arquivo não encontrado: {input_path}")
    if mode not in STEM_MODES:
        raise ValueError(f"Modo de separação inválido: {mode}")
    if output_format not in {"mp3", "wav"}:
        output_format = "mp3"
    if device not in {"auto", "cpu", "cuda"}:
        device = "auto"
    if quality not in DEMUCS_QUALITY_PRESETS:
        quality = "high"

    ffmpeg_path = get_ffmpeg_path()
    if output_format == "mp3" and not ffmpeg_path:
        raise RuntimeError("FFmpeg não encontrado para converter faixas para MP3.")

    cfg = STEM_MODES[mode]
    engine = cfg.get("engine", "demucs")
    model = cfg["model"]
    extra_args = list(cfg["extra_args"])
    shifts, overlap = DEMUCS_QUALITY_PRESETS[quality]

    tmp_out = TEMP_DIR / f"sep_{uuid.uuid4().hex[:10]}"
    tmp_out.mkdir(parents=True, exist_ok=True)

    env = os.environ.copy()
    env["PYTHONUNBUFFERED"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    if ffmpeg_path:
        ffmpeg_dir = str(Path(ffmpeg_path).parent)
        env["PATH"] = ffmpeg_dir + os.pathsep + env.get("PATH", "")

    ai_dir = get_ai_dir()
    if ai_dir is not None:
        env["PYTHONPATH"] = str(ai_dir) + os.pathsep + env.get("PYTHONPATH", "")
        torch_cache = ai_dir / "torch_cache"
        torch_cache.mkdir(parents=True, exist_ok=True)
        env["TORCH_HOME"] = str(torch_cache)
    else:
        d_torch_cache = Path("D:/video-mp3-env/torch_cache")
        if d_torch_cache.exists() and "TORCH_HOME" not in env:
            env["TORCH_HOME"] = str(d_torch_cache)

    if engine == "audio_separator":
        try:
            return _separate_with_audio_separator(
                input_path=input_path,
                model_filename=model,
                mode=mode,
                mode_label=cfg["label"],
                output_format=output_format,
                ffmpeg_path=ffmpeg_path,
                tmp_out=tmp_out,
                env=env,
                progress_cb=progress_cb,
            )
        finally:
            shutil.rmtree(tmp_out, ignore_errors=True)

    device_args = ["-d", device] if device in {"cpu", "cuda"} else []
    quality_args = ["--shifts", shifts, "--overlap", overlap]
    cmd = [
        sys.executable,
        "-m",
        "demucs",
        "-n",
        model,
        *device_args,
        *quality_args,
        *extra_args,
        "-o",
        str(tmp_out),
        str(input_path),
    ]

    if progress_cb:
        progress_cb(3.0, f"Iniciando Demucs ({model}, shifts={shifts}, overlap={overlap})...")

    fallback_to_cpu = False
    used_device = "cpu" if device == "cpu" else "auto"

    try:
        return_code, tail_lines = _run_demucs_process(cmd, env, progress_cb)

        # Auto-fallback to CPU when the GPU/CUDA build is incompatible (e.g. RTX 50xx on cu121 or very old GPUs)
        if return_code != 0 and device != "cpu" and _is_cuda_failure(tail_lines):
            fallback_to_cpu = True
            used_device = "cpu"
            if progress_cb:
                progress_cb(5.0, "GPU incompatível com este CUDA — mudando automaticamente para modo CPU...")
            shutil.rmtree(tmp_out, ignore_errors=True)
            tmp_out.mkdir(parents=True, exist_ok=True)
            cpu_cmd = [
                sys.executable,
                "-m",
                "demucs",
                "-n",
                model,
                "-d",
                "cpu",
                *quality_args,
                *extra_args,
                "-o",
                str(tmp_out),
                str(input_path),
            ]
            return_code, tail_lines = _run_demucs_process(cpu_cmd, env, progress_cb)

        if return_code != 0:
            error_excerpt = " | ".join(tail_lines[-8:]) or f"código {return_code}"
            raise RuntimeError(f"Erro ao executar Demucs: {error_excerpt}")

        # Locate output stem wav files
        track_dir = tmp_out / model / input_path.stem
        if not track_dir.exists():
            # Fallback in case demucs altered the folder name
            model_dir = tmp_out / model
            subdirs = [p for p in model_dir.iterdir() if p.is_dir()] if model_dir.exists() else []
            if not subdirs:
                raise RuntimeError("Nenhuma pasta de faixas foi gerada pelo Demucs.")
            track_dir = subdirs[0]

        wav_files = sorted(track_dir.glob("*.wav"))
        if not wav_files:
            raise RuntimeError("Nenhuma faixa de áudio foi gerada pelo Demucs.")

        folder_name = f"{sanitize_filename(input_path.stem, max_length=85)}__{mode}"
        dest_dir = STEMS_DIR / folder_name
        if dest_dir.exists():
            shutil.rmtree(dest_dir)
        dest_dir.mkdir(parents=True, exist_ok=True)

        if progress_cb:
            progress_cb(89.0, "Salvando faixas separadas...")

        stems_meta: list[dict] = []
        total_wavs = len(wav_files)

        def _export_one(wav_file: Path) -> dict:
            stem_key = wav_file.stem.lower()
            label = STEM_LABELS_PT.get(stem_key, wav_file.stem.capitalize())
            if output_format == "mp3" and ffmpeg_path:
                out_name = f"{stem_key}.mp3"
                out_path = dest_dir / out_name
                _convert_wav_to_mp3(wav_file, out_path, ffmpeg_path)
            else:
                out_name = f"{stem_key}.wav"
                out_path = dest_dir / out_name
                shutil.move(str(wav_file), str(out_path))
            return {
                "key": stem_key,
                "label": label,
                "filename": out_name,
                "size_bytes": out_path.stat().st_size,
            }

        if output_format == "mp3" and total_wavs > 1:
            workers = min(4, total_wavs)
            with ThreadPoolExecutor(max_workers=workers) as pool:
                for idx, entry in enumerate(pool.map(_export_one, wav_files), start=1):
                    stems_meta.append(entry)
                    if progress_cb:
                        pct = 89.0 + (idx / total_wavs) * 10.0
                        progress_cb(pct, f"Salvando faixa: {entry['label']} ({idx}/{total_wavs})...")
        else:
            for idx, wav_file in enumerate(wav_files, start=1):
                entry = _export_one(wav_file)
                stems_meta.append(entry)
                if progress_cb:
                    pct = 89.0 + (idx / total_wavs) * 10.0
                    progress_cb(pct, f"Salvando faixa: {entry['label']} ({idx}/{total_wavs})...")

        def _order_key(item: dict) -> tuple[int, str]:
            k = item["key"]
            return (STEM_ORDER.index(k) if k in STEM_ORDER else 99, k)

        stems_meta.sort(key=_order_key)

        meta = {
            "folder": folder_name,
            "source_name": input_path.stem,
            "mode": mode,
            "mode_label": cfg["label"],
            "format": output_format,
            "device": used_device,
            "fallback_to_cpu": fallback_to_cpu,
            "created_at": time.time(),
            "stems": stems_meta,
        }
        (dest_dir / "meta.json").write_text(
            json.dumps(meta, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

        if progress_cb:
            progress_cb(100.0, "Faixas separadas com sucesso!")

        return meta
    finally:
        shutil.rmtree(tmp_out, ignore_errors=True)
