// pdf-build.js — minimal client-side PDF writer.
// Builds a one-image-per-page PDF from JPEG page images (DCTDecode), so LinkedIn
// "document" posts (PDF carousels) can be reassembled into a downloadable .pdf.
// Exposes window.LMDPdf.imagesToPdf([{bytes, w, h}, ...]) -> Uint8Array.
(function () {
  function latin1(s) {
    const a = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 0xff;
    return a;
  }

  function imagesToPdf(pages) {
    if (!pages || !pages.length) throw new Error("sayfa yok");

    const chunks = [];
    let len = 0;
    const push = (u8) => {
      chunks.push(u8);
      len += u8.length;
    };
    const put = (s) => push(latin1(s));

    // object numbering: 1=Catalog, 2=Pages, then per page {image, content, page}
    const perPage = [];
    let next = 3;
    const pageObjNums = [];
    for (let i = 0; i < pages.length; i++) {
      const img = next++;
      const content = next++;
      const page = next++;
      perPage.push({ img, content, page });
      pageObjNums.push(page);
    }
    const totalObjs = next - 1;
    const offsetOf = {};

    put("%PDF-1.4\n%\xff\xff\xff\xff\n");
    const begin = (n) => {
      offsetOf[n] = len;
      put(n + " 0 obj\n");
    };
    const end = () => put("endobj\n");

    // Catalog + Pages
    begin(1);
    put("<< /Type /Catalog /Pages 2 0 R >>\n");
    end();
    begin(2);
    put(
      "<< /Type /Pages /Count " +
        pages.length +
        " /Kids [" +
        pageObjNums.map((n) => n + " 0 R").join(" ") +
        "] >>\n"
    );
    end();

    const PW = 595.28; // A4 width in pt; height scales to the image aspect
    pages.forEach((pg, i) => {
      const { img, content, page } = perPage[i];
      const w = pg.w;
      const h = pg.h;
      const pw = PW;
      const ph = +(PW * (h / w)).toFixed(2);

      // image XObject (JPEG -> DCTDecode)
      begin(img);
      put(
        "<< /Type /XObject /Subtype /Image /Width " +
          w +
          " /Height " +
          h +
          " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " +
          pg.bytes.length +
          " >>\nstream\n"
      );
      push(pg.bytes);
      put("\nendstream\n");
      end();

      // content stream draws the image to fill the page
      const cs = "q " + pw.toFixed(2) + " 0 0 " + ph + " 0 0 cm /Im0 Do Q\n";
      begin(content);
      put("<< /Length " + cs.length + " >>\nstream\n" + cs + "endstream\n");
      end();

      // page
      begin(page);
      put(
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " +
          pw.toFixed(2) +
          " " +
          ph +
          "] /Resources << /XObject << /Im0 " +
          img +
          " 0 R >> >> /Contents " +
          content +
          " 0 R >>\n"
      );
      end();
    });

    // xref
    const xrefStart = len;
    const count = totalObjs + 1; // include free object 0
    put("xref\n0 " + count + "\n");
    put("0000000000 65535 f \n");
    for (let n = 1; n <= totalObjs; n++) {
      put(String(offsetOf[n] || 0).padStart(10, "0") + " 00000 n \n");
    }
    put(
      "trailer\n<< /Size " +
        count +
        " /Root 1 0 R >>\nstartxref\n" +
        xrefStart +
        "\n%%EOF"
    );

    const out = new Uint8Array(len);
    let o = 0;
    for (const c of chunks) {
      out.set(c, o);
      o += c.length;
    }
    return out;
  }

  window.LMDPdf = { imagesToPdf };
})();
