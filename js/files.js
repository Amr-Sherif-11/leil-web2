/* ليل — قراءة الملفات: PDF / صور / txt / docx — كل الحساب في المتصفح، مفيش رفع لأي سيرفر */
window.LeilFiles = (function () {
  'use strict';

  var MAXTXT = 320000;      /* أقصى نص بنحتفظ بيه من ملف واحد */
  var CHUNK = 1300;         /* حجم الجزء */
  var OVER = 180;           /* تداخل بين الأجزاء */

  /* ---------- نصوص عربية: تبسيط + تقطيع ---------- */
  function norm(s) {
    return String(s == null ? '' : s)
      .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
      .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
      .replace(/\u0649/g, '\u064A')
      .replace(/\u0629/g, '\u0647')
      .toLowerCase();
  }
  function tokens(s) {
    var t = norm(s).split(/[^\p{L}\p{N}]+/u);
    var out = [];
    for (var i = 0; i < t.length; i++) if (t[i] && t[i].length > 1) out.push(t[i]);
    return out;
  }

  function fmtSize(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' بايت';
    if (n < 1048576) return Math.round(n / 1024) + ' كيلو';
    return (n / 1048576).toFixed(1) + ' ميجا';
  }

  /* ---------- أدوات قراءة ---------- */
  function readArrayBuffer(file) {
    return new Promise(function (res, rej) {
      var fr = new FileReader();
      fr.onload = function () { res(fr.result); };
      fr.onerror = function () { rej(new Error('مش قادر أقرأ الملف')); };
      fr.readAsArrayBuffer(file);
    });
  }
  function readText(file) {
    return new Promise(function (res, rej) {
      var fr = new FileReader();
      fr.onload = function () { res(String(fr.result || '')); };
      fr.onerror = function () { rej(new Error('مش قادر أقرأ الملف')); };
      fr.readAsText(file, 'utf-8');
    });
  }
  function readDataURL(file) {
    return new Promise(function (res, rej) {
      var fr = new FileReader();
      fr.onload = function () { res(String(fr.result || '')); };
      fr.onerror = function () { rej(new Error('مش قادر أقرأ الصورة')); };
      fr.readAsDataURL(file);
    });
  }

  /* ---------- PDF (pdf.js من CDN — بيتحمّل مرة واحدة) ---------- */
  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (loadPdfJs._p) return loadPdfJs._p;
    loadPdfJs._p = new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = 'vendor/pdf.min.js';
      s.onload = function () {
        var L = window.pdfjsLib;
        if (!L) { rej(new Error('قارئ PDF مش متاح')); return; }
        try { L.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js'; } catch (e) {}
        res(L);
      };
      s.onerror = function () { rej(new Error('مش قادر أحمّل قارئ PDF — محتاج نت أول مرة')); };
      document.head.appendChild(s);
    });
    return loadPdfJs._p;
  }

  async function readPdf(file) {
    var L = await loadPdfJs();
    var buf = await readArrayBuffer(file);
    var doc = await L.getDocument({ data: buf }).promise;
    var pages = [];
    var total = 0;
    for (var p = 1; p <= doc.numPages; p++) {
      var page = await doc.getPage(p);
      var tc = await page.getTextContent();
      var line = '';
      var last = null;
      for (var i = 0; i < tc.items.length; i++) {
        var it = tc.items[i];
        if (last && it.transform && last.transform && Math.abs(it.transform[5] - last.transform[5]) > 3) line += '\n';
        line += it.str;
        if (it.hasEOL) line += '\n';
        last = it;
      }
      pages.push('— صفحة ' + p + ' —\n' + line.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim());
      total += line.length;
      if (total > MAXTXT) { pages.push('… (الملف أطول من كده — قريت أول ' + p + ' صفحة)'); break; }
    }
    return { text: pages.join('\n\n'), pages: doc.numPages };
  }

  /* ---------- DOCX (zip → word/document.xml، من غير أي مكتبة) ---------- */
  async function zipEntry(buf, wanted) {
    var dv = new DataView(buf), u8 = new Uint8Array(buf), i;
    var eocd = -1;
    for (i = u8.length - 22; i >= Math.max(0, u8.length - 66000); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('الملف مش docx سليم');
    var count = dv.getUint16(eocd + 10, true), off = dv.getUint32(eocd + 16, true);
    for (var k = 0; k < count; k++) {
      if (dv.getUint32(off, true) !== 0x02014b50) break;
      var nameLen = dv.getUint16(off + 28, true), extraLen = dv.getUint16(off + 30, true), cmtLen = dv.getUint16(off + 32, true);
      var csize = dv.getUint32(off + 20, true), lho = dv.getUint32(off + 42, true);
      var nm = new TextDecoder().decode(u8.subarray(off + 46, off + 46 + nameLen));
      if (nm === wanted) {
        var lNameLen = dv.getUint16(lho + 26, true), lExtra = dv.getUint16(lho + 28, true);
        var start = lho + 30 + lNameLen + lExtra;
        var data = u8.subarray(start, start + csize);
        var method = dv.getUint16(lho + 8, true);
        if (method === 0) return new TextDecoder().decode(data);
        if (typeof DecompressionStream === 'undefined') throw new Error('المتصفح ده مش قادر يفك ضغط docx');
        var stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return await new Response(stream).text();
      }
      off += 46 + nameLen + extraLen + cmtLen;
    }
    throw new Error('مش لاقي نص جوه الملف');
  }

  async function readDocx(file) {
    var buf = await readArrayBuffer(file);
    var xml = await zipEntry(buf, 'word/document.xml');
    var txt = xml
      .replace(/<w:tab[^>]*\/>/g, '\t')
      .replace(/<w:br[^>]*\/>/g, '\n')
      .replace(/<\/w:p>/g, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (!txt) throw new Error('الملف فاضي أو فيه صور بس');
    return { text: txt.slice(0, MAXTXT), pages: 0 };
  }

  /* ---------- استخراج ---------- */
  async function extract(file) {
    var name = file.name || 'ملف';
    var size = file.size || 0;
    var type = file.type || '';
    var ext = (name.split('.').pop() || '').toLowerCase();

    if (/^image\//.test(type) || ['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic'].indexOf(ext) >= 0) {
      var url = await readDataURL(file);
      var m = /^data:([^;]+);base64,(.*)$/.exec(url) || [];
      return { name: name, size: size, kind: 'image', mime: m[1] || type || 'image/jpeg', b64: m[2] || '', text: '', pages: 0 };
    }
    if (ext === 'pdf' || type === 'application/pdf') {
      var r = await readPdf(file);
      return { name: name, size: size, kind: 'pdf', mime: 'application/pdf', text: r.text, pages: r.pages };
    }
    if (ext === 'docx' || type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
      var d = await readDocx(file);
      return { name: name, size: size, kind: 'docx', mime: type, text: d.text, pages: 0 };
    }
    if (ext === 'doc') throw new Error('صيغة doc القديمة مش مدعومة — حوّلها docx أو PDF');
    if (['txt', 'md', 'csv', 'json', 'srt', 'log', 'html', 'htm', 'xml', 'js', 'py', 'c', 'cpp', 'java'].indexOf(ext) >= 0 || /^text\//.test(type)) {
      var t = await readText(file);
      if (ext === 'html' || ext === 'htm') t = t.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s{2,}/g, ' ');
      return { name: name, size: size, kind: 'text', mime: type || 'text/plain', text: t.slice(0, MAXTXT), pages: 0 };
    }
    throw new Error('صيغة الملف دي مش مدعومة (' + (ext || type || '؟') + ') — المدعوم: PDF، صور، txt، docx');
  }

  /* ---------- تقطيع واختيار الجزء المفيد ---------- */
  function chunkText(text) {
    var s = String(text || '').replace(/\r/g, '');
    var out = [];
    if (s.length <= CHUNK) { if (s.trim()) out.push({ i: 0, text: s.trim() }); return out; }
    var pos = 0, i = 0;
    while (pos < s.length) {
      var end = Math.min(s.length, pos + CHUNK);
      if (end < s.length) {
        var cut = s.lastIndexOf('\n', end);
        if (cut > pos + CHUNK * 0.5) end = cut;
      }
      out.push({ i: i++, text: s.slice(pos, end).trim() });
      pos = end - OVER;
      if (pos < 0) pos = 0;
      if (end >= s.length) break;
    }
    return out;
  }

  function pickChunks(chunks, query, budget) {
    if (!chunks.length) return [];
    var q = tokens(query);
    var budgetChars = budget || 7000;
    if (!q.length) {
      var pick = [], used = 0;
      for (var j = 0; j < chunks.length; j++) { if (used + chunks[j].text.length > budgetChars) break; pick.push(chunks[j]); used += chunks[j].text.length; }
      return pick.length ? pick : [chunks[0]];
    }
    var ctoks = chunks.map(function (c) { return tokens(c.text); });
    var N = chunks.length, df = {};
    q.forEach(function (t) { df[t] = ctoks.reduce(function (n, tk) { return n + (tk.indexOf(t) >= 0 ? 1 : 0); }, 0); });
    var avg = ctoks.reduce(function (s, t) { return s + t.length; }, 0) / N || 1;
    var scored = chunks.map(function (c, idx) {
      var tk = ctoks[idx], tf = {}, s = 0;
      tk.forEach(function (t) { tf[t] = (tf[t] || 0) + 1; });
      q.forEach(function (t) {
        var f = tf[t] || 0;
        if (!f) return;
        var idf = Math.log(1 + (N - df[t] + 0.5) / (df[t] + 0.5));
        s += idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * tk.length / avg));
      });
      return { i: idx, s: s };
    }).sort(function (a, b) { return b.s - a.s; });
    var chosen = [], used2 = 0;
    for (var k = 0; k < scored.length; k++) {
      if (scored[k].s <= 0) break;
      var ch = chunks[scored[k].i];
      if (used2 + ch.text.length > budgetChars) continue;
      chosen.push(ch); used2 += ch.text.length;
      if (used2 >= budgetChars * 0.92) break;
    }
    if (!chosen.length) chosen.push(chunks[0]);
    return chosen.sort(function (a, b) { return a.i - b.i; });
  }

  /* ---------- بناء سياق المستندات ---------- */
  /* رقم الصفحة من مكان المقطع جوه نص PDF (العلامات بتتحط وقت القراءة) */
  function pageAt(text, pos) {
    var head = String(text || '').slice(0, pos);
    var re = /—\s*صفحة\s*(\d+)\s*—/g, m = null, last = 0;
    while ((m = re.exec(head))) last = parseInt(m[1], 10);
    return last;
  }

  function buildContext(docs, question, budget) {
    var texts = docs.filter(function (d) { return d && d.text; });
    if (!texts.length) return { text: '', used: [] };
    var per = Math.max(1800, Math.floor((budget || 7000) / texts.length));
    var parts = [], used = [];
    texts.forEach(function (d) {
      var chunks = chunkText(d.text);
      var picked = pickChunks(chunks, question, per);
      /* مكان كل مقطع في النص الأصلي عشان نعرف صفحته */
      var cursor = 0, starts = chunks.map(function (c) { var i = d.text.indexOf(c.text.slice(0, 60), cursor); if (i < 0) i = cursor; cursor = i + c.text.length; return i; });
      var pages = [];
      var body = picked.map(function (c) {
        var found = [], re = /—\s*صفحة\s*(\d+)\s*—/g, mm;
        while ((mm = re.exec(String(c.text || '')))) { var n2 = parseInt(mm[1], 10); if (found.indexOf(n2) < 0) found.push(n2); }
        var pg = 0;
        if (d.pages) {
          if (found.length) { pg = found[0]; found.forEach(function (n3) { if (pages.indexOf(n3) < 0) pages.push(n3); }); }
          else { pg = pageAt(d.text, starts[c.i] || 0); if (pg && pages.indexOf(pg) < 0) pages.push(pg); }
        }
        return (pg ? '[صفحة ' + pg + '] ' : '') + c.text;
      }).join('\n…\n');
      parts.push('### المستند: ' + d.name + (d.pages ? ' (' + d.pages + ' صفحة)' : '') +
        '\n(جزء ' + (picked.length) + ' من ' + chunks.length + ' من الملف)' + (pages.length ? '\nصفحات: ' + pages.join('، ') : '') + '\n' + body);
      used.push({ name: d.name, pages: pages, chunks: picked.length, total: chunks.length });
    });
    return { text: parts.join('\n\n'), used: used };
  }

  function imagesFor(docs) {
    return docs.filter(function (d) { return d && d.kind === 'image' && d.b64; })
      .map(function (d) { return { mime: d.mime, data: d.b64, name: d.name }; });
  }

  return {
    extract: extract, chunkText: chunkText, pickChunks: pickChunks,
    buildContext: buildContext, imagesFor: imagesFor, fmtSize: fmtSize, tokens: tokens, norm: norm
  };
})();
