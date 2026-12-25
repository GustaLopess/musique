from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import time
import traceback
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
    get_python_executable,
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
    "bs_roformer_sw": {
        "engine": "audio_separator",
        "model": "BS-Roformer-SW.ckpt",
        "extra_args": [],
        "label": "BS-RoFormer SW (6 Faixas Multi — Estúdio)",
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


def _low_priority_creationflags() -> int:
    """Keep separation gentle and hidden on Windows so the user's PC stays snappy."""
    if sys.platform == "win32":
        below = getattr(subprocess, "BELOW_NORMAL_PRIORITY_CLASS", 0x00004000)
        no_win = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        return below | no_win
    return 0


def _get_console_python() -> str:
    """Return python.exe instead of pythonw.exe/Musique.exe so subprocess stdout/stderr pipes work."""
    return get_python_executable()


def _with_split_tag(stem_name: str) -> str:
    """Append [S] to split/separated track display names without duplicating."""
    clean = re.sub(r"\s*\[[A-Za-z0-9_-]{8,16}\]\s*$", "", str(stem_name or "")).strip()
    if clean.endswith("[S]"):
        return clean
    return f"{clean} [S]" if clean else "Faixa [S]"


def get_roformer_log_path() -> Path:
    return STEMS_DIR.parent / "roformer_error.log"


def append_roformer_log(message: str) -> None:
    """Append a timestamped diagnostic line to roformer_error.log (never raises)."""
    try:
        log_path = get_roformer_log_path()
        log_path.parent.mkdir(parents=True, exist_ok=True)
        stamp = time.strftime("%Y-%m-%d %H:%M:%S")
        existing = ""
        if log_path.is_file():
            existing = log_path.read_text(encoding="utf-8", errors="replace")
            if len(existing) > 28000:
                existing = existing[-20000:]
        entry = f"[{stamp}] {message.rstrip()}\n"
        log_path.write_text(existing + entry, encoding="utf-8")
    except Exception:
        pass


def _find_audio_separator_cmd() -> list[str]:
    """Always invoke audio_separator CLI reliably via console python.exe + explicit main().

    Why: `pythonw.exe -m audio_separator.utils.cli` can exit immediately with rc=0 and no output
    because `audio_separator/utils/cli.py` is registered as a console_script entrypoint (`cli:main`)
    and may not run `main()` under `-m`, and `pythonw.exe` has no console stdout/stderr.
    """
    py_exe = _get_console_python()
    return [
        py_exe,
        "-c",
        (
            "import sys; "
            "from audio_separator.utils.cli import main; "
            "sys.argv = ['audio-separator'] + sys.argv[1:]; "
            "main()"
        ),
    ]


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
    """Run BS-RoFormer SW via audio-separator with stereo WAV prep, safe fallbacks and full logging."""
    model_dir = Path(env.get("TORCH_HOME") or (TEMP_DIR / "models")) / "audio_separator"
    try:
        model_dir.mkdir(parents=True, exist_ok=True)

        # Pre-convert to stereo 44.1kHz WAV (prevents RoFormer mono/codec assertion crashes)
        sep_input = input_path
        if ffmpeg_path:
            stereo_wav = tmp_out / "_input_stereo.wav"
            prep = subprocess.run(
                [ffmpeg_path, "-y", "-i", str(input_path), "-ac", "2", "-ar", "44100", "-c:a", "pcm_s16le", str(stereo_wav)],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                check=False,
            )
            if prep.returncode == 0 and stereo_wav.is_file():
                sep_input = stereo_wav
            else:
                append_roformer_log(f"AVISO ffmpeg prep falhou (rc={prep.returncode}): {(prep.stderr or '')[-300:]}")

        base_cmd = _find_audio_separator_cmd()
        append_roformer_log(
            "=== INICIO BS-RoFormer SW ===\n"
            f"sys.executable={sys.executable}\n"
            f"console_python={_get_console_python()}\n"
            f"base_cmd={base_cmd}\n"
            f"input={input_path} | sep_input={sep_input}\n"
            f"model_dir={model_dir}\n"
            f"TORCH_HOME={env.get('TORCH_HOME', '')}\n"
            f"PYTHONPATH={env.get('PYTHONPATH', '')}\n"
            f"ffmpeg={ffmpeg_path}"
        )

        model_candidates = [model_filename]
        if model_filename == "BS-Roformer-SW.ckpt":
            model_candidates.append("BS-Rofo-SW-Fixed.ckpt")

        def _build_cmd(m_name: str, use_autocast: bool) -> list[str]:
            args = [
                *base_cmd,
                str(sep_input),
                "--model_filename",
                m_name,
                "--output_dir",
                str(tmp_out),
                "--output_format",
                "WAV",
                "--model_file_dir",
                str(model_dir),
            ]
            if use_autocast:
                args.append("--use_autocast")
            return args

        if progress_cb:
            progress_cb(6.0, f"Iniciando {mode_label} (modo otimizado)...")

        def _run_sep(cmd_args: list[str]) -> tuple[int, list[str]]:
            append_roformer_log(f"CMD: {' '.join(cmd_args)}")
            try:
                proc = subprocess.Popen(
                    cmd_args,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    env=env,
                    creationflags=_low_priority_creationflags(),
                )
            except Exception as popen_exc:
                append_roformer_log(f"ERRO Popen: {popen_exc}\n{traceback.format_exc()}")
                return -1, [f"Falha ao iniciar processo: {popen_exc}"]
            lines: list[str] = []
            last_pct = 6.0
            assert proc.stdout is not None
            for raw in proc.stdout:
                stripped = raw.strip()
                if not stripped:
                    continue
                lines.append(stripped)
                if len(lines) > 80:
                    lines.pop(0)
                low = stripped.lower()
                match = _PCT_RE.search(stripped)
                if match and progress_cb:
                    p = max(0, min(100, int(match.group(1))))
                    mapped = 8.0 + p * 0.78
                    if mapped >= last_pct:
                        last_pct = mapped
                        lbl = "Baixando modelo BS-RoFormer SW (só na 1ª vez)..." if "download" in low else "Separando com BS-RoFormer SW..."
                        progress_cb(mapped, f"{lbl} {p}%")
            code = proc.wait()
            append_roformer_log(f"EXIT rc={code}\n" + "\n".join(lines[-40:]))
            return code, lines

        rc = 1
        tail_lines: list[str] = []
        for m_name in model_candidates:
            rc, tail_lines = _run_sep(_build_cmd(m_name, use_autocast=True))
            if rc == 0:
                break
            joined = " ".join(tail_lines).lower()
            # Retry same model without --use_autocast if flag/device rejected it
            if any(tok in joined for tok in ("autocast", "unrecognized", "cuda", "device", "dtype", "half")):
                if progress_cb:
                    progress_cb(8.0, f"Reexecutando {m_name} em modo de compatibilidade...")
                rc, tail_lines = _run_sep(_build_cmd(m_name, use_autocast=False))
                if rc == 0:
                    break
            # Otherwise loop tries BS-Rofo-SW-Fixed.ckpt next if available

        if rc != 0:
            excerpt = " | ".join(tail_lines[-10:]) or f"código {rc}"
            raise RuntimeError(f"Erro ao executar BS-RoFormer SW (detalhes em roformer_error.log): {excerpt}")

        wav_files = [p for p in sorted(tmp_out.glob("*.wav")) if p.name != "_input_stereo.wav"]
        if not wav_files:
            # Also check recursively in case audio-separator wrote into a subfolder
            wav_files = [p for p in sorted(tmp_out.rglob("*.wav")) if p.name != "_input_stereo.wav"]
        if not wav_files:
            excerpt = " | ".join(tail_lines[-8:]) or "sem saída do processo"
            raise RuntimeError(f"Nenhuma faixa foi gerada pelo modelo Estúdio (RoFormer). Saída: {excerpt}")
    except Exception as exc:
        append_roformer_log(f"EXCECAO BS-RoFormer SW: {exc}\n{traceback.format_exc()}")
        raise

    folder_name = f"{sanitize_filename(input_path.stem, max_length=85)}__{mode}"
    dest_dir = STEMS_DIR / folder_name
    if dest_dir.exists():
        shutil.rmtree(dest_dir)
    dest_dir.mkdir(parents=True, exist_ok=True)

    stems_meta: list[dict] = []

    def _map_stem_key(raw_stem: str) -> str:
        low_name = raw_stem.lower()
        if "no_vocal" in low_name or "instrumental" in low_name or "accompaniment" in low_name:
            return "no_vocals"
        if "vocal" in low_name:
            return "vocals"
        if "drum" in low_name:
            return "drums"
        if "bass" in low_name:
            return "bass"
        if "guitar" in low_name:
            return "guitar"
        if "piano" in low_name:
            return "piano"
        if "other" in low_name:
            return "other"
        return sanitize_filename(low_name, max_length=30)

    def _export_one(wav_file: Path) -> dict:
        stem_key = _map_stem_key(wav_file.stem)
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

    with ThreadPoolExecutor(max_workers=min(4, max(1, len(wav_files)))) as pool:
        for idx, entry in enumerate(pool.map(_export_one, wav_files), start=1):
            stems_meta.append(entry)
            if progress_cb:
                progress_cb(88.0 + (idx / len(wav_files)) * 10.0, f"Salvando faixa: {entry['label']}...")

    def _order_key(item: dict) -> tuple[int, str]:
        k = item["key"]
        return (STEM_ORDER.index(k) if k in STEM_ORDER else 99, k)

    stems_meta.sort(key=_order_key)
    meta = {
        "folder": folder_name,
        "source_name": _with_split_tag(input_path.stem),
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


def _separate_hybrid_roformer_6s(
    input_path: Path,
    model_filename: str,
    mode_label: str,
    output_format: str,
    ffmpeg_path: str | None,
    tmp_out: Path,
    env: dict[str, str],
    device: str,
    quality: str,
    progress_cb: ProgressCallback | None = None,
) -> dict:
    """Two-stage optimized studio 6-stem pipeline:
    1) BS-RoFormer (autocast, gentle priority) isolates ultra-clean Vocals + Instrumental.
    2) htdemucs_6s splits the vocal-free Instrumental into Drums, Bass, Piano, Guitar/Violão, Other.
    """
    stage1_dir = tmp_out / "stage1_roformer"
    stage2_dir = tmp_out / "stage2_demucs6"
    stage1_dir.mkdir(parents=True, exist_ok=True)
    stage2_dir.mkdir(parents=True, exist_ok=True)

    def _s1_cb(pct: float, msg: str) -> None:
        if progress_cb:
            progress_cb(round(pct * 0.45, 1), f"[1/2 BS-RoFormer] {msg}")

    s1_meta = _separate_with_audio_separator(
        input_path=input_path,
        model_filename=model_filename,
        mode="roformer_6stems",
        mode_label="BS-RoFormer",
        output_format="wav",
        ffmpeg_path=ffmpeg_path,
        tmp_out=stage1_dir,
        env=env,
        progress_cb=_s1_cb,
    )
    s1_folder = STEMS_DIR / s1_meta["folder"]
    vocals_wav = s1_folder / "vocals.wav"
    inst_wav = s1_folder / "no_vocals.wav"
    if not inst_wav.is_file():
        raise RuntimeError("BS-RoFormer não gerou o instrumental para o estágio 2 (6 faixas).")

    if progress_cb:
        progress_cb(47.0, "[2/2 Demucs 6s] Separando bateria, baixo, piano, guitarra/violão e outros...")

    shifts, overlap = DEMUCS_QUALITY_PRESETS.get(quality, ("1", "0.25"))
    device_args = ["-d", device] if device in {"cpu", "cuda"} else []
    demucs_cmd = [
        _get_console_python(),
        "-m",
        "demucs",
        "-n",
        "htdemucs_6s",
        *device_args,
        "--shifts",
        shifts,
        "--overlap",
        overlap,
        "-o",
        str(stage2_dir),
        str(inst_wav),
    ]

    def _s2_cb(pct: float, msg: str) -> None:
        if progress_cb:
            progress_cb(round(46.0 + pct * 0.42, 1), f"[2/2 Demucs 6s] {msg}")

    rc, tail = _run_demucs_process(demucs_cmd, env, _s2_cb)
    fallback_to_cpu = False
    used_device = "cpu" if device == "cpu" else "auto"
    if rc != 0 and device != "cpu" and _is_cuda_failure(tail):
        fallback_to_cpu = True
        used_device = "cpu"
        shutil.rmtree(stage2_dir, ignore_errors=True)
        stage2_dir.mkdir(parents=True, exist_ok=True)
        cpu_cmd = [
            _get_console_python(),
            "-m",
            "demucs",
            "-n",
            "htdemucs_6s",
            "-d",
            "cpu",
            "--shifts",
            shifts,
            "--overlap",
            overlap,
            "-o",
            str(stage2_dir),
            str(inst_wav),
        ]
        rc, tail = _run_demucs_process(cpu_cmd, env, _s2_cb)

    if rc != 0:
        raise RuntimeError(f"Erro no estágio 2 (Demucs 6s): {' | '.join(tail[-6:])}")

    model_dir = stage2_dir / "htdemucs_6s"
    subdirs = [p for p in model_dir.iterdir() if p.is_dir()] if model_dir.exists() else []
    if not subdirs:
        raise RuntimeError("Nenhuma pasta gerada pelo Demucs 6s no estágio 2.")
    track_dir = subdirs[0]

    final_wavs: list[tuple[str, Path]] = []
    if vocals_wav.is_file():
        final_wavs.append(("vocals", vocals_wav))
    for wf in sorted(track_dir.glob("*.wav")):
        k = wf.stem.lower()
        if k == "vocals":
            continue
        final_wavs.append((k, wf))

    folder_name = f"{sanitize_filename(input_path.stem, max_length=85)}__roformer_6stems"
    dest_dir = STEMS_DIR / folder_name
    final_dir = STEMS_DIR / f"{folder_name}_tmp"
    if final_dir.exists():
        shutil.rmtree(final_dir)
    final_dir.mkdir(parents=True, exist_ok=True)

    def _export_pair(item: tuple[str, Path]) -> dict:
        stem_key, src_wav = item
        label = STEM_LABELS_PT.get(stem_key, stem_key.capitalize())
        if output_format == "mp3" and ffmpeg_path:
            out_name = f"{stem_key}.mp3"
            out_path = final_dir / out_name
            _convert_wav_to_mp3(src_wav, out_path, ffmpeg_path)
        else:
            out_name = f"{stem_key}.wav"
            out_path = final_dir / out_name
            shutil.copy2(str(src_wav), str(out_path))
        return {
            "key": stem_key,
            "label": label,
            "filename": out_name,
            "size_bytes": out_path.stat().st_size,
        }

    stems_meta: list[dict] = []
    with ThreadPoolExecutor(max_workers=min(4, max(1, len(final_wavs)))) as pool:
        for idx, entry in enumerate(pool.map(_export_pair, final_wavs), start=1):
            stems_meta.append(entry)
            if progress_cb:
                progress_cb(89.0 + (idx / len(final_wavs)) * 10.0, f"Salvando faixa: {entry['label']}...")

    def _order_key(item: dict) -> tuple[int, str]:
        k = item["key"]
        return (STEM_ORDER.index(k) if k in STEM_ORDER else 99, k)

    stems_meta.sort(key=_order_key)

    if dest_dir.exists():
        shutil.rmtree(dest_dir)
    final_dir.rename(dest_dir)

    meta = {
        "folder": folder_name,
        "source_name": _with_split_tag(input_path.stem),
        "mode": "roformer_6stems",
        "mode_label": mode_label,
        "format": output_format,
        "engine": "hybrid_roformer_6s",
        "device": used_device,
        "fallback_to_cpu": fallback_to_cpu,
        "created_at": time.time(),
        "stems": stems_meta,
    }
    (dest_dir / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    if progress_cb:
        progress_cb(100.0, "6 faixas Estúdio (BS-RoFormer + Demucs 6s) prontas!")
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
        # Match _ai_status() fallback discovery: if default venv lacks CUDA but an external D: install has it,
        # prepend it to PYTHONPATH so separation actually uses CUDA instead of silently running CPU torch.
        import importlib.util

        default_has_cuda = False
        try:
            t_spec = importlib.util.find_spec("torch")
            if t_spec and t_spec.origin:
                t_lib = Path(t_spec.origin).parent / "lib"
                t_ver = Path(t_spec.origin).parent / "version.py"
                if t_ver.is_file() and "+cu" in t_ver.read_text(encoding="utf-8", errors="ignore"):
                    default_has_cuda = True
                elif t_lib.is_dir() and any((t_lib / dll).is_file() for dll in ("torch_cuda.dll", "c10_cuda.dll")):
                    default_has_cuda = True
        except Exception:
            pass

        if not default_has_cuda:
            for fallback in (Path(r"D:\MusiqueAI"), Path(r"D:\video-mp3-env\.venv\Lib\site-packages")):
                if fallback.is_dir() and (fallback / "torch" / "__init__.py").is_file():
                    fb_lib = fallback / "torch" / "lib"
                    if fb_lib.is_dir() and any((fb_lib / dll).is_file() for dll in ("torch_cuda.dll", "c10_cuda.dll")):
                        env["PYTHONPATH"] = str(fallback) + os.pathsep + env.get("PYTHONPATH", "")
                        fb_cache = fallback / "torch_cache"
                        if fb_cache.is_dir():
                            env["TORCH_HOME"] = str(fb_cache)
                        break

        d_torch_cache = Path("D:/video-mp3-env/torch_cache")
        if d_torch_cache.exists() and "TORCH_HOME" not in env:
            env["TORCH_HOME"] = str(d_torch_cache)

    if engine == "hybrid_roformer_6s":
        try:
            return _separate_hybrid_roformer_6s(
                input_path=input_path,
                model_filename=model,
                mode_label=cfg["label"],
                output_format=output_format,
                ffmpeg_path=ffmpeg_path,
                tmp_out=tmp_out,
                env=env,
                device=device,
                quality=quality,
                progress_cb=progress_cb,
            )
        finally:
            shutil.rmtree(tmp_out, ignore_errors=True)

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
        _get_console_python(),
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
                _get_console_python(),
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
