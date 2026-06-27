// docx-export.js — builds a polished, branded Word document (.docx) for a
// LinkedIn post. Used by both the popup and the side panel. Runs fully
// client-side (JSZip). All text uses Arial. The document is branded with the
// miracozturk.com logo + site link and embeds the post's images.
(function () {
  const SITE = "https://miracozturk.com/";
  const SITE_LABEL = "miracozturk.com";
  const EMU = 9525; // EMU per pixel @96dpi
  const MAX_IMG_W = 600; // page content width in px
  const DOCX_MIME =
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  const NS_R =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

  // palette
  const INK = "0B1B2B"; // titles
  const BODY = "1F2933"; // body text
  const MUTED = "6B7A8D"; // secondary text
  const ACCENT = "0A66C2"; // links + accent rule
  const RULE = "E3E9F0"; // hairline divider

  /* ---------- xml helpers ---------- */
  const esc = (s) =>
    (s == null ? "" : String(s))
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  // Every run carries Arial explicitly (in addition to the document default),
  // so the whole document is Arial no matter the viewer.
  function rpr(o) {
    o = o || {};
    let s = '<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>';
    if (o.b) s += "<w:b/>";
    if (o.i) s += "<w:i/>";
    if (o.caps) s += "<w:caps/>";
    if (o.u) s += '<w:u w:val="single"/>';
    if (o.spacing) s += '<w:spacing w:val="' + o.spacing + '"/>'; // letter spacing (twips)
    if (o.sz) s += '<w:sz w:val="' + o.sz + '"/><w:szCs w:val="' + o.sz + '"/>';
    if (o.color) s += '<w:color w:val="' + o.color + '"/>';
    return "<w:rPr>" + s + "</w:rPr>";
  }
  const run = (text, o) =>
    "<w:r>" + rpr(o) + '<w:t xml:space="preserve">' + esc(text) + "</w:t></w:r>";
  const link = (rid, text, o) =>
    '<w:hyperlink r:id="' + rid + '">' + run(text, o) + "</w:hyperlink>";

  function para(inner, opts) {
    opts = opts || {};
    let ppr = "";
    if (opts.jc) ppr += '<w:jc w:val="' + opts.jc + '"/>';
    if (opts.shd)
      ppr += '<w:shd w:val="clear" w:color="auto" w:fill="' + opts.shd + '"/>';
    if (opts.borderBottom)
      ppr +=
        '<w:pBdr><w:bottom w:val="single" w:sz="' +
        (opts.bSz || 6) +
        '" w:space="' +
        (opts.bSpace == null ? 4 : opts.bSpace) +
        '" w:color="' +
        (opts.bColor || RULE) +
        '"/></w:pBdr>';
    else if (opts.borderTop)
      ppr +=
        '<w:pBdr><w:top w:val="single" w:sz="' +
        (opts.bSz || 6) +
        '" w:space="' +
        (opts.bSpace == null ? 4 : opts.bSpace) +
        '" w:color="' +
        (opts.bColor || RULE) +
        '"/></w:pBdr>';
    let sp = '<w:spacing w:before="' + (opts.before || 0) + '" w:after="' + (opts.after || 0) + '"';
    if (opts.line) sp += ' w:line="' + opts.line + '" w:lineRule="auto"';
    sp += "/>";
    ppr += sp;
    if (opts.ind)
      ppr +=
        '<w:ind w:left="' +
        opts.ind +
        '"' +
        (opts.hanging ? ' w:hanging="' + opts.hanging + '"' : "") +
        "/>";
    return "<w:p><w:pPr>" + ppr + "</w:pPr>" + (inner || "") + "</w:p>";
  }

  let docPrId = 1;
  function imageParagraph(rid, wPx, hPx, jc, opts) {
    const cx = Math.round(wPx * EMU);
    const cy = Math.round(hPx * EMU);
    const id = docPrId++;
    const drawing =
      "<w:r><w:drawing>" +
      '<wp:inline distT="0" distB="0" distL="0" distR="0">' +
      '<wp:extent cx="' + cx + '" cy="' + cy + '"/>' +
      '<wp:effectExtent l="0" t="0" r="0" b="0"/>' +
      '<wp:docPr id="' + id + '" name="Image' + id + '"/>' +
      '<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>' +
      '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
      "<pic:pic>" +
      '<pic:nvPicPr><pic:cNvPr id="' + id + '" name="Image' + id + '"/><pic:cNvPicPr/></pic:nvPicPr>' +
      '<pic:blipFill><a:blip r:embed="' + rid + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
      '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm>' +
      '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>' +
      "</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>";
    return para(drawing, Object.assign({ jc: jc || "left", before: 40, after: 40 }, opts || {}));
  }

  /* ---------- image fetch + normalize via canvas ---------- */
  function readBBox(ctx, w, h) {
    const data = ctx.getImageData(0, 0, w, h).data;
    let minX = w, minY = h, maxX = -1, maxY = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] > 16) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return { x: 0, y: 0, w, h };
    return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  }

  async function blobToPng(blob, maxW) {
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, maxW / bmp.width);
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d").drawImage(bmp, 0, 0, w, h);
    bmp.close && bmp.close();
    const out = await new Promise((res) => canvas.toBlob(res, "image/png"));
    const bytes = new Uint8Array(await out.arrayBuffer());
    return { bytes, w, h };
  }

  async function fetchImagePng(url) {
    const resp = await fetch(url, { credentials: "omit" });
    if (!resp.ok) throw new Error("img " + resp.status);
    return blobToPng(await resp.blob(), MAX_IMG_W);
  }

  // Trim the logo's transparent margins (removes the empty space to its left)
  // and flatten onto white so it sits flush and renders cleanly.
  async function logoPng() {
    const resp = await fetch(chrome.runtime.getURL("assets/logo.png"));
    const bmp = await createImageBitmap(await resp.blob());
    const tmp = document.createElement("canvas");
    tmp.width = bmp.width;
    tmp.height = bmp.height;
    const tctx = tmp.getContext("2d");
    tctx.drawImage(bmp, 0, 0);
    const bb = readBBox(tctx, bmp.width, bmp.height);
    const canvas = document.createElement("canvas");
    canvas.width = bb.w;
    canvas.height = bb.h;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, bb.w, bb.h);
    ctx.drawImage(tmp, bb.x, bb.y, bb.w, bb.h, 0, 0, bb.w, bb.h);
    bmp.close && bmp.close();
    const out = await new Promise((res) => canvas.toBlob(res, "image/png"));
    return { bytes: new Uint8Array(await out.arrayBuffer()), w: bb.w, h: bb.h };
  }

  /* ---------- zip parts ---------- */
  function contentTypesXml() {
    return (
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Default Extension="png" ContentType="image/png"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
      "</Types>"
    );
  }
  function rootRelsXml() {
    return (
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="' + NS_R + '/officeDocument" Target="word/document.xml"/>' +
      "</Relationships>"
    );
  }
  function docRelsXml(rels) {
    return (
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rIdStyles" Type="' + NS_R + '/styles" Target="styles.xml"/>' +
      rels.join("") +
      "</Relationships>"
    );
  }
  // Arial as the document default font + comfortable default line spacing.
  function stylesXml() {
    return (
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      "<w:docDefaults>" +
      "<w:rPrDefault><w:rPr>" +
      '<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial" w:eastAsia="Arial"/>' +
      '<w:sz w:val="22"/><w:szCs w:val="22"/><w:color w:val="' + BODY + '"/>' +
      "</w:rPr></w:rPrDefault>" +
      '<w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault>' +
      "</w:docDefaults>" +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
      "</w:styles>"
    );
  }
  function documentXml(body) {
    return (
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"' +
      ' xmlns:r="' + NS_R + '"' +
      ' xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"' +
      ' xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"' +
      ' xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
      "<w:body>" + body +
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
      '<w:pgMar w:top="1418" w:right="1418" w:bottom="1418" w:left="1418" w:header="708" w:footer="708" w:gutter="0"/>' +
      "</w:sectPr></w:body></w:document>"
    );
  }

  function slugify(s) {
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

  // Format the post body for readability: the first line becomes a lead,
  // "1." / "2)" lines become bold sub-headings, "-"/"•"/"*" lines become
  // bulleted list items, and blank lines add breathing room.
  function renderBody(text) {
    let out = "";
    const lines = (text || "").split(/\n/);
    let prevBlank = false;
    let seen = false;
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) {
        prevBlank = true;
        continue;
      }
      const numbered = /^(\d+)[.)]\s+/.test(line);
      const bullet = /^[-–—•*▪◦‣·]\s+/.test(line);
      if (!seen && !numbered && !bullet) {
        out += para(run(line, { b: true, sz: 25, color: INK }), { after: 150, line: 276 });
        seen = true;
        prevBlank = false;
        continue;
      }
      seen = true;
      const extra = prevBlank ? 70 : 0;
      prevBlank = false;
      if (numbered) {
        out += para(run(line, { b: true, sz: 23, color: INK }), {
          before: 170,
          after: 50,
          line: 276,
        });
      } else if (bullet) {
        const t = line.replace(/^[-–—•*▪◦‣·]\s+/, "");
        out += para(run("•  " + t, { sz: 22, color: BODY }), {
          after: 60,
          line: 276,
          ind: 360,
          hanging: 240,
        });
      } else {
        out += para(run(line, { sz: 22, color: BODY }), { after: 120 + extra, line: 288 });
      }
    }
    return out;
  }

  async function postToDocx(post) {
    if (!window.JSZip) throw new Error("JSZip yüklü değil");
    docPrId = 1;

    const zip = new JSZip();
    const rels = [];
    const media = [];
    let imgRid = 0;
    let body = "";

    // --- brand logo (trimmed, flush-left) ---
    try {
      const logo = await logoPng();
      const name = "image1.png";
      media.push({ name, bytes: logo.bytes });
      const rid = "rIdImg1";
      rels.push('<Relationship Id="' + rid + '" Type="' + NS_R + '/image" Target="media/' + name + '"/>');
      imgRid = 1;
      const dispW = Math.min(logo.w, 156);
      const dispH = (logo.h * dispW) / logo.w;
      body += imageParagraph(rid, dispW, dispH, "left", { before: 0, after: 30 });
    } catch (e) {
      /* logo optional */
    }

    // --- site link ---
    rels.push(
      '<Relationship Id="rIdSite" Type="' + NS_R + '/hyperlink" Target="' + esc(SITE) + '" TargetMode="External"/>'
    );
    body += para(link("rIdSite", SITE_LABEL, { color: ACCENT, sz: 18 }), { after: 60 });

    // --- accent rule under the masthead ---
    body += para("", { borderBottom: true, bColor: ACCENT, bSz: 22, bSpace: 1, after: 240 });

    // --- title (author), without the "• 2nd" connection-degree suffix ---
    const authorName = (post.author || "LinkedIn üyesi")
      .replace(/\s*•\s*(1st|2nd|3rd|3rd\+|you|following)\b.*$/i, "")
      .trim();
    body += para(run(authorName, { b: true, sz: 40, color: INK }), {
      after: post.authorSubtitle ? 20 : 40,
    });

    // --- meta (role + date) ---
    if (post.authorSubtitle) {
      body += para(run(post.authorSubtitle, { sz: 20, color: MUTED }), { after: 20 });
    }
    const dateStr = new Date().toLocaleDateString("tr-TR", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
    body += para(run("LinkedIn paylaşımı · " + dateStr, { sz: 18, color: MUTED }), { after: 240 });

    // --- post text (readable formatting) ---
    const text = (post.text || "").trim();
    if (text) {
      body += renderBody(text);
    } else {
      body += para(run("(Metin yok)", { i: true, color: MUTED, sz: 20 }), { after: 140 });
    }

    // --- images ---
    const images = (post.media || []).filter((m) => m.type === "image" && m.url);
    const fetched = [];
    for (const m of images) {
      try {
        fetched.push(await fetchImagePng(m.url));
      } catch (e) {
        /* skip broken image */
      }
    }
    if (fetched.length) {
      body += para(
        run("GÖRSELLER", { b: true, caps: true, sz: 16, color: MUTED, spacing: 30 }),
        { before: 200, after: 120 }
      );
      fetched.forEach((img, i) => {
        imgRid += 1;
        const name = "image" + imgRid + ".png";
        const rid = "rIdImg" + imgRid;
        media.push({ name, bytes: img.bytes });
        rels.push('<Relationship Id="' + rid + '" Type="' + NS_R + '/image" Target="media/' + name + '"/>');
        body += imageParagraph(rid, img.w, img.h, "center", { before: 60, after: 50 });
        body += para(run("Görsel " + (i + 1), { i: true, sz: 17, color: MUTED }), {
          jc: "center",
          after: 180,
        });
      });
    }

    // --- video / document notes ---
    if ((post.media || []).some((m) => m.type === "video")) {
      body += para(
        run("Not: Bu paylaşımdaki video(lar) Word belgesine gömülemez.", {
          i: true,
          color: MUTED,
          sz: 18,
        }),
        { after: 140 }
      );
    }
    if ((post.media || []).some((m) => m.type === "document")) {
      body += para(
        run("Not: Bu paylaşımda bir belge (PDF) bulunuyor; panelden PDF olarak indirebilirsiniz.", {
          i: true,
          color: MUTED,
          sz: 18,
        }),
        { after: 140 }
      );
    }

    // --- footer: source + brand note ---
    const src = post.url || "";
    if (src) {
      rels.push(
        '<Relationship Id="rIdSrc" Type="' + NS_R + '/hyperlink" Target="' + esc(src) + '" TargetMode="External"/>'
      );
      body += para(
        run("Kaynak: ", { sz: 18, color: MUTED }) +
          link("rIdSrc", src, { color: ACCENT, sz: 18 }),
        { borderTop: true, bColor: RULE, bSpace: 8, before: 260, after: 60 }
      );
    }
    body += para(
      run("Bu belge ", { sz: 17, color: MUTED }) +
        run(SITE_LABEL, { sz: 17, b: true, color: MUTED }) +
        run(" için oluşturulmuştur.", { sz: 17, color: MUTED }),
      { after: 0 }
    );

    // --- assemble ---
    zip.file("[Content_Types].xml", contentTypesXml());
    zip.folder("_rels").file(".rels", rootRelsXml());
    const word = zip.folder("word");
    word.file("document.xml", documentXml(body));
    word.file("styles.xml", stylesXml());
    word.folder("_rels").file("document.xml.rels", docRelsXml(rels));
    const mediaFolder = word.folder("media");
    media.forEach((m) => mediaFolder.file(m.name, m.bytes));

    const blob = await zip.generateAsync({ type: "blob", mimeType: DOCX_MIME });
    const filename =
      "LinkedIn-Medya/" + slugify(post.author) + "-" + (post.shortId || "post") + ".docx";

    const url = URL.createObjectURL(blob);
    let downloadId;
    try {
      downloadId = await chrome.downloads.download({ url, filename, saveAs: false });
    } catch (e) {
      URL.revokeObjectURL(url);
      throw e;
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);

    const firstThumb =
      (images[0] && images[0].thumbnail) ||
      ((post.media || [])[0] && post.media[0].thumbnail) ||
      "";
    try {
      chrome.runtime.sendMessage({
        type: "RECORD_DOWNLOAD",
        entry: {
          key: "docx::" + (post.id || post.url || filename),
          url: src,
          filename,
          author: post.author,
          textShort: post.textShort,
          thumbnail: firstThumb,
          mediaType: "document",
          downloadId,
          status: "in_progress",
        },
      });
    } catch (e) {
      /* history best-effort */
    }

    return { ok: true, filename, images: fetched.length };
  }

  window.LMDExport = { postToDocx };
})();
