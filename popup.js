// popup.js
let currentTab = null;
let currentPost = null;

const $ = (id) => document.getElementById(id);

document.addEventListener("DOMContentLoaded", init);

function svg(name) {
  return window.ICONS[name] || "";
}

async function init() {
  // brand + footer icons
  $("brandMark").innerHTML = svg("downloadWhite");
  $("openPanelIcon").innerHTML = svg("inbox").replace(/currentColor/g, "#fff");
  $("openPanelArrow").innerHTML = svg("arrow").replace(/currentColor/g, "#fff");

  // open panel handler must keep the user-gesture context: no await before open()
  $("openPanel").addEventListener("click", openSidePanel);

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTab = tab;

  if (!tab || !/^https?:\/\/([\w.-]+\.)?linkedin\.com/.test(tab.url || "")) {
    renderState("not-linkedin");
    return;
  }

  const resp = await getCurrentWithRetry(tab.id, 4);
  if (!resp) {
    renderState("no-content-script");
    return;
  }
  if (!resp.post) {
    renderState("no-media");
    return;
  }
  currentPost = resp.post;
  renderCurrent(resp.post);
}

function openSidePanel() {
  if (!currentTab) return;
  chrome.sidePanel
    .open({ tabId: currentTab.id })
    .then(() => window.close())
    .catch(() => {
      chrome.sidePanel
        .open({ windowId: currentTab.windowId })
        .then(() => window.close())
        .catch((e) => toast("Panel açılamadı: " + (e && e.message)));
    });
}

function sendToTab(tabId, msg) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, msg, (resp) => {
      if (chrome.runtime.lastError) resolve(null);
      else resolve(resp);
    });
  });
}

async function getCurrentWithRetry(tabId, tries) {
  for (let i = 0; i < tries; i++) {
    const ping = await sendToTab(tabId, { type: "PING" });
    if (ping && ping.ok) {
      return await sendToTab(tabId, { type: "GET_CURRENT" });
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  return null;
}

function firstDownloadable(post) {
  return post.media.find((m) => m.url && !m.unsupported) || null;
}

function renderCurrent(post) {
  const body = $("body");
  const media = post.media[0];
  const thumbUrl = (post.media.find((m) => m.thumbnail) || {}).thumbnail || null;
  const hasVideo = post.media.some((m) => m.type === "video");
  const imgCount = post.media.filter((m) => m.type === "image").length;

  body.innerHTML = "";

  const eyebrow = document.createElement("p");
  eyebrow.className = "eyebrow";
  eyebrow.textContent = "Şu an görüntülenen";
  body.appendChild(eyebrow);

  const card = document.createElement("div");
  card.className = "current-card";
  card.setAttribute("role", "button");
  card.setAttribute("tabindex", "0");
  card.title = "Tüm içerikleri yönetmek için aç";

  // media
  const mediaWrap = document.createElement("div");
  mediaWrap.className = "current-media";
  if (thumbUrl) {
    const img = document.createElement("img");
    img.src = thumbUrl;
    img.alt = "";
    img.onerror = () => {
      mediaWrap.innerHTML = "";
      mediaWrap.appendChild(fallbackIcon(hasVideo ? "video" : "image"));
      addBadge(mediaWrap, hasVideo, imgCount);
    };
    mediaWrap.appendChild(img);
  } else {
    mediaWrap.appendChild(fallbackIcon(hasVideo ? "video" : "image"));
  }
  addBadge(mediaWrap, hasVideo, imgCount);
  card.appendChild(mediaWrap);

  // meta
  const meta = document.createElement("div");
  meta.className = "current-meta";
  meta.appendChild(avatarEl(post));
  const authorBox = document.createElement("div");
  authorBox.className = "current-author";
  const name = document.createElement("div");
  name.className = "name";
  name.textContent = post.author;
  const sub = document.createElement("div");
  sub.className = "sub";
  sub.textContent = mediaSummary(post);
  authorBox.appendChild(name);
  authorBox.appendChild(sub);
  meta.appendChild(authorBox);
  card.appendChild(meta);

  // text — short preview (per spec, ~15-20 chars)
  const text = document.createElement("div");
  text.className = "current-text";
  if (post.text && post.text.trim()) text.textContent = post.textShort;
  else text.innerHTML = '<span class="muted">Metinsiz paylaşım</span>';
  card.appendChild(text);

  card.addEventListener("click", openSidePanel);
  card.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openSidePanel();
    }
  });
  body.appendChild(card);

  // footer + quick actions (download when available + Word export)
  $("footer").hidden = false;
  const existingQuick = $("quickRow");
  if (existingQuick) existingQuick.remove();

  const row = document.createElement("div");
  row.className = "quick-row";
  row.id = "quickRow";

  const dl = firstDownloadable(post);
  if (dl) {
    const btn = document.createElement("button");
    btn.className = "btn-download";
    btn.innerHTML = svg("downloadWhite") + "<span>İndir</span>";
    btn.addEventListener("click", () => quickDownload(post, dl, btn));
    row.appendChild(btn);
  }

  const wbtn = document.createElement("button");
  wbtn.className = "btn-word";
  wbtn.innerHTML = svg("doc") + "<span>Word'e aktar</span>";
  wbtn.addEventListener("click", () => exportWord(post, wbtn));
  row.appendChild(wbtn);

  $("footer").appendChild(row);
}

async function exportWord(post, btn) {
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

function quickDownload(post, media, btn) {
  btn.classList.add("is-busy");
  btn.innerHTML = '<span class="spin"></span><span>İndiriliyor…</span>';
  chrome.runtime.sendMessage(
    {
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
    },
    (resp) => {
      btn.classList.remove("is-busy");
      if (resp && resp.ok) {
        btn.innerHTML = svg("check") + "<span>İndirildi</span>";
        btn.style.background = "var(--success)";
        btn.disabled = true;
        toast("İndirme başladı");
      } else {
        btn.innerHTML = svg("downloadWhite") + "<span>Yeniden dene</span>";
        toast("İndirilemedi" + (resp && resp.error ? ": " + resp.error : ""));
      }
    }
  );
}

/* ---------- shared bits ---------- */
function fallbackIcon(kind) {
  const d = document.createElement("div");
  d.className = "thumb-fallback";
  d.innerHTML = svg(kind === "video" ? "video" : "image");
  return d;
}

function addBadge(wrap, hasVideo, imgCount) {
  if (hasVideo) {
    const ov = document.createElement("div");
    ov.className = "play-overlay";
    ov.innerHTML = "<span>" + svg("play") + "</span>";
    wrap.appendChild(ov);
  }
  if (imgCount > 1) {
    const b = document.createElement("div");
    b.className = "badge";
    b.innerHTML = svg("image") + (imgCount > 0 ? " " + imgCount : "");
    wrap.appendChild(b);
  }
}

function avatarEl(post) {
  if (post.authorAvatar) {
    const img = document.createElement("img");
    img.className = "avatar";
    img.src = post.authorAvatar;
    img.alt = "";
    img.onerror = () => img.replaceWith(avatarFallback(post.author));
    return img;
  }
  return avatarFallback(post.author);
}
function avatarFallback(name) {
  const d = document.createElement("div");
  d.className = "avatar-fallback";
  d.textContent = (name || "?").trim().charAt(0).toUpperCase();
  return d;
}

function mediaSummary(post) {
  const imgs = post.media.filter((m) => m.type === "image").length;
  const vids = post.media.filter((m) => m.type === "video").length;
  const parts = [];
  if (vids) parts.push(vids + " video");
  if (imgs) parts.push(imgs + " görsel");
  return parts.join(" · ") || "Medya";
}

function renderState(kind) {
  const body = $("body");
  $("footer").hidden = true;
  const states = {
    "not-linkedin": {
      icon: "link",
      title: "LinkedIn'e gidin",
      text: "Bu eklenti yalnızca linkedin.com akışında çalışır. LinkedIn sekmesi açıp tekrar deneyin.",
    },
    "no-content-script": {
      icon: "refresh",
      title: "Sayfa hazır değil",
      text: "LinkedIn sekmesini yenileyip eklentiyi tekrar açın.",
    },
    "no-media": {
      icon: "image",
      title: "İndirilebilir medya yok",
      text: "Görüntülediğiniz alanda görsel veya video bulunamadı. Akışta bir gönderiye gelin.",
    },
  };
  const s = states[kind] || states["no-media"];
  body.innerHTML = "";
  const e = document.createElement("div");
  e.className = "empty";
  e.innerHTML =
    '<div class="empty-mark">' +
    svg(s.icon) +
    "</div><h3>" +
    s.title +
    "</h3><p>" +
    s.text +
    "</p>";
  body.appendChild(e);

  // still allow opening the panel
  $("footer").hidden = false;
  const quick = $("quickRow");
  if (quick) quick.remove();
}

let toastTimer = null;
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 2600);
}
