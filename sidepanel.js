// sidepanel.js — right-side panel: feed view (group per post, row per media)
// and history view (downloaded items with dates). All UI strings are Turkish.

const state = {
  view: "feed", // 'feed' | 'history'
  tab: null,
  linkedin: false,
  posts: [],
  downloadedMap: {}, // key -> { date, downloadId, status }
  knownKeys: new Set(),
  pending: null, // posts captured when "new content" banner shows
  history: [],
  updTimer: null,
  confirmClear: false,
  confirmTimer: null,
};

const $ = (id) => document.getElementById(id);
const svg = (name) => (window.ICONS && window.ICONS[name]) || "";

/* ---------- tiny DOM builder ---------- */
function el(tag, props, ...children) {
  const node = document.createElement(tag);
  if (props) {
    for (const k in props) {
      const v = props[k];
      if (v == null || v === false) continue;
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k === "html") node.innerHTML = v; // only for trusted ICONS
      else if (k === "style") node.setAttribute("style", v);
      else if (k.startsWith("on") && typeof v === "function")
        node.addEventListener(k.slice(2).toLowerCase(), v);
      else node.setAttribute(k, v);
    }
  }
  for (const c of children) {
    if (c == null) continue;
    node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return node;
}

/* ---------- messaging ---------- */
function sendRuntime(msg) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(msg, (resp) => {
        if (chrome.runtime.lastError) resolve(null);
        else resolve(resp);
      });
    } catch (e) {
      resolve(null);
    }
  });
}
function sendToTab(tabId, msg) {
  return new Promise((resolve) => {
    try {
      chrome.tabs.sendMessage(tabId, msg, (resp) => {
        if (chrome.runtime.lastError) resolve(null);
        else resolve(resp);
      });
    } catch (e) {
      resolve(null);
    }
  });
}
async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab || null;
}
const isLinkedIn = (url) =>
  /^https?:\/\/([\w.-]+\.)?linkedin\.com/.test(url || "");

async function getAllWithRetry(tabId, tries) {
  for (let i = 0; i < tries; i++) {
    const ping = await sendToTab(tabId, { type: "PING" });
    if (ping && ping.ok) {
      const r = await sendToTab(tabId, { type: "GET_ALL" });
      if (r && r.ok) return r.posts || [];
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  return null; // null = content script never answered
}

/* ---------- init ---------- */
document.addEventListener("DOMContentLoaded", init);

function init() {
  $("brandMark").innerHTML = svg("download").replace(/currentColor/g, "#fff");

  $("viewToggle").addEventListener("click", () => {
    setView(state.view === "feed" ? "history" : "feed");
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === "CONTENT_UPDATED" && state.view === "feed") {
      clearTimeout(state.updTimer);
      state.updTimer = setTimeout(checkForNew, 700);
    }
    // no response needed
  });

  setView("feed");
}

/* ---------- view switching ---------- */
function setView(v) {
  state.view = v;
  if (v === "feed") {
    $("brandSub").textContent = "Akış";
    $("viewToggleIcon").innerHTML = svg("clock");
    $("viewToggleLabel").textContent = "Geçmiş";
    loadFeed();
  } else {
    $("brandSub").textContent = "Geçmiş";
    $("viewToggleIcon").innerHTML = svg("back");
    $("viewToggleLabel").textContent = "Akış";
    clearNewAlert();
    loadHistory();
  }
}

/* ---------- subbar (count + contextual action) ---------- */
function setSubbar(view) {
  const actions = $("subbarActions");
  actions.innerHTML = "";
  if (view === "feed") {
    const b = el("button", {
      class: "mini-btn refresh-btn",
      id: "refreshBtn",
      title: "Akışı yenile",
      onclick: () => {
        if (state.pending) applyPending();
        else loadFeed();
      },
    });
    b.innerHTML =
      svg("refresh") +
      "<span>Yenile</span>" +
      '<span class="refresh-count" id="refreshCount"></span>';
    actions.appendChild(b);
  } else {
    const b = el("button", {
      class: "mini-btn danger",
      onclick: (e) => clearHistory(e.currentTarget),
      title: "Tüm geçmişi sil",
    });
    b.innerHTML = svg("trash") + "<span>Temizle</span>";
    actions.appendChild(b);
  }
}

/* Active "new content" state lives on the Yenile control (Tasarım 3 — Aktif Yenile):
   a thin accent top-line on the subbar + the button turns into a filled accent
   action with a "+N" badge. No separate banner. */
function setNewAlert(n) {
  const sb = $("subbar");
  if (sb) sb.classList.add("is-alert");
  const c = $("refreshCount");
  if (c) c.textContent = "+" + (n > 99 ? "99" : n);
}
function clearNewAlert() {
  const sb = $("subbar");
  if (sb) sb.classList.remove("is-alert");
  const c = $("refreshCount");
  if (c) c.textContent = "";
}

/* ---------- FEED ---------- */
async function loadFeed() {
  showLoading("İçerik taranıyor…");
  setSubbar("feed");

  const tab = await getActiveTab();
  state.tab = tab;
  state.linkedin = isLinkedIn(tab && tab.url);

  if (!state.linkedin) {
    renderEmpty("not-linkedin");
    setCount("Akış");
    return;
  }

  const keysResp = await sendRuntime({ type: "GET_DOWNLOADED_KEYS" });
  state.downloadedMap = (keysResp && keysResp.map) || {};

  const posts = await getAllWithRetry(tab.id, 4);
  if (posts == null) {
    renderEmpty("no-content-script");
    setCount("Akış");
    return;
  }

  state.posts = posts;
  state.knownKeys = collectKeys(posts);
  state.pending = null;
  clearNewAlert();
  renderFeed();
}

function renderFeed() {
  const list = $("list");
  const keepScroll = list.scrollTop;
  list.innerHTML = "";

  if (!state.linkedin) {
    renderEmpty("not-linkedin");
    return;
  }
  if (!state.posts.length) {
    renderEmpty("feed-empty");
    setCount("0 medya");
    return;
  }

  let mediaCount = 0;
  state.posts.forEach((p) => (mediaCount += p.media.length));
  setCount(
    "<b>" +
      state.posts.length +
      "</b> gönderi · <b>" +
      mediaCount +
      "</b> medya"
  );

  state.posts.forEach((post) => list.appendChild(buildGroup(post)));
  list.scrollTop = keepScroll;
}

function isSelectable(media) {
  if (state.downloadedMap[media.key]) return false; // already downloaded
  if (media.type === "document") return false; // documents download as an assembled PDF
  if (media.type === "video" && (media.unsupported || !media.url)) return false; // protected -> individual
  return !!media.url;
}

function buildGroup(post) {
  const group = el("div", { class: "group" });

  const head = el("div", { class: "group-head" });
  head.appendChild(avatarNode(post));
  const idBox = el(
    "div",
    { class: "group-id" },
    el("div", { class: "name", text: post.author || "LinkedIn üyesi" }),
    el("div", {
      class: "snippet",
      text: post.text && post.text.trim() ? post.text.trim() : "Metinsiz paylaşım",
    })
  );
  head.appendChild(idBox);
  head.appendChild(
    el("span", { class: "group-count", text: post.media.length + " medya" })
  );
  const exportBtn = el("button", {
    class: "group-action",
    title: "Bu paylaşımı Word (.docx) olarak indir",
  });
  exportBtn.innerHTML = svg("doc") + "<span>Word</span>";
  exportBtn.addEventListener("click", () => exportPostDocx(post, exportBtn));
  head.appendChild(exportBtn);
  group.appendChild(head);

  // bulk-select toolbar (only when there are 2+ directly-downloadable items)
  const selectable = post.media.filter(isSelectable);
  const selection = [];
  let selectAll = null;
  let bulkBtn = null;
  let bulkLabel = null;
  const useBulk = selectable.length >= 2;

  function updateBulk() {
    if (!bulkBtn) return;
    const live = selection.filter((s) => !s.checkbox.disabled);
    const n = live.filter((s) => s.checkbox.checked).length;
    bulkBtn.disabled = n === 0;
    bulkLabel.textContent = n ? "Seçilenleri indir (" + n + ")" : "Seçilenleri indir";
    if (selectAll) {
      selectAll.checked = n > 0 && n === live.length;
      selectAll.indeterminate = n > 0 && n < live.length;
    }
  }

  if (useBulk) {
    const tools = el("div", { class: "group-tools" });
    const selWrap = el("label", { class: "select-all" });
    selectAll = el("input", { type: "checkbox" });
    selWrap.appendChild(selectAll);
    selWrap.appendChild(el("span", { text: "Tümünü seç" }));
    tools.appendChild(selWrap);

    bulkBtn = el("button", { class: "bulk-download" });
    bulkLabel = el("span", { text: "Seçilenleri indir" });
    bulkBtn.innerHTML = svg("download");
    bulkBtn.appendChild(bulkLabel);
    bulkBtn.disabled = true;
    tools.appendChild(bulkBtn);
    group.appendChild(tools);

    selectAll.addEventListener("change", () => {
      selection.forEach((s) => {
        if (!s.checkbox.disabled) s.checkbox.checked = selectAll.checked;
      });
      updateBulk();
    });
    bulkBtn.addEventListener("click", () => bulkDownload(selection, post, bulkBtn, bulkLabel, updateBulk));
  }

  const totalImages = post.media.filter((m) => m.type === "image").length;
  let imgSeq = 0;
  post.media.forEach((media) => {
    let imgIndex = 0;
    if (media.type === "image") imgIndex = ++imgSeq;
    group.appendChild(
      buildMediaRow(media, post, imgIndex, totalImages, useBulk ? selection : null, updateBulk)
    );
  });

  return group;
}

async function bulkDownload(selection, post, btn, label, onDone) {
  const chosen = selection.filter((s) => s.checkbox.checked && !s.checkbox.disabled);
  if (!chosen.length) return;
  btn.disabled = true;
  btn.classList.add("is-busy");
  let done = 0;
  let failed = 0;
  for (let i = 0; i < chosen.length; i++) {
    const { media, action, checkbox } = chosen[i];
    label.textContent = "İndiriliyor… " + (i + 1) + "/" + chosen.length;
    try {
      const resp = await sendRuntime({
        type: "DOWNLOAD",
        item: {
          url: media.url,
          filename: media.filename,
          key: media.key,
          author: post.author,
          textShort: post.textShort,
          thumbnail: media.thumbnail || "",
          mediaType: media.type,
        },
      });
      if (resp && resp.ok) {
        markDone(media, action, resp.date);
        checkbox.checked = false;
        checkbox.disabled = true;
        done++;
      } else {
        failed++;
      }
    } catch (e) {
      failed++;
    }
  }
  btn.classList.remove("is-busy");
  label.textContent = "Seçilenleri indir";
  if (onDone) onDone();
  toast(done + " medya indirildi" + (failed ? " · " + failed + " başarısız" : ""));
}

function buildMediaRow(media, post, imgIndex, totalImages, selection, onToggle) {
  const row = el("div", { class: "media-row" });

  // selection checkbox column (bulk download)
  if (selection) {
    if (isSelectable(media)) {
      const cb = el("input", { class: "row-check", type: "checkbox" });
      cb.addEventListener("change", onToggle);
      row.appendChild(cb);
      selection.push({ media, checkbox: cb, action: null, row });
    } else {
      row.appendChild(el("span", { class: "row-check-spacer" }));
    }
  }

  row.appendChild(buildThumb(media));

  let title;
  if (media.type === "video") title = "Video";
  else if (media.type === "document") title = media.title || "Belge";
  else title = totalImages > 1 ? "Görsel " + imgIndex : "Görsel";

  const mid = el(
    "div",
    { class: "row-mid" },
    el("div", { class: "row-title", text: title }),
    el("div", { class: "row-note", text: rowNote(media) })
  );
  row.appendChild(mid);

  const action = el("div", { class: "row-action" });
  renderAction(action, media, post);
  row.appendChild(action);

  if (selection) {
    const entry = selection.find((s) => s.media === media);
    if (entry) entry.action = action;
  }

  return row;
}

function rowNote(media) {
  if (media.unsupported) return "Korumalı video";
  if (media.type === "document")
    return "PDF" + (media.pageCount ? " · " + media.pageCount + " sayfa" : "");
  const fromName = media.filename ? extFromString(media.filename) : "";
  const ext = fromName || extFromString(media.url || "");
  return ext ? ext.toUpperCase() : media.type === "video" ? "VİDEO" : "GÖRSEL";
}
function extFromString(s) {
  const m = (s || "").split("?")[0].match(/\.([a-z0-9]{2,5})$/i);
  return m ? m[1] : "";
}

/* ---------- thumbnails ---------- */
function buildThumb(media) {
  return buildThumbFromUrl(media.thumbnail, media.type);
}
function buildThumbFromUrl(url, type) {
  const thumb = el("div", { class: "thumb" });
  if (url) {
    const img = el("img", { src: url, alt: "" });
    img.addEventListener("error", () => {
      thumb.innerHTML = "";
      thumb.appendChild(fallbackMark(type));
      if (type === "video") addPlay(thumb);
    });
    thumb.appendChild(img);
  } else {
    thumb.appendChild(fallbackMark(type));
  }
  if (type === "video") addPlay(thumb);
  return thumb;
}
function fallbackMark(type) {
  const d = el("div", { class: "thumb-fallback" });
  d.innerHTML = svg(type === "video" ? "video" : type === "document" ? "doc" : "image");
  return d;
}
function addPlay(thumb) {
  const ov = el("div", { class: "play-overlay" });
  ov.innerHTML = "<span>" + svg("play") + "</span>";
  thumb.appendChild(ov);
}

/* ---------- action button (download / downloaded / unsupported) ---------- */
function renderAction(wrap, media, post) {
  wrap.innerHTML = "";

  const done = state.downloadedMap[media.key];
  if (done) {
    wrap.appendChild(doneChip(done.date));
    return;
  }

  // Video that only exists as a blob: (MSE/HLS): try to recover the real stream.
  if (media.type === "video" && (media.unsupported || !media.url)) {
    const btn = el("button", {
      class: "btn-download",
      title:
        "Tarayıcıda oynayan video akışını yakalayıp indirmeyi dener. Gerçek DRM (Widevine) korumalı videolar indirilemez.",
    });
    btn.innerHTML = svg("download") + "<span>İndir</span>";
    btn.addEventListener("click", () =>
      downloadProtectedVideo(media, post, wrap, btn)
    );
    wrap.appendChild(btn);
    return;
  }

  // LinkedIn document (PDF carousel): assemble/download as a PDF.
  if (media.type === "document") {
    const btn = el("button", {
      class: "btn-download",
      title: "Belgeyi PDF olarak indir",
    });
    btn.innerHTML = svg("doc") + "<span>PDF indir</span>";
    btn.addEventListener("click", () => downloadDocument(media, post, wrap, btn));
    wrap.appendChild(btn);
    return;
  }

  if (!media.url) {
    const btn = el("button", { class: "btn-download", disabled: "true" });
    btn.innerHTML = svg("ban") + "<span>İndirilemez</span>";
    wrap.appendChild(btn);
    return;
  }

  const btn = el("button", { class: "btn-download" });
  btn.innerHTML = svg("download") + "<span>İndir</span>";
  btn.addEventListener("click", () => doDownload(media, post, wrap, btn));
  wrap.appendChild(btn);
}

function markDone(media, wrap, iso) {
  state.downloadedMap[media.key] = { date: iso, status: "in_progress" };
  wrap.innerHTML = "";
  wrap.appendChild(doneChip(iso));
}

function doneChip(iso) {
  const chip = el("div", { class: "chip-done" });
  const line = el("div", { class: "chip-line" });
  line.innerHTML = svg("check") + "<span>İndirildi</span>";
  chip.appendChild(line);
  chip.appendChild(el("div", { class: "chip-date", text: fmtDateShort(iso) }));
  return chip;
}

async function doDownload(media, post, wrap, btn) {
  btn.classList.add("is-busy");
  btn.innerHTML = '<span class="spin"></span><span>İndiriliyor…</span>';

  const resp = await sendRuntime({
    type: "DOWNLOAD",
    item: {
      url: media.url,
      filename: media.filename,
      key: media.key,
      author: post.author,
      textShort: post.textShort,
      thumbnail: media.thumbnail || "",
      mediaType: media.type,
    },
  });

  if (resp && resp.ok) {
    markDone(media, wrap, resp.date);
    toast("İndirme başladı");
  } else {
    btn.classList.remove("is-busy");
    btn.innerHTML = svg("download") + "<span>Yeniden dene</span>";
    toast("İndirilemedi" + (resp && resp.error ? ": " + resp.error : ""));
  }
}

/* ---------- Word (.docx) export ---------- */
async function exportPostDocx(post, btn) {
  if (!window.LMDExport) {
    toast("Word dışa aktarma yüklenemedi");
    return;
  }
  const orig = btn.innerHTML;
  btn.classList.add("is-busy");
  btn.innerHTML = '<span class="spin"></span><span>Hazırlanıyor…</span>';
  try {
    const r = await window.LMDExport.postToDocx(post);
    btn.classList.remove("is-busy");
    btn.innerHTML = svg("check") + "<span>İndirildi</span>";
    toast(
      "Word belgesi indirildi" + (r && r.images ? " · " + r.images + " görsel" : "")
    );
  } catch (e) {
    btn.classList.remove("is-busy");
    btn.innerHTML = orig;
    toast("Word'e aktarılamadı: " + ((e && e.message) || e));
  }
}

/* ---------- protected (blob/MSE) video download ---------- */
function pSlugify(s) {
  return (
    (s || "post")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 36) || "post"
  );
}
function videoFilename(post, ext) {
  const slug = post.slug || pSlugify(post.author || "post");
  const id = post.shortId || "video";
  return "LinkedIn-Medya/" + slug + "-" + id + "-video." + ext;
}

async function downloadProtectedVideo(media, post, wrap, btn) {
  btn.classList.add("is-busy");
  const prog = (label) =>
    (btn.innerHTML = '<span class="spin"></span><span>' + label + "</span>");
  prog("Akış aranıyor…");
  try {
    const tab = await getActiveTab();
    const hitsResp = tab
      ? await sendRuntime({ type: "GET_MEDIA_HITS", tabId: tab.id })
      : null;
    const items = (hitsResp && hitsResp.items) || [];
    const hls = items.find((h) => h.kind === "hls");
    const dash = items.find((h) => h.kind === "dash");
    const direct = items.find((h) => h.kind === "prog");
    const segs = items.filter((h) => h.kind === "seg").sort((a, b) => a.ts - b.ts);

    // 1) HLS manifest -> assemble the full stream (init + every segment).
    if (hls) {
      prog("Birleştiriliyor… %0");
      const { blob, ext } = await assembleHls(hls.url, (p) =>
        prog("Birleştiriliyor… %" + Math.round(p * 100))
      );
      await saveBlobVideo(blob, ext, media, post, hls.url);
      markDone(media, wrap, new Date().toISOString());
      toast("Video indirildi");
      return;
    }

    // 2) DASH manifest -> assemble the full stream.
    if (dash) {
      prog("Birleştiriliyor… %0");
      const { blob, ext } = await assembleDash(dash.url, (p) =>
        prog("Birleştiriliyor… %" + Math.round(p * 100))
      );
      await saveBlobVideo(blob, ext, media, post, dash.url);
      markDone(media, wrap, new Date().toISOString());
      toast("Video indirildi");
      return;
    }

    // 3) Native progressive file -> download directly.
    if (direct) {
      const filename = videoFilename(post, "mp4");
      const resp = await sendRuntime({
        type: "DOWNLOAD",
        item: {
          url: direct.url,
          filename,
          key: media.key,
          author: post.author,
          textShort: post.textShort,
          thumbnail: media.thumbnail || "",
          mediaType: "video",
        },
      });
      if (resp && resp.ok) {
        markDone(media, wrap, resp.date);
        toast("Video indiriliyor");
        return;
      }
      throw new Error((resp && resp.error) || "indirme hatası");
    }

    // 4) Fallback: stitch together the media chunks captured during playback.
    //    Requires the video to have been played through so all chunks loaded.
    if (segs.length) {
      prog("Parçalar birleştiriliyor…");
      const parts = [];
      for (let i = 0; i < segs.length; i++) {
        parts.push(new Uint8Array(await fetchBytes(segs[i].url)));
        prog("Parçalar… " + (i + 1) + "/" + segs.length);
      }
      const blob = new Blob(parts, { type: "video/mp4" });
      const head = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
      const tag = String.fromCharCode(head[4] || 0, head[5] || 0, head[6] || 0, head[7] || 0);
      if (tag !== "ftyp" && tag !== "styp") throw new Error("eksik-parça");
      await saveBlobVideo(blob, "mp4", media, post, segs[0].url);
      markDone(media, wrap, new Date().toISOString());
      toast("Video indirildi (yakalanan parçalardan)");
      return;
    }

    throw new Error("no-stream");
  } catch (e) {
    btn.classList.remove("is-busy");
    btn.innerHTML = svg("download") + "<span>Tekrar dene</span>";
    const msg = (e && e.message) || String(e);
    if (msg === "no-stream") {
      toast(
        "Video akışı yakalanamadı. Videoyu baştan sona oynatıp tekrar deneyin."
      );
    } else if (msg === "eksik-parça") {
      toast(
        "Yakalanan parçalar eksik. Videoyu baştan sona kesintisiz oynatıp tekrar deneyin."
      );
    } else if (/şifreli akış/.test(msg)) {
      toast("Bu video DRM/şifreli olduğu için indirilemiyor.");
    } else {
      toast("İndirilemedi: " + msg);
    }
  }
}

async function saveBlobVideo(blob, ext, media, post, srcUrl) {
  const filename = videoFilename(post, ext);
  const url = URL.createObjectURL(blob);
  const downloadId = await chrome.downloads.download({ url, filename, saveAs: false });
  setTimeout(() => URL.revokeObjectURL(url), 180000);
  await sendRuntime({
    type: "RECORD_DOWNLOAD",
    entry: {
      key: media.key,
      url: srcUrl || "",
      filename,
      author: post.author,
      textShort: post.textShort,
      thumbnail: media.thumbnail || "",
      mediaType: "video",
      downloadId,
      status: "in_progress",
    },
  });
}

/* ---------- document (PDF carousel) download ---------- */
function extractDocUrls(text) {
  const re = /https?:\/\/[^"'\\\s)]+/g;
  const seen = new Set();
  const out = [];
  let m;
  while ((m = re.exec(text))) {
    let u = m[0].replace(/\\u002f/gi, "/").replace(/\\\//g, "/");
    if (!/licdn\.com|linkedin\.com/i.test(u)) continue;
    const k = u.split("?")[0];
    if (!seen.has(k)) {
      seen.add(k);
      out.push(u);
    }
  }
  return out;
}

async function urlToJpeg(url) {
  const r = await fetch(url, { credentials: "omit" });
  if (!r.ok) throw new Error("sayfa " + r.status);
  const bmp = await createImageBitmap(await r.blob());
  const maxW = 1500;
  const scale = Math.min(1, maxW / bmp.width);
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(bmp.height * scale));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close && bmp.close();
  const out = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.9));
  return { bytes: new Uint8Array(await out.arrayBuffer()), w, h };
}

async function saveBlob(blob, filename, media, post, srcUrl, mediaType) {
  const url = URL.createObjectURL(blob);
  const downloadId = await chrome.downloads.download({ url, filename, saveAs: false });
  setTimeout(() => URL.revokeObjectURL(url), 180000);
  await sendRuntime({
    type: "RECORD_DOWNLOAD",
    entry: {
      key: media.key,
      url: srcUrl || "",
      filename,
      author: post.author,
      textShort: post.textShort,
      thumbnail: media.thumbnail || "",
      mediaType: mediaType || "document",
      downloadId,
      status: "in_progress",
    },
  });
}

async function downloadDirectFile(fileUrl, media, post) {
  const resp = await sendRuntime({
    type: "DOWNLOAD",
    item: {
      url: fileUrl,
      filename: media.filename,
      key: media.key,
      author: post.author,
      textShort: post.textShort,
      thumbnail: media.thumbnail || "",
      mediaType: "document",
    },
  });
  if (!(resp && resp.ok)) throw new Error((resp && resp.error) || "indirme hatası");
  return resp.date;
}

// From a mix of document page-image URLs (possibly several sizes per page),
// keep the largest variant of each page, ordered by page number.
function bestDocPages(urls) {
  const byPage = new Map();
  const loose = [];
  urls.forEach((u) => {
    const m = u.match(/document-images_(\d+)\/[^/]+\/(\d+)\//i);
    if (m) {
      const size = +m[1];
      const page = +m[2];
      const cur = byPage.get(page);
      if (!cur || size > cur.size) byPage.set(page, { url: u, size });
    } else {
      loose.push(u);
    }
  });
  const ordered = [...byPage.keys()].sort((a, b) => a - b).map((p) => byPage.get(p).url);
  // de-dupe loose ones by path, append after the numbered pages
  const seen = new Set(ordered.map((u) => u.split("?")[0]));
  loose.forEach((u) => {
    const k = u.split("?")[0];
    if (!seen.has(k)) {
      seen.add(k);
      ordered.push(u);
    }
  });
  return ordered;
}

async function downloadDocument(media, post, wrap, btn) {
  btn.classList.add("is-busy");
  const prog = (t) => (btn.innerHTML = '<span class="spin"></span><span>' + t + "</span>");
  prog("Belge hazırlanıyor…");
  try {
    if (!window.LMDPdf) throw new Error("PDF oluşturucu yüklenemedi");
    const tab = await getActiveTab();
    const [docResp, hitsResp] = await Promise.all([
      tab ? sendRuntime({ type: "GET_DOC_ASSETS", tabId: tab.id }) : null,
      tab ? sendRuntime({ type: "GET_MEDIA_HITS", tabId: tab.id }) : null,
    ]);
    const items = (hitsResp && hitsResp.items) || [];
    const docList = (docResp && docResp.list) || [];

    // pick the assets entry for THIS document (by title; else the richest one)
    const want = (media.title || "").trim().toLowerCase();
    let entry =
      docList.find((e) => (e.title || "").trim().toLowerCase() === want) ||
      (docList.length === 1 ? docList[0] : null);
    if (!entry && docList.length) {
      entry = docList.slice().sort((a, b) => (b.pages || []).length - (a.pages || []).length)[0];
    }

    const isPdfUrl = (u) =>
      u && /(\.pdf(\?|$))|feedshare-document-pdf|document-pdf|pdf-analyzed/i.test(u);

    // 1) a real PDF (viewer "Download document" url, DOM hint, or sniffed request)
    const pdfHit = items.find((h) => h.kind === "pdf");
    const directPdf =
      (entry && isPdfUrl(entry.pdf) && entry.pdf) ||
      (isPdfUrl(media.url) && media.url) ||
      (pdfHit && pdfHit.url) ||
      null;
    if (directPdf) {
      const date = await downloadDirectFile(directPdf, media, post);
      markDone(media, wrap, date);
      toast("Belge (PDF) indiriliyor");
      return;
    }

    // 2) page images: prefer the iframe's ordered full-size set; else DOM + sniffed
    let pages = [];
    if (entry && entry.pages && entry.pages.length) {
      pages = entry.pages.slice();
    } else {
      const candidates = [
        ...(Array.isArray(media.pages) ? media.pages : []),
        ...items.filter((h) => h.kind === "docpage").map((h) => h.url),
      ];
      pages = bestDocPages(candidates);
    }

    // 3) last resort: a sniffed manifest (pull a pdf or page urls out of it)
    if (!pages.length) {
      const man = items.find((h) => h.kind === "docmanifest");
      if (man) {
        try {
          const urls = extractDocUrls(await fetchText(man.url));
          const pdfU = urls.find((u) => isPdfUrl(u));
          if (pdfU) {
            const date = await downloadDirectFile(pdfU, media, post);
            markDone(media, wrap, date);
            toast("Belge (PDF) indiriliyor");
            return;
          }
          pages = bestDocPages(
            urls.filter((u) => /\.(png|jpe?g|webp)(\?|$)/i.test(u) || /document/i.test(u))
          );
        } catch (e) {
          /* manifest optional */
        }
      }
    }

    // de-dupe by path, keep order
    const seen = new Set();
    pages = pages.filter((u) => {
      const k = u.split("?")[0];
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    if (!pages.length) throw new Error("no-doc");

    // 4) build a PDF from the page images
    const jpegs = [];
    for (let i = 0; i < pages.length; i++) {
      prog("Sayfalar… " + (i + 1) + "/" + pages.length);
      try {
        jpegs.push(await urlToJpeg(pages[i]));
      } catch (e) {
        /* skip an unreadable page */
      }
    }
    if (!jpegs.length) throw new Error("no-doc");
    prog("PDF oluşturuluyor…");
    const bytes = window.LMDPdf.imagesToPdf(jpegs);
    const blob = new Blob([bytes], { type: "application/pdf" });
    await saveBlob(blob, media.filename, media, post, media.url || "", "document");
    markDone(media, wrap, new Date().toISOString());
    toast("Belge PDF olarak indirildi · " + jpegs.length + " sayfa");
  } catch (e) {
    btn.classList.remove("is-busy");
    btn.innerHTML = svg("doc") + "<span>Tekrar dene</span>";
    const msg = (e && e.message) || String(e);
    if (msg === "no-doc") {
      toast(
        "Belge sayfaları yakalanamadı. Belgeyi açıp tüm sayfalarda bir kez gezinin, sonra tekrar deneyin."
      );
    } else {
      toast("İndirilemedi: " + msg);
    }
  }
}

/* ---------- HLS assembler (mp4/ts) with optional AES-128 ---------- */
async function fetchText(url) {
  const r = await fetch(url, { credentials: "omit" });
  if (!r.ok) throw new Error("fetch " + r.status);
  return r.text();
}
async function fetchBytes(url) {
  const r = await fetch(url, { credentials: "omit" });
  if (!r.ok) throw new Error("fetch " + r.status);
  return r.arrayBuffer();
}
function absUrl(u, base) {
  try {
    return new URL(u, base).href;
  } catch {
    return u;
  }
}
function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}
function seqIv(seq) {
  const iv = new Uint8Array(16);
  let n = BigInt(seq >>> 0);
  for (let i = 15; i >= 8 && n > 0n; i--) {
    iv[i] = Number(n & 0xffn);
    n >>= 8n;
  }
  return iv;
}
function parseMaster(text, base) {
  const lines = text.split(/\r?\n/);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^#EXT-X-STREAM-INF/i.test(lines[i])) {
      const bw = (lines[i].match(/BANDWIDTH=(\d+)/i) || [])[1];
      let uri = "";
      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j] && !lines[j].startsWith("#")) {
          uri = lines[j].trim();
          break;
        }
      }
      if (uri) out.push({ bandwidth: Number(bw || 0), url: absUrl(uri, base) });
    }
  }
  return out;
}
function parseMedia(text, base) {
  const lines = text.split(/\r?\n/);
  const segments = [];
  let initUrl = null;
  let key = null;
  let startSeq = 0;
  let pendingIv = null;
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i].trim();
    if (/^#EXT-X-MEDIA-SEQUENCE/i.test(ln)) {
      startSeq = Number((ln.match(/:(\d+)/) || [])[1] || 0);
    } else if (/^#EXT-X-MAP/i.test(ln)) {
      const u = (ln.match(/URI="([^"]+)"/i) || [])[1];
      if (u) initUrl = absUrl(u, base);
    } else if (/^#EXT-X-KEY/i.test(ln)) {
      const method = (ln.match(/METHOD=([^,]+)/i) || [])[1];
      const uri = (ln.match(/URI="([^"]+)"/i) || [])[1];
      const ivHex = (ln.match(/IV=0x([0-9a-fA-F]+)/i) || [])[1];
      key = method ? { method: method.trim(), uri: uri ? absUrl(uri, base) : null, ivHex } : null;
      pendingIv = ivHex ? hexToBytes(ivHex) : null;
    } else if (ln && !ln.startsWith("#")) {
      segments.push({ url: absUrl(ln, base), iv: pendingIv });
    }
  }
  return { segments, initUrl, key, startSeq };
}
async function assembleHls(m3u8Url, onProgress) {
  const masterText = await fetchText(m3u8Url);
  let mediaUrl = m3u8Url;
  if (/#EXT-X-STREAM-INF/i.test(masterText)) {
    const variants = parseMaster(masterText, m3u8Url);
    if (!variants.length) throw new Error("oynatma listesi boş");
    variants.sort((a, b) => b.bandwidth - a.bandwidth);
    mediaUrl = variants[0].url;
  }
  const mediaText = await fetchText(mediaUrl);
  const plan = parseMedia(mediaText, mediaUrl);
  if (!plan.segments.length) throw new Error("segment bulunamadı");

  let cryptoKey = null;
  if (plan.key && /AES-128/i.test(plan.key.method) && plan.key.uri) {
    const keyBytes = new Uint8Array(await fetchBytes(plan.key.uri));
    cryptoKey = await crypto.subtle.importKey(
      "raw",
      keyBytes,
      { name: "AES-CBC" },
      false,
      ["decrypt"]
    );
  } else if (plan.key && plan.key.method && !/NONE/i.test(plan.key.method)) {
    throw new Error("şifreli akış (" + plan.key.method + ")");
  }

  const parts = [];
  if (plan.initUrl) parts.push(new Uint8Array(await fetchBytes(plan.initUrl)));

  for (let i = 0; i < plan.segments.length; i++) {
    const seg = plan.segments[i];
    let buf = await fetchBytes(seg.url);
    if (cryptoKey) {
      const iv = seg.iv || seqIv(plan.startSeq + i);
      buf = await crypto.subtle.decrypt({ name: "AES-CBC", iv }, cryptoKey, buf);
    }
    parts.push(new Uint8Array(buf));
    if (onProgress) onProgress((i + 1) / plan.segments.length);
  }
  const ext = plan.initUrl ? "mp4" : "ts";
  const type = plan.initUrl ? "video/mp4" : "video/mp2t";
  return { blob: new Blob(parts, { type }), ext };
}

/* ---------- DASH assembler (.mpd -> fragmented mp4) ---------- */
function parseISODur(s) {
  if (!s) return 0;
  const m = /P(?:\d+Y)?(?:\d+M)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?)?/.exec(s);
  if (!m) return 0;
  return (+(m[1] || 0)) * 86400 + (+(m[2] || 0)) * 3600 + (+(m[3] || 0)) * 60 + (+(m[4] || 0));
}
function dashExpand(tpl, vars) {
  return (tpl || "").replace(
    /\$(\$|RepresentationID|Bandwidth|Number|Time)(%0\d+[dxX])?\$/g,
    (m, name, fmt) => {
      if (name === "$") return "$";
      let v = vars[name];
      if (v == null) return m;
      if (fmt) {
        const w = parseInt(fmt.match(/%0(\d+)/)[1], 10);
        return String(v).padStart(w, "0");
      }
      return String(v);
    }
  );
}
function resolveBase(bases, mpdUrl) {
  let u = mpdUrl;
  for (const b of bases) {
    if (b) {
      try {
        u = new URL(b, u).href;
      } catch {
        /* keep */
      }
    }
  }
  return u;
}
function childText(node, tag) {
  if (!node) return "";
  const el = node.querySelector(":scope > " + tag);
  return el ? (el.textContent || "").trim() : "";
}
async function assembleDash(mpdUrl, onProgress) {
  const xml = await fetchText(mpdUrl);
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.querySelector("parsererror")) throw new Error("MPD ayrıştırılamadı");
  const mpd = doc.documentElement;
  if (mpd.querySelector("ContentProtection")) throw new Error("şifreli akış (DRM)");

  const mpdBase = childText(mpd, "BaseURL");
  const period = mpd.querySelector(":scope > Period") || mpd;
  const periodBase = childText(period, "BaseURL");

  // Pick the highest-bandwidth representation across all adaptation sets.
  // (LinkedIn muxes audio+video into one representation, so this is complete.)
  const sets = [...period.querySelectorAll(":scope > AdaptationSet")];
  let best = null;
  sets.forEach((as) => {
    [...as.querySelectorAll(":scope > Representation")].forEach((rep) => {
      const bw = Number(rep.getAttribute("bandwidth") || 0);
      if (!best || bw > best.bw) best = { as, rep, bw };
    });
  });
  if (!best) throw new Error("temsil bulunamadı");
  const { as, rep } = best;
  const baseUrl = resolveBase(
    [mpdBase, periodBase, childText(as, "BaseURL"), childText(rep, "BaseURL")],
    mpdUrl
  );

  const vars0 = {
    RepresentationID: rep.getAttribute("id") || "",
    Bandwidth: rep.getAttribute("bandwidth") || "",
  };
  const tpl =
    rep.querySelector(":scope > SegmentTemplate") ||
    as.querySelector(":scope > SegmentTemplate");
  const list =
    rep.querySelector(":scope > SegmentList") || as.querySelector(":scope > SegmentList");

  let initUrl = null;
  const segUrls = [];

  if (tpl) {
    const initTpl = tpl.getAttribute("initialization");
    if (initTpl) initUrl = new URL(dashExpand(initTpl, vars0), baseUrl).href;
    const mediaTpl = tpl.getAttribute("media");
    const startNumber = parseInt(tpl.getAttribute("startNumber") || "1", 10);
    const timescale = parseInt(tpl.getAttribute("timescale") || "1", 10);
    const timeline = tpl.querySelector(":scope > SegmentTimeline");
    if (timeline) {
      let number = startNumber;
      let time = 0;
      let first = true;
      [...timeline.querySelectorAll(":scope > S")].forEach((S) => {
        const t = S.getAttribute("t");
        const d = parseInt(S.getAttribute("d"), 10);
        const r = parseInt(S.getAttribute("r") || "0", 10);
        if (t != null && first) time = parseInt(t, 10);
        first = false;
        for (let k = 0; k <= r; k++) {
          segUrls.push(
            new URL(dashExpand(mediaTpl, Object.assign({}, vars0, { Number: number, Time: time })), baseUrl).href
          );
          number++;
          time += d;
        }
      });
    } else {
      const durAttr = parseInt(tpl.getAttribute("duration") || "0", 10);
      const segDur = durAttr / (timescale || 1);
      const total = parseISODur(
        mpd.getAttribute("mediaPresentationDuration") || period.getAttribute("duration")
      );
      const count = segDur > 0 && total > 0 ? Math.ceil(total / segDur) : 0;
      for (let i = 0; i < count; i++) {
        segUrls.push(
          new URL(
            dashExpand(mediaTpl, Object.assign({}, vars0, { Number: startNumber + i, Time: i * durAttr })),
            baseUrl
          ).href
        );
      }
    }
  } else if (list) {
    const init = list.querySelector(":scope > Initialization");
    const initSrc = init && init.getAttribute("sourceURL");
    if (initSrc) initUrl = new URL(initSrc, baseUrl).href;
    [...list.querySelectorAll(":scope > SegmentURL")].forEach((s) => {
      const m = s.getAttribute("media");
      if (m) segUrls.push(new URL(m, baseUrl).href);
    });
  } else {
    // SegmentBase or BaseURL-only: the BaseURL is the whole representation file.
    segUrls.push(baseUrl);
  }

  if (!segUrls.length) throw new Error("segment bulunamadı");

  const parts = [];
  if (initUrl) parts.push(new Uint8Array(await fetchBytes(initUrl)));
  for (let i = 0; i < segUrls.length; i++) {
    parts.push(new Uint8Array(await fetchBytes(segUrls[i])));
    if (onProgress) onProgress((i + 1) / segUrls.length);
  }
  return { blob: new Blob(parts, { type: "video/mp4" }), ext: "mp4" };
}
async function loadHistory() {
  showLoading("Geçmiş yükleniyor…");
  setSubbar("history");
  const resp = await sendRuntime({ type: "GET_HISTORY" });
  state.history = (resp && resp.history) || [];
  renderHistory();
}

function renderHistory() {
  const list = $("list");
  list.innerHTML = "";

  if (!state.history.length) {
    renderEmpty("history-empty");
    setCount("0 indirme");
    return;
  }

  setCount("<b>" + state.history.length + "</b> indirme");

  const items = [...state.history].sort(
    (a, b) => new Date(b.date) - new Date(a.date)
  );

  let lastDay = null;
  items.forEach((it) => {
    const day = dayLabel(it.date);
    if (day !== lastDay) {
      lastDay = day;
      list.appendChild(el("div", { class: "date-head", text: day }));
    }
    list.appendChild(buildHistCard(it));
  });
}

function buildHistCard(it) {
  const card = el("div", { class: "hist-card" });
  card.appendChild(buildThumbFromUrl(it.thumbnail, it.mediaType));

  const when = el("div", { class: "when" });
  when.innerHTML = svg("clock") + "<span>" + fmtDateTime(it.date) + "</span>";
  if (it.status === "failed")
    when.appendChild(el("span", { class: "hist-status failed", text: "Başarısız" }));
  else if (it.status === "in_progress")
    when.appendChild(
      el("span", { class: "hist-status in_progress", text: "Sürüyor" })
    );

  const mid = el(
    "div",
    { class: "hist-mid" },
    el("div", { class: "name", text: it.author || "LinkedIn üyesi" }),
    el("div", {
      class: "snippet",
      text: it.textShort && it.textShort.trim() ? it.textShort : "—",
    }),
    when
  );
  card.appendChild(mid);

  const actions = el("div", { class: "hist-actions" });
  const openBtn = el("button", {
    class: "icon-btn",
    title: "İndirildiği klasörü aç",
    onclick: () =>
      sendRuntime({ type: "OPEN_FOLDER", downloadId: it.downloadId }),
  });
  openBtn.innerHTML = svg("folder");
  const delBtn = el("button", {
    class: "icon-btn danger",
    title: "Geçmişten kaldır",
    onclick: () => removeHist(it.key, card),
  });
  delBtn.innerHTML = svg("trash");
  actions.appendChild(openBtn);
  actions.appendChild(delBtn);
  card.appendChild(actions);

  return card;
}

async function removeHist(key, card) {
  const resp = await sendRuntime({ type: "REMOVE_HISTORY", key });
  if (resp && resp.ok) {
    state.history = resp.history || state.history.filter((h) => h.key !== key);
    delete state.downloadedMap[key];
    // remove the card; also drop an orphaned date header if needed
    const prev = card.previousElementSibling;
    const next = card.nextElementSibling;
    if (
      prev &&
      prev.classList.contains("date-head") &&
      (!next || next.classList.contains("date-head"))
    ) {
      prev.remove();
    }
    card.remove();
    if (!state.history.length) renderHistory();
    else setCount("<b>" + state.history.length + "</b> indirme");
    toast("Geçmişten kaldırıldı");
  } else {
    toast("Kaldırılamadı");
  }
}

function clearHistory(btn) {
  if (!state.confirmClear) {
    state.confirmClear = true;
    btn.innerHTML = svg("trash") + "<span>Emin misiniz?</span>";
    clearTimeout(state.confirmTimer);
    state.confirmTimer = setTimeout(() => {
      state.confirmClear = false;
      if (state.view === "history") setSubbar("history");
    }, 2500);
    return;
  }
  state.confirmClear = false;
  clearTimeout(state.confirmTimer);
  sendRuntime({ type: "CLEAR_HISTORY" }).then((resp) => {
    state.history = (resp && resp.history) || [];
    state.downloadedMap = {};
    renderHistory();
    toast("Geçmiş temizlendi");
  });
}

/* ---------- live "new content" alert (on the Yenile control) ---------- */
async function checkForNew() {
  const tab = await getActiveTab();
  if (!tab || !isLinkedIn(tab.url)) return;
  const r = await sendToTab(tab.id, { type: "GET_ALL" });
  if (!r || !r.ok) return;
  const posts = r.posts || [];

  let newCount = 0;
  collectKeys(posts).forEach((k) => {
    if (!state.knownKeys.has(k)) newCount++;
  });

  if (newCount > 0) {
    state.pending = posts;
    setNewAlert(newCount);
  }
}

async function applyPending() {
  if (!state.pending) {
    clearNewAlert();
    return;
  }
  // refresh downloaded keys so freshly-saved items still show as done
  const keysResp = await sendRuntime({ type: "GET_DOWNLOADED_KEYS" });
  state.downloadedMap = (keysResp && keysResp.map) || state.downloadedMap;

  state.posts = state.pending;
  state.knownKeys = collectKeys(state.posts);
  state.pending = null;
  clearNewAlert();
  renderFeed();
}

/* ---------- shared bits ---------- */
function collectKeys(posts) {
  const set = new Set();
  posts.forEach((p) => p.media.forEach((m) => set.add(m.key)));
  return set;
}

function avatarNode(post) {
  if (post.authorAvatar) {
    const img = el("img", { class: "avatar", src: post.authorAvatar, alt: "" });
    img.addEventListener("error", () =>
      img.replaceWith(avatarFallback(post.author))
    );
    return img;
  }
  return avatarFallback(post.author);
}
function avatarFallback(name) {
  return el("div", {
    class: "avatar-fallback",
    text: (name || "?").trim().charAt(0).toUpperCase() || "?",
  });
}

function showLoading(text) {
  const list = $("list");
  list.innerHTML = "";
  const wrap = el("div", { class: "panel-loading" });
  wrap.appendChild(el("div", { class: "spin" }));
  wrap.appendChild(el("span", { text: text || "Yükleniyor…" }));
  list.appendChild(wrap);
}

function setCount(html) {
  $("count").innerHTML = html;
}

function renderEmpty(kind) {
  const list = $("list");
  list.innerHTML = "";
  const map = {
    "not-linkedin": {
      icon: "link",
      title: "LinkedIn'e gidin",
      text: "Bu panel yalnızca LinkedIn akışında çalışır. Bir LinkedIn sekmesi açın, ardından Yenile'ye dokunun.",
    },
    "no-content-script": {
      icon: "refresh",
      title: "Sayfa hazır değil",
      text: "LinkedIn sekmesini yenileyip Yenile'ye dokunun.",
    },
    "feed-empty": {
      icon: "image",
      title: "Medya bulunamadı",
      text: "Görünürdeki gönderilerde görsel veya video yok. Akışta biraz aşağı inip Yenile'ye dokunun.",
    },
    "history-empty": {
      icon: "inbox",
      title: "Henüz indirme yok",
      text: "İndirdiğiniz görsel ve videolar burada tarih bilgisiyle listelenir.",
    },
  };
  const s = map[kind] || map["feed-empty"];
  const e = el("div", { class: "empty" });
  e.innerHTML =
    '<div class="empty-mark">' +
    svg(s.icon) +
    "</div><h3>" +
    s.title +
    "</h3><p>" +
    s.text +
    "</p>";
  list.appendChild(e);
}

/* ---------- date helpers (tr-TR) ---------- */
function startOfDay(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}
function dayLabel(iso) {
  const d = new Date(iso);
  const today = startOfDay(new Date());
  const that = startOfDay(d);
  const diff = Math.round((today - that) / 86400000);
  if (diff === 0) return "Bugün";
  if (diff === 1) return "Dün";
  return d.toLocaleDateString("tr-TR", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}
function fmtDateTime(iso) {
  return new Date(iso).toLocaleString("tr-TR", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
function fmtDateShort(iso) {
  return new Date(iso).toLocaleDateString("tr-TR", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/* ---------- toast ---------- */
let toastTimer = null;
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 2600);
}
