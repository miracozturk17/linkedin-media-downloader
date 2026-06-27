// background.js — downloads + history persistence + media-URL sniffing
const HISTORY_KEY = "history";

async function getHistory() {
  const data = await chrome.storage.local.get(HISTORY_KEY);
  return Array.isArray(data[HISTORY_KEY]) ? data[HISTORY_KEY] : [];
}
async function setHistory(list) {
  await chrome.storage.local.set({ [HISTORY_KEY]: list });
}

/* ---------------------------------------------------------------------------
   Media sniffing: LinkedIn plays videos through MSE, so the <video> element
   only exposes a blob: URL. The real progressive .mp4 / HLS .m3u8 is still
   requested over the network — we capture those per tab so the panel can
   download or assemble them. (Observation only; no request blocking.)

   IMPORTANT: an MV3 service worker is terminated when idle, which would wipe an
   in-memory store between "video plays" and "user clicks download". So hits are
   persisted in chrome.storage.session (kept for the browsing session, cleared
   on browser close), making them survive worker restarts.
--------------------------------------------------------------------------- */
const MAX_HITS = 400;
const sessKey = (tabId) => "mh:" + tabId;
const writeChains = {}; // per-tab serialization to avoid read-modify-write races

async function readHits(tabId) {
  try {
    const o = await chrome.storage.session.get(sessKey(tabId));
    const arr = o[sessKey(tabId)];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}
async function writeHits(tabId, arr) {
  try {
    await chrome.storage.session.set({ [sessKey(tabId)]: arr });
  } catch {
    /* ignore */
  }
}
async function clearHits(tabId) {
  try {
    await chrome.storage.session.remove(sessKey(tabId));
  } catch {
    /* ignore */
  }
}

function recordHit(tabId, url, kind) {
  if (tabId == null || tabId < 0) return;
  const prev = writeChains[tabId] || Promise.resolve();
  writeChains[tabId] = prev
    .then(async () => {
      const arr = await readHits(tabId);
      const i = arr.findIndex((h) => h.url === url);
      if (i >= 0) arr.splice(i, 1); // dedupe; latest kind/ts wins
      arr.unshift({ url, kind, ts: Date.now() });
      if (arr.length > MAX_HITS) arr.length = MAX_HITS;
      await writeHits(tabId, arr);
    })
    .catch(() => {});
}

// Document assets extracted from the native-document viewer iframe (page-image
// URLs in order + the direct "Download document" PDF url). Stored per tab,
// keyed loosely by document title so multiple document posts don't collide.
const docKey = (tabId) => "doc:" + tabId;
const docChains = {};
async function readDocs(tabId) {
  try {
    const o = await chrome.storage.session.get(docKey(tabId));
    const a = o[docKey(tabId)];
    return Array.isArray(a) ? a : [];
  } catch {
    return [];
  }
}
async function clearDocs(tabId) {
  try {
    await chrome.storage.session.remove(docKey(tabId));
  } catch {
    /* ignore */
  }
}
function recordDoc(tabId, assets) {
  if (tabId == null || tabId < 0 || !assets) return;
  const prev = docChains[tabId] || Promise.resolve();
  docChains[tabId] = prev
    .then(async () => {
      const list = await readDocs(tabId);
      const title = (assets.title || "").trim();
      const inPages = Array.isArray(assets.pages) ? assets.pages : [];
      const i = list.findIndex((e) => e.title === title);
      if (i >= 0) {
        const ex = list[i];
        const seen = new Set();
        const pages = [];
        [...inPages, ...ex.pages].forEach((u) => {
          const k = u.split("?")[0];
          if (!seen.has(k)) {
            seen.add(k);
            pages.push(u);
          }
        });
        list[i] = {
          title,
          pdf: assets.pdf || ex.pdf || null,
          pages,
          pageCount: assets.pageCount || ex.pageCount || null,
          ts: Date.now(),
        };
      } else {
        list.unshift({
          title,
          pdf: assets.pdf || null,
          pages: inPages,
          pageCount: assets.pageCount || null,
          ts: Date.now(),
        });
        if (list.length > 12) list.length = 12;
      }
      try {
        await chrome.storage.session.set({ [docKey(tabId)]: list });
      } catch {
        /* ignore */
      }
    })
    .catch(() => {});
}

// Classify a request URL. Manifests (hls/dash) and native progressive ('prog')
// are directly usable. 'seg' marks adaptive media chunks — captured ONLY for the
// ordered-concatenation fallback; they are never downloaded individually (that
// was the old bug: a single DASH segment has no init/codec data and won't play).
function classifyMedia(url, type) {
  if (/\.m3u8(\?|$)/i.test(url)) return "hls";
  if (/\.mpd(\?|$)/i.test(url)) return "dash";
  // LinkedIn native-document PDF (the "Download document" file). These URLs do NOT
  // end in .pdf; they live under .../feedshare-document-pdf-analyzed/...
  if (/\.pdf(\?|$)/i.test(url) || /feedshare-document-pdf|document-pdf|pdf-analyzed/i.test(url))
    return "pdf";
  // Document page images render under /dms/image/.../feedshare-document-images_<size>/...
  if (/feedshare-document-images|document-images_/i.test(url)) return "docpage";
  if (/\/(dms\/)?(prv\/)?document\//i.test(url)) {
    if (/manifest|\.json(\?|$)/i.test(url)) return "docmanifest";
    return "docpage"; // a rendered document page (image) or asset
  }
  if (type === "media") return "prog"; // native <video> progressive (complete file)
  if (/\.m4s(\?|$)/i.test(url)) return "seg";
  if (/\.ts(\?|$)/i.test(url)) return "seg";
  if (/\/mp4-\d{2,4}p/i.test(url)) return "seg";
  if (/\/playlist\/vid\//i.test(url) && /\.mp4(\?|$)/i.test(url)) return "seg";
  if (/[?&]mediaType=video/i.test(url)) return "seg";
  return null;
}
// Content-Type based detection (catches extensionless manifest/pdf URLs).
function classifyByType(ct) {
  ct = (ct || "").toLowerCase();
  if (ct.includes("application/dash+xml")) return "dash";
  if (ct.includes("mpegurl")) return "hls"; // apple.mpegurl / x-mpegurl
  if (ct.includes("application/pdf")) return "pdf";
  return null;
}

try {
  chrome.webRequest.onBeforeRequest.addListener(
    (d) => {
      const url = d.url || "";
      if (d.type === "main_frame" && d.frameId === 0) {
        clearHits(d.tabId); // full page load -> reset that tab
        return;
      }
      const kind = classifyMedia(url, d.type);
      if (kind) recordHit(d.tabId, url, kind);
    },
    { urls: ["*://*.licdn.com/*", "*://*.linkedin.com/*"] }
  );
  chrome.webRequest.onHeadersReceived.addListener(
    (d) => {
      const h = (d.responseHeaders || []).find(
        (x) => x.name && x.name.toLowerCase() === "content-type"
      );
      const kind = classifyByType(h && h.value);
      if (kind) recordHit(d.tabId, d.url, kind);
    },
    { urls: ["*://*.licdn.com/*", "*://*.linkedin.com/*"] },
    ["responseHeaders"]
  );
} catch (e) {
  /* webRequest unavailable */
}

chrome.tabs.onRemoved.addListener((tabId) => {
  delete writeChains[tabId];
  delete docChains[tabId];
  clearHits(tabId);
  clearDocs(tabId);
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      switch (msg && msg.type) {
        case "DOWNLOAD": {
          const item = msg.item || {};
          if (!item.url) {
            sendResponse({ ok: false, error: "no-url" });
            return;
          }
          const downloadId = await chrome.downloads.download({
            url: item.url,
            filename: item.filename,
            saveAs: false,
          });
          const date = new Date().toISOString();
          const entry = {
            key: item.key || item.url,
            url: item.url,
            filename: item.filename || "",
            author: item.author || "",
            textShort: item.textShort || "",
            thumbnail: item.thumbnail || "",
            mediaType: item.mediaType || "image",
            date,
            downloadId,
            status: "in_progress",
          };
          const history = await getHistory();
          const idx = history.findIndex((h) => h.key === entry.key);
          if (idx >= 0) history[idx] = entry;
          else history.unshift(entry);
          await setHistory(history);
          sendResponse({ ok: true, date, key: entry.key });
          return;
        }

        case "GET_HISTORY": {
          sendResponse({ ok: true, history: await getHistory() });
          return;
        }

        case "GET_DOWNLOADED_KEYS": {
          const history = await getHistory();
          const map = {};
          history.forEach((h) => {
            map[h.key] = { date: h.date, downloadId: h.downloadId, status: h.status };
          });
          sendResponse({ ok: true, map });
          return;
        }

        case "GET_MEDIA_HITS": {
          const tabId = typeof msg.tabId === "number" ? msg.tabId : null;
          const items = tabId != null ? await readHits(tabId) : [];
          sendResponse({ ok: true, items });
          return;
        }

        case "RECORD_DOC_ASSETS": {
          const tabId = _sender && _sender.tab && _sender.tab.id;
          recordDoc(tabId, msg.assets || {});
          sendResponse({ ok: true });
          return;
        }

        case "GET_DOC_ASSETS": {
          const tabId = typeof msg.tabId === "number" ? msg.tabId : null;
          const list = tabId != null ? await readDocs(tabId) : [];
          sendResponse({ ok: true, list });
          return;
        }

        case "RECORD_DOWNLOAD": {
          const e = msg.entry || {};
          if (!e.key) {
            sendResponse({ ok: false, error: "no-key" });
            return;
          }
          const entry = {
            key: e.key,
            url: e.url || "",
            filename: e.filename || "",
            author: e.author || "",
            textShort: e.textShort || "",
            thumbnail: e.thumbnail || "",
            mediaType: e.mediaType || "image",
            date: e.date || new Date().toISOString(),
            downloadId: typeof e.downloadId === "number" ? e.downloadId : undefined,
            status: e.status || "in_progress",
          };
          const history = await getHistory();
          const idx = history.findIndex((h) => h.key === entry.key);
          if (idx >= 0) history[idx] = entry;
          else history.unshift(entry);
          await setHistory(history);
          sendResponse({ ok: true, date: entry.date, key: entry.key });
          return;
        }

        case "OPEN_FOLDER": {
          if (typeof msg.downloadId === "number") {
            try {
              chrome.downloads.show(msg.downloadId);
            } catch (e) {
              /* file may be gone */
            }
          }
          sendResponse({ ok: true });
          return;
        }

        case "REMOVE_HISTORY": {
          const history = await getHistory();
          const next = history.filter((h) => h.key !== msg.key);
          await setHistory(next);
          sendResponse({ ok: true, history: next });
          return;
        }

        case "CLEAR_HISTORY": {
          await setHistory([]);
          sendResponse({ ok: true, history: [] });
          return;
        }

        default:
          sendResponse({ ok: false, error: "unknown" });
      }
    } catch (e) {
      sendResponse({ ok: false, error: String((e && e.message) || e) });
    }
  })();
  return true; // async response
});

// Reflect real download completion/failure back into the history record.
chrome.downloads.onChanged.addListener(async (delta) => {
  if (!delta || !delta.state) return;
  const history = await getHistory();
  let changed = false;
  for (const h of history) {
    if (h.downloadId === delta.id) {
      if (delta.state.current === "complete" && h.status !== "complete") {
        h.status = "complete";
        changed = true;
      } else if (delta.state.current === "interrupted" && h.status !== "failed") {
        h.status = "failed";
        changed = true;
      }
    }
  }
  if (changed) await setHistory(history);
});
