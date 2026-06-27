// content.js — runs inside LinkedIn pages, finds posts and their media.
(() => {
  if (window.__lmd_injected) return;
  window.__lmd_injected = true;

  const MEDIA_HOST = /licdn\.com|linkedin\.com/i;

  // ---------- helpers ----------
  const txt = (el) =>
    el ? (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim() : "";

  function dedupeName(s) {
    s = (s || "").trim();
    if (!s) return s;
    const words = s.split(" ");
    if (words.length >= 2 && words.length % 2 === 0) {
      const half = words.length / 2;
      const a = words.slice(0, half).join(" ");
      const b = words.slice(half).join(" ");
      if (a === b) return a;
    }
    return s;
  }

  const slugify = (s) =>
    ((s || "post")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 36)) || "post";

  const extOf = (url, fallback) => {
    try {
      const path = new URL(url, location.href).pathname;
      const m = path.match(/\.([a-z0-9]{2,5})(?:$|\?)/i);
      return m ? m[1].toLowerCase() : fallback;
    } catch {
      return fallback;
    }
  };

  const shortText = (t) => {
    const s = (t || "").replace(/\s+/g, " ").trim();
    if (!s) return "Metinsiz paylaşım";
    return s.length <= 22 ? s : s.slice(0, 20).trim() + "…";
  };

  // Like txt(), but PRESERVES line breaks (innerText reflects <br>/block breaks).
  // Used for the post body so the document keeps its paragraph/list structure.
  const richText = (el) => {
    if (!el) return "";
    let s = el.innerText != null ? el.innerText : el.textContent || "";
    s = s.replace(/\r\n?/g, "\n");
    s = s
      .split("\n")
      .map((l) => l.replace(/[ \t\u00a0]+/g, " ").replace(/\s+$/, ""))
      .join("\n");
    s = s.replace(/\n{3,}/g, "\n\n").trim();
    // drop a trailing "…more" / "…daha fazla" toggle artifact, if present
    s = s.replace(/\s*…\s*(more|daha fazla(?: göster)?)\s*$/i, "").trim();
    return s;
  };

  // ---------- media extraction ----------
  const normUrl = (u) => {
    try {
      const x = new URL(u, location.href);
      return x.origin + x.pathname;
    } catch {
      return u;
    }
  };

  function imgClass(img) {
    return ((img.className && img.className.baseVal) || img.className || "") + "";
  }

  // pull the best usable URL out of an <img>, including lazy-load attributes
  function imgUrl(img) {
    let src =
      img.currentSrc ||
      img.getAttribute("src") ||
      img.getAttribute("data-delayed-url") ||
      img.getAttribute("data-ghost-url") ||
      img.getAttribute("data-li-src") ||
      "";
    if ((!src || src.startsWith("data:")) && img.getAttribute("srcset")) {
      // take the last (largest) candidate from srcset
      const cand = img.getAttribute("srcset").split(",").pop();
      if (cand) src = cand.trim().split(/\s+/)[0];
    }
    return src || "";
  }

  function isContentImage(img) {
    if (img.closest(".update-components-actor, .feed-shared-actor")) return false; // avatar
    // document pages are handled by collectDocuments(), not as loose images
    if (
      img.closest(
        ".document-s-container, .feed-shared-document-v2, .update-components-document"
      )
    )
      return false;
    if (
      img.closest(
        ".social-details-social-counts, .social-action-bar, .feed-shared-social-action-bar, " +
          ".reactions-icon, .comments-comment-item, .update-components-header, " +
          ".artdeco-dropdown, .feed-shared-control-menu, .update-components-actor"
      )
    )
      return false;
    const cls = imgClass(img);
    if (
      /EntityPhoto|presence|reaction|emoji|actor|ghost-person|profile-photo|artdeco-entity-image--circle/i.test(
        cls
      )
    )
      return false;
    return true;
  }

  function collectImages(post) {
    // Prefer images that live inside real media containers; LinkedIn wraps the
    // post image inside a <button>/<a> lightbox trigger, so we must NOT skip
    // images just because they sit inside a button.
    const containerSel =
      ".update-components-image, .update-components-imagev2, .feed-shared-image, " +
      ".update-components-article__image-container, .feed-shared-article__image-container, " +
      ".update-components-linkedin-video__poster-image, .ivm-view-attr__img-wrapper, figure";
    let scope = [];
    post.querySelectorAll(containerSel).forEach((c) => {
      scope.push(...c.querySelectorAll("img"));
    });
    if (!scope.length) scope = [...post.querySelectorAll("img")];

    const out = [];
    const seen = new Set();
    scope.forEach((img) => {
      if (!isContentImage(img)) return;
      const src = imgUrl(img);
      if (!src || src.startsWith("data:") || !MEDIA_HOST.test(src)) return;
      // size guard: use the larger of natural / rendered; let unknown (lazy) pass
      const natural = img.naturalWidth || parseInt(img.getAttribute("width") || "0", 10) || 0;
      const rendered = img.getBoundingClientRect ? img.getBoundingClientRect().width : 0;
      const eff = Math.max(natural, rendered);
      if (eff && eff < 120) return; // tiny icons only
      const key = normUrl(src);
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ type: "image", url: src, thumbnail: src });
    });
    return out;
  }

  function pickFromDataSources(raw) {
    try {
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr) || !arr.length) return null;
      const mp4 = arr.filter((s) => s && s.src && /mp4/i.test(s.type || s.src));
      const pool = (mp4.length ? mp4 : arr).filter((s) => s && s.src);
      if (!pool.length) return null;
      pool.sort(
        (a, b) => Number(b["data-bitrate"] || 0) - Number(a["data-bitrate"] || 0)
      );
      return pool[0].src;
    } catch {
      return null;
    }
  }

  function posterFor(post, node) {
    const vp = post.querySelector("video[poster]");
    if (vp && vp.getAttribute("poster")) return vp.getAttribute("poster");
    const img =
      (node && node.querySelector && node.querySelector("img")) ||
      post.querySelector(".update-components-image img, img");
    return img ? img.currentSrc || img.src : null;
  }

  function collectVideos(post) {
    const out = [];
    const seen = new Set();
    // 1) native LinkedIn player exposes real mp4 urls in data-sources
    post.querySelectorAll("[data-sources]").forEach((node) => {
      const url = pickFromDataSources(node.getAttribute("data-sources"));
      if (url && !seen.has(url)) {
        seen.add(url);
        out.push({ type: "video", url, thumbnail: posterFor(post, node) });
      }
    });
    // 2) plain <video> / <source> with a real url
    if (!out.length) {
      post.querySelectorAll("video").forEach((v) => {
        const src =
          v.src || v.currentSrc || (v.querySelector("source[src]") || {}).src || "";
        if (src && !src.startsWith("blob:") && !seen.has(src)) {
          seen.add(src);
          out.push({ type: "video", url: src, thumbnail: v.getAttribute("poster") || null });
        }
      });
    }
    // 3) a video exists but only as a blob -> surface it as not-downloadable
    if (!out.length) {
      const v = post.querySelector("video");
      if (v) {
        out.push({
          type: "video",
          url: null,
          unsupported: true,
          thumbnail: v.getAttribute("poster") || null,
        });
      }
    }
    return out;
  }

  // LinkedIn native "document" posts (PDF/slide carousels). Pages render inside a
  // document viewer, so they're missed by the image collector. We surface a single
  // "document" item carrying any page images + direct/manifest URL hints we can see;
  // the panel turns these (plus network-sniffed pages) into a downloadable PDF.
  function docContainer(post) {
    return post.querySelector(
      ".document-s-container, .feed-shared-document-v2, .update-components-document, " +
        '[data-test-document-entity], iframe.document-s-container__iframe, iframe[src*="/document"]'
    );
  }
  function urlLike(s) {
    return s && /^https?:\/\//i.test(s) && MEDIA_HOST.test(s);
  }
  function collectDocuments(post) {
    const c = docContainer(post);
    if (!c) return [];
    const root = c.closest(
      ".document-s-container, .feed-shared-document-v2, .update-components-document"
    ) || c;

    // page images currently present in the DOM (usually the visible page(s))
    const pages = [];
    const seen = new Set();
    root.querySelectorAll("img").forEach((img) => {
      const src =
        img.currentSrc ||
        img.getAttribute("src") ||
        img.getAttribute("data-delayed-url") ||
        "";
      if (src && !src.startsWith("data:") && MEDIA_HOST.test(src)) {
        const k = normUrl(src);
        if (!seen.has(k)) {
          seen.add(k);
          pages.push(src);
        }
      }
    });

    // a direct document / manifest URL, if exposed (iframe src, anchor, data-*)
    let docUrl = null;
    const ifr = root.querySelector("iframe[src]");
    if (ifr && urlLike(ifr.getAttribute("src"))) docUrl = ifr.getAttribute("src");
    if (!docUrl) {
      const a = root.querySelector('a[href*=".pdf"], a[href*="/document"]');
      if (a && urlLike(a.getAttribute("href"))) docUrl = a.getAttribute("href");
    }
    if (!docUrl) {
      for (const attr of ["data-sources", "data-document-url", "data-native-document-url", "data-src"]) {
        const v = root.getAttribute && root.getAttribute(attr);
        if (v && urlLike(v)) {
          docUrl = v;
          break;
        }
      }
    }

    const titleEl = root.querySelector(
      ".document-s-container__title, .feed-shared-document-v2__title, [class*='document'][class*='title']"
    );
    const title = txt(titleEl) || txt(root.querySelector("[aria-label]")) || "Belge";
    const pageText = txt(root).match(/(\d+)\s*(pages?|sayfa)/i);
    const pageCount = pageText ? parseInt(pageText[1], 10) : pages.length || null;

    return [
      {
        type: "document",
        url: docUrl,
        pages,
        thumbnail: pages[0] || posterFor(post, root),
        title: title.slice(0, 120),
        pageCount,
      },
    ];
  }

  // ---------- post building ----------
  function actorEl(post) {
    return (
      post.querySelector('.update-components-actor__title span[aria-hidden="true"]') ||
      post.querySelector(".update-components-actor__title") ||
      post.querySelector(".update-components-actor__name") ||
      post.querySelector(".feed-shared-actor__name")
    );
  }

  function buildPost(post, index) {
    const media = [
      ...collectVideos(post),
      ...collectDocuments(post),
      ...collectImages(post),
    ];
    if (!media.length) return null;

    const author = dedupeName(txt(actorEl(post))) || "LinkedIn üyesi";
    const avatarEl = post.querySelector(
      ".update-components-actor__avatar img, img.update-components-actor__avatar-image, .feed-shared-actor__avatar img"
    );
    const authorAvatar = avatarEl ? avatarEl.currentSrc || avatarEl.src : null;

    const textEl =
      post.querySelector(".update-components-text") ||
      post.querySelector(".feed-shared-inline-show-more-text") ||
      post.querySelector(".update-components-update-v2__commentary") ||
      post.querySelector(".feed-shared-update-v2__description");
    const text = richText(textEl);

    const subtitleEl = post.querySelector(
      ".update-components-actor__description, .feed-shared-actor__description"
    );
    const authorSubtitle = txt(subtitleEl);

    const urn =
      post.getAttribute("data-urn") ||
      (post.querySelector("[data-urn]") || {}).getAttribute?.("data-urn") ||
      "";
    const shortId = (urn.replace(/[^a-z0-9]+/gi, "") || String(index)).slice(-10);
    const id = urn || "post-" + index;
    const slug = slugify(author);
    const permalink = permalinkFor(post, urn);

    media.forEach((m, i) => {
      if (m.type === "document") {
        m.filename =
          `LinkedIn-Medya/${slug}-${shortId}-${slugify(m.title) || "belge"}.pdf`;
        m.key = id + "::doc::" + i;
      } else if (m.url) {
        const ext = extOf(m.url, m.type === "video" ? "mp4" : "jpg");
        m.filename = `LinkedIn-Medya/${slug}-${shortId}-${i + 1}.${ext}`;
        m.key = m.url;
      } else {
        m.key = id + "::" + i;
      }
      m.index = i + 1;
    });

    return {
      id,
      author,
      authorAvatar,
      authorSubtitle,
      text,
      textShort: shortText(text),
      url: permalink,
      slug,
      shortId,
      media,
    };
  }

  function permalinkFor(post, urn) {
    const a = post.querySelector(
      'a.app-aware-link[href*="/feed/update/"], a[href*="/feed/update/"], a[href*="/posts/"]'
    );
    if (a && a.getAttribute("href")) {
      try {
        return new URL(a.getAttribute("href"), location.href).href.split("?")[0];
      } catch {
        /* fall through */
      }
    }
    if (/\/posts\/|\/feed\/update\//.test(location.pathname)) {
      return location.href.split("?")[0];
    }
    if (urn) return "https://www.linkedin.com/feed/update/" + encodeURIComponent(urn);
    return location.href.split("?")[0];
  }

  function postNodes() {
    let nodes = [...document.querySelectorAll("div.feed-shared-update-v2")];
    if (!nodes.length)
      nodes = [
        ...document.querySelectorAll(
          'div[data-urn^="urn:li:activity"], div[data-urn^="urn:li:ugcPost"]'
        ),
      ];
    if (!nodes.length) nodes = [...document.querySelectorAll("article")];
    // keep only the outermost containers (avoid nested duplicates)
    return nodes.filter((n) => !nodes.some((o) => o !== n && o.contains(n)));
  }

  function scanPairs() {
    const pairs = [];
    const seenIds = new Set();
    postNodes().forEach((node, i) => {
      try {
        const post = buildPost(node, i);
        if (post && !seenIds.has(post.id)) {
          seenIds.add(post.id);
          pairs.push({ el: node, post });
        }
      } catch (e) {
        /* ignore a single bad node */
      }
    });
    return pairs;
  }

  function scanAll() {
    return scanPairs().map((p) => p.post);
  }

  function getCurrent() {
    const pairs = scanPairs();
    if (!pairs.length) return null;
    const vh = window.innerHeight || document.documentElement.clientHeight;
    const center = vh / 2;
    let best = null;
    let bestDist = Infinity;
    pairs.forEach(({ el, post }) => {
      const r = el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > vh) return; // fully out of view
      const c = (r.top + r.bottom) / 2;
      const d = Math.abs(c - center);
      if (d < bestDist) {
        bestDist = d;
        best = post;
      }
    });
    return best || pairs[0].post;
  }

  // ---------- messaging (top frame = the feed) ----------
  function initFeedFrame() {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      try {
        if (msg && msg.type === "PING") {
          sendResponse({ ok: true });
        } else if (msg && msg.type === "GET_ALL") {
          sendResponse({ ok: true, posts: scanAll(), url: location.href });
        } else if (msg && msg.type === "GET_CURRENT") {
          sendResponse({ ok: true, post: getCurrent(), url: location.href });
        } else {
          sendResponse({ ok: false, error: "unknown" });
        }
      } catch (e) {
        sendResponse({ ok: false, error: String((e && e.message) || e) });
      }
      return true;
    });

    // notify open panels when the feed changes
    let debounce = null;
    const observer = new MutationObserver(() => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        try {
          chrome.runtime.sendMessage({ type: "CONTENT_UPDATED" }, () => {
            void chrome.runtime.lastError; // swallow "no receiver"
          });
        } catch (e) {
          /* panel not open */
        }
      }, 900);
    });
    try {
      observer.observe(document.body, { childList: true, subtree: true });
    } catch (e) {
      /* body not ready */
    }
  }

  // ---------- LinkedIn native-document viewer (runs inside the doc iframe) ----------
  // The carousel pre-loads every page's full-size image URL in data-src, and the
  // "Download document" control exposes the real PDF url. We can't read this from
  // the top frame (separate document), so this frame extracts it and ships it to
  // the background, where the panel picks it up to build/download the PDF.
  function initDocViewerFrame() {
    const clean = (u) => (u || "").replace(/&amp;/g, "&");
    const isDocFrame = () =>
      document.querySelector(
        ".native-document-container, .ssplayer-carousel, .ssplayer-presentation-player"
      );

    function extract() {
      if (!isDocFrame()) return;
      const slides = [
        ...document.querySelectorAll(
          ".ssplayer-carousel .carousel-slide, .carousel-track .carousel-slide"
        ),
      ];
      slides.sort(
        (a, b) =>
          (+a.getAttribute("data-ssplayer-slide-index") || 0) -
          (+b.getAttribute("data-ssplayer-slide-index") || 0)
      );
      const pages = [];
      const seen = new Set();
      slides.forEach((li) => {
        const img = li.querySelector("img");
        if (!img) return;
        // data-src holds the full-size (e.g. _800) page; src may be a thumbnail
        let u = clean(
          img.getAttribute("data-src") || img.currentSrc || img.getAttribute("src")
        );
        if (!u || !/licdn\.com|linkedin\.com/i.test(u)) return;
        const k = u.split("?")[0];
        if (!seen.has(k)) {
          seen.add(k);
          pages.push(u);
        }
      });

      let pdf = null;
      const dl = document.querySelector(
        ".ssplayer-virus-scan-container__download-button[href], " +
          "a[href*='feedshare-document-pdf'], a[href*='document-pdf'], a[href*='pdf-analyzed'], " +
          "a[download][href*='/document/']"
      );
      if (dl && dl.getAttribute("href")) pdf = clean(dl.getAttribute("href"));

      const title =
        (document.querySelector(".ssplayer-topbar-title-text") || {}).textContent || "";
      let pageCount = null;
      const lenEl = document.querySelector("[data-pagination-length]");
      if (lenEl) pageCount = parseInt(lenEl.textContent, 10) || null;
      if (!pageCount) {
        const d =
          (document.querySelector(".ssplayer-topbar-details") || {}).textContent || "";
        const m = d.match(/(\d+)\s*(pages?|sayfa)/i);
        if (m) pageCount = +m[1];
      }

      if (!pages.length && !pdf) return;
      try {
        chrome.runtime.sendMessage(
          {
            type: "RECORD_DOC_ASSETS",
            assets: { pages, pdf, title: (title || "").trim().slice(0, 120), pageCount },
          },
          () => void chrome.runtime.lastError
        );
      } catch (e) {
        /* background unavailable */
      }
    }

    extract();
    let t = null;
    try {
      new MutationObserver(() => {
        clearTimeout(t);
        t = setTimeout(extract, 500);
      }).observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) {
      /* ignore */
    }
    // the ssplayer populates data-src / the PDF link asynchronously
    [600, 1500, 3000, 5000].forEach((ms) => setTimeout(extract, ms));
  }

  if (window.top === window) {
    initFeedFrame();
  } else {
    initDocViewerFrame();
  }
})();
