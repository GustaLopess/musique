/* Musique Web Mode Shim — powers the EXACT same Musique frontend on GitHub Pages
 * using Supabase (Auth, Comunidade, Chat, Config) + Azure Blob Storage (via Edge Function)
 * + in-browser JSZip/WebAudio DAW. Only local processing (YT download / AI separation) is disabled.
 */
(() => {
  const host = (location.hostname || "").toLowerCase();
  const forceWeb = window.__MUSIQUE_WEB_MODE__ === true || host.endsWith("github.io");
  if (!forceWeb) return;

  window.__MUSIQUE_WEB_MODE__ = true;
  document.documentElement.classList.add("musique-web-mode");

  const SUPABASE_URL = "https://zywclozlehmkqsaiwdmb.supabase.co";
  const SUPABASE_KEY = "sb_publishable_MpZ1-fSX9EQMja_W-97-xw_r7X8ufdK";
  const BUCKET = "musique-shared";
  const AZURE_FN_URL = `${SUPABASE_URL}/functions/v1/azure-storage`;
  const VERSION = window.__MUSIQUE_VERSION__ || "4.9.2";

  const nativeFetch = window.fetch.bind(window);
  let sb = null;
  function getSb() {
    if (!sb && window.supabase && window.supabase.createClient) {
      sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
    }
    return sb;
  }

  // Virtual in-memory library for browser DAW playback
  const virtualStems = new Map(); // folder -> { folder, title, stems: [{name,filename,size_bytes,url,blob}], meta, markers, track_offsets }
  const virtualDownloads = new Map(); // filename -> { filename, title, size_bytes, url, type, created_at }
  const mediaBlobUrls = new Map(); // "/api/files/stem/folder/file" -> blobUrl

  window.__webResolveMediaUrl = (url) => {
    if (!url) return url;
    const hit = mediaBlobUrls.get(url);
    if (hit) return hit;
    try {
      const dec = decodeURIComponent(url);
      if (mediaBlobUrls.has(dec)) return mediaBlobUrls.get(dec);
    } catch (_) {}
    return url;
  };

  function jsonResp(data, status = 200) {
    return new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  function loadSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem("musique_web_settings") || "{}");
      return Object.assign({
        downloads_dir: "Navegador (App Web)",
        stems_dir: "Navegador (App Web)",
        audio_format: "mp3",
        audio_bitrate: "320",
        theme: "dark",
        palette: "mono",
        community_nickname: "",
        client_id: "web-" + (localStorage.getItem("musique_web_cid") || (() => {
          const id = Math.random().toString(36).slice(2, 12);
          localStorage.setItem("musique_web_cid", id);
          return id;
        })()),
      }, saved);
    } catch {
      return { downloads_dir: "Navegador (App Web)", stems_dir: "Navegador (App Web)" };
    }
  }

  function saveSettings(patch) {
    const cur = loadSettings();
    const next = Object.assign({}, cur, patch || {});
    localStorage.setItem("musique_web_settings", JSON.stringify(next));
    return next;
  }

  async function parseBody(init) {
    if (!init || !init.body) return {};
    if (typeof init.body === "string") {
      try { return JSON.parse(init.body); } catch { return {}; }
    }
    return {};
  }

  async function getAzureDownloadUrl(blobPath) {
    const r = await nativeFetch(AZURE_FN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "sign_download", blob_path: blobPath }),
    });
    if (!r.ok) {
      const e = await r.json().catch(() => ({}));
      throw new Error(e.error || "Falha ao obter link do Azure.");
    }
    const d = await r.json();
    return d.url;
  }

  async function resolveTrackUrl(track) {
    if (track.storage_provider === "azure" && track.file_path) {
      return await getAzureDownloadUrl(track.file_path);
    }
    return track.public_url || "";
  }

  async function handleApi(urlStr, init = {}) {
    const url = new URL(urlStr, location.origin);
    const path = url.pathname;
    const method = (init.method || "GET").toUpperCase();
    const client = getSb();

    // Health & config
    if (path === "/api/health") {
      return jsonResp({
        ok: true,
        mode: "web",
        app_version: VERSION,
        ffmpeg: false,
        yt_dlp_version: null,
        gpu: { available: false, name: "Navegador" },
        ai: { installed: false, engine_type: "none" },
        processing_available: false,
      });
    }
    if (path === "/api/app-config") {
      const { data } = await client.from("app_config").select("*").eq("id", 1).maybeSingle();
      return jsonResp(data || { announcement_active: false, community_uploads_enabled: true, community_chat_enabled: true });
    }
    if (path === "/api/updates/check") {
      return jsonResp({
        current_version: VERSION,
        latest_version: VERSION,
        update_available: false,
        notes: "App Web atualizado automaticamente via GitHub Pages.",
      });
    }
    if (path === "/api/settings") {
      if (method === "POST") {
        const patch = await parseBody(init);
        return jsonResp(saveSettings(patch));
      }
      return jsonResp(loadSettings());
    }
    if (path === "/api/mobile/info") {
      return jsonResp({ url: location.href, local_ip: location.hostname, port: 443, urls: [location.href] });
    }
    if (path === "/api/system/storage-usage") {
      return jsonResp({ ok: true, mode: "web", total_bytes: 0, app_bytes: 0, ai_total_bytes: 0, ai_engine_bytes: 0, models_bytes: 0, downloads_bytes: 0, downloads_files: 0, stems_bytes: 0, temp_bytes: 0 });
    }
    if (path === "/api/system/trim-memory" || path === "/api/open-folder" || path === "/api/cache/clear" || path === "/api/window/show") {
      return jsonResp({ ok: true });
    }

    // Processing disabled in browser mode
    if (
      path === "/api/download" ||
      path === "/api/info" ||
      path === "/api/update-ytdlp" ||
      path.startsWith("/api/separate/") ||
      path.startsWith("/api/ai/") ||
      path === "/api/mobile/firewall-allow" ||
      path === "/api/settings/pick-folder" ||
      path === "/api/settings/pick-ai-folder" ||
      path === "/api/updates/install" ||
      path === "/api/updates/repair" ||
      path === "/api/shutdown"
    ) {
      return jsonResp({ detail: "Processamento (download/separação IA) disponível apenas no app para PC." }, 400);
    }

    // Auth
    if (path === "/api/auth/me") {
      const { data } = await client.auth.getSession();
      const user = data?.session?.user;
      if (!user) return jsonResp({ logged_in: false, user: null });
      const { data: prof } = await client.from("profiles").select("*").eq("id", user.id).maybeSingle();
      if (!prof) return jsonResp({ logged_in: false, user: null });
      return jsonResp({ logged_in: true, user: Object.assign({}, prof, { email: user.email }) });
    }
    if (path === "/api/auth/login" && method === "POST") {
      const { email, password } = await parseBody(init);
      const { data, error } = await client.auth.signInWithPassword({ email: (email || "").trim().toLowerCase(), password: password || "" });
      if (error) return jsonResp({ detail: error.message }, 400);
      const { data: prof } = await client.from("profiles").select("*").eq("id", data.user.id).maybeSingle();
      return jsonResp({ ok: true, user: Object.assign({}, prof || {}, { email: data.user.email }) });
    }
    if (path === "/api/auth/signup" && method === "POST") {
      const { email, password, username } = await parseBody(init);
      const { data, error } = await client.auth.signUp({
        email: (email || "").trim().toLowerCase(),
        password: password || "",
        options: { data: { username: (username || "").trim() } },
      });
      if (error) return jsonResp({ detail: error.message }, 400);
      if (!data.session) {
        return jsonResp({ ok: true, needs_email_confirmation: true, message: "Conta criada! Verifique seu e-mail para confirmar." });
      }
      const { data: prof } = await client.from("profiles").select("*").eq("id", data.user.id).maybeSingle();
      return jsonResp({ ok: true, user: Object.assign({}, prof || {}, { email: data.user.email }) });
    }
    if (path === "/api/auth/logout" && method === "POST") {
      await client.auth.signOut();
      return jsonResp({ ok: true });
    }
    if (path === "/api/auth/profile" && method === "POST") {
      const { username } = await parseBody(init);
      const { data: sess } = await client.auth.getSession();
      const user = sess?.session?.user;
      if (!user) return jsonResp({ detail: "Login obrigatório." }, 401);
      const { data, error } = await client.from("profiles").update({ username: String(username || "").trim() }).eq("id", user.id).select().single();
      if (error) return jsonResp({ detail: error.message }, 400);
      return jsonResp({ ok: true, user: Object.assign({}, data, { email: user.email }) });
    }

    // Telemetry
    if (path === "/api/telemetry/heartbeat") {
      try { await client.rpc("heartbeat_session", { p_app_version: `web-${VERSION}` }); } catch (_) {}
      return jsonResp({ ok: true });
    }

    // Community tracks
    if (path === "/api/community/tracks" && method === "GET") {
      let query = client.from("shared_tracks").select("*").order("created_at", { ascending: false }).limit(60);
      const kind = url.searchParams.get("kind") || "";
      const q = (url.searchParams.get("q") || "").trim();
      if (kind === "mp3" || kind === "stems_zip") query = query.eq("kind", kind);
      if (q) query = query.ilike("title", `%${q}%`);
      const { data, error } = await query;
      if (error) return jsonResp({ detail: error.message }, 502);
      const tracks = (data || []).map((t) => {
        const installed = virtualStems.has(t.id) || virtualDownloads.has(t.id);
        return Object.assign({}, t, {
          installed,
          installed_in: installed ? (t.kind === "stems_zip" ? "stems" : "downloads") : null,
          local_folder: virtualStems.has(t.id) ? t.id : null,
          local_filename: virtualDownloads.has(t.id) ? t.id : null,
        });
      });
      return jsonResp({
        tracks,
        storage: { used_bytes: 0, quota_bytes: 5 * 1024 * 1024 * 1024, free_bytes: 5 * 1024 * 1024 * 1024 },
        local_summary: { installed_count: tracks.filter((t) => t.installed).length, pending_count: tracks.filter((t) => !t.installed).length },
      });
    }

    if (path.startsWith("/api/community/tracks/") && method === "DELETE") {
      const id = decodeURIComponent(path.slice("/api/community/tracks/".length));
      const { data: tr } = await client.from("shared_tracks").select("*").eq("id", id).maybeSingle();
      if (!tr) return jsonResp({ detail: "Faixa não encontrada." }, 404);
      if (tr.storage_provider === "azure" && tr.file_path) {
        const { data: sess } = await client.auth.getSession();
        const tok = sess?.session?.access_token || "";
        await nativeFetch(AZURE_FN_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` },
          body: JSON.stringify({ action: "delete", blob_path: tr.file_path }),
        });
      } else if (tr.file_path) {
        await client.storage.from(BUCKET).remove([tr.file_path]);
      }
      const { error } = await client.from("shared_tracks").delete().eq("id", id);
      if (error) return jsonResp({ detail: error.message }, 403);
      return jsonResp({ ok: true });
    }

    if (path.startsWith("/api/community/import/") && method === "POST") {
      const id = decodeURIComponent(path.slice("/api/community/import/".length));
      const { data: tr, error } = await client.from("shared_tracks").select("*").eq("id", id).maybeSingle();
      if (error || !tr) return jsonResp({ detail: "Música não encontrada." }, 404);
      const downloadUrl = await resolveTrackUrl(tr);
      if (!downloadUrl) return jsonResp({ detail: "Link do arquivo indisponível." }, 400);

      if (tr.kind === "stems_zip") {
        const r = await nativeFetch(downloadUrl);
        if (!r.ok) return jsonResp({ detail: "Falha ao baixar sessão." }, 502);
        const buf = await r.arrayBuffer();
        const zip = await window.JSZip.loadAsync(buf);
        const folder = tr.title.replace(/[\\/:*?"<>|]/g, "_").slice(0, 80) || tr.id;
        const stems = [];
        let markers = [];
        let trackOffsets = {};
        for (const f of Object.values(zip.files)) {
          if (f.dir) continue;
          const base = f.name.split("/").pop();
          if (base === "session_meta.json" || base === "daw_state.json") {
            try {
              const meta = JSON.parse(await f.async("text"));
              if (Array.isArray(meta.markers)) markers = meta.markers;
              if (meta.track_offsets && typeof meta.track_offsets === "object") trackOffsets = meta.track_offsets;
            } catch (_) {}
            continue;
          }
          if (!/\.(wav|mp3|ogg|m4a|flac)$/i.test(base)) continue;
          const blob = await f.async("blob");
          const ext = base.split(".").pop().toLowerCase();
          const mime = ext === "mp3" ? "audio/mpeg" : ext === "wav" ? "audio/wav" : ext === "ogg" ? "audio/ogg" : "audio/mp4";
          const typedBlob = new Blob([blob], { type: mime });
          const blobUrl = URL.createObjectURL(typedBlob);
          mediaBlobUrls.set(`/api/files/stem/${encodeURIComponent(folder)}/${encodeURIComponent(base)}`, blobUrl);
          mediaBlobUrls.set(`/api/files/stem/${folder}/${base}`, blobUrl);
          stems.push({
            name: base.replace(/\.[^.]+$/, ""),
            filename: base,
            size_bytes: typedBlob.size,
            url: blobUrl,
            blob: typedBlob,
          });
        }
        virtualStems.set(folder, {
          folder,
          title: tr.title,
          stems,
          markers,
          track_offsets: trackOffsets,
          bpm: tr.bpm,
          key_label: tr.key_label,
          created_at: Date.now() / 1000,
        });
        virtualStems.set(tr.id, virtualStems.get(folder));
        try { client.rpc("increment_track_downloads", { p_track_id: tr.id }); } catch (_) {}
        return jsonResp({
          ok: true,
          kind: "stems_zip",
          folder,
          stems: stems.map(({ name, filename, size_bytes }) => ({ name, filename, size_bytes })),
        });
      }

      const fname = `${(tr.title || "musica").replace(/[\\/:*?"<>|]/g, "_").slice(0, 80)}.mp3`;
      virtualDownloads.set(fname, {
        filename: fname,
        title: tr.title,
        size_bytes: tr.size_bytes || 0,
        type: "mp3",
        created_at: Date.now() / 1000,
      });
      virtualDownloads.set(tr.id, virtualDownloads.get(fname));
      mediaBlobUrls.set(`/api/files/download/${encodeURIComponent(fname)}`, downloadUrl);
      mediaBlobUrls.set(`/api/files/download/${fname}`, downloadUrl);
      try { client.rpc("increment_track_downloads", { p_track_id: tr.id }); } catch (_) {}
      return jsonResp({ ok: true, kind: "mp3", filename: fname });
    }

    // Community chat & comments
    if (path === "/api/community/chat" && method === "GET") {
      const trackId = url.searchParams.get("track_id") || "";
      let q = client.from("community_messages").select("*").order("created_at", { ascending: true }).limit(120);
      q = trackId ? q.eq("track_id", trackId) : q.is("track_id", null);
      const { data, error } = await q;
      if (error) return jsonResp({ detail: error.message }, 502);
      return jsonResp({ messages: data || [] });
    }
    if (path === "/api/community/chat" && method === "POST") {
      const { body, track_id } = await parseBody(init);
      const { data: sess } = await client.auth.getSession();
      const user = sess?.session?.user;
      if (!user) return jsonResp({ detail: "Entre na sua conta para enviar mensagens." }, 401);
      const { data: prof } = await client.from("profiles").select("*").eq("id", user.id).maybeSingle();
      const { data, error } = await client.from("community_messages").insert({
        user_id: user.id,
        username: prof?.username || user.email.split("@")[0],
        role: prof?.role || "user",
        track_id: track_id || null,
        body: String(body || "").trim(),
      }).select().single();
      if (error) return jsonResp({ detail: error.message }, 400);
      return jsonResp({ ok: true, message: data });
    }
    if (path.startsWith("/api/community/chat/") && method === "DELETE") {
      const id = decodeURIComponent(path.slice("/api/community/chat/".length));
      const { error } = await client.from("community_messages").delete().eq("id", id);
      if (error) return jsonResp({ detail: error.message }, 403);
      return jsonResp({ ok: true });
    }
    if (path === "/api/community/online") {
      return jsonResp({ users: [] });
    }

    // Virtual Library
    if (path === "/api/library") {
      const seenFolders = new Set();
      const stems = [];
      for (const s of virtualStems.values()) {
        if (seenFolders.has(s.folder)) continue;
        seenFolders.add(s.folder);
        stems.push({
          folder: s.folder,
          title: s.title,
          model: "web",
          created_at: s.created_at,
          stems: s.stems.map(({ name, filename, size_bytes }) => ({ name, filename, size_bytes })),
          markers: s.markers || [],
          track_offsets: s.track_offsets || {},
        });
      }
      const seenFiles = new Set();
      const downloads = [];
      for (const d of virtualDownloads.values()) {
        if (seenFiles.has(d.filename)) continue;
        seenFiles.add(d.filename);
        downloads.push(d);
      }
      return jsonResp({ downloads, stems });
    }

    // Stem peaks computed directly in browser with Web Audio API
    if (path.startsWith("/api/files/stem-peaks/")) {
      const parts = path.slice("/api/files/stem-peaks/".length).split("/");
      const folder = decodeURIComponent(parts[0] || "");
      const filename = decodeURIComponent(parts.slice(1).join("/") || "");
      const session = virtualStems.get(folder);
      const stem = session?.stems?.find((s) => s.filename === filename);
      if (!stem || !stem.blob) return jsonResp({ peaks: [] });
      try {
        const ac = new (window.AudioContext || window.webkitAudioContext)();
        const ab = await stem.blob.arrayBuffer();
        const audioBuf = await ac.decodeAudioData(ab);
        const raw = audioBuf.getChannelData(0);
        const bins = 240;
        const step = Math.max(1, Math.floor(raw.length / bins));
        const peaks = [];
        for (let i = 0; i < bins; i++) {
          let max = 0;
          const start = i * step;
          const end = Math.min(raw.length, start + step);
          for (let j = start; j < end; j += Math.max(1, Math.floor(step / 32))) {
            const v = Math.abs(raw[j]);
            if (v > max) max = v;
          }
          peaks.push(Number(max.toFixed(3)));
        }
        ac.close().catch(() => {});
        return jsonResp({ peaks, duration: audioBuf.duration });
      } catch {
        return jsonResp({ peaks: [] });
      }
    }

    // Audio / ASIO settings (browser mode)
    if (path === "/api/audio/devices" && method === "GET") {
      const s = loadSettings();
      return jsonResp({
        ok: true,
        drivers: ["WASAPI", "ASIO", "DirectSound"],
        asio_drivers: [],
        hardware_devices: [],
        settings: {
          audio_driver: s.audio_driver || "WASAPI",
          asio_driver: s.asio_driver || "",
          audio_input: s.audio_input || "",
          audio_output: s.audio_output || "",
          sample_rate: Number(s.sample_rate || 48000),
          buffer_size: Number(s.buffer_size || 256),
        },
      });
    }
    if (path === "/api/audio/settings" && method === "POST") {
      const patch = await parseBody(init);
      const next = saveSettings(patch);
      return jsonResp({ ok: true, settings: next });
    }

    // DAW project creation (web virtual memory)
    if (path === "/api/daw/project/create" && method === "POST") {
      const body = await parseBody(init);
      const rawName = String(body.name || "Novo Projeto").trim().slice(0, 80) || "Novo Projeto";
      const bpm = Math.max(40, Math.min(240, Number(body.bpm || 120)));
      const trackCount = Math.max(1, Math.min(12, Number(body.tracks || 4)));
      const folder = `${rawName.replace(/[\\/:*?"<>|]/g, "_").slice(0, 56)}_${Date.now().toString(36)}`;
      const stems = [];
      for (let i = 1; i <= trackCount; i++) {
        stems.push({ key: `track_${i}`, label: `Track ${i}`, filename: "", size_bytes: 0, empty: true, offset: 0, url: null, blob: null });
      }
      const meta = {
        folder,
        source_name: rawName,
        mode: "daw_project",
        format: "wav",
        bpm,
        created_at: Date.now() / 1000,
        stems: stems.map(({ key, label, filename, size_bytes, empty, offset }) => ({ key, label, filename, size_bytes, empty, offset })),
        total_size_bytes: 0,
        markers: [],
        daw_state: { master: 1.0, speed: 1.0, pitch: 0, eq_enabled: true, eq_gains: [0, 0, 0, 0, 0], markers: [], tracks: [] },
      };
      virtualStems.set(folder, { folder, title: rawName, stems, markers: [], track_offsets: {}, bpm, created_at: meta.created_at, meta });
      return jsonResp({ ok: true, folder, stems: meta });
    }

    // VST3 endpoints (native PC only — free legal catalog works everywhere)
    if (path === "/api/daw/vst/free-catalog" && method === "GET") {
      return jsonResp({
        ok: true,
        plugins: [
          { name: "Vital", category: "Sintetizador Wavetable", license: "Free Tier / GPLv3", description: "Sintetizador wavetable poderoso para pop, eletrônico e trap.", url: "https://vital.audio/" },
          { name: "Surge XT", category: "Sintetizador Híbrido", license: "GPLv3 Open Source", description: "Sintetizador profissional gratuito com +2.000 presets.", url: "https://surge-synthesizer.github.io/" },
          { name: "Valhalla Supermassive", category: "Reverb & Delay", license: "Freeware Oficial", description: "Reverbs e delays gigantes para vocais, guitarras e pads.", url: "https://valhalladsp.com/shop/reverb/valhalla-supermassive/" },
          { name: "TDR Nova", category: "EQ Dinâmico", license: "Freeware Oficial", description: "Equalizador paramétrico dinâmico de estúdio.", url: "https://www.tokyodawn.net/tdr-nova/" },
          { name: "Xfer OTT", category: "Compressor Multibanda", license: "Freeware Oficial", description: "Compressor multibanda famoso para presença e peso.", url: "https://xferrecords.com/freeware" },
          { name: "Dragonfly Reverb", category: "Hall / Room / Plate", license: "GPLv3 Open Source", description: "Pacote leve de reverbs acústicos realistas.", url: "https://michaelwillis.github.io/dragonfly-reverb/" },
          { name: "Spitfire LABS", category: "Instrumentos Acústicos", license: "Freeware Oficial", description: "Pianos, cordas e texturas gravadas por músicos reais.", url: "https://labs.spitfireaudio.com/" },
          { name: "ChowTapeModel", category: "Saturação de Fita", license: "GPLv3 Open Source", description: "Emulação física de fita analógica.", url: "https://chowdsp.com/products.html" },
        ],
      });
    }
    if ((path === "/api/daw/vst/status" || path === "/api/daw/vst/scan") && method === "GET") {
      return jsonResp({ ok: true, mode: "web", host_installed: false, host_version: null, vst3_dirs: [], plugins: [], plugins_count: 0 });
    }
    if (path.startsWith("/api/daw/vst/")) {
      return jsonResp({ detail: "Plugins VST3 nativos estão disponíveis apenas no app para PC. Use a aba FX Tempo Real no navegador!" }, 400);
    }

    // DAW state operations in memory
    if (path === "/api/daw/state" && method === "POST") {
      const body = await parseBody(init);
      const s = virtualStems.get(body.folder);
      if (s) {
        if (Array.isArray(body.markers)) s.markers = body.markers;
        if (body.track_offsets && typeof body.track_offsets === "object") s.track_offsets = body.track_offsets;
      }
      return jsonResp({ ok: true });
    }
    if (path === "/api/daw/track/add-empty" && method === "POST") {
      const body = await parseBody(init);
      const s = virtualStems.get(body.folder);
      if (s) {
        const name = String(body.name || `Faixa ${s.stems.length + 1}`);
        const filename = `${name.replace(/[^a-zA-Z0-9_\-]/g, "_")}.empty`;
        s.stems.push({ name, filename, size_bytes: 0, url: null, blob: null, empty: true });
        return jsonResp({ ok: true, filename, name, stems: s.stems.map(({ name: n, filename: fn, size_bytes }) => ({ name: n, filename: fn, size_bytes })) });
      }
      return jsonResp({ detail: "Sessão não encontrada." }, 404);
    }
    if (path === "/api/daw/track/delete" && method === "POST") {
      const body = await parseBody(init);
      const s = virtualStems.get(body.folder);
      if (s) {
        s.stems = s.stems.filter((x) => x.filename !== body.filename);
        return jsonResp({ ok: true, stems: s.stems.map(({ name, filename, size_bytes }) => ({ name, filename, size_bytes })) });
      }
      return jsonResp({ detail: "Sessão não encontrada." }, 404);
    }
    if (path === "/api/daw/track/upload" && method === "POST" && init.body instanceof FormData) {
      const folder = String(init.body.get("folder") || "");
      const file = init.body.get("file");
      const s = virtualStems.get(folder);
      if (s && file instanceof File) {
        const base = file.name;
        const blobUrl = URL.createObjectURL(file);
        mediaBlobUrls.set(`/api/files/stem/${encodeURIComponent(folder)}/${encodeURIComponent(base)}`, blobUrl);
        mediaBlobUrls.set(`/api/files/stem/${folder}/${base}`, blobUrl);
        s.stems.push({ name: base.replace(/\.[^.]+$/, ""), filename: base, size_bytes: file.size, url: blobUrl, blob: file });
        return jsonResp({ ok: true, filename: base, stems: s.stems.map(({ name, filename, size_bytes }) => ({ name, filename, size_bytes })) });
      }
      return jsonResp({ detail: "Falha ao adicionar faixa." }, 400);
    }

    if (path === "/api/daw/import-upload" && method === "POST" && init.body instanceof FormData) {
      const files = init.body.getAll("files").filter((f) => f instanceof File);
      if (!files.length) return jsonResp({ detail: "Nenhum arquivo enviado." }, 400);
      const folder = `Projeto_${Date.now()}`;
      const stems = [];
      for (const file of files) {
        if (!/\.(wav|mp3|ogg|m4a|flac)$/i.test(file.name)) continue;
        const blobUrl = URL.createObjectURL(file);
        mediaBlobUrls.set(`/api/files/stem/${encodeURIComponent(folder)}/${encodeURIComponent(file.name)}`, blobUrl);
        mediaBlobUrls.set(`/api/files/stem/${folder}/${file.name}`, blobUrl);
        stems.push({ name: file.name.replace(/\.[^.]+$/, ""), filename: file.name, size_bytes: file.size, url: blobUrl, blob: file });
      }
      virtualStems.set(folder, { folder, title: folder, stems, markers: [], track_offsets: {}, created_at: Date.now() / 1000 });
      return jsonResp({ ok: true, folder, stems: stems.map(({ name, filename, size_bytes }) => ({ name, filename, size_bytes })) });
    }

    if (path.startsWith("/api/files/stem-key/") || path.startsWith("/api/files/stem-bpm/") || path.startsWith("/api/files/download-analysis/")) {
      return jsonResp({ key: null, bpm: null });
    }

    // Fallback
    return jsonResp({ detail: "Recurso disponível apenas no app para PC." }, 400);
  }

  window.fetch = function (input, init) {
    const urlStr = typeof input === "string" ? input : (input && input.url ? input.url : "");
    if (urlStr.startsWith("/api/") || urlStr.startsWith(`${location.origin}/api/`)) {
      return handleApi(urlStr, init).catch((err) => jsonResp({ detail: err.message || "Erro no modo web." }, 500));
    }
    return nativeFetch(input, init);
  };

  // Subtle notice on web mode: mark processing controls disabled once DOM loads
  window.addEventListener("DOMContentLoaded", () => {
    const style = document.createElement("style");
    style.textContent = `
      .musique-web-mode #btn-shutdown,
      .musique-web-mode #btn-topbar-mobile,
      .musique-web-mode #btn-update-ytdlp,
      .musique-web-mode #btn-pick-folder { display: none !important; }
      .musique-web-mode #btn-download,
      .musique-web-mode #btn-separate-local,
      .musique-web-mode #btn-ai-install,
      .musique-web-mode #btn-ai-install-roformer {
        opacity: 0.45;
        cursor: not-allowed;
      }
    `;
    document.head.appendChild(style);
  });
})();
