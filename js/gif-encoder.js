/* ============================================================
   gif-encoder.js — самодостаточный GIF89a (без библиотек, без CDN)

   Общая палитра на весь ролик строится median cut по гистограмме
   5:5:5 всех кадров, затем LUT 32³ → индекс палитры и GIF-LZW.
   Кодирование выполняется в Blob Web Worker (работает и на file://),
   при недоступности Worker — автоматический fallback в main thread.
   ============================================================ */
(function (global) {
  'use strict';
  const A = global.ASCII || (global.ASCII = {});

  /* Самодостаточное ядро кодирования — переиспользуется и в main thread,
     и внутри Blob Web Worker через toString(), без дублирования кода. */
  function gifCoreEncode(frames, hist, w, h, delay, loop) {
    function ByteBuf(cap) {
      this.chunks = [];
      this.buf = new Uint8Array(cap || 65536);
      this.pos = 0;
    }
    ByteBuf.prototype.grow = function (need) {
      if (this.pos + need <= this.buf.length) return;
      if (this.pos > 0) this.chunks.push(this.buf.subarray(0, this.pos));
      this.buf = new Uint8Array(Math.max(65536, need));
      this.pos = 0;
    };
    ByteBuf.prototype.u8 = function (v) {
      if (this.pos >= this.buf.length) this.grow(1);
      this.buf[this.pos++] = v & 255;
    };
    ByteBuf.prototype.u16 = function (v) {
      this.grow(2);
      this.buf[this.pos++] = v & 255;
      this.buf[this.pos++] = (v >> 8) & 255;
    };
    ByteBuf.prototype.str = function (s) {
      this.grow(s.length);
      for (let i = 0; i < s.length; i++) this.buf[this.pos++] = s.charCodeAt(i);
    };
    ByteBuf.prototype.bytes = function (arr, off, len) {
      this.grow(len);
      this.buf.set(arr.subarray(off, off + len), this.pos);
      this.pos += len;
    };
    ByteBuf.prototype.toUint8 = function () {
      if (this.pos > 0) this.chunks.push(this.buf.subarray(0, this.pos));
      let total = 0;
      for (let i = 0; i < this.chunks.length; i++) total += this.chunks[i].length;
      const out = new Uint8Array(total);
      let off = 0;
      for (let i = 0; i < this.chunks.length; i++) {
        out.set(this.chunks[i], off);
        off += this.chunks[i].length;
      }
      return out;
    };

    /* поток битов LZW поверх ByteBuf */
    function writeLzwSubBlocks(dst, indices, minCodeSize) {
      const clear = 1 << minCodeSize;
      const eoi = clear + 1;
      let codeSize = minCodeSize + 1;
      let next = eoi + 1;
      const tableMask = 8191;
      const keys = new Int32Array(8192);
      const vals = new Int32Array(8192);

      const block = new Uint8Array(255);
      let bLen = 0;
      let acc = 0, bits = 0;

      function emitByte(b) {
        block[bLen++] = b;
        if (bLen === 255) {
          dst.u8(255);
          dst.bytes(block, 0, 255);
          bLen = 0;
        }
      }
      function writeCode(code, size) {
        acc |= code << bits;
        bits += size;
        while (bits >= 8) {
          emitByte(acc & 255);
          acc >>>= 8;
          bits -= 8;
        }
      }

      writeCode(clear, codeSize);
      let prefix = indices[0];
      for (let i = 1; i < indices.length; i++) {
        const k = indices[i];
        const key = ((prefix << 8) | k) + 1;
        let slot = (Math.imul(key, 2654435761) >>> 19) & tableMask;
        let found = -1;
        while (keys[slot] !== 0) {
          if (keys[slot] === key) { found = vals[slot]; break; }
          slot = (slot + 1) & tableMask;
        }
        if (found !== -1) { prefix = found; continue; }

        writeCode(prefix, codeSize);
        if (next < 4096) {
          keys[slot] = key;
          vals[slot] = next++;
          /* GIF-декодер отстаёт ровно на один код */
          if (next === (1 << codeSize) + 1 && codeSize < 12) codeSize++;
        } else {
          writeCode(clear, codeSize);
          keys.fill(0);
          codeSize = minCodeSize + 1;
          next = eoi + 1;
        }
        prefix = k;
      }
      writeCode(prefix, codeSize);
      writeCode(eoi, codeSize);
      if (bits > 0) emitByte(acc & 255);
      if (bLen > 0) {
        dst.u8(bLen);
        dst.bytes(block, 0, bLen);
      }
      dst.u8(0);
    }

    function measureBlock(entries) {
      let rmin = 255, rmax = 0, gmin = 255, gmax = 0, bmin = 255, bmax = 0, total = 0;
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        if (e.r < rmin) rmin = e.r; if (e.r > rmax) rmax = e.r;
        if (e.g < gmin) gmin = e.g; if (e.g > gmax) gmax = e.g;
        if (e.b < bmin) bmin = e.b; if (e.b > bmax) bmax = e.b;
        total += e.n;
      }
      const r = rmax - rmin, g = gmax - gmin, c = bmax - bmin;
      const range = r >= g && r >= c ? r : (g >= c ? g : c);
      const ch = r >= g && r >= c ? 'r' : (g >= c ? 'g' : 'b');
      return {
        entries,
        total,
        ch,
        score: entries.length < 2 ? -1 : (range + 1) * Math.sqrt(total)
      };
    }

    function buildPalette(hArr) {
      const entries = [];
      for (let k = 0; k < 32768; k++) {
        const n = hArr[k];
        if (!n) continue;
        entries.push({
          r: ((k >> 10) & 31) * 8 + 4,
          g: ((k >> 5) & 31) * 8 + 4,
          b: (k & 31) * 8 + 4,
          n
        });
      }
      if (!entries.length) entries.push({ r: 0, g: 0, b: 0, n: 1 });

      const blocks = [measureBlock(entries)];
      if (entries.length > 256) {
        while (blocks.length < 256) {
          let bi = -1, best = -1;
          for (let i = 0; i < blocks.length; i++) {
            if (blocks[i].score > best) { best = blocks[i].score; bi = i; }
          }
          if (bi < 0) break;
          const blk = blocks[bi];
          const list = blk.entries;
          const ch = blk.ch;
          list.sort((x, y) => x[ch] - y[ch]);
          let acc = 0, cut = 1;
          const half = blk.total / 2;
          for (; cut < list.length - 1; cut++) {
            acc += list[cut - 1].n;
            if (acc >= half) break;
          }
          blocks.splice(bi, 1, measureBlock(list.slice(0, cut)), measureBlock(list.slice(cut)));
        }
      }

      const pal = blocks.map((blk) => {
        let r = 0, g = 0, bl = 0, n = 0;
        const list = blk.entries;
        for (let i = 0; i < list.length; i++) {
          const e = list[i];
          r += e.r * e.n; g += e.g * e.n; bl += e.b * e.n; n += e.n;
        }
        return n ? [Math.round(r / n), Math.round(g / n), Math.round(bl / n)] : [0, 0, 0];
      }).slice(0, 256);

      const used = pal.length;
      const last = pal[used - 1] || [0, 0, 0];
      while (pal.length < 256) pal.push(last.slice());
      return { pal, used };
    }

    function buildLut(pal, used) {
      const lut = new Uint8Array(32768);
      for (let k = 0; k < 32768; k++) {
        const r = ((k >> 10) & 31) * 8 + 4;
        const g = ((k >> 5) & 31) * 8 + 4;
        const b = (k & 31) * 8 + 4;
        let best = 0, bd = Infinity;
        for (let i = 0; i < used; i++) {
          const dr = r - pal[i][0], dg = g - pal[i][1], db = b - pal[i][2];
          const d = dr * dr * 0.30 + dg * dg * 0.59 + db * db * 0.11;
          if (d < bd) { bd = d; best = i; }
        }
        lut[k] = best;
      }
      return lut;
    }

    const { pal, used } = buildPalette(hist);
    const lut = buildLut(pal, used);
    const out = new ByteBuf(Math.max(65536, w * h * 2));

    out.str('GIF89a');
    out.u16(w); out.u16(h);
    out.u8(0xF7); out.u8(0); out.u8(0);           // GCT 256 цветов, фон 0
    for (let i = 0; i < 256; i++) {
      out.u8(pal[i][0]); out.u8(pal[i][1]); out.u8(pal[i][2]);
    }

    // NETSCAPE2.0 — зацикливание
    out.u8(0x21); out.u8(0xFF); out.u8(0x0B);
    out.str('NETSCAPE2.0');
    out.u8(0x03); out.u8(0x01);
    out.u16(loop);
    out.u8(0x00);

    const idx = new Uint8Array(w * h);
    for (let fi = 0; fi < frames.length; fi++) {
      const keys = frames[fi];
      out.u8(0x21); out.u8(0xF9); out.u8(0x04); out.u8(0x00); // GCE: без прозрачности
      out.u16(delay);
      out.u8(0x00); out.u8(0x00);
      out.u8(0x2C);                                           // Image Descriptor
      out.u16(0); out.u16(0); out.u16(w); out.u16(h);
      out.u8(0x00);
      out.u8(8);                                              // LZW min code size
      for (let i = 0; i < keys.length; i++) idx[i] = lut[keys[i]];
      writeLzwSubBlocks(out, idx, 8);
    }
    out.u8(0x3B);                                             // Trailer
    return out.toUint8();
  }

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
      const bytes = gifCoreEncode(this.frames, this.hist, this.w, this.h, this.delay, this.loop);
      return new Blob([bytes], { type: 'image/gif' });
    }

    finishAsync() {
      if (!this.frames.length) return Promise.resolve(null);
      if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
        return Promise.resolve(this.finish());
      }
      const frames = this.frames, hist = this.hist;
      const w = this.w, h = this.h, delay = this.delay, loop = this.loop;
      this.frames = [];
      this.hist = new Uint32Array(32768);

      return new Promise((resolve) => {
        let worker = null, workerUrl = null;
        const cleanup = () => {
          if (worker) { try { worker.terminate(); } catch (_) {} worker = null; }
          if (workerUrl) { try { URL.revokeObjectURL(workerUrl); } catch (_) {} workerUrl = null; }
        };
        const fallback = () => {
          cleanup();
          const bytes = gifCoreEncode(frames, hist, w, h, delay, loop);
          resolve(new Blob([bytes], { type: 'image/gif' }));
        };
        try {
          const src = gifCoreEncode.toString() +
            '\nself.onmessage=function(e){var d=e.data;var out=gifCoreEncode(d.frames,d.hist,d.w,d.h,d.delay,d.loop);self.postMessage(out.buffer,[out.buffer]);};';
          workerUrl = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
          worker = new Worker(workerUrl);
          worker.onmessage = (e) => {
            cleanup();
            resolve(new Blob([new Uint8Array(e.data)], { type: 'image/gif' }));
          };
          worker.onerror = fallback;
          const transfers = frames.map((f) => f.buffer);
          transfers.push(hist.buffer);
          worker.postMessage({ frames, hist, w, h, delay, loop }, transfers);
        } catch (_) {
          fallback();
        }
      });
    }
  }

  A.GifEncoder = GifEncoder;
})(window);
