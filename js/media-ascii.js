/* ============================================================
   media-ascii.js — фото / GIF / видео → живое ASCII-поле
   Источник необязателен: все остальные обои генерируются кодом.
   ============================================================ */
(function (global) {
  'use strict';
  const A = global.ASCII;

  /* Формат важнее качества: обычные фото не трогаем вообще. Только
     по-настоящему огромные исходники один раз уменьшаем по длинной стороне,
     чтобы каждый кадр не тащил десятки мегапикселей. */
  const MAX_SOURCE_SIDE = 2560;

  const MEDIA_CHARSETS = {
    classic: { label: 'Классика', chars: '  .:-=+*#%@' },
    dense:   { label: 'Плотный',  chars: ' .\'`^",:;Il!i><~+_-?][}{1)(|/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$' },
    soft:    { label: 'Мягкий',   chars: '  .·:;+*#' },
    blocks:  { label: 'Блоки',    chars: '  ░▒▓█' },
    binary:  { label: '0 / 1',    chars: '  01' }
  };

  /* кэш rgb-строк по 15-битному ключу — убирает тысячи аллокаций на кадр */
  const rgbCache = new Map();
  function cachedRgb(r, g, b) {
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let s = rgbCache.get(key);
    if (!s) {
      if (rgbCache.size > 4096) rgbCache.clear();
      const rq = ((r >> 3) << 3) + 4;
      const gq = ((g >> 3) << 3) + 4;
      const bq = ((b >> 3) << 3) + 4;
      s = 'rgb(' + Math.min(255, rq) + ',' + Math.min(255, gq) + ',' + Math.min(255, bq) + ')';
      rgbCache.set(key, s);
    }
    return s;
  }

  class MediaSource {
    constructor() {
      this.el = null;
      this.type = null;
      this.name = '';
      this.url = null;
      this.canvas = document.createElement('canvas');
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
      this.source = null;              // исходный элемент или уменьшенная копия
      this.srcW = 0; this.srcH = 0;
      this.frame = document.createElement('canvas');   // покадровое уменьшение видео
      this.frameCtx = this.frame.getContext('2d', { willReadFrequently: true });
      this._loadToken = 0;
    }

    get ready() { return !!this.el; }
    get isVideo() { return this.type === 'video' && !!this.el; }
    get paused() { return this.isVideo ? this.el.paused : false; }
    get muted() { return this.isVideo ? this.el.muted : true; }
    get duration() { return this.isVideo && isFinite(this.el.duration) ? this.el.duration : 0; }
    get currentTime() { return this.isVideo ? (this.el.currentTime || 0) : 0; }

    togglePlay() {
      if (!this.isVideo) return false;
      if (this.el.paused) {
        this.el.play().catch(() => {});
        return true;
      }
      this.el.pause();
      return false;
    }
    setMuted(m) {
      if (this.isVideo) this.el.muted = !!m;
    }
    seek(t) {
      if (!this.isVideo || !isFinite(this.el.duration)) return;
      this.el.currentTime = Math.max(0, Math.min(this.el.duration, t));
    }

    /* Сначала декодируем новый файл во временный элемент — и только после успеха
       заменяем текущий. Битый файл не уничтожит уже загруженное медиа. */
    async load(file) {
      const token = ++this._loadToken;
      const url = URL.createObjectURL(file);
      const isVideo = file.type.indexOf('video/') === 0 || /\.(mp4|webm|mov|m4v|ogv)$/i.test(file.name);
      let nextEl = null;

      try {
        if (isVideo) {
          const v = document.createElement('video');
          v.muted = true; v.loop = true; v.playsInline = true; v.autoplay = true;
          v.setAttribute('playsinline', '');
          v.style.cssText = 'position:fixed;left:-20px;top:-20px;width:2px;height:2px;opacity:0;pointer-events:none;z-index:-1';
          document.body.appendChild(v);
          v.src = url;
          nextEl = v;
          await new Promise((resolve, reject) => {
            const fail = () => reject(new Error('Браузер не смог декодировать это видео (проверьте формат/кодек, например MP4 H.264 или WebM)'));
            v.addEventListener('loadeddata', resolve, { once: true });
            v.addEventListener('error', fail, { once: true });
          });
          if (token !== this._loadToken) {
            this._disposeVideo(v);
            URL.revokeObjectURL(url);
            return null;
          }
          try { await v.play(); } catch (_) { /* автоплей запрещён — пользователь нажмёт play */ }
        } else {
          const img = new Image();
          img.src = url;
          nextEl = img;
          await new Promise((resolve, reject) => {
            img.onload = resolve;
            img.onerror = () => reject(new Error('Браузер не смог открыть это изображение'));
          });
          if (token !== this._loadToken) {
            URL.revokeObjectURL(url);
            return null;
          }
        }
      } catch (err) {
        if (isVideo && nextEl) this._disposeVideo(nextEl);
        URL.revokeObjectURL(url);
        throw err;
      }

      this.clear();
      this.url = url;
      this.el = nextEl;
      this.type = isVideo ? 'video' : 'image';
      this.name = file.name;
      this.prepare();
      return this.type;
    }

    _disposeVideo(v) {
      try { v.pause(); } catch (_) {}
      v.removeAttribute('src');
      try { v.load(); } catch (_) {}
      v.remove();
    }

    /* готовим источник один раз при загрузке */
    prepare() {
      const w = this.type === 'video' ? this.el.videoWidth : this.el.naturalWidth;
      const h = this.type === 'video' ? this.el.videoHeight : this.el.naturalHeight;
      this.source = this.el;
      this.srcW = w || 0; this.srcH = h || 0;
      if (this.type !== 'image' || Math.max(w, h) <= MAX_SOURCE_SIDE) return;
      const k = MAX_SOURCE_SIDE / Math.max(w, h);
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * k));
      c.height = Math.max(1, Math.round(h * k));
      c.getContext('2d').drawImage(this.el, 0, 0, c.width, c.height);
      this.source = c;
      this.srcW = c.width; this.srcH = c.height;
    }

    /* отдаём пиксели в размере символьной сетки.
       cellAspect = cellW / cellH: ячейка выше, чем шире, поэтому настоящий
       формат кадра считается в экранных пикселях.
       fitMode: 'contain' (целиком с полями) | 'cover' (на весь экран без полей).
       insetRight: ширина открытой панели справа (px), чтобы фото не пряталось под ней. */
    sample(cols, rows, mouse, cellAspect, opts) {
      if (!this.el) return null;
      opts = opts || {};
      cols = Math.max(1, cols | 0); rows = Math.max(1, rows | 0);
      const ca = cellAspect > 0 ? cellAspect : 1;
      const fit = opts.fit === 'cover' ? 'cover' : 'contain';
      const viewW = Math.max(1, opts.W || global.innerWidth || 1);
      const viewH = Math.max(1, opts.H || global.innerHeight || 1);
      const insetPx = Math.max(0, Math.min(viewW * 0.5, opts.insetRight || 0));
      const usableCols = Math.max(1, Math.round(cols * (1 - insetPx / viewW)));

      let source = this.source, sw = this.srcW, sh = this.srcH;

      /* видео меняется покадрово — большой кадр уменьшаем на лету */
      if (this.type === 'video') {
        const vw = this.el.videoWidth, vh = this.el.videoHeight;
        if (!vw || !vh) return null;
        if (Math.max(vw, vh) > MAX_SOURCE_SIDE) {
          const k = MAX_SOURCE_SIDE / Math.max(vw, vh);
          const cw = Math.max(1, Math.round(vw * k)), ch = Math.max(1, Math.round(vh * k));
          if (this.frame.width !== cw || this.frame.height !== ch) {
            this.frame.width = cw; this.frame.height = ch;
          }
          this.frameCtx.drawImage(this.el, 0, 0, cw, ch);
          source = this.frame; sw = cw; sh = ch;
        } else { source = this.el; sw = vw; sh = vh; }
      }
      if (!source || !sw || !sh) return null;
      if (this.canvas.width !== cols || this.canvas.height !== rows) {
        this.canvas.width = cols; this.canvas.height = rows;
      }

      this.ctx.clearRect(0, 0, cols, rows);

      if (fit === 'cover') {
        const targetRatio = (cols / Math.max(1, rows)) * ca;
        const srcRatio = sw / sh;
        let sx = 0, sy = 0, ssw = sw, ssh = sh;
        if (srcRatio > targetRatio) {
          ssw = sh * targetRatio;
          sx = (sw - ssw) / 2;
        } else {
          ssh = sw / targetRatio;
          sy = (sh - ssh) / 2;
        }
        /* лёгкий сдвиг для параллакса в режиме cover без пустых краёв */
        if (mouse && mouse.active) {
          const maxShiftX = Math.max(0, (sw - ssw) * 0.35);
          const maxShiftY = Math.max(0, (sh - ssh) * 0.35);
          sx = Math.max(0, Math.min(sw - ssw, sx + (mouse.x / viewW - 0.5) * maxShiftX));
          sy = Math.max(0, Math.min(sh - ssh, sy + (mouse.y / viewH - 0.5) * maxShiftY));
        }
        this.ctx.drawImage(source, sx, sy, ssw, ssh, 0, 0, cols, rows);
      } else {
        /* вписываем ВСЁ фото целиком в видимую область (левее открытой панели) */
        const availH = rows / ca;
        const scale = Math.min(usableCols / sw, availH / sh);
        const dw = Math.max(1, Math.min(usableCols, Math.round(sw * scale)));
        const dh = Math.max(1, Math.min(rows, Math.round(sh * scale * ca)));
        let dx = Math.round((usableCols - dw) / 2), dy = Math.round((rows - dh) / 2);

        if (mouse && mouse.active) {
          dx += Math.round((mouse.x / viewW - 0.5) * ((usableCols - dw) / 2) * 0.6);
          dy += Math.round((mouse.y / viewH - 0.5) * ((rows - dh) / 2) * 0.6);
          dx = Math.max(0, Math.min(usableCols - dw, dx));
          dy = Math.max(0, Math.min(rows - dh, dy));
        }
        this.ctx.drawImage(source, 0, 0, sw, sh, dx, dy, dw, dh);
      }

      return this.ctx.getImageData(0, 0, cols, rows).data;
    }

    clear() {
      if (this.el && this.el.tagName === 'VIDEO') this._disposeVideo(this.el);
      if (this.url) URL.revokeObjectURL(this.url);
      this.frame.width = this.frame.height = 1;
      this.el = null; this.type = null; this.url = null; this.name = '';
      this.source = null; this.srcW = 0; this.srcH = 0;
    }
  }

  let activeMediaCharset = 'classic';

  const MEDIA_PRESET = {
    id: 'media', name: 'Своё медиа', desc: 'Фото / GIF / видео → ASCII',
    accent: '#7de3c3', media: true,
    charset: MEDIA_CHARSETS.classic.chars,
    getCharset() {
      return (MEDIA_CHARSETS[activeMediaCharset] || MEDIA_CHARSETS.classic).chars;
    },
    setCharset(id) {
      if (MEDIA_CHARSETS[id]) activeMediaCharset = id;
    },
    palette: ['#030407', '#101826', '#1f3346', '#31536b', '#4d7f97', '#73aec0', '#a5d8dd', '#d8f5f0', '#ffffff'],
    bg: '#040407', levels: 9, gamma: 1.0, threshold: 0.03,
    trail: 0.10, glow: 0.35, grainMul: 0.35, flickerRate: 8,
    init() { return { data: null }; },
    update(s, e) {
      s.data = A.Media.sample(e.cols, e.rows, e.mouse, e.cellAspect, {
        fit: e.media ? e.media.fit : 'contain',
        W: e.W, H: e.H,
        insetRight: e.insetRight || 0
      });
    },
    field(cx, cy, e, s) {
      if (!s.data) return 0;
      const i = (cy * e.cols + cx) * 4, d = s.data;
      const a = d[i + 3] / 255;
      if (a <= 0.01) return 0;
      let lum = ((0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255);
      if (e.media && e.media.invert) lum = 1 - lum;
      lum *= a;
      if (lum <= 0.025) return 0;
      /* дыхание яркости + дрожь символов: статичный кадр всё равно живёт */
      const wave = 0.86 + 0.14 * Math.sin(e.t * 1.9 + cy * 0.22 + cx * 0.05);
      const v = lum * wave;
      const glyph = v + (e.hash(cx, cy, Math.floor(e.t * 7)) - 0.5) * 0.06;
      if (!e.params.originalColors) return { v, glyph };
      const boost = Math.min(1, v * 1.5 + 0.25);
      return {
        v, glyph,
        rgb: cachedRgb(Math.round(d[i] * boost), Math.round(d[i + 1] * boost), Math.round(d[i + 2] * boost))
      };
    }
  };

  A.MEDIA_CHARSETS = MEDIA_CHARSETS;
  A.MediaSource = MediaSource;
  A.Media = new MediaSource();
  A.MEDIA_PRESET = MEDIA_PRESET;
})(window);
