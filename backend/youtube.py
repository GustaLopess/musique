from __future__ import annotations

import re
import subprocess
import time
from pathlib import Path
from typing import Callable
from urllib.parse import urlparse

from .config import BASE_DIR, get_downloads_dir, get_ffmpeg_path, sanitize_filename


def _get_yt_dlp():
    """Lazy-import yt_dlp only when a download/analysis is actually requested (saves RAM & startup time)."""
    import yt_dlp

    return yt_dlp

VALID_BITRATES: set[str] = {"128", "192", "320"}
VALID_VIDEO_QUALITIES: set[str] = {"best", "1080", "720", "480", "360"}
_TIME_RE = re.compile(r"^\d+(?::\d{1,2}){0,2}$")
_INFO_CACHE: dict[str, tuple[float, dict]] = {}
_INFO_CACHE_TTL = 120.0

ProgressCallback = Callable[[float, str], None]


def parse_timestamp(value: str | None) -> float | None:
    """Parse 'SS', 'MM:SS', or 'HH:MM:SS' into seconds. Returns None if blank."""
    raw = (value or "").strip()
    if not raw:
        return None
    if not _TIME_RE.match(raw):
        raise ValueError(f"Tempo inválido: '{raw}'. Use o formato MM:SS (ex.: 1:30).")
    parts = [int(p) for p in raw.split(":")]
    if len(parts) == 1:
        return float(parts[0])
    if len(parts) == 2:
        return float(parts[0] * 60 + parts[1])
    return float(parts[0] * 3600 + parts[1] * 60 + parts[2])


def _trim_media_file(
    file_path: Path,
    ffmpeg_path: str,
    start_sec: float | None,
    end_sec: float | None,
    is_mp4: bool,
) -> None:
    """Trim an MP3 or MP4 in place using ffmpeg when start/end is specified."""
    if start_sec is None and end_sec is None:
        return
    if start_sec is not None and end_sec is not None and end_sec <= start_sec:
        raise ValueError("O tempo final precisa ser maior que o tempo inicial.")

    tmp_path = file_path.with_name(f".trim_{file_path.name}")
    cmd: list[str] = [ffmpeg_path, "-y"]
    if start_sec is not None and start_sec > 0:
        cmd.extend(["-ss", str(start_sec)])
    cmd.extend(["-i", str(file_path)])
    if end_sec is not None:
        if start_sec is not None and start_sec > 0:
            duration = end_sec - start_sec
            cmd.extend(["-t", str(duration)])
        else:
            cmd.extend(["-to", str(end_sec)])

    if is_mp4:
        cmd.extend(["-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart"])
    else:
        cmd.extend(["-map_metadata", "0", "-c:a", "libmp3lame", "-q:a", "2"])
        cmd.extend(["-map", "0:a", "-map", "0:v?", "-c:v", "copy"])

    cmd.append(str(tmp_path))
    proc = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )
    if proc.returncode != 0 or not tmp_path.is_file():
        tmp_path.unlink(missing_ok=True)
        if not is_mp4:
            simple_cmd = [ffmpeg_path, "-y"]
            if start_sec is not None and start_sec > 0:
                simple_cmd.extend(["-ss", str(start_sec)])
            simple_cmd.extend(["-i", str(file_path)])
            if end_sec is not None:
                if start_sec is not None and start_sec > 0:
                    simple_cmd.extend(["-t", str(end_sec - start_sec)])
                else:
                    simple_cmd.extend(["-to", str(end_sec)])
            simple_cmd.extend(["-vn", "-c:a", "libmp3lame", "-q:a", "2", str(tmp_path)])
            proc2 = subprocess.run(simple_cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", check=False)
            if proc2.returncode != 0 or not tmp_path.is_file():
                tmp_path.unlink(missing_ok=True)
                raise RuntimeError(f"Erro ao cortar trecho: {proc2.stderr[-300:]}")
        else:
            raise RuntimeError(f"Erro ao cortar vídeo: {proc.stderr[-300:]}")

    tmp_path.replace(file_path)


def _cleanup_stray_thumbnails(base_name: str, target_dir: Path | None = None) -> None:
    folder = target_dir or get_downloads_dir()
    for ext in (".webp", ".jpg", ".jpeg", ".png"):
        for stray in folder.glob(f"{base_name}*{ext}"):
            try:
                stray.unlink(missing_ok=True)
            except Exception:
                pass


def expand_playlist_urls(url: str, max_items: int = 25) -> list[str]:
    """Expand a YouTube playlist URL into individual item URLs, or return [url]."""
    target_url = validate_url(url)
    platform = detect_platform(target_url)
    if platform != "youtube" or "list=" not in target_url:
        return [target_url]

    opts = _base_ydl_opts()
    opts.update({"noplaylist": False, "extract_flat": "in_playlist"})
    try:
        with _get_yt_dlp().YoutubeDL(opts) as ydl:
            info = ydl.extract_info(target_url, download=False)
    except Exception:
        return [target_url]

    if not info or "entries" not in info:
        return [target_url]

    urls: list[str] = []
    for entry in info.get("entries") or []:
        if not isinstance(entry, dict):
            continue
        item_url = entry.get("url") or entry.get("webpage_url") or ""
        if item_url and not item_url.startswith("http"):
            item_url = f"https://www.youtube.com/watch?v={item_url}"
        if item_url:
            urls.append(item_url)
        if len(urls) >= max_items:
            break
    return urls or [target_url]


def detect_platform(url: str) -> str:
    """Detect whether a URL belongs to YouTube, Instagram, or another host."""
    try:
        host = (urlparse((url or "").strip()).hostname or "").lower()
    except Exception:
        return "other"
    if host.startswith("www."):
        host = host[4:]
    if host == "youtu.be" or host == "youtube.com" or host.endswith(".youtube.com"):
        return "youtube"
    if host == "instagr.am" or host == "instagram.com" or host.endswith(".instagram.com"):
        return "instagram"
    return "other"


def _base_ydl_opts() -> dict:
    opts: dict = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "nocolor": True,
        "concurrent_fragment_downloads": 4,
    }
    ffmpeg_path = get_ffmpeg_path()
    if ffmpeg_path:
        opts["ffmpeg_location"] = str(Path(ffmpeg_path).parent)
    cookies_file = BASE_DIR / "cookies.txt"
    if cookies_file.is_file():
        opts["cookiefile"] = str(cookies_file)
    return opts


def _unwrap_info(info: dict | None) -> dict | None:
    """For carousels/playlists returned by yt-dlp, pick the first usable entry."""
    if not info:
        return None
    if info.get("_type") == "playlist" or "entries" in info:
        entries = [e for e in (info.get("entries") or []) if isinstance(e, dict)]
        if entries:
            return entries[0]
    return info


def _extract_title(info: dict, platform: str, video_id: str) -> str:
    title = (info.get("title") or "").strip()
    if title:
        return title
    description = (info.get("description") or "").strip()
    if description:
        first_line = next((line.strip() for line in description.splitlines() if line.strip()), "")
        if first_line:
            return first_line[:100]
    if platform == "instagram":
        return f"Instagram {video_id}" if video_id else "Vídeo do Instagram"
    return "Sem título"


def _friendly_error(exc: Exception, platform: str) -> RuntimeError:
    msg = str(exc)
    lower = msg.lower()
    if platform == "instagram" and any(
        token in lower
        for token in (
            "login",
            "cookies",
            "empty media response",
            "requested content is not available",
            "private",
            "rate-limit",
            "checkpoint",
        )
    ):
        return RuntimeError(
            "O Instagram exigiu login ou bloqueou o acesso a este vídeo/Reel. "
            "Verifique se o perfil é público. Se o erro continuar, atualize o yt-dlp "
            "ou coloque um arquivo cookies.txt na pasta do app."
        )
    return RuntimeError(msg)


def validate_url(url: str) -> str:
    cleaned = (url or "").strip()
    if not cleaned:
        raise ValueError("Informe um link do YouTube ou Instagram.")
    if not (cleaned.startswith("http://") or cleaned.startswith("https://")):
        raise ValueError("O link precisa começar com http:// ou https://.")
    return cleaned


def fetch_video_info(url: str) -> dict:
    """Fetch video metadata (YouTube, Instagram, etc.) without downloading (cached briefly)."""
    target_url = validate_url(url)
    now = time.time()
    cached = _INFO_CACHE.get(target_url)
    if cached and (now - cached[0]) < _INFO_CACHE_TTL:
        return dict(cached[1])

    platform = detect_platform(target_url)
    opts = _base_ydl_opts()
    try:
        with _get_yt_dlp().YoutubeDL(opts) as ydl:
            raw_info = ydl.extract_info(target_url, download=False)
    except Exception as exc:
        raise _friendly_error(exc, platform) from exc

    info = _unwrap_info(raw_info)
    if not info:
        raise RuntimeError("Não foi possível obter informações deste link.")

    video_id = info.get("id") or ""
    uploader = (
        info.get("uploader")
        or info.get("channel")
        or info.get("uploader_id")
        or ("Perfil desconhecido" if platform == "instagram" else "Canal desconhecido")
    )
    result = {
        "id": video_id,
        "title": _extract_title(info, platform, video_id),
        "uploader": uploader,
        "duration": int(info.get("duration") or 0),
        "thumbnail": info.get("thumbnail") or "",
        "webpage_url": info.get("webpage_url") or target_url,
        "platform": platform,
    }
    if len(_INFO_CACHE) > 50:
        _INFO_CACHE.clear()
    _INFO_CACHE[target_url] = (now, result)
    return dict(result)


def _clean_artist_title(info: dict, platform: str, video_id: str) -> str:
    """Build a clean 'Artist - Title' filename with NO trailing YouTube [id]."""
    title = _extract_title(info, platform, video_id)
    # Strip any trailing bracketed YouTube-like id if already present inside title
    title = re.sub(r"\s*\[[A-Za-z0-9_-]{8,16}\]\s*$", "", title).strip()
    artist = (
        info.get("artist")
        or info.get("uploader")
        or info.get("channel")
        or ""
    ).strip()
    if artist.lower().endswith(" - topic"):
        artist = artist[:-8].strip()
    if artist.lower() in {"canal desconhecido", "perfil desconhecido", "unknown", ""}:
        return title
    low_t = title.lower()
    low_a = artist.lower()
    if " - " in title or " – " in title or low_t.startswith(low_a):
        return title
    return f"{artist} - {title}"


def download_mp3(
    url: str,
    bitrate: str = "192",
    progress_cb: ProgressCallback | None = None,
    start_time: str | None = None,
    end_time: str | None = None,
    embed_metadata: bool = True,
) -> dict:
    """Download audio from YouTube/Instagram and convert it to MP3 using ffmpeg."""
    target_url = validate_url(url)
    platform = detect_platform(target_url)
    start_sec = parse_timestamp(start_time)
    end_sec = parse_timestamp(end_time)
    if bitrate not in VALID_BITRATES:
        bitrate = "192"

    ffmpeg_path = get_ffmpeg_path()
    if not ffmpeg_path:
        raise RuntimeError("FFmpeg não encontrado no sistema.")

    if progress_cb:
        progress_cb(2.0, "Buscando informações do vídeo...")

    downloads_dir = get_downloads_dir()
    info = fetch_video_info(target_url)
    clean_display = _clean_artist_title(info, platform, info["id"])
    safe_title = sanitize_filename(clean_display, max_length=100)
    suffix = " (trecho)" if (start_sec is not None or end_sec is not None) else ""
    base_name = f"{safe_title}{suffix}"
    output_template = str(downloads_dir / f"{base_name}.%(ext)s")
    final_mp3 = downloads_dir / f"{base_name}.mp3"

    def _hook(d: dict) -> None:
        if not progress_cb:
            return
        status = d.get("status")
        if status == "downloading":
            total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
            downloaded = d.get("downloaded_bytes") or 0
            if total > 0:
                pct = max(0.0, min(100.0, (downloaded / total) * 100.0))
                progress_cb(pct, f"Baixando áudio... {pct:.0f}%")
            else:
                progress_cb(50.0, "Baixando áudio...")
        elif status == "finished":
            progress_cb(99.0, "Convertendo para MP3...")

    def _run_download(with_thumbnail: bool) -> None:
        postprocessors: list[dict] = [
            {
                "key": "FFmpegExtractAudio",
                "preferredcodec": "mp3",
                "preferredquality": bitrate,
            }
        ]
        if embed_metadata:
            postprocessors.append({"key": "FFmpegMetadata", "add_metadata": True})
            if with_thumbnail:
                postprocessors.append({"key": "EmbedThumbnail", "already_have_thumbnail": False})

        opts = _base_ydl_opts()
        opts.update(
            {
                "format": "bestaudio/best",
                "outtmpl": output_template,
                "overwrites": True,
                "writethumbnail": bool(embed_metadata and with_thumbnail),
                "progress_hooks": [_hook],
                "postprocessors": postprocessors,
            }
        )
        with _get_yt_dlp().YoutubeDL(opts) as ydl:
            ydl.download([target_url])

    try:
        _run_download(with_thumbnail=True)
    except Exception as exc:
        err_lower = str(exc).lower()
        if embed_metadata and ("thumbnail" in err_lower or "embed" in err_lower or "pillow" in err_lower or "mutagen" in err_lower):
            _cleanup_stray_thumbnails(base_name, downloads_dir)
            try:
                _run_download(with_thumbnail=False)
            except Exception as exc2:
                raise _friendly_error(exc2, platform) from exc2
        else:
            raise _friendly_error(exc, platform) from exc
    finally:
        _cleanup_stray_thumbnails(base_name, downloads_dir)

    if not final_mp3.exists():
        matches = sorted(
            downloads_dir.glob(f"{base_name}*.mp3"),
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        if not matches:
            raise RuntimeError("O arquivo MP3 final não foi encontrado após o download.")
        final_mp3 = matches[0]

    if start_sec is not None or end_sec is not None:
        if progress_cb:
            progress_cb(99.0, "Cortando trecho selecionado...")
        _trim_media_file(final_mp3, ffmpeg_path, start_sec, end_sec, is_mp4=False)

    if progress_cb:
        progress_cb(100.0, "MP3 pronto!")

    return {
        "filename": final_mp3.name,
        "title": clean_display,
        "path": str(final_mp3),
        "size_bytes": final_mp3.stat().st_size,
        "duration": info["duration"],
        "format": "mp3",
        "bitrate": bitrate,
        "platform": platform,
    }


def _video_format_selector(quality: str) -> str:
    if quality in {"1080", "720", "480", "360"}:
        return (
            f"bestvideo[height<={quality}][ext=mp4]+bestaudio[ext=m4a]/"
            f"bestvideo[height<={quality}]+bestaudio/"
            f"best[height<={quality}][ext=mp4]/"
            f"best[height<={quality}]/best"
        )
    return "bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best[ext=mp4]/best"


def download_mp4(
    url: str,
    quality: str = "best",
    progress_cb: ProgressCallback | None = None,
    start_time: str | None = None,
    end_time: str | None = None,
) -> dict:
    """Download video from YouTube/Instagram and save it as MP4 using ffmpeg."""
    target_url = validate_url(url)
    platform = detect_platform(target_url)
    start_sec = parse_timestamp(start_time)
    end_sec = parse_timestamp(end_time)
    if quality not in VALID_VIDEO_QUALITIES:
        quality = "best"

    ffmpeg_path = get_ffmpeg_path()
    if not ffmpeg_path:
        raise RuntimeError("FFmpeg não encontrado no sistema.")

    if progress_cb:
        progress_cb(2.0, "Buscando informações do vídeo...")

    downloads_dir = get_downloads_dir()
    info = fetch_video_info(target_url)
    clean_display = _clean_artist_title(info, platform, info["id"])
    safe_title = sanitize_filename(clean_display, max_length=100)
    suffix = " (trecho)" if (start_sec is not None or end_sec is not None) else ""
    base_name = f"{safe_title}{suffix}"
    output_template = str(downloads_dir / f"{base_name}.%(ext)s")
    final_mp4 = downloads_dir / f"{base_name}.mp4"

    def _hook(d: dict) -> None:
        if not progress_cb:
            return
        status = d.get("status")
        if status == "downloading":
            total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
            downloaded = d.get("downloaded_bytes") or 0
            if total > 0:
                pct = max(0.0, min(100.0, (downloaded / total) * 100.0))
                progress_cb(pct, f"Baixando vídeo... {pct:.0f}%")
            else:
                progress_cb(50.0, "Baixando vídeo...")
        elif status == "finished":
            progress_cb(99.0, "Finalizando MP4...")

    opts = _base_ydl_opts()
    opts.update(
        {
            "format": _video_format_selector(quality),
            "outtmpl": output_template,
            "overwrites": True,
            "merge_output_format": "mp4",
            "progress_hooks": [_hook],
            "postprocessors": [
                {
                    "key": "FFmpegVideoConvertor",
                    "preferedformat": "mp4",
                }
            ],
        }
    )

    try:
        with _get_yt_dlp().YoutubeDL(opts) as ydl:
            ydl.download([target_url])
    except Exception as exc:
        raise _friendly_error(exc, platform) from exc

    if not final_mp4.exists():
        matches = sorted(
            downloads_dir.glob(f"{base_name}*.mp4"),
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        if not matches:
            raise RuntimeError("O arquivo MP4 final não foi encontrado após o download.")
        final_mp4 = matches[0]

    if start_sec is not None or end_sec is not None:
        if progress_cb:
            progress_cb(99.0, "Cortando trecho do vídeo...")
        _trim_media_file(final_mp4, ffmpeg_path, start_sec, end_sec, is_mp4=True)

    if progress_cb:
        progress_cb(100.0, "MP4 pronto!")

    return {
        "filename": final_mp4.name,
        "title": clean_display,
        "path": str(final_mp4),
        "size_bytes": final_mp4.stat().st_size,
        "duration": info["duration"],
        "format": "mp4",
        "quality": quality,
        "platform": platform,
    }
