/* ============================================================
   presets.js — коллекция живых полей
   Каждый пресет: init? / update? / field(cx, cy, env, state)
   field возвращает число 0..1 либо { v, glyph?, rgb? }
   ============================================================ */
(function (global) {
  'use strict';
  const A = global.ASCII;
  const clamp = A.clamp;
  const RAMP = '  .:-=+*#%@';

  const PRESETS = [

    /* ── 01 · ТЬМА ───────────────────────────────────────────
       Первый экран. Почти чёрный, но дышащий: низкочастотный шум,
       редкие вспышки, медленный дрейф. Громкость намеренно
       на грани видимого — это изображение с малой амплитудой. */
    {
      id: 'dark', name: 'Тьма', desc: 'Чёрное дышащее поле', accent: '#cfd6e4',
      charset: RAMP,
      palette: ['#030304', '#12151d', '#1e2530', '#2e3745', '#465263', '#66748a', '#909db2', '#c4d0e2', '#f4f8ff'],
      bg: '#030304', levels: 9, gamma: 1.0, threshold: 0.045,
      trail: 0, glow: 0.3, grainMul: 0.45, flickerRate: 2.4,
      previewBoost: 2.1,
      field(cx, cy, e) {
        const t = e.t;
        const n = e.fbm(cx * 0.028, cy * 0.052, t * 0.085, 4);
        const n2 = e.fbm(cx * 0.075 + 17, cy * 0.11 - 9, t * 0.13, 3);
        const breath = 0.62 + 0.38 * Math.sin(t * 0.38 + n * 6);
        let v = 0.09 + Math.pow(n, 1.4) * 0.55 * breath + Math.pow(n2, 3) * 0.14;

        const s = e.fbm(cx * 0.19 + 40, cy * 0.19 - 25, t * 0.2, 2);
        const spark = Math.max(0, (s - 0.72) / 0.28);
        v += Math.pow(spark, 2) * 0.72 * (0.35 + 0.65 * breath);

        const band = Math.max(0, Math.sin(cy * 0.085 + n * 3.5 - t * 0.19));
        v += Math.pow(band, 12) * 0.05;
        return v;
      }
    },

    /* ── 02 · МАТРИЦА ─────────────────────────────────────── */
    {
      id: 'matrix', name: 'Матрица', desc: 'Зелёный цифровой дождь', accent: '#4dff86',
      charset: '  0123456789ABCDEF<>|=+*.:',
      palette: ['#010402', '#032b13', '#075a24', '#0b9b38', '#25df5c', '#6bff96', '#c9ffdd', '#ffffff'],
      bg: '#010402', levels: 8, gamma: 0.85, threshold: 0.06,
      trail: 0.86, glow: 0.55, grainMul: 0, flickerRate: 7,
      init(e) {
        const cols = new Array(e.cols);
        for (let i = 0; i < e.cols; i++) cols[i] = drop(e, -1);
        return { cols };
      },
      update(s, e, dt) {
        const c = s.cols;
        if (c.length !== e.cols) { s.cols = new Array(e.cols); for (let i = 0; i < e.cols; i++) s.cols[i] = drop(e, -1); return; }
        for (let i = 0; i < c.length; i++) {
          const k = c[i];
          k.y += k.speed * dt * 22;
          if (k.y - k.len > e.rows + 2) { const n = drop(e, -1); n.y = -e.rnd() * 8; c[i] = n; }
        }
      },
      field(cx, cy, e, s) {
        const k = s.cols[cx];
        if (!k) return 0;
        const d = k.y - cy;
        if (d < 0 || d > k.len) return 0;
        const f = 1 - d / k.len;
        let v = Math.pow(f, 1.35);
        if (d < 1.2) v = 1.15;
        else v *= 0.55 + 0.45 * e.noise(cx * 0.3, cy * 0.2, e.t * 0.5);
        return { v, glyph: e.hash(cx, cy, Math.floor(e.t * 7) + k.seed) };
      }
    },

    /* ── 03 · ПЛАМЯ ───────────────────────────────────────── */
    {
      id: 'fire', name: 'Пламя', desc: 'Тепло, дым и искры', accent: '#ff9a3c',
      charset: RAMP,
      palette: ['#080302', '#2e0802', '#6d1402', '#b33303', '#ef6a08', '#ffab2e', '#ffdc73', '#fff3cf', '#ffffff'],
      bg: '#080302', levels: 9, gamma: 0.9, threshold: 0.05,
      trail: 0.30, glow: 0.62, grainMul: 0.8, flickerRate: 10,
      field(cx, cy, e) {
        const t = e.t;
        const yy = 1 - cy / e.rows;
        const turb = e.fbm(cx * 0.085, cy * 0.045 + t * 0.95, t * 0.30, 3);
        const wob = e.fbm(cx * 0.23 + 31, cy * 0.028 + t * 1.45, t * 0.22, 2);
        const tongue = 0.5 + 0.5 * Math.sin(cx * 0.30 + Math.sin(cy * 0.09 - t * 1.1) * 1.8 + turb * 4);
        let v = Math.pow(Math.max(0, yy), 1.05) * (0.35 + turb * 0.85 + wob * 0.32) * (0.55 + tongue * 0.75);
        v -= (1 - yy) * 0.16;
        const sp = e.hash(cx, cy, Math.floor(t * 6));
        if (yy < 0.35 && sp > 0.986) v += 0.55 * (0.5 + 0.5 * Math.sin(t * 5 + sp * 80));
        return v;
      }
    },

    /* ── 04 · ОКЕАН ───────────────────────────────────────── */
    {
      id: 'ocean', name: 'Океан', desc: 'Интерференция волн', accent: '#3fd8d0',
      charset: '  .:~-=+*#%@',
      palette: ['#01060f', '#052036', '#073f63', '#0a7296', '#12a8bd', '#43dccb', '#a2f3e4', '#e8ffff'],
      bg: '#01060f', levels: 8, gamma: 0.95, threshold: 0.045,
      trail: 0.14, glow: 0.42, grainMul: 0.9, flickerRate: 5,
      field(cx, cy, e) {
        const t = e.t;
        const n = e.fbm(cx * 0.04, cy * 0.075, t * 0.22, 3);
        const w1 = Math.sin(cy * 0.31 + Math.sin(cx * 0.075 + t * 0.65) * 2.1 - t * 1.45 + n * 2);
        const w2 = Math.sin(cx * 0.115 - cy * 0.16 + t * 0.85 + n * 3);
        const crest = Math.pow(Math.max(0, (w1 * 0.62 + w2 * 0.38) * 0.5 + 0.5), 3);
        const foam = Math.pow(Math.max(0, Math.sin(cy * 0.7 + w2 * 2 - t * 2)), 10);
        return 0.06 + crest * (0.45 + n * 0.75) + foam * 0.16;
      }
    },

    /* ── 05 · ПЛАЗМА ──────────────────────────────────────── */
    {
      id: 'plasma', name: 'Плазма', desc: 'Синусоиды и радуга', accent: '#ff2a6d',
      charset: RAMP,
      palette: ['#0a0118', '#34006d', '#7a00b8', '#c400c4', '#ff2a6d', '#ff8c2b', '#ffe14d', '#a8ff8a', '#3ad8ff', '#ffffff'],
      bg: '#0a0118', levels: 10, gamma: 0.82, threshold: 0.03,
      trail: 0, glow: 0.55, grainMul: 0.5, flickerRate: 4,
      field(cx, cy, e) {
        const t = e.t;
        const n = e.fbm(cx * 0.035, cy * 0.055, t * 0.18, 2);
        const dx = cx - e.cols / 2, dy = cy - e.rows / 2;
        const a = Math.sin(cx * 0.095 + t * 0.85);
        const b = Math.sin(cy * 0.135 - t * 0.72);
        const c = Math.sin((cx + cy) * 0.065 + t * 0.53);
        const d = Math.sin(Math.sqrt(dx * dx + dy * dy) * 0.17 - t * 1.1);
        return clamp((a + b + c + d) * 0.125 + 0.5 + (n - 0.5) * 0.22, 0, 1);
      }
    },

    /* ── 06 · ТУМАННОСТЬ ──────────────────────────────────── */
    {
      id: 'nebula', name: 'Туманность', desc: 'Пыль и мерцающие звёзды', accent: '#d76ad6',
      charset: '  .:+*#@',
      palette: ['#03020a', '#120833', '#2c1160', '#5a1a96', '#9b34c0', '#d76ad6', '#ffb0e4', '#cdefff', '#ffffff'],
      bg: '#03020a', levels: 9, gamma: 1.05, threshold: 0.04,
      trail: 0.06, glow: 0.6, grainMul: 0.4, flickerRate: 3,
      previewBoost: 1.9,
      field(cx, cy, e) {
        const t = e.t;
        const n = e.fbm(cx * 0.016, cy * 0.028, t * 0.045, 4);
        const n2 = e.fbm(cx * 0.045 + 55, cy * 0.075 - 30, t * 0.07, 3);
        let v = Math.pow(n, 2.1) * (0.30 + n2 * 0.95);
        v += Math.pow(e.fbm(cx * 0.13, cy * 0.13, t * 0.12, 2), 4) * 0.14;
        const s = e.hash(cx, cy, 7);
        if (s > 0.9915) {
          const tw = 0.45 + 0.55 * Math.sin(t * 2.6 + s * 130);
          v += ((s - 0.9915) / 0.0085) * 0.9 * tw + 0.25;
        }
        return v;
      }
    },

    /* ── 07 · ГЛИТЧ ───────────────────────────────────────── */
    {
      id: 'glitch', name: 'Глитч', desc: 'Сбои, полосы, разрывы', accent: '#00d5ff',
      charset: '  01<>[]{}/\\|=+*#%@:.',
      palette: ['#04010c', '#0a3b52', '#00d5ff', '#ff2bd6', '#f8ff45', '#ffffff'],
      bg: '#04010c', levels: 6, gamma: 0.78, threshold: 0.09,
      trail: 0.10, glow: 0.5, grainMul: 0.2, flickerRate: 14,
      init() { return { bands: [], next: 0, tick: 0 }; },
      update(s, e, dt) {
        s.tick += dt;
        if (s.tick > s.next) {
          s.tick = 0; s.next = 0.05 + e.rnd() * 0.55;
          s.bands.push({
            y: Math.floor(e.rnd() * e.rows),
            h: 1 + Math.floor(e.rnd() * Math.max(2, e.rows * 0.12)),
            shift: Math.floor((e.rnd() - 0.5) * 14), life: 1
          });
        }
        for (let i = s.bands.length - 1; i >= 0; i--) {
          s.bands[i].life -= dt * 2.4;
          if (s.bands[i].life <= 0) s.bands.splice(i, 1);
        }
      },
      field(cx, cy, e, s) {
        const t = e.t;
        let v = 0.10 + e.fbm(cx * 0.19, cy * 0.28, t * 0.6, 2) * 0.22;
        if (Math.sin(cy * 1.35 + t * 3.4) > 0.93) v += 0.22;
        if (e.hash(Math.floor(cx / 7), Math.floor(cy / 4), Math.floor(t * 2.3)) > 0.87) v += 0.48;
        let shift = 0;
        for (const b of s.bands) {
          if (cy >= b.y && cy < b.y + b.h) { v += 0.72 * b.life; shift = b.shift; }
        }
        return { v, glyph: e.hash(cx + shift, cy, Math.floor(t * 9)) };
      }
    },

    /* ── 08 · ПОТОКИ ────────────────────────────────────────
       Частицы летят по векторному полю и оставляют след
       в буфере плотности. Полупрозрачный фон — память системы. */
    {
      id: 'flows', name: 'Потоки', desc: 'Частицы в поле течений', accent: '#66e8c0',
      charset: RAMP,
      palette: ['#02060a', '#08303a', '#0d6b6b', '#18b3a0', '#66e8c0', '#d6fff0', '#ffffff'],
      bg: '#020507', levels: 7, gamma: 0.95, threshold: 0.05,
      trail: 0.88, glow: 0.6, grainMul: 0.6, flickerRate: 5,
      init(e) {
        const n = Math.max(140, Math.floor(e.cols * e.rows * 0.06));
        const ps = [];
        for (let i = 0; i < n; i++) ps.push({ x: e.rnd() * e.cols, y: e.rnd() * e.rows });
        return { ps, grid: new Float32Array(e.cols * e.rows), _cols: e.cols, _rows: e.rows };
      },
      update(s, e, dt) {
        const g = s.grid;
        const needed = e.cols * e.rows;
        if (g.length !== needed || s._cols !== e.cols || s._rows !== e.rows) {
          const oldCols = s._cols || e.cols, oldRows = s._rows || e.rows;
          const sx = e.cols / Math.max(1, oldCols), sy = e.rows / Math.max(1, oldRows);
          const targetN = Math.max(140, Math.floor(needed * 0.06));
          for (const p of s.ps) {
            p.x = Math.min(e.cols - 0.01, Math.max(0, p.x * sx));
            p.y = Math.min(e.rows - 0.01, Math.max(0, p.y * sy));
          }
          while (s.ps.length < targetN) s.ps.push({ x: e.rnd() * e.cols, y: e.rnd() * e.rows });
          if (s.ps.length > targetN) s.ps.length = targetN;
          s.grid = new Float32Array(needed);
          s._cols = e.cols; s._rows = e.rows;
          return;
        }
        g.fill(0);
        const t = e.t, m = e.mouse;
        for (const p of s.ps) {
          const a = e.fbm(p.x * 0.021, p.y * 0.031, t * 0.09, 2) * Math.PI * 4.2;
          const vx = Math.cos(a), vy = Math.sin(a);
          p.x += vx * dt * 7.5;
          p.y += vy * dt * 7.5;
          if (m.active && m.mode !== 'off' && m.mode !== 'void') {
            const dx = m.cx - p.x, dy = m.cy - p.y, d2 = dx * dx + dy * dy;
            if (d2 < 160 && d2 > 0.01) {
              const f = (m.mode === 'ripple' ? -1 : 1) * Math.min(0.9, 12 / d2) * dt * 9;
              const d = Math.sqrt(d2);
              p.x += (dx / d) * f; p.y += (dy / d) * f;
            }
          }
          if (p.x < 0 || p.x >= e.cols || p.y < 0 || p.y >= e.rows) {
            p.x = e.rnd() * e.cols; p.y = e.rnd() * e.rows;
          }
          const idx = (p.y | 0) * e.cols + (p.x | 0);
          if (idx >= 0 && idx < g.length) g[idx] = Math.min(1, g[idx] + 0.85);
          const j = ((p.y - vy * 0.8) | 0) * e.cols + ((p.x - vx * 0.8) | 0);
          if (j >= 0 && j < g.length) g[j] = Math.min(1, g[j] + 0.35);
        }
      },
      field(cx, cy, e, s) { return s.grid[cy * e.cols + cx] || 0; }
    }
  ];

  function drop(e, _) {
    return {
      y: e.rnd() * e.rows * 1.4,
      speed: 0.35 + e.rnd() * 0.95,
      len: 6 + Math.floor(e.rnd() * 20),
      seed: Math.floor(e.rnd() * 10000)
    };
  }

  A.PRESETS = PRESETS;
  A.getPresets = function () {
    return A.MEDIA_PRESET ? PRESETS.concat([A.MEDIA_PRESET]) : PRESETS.slice();
  };
})(window);
