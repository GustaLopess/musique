"""Multi-DAW project export generators (Tempo MIDI, .dawproject universal format, and PT-BR guides).

Pure Python stdlib — zero extra pip dependencies.
"""
from __future__ import annotations

import gzip
import io
import struct
import uuid
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

DAW_PROFILES: dict[str, dict[str, str]] = {
    "reaper": {
        "id": "reaper",
        "name": "REAPER",
        "folder_suffix": "REAPER",
        "badge": "REAPER (.RPP)",
        "guide_file": "",
    },
    "fl_studio": {
        "id": "fl_studio",
        "name": "FL Studio",
        "folder_suffix": "FL Studio",
        "badge": "FL STUDIO (.FLP)",
        "guide_file": "LEIA-ME_FL_Studio.txt",
    },
    "ableton": {
        "id": "ableton",
        "name": "Ableton Live",
        "folder_suffix": "Ableton Live",
        "badge": "ABLETON LIVE (.ALS)",
        "guide_file": "LEIA-ME_Ableton_Live.txt",
    },
    "logic": {
        "id": "logic",
        "name": "Logic Pro",
        "folder_suffix": "Logic Pro",
        "badge": "LOGIC PRO (.DAWPROJECT)",
        "guide_file": "LEIA-ME_Logic_Pro.txt",
    },
    "dawproject": {
        "id": "dawproject",
        "name": "DAWproject (Studio One / Bitwig / Cubase 14+)",
        "folder_suffix": "DAWproject",
        "badge": "DAWPROJECT",
        "guide_file": "",
    },
    "cubase_protools": {
        "id": "cubase_protools",
        "name": "Cubase / Pro Tools",
        "folder_suffix": "DAW Pro",
        "badge": "CUBASE / PRO TOOLS",
        "guide_file": "LEIA-ME_DAW_Pro.txt",
    },
}


def _vlq(value: int) -> bytes:
    """Encode a non-negative integer as a MIDI variable-length quantity."""
    n = max(0, int(value))
    out = [n & 0x7F]
    n >>= 7
    while n > 0:
        out.append((n & 0x7F) | 0x80)
        n >>= 7
    return bytes(reversed(out))


def build_tempo_midi(bpm: float, title: str = "Musique", time_sig: str = "4/4") -> bytes:
    """Generate a valid Standard MIDI File (Type 0, 480 PPQ) carrying BPM & real time signature."""
    import math

    eff_bpm = max(20.0, min(320.0, float(bpm or 120.0)))
    mpqn = max(1, min(0xFFFFFF, round(60_000_000.0 / eff_bpm)))

    try:
        parts = str(time_sig or "4/4").strip().split("/")
        ts_num = max(1, min(32, int(parts[0])))
        ts_den = int(parts[1]) if len(parts) > 1 else 4
        if ts_den not in (1, 2, 4, 8, 16, 32):
            ts_den = 4
    except (TypeError, ValueError):
        ts_num, ts_den = 4, 4
    ts_dd = int(round(math.log2(ts_den)))

    safe_title = (title or "Musique").encode("ascii", errors="ignore")[:80] or b"Musique"
    track = bytearray()

    # Track Name meta-event (delta 0)
    track.extend(_vlq(0))
    track.extend(b"\xFF\x03")
    track.extend(_vlq(len(safe_title)))
    track.extend(safe_title)

    # Time Signature (delta 0): nn=num, dd=log2(den), cc=24, bb=8
    track.extend(_vlq(0))
    track.extend(b"\xFF\x58\x04" + bytes([ts_num, ts_dd, 24, 8]))

    # Set Tempo meta-event (delta 0): microseconds per quarter note (3 bytes BE)
    track.extend(_vlq(0))
    track.extend(b"\xFF\x51\x03")
    track.extend(mpqn.to_bytes(3, byteorder="big"))

    # End of Track (delta 0)
    track.extend(_vlq(0))
    track.extend(b"\xFF\x2F\x00")

    header = b"MThd" + struct.pack(">IHHH", 6, 0, 1, 480)
    trk_chunk = b"MTrk" + struct.pack(">I", len(track)) + bytes(track)
    return header + trk_chunk


def _new_id(prefix: str = "id") -> str:
    return f"{prefix}_{uuid.uuid4().hex[:10]}"


def build_dawproject_bytes(
    tracks_info: list[dict],
    bpm: float,
    master_volume: float,
    title: str,
    audio_entries: list[tuple[str, Path]],
    app_version: str = "4.7.0",
    markers: list[dict] | None = None,
) -> bytes:
    """Generate a standard .dawproject ZIP (supported by Studio One 6/7, Bitwig Studio 5+, Cubase 14+)."""
    eff_bpm = max(20.0, min(320.0, float(bpm or 120.0)))
    m_vol = max(0.0, min(2.0, float(master_volume if master_volume is not None else 1.0)))

    # 1. metadata.xml
    meta_root = ET.Element("MetaData")
    ET.SubElement(meta_root, "Title").text = str(title or "Musique")
    ET.SubElement(meta_root, "Comment").text = f"Exportado pelo Musique v{app_version} ({eff_bpm:.2f} BPM)"
    metadata_xml = ET.tostring(meta_root, encoding="utf-8", xml_declaration=True)

    # 2. project.xml
    proj = ET.Element("Project", {"version": "1.0"})
    ET.SubElement(proj, "Application", {"name": "Musique", "version": app_version})

    transport = ET.SubElement(proj, "Transport")
    ET.SubElement(
        transport,
        "Tempo",
        {"id": _new_id("tempo"), "unit": "bpm", "value": f"{eff_bpm:.3f}", "name": "Tempo"},
    )
    ET.SubElement(
        transport,
        "TimeSignature",
        {"id": _new_id("ts"), "numerator": "4", "denominator": "4", "name": "TimeSignature"},
    )

    structure = ET.SubElement(proj, "Structure")
    master_ch_id = _new_id("ch_master")
    master_track = ET.SubElement(
        structure,
        "Track",
        {"id": _new_id("tr_master"), "name": "Master", "loaded": "true"},
    )
    m_ch = ET.SubElement(
        master_track,
        "Channel",
        {
            "id": master_ch_id,
            "role": "master",
            "audioChannels": "2",
            "volume": f"{m_vol:.4f}",
            "solo": "false",
        },
    )
    ET.SubElement(m_ch, "Volume", {"id": _new_id("vol"), "unit": "linear", "value": f"{m_vol:.4f}"})

    arrangement = ET.SubElement(proj, "Arrangement", {"id": _new_id("arr")})
    if markers:
        markers_el = ET.SubElement(arrangement, "Markers")
        for m in markers:
            try:
                m_time = max(0.0, float(m.get("time", 0.0)))
            except (TypeError, ValueError):
                continue
            m_name = str(m.get("name") or "Marcador").strip()[:60] or "Marcador"
            ET.SubElement(
                markers_el,
                "Marker",
                {
                    "id": _new_id("mk"),
                    "time": f"{m_time:.6f}",
                    "name": m_name,
                },
            )
    root_lanes = ET.SubElement(arrangement, "Lanes", {"timeUnit": "seconds"})

    colors = [
        "#6366f1", "#f43f5e", "#10b981", "#f59e0b",
        "#06b6d4", "#a855f7", "#ec4899", "#84cc16",
    ]

    for idx, tr in enumerate(tracks_info):
        tr_id = _new_id("tr")
        ch_id = _new_id("ch")
        name = str(tr.get("name") or f"Track {idx + 1}")
        is_empty = bool(tr.get("empty")) or not str(tr.get("file") or "").strip()
        rel_file = str(tr.get("file") or "").replace("\\", "/")
        vol = max(0.0, min(2.0, float(tr.get("volume", 1.0))))
        pan = max(-1.0, min(1.0, float(tr.get("pan", 0.0))))
        # DAWproject Pan uses 0..1 where 0.5 is center
        pan_norm = max(0.0, min(1.0, (pan + 1.0) / 2.0))
        muted = "true" if tr.get("muted") else "false"
        solo = "true" if tr.get("solo") else "false"
        dur = max(0.5, float(tr.get("duration", 180.0)))

        tr_el = ET.SubElement(
            structure,
            "Track",
            {
                "id": tr_id,
                "name": name,
                "contentType": "audio",
                "color": colors[idx % len(colors)],
                "loaded": "true",
            },
        )
        ch_el = ET.SubElement(
            tr_el,
            "Channel",
            {
                "id": ch_id,
                "role": "regular",
                "audioChannels": "2",
                "destination": master_ch_id,
                "solo": solo,
            },
        )
        ET.SubElement(ch_el, "Volume", {"id": _new_id("vol"), "unit": "linear", "value": f"{vol:.4f}"})
        ET.SubElement(ch_el, "Pan", {"id": _new_id("pan"), "unit": "normalized", "value": f"{pan_norm:.4f}"})
        ET.SubElement(ch_el, "Mute", {"id": _new_id("mute"), "value": muted})

        if is_empty:
            continue

        offset_sec = float(tr.get("offset") or 0.0)
        clip_pos = max(0.0, offset_sec)
        clip_start = max(0.0, -offset_sec)
        clip_dur = max(0.25, dur - clip_start)
        tr_lanes = ET.SubElement(root_lanes, "Lanes", {"track": tr_id, "timeUnit": "seconds"})
        clips = ET.SubElement(tr_lanes, "Clips")
        clip = ET.SubElement(
            clips,
            "Clip",
            {
                "time": f"{clip_pos:.6f}",
                "duration": f"{clip_dur:.6f}",
                "contentTimeUnit": "seconds",
                "playStart": f"{clip_start:.6f}",
                "name": name,
            },
        )
        audio_el = ET.SubElement(
            clip,
            "Audio",
            {
                "timeUnit": "seconds",
                "duration": f"{dur:.6f}",
                "sampleRate": "44100",
                "channels": "2",
            },
        )
        ET.SubElement(audio_el, "File", {"path": f"audio/{rel_file}", "external": "false"})

    project_xml = ET.tostring(proj, encoding="utf-8", xml_declaration=True)

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, mode="w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        zf.writestr("metadata.xml", metadata_xml)
        zf.writestr("project.xml", project_xml)
        for arc, src_path in audio_entries:
            filename = Path(arc).name
            compress = zipfile.ZIP_STORED if filename.lower().endswith(".mp3") else zipfile.ZIP_DEFLATED
            zf.write(src_path, arcname=f"audio/{filename}", compress_type=compress)
    return buf.getvalue()


def build_daw_guide(
    daw_id: str,
    title: str,
    bpm: float,
    speed: float,
    pitch_semitones: int,
    tracks_info: list[dict],
    baked: bool,
    markers: list[dict] | None = None,
    app_version: str = "4.7.0",
) -> str:
    """Generate clear PT-BR import instructions + mix reference sheet for the target DAW."""
    eff_bpm = max(20.0, min(320.0, float(bpm or 120.0) * float(speed or 1.0)))
    profile = DAW_PROFILES.get(daw_id, DAW_PROFILES["cubase_protools"])
    midi_name = f"{title}_TempoMap.mid"

    steps_map: dict[str, list[str]] = {
        "fl_studio": [
            f"1. Abra o FL Studio e ajuste o projeto para {eff_bpm:.1f} BPM (ou arraste '{midi_name}' para importar o BPM e compasso 4/4 automaticamente).",
            "2. Selecione todos os arquivos WAV dentro da pasta 'Audio/' e arraste juntos para a Playlist (eles começarão alinhados no compasso 1).",
            "3. No Mixer do FL Studio, ajuste os volumes/pan abaixo caso queira reproduzir exatamente a mix feita no Musique.",
        ],
        "ableton": [
            f"1. No Ableton Live, arraste '{midi_name}' para a Arrangement View e aceite importar Tempo/Assinatura ({eff_bpm:.1f} BPM, 4/4).",
            "2. Selecione todos os arquivos WAV em 'Audio/', segure Ctrl (Windows) / Cmd (Mac) e arraste para a Arrangement View no compasso 1.1.1 — o Ableton cria uma pista para cada faixa.",
            "3. Dica: desative o 'Warp' em cada clipe se já exportou com o BPM/tom renderizados.",
        ],
        "logic": [
            f"1. No Logic Pro / GarageBand, use File > Import > MIDI File e escolha '{midi_name}' para definir {eff_bpm:.1f} BPM e compasso 4/4.",
            "2. Selecione todos os arquivos WAV de 'Audio/', arraste para a área de tracks no compasso 1 e escolha 'Create new tracks'.",
            "3. Ajuste os volumes e panorâmicas conforme a ficha técnica abaixo.",
        ],
        "cubase_protools": [
            f"1. Importe '{midi_name}' (File > Import > MIDI File) para aplicar automaticamente {eff_bpm:.1f} BPM e compasso 4/4.",
            "2. Importe todos os arquivos WAV de 'Audio/' alinhados no início da timeline (00:00:00 / Compasso 1).",
            "3. Confira os níveis e panorâmicas na ficha técnica abaixo para replicar sua mix.",
        ],
    }

    steps = steps_map.get(daw_id, steps_map["cubase_protools"])
    lines = [
        f"MUSIQUE — Exportação para {profile['name']}",
        "=" * 54,
        f"Projeto: {title}",
        f"BPM efetivo: {eff_bpm:.2f} BPM (4/4)",
        f"Tom / Pitch: {pitch_semitones:+d} semitons",
        f"FX renderizados nos WAVs: {'Sim (EQ/Tom/BPM já aplicados)' if baked else 'Não (stems limpos em 44.1 kHz PCM 16-bit)'}",
        "",
        "COMO IMPORTAR (3 PASSOS):",
        *steps,
        "",
        "FICHA TÉCNICA DA MIX NO MUSIQUE:",
        "-" * 54,
    ]
    for idx, tr in enumerate(tracks_info, start=1):
        name = str(tr.get("name") or f"Track {idx}")
        vol_pct = round(float(tr.get("volume", 1.0)) * 100)
        pan_val = float(tr.get("pan", 0.0))
        pan_txt = "C" if abs(pan_val) < 0.04 else (f"L{round(-pan_val * 100)}" if pan_val < 0 else f"R{round(pan_val * 100)}")
        flags = []
        if tr.get("muted"):
            flags.append("MUDO")
        if tr.get("solo"):
            flags.append("SOLO")
        flag_str = f" [{', '.join(flags)}]" if flags else ""
        if tr.get("empty") or not str(tr.get("file") or "").strip():
            lines.append(f"{idx:02d}. {name:<22} | Vol: {vol_pct:3d}% | Pan: {pan_txt:<4} | (Track vazia — pronta para gravar){flag_str}")
        else:
            lines.append(f"{idx:02d}. {name:<22} | Vol: {vol_pct:3d}% | Pan: {pan_txt:<4} | Arquivo: Audio/{tr['file']}{flag_str}")

    if markers:
        lines.append("")
        lines.append("MARCADORES DA TIMELINE:")
        lines.append("-" * 54)
        for idx, m in enumerate(markers, start=1):
            try:
                sec = max(0.0, float(m.get("time", 0.0)))
            except (TypeError, ValueError):
                sec = 0.0
            mins = int(sec // 60)
            rem = sec - mins * 60
            m_name = str(m.get("name") or f"Marcador {idx}").strip()
            lines.append(f"{idx:02d}. {mins:02d}:{rem:05.2f} — {m_name}")

    lines.append("")
    lines.append(f"Gerado automaticamente pelo Musique v{app_version}")
    return "\n".join(lines) + "\n"


def _flp_event_var(ev_id: int, payload: bytes) -> bytes:
    """Encode an FL Studio variable-length event (ID >= 192) with VLQ length prefix."""
    return bytes([ev_id]) + _vlq(len(payload)) + payload


def build_flp_bytes(tracks_info: list[dict], bpm: float, title: str = "Musique") -> bytes:
    """Generate a native FL Studio binary .flp project (FLhd + FLdt chunks).

    Creates one AudioClip channel per exported stem with:
      - Enabled / Mute state (Event 0)
      - Target Mixer / FX track (Event 22, 1-indexed)
      - Channel Volume & Pan (Event 219 LevelsEvent)
      - Color (Event 128), Name (Event 203), Sample Filename (Event 196)
      - Playlist Arrangement Item (Event 233, FL Studio 12/20 32-byte record)
        so stems open ALREADY placed on Playlist tracks at the right offset!
    """
    ppq = 96
    eff_bpm = max(20.0, min(522.0, float(bpm or 120.0)))
    fine_tempo = int(round(eff_bpm * 1000.0))
    ticks_per_sec = (eff_bpm / 60.0) * ppq

    events = bytearray()
    # Event 199: FL Studio version ASCII string (null-terminated)
    events.extend(_flp_event_var(199, b"20.9.2.2963\x00"))
    # Event 159: Build number (DWORD)
    events.extend(bytes([159]) + struct.pack("<I", 2963))
    # Event 156: Fine tempo in milli-BPM (DWORD)
    events.extend(bytes([156]) + struct.pack("<I", fine_tempo))
    # Event 23: Play mode = Song (1)
    events.extend(bytes([23, 1]))
    # Event 17 / 18: Time signature numerator / denominator (4/4)
    events.extend(bytes([17, 4, 18, 4]))
    # Event 206: Project title (UTF-16LE, null-terminated)
    title_bytes = (str(title or "Musique")[:80] + "\x00").encode("utf-16le")
    events.extend(_flp_event_var(206, title_bytes))

    palette = [0x004F9CE8, 0x005E3FF4, 0x0081B910, 0x000B9EF5, 0x00D4B606, 0x00F755A8, 0x009948EC, 0x0016CC84]

    audio_idx = 0
    playlist_items = bytearray()
    pattern_base = 20480

    for tr in tracks_info:
        if tr.get("empty") or not str(tr.get("file") or "").strip():
            continue
        name = str(tr.get("name") or f"Track {audio_idx + 1}")[:64]
        fname = Path(str(tr.get("file"))).name
        color = palette[audio_idx % len(palette)]
        vol_lin = max(0.0, min(1.25, float(tr.get("volume", 1.0))))
        pan_lin = max(-1.0, min(1.0, float(tr.get("pan", 0.0))))
        is_muted = bool(tr.get("muted", False))
        dur_sec = max(1.0, float(tr.get("duration", 180.0)))
        offset_sec = max(0.0, float(tr.get("offset") or 0.0))

        # Event 64: New channel (WORD = channel index)
        events.extend(bytes([64]) + struct.pack("<H", audio_idx))
        # Event 21: Channel type = AudioClip (4)
        events.extend(bytes([21, 4]))
        # Event 0: Enabled (1 = active, 0 = muted)
        events.extend(bytes([0, 0 if is_muted else 1]))
        # Event 22: Target Mixer / FX Track (1-indexed)
        events.extend(bytes([22, min(125, audio_idx + 1)]))
        # Event 128: Channel color (DWORD BGR)
        events.extend(bytes([128]) + struct.pack("<I", color))
        # Event 203: Channel name (UTF-16LE null-terminated)
        events.extend(_flp_event_var(203, (name + "\x00").encode("utf-16le")))
        # Event 196: Sample file path/name (UTF-16LE null-terminated, relative to .flp folder)
        events.extend(_flp_event_var(196, (fname + "\x00").encode("utf-16le")))
        # Event 219: LevelsEvent (pan Int32sl [-6400..6400], volume Int32ul [0..12800], pitch Int32sl)
        fl_pan = int(round(pan_lin * 6400.0))
        fl_vol = int(round(vol_lin * 10000.0))  # 1.0 -> 10000 (~0dB unity in FL Channel Rack)
        levels_payload = struct.pack("<iIi", fl_pan, max(0, min(12800, fl_vol)), 0)
        events.extend(_flp_event_var(219, levels_payload))

        # Event 233: PlaylistItem (32-byte record placing AudioClip directly on Playlist track)
        pos_ticks = int(round(offset_sec * ticks_per_sec))
        len_ticks = max(ppq, int(round(dur_sec * ticks_per_sec)))
        track_rvidx = max(1, 500 - audio_idx)
        item_index = audio_idx  # < pattern_base => AudioClip/Channel index
        # FL Studio 12/20 32-byte PlaylistItem layout:
        # position(I), pattern_base(H), item_index(H), length(I), track_rvidx(I),
        # group(H), unk(H), flags(H), unk2(H), start_offset(f), end_offset(f)
        playlist_items.extend(struct.pack(
            "<IHHIIHHHHff",
            pos_ticks,
            pattern_base,
            item_index,
            len_ticks,
            track_rvidx,
            0,      # group
            120,    # reserved
            64,     # flags (normal clip)
            0,      # reserved
            -1.0,   # start_offset (-1 = whole clip)
            -1.0,   # end_offset (-1 = whole clip)
        ))
        audio_idx += 1

    if playlist_items:
        # Event 233: Arrangement Playlist items
        events.extend(_flp_event_var(233, bytes(playlist_items)))

    # FLhd: length=6, format=0 (full song), num_channels, ppq=96
    flhd = b"FLhd" + struct.pack("<IHHH", 6, 0, max(1, audio_idx), ppq)
    fldt = b"FLdt" + struct.pack("<I", len(events)) + bytes(events)
    return flhd + fldt


def build_ableton_als_bytes(tracks_info: list[dict], bpm: float, title: str = "Musique") -> bytes:
    """Generate a valid gzip-compressed Ableton Live 11 XML .als project."""
    eff_bpm = max(20.0, min(320.0, float(bpm or 120.0)))
    beats_per_sec = eff_bpm / 60.0

    root = ET.Element("Ableton", {"MajorVersion": "5", "MinorVersion": "11.0_434", "Creator": "Musique"})
    live_set = ET.SubElement(root, "LiveSet")
    tracks_el = ET.SubElement(live_set, "Tracks")

    for idx, tr in enumerate(tracks_info):
        name = str(tr.get("name") or f"Track {idx + 1}")
        is_empty = bool(tr.get("empty")) or not str(tr.get("file") or "").strip()
        fname = Path(str(tr.get("file") or "")).name
        vol = max(0.0, min(2.0, float(tr.get("volume", 1.0))))
        pan = max(-1.0, min(1.0, float(tr.get("pan", 0.0))))
        dur_sec = max(1.0, float(tr.get("duration", 180.0)))
        offset_sec = max(0.0, float(tr.get("offset") or 0.0))
        start_beat = offset_sec * beats_per_sec
        dur_beats = dur_sec * beats_per_sec
        end_beat = start_beat + dur_beats

        at = ET.SubElement(tracks_el, "AudioTrack", {"Id": str(idx + 1)})
        nm = ET.SubElement(at, "Name")
        ET.SubElement(nm, "EffectiveName", {"Value": name})
        ET.SubElement(nm, "UserName", {"Value": name})
        ET.SubElement(at, "Color", {"Value": str((idx * 3) % 69)})

        dev_chain = ET.SubElement(at, "DeviceChain")
        mixer = ET.SubElement(dev_chain, "Mixer")
        v_el = ET.SubElement(mixer, "Volume")
        ET.SubElement(v_el, "Manual", {"Value": f"{vol:.4f}"})
        p_el = ET.SubElement(mixer, "Pan")
        ET.SubElement(p_el, "Manual", {"Value": f"{pan:.4f}"})
        sp_el = ET.SubElement(mixer, "Speaker")
        ET.SubElement(sp_el, "Manual", {"Value": "false" if tr.get("muted") else "true"})

        if not is_empty:
            main_seq = ET.SubElement(dev_chain, "MainSequencer")
            sample = ET.SubElement(main_seq, "Sample")
            arr_list = ET.SubElement(sample, "ArrangerAutomation")
            events = ET.SubElement(arr_list, "Events")
            ac = ET.SubElement(events, "AudioClip", {"Id": "0", "Time": f"{start_beat:.4f}"})
            ET.SubElement(ac, "CurrentStart", {"Value": f"{start_beat:.4f}"})
            ET.SubElement(ac, "CurrentEnd", {"Value": f"{end_beat:.4f}"})
            ET.SubElement(ac, "LoopStart", {"Value": "0"})
            ET.SubElement(ac, "LoopEnd", {"Value": f"{dur_beats:.4f}"})
            ET.SubElement(ac, "Name", {"Value": name})
            s_ref = ET.SubElement(ac, "SampleRef")
            f_ref = ET.SubElement(s_ref, "FileRef")
            ET.SubElement(f_ref, "RelativePathType", {"Value": "3"})
            ET.SubElement(f_ref, "RelativePath", {"Value": f"Samples/Imported/{fname}"})
            ET.SubElement(f_ref, "Path", {"Value": f"Samples/Imported/{fname}"})
            ET.SubElement(f_ref, "Name", {"Value": fname})

    master_track = ET.SubElement(live_set, "MasterTrack")
    m_dc = ET.SubElement(master_track, "DeviceChain")
    m_mix = ET.SubElement(m_dc, "Mixer")
    m_tempo = ET.SubElement(m_mix, "Tempo")
    ET.SubElement(m_tempo, "Manual", {"Value": f"{eff_bpm:.3f}"})
    ET.SubElement(live_set, "Name", {"Value": str(title or "Musique")})

    xml_bytes = ET.tostring(root, encoding="utf-8", xml_declaration=True)
    return gzip.compress(xml_bytes, compresslevel=6)
