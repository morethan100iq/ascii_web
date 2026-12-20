/* ============================================================
   ascii-engine.js — ядро живых ASCII-обоев
   Никаких библиотек. Всё, что видно на экране, вычисляется здесь.
   Экспорт: window.ASCII
   ============================================================ */
(function (global) {
  'use strict';

  const ASCII = global.ASCII || (global.ASCII = {});

  /* ── математика ─────────────────────────────────────────── */
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (t) => t * t * (3 - 2 * t);

  function makeRandom(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* Быстрый value-noise 3D: целочисленный хеш + таблица 256 значений.
     Третья координата — время, поэтому поле течёт, а не моргает. */
  function makeNoise(seed) {
    const rnd = makeRandom(seed);
    const table = new Float32Array(256);
    for (let i = 0; i < 256; i++) table[i] = rnd();

    const P1 = 374761393, P2 = 668265263, P3 = 1442695041, M = 1274126177;

    function mix(n) {
      n = Math.imul(n ^ (n >>> 13), M) | 0;
      return table[(n ^ (n >>> 16)) & 255];
    }

    function noise3(x, y, z) {
      const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
      const xf = smooth(x - xi), yf = smooth(y - yi), zf = smooth(z - zi);
      const x0 = Math.imul(xi | 0, P1), x1 = (x0 + P1) | 0;
      const y0 = Math.imul(yi | 0, P2), y1 = (y0 + P2) | 0;
      const z0 = Math.imul(zi | 0, P3), z1 = (z0 + P3) | 0;
      const y0z0 = (y0 + z0) | 0, y1z0 = (y1 + z0) | 0;
      const y0z1 = (y0 + z1) | 0, y1z1 = (y1 + z1) | 0;
      const a = lerp(mix((x0 + y0z0) | 0), mix((x1 + y0z0) | 0), xf);
      const b = lerp(mix((x0 + y1z0) | 0), mix((x1 + y1z0) | 0), xf);
      const c = lerp(mix((x0 + y0z1) | 0), mix((x1 + y0z1) | 0), xf);
      const d = lerp(mix((x0 + y1z1) | 0), mix((x1 + y1z1) | 0), xf);
      return lerp(lerp(a, b, yf), lerp(c, d, yf), zf);
    }

    function fbm(x, y, z, octaves) {
      octaves = octaves || 3;
      let sum = 0, amp = 0.5, norm = 0, f = 1;
      for (let i = 0; i < octaves; i++) {
        sum += noise3(x * f, y * f, z * f) * amp;
        norm += amp; amp *= 0.5; f *= 2.03;
      }
      return sum / norm;
    }

    function hash(i, j, k) {
      let n = (Math.imul(i | 0, 374761393) ^ Math.imul(j | 0, 668265263) ^ Math.imul(k | 0, 1442695041)) | 0;
      n = Math.imul(n ^ (n >>> 13), 1274126177) | 0;
      return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
    }

    return { noise3, fbm, hash, rnd };
  }

  /* ── цвет ───────────────────────────────────────────────── */
  function parseColor(c) {
    c = String(c).trim();
    if (c[0] === '#') {
      let h = c.slice(1);
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      const n = parseInt(h, 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    const m = c.match(/(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/);
    return m ? [+m[1], +m[2], +m[3]] : [255, 255, 255];
  }
  const cssRgb = (a) => 'rgb(' + (a[0] | 0) + ',' + (a[1] | 0) + ',' + (a[2] | 0) + ')';
  function cssRgba(hex, alpha) {
    const c = parseColor(hex);
    return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + alpha + ')';
  }

  function hslToRgb(h, s, l) {
    h = ((h % 360) + 360) % 360 / 360; s = clamp(s, 0, 1); l = clamp(l, 0, 1);
    if (s === 0) { const v = l * 255; return [v, v, v]; }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const f = (t) => {
      if (t < 0) t += 1; if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
  }

  function buildPalette(stops, levels) {
    const p = stops.map(parseColor);
    const out = [];
    for (let i = 0; i < levels; i++) {
      const t = (levels === 1 ? 0 : i / (levels - 1)) * (p.length - 1);
      const i0 = Math.floor(t), i1 = Math.min(i0 + 1, p.length - 1), f = t - i0;
      out.push(cssRgb([lerp(p[i0][0], p[i1][0], f), lerp(p[i0][1], p[i1][1], f), lerp(p[i0][2], p[i1][2], f)]));
    }
    return out;
  }

  const PALETTE_MODES = [
    { id: 'author',  name: 'Авторская', stops: ['#101218', '#6f7a8c', '#eef3ff'] },
    { id: 'mono',    name: 'Моно',     stops: ['#000000', '#3d3d42', '#8d8d95', '#ffffff'] },
    { id: 'neon',    name: 'Неон',     stops: ['#020410', '#00b8ff', '#ff2bd6', '#f8ff4a', '#ffffff'] },
    { id: 'warm',    name: 'Тепло',    stops: ['#0a0200', '#7a1602', '#ff7a18', '#ffd166', '#fff6e0'] },
    { id: 'cold',    name: 'Холод',    stops: ['#01040e', '#0b3b78', '#12a5cf', '#9beaff', '#ffffff'] },
    { id: 'rainbow', name: 'Радуга',   stops: ['#5b00c8', '#0068ff', '#00e0a4', '#ffe14d', '#ff3d7f'] },
    { id: 'custom',  name: 'Свой',     stops: null }
  ];

  function paletteFor(mode, preset, accent, levels) {
    let stops;
    switch (mode) {
      case 'mono':    stops = PALETTE_MODES[1].stops; break;
      case 'neon':    stops = PALETTE_MODES[2].stops; break;
      case 'warm':    stops = PALETTE_MODES[3].stops; break;
      case 'cold':    stops = PALETTE_MODES[4].stops; break;
      case 'rainbow':
        stops = [];
        for (let i = 0; i < 6; i++) {
          const u = i / 5;
          stops.push(cssRgb(hslToRgb(275 - u * 275, 0.92, 0.07 + u * 0.62)));
        }
        break;
      case 'custom':  stops = ['#000000', accent || '#7de3c3', cssRgb(parseColor(accent || '#7de3c3').map((v) => lerp(v, 255, 0.55))), '#ffffff']; break;
      default:        stops = (preset && preset.palette) || PALETTE_MODES[0].stops;
    }
    return buildPalette(stops, levels);
  }

  /* ── атлас глифов ─────────────────────────────────────────
     Все символы × все ступени цвета упакованы в ОДИН offscreen-атлас.
     Кадр из 10 000 знаков собирается из drawImage, а не fillText. */
  const FONT = '"Cascadia Mono","JetBrains Mono",Consolas,"Courier New",monospace';

  function makeGlyphTiles(o) {
    const cellW = o.cellW, cellH = o.cellH, dpr = o.dpr, glow = o.glow || 0;
    const charset = o.charset, palette = o.palette;
    const pad = Math.min(28, Math.max(2, Math.ceil(cellH * 0.62 * glow) + 2));
    const tileW = cellW + pad * 2, tileH = cellH + pad * 2;
    const fontSize = Math.max(5, Math.min(cellH * 0.9, (cellW / 0.6) * 1.02));
    const tilePxW = Math.max(1, Math.ceil(tileW * dpr));
    const tilePxH = Math.max(1, Math.ceil(tileH * dpr));
    const atlas = document.createElement('canvas');
    atlas.width = Math.max(1, charset.length * tilePxW);
    atlas.height = Math.max(1, palette.length * tilePxH);
    const g = atlas.getContext('2d');
    g.font = fontSize + 'px ' + FONT;
    g.textAlign = 'center';
    g.textBaseline = 'middle';

    const isSpace = new Uint8Array(charset.length);
    for (let ci = 0; ci < charset.length; ci++) {
      if (charset[ci] === ' ') isSpace[ci] = 1;
    }

    for (let l = 0; l < palette.length; l++) {
      const col = palette[l];
      const hasGlow = glow > 0 && l > palette.length * 0.42;
      const blur = hasGlow ? Math.min(24, cellH * 0.8 * glow * (0.35 + l / palette.length)) : 0;
      for (let ci = 0; ci < charset.length; ci++) {
        if (isSpace[ci]) continue;
        const ox = ci * tilePxW, oy = l * tilePxH;
        g.save();
        g.beginPath();
        g.rect(ox, oy, tilePxW, tilePxH);
        g.clip();
        g.translate(ox, oy);
        g.scale(dpr, dpr);
        g.fillStyle = col;
        if (hasGlow) {
          g.shadowColor = col;
          g.shadowBlur = blur;
        }
        g.fillText(charset[ci], tileW / 2, tileH / 2 + cellH * 0.02);
        g.restore();
      }
    }
    return { atlas, pad, tileW, tileH, tilePxW, tilePxH, fontSize, isSpace };
  }

  /* ── запекание оптических эффектов в PNG/GIF/WebM ───────── */
  function drawEffects(ctx, w, h) {
    ctx.save();
    const grad = ctx.createRadialGradient(
      w * 0.5, h * 0.48, Math.min(w, h) * 0.25,
      w * 0.5, h * 0.48, Math.max(w, h) * 0.72
    );
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(0.7, 'rgba(0,0,0,0.28)');
    grad.addColorStop(1, 'rgba(0,0,0,0.68)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = 'rgba(0,0,0,0.06)';
    const step = Math.max(3, Math.round(3 * Math.max(1, h / 1080)));
    const bar = Math.max(1, Math.round(step / 3));
    for (let y = step - bar; y < h; y += step) ctx.fillRect(0, y, w, bar);
    ctx.restore();
  }

  /* ── движок ─────────────────────────────────────────────── */
  const DEFAULT_PARAMS = { density: 11, speed: 1, contrast: 1, glow: 0.35, grain: 0.12, originalColors: false };
  const MAX_CELLS = 16000;

  function activeCharsetOf(preset, params) {
    if (!preset) return '  .:-=+*#%@';
    return typeof preset.getCharset === 'function' ? preset.getCharset(params) : preset.charset;
  }

  class AsciiEngine {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.dpr = Math.min(global.devicePixelRatio || 1, 1.5);
      this.params = Object.assign({}, DEFAULT_PARAMS);
      this.paletteMode = 'author';
      this.accent = '#7de3c3';
      this.mediaFit = 'contain';
      this.mediaInvert = false;
      this.mediaCharset = 'classic';
      this.viewInsetRight = 0;
      this.noise = makeNoise(20261127);
      this.preset = null;
      this.state = null;
      this.t = 0;
      this.last = 0;
      this.paused = false;
      this.mouse = { x: -9999, y: -9999, active: false, mode: 'glow', locked: false };
      this.fps = 0;
      this._frames = 0;
      this._fpsTime = 0;
      this._raf = null;
      this._running = false;
      this._hidden = false;
      this._gammaKey = -1;
      this._gammaLut = new Float32Array(256);
      this._charsetKey = '';
      this._origAtlas = null;
      this._origCtx = null;
      this._origMap = new Map();
      this._origNext = 0;
      this._origKey = '';
      this.onFrame = null;
      this.onTick = null;
      this._loop = this._loop.bind(this);
      this.resize();
    }

    _resetOrigCache() {
      this._origMap.clear();
      this._origNext = 0;
      this._origKey = '';
    }

    _ensureOrigSlot(ci, rgb, cellW, cellH, fontSize, dpr) {
      const key = ci + '|' + rgb;
      const hit = this._origMap.get(key);
      if (hit !== undefined) return hit;

      const COLS = 32, MAX = 1024;
      const sw = Math.max(1, Math.ceil(cellW * dpr));
      const sh = Math.max(1, Math.ceil(cellH * dpr));
      const cfgKey = sw + 'x' + sh + ':' + fontSize;
      if (!this._origAtlas || this._origKey !== cfgKey) {
        if (!this._origAtlas) {
          this._origAtlas = document.createElement('canvas');
          this._origCtx = this._origAtlas.getContext('2d');
        }
        this._origAtlas.width = COLS * sw;
        this._origAtlas.height = COLS * sh;
        this._origMap.clear();
        this._origNext = 0;
        this._origKey = cfgKey;
      }
      if (this._origNext >= MAX) {
        this._origCtx.clearRect(0, 0, this._origAtlas.width, this._origAtlas.height);
        this._origMap.clear();
        this._origNext = 0;
      }
      const slot = this._origNext++;
      const gx = (slot & 31) * sw;
      const gy = (slot >> 5) * sh;
      const g = this._origCtx;
      g.save();
      g.clearRect(gx, gy, sw, sh);
      g.translate(gx, gy);
      g.scale(dpr, dpr);
      g.font = fontSize + 'px ' + FONT;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = rgb;
      g.fillText(this._charsetKey[ci], cellW / 2, cellH / 2);
      g.restore();
      this._origMap.set(key, slot);
      return slot;
    }

    _ensureGammaLut(gamma) {
      if (this._gammaKey === gamma) return this._gammaLut;
      const lut = this._gammaLut;
      for (let i = 0; i < 256; i++) lut[i] = Math.pow(i / 255, gamma);
      this._gammaKey = gamma;
      return lut;
    }

    _computeGrid(w, h, density) {
      let cellW = density;
      let cellH = Math.max(6, Math.round(density * 1.55));
      let cols = Math.ceil(w / cellW);
      let rows = Math.ceil(h / cellH);
      if (cols * rows > MAX_CELLS) {
        const k = Math.sqrt((cols * rows) / MAX_CELLS);
        cellW *= k; cellH *= k;
        cols = Math.ceil(w / cellW);
        rows = Math.ceil(h / cellH);
      }
      return { cellW, cellH, cols, rows };
    }

    /* пересборка только атласа глифов (без сброса симуляции/частиц/кадра) */
    _rebuildGlyphs() {
      if (!this.preset) return;
      const p = this.preset;
      this.levels = p.levels || 9;
      this.bg = p.bg || '#030304';
      this.bgTrail = cssRgba(this.bg, 1 - (p.trail || 0));
      const charset = activeCharsetOf(p, this.params);
      this._charsetKey = charset;
      this._resetOrigCache();
      this.palette = paletteFor(this.paletteMode, p, this.accent, this.levels);
      this.glyphs = makeGlyphTiles({
        charset, palette: this.palette,
        cellW: this.cellW, cellH: this.cellH, dpr: this.dpr, glow: this.params.glow
      });
    }

    /* геометрия сетки */
    resize() {
      const w = Math.max(1, global.innerWidth), h = Math.max(1, global.innerHeight);
      this.W = w; this.H = h;
      this.dpr = Math.min(global.devicePixelRatio || 1, 1.5);
      this.canvas.width = Math.round(w * this.dpr);
      this.canvas.height = Math.round(h * this.dpr);
      this.canvas.style.width = w + 'px';
      this.canvas.style.height = h + 'px';
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      const grid = this._computeGrid(w, h, this.params.density);
      this.cellW = grid.cellW; this.cellH = grid.cellH;
      this.cols = grid.cols; this.rows = grid.rows;
      if (this.preset) {
        this._rebuildGlyphs();
        if (!this.state) this.state = this.preset.init ? (this.preset.init(this.env(0)) || {}) : {};
      }
      this.renderNow();
    }

    setPreset(preset) {
      this.preset = preset;
      this.t = 0;
      this.rebuild();
      this.renderNow();
    }

    /* применить полный вид за ОДНУ пересборку атласа и ОДИН кадр */
    applyView(view) {
      const presetChanged = !this.preset || this.preset.id !== view.preset.id;
      if (view.params) Object.assign(this.params, view.params);
      if (view.paletteMode) this.paletteMode = view.paletteMode;
      if (view.accent) this.accent = view.accent;
      if (view.mouseMode) this.mouse.mode = view.mouseMode;
      this.preset = view.preset;

      const grid = this._computeGrid(this.W, this.H, this.params.density);
      this.cellW = grid.cellW; this.cellH = grid.cellH;
      this.cols = grid.cols; this.rows = grid.rows;

      this._rebuildGlyphs();
      if (presetChanged || !this.state) {
        this.t = 0;
        this.state = this.preset.init ? (this.preset.init(this.env(0)) || {}) : {};
      }
      this.renderNow();
    }

    /* мгновенный кадр: чтобы смена обоев/настроек была видна сразу,
       даже если цикл приостановлен или браузер редко даёт rAF */
    renderNow() {
      if (!this.preset || !this.glyphs) return;
      const env = this.env(0);
      if (this.preset.update) this.preset.update(this.state, env, 0);
      this.render(env);
    }

    rebuild() {
      if (!this.preset) return;
      this._rebuildGlyphs();
      this.state = this.preset.init ? (this.preset.init(this.env(0)) || {}) : {};
    }

    setPalette(mode, accent) {
      this.paletteMode = mode;
      if (accent) this.accent = accent;
      this._rebuildGlyphs();
      this.renderNow();
    }

    setMediaOptions(opts) {
      let needGlyphs = false;
      if ('fit' in opts) this.mediaFit = opts.fit;
      if ('invert' in opts) this.mediaInvert = !!opts.invert;
      if ('charset' in opts && opts.charset !== this.mediaCharset) {
        this.mediaCharset = opts.charset;
        needGlyphs = !!(this.preset && this.preset.media);
      }
      if ('insetRight' in opts) this.viewInsetRight = Math.max(0, opts.insetRight | 0);
      if (needGlyphs) this._rebuildGlyphs();
      this.renderNow();
    }

    setParams(patch) {
      const grid = 'density' in patch && patch.density !== this.params.density;
      const atlas = 'glow' in patch && patch.glow !== this.params.glow;
      Object.assign(this.params, patch);
      if (grid) {
        const g = this._computeGrid(this.W, this.H, this.params.density);
        this.cellW = g.cellW; this.cellH = g.cellH;
        this.cols = g.cols; this.rows = g.rows;
        this._rebuildGlyphs();
        this.renderNow();
      } else {
        if (atlas && this.preset) this._rebuildGlyphs();
        this.renderNow();
      }
    }

    setMouseMode(mode) { this.mouse.mode = mode; this.renderNow(); }
    setMouse(x, y) { this.mouse.x = x; this.mouse.y = y; this.mouse.active = true; }
    leaveMouse() { this.mouse.active = false; }

    /* На время записи GIF/WebM курсор не должен попадать в кадр. Все потребители
       (свечение/волна/пустота, частицы «Потоков», параллакс фото) читают
       мышь из env(), поэтому достаточно выдать им «выключенную» мышь. */
    setMouseLock(locked) {
      this.mouse.locked = !!locked;
      this.renderNow();
    }

    env(dt, override) {
      const locked = this.mouse.locked || (override && override.lockMouse);
      const cols = override ? override.cols : this.cols;
      const rows = override ? override.rows : this.rows;
      const cellW = override ? override.cellW : this.cellW;
      const cellH = override ? override.cellH : this.cellH;
      return {
        t: this.t, dt: dt, cols, rows,
        aspect: cols / Math.max(1, rows),
        cellAspect: cellW / cellH,
        W: override ? override.W : this.W,
        H: override ? override.H : this.H,
        insetRight: override ? 0 : this.viewInsetRight,
        media: { fit: this.mediaFit, invert: this.mediaInvert, charset: this.mediaCharset },
        noise: this.noise.noise3, fbm: this.noise.fbm, hash: this.noise.hash, rnd: this.noise.rnd,
        params: this.params,
        mouse: {
          x: locked ? -9999 : this.mouse.x,
          y: locked ? -9999 : this.mouse.y,
          cx: locked ? -50 : this.mouse.x / cellW,
          cy: locked ? -50 : this.mouse.y / cellH,
          active: locked || this.mouse.mode === 'off' ? false : this.mouse.active,
          mode: locked ? 'off' : this.mouse.mode
        }
      };
    }

    _drawFieldTo(ctx, target, env, clearFull) {
      const p = this.preset;
      const { cellW, cellH, cols, rows, W, H } = target;
      const { atlas, pad, tileW, tileH, tilePxW, tilePxH, fontSize, isSpace } = target.glyphs;
      const charset = target.charset, lastChar = charset.length - 1, lastLevel = target.levels - 1;
      const gamma = this.params.contrast * (p.gamma || 1);
      const gammaLut = target.gammaLut;
      const grain = this.params.grain * (p.grainMul != null ? p.grainMul : 1);
      const thr = p.threshold != null ? p.threshold : 0.02;
      const flick = Math.floor(this.t * (p.flickerRate || 6));
      const m = env.mouse, mx = m.cx, my = m.cy, R = 11, R2 = R * R;
      const mxActive = m.active && m.mode !== 'off' && (mx > -50 || my > -50);
      const myMin = my - R, myMax = my + R;
      const mMode = m.mode;
      const useOrigCache = !target.noOrigCache;

      ctx.fillStyle = (p.trail && !clearFull) ? this.bgTrail : this.bg;
      ctx.fillRect(0, 0, W, H);

      const field = p.field, state = target.state || this.state, hash = this.noise.hash;
      const orig = this.params.originalColors;
      let directReady = false;
      let lastFill = '';
      const origSw = useOrigCache ? Math.max(1, Math.ceil(cellW * this.dpr)) : 0;
      const origSh = useOrigCache ? Math.max(1, Math.ceil(cellH * this.dpr)) : 0;

      for (let cy = 0; cy < rows; cy++) {
        const y = cy * cellH;
        const rowNear = mxActive && cy >= myMin && cy <= myMax;
        const dy = rowNear ? (cy - my) : 0;
        const dy2 = dy * dy;
        for (let cx = 0; cx < cols; cx++) {
          const out = field(cx, cy, env, state);
          let v, glyph = null, rgb = null;
          if (typeof out === 'number') v = out;
          else { v = out.v; glyph = out.glyph; rgb = out.rgb; }

          if (rowNear) {
            const dx = cx - mx;
            if (dx > -R && dx < R) {
              const d2 = dx * dx + dy2;
              if (d2 < R2) {
                const d = Math.sqrt(d2);
                const f = 1 - d / R, f2 = f * f;
                if (mMode === 'glow') v += f2 * 0.6;
                else if (mMode === 'ripple') v += Math.sin(d * 1.15 - this.t * 5) * Math.exp(-d * 0.24) * 0.34 + f2 * 0.16;
                else if (mMode === 'void') v *= 1 - f2 * 0.96;
              }
            }
          }

          if (!(v > thr)) continue;
          if (v > 1) v = 1;
          const shaped = gammaLut ? gammaLut[(v * 255 + 0.5) | 0] : Math.pow(v, gamma);
          const level = Math.min(lastLevel, (shaped * lastLevel) | 0);

          let ci;
          if (glyph != null) ci = clamp(Math.round(glyph * lastChar), 0, lastChar);
          else {
            const j = (hash(cx, cy, flick) - 0.5) * grain;
            ci = clamp(Math.round((shaped + j) * lastChar), 0, lastChar);
          }
          if (isSpace[ci]) continue;

          if (rgb && orig) {
            if (useOrigCache && this._charsetKey === charset) {
              const slot = this._ensureOrigSlot(ci, rgb, cellW, cellH, fontSize, this.dpr);
              ctx.drawImage(
                this._origAtlas,
                (slot & 31) * origSw, (slot >> 5) * origSh, origSw, origSh,
                cx * cellW, y, cellW, cellH
              );
            } else {
              if (!directReady) {
                ctx.font = fontSize + 'px ' + FONT;
                ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
                directReady = true;
              }
              if (rgb !== lastFill) { ctx.fillStyle = rgb; lastFill = rgb; }
              ctx.fillText(charset[ci], cx * cellW + cellW / 2, y + cellH / 2);
            }
          } else {
            ctx.drawImage(
              atlas,
              ci * tilePxW, level * tilePxH, tilePxW, tilePxH,
              cx * cellW - pad, y - pad, tileW, tileH
            );
          }
        }
      }
    }

    render(env) {
      const p = this.preset;
      const charset = this._charsetKey || activeCharsetOf(p, this.params);
      const gamma = this.params.contrast * (p.gamma || 1);
      this._drawFieldTo(this.ctx, {
        cellW: this.cellW, cellH: this.cellH, cols: this.cols, rows: this.rows,
        W: this.W, H: this.H, glyphs: this.glyphs, charset, levels: this.levels,
        gammaLut: this._ensureGammaLut(gamma), state: this.state
      }, env, false);
    }

    _schedule() {
      if (this._raf || !this._running || this.paused || this._hidden) return;
      this.last = 0;
      this._raf = global.requestAnimationFrame(this._loop);
    }
    _cancel() {
      if (this._raf) global.cancelAnimationFrame(this._raf);
      this._raf = null;
    }

    _loop(now) {
      this._raf = null;
      if (!this._running || this.paused || this._hidden || !this.preset) return;
      this._raf = global.requestAnimationFrame(this._loop);
      if (!this.last) this.last = now;
      let dt = (now - this.last) / 1000;
      this.last = now;
      if (dt > 0.1) dt = 0.1;
      if (dt <= 0) return;

      this._frames++;
      this._fpsTime += dt;
      if (this._fpsTime >= 0.5) {
        this.fps = Math.round(this._frames / this._fpsTime);
        this._frames = 0; this._fpsTime = 0;
        if (this.onFrame) this.onFrame(this.fps);
      }

      const s = this.params.speed;
      this.t += dt * s;
      const env = this.env(dt * s);
      if (this.preset.update) this.preset.update(this.state, env, env.dt);
      this.render(env);
      if (this.onTick) this.onTick(env);
    }

    start() {
      this._running = true;
      this._schedule();
    }
    stop() {
      this._running = false;
      this._cancel();
    }
    setHidden(hidden) {
      this._hidden = !!hidden;
      if (this._hidden) this._cancel();
      else this._schedule();
    }
    setPaused(v) {
      this.paused = !!v;
      if (this.paused) this._cancel();
      else this._schedule();
    }
    togglePause() { this.setPaused(!this.paused); return this.paused; }

    /* рендер текущего кадра в offscreen-canvas нужного разрешения (для PNG 2K/4K и FX) */
    renderExportCanvas(targetW, targetH, includeFx) {
      if (!this.preset) return this.canvas;
      const sameScreen = (!targetW || targetW === this.W) && (!targetH || targetH === this.H);
      const out = document.createElement('canvas');
      if (sameScreen) {
        out.width = this.canvas.width;
        out.height = this.canvas.height;
        const g = out.getContext('2d', { alpha: false });
        g.drawImage(this.canvas, 0, 0);
        if (includeFx) drawEffects(g, out.width, out.height);
        return out;
      }

      const W = Math.max(64, targetW | 0), H = Math.max(64, targetH | 0);
      out.width = W; out.height = H;
      const g = out.getContext('2d', { alpha: false });
      const scale = Math.max(1, W / Math.max(1, this.W));
      const density = this.params.density * scale;
      const grid = this._computeGrid(W, H, density);
      const charset = activeCharsetOf(this.preset, this.params);
      const glyphs = makeGlyphTiles({
        charset, palette: this.palette,
        cellW: grid.cellW, cellH: grid.cellH, dpr: 1, glow: this.params.glow
      });
      const env = this.env(0, { cols: grid.cols, rows: grid.rows, cellW: grid.cellW, cellH: grid.cellH, W, H, lockMouse: true });
      let expState = this.state;
      if (this.preset.media) {
        expState = this.preset.init ? (this.preset.init(env) || {}) : {};
        if (this.preset.update) this.preset.update(expState, env, 0);
      } else if (this.preset.id === 'matrix' || this.preset.id === 'flows') {
        expState = this.preset.init ? (this.preset.init(env) || {}) : {};
        if (this.preset.update) {
          for (let i = 0; i < 60; i++) {
            const tickEnv = Object.assign({}, env, { t: env.t + i / 30, dt: 1 / 30 });
            this.preset.update(expState, tickEnv, 1 / 30);
          }
        }
      }
      const gamma = this.params.contrast * (this.preset.gamma || 1);
      this._drawFieldTo(g, {
        cellW: grid.cellW, cellH: grid.cellH, cols: grid.cols, rows: grid.rows,
        W, H, glyphs, charset, levels: this.levels,
        gammaLut: this._ensureGammaLut(gamma), state: expState, noOrigCache: true
      }, env, true);
      if (includeFx) drawEffects(g, W, H);
      return out;
    }

    savePNG(name, opts) {
      opts = opts || {};
      const src = (opts.width || opts.height || opts.includeFx)
        ? this.renderExportCanvas(opts.width, opts.height, opts.includeFx)
        : this.canvas;
      const trigger = (blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = name || 'ascii-live.png';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
      };
      if (src.toBlob) {
        src.toBlob(trigger, 'image/png');
      } else {
        const a = document.createElement('a');
        a.href = src.toDataURL('image/png'); a.download = name || 'ascii-live.png';
        document.body.appendChild(a); a.click(); a.remove();
      }
    }
  }

  /* ── мини-предпросмотр карточки ───────────────────────────
     Один объект строит атлас и состояние один раз; render(t) даёт
     статичный кадр, advance(dt) ведёт живую анимацию под курсором. */
  function createPreview(canvas, preset, opts) {
    opts = opts || {};
    const W = Math.max(40, Math.round(opts.width || canvas.clientWidth || 140));
    const H = Math.max(24, Math.round(opts.height || canvas.clientHeight || 42));
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    const cellW = H < 38 ? 5 : 6, cellH = H < 38 ? 7 : 9;
    const cols = Math.ceil(W / cellW), rows = Math.ceil(H / cellH);
    const noise = makeNoise(9137);
    const levels = preset.levels || 9;
    const charset = activeCharsetOf(preset, opts.params || DEFAULT_PARAMS);
    const palette = paletteFor(opts.paletteMode || 'author', preset, opts.accent, levels);
    const glyphs = makeGlyphTiles({ charset, palette, cellW, cellH, dpr: 1, glow: 0.15 });

    const base = {
      cols, rows, aspect: cols / rows, cellAspect: cellW / cellH, W, H, insetRight: 0,
      media: opts.media || { fit: 'contain', invert: false, charset: 'classic' },
      params: opts.params || DEFAULT_PARAMS,
      noise: noise.noise3, fbm: noise.fbm, hash: noise.hash, rnd: noise.rnd,
      mouse: { x: -9999, y: -9999, cx: -50, cy: -50, active: false, mode: 'off' }
    };
    const at = (t, dt) => Object.assign({}, base, { t, dt });
    const state = preset.init ? (preset.init(at(0, 0)) || {}) : {};
    let t = 3.7;
    if (preset.update) for (let i = 0; i < 110; i++) preset.update(state, at(i / 30, 1 / 30), 1 / 30);

    const { atlas, pad, tileW, tileH, tilePxW, tilePxH, isSpace } = glyphs;
    const lastChar = charset.length - 1, lastLevel = levels - 1;
    const gamma = preset.gamma || 1;
    /* миниатюра теряет полутона — тёмные поля слегка усиливаем,
       не меняя физику самих обоев */
    const boost = preset.previewBoost || 1;
    const thr = (preset.threshold != null ? preset.threshold : 0.02) / boost;

    function draw(env) {
      ctx.fillStyle = preset.bg || '#030304';
      ctx.fillRect(0, 0, W, H);
      for (let cy = 0; cy < rows; cy++) {
        for (let cx = 0; cx < cols; cx++) {
          const out = preset.field(cx, cy, env, state);
          const raw = typeof out === 'number' ? out : out.v;
          const v = raw * boost;
          if (!(v > thr)) continue;
          const shaped = Math.pow(Math.min(1, v), gamma);
          const level = Math.min(lastLevel, (shaped * lastLevel) | 0);
          const glyph = (typeof out === 'number') ? null : out.glyph;
          const ci = glyph != null
            ? clamp(Math.round(glyph * lastChar), 0, lastChar)
            : clamp(Math.round(shaped * lastChar), 0, lastChar);
          if (isSpace[ci]) continue;
          ctx.drawImage(
            atlas,
            ci * tilePxW, level * tilePxH, tilePxW, tilePxH,
            cx * cellW - pad, cy * cellH - pad, tileW, tileH
          );
        }
      }
    }

    return {
      render(time) { draw(at(time == null ? t : time, 1 / 30)); },
      advance(dt) {
        t += dt;
        const env = at(t, dt);
        if (preset.update) preset.update(state, env, dt);
        draw(env);
      }
    };
  }

  function renderPreview(canvas, preset, opts) {
    createPreview(canvas, preset, opts).render(3.7);
  }

  Object.assign(ASCII, {
    clamp, lerp, makeRandom, makeNoise, buildPalette, paletteFor,
    parseColor, cssRgb, drawEffects, PALETTE_MODES, DEFAULT_PARAMS,
    makeGlyphTiles, AsciiEngine, createPreview, renderPreview
  });
})(window);
