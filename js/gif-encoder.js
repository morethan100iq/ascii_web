/* ============================================================
   gif-encoder.js — самодостаточный GIF89a (без библиотек, без CDN)

   Общая палитра на весь ролик строится median cut по гистограмме
   5:5:5 всех кадров, затем LUT 32³ → индекс палитры и LZW.
   Этого достаточно, чтобы тёмные полутона «Тьмы» не превратились
   в ступени uniform-квантования.
   ============================================================ */
(function (global) {
  'use strict';
  const A = global.ASCII || (global.ASCII = {});

  /* ── поток битов для LZW ────────────────────────────────── */
  function BitWriter() { this.bytes = []; this.acc = 0; this.bits = 0; }
  BitWriter.prototype.write = function (code, size) {
    this.acc |= code << this.bits;
    this.bits += size;
    while (this.bits >= 8) {
      this.bytes.push(this.acc & 255);
      this.acc >>>= 8;
      this.bits -= 8;
    }
  };
  BitWriter.prototype.end = function () {
    if (this.bits > 0) this.bytes.push(this.acc & 255);
    const out = this.bytes;
    this.bytes = []; this.acc = 0; this.bits = 0;
    return out;
  };

  /* GIF LZW: таблица декодера отстаёт ровно на один код, поэтому
     размер кода растёт при next === 2^codeSize + 1, а не при 2^codeSize.
     Проверено попиксельным сравнением с исходным кадром. */
  function lzw(indices, minCodeSize) {
    const clear = 1 << minCodeSize;
    const eoi = clear + 1;
    const w = new BitWriter();
    let codeSize = minCodeSize + 1;
    let next = eoi + 1;
    let dict = new Map();
    w.write(clear, codeSize);

    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const key = prefix * 256 + k;
      const found = dict.get(key);
      if (found !== undefined) { prefix = found; continue; }

      w.write(prefix, codeSize);
      if (next < 4096) {
        dict.set(key, next++);
        /* GIF-декодер отстаёт ровно на один код: размер увеличиваем,
           когда следующий свободный код перешагнул 2^codeSize */
        if (next === (1 << codeSize) + 1 && codeSize < 12) codeSize++;
      } else {
        w.write(clear, codeSize);
        dict = new Map();
        codeSize = minCodeSize + 1;
        next = eoi + 1;
      }
      prefix = k;
    }
    w.write(prefix, codeSize);
    w.write(eoi, codeSize);
    return w.end();
  }

  function subBlocks(bytes) {
    const out = [];
    for (let i = 0; i < bytes.length; i += 255) {
      const n = Math.min(255, bytes.length - i);
      out.push(n);
      for (let j = 0; j < n; j++) out.push(bytes[i + j]);
    }
    out.push(0);
    return out;
  }

  /* ── палитра: median cut по 15-битной гистограмме ───────── */
  function channelOf(b) {
    let rmin = 255, rmax = 0, gmin = 255, gmax = 0, bmin = 255, bmax = 0;
    for (const e of b) {
      if (e.r < rmin) rmin = e.r; if (e.r > rmax) rmax = e.r;
      if (e.g < gmin) gmin = e.g; if (e.g > gmax) gmax = e.g;
      if (e.b < bmin) bmin = e.b; if (e.b > bmax) bmax = e.b;
    }
    const r = rmax - rmin, g = gmax - gmin, c = bmax - bmin;
    return r >= g && r >= c ? { range: r, ch: 'r' } : (g >= c ? { range: g, ch: 'g' } : { range: c, ch: 'b' });
  }

  function buildPalette(hist) {
    const entries = [];
    for (let k = 0; k < 32768; k++) {
      const n = hist[k];
      if (!n) continue;
      entries.push({
        r: ((k >> 10) & 31) * 8 + 4,
        g: ((k >> 5) & 31) * 8 + 4,
        b: (k & 31) * 8 + 4,
        n: n
      });
    }
    if (!entries.length) entries.push({ r: 0, g: 0, b: 0, n: 1 });

    let blocks = [entries];
    if (entries.length > 256) {
      while (blocks.length < 256) {
        let bi = -1, best = -1, bestCh = 'r';
        for (let i = 0; i < blocks.length; i++) {
          const b = blocks[i];
          if (b.length < 2) continue;
          const c = channelOf(b);
          let total = 0;
          for (const e of b) total += e.n;
          const score = (c.range + 1) * Math.sqrt(total);
          if (score > best) { best = score; bi = i; bestCh = c.ch; }
        }
        if (bi < 0) break;
        const b = blocks[bi];
        b.sort((x, y) => x[bestCh] - y[bestCh]);
        let total = 0;
        for (const e of b) total += e.n;
        let acc = 0, cut = 1;
        for (; cut < b.length - 1; cut++) {
          acc += b[cut - 1].n;
          if (acc >= total / 2) break;
        }
        blocks.splice(bi, 1, b.slice(0, cut), b.slice(cut));
      }
    }

    const pal = blocks.map((b) => {
      let r = 0, g = 0, bl = 0, n = 0;
      for (const e of b) { r += e.r * e.n; g += e.g * e.n; bl += e.b * e.n; n += e.n; }
      return n ? [Math.round(r / n), Math.round(g / n), Math.round(bl / n)] : [0, 0, 0];
    }).slice(0, 256);

    const last = pal[pal.length - 1] || [0, 0, 0];
    while (pal.length < 256) pal.push(last.slice());
    return pal;
  }

  function buildLut(pal) {
    const lut = new Uint8Array(32768);
    for (let k = 0; k < 32768; k++) {
      const r = ((k >> 10) & 31) * 8 + 4;
      const g = ((k >> 5) & 31) * 8 + 4;
      const b = (k & 31) * 8 + 4;
      let best = 0, bd = Infinity;
      for (let i = 0; i < 256; i++) {
        const dr = r - pal[i][0], dg = g - pal[i][1], db = b - pal[i][2];
        const d = dr * dr * 0.30 + dg * dg * 0.59 + db * db * 0.11;
        if (d < bd) { bd = d; best = i; }
      }
      lut[k] = best;
    }
    return lut;
  }

  const u16 = (a, v) => { a.push(v & 255, (v >> 8) & 255); };
  const str = (a, s) => { for (let i = 0; i < s.length; i++) a.push(s.charCodeAt(i)); };

  class GifEncoder {
    constructor(w, h, opts) {
      opts = opts || {};
      this.w = Math.max(1, w | 0);
      this.h = Math.max(1, h | 0);
      this.delay = Math.max(2, Math.round(opts.delay || 8)); // сотые доли секунды
      this.loop = opts.loop == null ? 0 : opts.loop;
      this.frames = [];
      this.hist = new Uint32Array(32768);
    }

    /* imageData: {data: Uint8ClampedArray RGBA} */
    addFrame(imageData) {
      const d = imageData.data, n = this.w * this.h;
      const keys = new Uint16Array(n);
      for (let i = 0, j = 0; i < n; i++, j += 4) {
        const k = ((d[j] >> 3) << 10) | ((d[j + 1] >> 3) << 5) | (d[j + 2] >> 3);
        keys[i] = k;
        this.hist[k]++;
      }
      this.frames.push(keys);
    }

    get length() { return this.frames.length; }

    finish() {
      if (!this.frames.length) return null;
      const pal = buildPalette(this.hist);
      const lut = buildLut(pal);
      const a = [];

      str(a, 'GIF89a');
      u16(a, this.w); u16(a, this.h);
      a.push(0xF7, 0, 0);                         // GCT 256 цветов, фон 0
      for (let i = 0; i < 256; i++) a.push(pal[i][0], pal[i][1], pal[i][2]);

      // NETSCAPE2.0 — зацикливание
      a.push(0x21, 0xFF, 0x0B);
      str(a, 'NETSCAPE2.0');
      a.push(0x03, 0x01);
      u16(a, this.loop);
      a.push(0x00);

      for (const keys of this.frames) {
        a.push(0x21, 0xF9, 0x04, 0x00);           // GCE: без прозрачности
        u16(a, this.delay);
        a.push(0x00, 0x00);
        a.push(0x2C);                             // Image Descriptor
        u16(a, 0); u16(a, 0); u16(a, this.w); u16(a, this.h);
        a.push(0x00);
        a.push(8);                                // LZW min code size
        const idx = new Uint8Array(keys.length);
        for (let i = 0; i < keys.length; i++) idx[i] = lut[keys[i]];
        const blocks = subBlocks(lzw(idx, 8));
        for (const b of blocks) a.push(b);
      }
      a.push(0x3B);                               // Trailer
      return new Blob([new Uint8Array(a)], { type: 'image/gif' });
    }
  }

  A.GifEncoder = GifEncoder;
  A._gifInternals = { lzw, buildPalette, buildLut }; // для проверок в консоли
})(window);
