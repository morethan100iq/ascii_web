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

    function h(i, j, k) {
      let n = (Math.imul(i | 0, 374761393) + Math.imul(j | 0, 668265263) + Math.imul(k | 0, 1442695041)) | 0;
      n = Math.imul(n ^ (n >>> 13), 1274126177) | 0;
      return table[(n ^ (n >>> 16)) & 255];
    }

    function noise3(x, y, z) {
      const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
      const xf = smooth(x - xi), yf = smooth(y - yi), zf = smooth(z - zi);
      const a = lerp(h(xi, yi, zi), h(xi + 1, yi, zi), xf);
      const b = lerp(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), xf);
      const c = lerp(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), xf);
      const d = lerp(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), xf);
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
     Каждый символ × каждая ступень цвета рендерится ОДИН раз.
     Кадр из 10 000 знаков собирается из drawImage, а не fillText. */
  const FONT = '"Cascadia Mono","JetBrains Mono",Consolas,"Courier New",monospace';

  function makeGlyphTiles(o) {
    const cellW = o.cellW, cellH = o.cellH, dpr = o.dpr, glow = o.glow || 0;
    const charset = o.charset, palette = o.palette;
    const pad = Math.max(2, Math.ceil(cellH * 0.62 * glow) + 2);
    const tileW = cellW + pad * 2, tileH = cellH + pad * 2;
    const fontSize = Math.max(5, Math.min(cellH * 0.9, (cellW / 0.6) * 1.02));
    const tiles = [];

    for (let ci = 0; ci < charset.length; ci++) {
      const row = [];
      for (let l = 0; l < palette.length; l++) {
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.ceil(tileW * dpr));
        c.height = Math.max(1, Math.ceil(tileH * dpr));
        const g = c.getContext('2d');
        g.scale(dpr, dpr);
        g.font = fontSize + 'px ' + FONT;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillStyle = palette[l];
        if (glow > 0 && l > palette.length * 0.42) {
          g.shadowColor = palette[l];
          g.shadowBlur = cellH * 0.8 * glow * (0.35 + l / palette.length);
        }
        g.fillText(charset[ci], tileW / 2, tileH / 2 + cellH * 0.02);
        row.push(c);
      }
      tiles.push(row);
    }
    return { tiles, pad, tileW, tileH, fontSize };
  }

  /* ── движок ─────────────────────────────────────────────── */
  const DEFAULT_PARAMS = { density: 11, speed: 1, contrast: 1, glow: 0.35, grain: 0.12, originalColors: false };
  const MAX_CELLS = 16000;

  class AsciiEngine {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.dpr = Math.min(global.devicePixelRatio || 1, 1.5);
      this.params = Object.assign({}, DEFAULT_PARAMS);
      this.paletteMode = 'author';
      this.accent = '#7de3c3';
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
      this._directFont = -1;
      this.onFrame = null;
      this._loop = this._loop.bind(this);
      this.resize();
    }

    /* геометрия сетки */
    resize() {
      const w = Math.max(1, global.innerWidth), h = Math.max(1, global.innerHeight);
      this.W = w; this.H = h;
      this.canvas.width = Math.round(w * this.dpr);
      this.canvas.height = Math.round(h * this.dpr);
      this.canvas.style.width = w + 'px';
      this.canvas.style.height = h + 'px';
      this.cellW = this.params.density;
      this.cellH = Math.max(6, Math.round(this.params.density * 1.55));
      this.cols = Math.ceil(w / this.cellW);
      this.rows = Math.ceil(h / this.cellH);
      if (this.cols * this.rows > MAX_CELLS) {
        const k = Math.sqrt((this.cols * this.rows) / MAX_CELLS);
        this.cellW *= k; this.cellH *= k;
        this.cols = Math.ceil(w / this.cellW);
        this.rows = Math.ceil(h / this.cellH);
      }
      this._directFont = -1;
      if (this.preset) this.rebuild();
      this.renderNow();
    }

    setPreset(preset) {
      this.preset = preset;
      this.t = 0;
      this.rebuild();
      this.renderNow();
    }

    /* мгновенный кадр: чтобы смена обоев/настроек была видна сразу,
       даже если цикл приостановлен или браузер редко даёт rAF */
    renderNow() {
      if (!this.preset) return;
      const env = this.env(0);
      if (this.preset.update) this.preset.update(this.state, env, 0);
      this.render(env);
    }

    rebuild() {
      if (!this.preset) return;
      const p = this.preset;
      this.levels = p.levels || 9;
      this.bg = p.bg || '#030304';
      this.bgTrail = cssRgba(this.bg, 1 - (p.trail || 0));
      this.palette = paletteFor(this.paletteMode, p, this.accent, this.levels);
      this.glyphs = makeGlyphTiles({
        charset: p.charset, palette: this.palette,
        cellW: this.cellW, cellH: this.cellH, dpr: this.dpr, glow: this.params.glow
      });
      this.state = p.init ? (p.init(this.env(0)) || {}) : {};
      this._directFont = -1;
    }

    setPalette(mode, accent) {
      this.paletteMode = mode;
      if (accent) this.accent = accent;
      if (this.preset) {
        this.palette = paletteFor(mode, this.preset, this.accent, this.levels);
        this.glyphs = makeGlyphTiles({
          charset: this.preset.charset, palette: this.palette,
          cellW: this.cellW, cellH: this.cellH, dpr: this.dpr, glow: this.params.glow
        });
        this._directFont = -1;
      }
      this.renderNow();
    }

    setParams(patch) {
      const grid = 'density' in patch && patch.density !== this.params.density;
      const atlas = 'glow' in patch && patch.glow !== this.params.glow;
      Object.assign(this.params, patch);
      if (grid) this.resize();
      else {
        if (atlas && this.preset) this.rebuild();
        this.renderNow();
      }
    }

    setMouseMode(mode) { this.mouse.mode = mode; this.renderNow(); }
    setMouse(x, y) { this.mouse.x = x; this.mouse.y = y; this.mouse.active = true; }
    leaveMouse() { this.mouse.active = false; }

    /* На время записи GIF курсор не должен попадать в кадр. Все потребители
       (свечение/волна/пустота, частицы «Потоков», параллакс фото) читают
       мышь из env(), поэтому достаточно выдать им «выключенную» мышь. */
    setMouseLock(locked) {
      this.mouse.locked = !!locked;
      this.renderNow();
    }

    env(dt) {
      const locked = this.mouse.locked;
      return {
        t: this.t, dt: dt, cols: this.cols, rows: this.rows,
        aspect: this.cols / Math.max(1, this.rows),
        cellAspect: this.cellW / this.cellH,
        noise: this.noise.noise3, fbm: this.noise.fbm, hash: this.noise.hash, rnd: this.noise.rnd,
        params: this.params,
        mouse: {
          x: locked ? -9999 : this.mouse.x,
          y: locked ? -9999 : this.mouse.y,
          cx: locked ? -50 : this.mouse.x / this.cellW,
          cy: locked ? -50 : this.mouse.y / this.cellH,
          active: locked || this.mouse.mode === 'off' ? false : this.mouse.active,
          mode: locked ? 'off' : this.mouse.mode
        }
      };
    }

    render(env) {
      const ctx = this.ctx, p = this.preset;
      const { cellW, cellH, cols, rows, W, H, dpr } = this;
      const { tiles, pad, tileW, tileH } = this.glyphs;
      const charset = p.charset, lastChar = charset.length - 1, lastLevel = this.levels - 1;
      const gamma = this.params.contrast * (p.gamma || 1);
      const grain = this.params.grain * (p.grainMul != null ? p.grainMul : 1);
      const thr = p.threshold != null ? p.threshold : 0.02;
      const flick = Math.floor(this.t * (p.flickerRate || 6));
      const m = env.mouse, mActive = m.active && m.mode !== 'off';
      const mx = m.cx, my = m.cy, R = 11;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = p.trail ? this.bgTrail : this.bg;
      ctx.fillRect(0, 0, W, H);

      const field = p.field, state = this.state, hash = this.noise.hash;
      const orig = this.params.originalColors;
      let directReady = false;

      for (let cy = 0; cy < rows; cy++) {
        const y = cy * cellH;
        for (let cx = 0; cx < cols; cx++) {
          const out = field(cx, cy, env, state);
          let v, glyph = null, rgb = null;
          if (typeof out === 'number') v = out;
          else { v = out.v; glyph = out.glyph; rgb = out.rgb; }

          if (mActive && (mx > -50 || my > -50)) {
            const d = Math.sqrt((cx - mx) * (cx - mx) + (cy - my) * (cy - my));
            if (d < R) {
              const f = 1 - d / R, f2 = f * f;
              if (m.mode === 'glow') v += f2 * 0.6;
              else if (m.mode === 'ripple') v += Math.sin(d * 1.15 - this.t * 5) * Math.exp(-d * 0.24) * 0.34 + f2 * 0.16;
              else if (m.mode === 'void') v *= 1 - f2 * 0.96;
            }
          }

          if (!(v > thr)) continue;
          if (v > 1) v = 1;
          const shaped = Math.pow(v, gamma);
          const level = Math.min(lastLevel, (shaped * lastLevel) | 0);

          let ci;
          if (glyph != null) ci = clamp(Math.round(glyph * lastChar), 0, lastChar);
          else {
            const j = (hash(cx, cy, flick) - 0.5) * grain;
            ci = clamp(Math.round((shaped + j) * lastChar), 0, lastChar);
          }
          if (ci === 0 && level === 0) continue;

          if (rgb && orig) {
            if (!directReady) {
              ctx.font = this.glyphs.fontSize + 'px ' + FONT;
              ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
              directReady = true;
            }
            ctx.fillStyle = rgb;
            ctx.fillText(charset[ci], cx * cellW + cellW / 2, y + cellH / 2);
          } else {
            ctx.drawImage(tiles[ci][level], cx * cellW - pad, y - pad, tileW, tileH);
          }
        }
      }
    }

    _loop(now) {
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

      if (this.paused || !this.preset) return;
      const s = this.params.speed;
      this.t += dt * s;
      const env = this.env(dt * s);
      if (this.preset.update) this.preset.update(this.state, env, env.dt);
      this.render(env);
      if (this.onTick) this.onTick(env);
    }

    start() {
      if (this._raf) return;
      this.last = 0;
      this._raf = global.requestAnimationFrame(this._loop);
    }
    stop() {
      if (this._raf) global.cancelAnimationFrame(this._raf);
      this._raf = null;
    }
    setPaused(v) { this.paused = !!v; }
    togglePause() { this.paused = !this.paused; return this.paused; }

    savePNG(name) {
      this.canvas.toBlob((blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = name || 'ascii-live.png';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
      }, 'image/png');
    }
  }

  /* ── мини-предпросмотр карточки ───────────────────────────
     Один объект строит атлас и состояние один раз; render(t) даёт
     статичный кадр, advance(dt) ведёт живую анимацию под курсором. */
  function createPreview(canvas, preset, opts) {
    opts = opts || {};
    const W = Math.max(40, Math.round(canvas.clientWidth || 140));
    const H = Math.max(24, Math.round(canvas.clientHeight || 42));
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    const cellW = 6, cellH = 9;
    const cols = Math.ceil(W / cellW), rows = Math.ceil(H / cellH);
    const noise = makeNoise(9137);
    const levels = preset.levels || 9;
    const palette = paletteFor(opts.paletteMode || 'author', preset, opts.accent, levels);
    const glyphs = makeGlyphTiles({ charset: preset.charset, palette, cellW, cellH, dpr: 1, glow: 0.15 });

    const base = {
      cols, rows, aspect: cols / rows, cellAspect: cellW / cellH, params: DEFAULT_PARAMS,
      noise: noise.noise3, fbm: noise.fbm, hash: noise.hash, rnd: noise.rnd,
      mouse: { x: -9999, y: -9999, cx: -50, cy: -50, active: false, mode: 'off' }
    };
    const at = (t, dt) => Object.assign({}, base, { t, dt });
    const state = preset.init ? (preset.init(at(0, 0)) || {}) : {};
    let t = 3.7;
    if (preset.update) for (let i = 0; i < 110; i++) preset.update(state, at(i / 30, 1 / 30), 1 / 30);

    const { tiles, pad, tileW, tileH } = glyphs;
    const lastChar = preset.charset.length - 1, lastLevel = levels - 1;
    const gamma = preset.gamma || 1;
    /* миниатюра 42px теряет полутона — тёмные поля слегка усиливаем,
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
          if (ci === 0 && level === 0) continue;
          ctx.drawImage(tiles[ci][level], cx * cellW - pad, cy * cellH - pad, tileW, tileH);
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
    parseColor, cssRgb, PALETTE_MODES, DEFAULT_PARAMS,
    makeGlyphTiles, AsciiEngine, createPreview, renderPreview
  });
})(window);
