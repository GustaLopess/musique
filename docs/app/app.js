const SUPABASE_URL = "https://zywclozlehmkqsaiwdmb.supabase.co";
const SUPABASE_KEY = "sb_publishable_MpZ1-fSX9EQMja_W-97-xw_r7X8ufdK";
const BUCKET = "musique-shared";
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
const fmtBytes = (b) => {
  b = Number(b || 0);
  if (b < 1024) return `${b} B`;
  if (b < 1048576) return `${(b / 1024).toFixed(0)} KB`;
  if (b < 1073741824) return `${(b / 1048576).toFixed(1)} MB`;
  return `${(b / 1073741824).toFixed(2)} GB`;
};
const fmtTime = (sec) => {
  sec = Math.max(0, Math.floor(sec || 0));
  return `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
};
const cleanKey = (k) => {
  if (!k) return "";
  const s = String(k).split("(")[0].trim();
  return s.replace(/Major/i, "").replace(/minor/i, "m").replace(/\s+/g, "");
};
function toast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add("hidden"), 2800);
}

let currentUser = null;
let currentProfile = null;
let authMode = "login";
let filterKind = "all";
let allTracks = [];
let activeCommentTrack = null;

// DAW state
let dawTracks = [];
let dawPlaying = false;
let dawDuration = 0;
let dawPos = 0;
let dawRaf = null;
let dawOriginPerf = 0;
let dawOriginPos = 0;

function switchTab(name) {
  document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  document.querySelectorAll(".tab-view").forEach((s) => s.classList.toggle("hidden", s.id !== `tab-${name}`));
  if (name === "chat") loadChat();
}
document.querySelectorAll(".nav-btn").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));

document.querySelectorAll("[data-close]").forEach((b) => {
  b.addEventListener("click", () => $(b.dataset.close).classList.add("hidden"));
});

// Auth
function updateAccountUI() {
  const btn = $("btn-account");
  const adm = $("btn-admin-link");
  if (currentProfile) {
    const letter = (currentProfile.username || "M").trim().charAt(0).toUpperCase();
    btn.textContent = letter;
    btn.classList.add("avatar-btn");
    btn.title = currentProfile.username;
    adm.classList.toggle("hidden", currentProfile.role !== "admin");
    $("auth-logged-out").classList.add("hidden");
    $("auth-logged-in").classList.remove("hidden");
    $("profile-avatar-lg").textContent = letter;
    $("profile-name").textContent = currentProfile.username;
    $("profile-role").textContent = currentProfile.role === "admin" ? "Administrador" : "Membro";
  } else {
    btn.textContent = "Entrar";
    btn.classList.remove("avatar-btn");
    btn.title = "Conta Musique";
    adm.classList.add("hidden");
    $("auth-logged-out").classList.remove("hidden");
    $("auth-logged-in").classList.add("hidden");
  }
}

async function syncSession() {
  const { data } = await sb.auth.getSession();
  currentUser = data?.session?.user || null;
  if (currentUser) {
    const { data: prof } = await sb.from("profiles").select("*").eq("id", currentUser.id).maybeSingle();
    currentProfile = prof || null;
    try {
      await sb.rpc("heartbeat_session", { p_app_version: `web-${window.__MUSIQUE_WEB_VERSION__}` });
    } catch (_) {}
  } else {
    currentProfile = null;
  }
  updateAccountUI();
}

$("btn-account").addEventListener("click", () => $("modal-auth").classList.remove("hidden"));
document.querySelectorAll("[data-authmode]").forEach((b) => {
  b.addEventListener("click", () => {
    authMode = b.dataset.authmode;
    document.querySelectorAll("[data-authmode]").forEach((x) => x.classList.toggle("active", x === b));
    $("auth-username-wrap").classList.toggle("hidden", authMode !== "signup");
    $("btn-auth-submit").textContent = authMode === "signup" ? "Criar conta" : "Entrar";
    $("auth-err").classList.add("hidden");
  });
});

$("btn-auth-submit").addEventListener("click", async () => {
  const email = $("auth-email").value.trim().toLowerCase();
  const password = $("auth-password").value;
  const username = $("auth-username").value.trim();
  const errEl = $("auth-err");
  errEl.classList.add("hidden");
  try {
    if (authMode === "signup") {
      if (username.length < 2) throw new Error("Informe um nome com pelo menos 2 caracteres.");
      const { error } = await sb.auth.signUp({ email, password, options: { data: { username } } });
      if (error) throw error;
      toast("Conta criada! Faça login se solicitado.");
    } else {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      await syncSession();
      $("modal-auth").classList.add("hidden");
      toast("Bem-vindo de volta!");
    }
  } catch (e) {
    errEl.textContent = e.message || "Falha ao autenticar.";
    errEl.classList.remove("hidden");
  }
});

$("btn-logout").addEventListener("click", async () => {
  await sb.auth.signOut();
  currentUser = null;
  currentProfile = null;
  updateAccountUI();
  $("modal-auth").classList.add("hidden");
  toast("Você saiu da conta.");
});

// Community
async function loadConfig() {
  const { data } = await sb.from("app_config").select("announcement_active,announcement_text").eq("id", 1).maybeSingle();
  const el = $("banner");
  if (data && data.announcement_active && data.announcement_text) {
    el.textContent = data.announcement_text;
    el.classList.remove("hidden");
  } else {
    el.classList.add("hidden");
  }
}

async function loadTracks() {
  const { data, error } = await sb.from("shared_tracks").select("*").order("created_at", { ascending: false }).limit(100);
  if (error) {
    $("tracks-list").innerHTML = `<div class="empty">${esc(error.message)}</div>`;
    return;
  }
  allTracks = data || [];
  renderTracks();
}

function renderTracks() {
  const q = $("search-input").value.trim().toLowerCase();
  const list = allTracks.filter((t) => {
    if (filterKind !== "all" && t.kind !== filterKind) return false;
    if (!q) return true;
    return String(t.title || "").toLowerCase().includes(q) || String(t.shared_by || "").toLowerCase().includes(q);
  });
  const box = $("tracks-list");
  if (!list.length) {
    box.innerHTML = `<div class="empty">Nenhuma faixa encontrada.</div>`;
    return;
  }
  box.innerHTML = list.map((t) => {
    const key = cleanKey(t.key_label);
    const meta = [
      t.shared_by ? `por ${esc(t.shared_by)}` : "",
      key ? esc(key) : "",
      t.bpm ? `${t.bpm} BPM` : "",
      t.size_bytes ? fmtBytes(t.size_bytes) : "",
    ].filter(Boolean).join(" · ");
    const isDaw = t.kind === "stems_zip";
    return `
      <article class="card">
        <div class="card-title">${esc(t.title)}</div>
        <div class="card-meta">
          <span class="badge ${isDaw ? "daw" : ""}">${isDaw ? "DAW" : "MP3"}</span>
          <span>${meta}</span>
        </div>
        ${!isDaw && t.public_url ? `<audio controls preload="none" src="${esc(t.public_url)}"></audio>` : ""}
        <div class="card-actions">
          ${isDaw
            ? `<button type="button" class="btn-primary" onclick="openTrackInDaw('${t.id}')">Abrir na DAW</button>`
            : `<button type="button" class="btn-primary" onclick="openMp3InDaw('${t.id}')">Abrir na DAW</button>`}
          <button type="button" class="icon-btn" title="Comentários" onclick="openComments('${t.id}')">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
          </button>
          ${t.public_url ? `<a class="icon-btn" href="${esc(t.public_url)}" download title="Baixar">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
          </a>` : ""}
        </div>
      </article>`;
  }).join("");
}

$("search-input").addEventListener("input", renderTracks);
document.querySelectorAll("[data-filter]").forEach((b) => {
  b.addEventListener("click", () => {
    filterKind = b.dataset.filter;
    document.querySelectorAll("[data-filter]").forEach((x) => x.classList.toggle("active", x === b));
    renderTracks();
  });
});

// Comments
window.openComments = async (trackId) => {
  const tr = allTracks.find((x) => x.id === trackId);
  if (!tr) return;
  activeCommentTrack = tr;
  $("comments-title").textContent = tr.title;
  $("modal-comments").classList.remove("hidden");
  await loadComments();
};

async function loadComments() {
  if (!activeCommentTrack) return;
  const { data } = await sb.from("community_messages").select("*").eq("track_id", activeCommentTrack.id).order("created_at", { ascending: true }).limit(100);
  const rows = data || [];
  $("comments-list").innerHTML = rows.length
    ? rows.map((m) => `
      <div class="msg">
        <div class="msg-head"><strong>${esc(m.username)}</strong>${m.role === "admin" ? '<span class="msg-adm">ADM</span>' : ""}</div>
        <div class="msg-body">${esc(m.body)}</div>
      </div>`).join("")
    : `<div class="empty">Nenhum comentário ainda.</div>`;
}

$("comment-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUser || !currentProfile) {
    toast("Entre na sua conta para comentar.");
    $("modal-auth").classList.remove("hidden");
    return;
  }
  const body = $("comment-input").value.trim();
  if (!body || !activeCommentTrack) return;
  const { error } = await sb.from("community_messages").insert({
    user_id: currentUser.id,
    username: currentProfile.username,
    role: currentProfile.role || "user",
    track_id: activeCommentTrack.id,
    body,
  });
  if (error) { toast(error.message); return; }
  $("comment-input").value = "";
  await loadComments();
});

// General Chat
async function loadChat() {
  const { data } = await sb.from("community_messages").select("*").is("track_id", null).order("created_at", { ascending: true }).limit(120);
  const rows = data || [];
  const box = $("chat-messages");
  box.innerHTML = rows.length
    ? rows.map((m) => `
      <div class="msg">
        <div class="msg-head"><strong>${esc(m.username)}</strong>${m.role === "admin" ? '<span class="msg-adm">ADM</span>' : ""}</div>
        <div class="msg-body">${esc(m.body)}</div>
      </div>`).join("")
    : `<div class="empty">Comece a conversa!</div>`;
  box.scrollTop = box.scrollHeight;
}

$("chat-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUser || !currentProfile) {
    toast("Entre na sua conta para usar o chat.");
    $("modal-auth").classList.remove("hidden");
    return;
  }
  const body = $("chat-input").value.trim();
  if (!body) return;
  const { error } = await sb.from("community_messages").insert({
    user_id: currentUser.id,
    username: currentProfile.username,
    role: currentProfile.role || "user",
    track_id: null,
    body,
  });
  if (error) { toast(error.message); return; }
  $("chat-input").value = "";
  await loadChat();
});

// DAW
function stopDaw() {
  dawPlaying = false;
  if (dawRaf) cancelAnimationFrame(dawRaf);
  dawRaf = null;
  dawTracks.forEach((t) => { if (t.audio) t.audio.pause(); });
  $("daw-play-icon").innerHTML = '<polygon points="6 4 20 12 6 20 6 4"/>';
}

function clearDawTracks() {
  stopDaw();
  dawTracks.forEach((t) => { if (t.url && t.revoke) URL.revokeObjectURL(t.url); });
  dawTracks = [];
  dawDuration = 0;
  dawPos = 0;
  $("daw-seek").value = 0;
  $("daw-time").textContent = "00:00";
  $("daw-dur").textContent = "00:00";
}

function applyVolumes() {
  const anySolo = dawTracks.some((t) => t.solo);
  dawTracks.forEach((t) => {
    if (!t.audio) return;
    const audible = anySolo ? t.solo : !t.muted;
    t.audio.volume = audible ? t.volume : 0;
  });
}

function updateDawDuration() {
  dawDuration = dawTracks.reduce((m, t) => Math.max(m, (t.audio && isFinite(t.audio.duration)) ? t.audio.duration : 0), 0);
  $("daw-seek").max = Math.max(1, dawDuration);
  $("daw-dur").textContent = fmtTime(dawDuration);
}

function renderDaw() {
  const box = $("daw-tracks");
  if (!dawTracks.length) {
    box.innerHTML = `<div class="empty">Nenhuma faixa carregada.</div>`;
    return;
  }
  box.innerHTML = dawTracks.map((t, i) => `
    <div class="stem-row">
      <div class="stem-top">
        <span class="stem-name">${esc(t.name)}</span>
        <div class="stem-btns">
          <button type="button" class="ms-btn ${t.muted ? "active-mute" : ""}" onclick="toggleMute(${i})" title="Mute">M</button>
          <button type="button" class="ms-btn ${t.solo ? "active-solo" : ""}" onclick="toggleSolo(${i})" title="Solo">S</button>
          <button type="button" class="icon-btn sm danger" onclick="removeDawTrack(${i})" title="Excluir faixa">&times;</button>
        </div>
      </div>
      <input type="range" min="0" max="1" step="0.01" value="${t.volume}" oninput="setTrackVol(${i}, this.value)" />
    </div>`).join("");
}

window.toggleMute = (i) => { dawTracks[i].muted = !dawTracks[i].muted; applyVolumes(); renderDaw(); };
window.toggleSolo = (i) => { dawTracks[i].solo = !dawTracks[i].solo; applyVolumes(); renderDaw(); };
window.setTrackVol = (i, v) => { dawTracks[i].volume = Number(v); applyVolumes(); };
window.removeDawTrack = (i) => {
  const t = dawTracks[i];
  if (t.audio) t.audio.pause();
  if (t.url && t.revoke) URL.revokeObjectURL(t.url);
  dawTracks.splice(i, 1);
  updateDawDuration();
  renderDaw();
};

function createTrackObj(name, url, revoke) {
  let audio = null;
  if (url) {
    audio = new Audio(url);
    audio.preload = "auto";
    audio.addEventListener("loadedmetadata", updateDawDuration);
  }
  return { name, url, revoke, audio, volume: 0.9, muted: false, solo: false };
}

function tickDaw() {
  if (!dawPlaying) return;
  dawPos = dawOriginPos + (performance.now() - dawOriginPerf) / 1000;
  if (dawDuration > 0 && dawPos >= dawDuration) {
    stopDaw();
    dawPos = 0;
    dawTracks.forEach((t) => { if (t.audio) t.audio.currentTime = 0; });
  }
  $("daw-seek").value = dawPos;
  $("daw-time").textContent = fmtTime(dawPos);
  dawRaf = requestAnimationFrame(tickDaw);
}

function togglePlay() {
  if (!dawTracks.length) return;
  if (dawPlaying) {
    dawPos = dawOriginPos + (performance.now() - dawOriginPerf) / 1000;
    stopDaw();
    return;
  }
  applyVolumes();
  dawOriginPos = dawPos;
  dawOriginPerf = performance.now();
  dawPlaying = true;
  $("daw-play-icon").innerHTML = '<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>';
  dawTracks.forEach((t) => {
    if (!t.audio) return;
    t.audio.currentTime = Math.min(dawPos, isFinite(t.audio.duration) ? t.audio.duration : dawPos);
    t.audio.play().catch(() => {});
  });
  tickDaw();
}

$("daw-play").addEventListener("click", togglePlay);
$("daw-rewind").addEventListener("click", () => {
  dawPos = 0;
  dawOriginPos = 0;
  dawOriginPerf = performance.now();
  dawTracks.forEach((t) => { if (t.audio) t.audio.currentTime = 0; });
  $("daw-seek").value = 0;
  $("daw-time").textContent = "00:00";
});
$("daw-seek").addEventListener("input", (e) => {
  dawPos = Number(e.target.value);
  dawOriginPos = dawPos;
  dawOriginPerf = performance.now();
  $("daw-time").textContent = fmtTime(dawPos);
  dawTracks.forEach((t) => { if (t.audio) t.audio.currentTime = dawPos; });
});
$("daw-add-empty").addEventListener("click", () => {
  dawTracks.push(createTrackObj(`Faixa ${dawTracks.length + 1} (vazia)`, null, false));
  renderDaw();
});
$("daw-file-input").addEventListener("change", (e) => {
  const files = Array.from(e.target.files || []);
  files.forEach((f) => {
    const url = URL.createObjectURL(f);
    dawTracks.push(createTrackObj(f.name.replace(/\.[^.]+$/, ""), url, true));
  });
  e.target.value = "";
  renderDaw();
});
document.addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
  if (e.key.toLowerCase() === "w") $("daw-rewind").click();
  if (e.code === "Space" && !$("tab-daw").classList.contains("hidden")) { e.preventDefault(); togglePlay(); }
});

window.openMp3InDaw = (id) => {
  const tr = allTracks.find((x) => x.id === id);
  if (!tr || !tr.public_url) return;
  clearDawTracks();
  $("daw-title").textContent = tr.title;
  $("daw-meta").textContent = [cleanKey(tr.key_label), tr.bpm ? `${tr.bpm} BPM` : ""].filter(Boolean).join(" · ") || "MP3";
  dawTracks.push(createTrackObj(tr.title, tr.public_url, false));
  renderDaw();
  switchTab("daw");
  sb.rpc("increment_track_downloads", { p_track_id: tr.id }).catch(() => {});
};

window.openTrackInDaw = async (id) => {
  const tr = allTracks.find((x) => x.id === id);
  if (!tr || !tr.public_url) return;
  clearDawTracks();
  switchTab("daw");
  $("daw-title").textContent = tr.title;
  $("daw-meta").textContent = [cleanKey(tr.key_label), tr.bpm ? `${tr.bpm} BPM` : ""].filter(Boolean).join(" · ") || "Sessão DAW";
  $("daw-loading").classList.remove("hidden");
  $("daw-tracks").innerHTML = "";
  try {
    const res = await fetch(tr.public_url);
    if (!res.ok) throw new Error("Falha ao baixar sessão.");
    const buf = await res.arrayBuffer();
    const zip = await JSZip.loadAsync(buf);
    const audioFiles = Object.values(zip.files).filter((f) => !f.dir && /\.(wav|mp3|ogg|m4a|flac)$/i.test(f.name));
    if (!audioFiles.length) throw new Error("Nenhum áudio encontrado no ZIP.");
    for (const f of audioFiles) {
      const blob = await f.async("blob");
      const ext = f.name.split(".").pop().toLowerCase();
      const mime = ext === "mp3" ? "audio/mpeg" : ext === "wav" ? "audio/wav" : ext === "ogg" ? "audio/ogg" : "audio/mp4";
      const url = URL.createObjectURL(new Blob([blob], { type: mime }));
      const label = f.name.split("/").pop().replace(/\.[^.]+$/, "");
      dawTracks.push(createTrackObj(label, url, true));
    }
    renderDaw();
    sb.rpc("increment_track_downloads", { p_track_id: tr.id }).catch(() => {});
  } catch (err) {
    toast(err.message || "Erro ao abrir sessão.");
  } finally {
    $("daw-loading").classList.add("hidden");
  }
};

// Auto-update check (never stay stuck on old PWA version!)
async function checkWebUpdate() {
  try {
    const r = await fetch(`./version.json?t=${Date.now()}`, { cache: "no-store" });
    if (!r.ok) return;
    const d = await r.json();
    if (d.version && d.version !== window.__MUSIQUE_WEB_VERSION__) {
      if ("caches" in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      location.reload();
    }
  } catch (_) {}
}

if ("serviceWorker" in navigator) {
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!reloading) { reloading = true; location.reload(); }
  });
  navigator.serviceWorker.register("./sw.js").then((reg) => {
    reg.update().catch(() => {});
  }).catch(() => {});
}

// Init
(async () => {
  await checkWebUpdate();
  await syncSession();
  await Promise.all([loadConfig(), loadTracks()]);
})();
