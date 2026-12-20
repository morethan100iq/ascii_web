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
      this.data = null;
    }

    get ready() { return !!this.el; }

    async load(file) {
      this.clear();
      const url = URL.createObjectURL(file);
      this.url = url;
      const isVideo = file.type.indexOf('video/') === 0 || /\.(mp4|webm|mov|m4v|ogv)$/i.test(file.name);

      if (isVideo) {
        const v = document.createElement('video');
        v.muted = true; v.loop = true; v.playsInline = true; v.autoplay = true;
        v.setAttribute('playsinline', '');
        v.style.cssText = 'position:fixed;left:-20px;top:-20px;width:2px;height:2px;opacity:0;pointer-events:none;z-index:-1';
        document.body.appendChild(v);
        v.src = url;
        await new Promise((resolve, reject) => {
          v.addEventListener('loadeddata', resolve, { once: true });
          v.addEventListener('error', () => reject(new Error('Браузер не смог открыть это видео')), { once: true });
        });
        try { await v.play(); } catch (_) { /* автоплей запрещён — покадрово всё равно работает */ }
        this.el = v; this.type = 'video';
      } else {
        const img = new Image();
        img.src = url;
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = () => reject(new Error('Браузер не смог открыть это изображение'));
        });
        this.el = img; this.type = 'image';
      }
      this.name = file.name;
      this.prepare();
      return this.type;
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

    /* отдаём пиксели ровно в размере символьной сетки.
       cellAspect = cellW / cellH: ячейка выше, чем шире, поэтому настоящий
       формат кадра надо считать в экранных пикселях, а не в клетках. */
    sample(cols, rows, mouse, cellAspect) {
      if (!this.el) return null;
      cols = Math.max(1, cols | 0); rows = Math.max(1, rows | 0);
      const ca = cellAspect > 0 ? cellAspect : 1;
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

      /* вписываем ВСЁ фото целиком: поля остаются пустыми, края не срезаются */
      const availH = rows / ca;                 // высота поля в единицах cellW
      const scale = Math.min(cols / sw, availH / sh);
      const dw = Math.max(1, Math.min(cols, Math.round(sw * scale)));
      const dh = Math.max(1, Math.min(rows, Math.round(sh * scale * ca)));
      let dx = Math.round((cols - dw) / 2), dy = Math.round((rows - dh) / 2);

      /* параллакс гуляет только внутри свободных полей — кадр не обрезается */
      if (mouse && mouse.active) {
        const W = global.innerWidth || 1, H = global.innerHeight || 1;
        dx += Math.round((mouse.x / W - 0.5) * ((cols - dw) / 2) * 0.6);
        dy += Math.round((mouse.y / H - 0.5) * ((rows - dh) / 2) * 0.6);
        dx = Math.max(0, Math.min(cols - dw, dx));
        dy = Math.max(0, Math.min(rows - dh, dy));
      }

      this.ctx.clearRect(0, 0, cols, rows);
      this.ctx.drawImage(source, 0, 0, sw, sh, dx, dy, dw, dh);
      return this.ctx.getImageData(0, 0, cols, rows).data;
    }

    clear() {
      if (this.el && this.el.tagName === 'VIDEO') {
        try { this.el.pause(); } catch (_) {}
        this.el.removeAttribute('src');
        try { this.el.load(); } catch (_) {}
        this.el.remove();
      }
      if (this.url) URL.revokeObjectURL(this.url);
      this.frame.width = this.frame.height = 1;
      this.el = null; this.type = null; this.url = null; this.data = null; this.name = '';
      this.source = null; this.srcW = 0; this.srcH = 0;
    }
  }

  const MEDIA_PRESET = {
    id: 'media', name: 'Своё медиа', desc: 'Фото / GIF / видео → ASCII',
    accent: '#7de3c3', media: true,
    charset: '  .:-=+*#%@',
    palette: ['#030407', '#101826', '#1f3346', '#31536b', '#4d7f97', '#73aec0', '#a5d8dd', '#d8f5f0', '#ffffff'],
    bg: '#040407', levels: 9, gamma: 1.0, threshold: 0.03,
    trail: 0.10, glow: 0.35, grainMul: 0.35, flickerRate: 8,
    init() { return { data: null }; },
    update(s, e) { s.data = A.Media.sample(e.cols, e.rows, e.mouse, e.cellAspect); },
    field(cx, cy, e, s) {
      if (!s.data) return 0;
      const i = (cy * e.cols + cx) * 4, d = s.data;
      const a = d[i + 3] / 255;
      const lum = ((0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255) * a;
      /* дыхание яркости + дрожь символов: статичный кадр всё равно живёт */
      const wave = 0.86 + 0.14 * Math.sin(e.t * 1.9 + cy * 0.22 + cx * 0.05);
      const v = lum * wave;
      const glyph = v + (e.hash(cx, cy, Math.floor(e.t * 7)) - 0.5) * 0.06;
      if (!e.params.originalColors) return { v, glyph };
      const boost = Math.min(1, v * 1.5 + 0.25);
      return {
        v, glyph,
        rgb: 'rgb(' + Math.round(d[i] * boost) + ',' + Math.round(d[i + 1] * boost) + ',' + Math.round(d[i + 2] * boost) + ')'
      };
    }
  };

  A.MediaSource = MediaSource;
  A.Media = new MediaSource();
  A.MEDIA_PRESET = MEDIA_PRESET;
})(window);
