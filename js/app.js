/* ============================================================
   app.js — состояние, интерфейс, история, «мои обои», ссылки,
   экспорт PNG/GIF/WebM и контролы медиа
   ============================================================ */
(function (global) {
  'use strict';
  const A = global.ASCII;
  const $ = (id) => document.getElementById(id);
  const KEY = 'ascii-live-v1';
  const HINT_KEY = 'ascii-live-hint-seen';
  const MAX_SLOTS = 20;

  const presets = A.getPresets();
  const engine = new A.AsciiEngine($('wall'));

  const DEFAULT_VIEW = {
    presetId: 'dark', paletteMode: 'author', accent: '#7de3c3', mouseMode: 'glow',
    params: Object.assign({}, A.DEFAULT_PARAMS)
  };

  const state = {
    presetId: 'dark', paletteMode: 'author', accent: '#7de3c3', mouseMode: 'glow',
    params: Object.assign({}, A.DEFAULT_PARAMS),
    mediaFit: 'contain', mediaInvert: false, mediaCharset: 'classic',
    customSlots: [], favorites: [], recents: [], favOnly: false
  };

  let lastNonMediaPreset = 'dark';
  let dirtyPreviews = new Set();
  const pendingSliderTimers = new Map();
  let lastModalOpener = null;
  let toastActionCb = null;
  const reducedMotionQuery = global.matchMedia ? global.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const prefersReducedMotion = () => !!(reducedMotionQuery && reducedMotionQuery.matches);

  function initGrainTexture() {
    if (prefersReducedMotion() || global.innerWidth <= 720) return;
    try {
      const c = document.createElement('canvas');
      c.width = 96; c.height = 96;
      const g = c.getContext('2d');
      const img = g.createImageData(96, 96);
      const d = img.data;
      let s = 1337;
      for (let i = 0; i < d.length; i += 4) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        const v = s >>> 24;
        d[i] = d[i + 1] = d[i + 2] = v;
        d[i + 3] = 255;
      }
      g.putImageData(img, 0, 0);
      document.documentElement.style.setProperty('--grain-img', 'url("' + c.toDataURL('image/png') + '")');
    } catch (_) {}
  }

  const cloneView = (v) => ({
    presetId: v.presetId, paletteMode: v.paletteMode, accent: v.accent,
    mouseMode: v.mouseMode, params: Object.assign({}, v.params)
  });
  const viewSnapshot = () => cloneView(state);
  const clampNum = (s, min, max, def) => {
    const n = parseFloat(s);
    return isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
  };
  const presetDefaults = (preset) => ({
    density: A.DEFAULT_PARAMS.density,
    speed: A.DEFAULT_PARAMS.speed,
    contrast: A.DEFAULT_PARAMS.contrast,
    glow: preset && typeof preset.glow === 'number' ? preset.glow : A.DEFAULT_PARAMS.glow,
    grain: A.DEFAULT_PARAMS.grain,
    originalColors: state.params.originalColors
  });

  function accentForView(view, preset) {
    const p = preset || presets.find((x) => x.id === view.presetId) || presets[0];
    if (view.paletteMode === 'custom') return view.accent || '#7de3c3';
    if (view.paletteMode === 'neon') return '#ff2bd6';
    if (view.paletteMode === 'warm') return '#ff7a18';
    if (view.paletteMode === 'cold') return '#12a5cf';
    if (view.paletteMode === 'rainbow') return '#ffe14d';
    if (view.paletteMode === 'mono') return '#d4d8e0';
    return p.accent;
  }

  /* ── отмена отложенных таймеров слайдеров ───────────────── */
  function cancelPendingSliders() {
    for (const tid of pendingSliderTimers.values()) clearTimeout(tid);
    pendingSliderTimers.clear();
  }

  /* ── история изменений вида (только вид, не данные) ────── */
  const past = [], future = [];
  const HISTORY_MAX = 40;
  function pushHistory() {
    past.push(viewSnapshot());
    if (past.length > HISTORY_MAX) past.shift();
    future.length = 0;
    updateHistoryButtons();
  }
  function updateHistoryButtons() {
    const u = $('btnUndo'), r = $('btnRedo');
    u.disabled = !past.length;
    r.disabled = !future.length;
  }
  function undo() {
    if (!past.length) { toast('Отменять нечего'); return; }
    cancelPendingSliders();
    future.push(viewSnapshot());
    setView(past.pop(), { silent: true });
    commit();
    toast('Отменено · Ctrl+Shift+Z вернёт');
  }
  function redo() {
    if (!future.length) { toast('Возвращать нечего'); return; }
    cancelPendingSliders();
    past.push(viewSnapshot());
    setView(future.pop(), { silent: true });
    commit();
    toast('Возвращено');
  }
  function resetView() {
    cancelPendingSliders();
    pushHistory();
    setView(DEFAULT_VIEW);
    commit();
    toast('Вид сброшен · мои обои и избранное на месте');
  }
  function resetPresetParams() {
    cancelPendingSliders();
    pushHistory();
    const defs = presetDefaults(currentPreset());
    Object.assign(state.params, defs);
    engine.setParams(defs);
    syncControls();
    commit();
    toast('Параметры поля сброшены к авторским');
  }

  /* ── ссылка с состоянием (короткая: пишем только отличия) ── */
  function safeDecode(s) {
    try { return decodeURIComponent(s); } catch (_) { return ''; }
  }
  function parseHash() {
    const h = location.hash.replace(/^#/, '');
    if (!h) return null;
    const parts = h.split('&');
    if (!presets.some((p) => p.id === parts[0])) return null;
    /* короткая ссылка меняет только поле, не сбрасывая настройки */
    if (parts.length === 1) return { presetId: parts[0] };
    const v = cloneView(DEFAULT_VIEW);
    v.presetId = parts[0];
    for (const part of parts.slice(1)) {
      const eq = part.indexOf('=');
      if (eq < 0) continue;
      const k = part.slice(0, eq), raw = safeDecode(part.slice(eq + 1));
      if (!raw) continue;
      if (k === 'palette' && A.PALETTE_MODES.some((m) => m.id === raw)) v.paletteMode = raw;
      else if (k === 'accent' && /^#[0-9a-f]{6}$/i.test(raw)) v.accent = raw.toLowerCase();
      else if (k === 'mouse' && ['glow', 'ripple', 'void', 'off'].indexOf(raw) >= 0) v.mouseMode = raw;
      else if (k === 'density') v.params.density = clampNum(raw, 7, 22, 11);
      else if (k === 'speed') v.params.speed = clampNum(raw, 0, 3, 1);
      else if (k === 'contrast') v.params.contrast = clampNum(raw, 0.4, 2.2, 1);
      else if (k === 'glow') v.params.glow = clampNum(raw, 0, 1.4, 0.35);
      else if (k === 'grain') v.params.grain = clampNum(raw, 0, 0.6, 0.12);
      else if (k === 'originalColors' && /^(0|1)$/.test(raw)) v.params.originalColors = raw === '1';
    }
    return v;
  }
  function viewHash() {
    const p = state.params, d = DEFAULT_VIEW.params;
    const segs = [state.presetId];
    if (state.paletteMode !== DEFAULT_VIEW.paletteMode) segs.push('palette=' + state.paletteMode);
    if (state.paletteMode === 'custom' || state.accent !== DEFAULT_VIEW.accent) {
      segs.push('accent=' + encodeURIComponent(state.accent));
    }
    if (state.mouseMode !== DEFAULT_VIEW.mouseMode) segs.push('mouse=' + state.mouseMode);
    if (p.density !== d.density) segs.push('density=' + p.density);
    if (p.speed !== d.speed) segs.push('speed=' + p.speed);
    if (p.contrast !== d.contrast) segs.push('contrast=' + p.contrast);
    if (p.glow !== d.glow) segs.push('glow=' + p.glow);
    if (p.grain !== d.grain) segs.push('grain=' + p.grain);
    if (state.presetId === 'media' && p.originalColors) segs.push('originalColors=1');
    return '#' + segs.join('&');
  }
  function updateHash() {
    const h = viewHash();
    if (location.hash === h) return;
    try { history.replaceState(null, '', h); } catch (_) { /* file:// или sandbox */ }
  }
  async function shareLink() {
    const url = location.href.split('#')[0] + viewHash();
    let ok = false;
    try { await navigator.clipboard.writeText(url); ok = true; } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.cssText = 'position:fixed;left:-9999px;opacity:0';
      document.body.appendChild(ta); ta.select();
      try { ok = document.execCommand('copy'); } catch (_) {}
      ta.remove();
    }
    if (ok) toast('Ссылка скопирована — откроется ровно этот вид', 3200);
    else showShareFallback(url);
  }
  function showShareFallback(url) {
    lastModalOpener = document.activeElement;
    const input = $('shareUrl');
    input.value = url;
    $('shareSheet').hidden = false;
    document.body.classList.add('has-modal');
    input.focus(); input.select();
  }
  function closeShareSheet() {
    $('shareSheet').hidden = true;
    updateModalBodyClass();
    if (lastModalOpener && lastModalOpener.focus) { lastModalOpener.focus(); lastModalOpener = null; }
  }

  /* ── сохранение / восстановление ───────────────────────── */
  function sanitizeView(r) {
    const v = cloneView(DEFAULT_VIEW);
    if (!r || typeof r !== 'object') return v;
    if (r.presetId && presets.some((p) => p.id === r.presetId)) v.presetId = r.presetId;
    if (r.paletteMode && A.PALETTE_MODES.some((m) => m.id === r.paletteMode)) v.paletteMode = r.paletteMode;
    if (typeof r.accent === 'string' && /^#[0-9a-f]{6}$/i.test(r.accent)) v.accent = r.accent.toLowerCase();
    if (['glow', 'ripple', 'void', 'off'].indexOf(r.mouseMode) >= 0) v.mouseMode = r.mouseMode;
    if (r.params && typeof r.params === 'object') {
      const bounds = { density: [7, 22], speed: [0, 3], contrast: [0.4, 2.2], glow: [0, 1.4], grain: [0, 0.6] };
      for (const k of Object.keys(v.params)) {
        const val = r.params[k];
        if (k === 'originalColors') { if (typeof val === 'boolean') v.params[k] = val; }
        else if (typeof val === 'number' && isFinite(val) && bounds[k]) {
          v.params[k] = Math.min(bounds[k][1], Math.max(bounds[k][0], val));
        }
      }
    }
    return v;
  }
  function sanitizeSlots(arr) {
    if (!Array.isArray(arr)) return [];
    const out = [];
    for (let i = 0; i < arr.length && out.length < MAX_SLOTS; i++) {
      const s = arr[i];
      if (!s || typeof s !== 'object' || typeof s.name !== 'string' || !s.view) continue;
      const name = s.name.trim().slice(0, 28);
      if (!name) continue;
      out.push({
        id: typeof s.id === 'string' ? s.id : ('s' + Date.now() + '-' + i),
        name,
        view: sanitizeView(s.view),
        created: typeof s.created === 'number' ? s.created : Date.now()
      });
    }
    return out;
  }
  function loadState() {
    let hasSaved = false;
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (raw && typeof raw === 'object') {
        hasSaved = true;
        Object.assign(state, sanitizeView(raw));
        state.customSlots = sanitizeSlots(raw.customSlots);
        if (Array.isArray(raw.favorites)) state.favorites = raw.favorites.filter((id) => presets.some((p) => p.id === id)).slice(0, 30);
        if (Array.isArray(raw.recents)) state.recents = raw.recents.filter((id) => presets.some((p) => p.id === id)).slice(0, 10);
        state.favOnly = !!raw.favOnly;
        if (raw.mediaFit === 'cover' || raw.mediaFit === 'contain') state.mediaFit = raw.mediaFit;
        state.mediaInvert = !!raw.mediaInvert;
        if (A.MEDIA_CHARSETS && A.MEDIA_CHARSETS[raw.mediaCharset]) state.mediaCharset = raw.mediaCharset;
      }
    } catch (_) {}

    const fromHash = parseHash();
    if (fromHash) Object.assign(state, fromHash);
    else if (!hasSaved && prefersReducedMotion()) {
      state.params.speed = 0.25;
      state.params.grain = 0;
    }

    if (state.presetId === 'media' && !A.Media.ready) state.presetId = 'dark';
    if (state.presetId !== 'media') lastNonMediaPreset = state.presetId;
  }
  function saveState() {
    showSaved('saving');
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
      showSaved('saved');
      return true;
    } catch (_) {
      showSaved('error');
      toast('Не удалось сохранить настройки в браузере', 4200);
      return false;
    }
  }
  let commitTimer;
  function commit() {
    showSaved('saving');
    clearTimeout(commitTimer);
    commitTimer = setTimeout(() => { updateHash(); saveState(); }, 160);
  }

  /* ── мелкие утилиты ────────────────────────────────────── */
  let toastTimer;
  function toast(msg, ms, action) {
    const t = $('toast'), text = $('toastText'), btn = $('toastAction');
    text.textContent = msg;
    if (action && action.label && typeof action.onClick === 'function') {
      toastActionCb = action.onClick;
      btn.textContent = action.label;
      btn.hidden = false;
      t.classList.add('is-actionable');
    } else {
      toastActionCb = null;
      btn.hidden = true;
      t.classList.remove('is-actionable');
    }
    t.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      t.classList.remove('is-on', 'is-actionable');
      toastActionCb = null;
    }, ms || (action ? 5200 : 2400));
  }
  const pad2 = (n) => String(n).padStart(2, '0');
  const fmtTime = (sec) => {
    const s = Math.max(0, Math.floor(sec || 0));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  };
  function flash() {
    const c = $('wall');
    c.classList.remove('is-swap');
    void c.offsetWidth;
    c.classList.add('is-swap');
  }
  let savedTimer;
  function showSaved(status) {
    const s = $('saved');
    clearTimeout(savedTimer);
    s.classList.add('is-on');
    s.classList.toggle('is-error', status === 'error');
    s.textContent = status === 'saving' ? 'Сохраняем…' : status === 'error' ? 'Не сохранено' : 'Сохранено';
    s.title = status === 'error' ? 'Браузер не разрешил сохранить настройки локально' : '';
    if (status !== 'saving') {
      savedTimer = setTimeout(() => s.classList.remove('is-on'), status === 'error' ? 4500 : 1500);
    }
  }
  function updateModalBodyClass() {
    const open = !$('shortcuts').hidden || !$('shareSheet').hidden;
    document.body.classList.toggle('has-modal', open);
  }
  let idleTimer;
  function wake() {
    document.body.classList.remove('is-idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (document.body.classList.contains('cinema')) return;
      if (document.body.classList.contains('is-recording')) return;
      if (document.body.classList.contains('has-modal')) return;
      if (!$('slotForm').hidden) return;
      document.body.classList.add('is-idle');
    }, 5200);
  }
  let introGone = false;
  function dismissIntro() {
    if (introGone) return;
    introGone = true;
    document.body.classList.remove('is-intro');
  }
  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 8000);
  }
  function desktopPanelInset() {
    const collapsed = document.body.classList.contains('panel-collapsed');
    const cinema = document.body.classList.contains('cinema');
    if (collapsed || cinema || global.innerWidth <= 720) return 0;
    return global.innerWidth <= 960 ? 316 : 344;
  }
  function updatePanelInset() {
    engine.setMediaOptions({ insetRight: desktopPanelInset() });
  }

  /* ── тема интерфейса следует за активным видом ──────────── */
  function applyTheme(p) {
    const accent = accentForView(state, p);
    const rgb = A.parseColor(accent);
    const root = document.documentElement.style;
    root.setProperty('--accent', accent);
    root.setProperty('--accent-soft', 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',.18)');
    root.setProperty('--bg', p.bg);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', p.bg);
  }

  /* ── мини-превью карточек: статичные и живые под курсором ─ */
  const hoverSessions = new Map();
  function stopAllHover() {
    for (const card of hoverSessions.keys()) stopHover(card, false);
  }
  function previewOpts(canvas) {
    return {
      paletteMode: state.paletteMode,
      accent: state.accent,
      width: canvas && canvas.clientWidth ? canvas.clientWidth : (global.innerWidth <= 720 ? 96 : 138),
      height: canvas && canvas.clientHeight ? canvas.clientHeight : (global.innerWidth <= 720 ? 34 : 42)
    };
  }
  function stopHover(card, restore) {
    const s = hoverSessions.get(card);
    if (!s) return;
    cancelAnimationFrame(s.raf);
    hoverSessions.delete(card);
    if (restore !== false && !card.hidden) {
      const p = presets.find((x) => x.id === card.dataset.id);
      const c = card.querySelector('canvas');
      if (p && !(p.media && !A.Media.ready)) A.renderPreview(c, p, previewOpts(c));
      else drawMediaPlaceholder(c);
    }
  }
  function startHover(card, p) {
    if (prefersReducedMotion() || (p.media && !A.Media.ready)) return;
    stopHover(card, false);
    const c = card.querySelector('canvas');
    const pv = A.createPreview(c, p, previewOpts(c));
    pv.render(3.7);
    let last = 0;
    const tick = (now) => {
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 30;
      last = now;
      pv.advance(dt * Math.max(0.25, state.params.speed || 0.25));
      const s = hoverSessions.get(card);
      if (s) s.raf = requestAnimationFrame(tick);
    };
    hoverSessions.set(card, { pv, raf: requestAnimationFrame(tick) });
  }
  function drawMediaPlaceholder(c) {
    const dpr = Math.min(global.devicePixelRatio || 1, 2);
    const W = Math.max(60, Math.round(c.clientWidth || (global.innerWidth <= 720 ? 96 : 138)));
    const H = Math.max(28, Math.round(c.clientHeight || (global.innerWidth <= 720 ? 34 : 42)));
    c.width = Math.round(W * dpr);
    c.height = Math.round(H * dpr);
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#040407'; g.fillRect(0, 0, W, H);
    const accent = accentForView(state, currentPreset());
    const chars = '.:-=+*#%@';
    g.font = '9px monospace'; g.fillStyle = 'rgba(238,241,247,.16)';
    for (let y = 0; y < Math.ceil(H / 8); y++) {
      let s = '';
      for (let x = 0; x < Math.ceil(W / 6); x++) s += chars[(x * 7 + y * 13) % chars.length];
      g.fillText(s, 0, 8 + y * 8);
    }
    g.fillStyle = 'rgba(4,4,7,.72)'; g.fillRect(0, 0, W, H);
    g.fillStyle = accent;
    g.font = (H < 38 ? '8.5px' : '9.5px') + ' monospace';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const label = A.Media.ready ? '↥ ЗАМЕНИТЬ' : (W < 116 ? '↥ ФАЙЛ' : '↥ ФАЙЛ → ASCII');
    g.fillText(label, W / 2, H / 2);
  }
  function renderCardPreview(card) {
    const p = presets.find((x) => x.id === card.dataset.id);
    if (!p) return;
    if (card.hidden) { dirtyPreviews.add(p.id); return; }
    dirtyPreviews.delete(p.id);
    const c = card.querySelector('canvas');
    if (p.media && !A.Media.ready) drawMediaPlaceholder(c);
    else A.renderPreview(c, p, previewOpts(c));
  }
  function refreshPreviews() {
    stopAllHover();
    Array.prototype.forEach.call($('presetGrid').children, renderCardPreview);
  }
  let previewTimer;
  function refreshPreviewsSoon() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(refreshPreviews, 200);
  }

  /* ── карточки обоев (валидный div + две sibling-кнопки) ─── */
  function buildCards() {
    stopAllHover();
    const grid = $('presetGrid');
    grid.innerHTML = '';
    presets.forEach((p, i) => {
      const card = document.createElement('div');
      card.className = 'preset-card';
      card.dataset.id = p.id;

      const main = document.createElement('button');
      main.type = 'button'; main.className = 'preset-card__main';
      main.title = p.name + ' — ' + p.desc;
      const c = document.createElement('canvas');
      const foot = document.createElement('div'); foot.className = 'preset-card__foot';
      const name = document.createElement('span'); name.className = 'preset-card__name'; name.textContent = p.name;
      const num = document.createElement('span'); num.className = 'preset-card__num'; num.textContent = pad2(i + 1);
      foot.appendChild(name); foot.appendChild(num);
      main.appendChild(c); main.appendChild(foot);

      const fav = document.createElement('button');
      fav.type = 'button'; fav.className = 'preset-card__fav';
      fav.setAttribute('aria-label', 'В избранное: ' + p.name);
      fav.title = 'В избранное';
      fav.textContent = '★';
      fav.addEventListener('click', (e) => { e.stopPropagation(); toggleFav(p.id); });

      card.appendChild(main); card.appendChild(fav);
      card.addEventListener('mouseenter', () => startHover(card, p));
      card.addEventListener('mouseleave', () => stopHover(card));
      main.addEventListener('click', () => {
        dismissIntro(); wake();
        if (p.media && !A.Media.ready) {
          $('mediaInput').click();
          toast('Выберите фото или видео — превратим в ASCII');
          return;
        }
        applyPreset(p.id);
      });
      grid.appendChild(card);
    });
    applyFilter();
  }
  function updateActiveCards() {
    Array.prototype.forEach.call($('presetGrid').children, (card) => {
      const on = card.dataset.id === state.presetId;
      card.classList.toggle('is-on', on);
      const main = card.querySelector('.preset-card__main');
      if (main) main.setAttribute('aria-pressed', String(on));
    });
  }
  function applyFilter() {
    const favs = state.favorites;
    let visible = 0;
    Array.prototype.forEach.call($('presetGrid').children, (card) => {
      const id = card.dataset.id;
      const isFav = favs.indexOf(id) >= 0;
      const wasHidden = card.hidden;
      const show = !state.favOnly || isFav;
      card.hidden = !show;
      if (show) {
        visible++;
        if (wasHidden && dirtyPreviews.has(id)) renderCardPreview(card);
      }
      const f = card.querySelector('.preset-card__fav');
      f.classList.toggle('is-on', isFav);
      f.setAttribute('aria-pressed', String(isFav));
    });
    const ff = $('favFilter');
    ff.classList.toggle('is-on', state.favOnly);
    ff.setAttribute('aria-pressed', String(state.favOnly));
    $('favCount').textContent = favs.length;
    let empty = $('favEmpty');
    if (!empty) {
      empty = document.createElement('p');
      empty.id = 'favEmpty'; empty.className = 'shelf-empty';
      empty.appendChild(document.createTextNode('Избранного пока нет. '));
      const showAll = document.createElement('button');
      showAll.type = 'button'; showAll.className = 'text-btn';
      showAll.textContent = 'Показать все обои';
      showAll.addEventListener('click', () => {
        state.favOnly = false;
        applyFilter(); saveState(); wake();
        $('favFilter').focus();
      });
      empty.appendChild(showAll);
      $('presetGrid').after(empty);
    }
    empty.hidden = visible > 0;
  }
  function toggleFav(id) {
    const i = state.favorites.indexOf(id);
    if (i >= 0) state.favorites.splice(i, 1);
    else state.favorites.push(id);
    applyFilter(); saveState();
    toast(i >= 0 ? 'Убрано из избранного' : 'Добавлено в избранное');
  }
  function touchRecents(id) {
    state.recents = [id].concat(state.recents.filter((x) => x !== id)).slice(0, 8);
  }
  function updateRecents() {
    const ids = state.recents.filter((id) => id !== state.presetId && presets.some((p) => p.id === id)).slice(0, 5);
    const box = $('recents'), chips = $('recentChips');
    box.hidden = !ids.length;
    chips.innerHTML = '';
    ids.forEach((id) => {
      const p = presets.find((x) => x.id === id);
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'recent-chip'; b.textContent = p.name;
      b.addEventListener('click', () => applyPreset(id));
      chips.appendChild(b);
    });
  }

  /* ── «мои обои» ────────────────────────────────────────── */
  function defaultSlotName() {
    const pal = A.PALETTE_MODES.find((m) => m.id === state.paletteMode);
    const base = presets[indexOfCurrent()].name + ' · ' + (pal ? pal.name : 'свой цвет');
    let n = base, i = 2;
    while (state.customSlots.some((s) => s.name === n)) n = base + ' ' + i++;
    return n;
  }
  function startRenameSlot(s, row, nameEl) {
    const input = document.createElement('input');
    input.type = 'text'; input.className = 'slot__rename-input';
    input.value = s.name; input.maxLength = 28;
    input.setAttribute('aria-label', 'Новое название слота');
    row.replaceChild(input, nameEl);
    input.focus(); input.select();
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      if (save) {
        const next = input.value.trim().slice(0, 28);
        if (next) { s.name = next; saveState(); toast('Переименовано: ' + next); }
      }
      updateSlots();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.stopPropagation(); finish(false); }
    });
    input.addEventListener('blur', () => finish(true));
  }
  function updateSlots() {
    const list = $('slotList');
    list.innerHTML = '';
    $('slotEmpty').hidden = state.customSlots.length > 0;
    $('btnAddSlot').disabled = state.customSlots.length >= MAX_SLOTS;
    $('btnAddSlot').title = state.customSlots.length >= MAX_SLOTS
      ? 'Достигнут лимит (' + MAX_SLOTS + ' слотов)' : 'Сохранить вид';
    $('btnExportSlots').disabled = state.customSlots.length === 0;

    state.customSlots.forEach((s, idx) => {
      const p = presets.find((x) => x.id === s.view.presetId) || presets[0];
      const row = document.createElement('div'); row.className = 'slot';
      const dot = document.createElement('span'); dot.className = 'slot__dot';
      dot.style.background = accentForView(s.view, p);
      const name = document.createElement('span'); name.className = 'slot__name'; name.textContent = s.name;
      name.title = p.name + ' · ' + s.name;
      const use = document.createElement('button'); use.type = 'button'; use.className = 'slot__use'; use.textContent = 'Открыть';
      use.addEventListener('click', () => {
        cancelPendingSliders();
        pushHistory();
        if (s.view.presetId === 'media' && !A.Media.ready) {
          setView(Object.assign({}, s.view, { presetId: 'dark' }));
          toast('Слот применён без медиа (файл не хранится в браузере)', 3600);
        } else {
          setView(s.view);
          toast('Применено: ' + s.name);
        }
        commit();
      });
      const edit = document.createElement('button'); edit.type = 'button'; edit.className = 'slot__edit';
      edit.textContent = '✎'; edit.title = 'Переименовать'; edit.setAttribute('aria-label', 'Переименовать ' + s.name);
      edit.addEventListener('click', () => startRenameSlot(s, row, name));
      const del = document.createElement('button'); del.type = 'button'; del.className = 'slot__del'; del.textContent = '×';
      del.title = 'Удалить'; del.setAttribute('aria-label', 'Удалить ' + s.name);
      del.addEventListener('click', () => {
        const removed = s;
        state.customSlots = state.customSlots.filter((x) => x !== s);
        updateSlots(); saveState();
        toast('Удалено: ' + removed.name, 5200, {
          label: 'Вернуть',
          onClick() {
            if (state.customSlots.length >= MAX_SLOTS) { toast('Список полон'); return; }
            state.customSlots.splice(Math.min(idx, state.customSlots.length), 0, removed);
            updateSlots(); saveState();
            toast('Слот восстановлен');
          }
        });
      });
      row.appendChild(dot); row.appendChild(name); row.appendChild(use); row.appendChild(edit); row.appendChild(del);
      list.appendChild(row);
    });
  }
  function openSlotForm() {
    if (state.customSlots.length >= MAX_SLOTS) {
      toast('Лимит ' + MAX_SLOTS + ' слотов — удалите ненужный', 3200);
      return;
    }
    const f = $('slotForm'), input = $('slotName');
    f.hidden = false;
    input.value = defaultSlotName();
    input.focus(); input.select();
    wake();
  }
  function closeSlotForm(returnFocus) {
    $('slotForm').hidden = true;
    if (returnFocus) $('btnAddSlot').focus();
  }
  function saveSlot(e) {
    e.preventDefault();
    if (state.customSlots.length >= MAX_SLOTS) {
      closeSlotForm();
      toast('Лимит ' + MAX_SLOTS + ' слотов — удалите ненужный', 3200);
      return;
    }
    const name = ($('slotName').value || '').trim() || defaultSlotName();
    state.customSlots.push({ id: 's' + Date.now(), name: name.slice(0, 28), view: viewSnapshot(), created: Date.now() });
    closeSlotForm(); updateSlots(); saveState();
    const note = state.presetId === 'media' ? ' (без самого файла)' : '';
    toast('Сохранено: ' + name + note, 3200);
  }
  function exportSlots() {
    if (!state.customSlots.length) return;
    const blob = new Blob([JSON.stringify({ app: 'ascii-live', version: 1, slots: state.customSlots }, null, 2)], { type: 'application/json' });
    download(blob, 'ascii-live-slots-' + Date.now() + '.json');
    toast('Слоты экспортированы (' + state.customSlots.length + ')');
  }
  async function importSlots(file) {
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const raw = Array.isArray(data) ? data : (data && Array.isArray(data.slots) ? data.slots : null);
      if (!raw) throw new Error('Неверный формат файла');
      const incoming = sanitizeSlots(raw);
      if (!incoming.length) throw new Error('Нет корректных слотов');
      const room = MAX_SLOTS - state.customSlots.length;
      if (room <= 0) { toast('Список полон (' + MAX_SLOTS + ' слотов)'); return; }
      const added = incoming.slice(0, room);
      state.customSlots = state.customSlots.concat(added);
      updateSlots(); saveState();
      toast('Импортировано слотов: ' + added.length + (incoming.length > room ? ' (достигнут лимит)' : ''));
    } catch (err) {
      toast('Ошибка импорта: ' + (err.message || 'не удалось прочитать JSON'), 3800);
    }
  }

  /* ── палитры ───────────────────────────────────────────── */
  function gradient(stops) { return 'linear-gradient(90deg,' + stops.join(',') + ')'; }
  function buildPalettes() {
    const row = $('paletteRow');
    row.innerHTML = '';
    A.PALETTE_MODES.forEach((m) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'pal-chip'; b.dataset.id = m.id;
      const bar = document.createElement('span'); bar.className = 'pal-chip__bar';
      bar.style.background = gradient(m.stops || ['#000000', state.accent, '#ffffff']);
      const label = document.createElement('span'); label.textContent = m.name;
      b.appendChild(bar); b.appendChild(label);
      b.addEventListener('click', () => {
        pushHistory();
        state.paletteMode = m.id;
        engine.setPalette(m.id, state.accent);
        applyTheme(currentPreset());
        updatePalettes(); refreshPreviews(); commit(); wake();
      });
      row.appendChild(b);
    });
  }
  function updatePalettes() {
    Array.prototype.forEach.call($('paletteRow').children, (b) => {
      const on = b.dataset.id === state.paletteMode;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
      if (b.dataset.id === 'custom') b.querySelector('.pal-chip__bar').style.background = gradient(['#000000', state.accent, '#ffffff']);
    });
  }

  /* ── слайдеры ──────────────────────────────────────────── */
  const SLIDERS = [
    { id: 'density', key: 'density', fmt: (v) => Math.round(v) + ' px', vtext: (v) => Math.round(v) + ' пикселей', debounce: 90 },
    { id: 'speed', key: 'speed', fmt: (v) => Number(v).toFixed(2).replace(/0$/, '') + '×', vtext: (v) => Number(v) === 0 ? 'Стоп' : Number(v).toFixed(2).replace(/0$/, '') + ' раза' },
    { id: 'contrast', key: 'contrast', fmt: (v) => Number(v).toFixed(2), vtext: (v) => 'Контраст ' + Number(v).toFixed(2) },
    { id: 'glow', key: 'glow', fmt: (v) => Math.round(v * 100) + '%', vtext: (v) => Math.round(v * 100) + ' процентов' },
    { id: 'grain', key: 'grain', fmt: (v) => Math.round(v * 100) + '%', vtext: (v) => Math.round(v * 100) + ' процентов' }
  ];
  function fillTrack(el) {
    const pct = ((+el.value - +el.min) / (+el.max - +el.min)) * 100;
    el.style.setProperty('--fill', pct + '%');
  }
  let sliderGesture = null;
  function beginSliderGesture() {
    if (!sliderGesture) { pushHistory(); sliderGesture = {}; }
    clearTimeout(sliderGesture.timer);
    sliderGesture.timer = setTimeout(() => { sliderGesture = null; }, 700);
  }
  function bindSliders() {
    SLIDERS.forEach((s) => {
      const el = $(s.id), out = $(s.id + 'Val');
      const apply = () => {
        pendingSliderTimers.delete(s.key);
        const v = +el.value;
        state.params[s.key] = v;
        engine.setParams({ [s.key]: v });
      };
      el.addEventListener('input', () => {
        beginSliderGesture();
        out.textContent = s.fmt(el.value);
        el.setAttribute('aria-valuetext', s.vtext(el.value));
        fillTrack(el);
        if (s.debounce) {
          const prev = pendingSliderTimers.get(s.key);
          if (prev) clearTimeout(prev);
          pendingSliderTimers.set(s.key, setTimeout(apply, s.debounce));
        } else apply();
        commit(); wake();
      });
      el.addEventListener('dblclick', () => {
        const defs = presetDefaults(currentPreset());
        const defVal = defs[s.key];
        if (state.params[s.key] === defVal) return;
        const prev = pendingSliderTimers.get(s.key);
        if (prev) { clearTimeout(prev); pendingSliderTimers.delete(s.key); }
        pushHistory();
        el.value = defVal;
        out.textContent = s.fmt(defVal);
        el.setAttribute('aria-valuetext', s.vtext(defVal));
        fillTrack(el);
        state.params[s.key] = defVal;
        engine.setParams({ [s.key]: defVal });
        commit(); wake();
        toast('Сброшено: ' + s.fmt(defVal), 1600);
      });
    });
  }

  /* ── применение состояния ──────────────────────────────── */
  function indexOfCurrent() {
    const i = presets.findIndex((p) => p.id === state.presetId);
    return i < 0 ? 0 : i;
  }
  function currentPreset() { return presets[indexOfCurrent()]; }
  function updateHud() {
    const i = indexOfCurrent(), p = presets[i];
    $('nowIndex').textContent = pad2(i + 1);
    $('nowName').textContent = p.name;
    $('nowDesc').textContent = p.desc;
    $('panelPresetLabel').textContent = pad2(i + 1) + ' · ' + p.name;
  }
  function syncMediaControls() {
    Array.prototype.forEach.call($('mediaFit').children, (b) => {
      const on = b.dataset.fit === state.mediaFit;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    $('originalColors').checked = !!state.params.originalColors;
    $('mediaInvert').checked = !!state.mediaInvert;
    $('mediaCharset').value = state.mediaCharset;
    $('videoControls').hidden = !A.Media.isVideo;
    if (A.Media.isVideo) {
      $('vidPlay').textContent = A.Media.paused ? '▶' : '⏸';
      $('vidMute').textContent = A.Media.muted ? '🔇' : '🔊';
      $('vidTime').textContent = fmtTime(A.Media.currentTime);
      const dur = A.Media.duration;
      $('vidSeek').value = dur > 0 ? ((A.Media.currentTime / dur) * 100).toFixed(1) : 0;
    }
  }
  function syncControls() {
    SLIDERS.forEach((s) => {
      const el = $(s.id);
      el.value = state.params[s.key];
      $(s.id + 'Val').textContent = s.fmt(el.value);
      el.setAttribute('aria-valuetext', s.vtext(el.value));
      fillTrack(el);
    });
    $('accentColor').value = state.accent;
    $('accentHex').textContent = state.accent.toUpperCase();
    $('accentSwatch').style.background = state.accent;
    Array.prototype.forEach.call($('mouseModes').children, (b) => {
      const on = b.dataset.mode === state.mouseMode;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    syncMediaControls();
    updatePalettes();
    updateHistoryButtons();
  }
  /* полное приведение движка и интерфейса к state за ОДИН проход */
  function renderState(opts) {
    opts = opts || {};
    let p = presets.find((x) => x.id === state.presetId);
    if (!p || (p.media && !A.Media.ready)) { p = presets[0]; state.presetId = p.id; }
    if (p.id !== 'media') lastNonMediaPreset = p.id;
    if (A.MEDIA_PRESET && A.MEDIA_PRESET.setCharset) A.MEDIA_PRESET.setCharset(state.mediaCharset);
    engine.mediaFit = state.mediaFit;
    engine.mediaInvert = state.mediaInvert;
    engine.mediaCharset = state.mediaCharset;
    engine.viewInsetRight = desktopPanelInset();
    engine.applyView({
      preset: p,
      params: state.params,
      paletteMode: state.paletteMode,
      accent: state.accent,
      mouseMode: state.mouseMode
    });
    applyTheme(p);
    syncControls();
    updateActiveCards();
    applyFilter();
    updateRecents();
    updateHud();
    updateSlots();
    if (!opts.skipPreviews) refreshPreviews();
    if (!opts.silent) flash();
  }
  function setView(v, opts) {
    cancelPendingSliders();
    Object.assign(state, cloneView(v));
    renderState(opts);
  }

  function applyPreset(id, opts) {
    opts = opts || {};
    const p = presets.find((x) => x.id === id);
    if (!p) return;
    if (p.media && !A.Media.ready) {
      $('mediaInput').click();
      toast('Сначала выберите фото или видео');
      return;
    }
    if (id === state.presetId && !opts.force) return;
    cancelPendingSliders();
    if (!opts.noHistory) pushHistory();
    state.presetId = id;
    touchRecents(id);
    renderState(opts);
    commit();
    if (!opts.silent) toast(p.name + ' · ' + p.desc);
  }
  function cycle(dir) {
    let i = indexOfCurrent();
    const n = presets.length;
    for (let k = 0; k < n; k++) {
      i = (i + dir + n) % n;
      if (!presets[i].media || A.Media.ready) break;
    }
    applyPreset(presets[i].id);
    dismissIntro();
  }

  const RANDOM_FIELDS = {
    dark:    { palettes: ['custom', 'neon', 'rainbow', 'warm', 'author'],   density: [10, 18], moods: [1, 2], contrast: [0.4, 0.5] },
    matrix:  { palettes: ['author', 'mono', 'neon', 'cold', 'custom'],     density: [9, 16] },
    fire:    { palettes: ['author', 'warm', 'neon', 'custom'],             density: [9, 18] },
    ocean:   { palettes: ['author', 'cold', 'neon', 'custom'],             density: [10, 18] },
    plasma:  { palettes: ['author', 'neon', 'rainbow', 'custom'],          density: [9, 16] },
    nebula:  { palettes: ['custom', 'neon', 'rainbow', 'warm', 'author'],   density: [9, 17], contrast: [0.4, 0.5] },
    glitch:  { palettes: ['author', 'mono', 'neon', 'cold', 'custom'],     density: [9, 16], contrast: [0.7, 1.0] },
    flows:   { palettes: ['author', 'cold', 'neon', 'custom'],             density: [9, 17] },
    media:   { palettes: ['author', 'custom', 'mono', 'neon', 'warm', 'cold'], density: [8, 14] }
  };
  const RANDOM_MOODS = [
    { speed: [0.5, 0.9],   contrast: [0.9, 1.2],  glow: [0.25, 0.5],  grain: [0.08, 0.18] },
    { speed: [0.95, 1.25], contrast: [1.1, 1.45], glow: [0.4, 0.65],  grain: [0.14, 0.28] },
    { speed: [1.3, 2.0],   contrast: [1.3, 1.7],  glow: [0.55, 0.9],  grain: [0.22, 0.4] }
  ];

  function randomPreset() {
    cancelPendingSliders();
    const recent = state.recents.slice(0, 2);
    let pool = presets.filter((p) => (!p.media || A.Media.ready) && p.id !== state.presetId && recent.indexOf(p.id) < 0);
    if (!pool.length) pool = presets.filter((p) => (!p.media || A.Media.ready) && p.id !== state.presetId);
    if (!pool.length) pool = presets.filter((p) => !p.media || A.Media.ready);
    if (!pool.length) return;

    const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
    const rnd = (min, max, step) => +((Math.round((min + Math.random() * (max - min)) / step) * step).toFixed(2));
    const rndInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1));
    const randomAccent = () => {
      const h = Math.random(), s = 0.55 + Math.random() * 0.4, l = 0.45 + Math.random() * 0.25;
      const f = (n) => {
        const k = (n + h * 12) % 12, a = s * Math.min(l, 1 - l);
        return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
      };
      const hex = (v) => Math.round(v * 255).toString(16).padStart(2, '0');
      return '#' + hex(f(0)) + hex(f(8)) + hex(f(4));
    };

    const presetId = pick(pool).id;
    const field = RANDOM_FIELDS[presetId] || RANDOM_FIELDS.dark;
    const mood = pick((field.moods || [0, 1, 2]).map((i) => RANDOM_MOODS[i]));
    const contrastRange = field.contrast || mood.contrast;
    const view = {
      presetId,
      paletteMode: pick(field.palettes),
      accent: randomAccent(),
      mouseMode: pick(['glow', 'ripple']),
      params: {
        density: rndInt(field.density[0], field.density[1]),
        speed: rnd(mood.speed[0], mood.speed[1], 0.05),
        contrast: rnd(contrastRange[0], contrastRange[1], 0.05),
        glow: rnd(mood.glow[0], mood.glow[1], 0.05),
        grain: rnd(mood.grain[0], mood.grain[1], 0.02),
        originalColors: state.params.originalColors
      }
    };

    pushHistory();
    Object.assign(state, view);
    touchRecents(state.presetId);
    renderState();
    commit();
    dismissIntro();
    toast('Случайно · ' + currentPreset().name, 2200);
  }

  /* ── действия ──────────────────────────────────────────── */
  function syncPauseButton() {
    const paused = engine.paused, b = $('btnPause');
    b.classList.toggle('is-on', paused);
    b.setAttribute('aria-pressed', String(paused));
    b.innerHTML = paused ? '<span>▶</span> Продолжить' : '<span>⏸</span> Пауза';
    if (paused) $('fps').textContent = 'пауза';
  }
  function isRecording() { return GIF.active || WEBM.active; }
  function togglePause() {
    if (isRecording()) { toast('Пауза недоступна во время записи'); return; }
    engine.togglePause();
    syncPauseButton();
    toast(engine.paused ? 'Пауза' : 'Поехали');
    dismissIntro();
  }
  function fullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => toast('Полный экран недоступен'));
    } else toast('Полный экран не поддерживается');
  }
  function saveFrame() {
    const size = $('pngSize').value;
    const includeFx = $('exportFx').checked;
    let w = 0, h = 0, tag = '';
    if (size === '2k') { w = 2560; h = 1440; tag = '-2k'; }
    else if (size === '4k') { w = 3840; h = 2160; tag = '-4k'; }
    engine.savePNG('ascii-live-' + state.presetId + tag + '-' + Date.now() + '.png', { width: w, height: h, includeFx });
    toast(tag ? 'Кадр сохранён в PNG (' + tag.slice(1).toUpperCase() + ')' : 'Кадр сохранён в PNG');
  }
  function setInert(el, on) {
    if (!el) return;
    if ('inert' in el) el.inert = !!on;
    el.setAttribute('aria-hidden', on ? 'true' : 'false');
  }
  function toggleCinema(force) {
    const on = force != null ? force : !document.body.classList.contains('cinema');
    document.body.classList.toggle('cinema', on);
    const collapsed = document.body.classList.contains('panel-collapsed');
    setInert($('panel'), on || collapsed);
    setInert($('panelOpen'), on || !collapsed);
    setInert($('hud'), on || (!collapsed && global.innerWidth <= 720));
    updatePanelInset();
    if (on) toast('Чистый экран · нажмите H, чтобы вернуть интерфейс', 3400);
    dismissIntro();
  }
  function togglePanel(force, manageFocus) {
    const collapsed = force != null ? force : !document.body.classList.contains('panel-collapsed');
    const cinema = document.body.classList.contains('cinema');
    document.body.classList.toggle('panel-collapsed', collapsed);
    $('panelOpen').hidden = !collapsed;
    $('panelOpen').setAttribute('aria-expanded', String(!collapsed));
    $('panelClose').setAttribute('aria-expanded', String(!collapsed));
    setInert($('panel'), collapsed || cinema);
    setInert($('panelOpen'), !collapsed || cinema);
    setInert($('hud'), cinema || (!collapsed && global.innerWidth <= 720));
    updatePanelInset();
    if (manageFocus && !cinema) {
      if (collapsed) $('panelOpen').focus();
      else $('panelClose').focus();
    }
    wake();
  }

  /* ── общая блокировка UI на время записи GIF / WebM ────── */
  function setRecordingUI(active, label) {
    document.body.classList.toggle('is-recording', active);
    $('recBar').hidden = !active;
    if (label) $('recStatus').textContent = label;
    $('btnPause').disabled = active;
    $('btnGif').disabled = active && !GIF.active;
    $('btnWebm').disabled = active || !WEBM.supported;
    if (active) wake();
  }

  /* ── запись GIF (с лимитом сторон, отменой и Web Worker) ─ */
  const GIF = { active: false, duration: 3, fps: 12, w: 640, h: 360, timer: null };
  function computeGifSize() {
    const vw = Math.max(1, global.innerWidth), vh = Math.max(1, global.innerHeight);
    const maxSide = 640;
    let w, h;
    if (vw >= vh) { w = maxSide; h = Math.round(maxSide * vh / vw); }
    else { h = maxSide; w = Math.round(maxSide * vw / vh); }
    w = Math.max(120, w & ~1);
    h = Math.max(120, h & ~1);
    return { w, h };
  }
  function startGif() {
    if (isRecording()) return;
    if (state.params.speed === 0) toast('Скорость 0 — кадры будут неподвижны', 2600);
    const sz = computeGifSize();
    GIF.w = sz.w; GIF.h = sz.h;
    GIF.duration = Number($('recDuration').value) === 5 ? 5 : 3;
    GIF.includeFx = $('exportFx').checked;
    GIF.tmp = document.createElement('canvas');
    GIF.tmp.width = GIF.w; GIF.tmp.height = GIF.h;
    GIF.ctx = GIF.tmp.getContext('2d', { willReadFrequently: true, alpha: false });
    GIF.enc = new A.GifEncoder(GIF.w, GIF.h, { delay: Math.round(100 / GIF.fps), loop: 0 });
    GIF.wasPaused = engine.paused;
    if (engine.paused) engine.setPaused(false);
    GIF.active = true;
    GIF.start = performance.now();
    GIF.next = GIF.start;
    GIF.frames = 0;
    GIF.stamps = [];
    syncPauseButton();
    setRecordingUI(true, 'GIF · 0.0 / ' + GIF.duration.toFixed(1) + ' с');
    $('btnGif').classList.add('is-recording');
    engine.setMouseLock(true);
    clearInterval(GIF.timer);
    GIF.timer = setInterval(() => {
      if (GIF.active) gifTick(performance.now());
    }, 100);
    toast('Пишем GIF · ' + GIF.duration + ' сек (' + GIF.w + '×' + GIF.h + ')', 1600);
  }
  function gifTick(now) {
    if (!GIF.active) return;
    const elapsed = (now - GIF.start) / 1000;
    const status = 'GIF · ' + Math.min(GIF.duration, elapsed).toFixed(1) + ' / ' + GIF.duration.toFixed(1) + ' с';
    $('recStatus').textContent = status;
    $('btnGif').innerHTML = '<span>●</span> ' + Math.min(GIF.duration, elapsed).toFixed(1) + ' с';
    const maxFrames = Math.ceil(GIF.duration * GIF.fps);
    if (now >= GIF.next && GIF.frames < maxFrames) {
      GIF.ctx.drawImage(engine.canvas, 0, 0, GIF.w, GIF.h);
      if (GIF.includeFx) A.drawEffects(GIF.ctx, GIF.w, GIF.h);
      GIF.enc.addFrame(GIF.ctx.getImageData(0, 0, GIF.w, GIF.h));
      GIF.frames++;
      GIF.stamps.push(elapsed);
      GIF.next = Math.max(now + 10, GIF.next + 1000 / GIF.fps);
    }
    if (elapsed >= GIF.duration || GIF.frames >= maxFrames) finishGif(false);
  }
  function finishGif(cancelled) {
    if (!GIF.active) return;
    GIF.active = false;
    clearInterval(GIF.timer); GIF.timer = null;
    engine.setMouseLock(false);
    $('btnGif').classList.remove('is-recording');
    $('btnGif').innerHTML = '<span>●</span> GIF';
    setRecordingUI(false);
    if (GIF.wasPaused) engine.setPaused(true);
    syncPauseButton();

    const enc = GIF.enc, stamps = GIF.stamps, frameCount = GIF.frames;
    GIF.enc = null; GIF.tmp = null; GIF.ctx = null; GIF.stamps = null;
    if (cancelled) { toast('Запись GIF отменена'); return; }
    if (!enc || !frameCount) { toast('Не удалось записать кадры GIF', 3600); return; }

    /* ограничиваем delay разумным диапазоном, чтобы лаг вкладки не растягивал ролик */
    if (stamps.length > 1) {
      const span = stamps[stamps.length - 1] - stamps[0];
      const avgCs = Math.round((span / (stamps.length - 1)) * 100);
      enc.delay = Math.max(4, Math.min(25, avgCs));
    } else enc.delay = 10;

    toast('Собираем GIF в фоне…', 2400);
    enc.finishAsync().then((blob) => {
      if (!blob) throw new Error('нет кадров');
      download(blob, 'ascii-live-' + state.presetId + '-' + Date.now() + '.gif');
      toast('GIF готов · ' + frameCount + ' кадров · ' + (blob.size / 1048576).toFixed(1) + ' МБ', 3600);
    }).catch((err) => {
      toast('Не удалось собрать GIF: ' + (err.message || err), 4200);
    });
  }

  /* ── запись WebM через MediaRecorder ───────────────────── */
  const WEBM = {
    active: false,
    supported: typeof global.MediaRecorder !== 'undefined' &&
      typeof HTMLCanvasElement !== 'undefined' &&
      typeof HTMLCanvasElement.prototype.captureStream === 'function',
    recorder: null, chunks: [], timer: null, cancelled: false, fxCanvas: null, fxCtx: null, fxRaf: null
  };
  function pickWebmMime() {
    if (!WEBM.supported) return '';
    const candidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    for (const m of candidates) {
      if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) return m;
    }
    return '';
  }
  function startWebm() {
    if (isRecording() || !WEBM.supported) return;
    if (state.params.speed === 0) toast('Скорость 0 — кадры будут неподвижны', 2600);
    const dur = Number($('recDuration').value) === 5 ? 5 : 3;
    const includeFx = $('exportFx').checked;
    let srcCanvas = engine.canvas;
    if (includeFx) {
      const c = document.createElement('canvas');
      c.width = engine.canvas.width; c.height = engine.canvas.height;
      const g = c.getContext('2d', { alpha: false });
      WEBM.fxCanvas = c; WEBM.fxCtx = g;
      const drawFxFrame = () => {
        if (!WEBM.active) return;
        g.drawImage(engine.canvas, 0, 0);
        A.drawEffects(g, c.width, c.height);
        WEBM.fxRaf = requestAnimationFrame(drawFxFrame);
      };
      srcCanvas = c;
      WEBM.fxDraw = drawFxFrame;
    } else {
      WEBM.fxDraw = null;
    }

    let stream;
    try { stream = srcCanvas.captureStream(30); } catch (err) {
      toast('Браузер не дал захватить полотно: ' + err.message, 3800);
      return;
    }
    const mime = pickWebmMime();
    let rec;
    try {
      rec = mime ? new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6000000 }) : new MediaRecorder(stream);
    } catch (err) {
      toast('MediaRecorder недоступен: ' + err.message, 3800);
      return;
    }

    WEBM.wasPaused = engine.paused;
    if (engine.paused) engine.setPaused(false);
    WEBM.active = true;
    WEBM.cancelled = false;
    WEBM.chunks = [];
    WEBM.recorder = rec;
    WEBM.start = performance.now();
    WEBM.duration = dur;
    engine.setMouseLock(true);
    syncPauseButton();
    setRecordingUI(true, 'WebM · 0.0 / ' + dur.toFixed(1) + ' с');
    if (WEBM.fxDraw) WEBM.fxDraw();

    rec.ondataavailable = (e) => { if (e.data && e.data.size) WEBM.chunks.push(e.data); };
    rec.onstop = () => {
      const wasCancelled = WEBM.cancelled;
      const chunks = WEBM.chunks;
      const type = rec.mimeType || 'video/webm';
      clearInterval(WEBM.timer); WEBM.timer = null;
      if (WEBM.fxRaf) cancelAnimationFrame(WEBM.fxRaf);
      WEBM.active = false; WEBM.recorder = null; WEBM.chunks = []; WEBM.fxCanvas = null; WEBM.fxCtx = null;
      stream.getTracks().forEach((tr) => tr.stop());
      engine.setMouseLock(false);
      setRecordingUI(false);
      if (WEBM.wasPaused) engine.setPaused(true);
      syncPauseButton();
      if (wasCancelled) { toast('Запись WebM отменена'); return; }
      const blob = new Blob(chunks, { type });
      if (!blob.size) { toast('Пустое видео — попробуйте ещё раз'); return; }
      download(blob, 'ascii-live-' + state.presetId + '-' + Date.now() + '.webm');
      toast('WebM готово · ' + (blob.size / 1048576).toFixed(1) + ' МБ', 3600);
    };
    rec.start();
    WEBM.timer = setInterval(() => {
      const elapsed = (performance.now() - WEBM.start) / 1000;
      $('recStatus').textContent = 'WebM · ' + Math.min(dur, elapsed).toFixed(1) + ' / ' + dur.toFixed(1) + ' с';
      if (elapsed >= dur) stopWebm(false);
    }, 100);
    toast('Пишем WebM · ' + dur + ' сек', 1600);
  }
  function stopWebm(cancel) {
    if (!WEBM.active || !WEBM.recorder) return;
    WEBM.cancelled = !!cancel;
    if (WEBM.recorder.state !== 'inactive') WEBM.recorder.stop();
  }
  function cancelRecording() {
    if (GIF.active) finishGif(true);
    else if (WEBM.active) stopWebm(true);
  }

  /* ── шпаргалка ─────────────────────────────────────────── */
  const SHORTCUTS = [
    ['← / →', 'предыдущие / следующие обои'],
    ['1 … 9', 'выбрать поле напрямую'],
    ['Пробел', 'пауза / продолжить'],
    ['R', 'случайные обои'],
    ['F', 'на весь экран'],
    ['H', 'чистый экран / вернуть интерфейс'],
    ['S', 'сохранить кадр в PNG'],
    ['G', 'записать GIF'],
    ['Ctrl+Z', 'отменить изменение вида'],
    ['Ctrl+Shift+Z', 'вернуть отменённое'],
    ['?', 'эта шпаргалка'],
    ['Esc', 'закрыть окно / свернуть панель']
  ];
  function buildSheet() {
    const box = $('shortcutRows');
    box.innerHTML = '';
    SHORTCUTS.forEach((row) => {
      const d = document.createElement('div'); d.className = 'sheet__row';
      const k = document.createElement('span');
      row[0].split(' ').filter(Boolean).forEach((token, i) => {
        if (i) k.appendChild(document.createTextNode(' '));
        const el = document.createElement('kbd'); el.textContent = token;
        k.appendChild(el);
      });
      const v = document.createElement('span'); v.textContent = row[1];
      d.appendChild(k); d.appendChild(v);
      box.appendChild(d);
    });
  }
  function toggleSheet(force) {
    const s = $('shortcuts');
    const open = force != null ? force : s.hidden;
    if (open) lastModalOpener = document.activeElement;
    s.hidden = !open;
    updateModalBodyClass();
    if (open) $('sheetClose').focus();
    else if (lastModalOpener && lastModalOpener.focus) { lastModalOpener.focus(); lastModalOpener = null; }
  }
  function trapFocus(e, container) {
    const focusables = container.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])');
    if (!focusables.length) return;
    const first = focusables[0], last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  /* ── файлы и видео-контролы ────────────────────────────── */
  function hasFiles(e) {
    const types = e.dataTransfer && e.dataTransfer.types;
    return !!(types && Array.prototype.indexOf.call(types, 'Files') >= 0);
  }
  async function handleFile(file) {
    if (!file) return;
    const okType = /^(image|video)\//.test(file.type) || /\.(png|jpe?g|gif|webp|bmp|avif|mp4|webm|mov|m4v|ogv)$/i.test(file.name);
    if (!okType) { toast('Нужен файл изображения или видео'); return; }
    toast('Превращаем в ASCII…');
    try {
      const type = await A.Media.load(file);
      if (!type) return; // заменён более новым файлом
      $('mediaStatus').textContent = file.name.length > 34 ? file.name.slice(0, 31) + '…' : file.name;
      $('mediaActions').hidden = false;
      syncMediaControls();
      refreshPreviews();
      applyPreset('media', { force: true, silent: true });
      toast(type === 'video' ? 'Видео → живые ASCII-обои' : 'Файл → живые ASCII-обои');
    } catch (err) {
      toast(err.message || 'Не удалось открыть файл', 4200);
    }
  }
  function clearMedia() {
    A.Media.clear();
    $('mediaStatus').textContent = 'Перетащите файл сюда или нажмите';
    $('mediaActions').hidden = true;
    $('videoControls').hidden = true;
    $('mediaInput').value = '';
    state.params.originalColors = false;
    $('originalColors').checked = false;
    engine.setParams({ originalColors: false });
    if (state.presetId === 'media') {
      const back = (lastNonMediaPreset && presets.some((p) => p.id === lastNonMediaPreset && !p.media)) ? lastNonMediaPreset : 'dark';
      applyPreset(back, { force: true, silent: true });
    }
    refreshPreviews();
    commit();
    toast('Файл убран');
  }
  let lastVideoUiTick = 0;
  function updateVideoUi(now) {
    if (!A.Media.isVideo || $('videoControls').hidden) return;
    if (now - lastVideoUiTick < 220) return;
    lastVideoUiTick = now;
    const dur = A.Media.duration;
    $('vidTime').textContent = fmtTime(A.Media.currentTime);
    if (dur > 0 && document.activeElement !== $('vidSeek')) {
      $('vidSeek').value = ((A.Media.currentTime / dur) * 100).toFixed(1);
    }
    $('vidPlay').textContent = A.Media.paused ? '▶' : '⏸';
  }

  /* ── привязка событий ──────────────────────────────────── */
  function bindEvents() {
    $('panelClose').addEventListener('click', () => togglePanel(true, true));
    $('panelOpen').addEventListener('click', () => togglePanel(false, true));
    $('panelBody').addEventListener('scroll', wake, { passive: true });
    $('prevPreset').addEventListener('click', () => cycle(-1));
    $('nextPreset').addEventListener('click', () => cycle(1));
    $('btnPause').addEventListener('click', togglePause);
    $('btnRandom').addEventListener('click', randomPreset);
    $('btnFullscreen').addEventListener('click', fullscreen);
    $('btnSave').addEventListener('click', saveFrame);
    $('btnGif').addEventListener('click', startGif);
    $('btnWebm').addEventListener('click', startWebm);
    $('btnRecCancel').addEventListener('click', cancelRecording);
    $('btnShare').addEventListener('click', shareLink);
    $('btnCinema').addEventListener('click', () => toggleCinema(true));
    $('btnHelp').addEventListener('click', () => toggleSheet(true));
    $('btnUndo').addEventListener('click', undo);
    $('btnRedo').addEventListener('click', redo);
    $('btnReset').addEventListener('click', resetView);
    $('btnResetParams').addEventListener('click', resetPresetParams);
    $('sheetClose').addEventListener('click', () => toggleSheet(false));
    $('shortcuts').addEventListener('click', (e) => { if (e.target === $('shortcuts')) toggleSheet(false); });
    $('shareClose').addEventListener('click', closeShareSheet);
    $('shareSheet').addEventListener('click', (e) => { if (e.target === $('shareSheet')) closeShareSheet(); });
    $('toastAction').addEventListener('click', () => {
      const cb = toastActionCb;
      toastActionCb = null;
      $('toast').classList.remove('is-on', 'is-actionable');
      if (cb) cb();
    });

    $('btnAddSlot').addEventListener('click', openSlotForm);
    $('slotCancel').addEventListener('click', () => closeSlotForm(true));
    $('slotForm').addEventListener('submit', saveSlot);
    $('slotName').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeSlotForm(true); } });
    $('btnExportSlots').addEventListener('click', exportSlots);
    $('btnImportSlots').addEventListener('click', () => $('slotsImportInput').click());
    $('slotsImportInput').addEventListener('change', (e) => { importSlots(e.target.files[0]); e.target.value = ''; });
    $('favFilter').addEventListener('click', () => {
      state.favOnly = !state.favOnly;
      applyFilter(); saveState(); wake();
    });

    $('mediaDrop').addEventListener('click', () => $('mediaInput').click());
    $('mediaClear').addEventListener('click', clearMedia);
    $('mediaInput').addEventListener('change', (e) => { handleFile(e.target.files[0]); e.target.value = ''; });
    $('originalColors').addEventListener('change', (e) => {
      pushHistory();
      state.params.originalColors = e.target.checked;
      engine.setParams({ originalColors: e.target.checked });
      commit();
      toast(e.target.checked ? 'Цвета оригинала (тяжелее для GPU)' : 'Цвета текущей палитры');
    });
    $('mediaInvert').addEventListener('change', (e) => {
      state.mediaInvert = e.target.checked;
      engine.setMediaOptions({ invert: state.mediaInvert });
      saveState();
    });
    $('mediaCharset').addEventListener('change', (e) => {
      state.mediaCharset = e.target.value;
      if (A.MEDIA_PRESET && A.MEDIA_PRESET.setCharset) A.MEDIA_PRESET.setCharset(state.mediaCharset);
      engine.setMediaOptions({ charset: state.mediaCharset });
      saveState();
    });
    $('mediaFit').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-fit]');
      if (!b || b.dataset.fit === state.mediaFit) return;
      state.mediaFit = b.dataset.fit;
      engine.setMediaOptions({ fit: state.mediaFit });
      syncMediaControls(); saveState(); wake();
    });
    $('vidPlay').addEventListener('click', () => {
      A.Media.togglePlay();
      syncMediaControls();
    });
    $('vidMute').addEventListener('click', () => {
      A.Media.setMuted(!A.Media.muted);
      syncMediaControls();
    });
    $('vidSeek').addEventListener('input', (e) => {
      const dur = A.Media.duration;
      if (dur > 0) A.Media.seek((+e.target.value / 100) * dur);
      $('vidTime').textContent = fmtTime(A.Media.currentTime);
    });

    $('accentColor').addEventListener('input', (e) => {
      beginSliderGesture();
      state.accent = e.target.value;
      state.paletteMode = 'custom';
      engine.setPalette('custom', state.accent);
      applyTheme(currentPreset());
      $('accentHex').textContent = state.accent.toUpperCase();
      $('accentSwatch').style.background = state.accent;
      updatePalettes();
      refreshPreviewsSoon();
      commit(); wake();
    });
    $('mouseModes').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-mode]');
      if (!b || b.dataset.mode === state.mouseMode) return;
      pushHistory();
      state.mouseMode = b.dataset.mode;
      engine.setMouseMode(state.mouseMode);
      syncControls(); commit(); wake();
    });

    global.addEventListener('pointermove', (e) => { engine.setMouse(e.clientX, e.clientY); wake(); }, { passive: true });
    document.documentElement.addEventListener('pointerleave', () => engine.leaveMouse());
    global.addEventListener('blur', () => engine.leaveMouse());
    global.addEventListener('pointerdown', dismissIntro, { once: true });

    global.addEventListener('hashchange', () => {
      const h = parseHash();
      if (!h) return;
      cancelPendingSliders();
      Object.assign(state, h);
      renderState({ silent: true });
    });

    global.addEventListener('keydown', (e) => {
      const sheetOpen = !$('shortcuts').hidden;
      const shareOpen = !$('shareSheet').hidden;
      if (sheetOpen || shareOpen) {
        if (e.key === 'Escape') { e.preventDefault(); sheetOpen ? toggleSheet(false) : closeShareSheet(); }
        else if (e.key === 'Tab') trapFocus(e, sheetOpen ? $('shortcuts') : $('shareSheet'));
        return;
      }

      if (e.target && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))) return;
      const k = e.key;
      if (e.ctrlKey || e.metaKey) {
        const c = k.toLowerCase();
        if (c === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
        else if (c === 'y') { e.preventDefault(); redo(); }
        return;
      }
      if (e.altKey) return;

      const onInteractive = e.target && (/^(BUTTON|SUMMARY|A)$/.test(e.target.tagName) || e.target.getAttribute('role') === 'button');
      if (k === '?') { e.preventDefault(); toggleSheet(); }
      else if (k === 'Escape') {
        if (isRecording()) cancelRecording();
        else if (document.body.classList.contains('cinema')) toggleCinema(false);
        else if (!document.body.classList.contains('panel-collapsed')) togglePanel(true, true);
      } else if (k === ' ') {
        if (onInteractive) return;
        e.preventDefault(); togglePause();
      } else if (k === 'ArrowRight') { e.preventDefault(); cycle(1); }
      else if (k === 'ArrowLeft') { e.preventDefault(); cycle(-1); }
      else if (/^[fFаА]$/.test(k)) fullscreen();
      else if (/^[hHрР]$/.test(k)) toggleCinema();
      else if (/^[sSыЫ]$/.test(k)) saveFrame();
      else if (/^[rRкК]$/.test(k)) randomPreset();
      else if (/^[gGпП]$/.test(k)) startGif();
      else if (/^[1-9]$/.test(k)) {
        const p = presets[+k - 1];
        if (p) { dismissIntro(); applyPreset(p.id); }
      }
      wake();
    });

    let dragDepth = 0;
    global.addEventListener('dragenter', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); dragDepth++;
      document.body.classList.add('is-dragging');
    });
    global.addEventListener('dragover', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
    });
    global.addEventListener('dragleave', (e) => {
      if (!dragDepth) return;
      e.preventDefault(); dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) document.body.classList.remove('is-dragging');
    });
    global.addEventListener('drop', (e) => {
      if (!dragDepth && !hasFiles(e)) return;
      e.preventDefault(); dragDepth = 0;
      document.body.classList.remove('is-dragging');
      if (e.dataTransfer && e.dataTransfer.files.length) handleFile(e.dataTransfer.files[0]);
    });

    let resizeTimer;
    global.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (GIF.active || WEBM.active) {
          cancelRecording();
          toast('Запись остановлена из-за изменения размера окна', 3200);
        }
        engine.resize();
        updatePanelInset();
        const collapsed = document.body.classList.contains('panel-collapsed');
        const cinema = document.body.classList.contains('cinema');
        setInert($('hud'), cinema || (!collapsed && global.innerWidth <= 720));
      }, 150);
    });
    document.addEventListener('fullscreenchange', () => {
      const on = !!document.fullscreenElement;
      $('btnFullscreen').setAttribute('aria-pressed', String(on));
      $('btnFullscreen').innerHTML = on
        ? '<span>⛶</span> Выйти' : '<span>⛶</span> Экран';
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        stopAllHover();
        if (isRecording()) {
          cancelRecording();
          toast('Запись прервана при сворачивании вкладки', 3400);
        }
      }
      engine.setHidden(document.hidden);
    });
  }

  /* ── запуск ────────────────────────────────────────────── */
  function init() {
    initGrainTexture();
    loadState();
    if (!WEBM.supported) {
      $('btnWebm').disabled = true;
      $('btnWebm').title = 'WebM-запись не поддерживается этим браузером';
    }
    engine.onFrame = (fps) => { if (!engine.paused) $('fps').textContent = fps + ' fps'; };
    engine.onTick = () => {
      const now = performance.now();
      if (GIF.active) gifTick(now);
      updateVideoUi(now);
    };

    buildCards();
    buildPalettes();
    buildSheet();
    bindSliders();
    bindEvents();

    /* на мобильном панель стартует свёрнутой, чтобы сразу были видны обои */
    const startCollapsed = global.innerWidth <= 720;
    if (startCollapsed) {
      document.body.classList.add('panel-collapsed');
      $('panelOpen').hidden = false;
      $('panelOpen').setAttribute('aria-expanded', 'false');
      $('panelClose').setAttribute('aria-expanded', 'false');
      setInert($('panel'), true);
      setInert($('panelOpen'), false);
    } else {
      $('panelOpen').setAttribute('aria-expanded', 'true');
      $('panelClose').setAttribute('aria-expanded', 'true');
      setInert($('panel'), false);
      setInert($('panelOpen'), true);
    }

    renderState({ silent: true });
    updateHash();
    engine.start();
    wake();
    setTimeout(dismissIntro, 3900);

    const isCoarse = global.matchMedia && global.matchMedia('(pointer: coarse)').matches;
    if (!isCoarse) {
      let seen = false;
      try { seen = !!localStorage.getItem(HINT_KEY); } catch (_) {}
      if (!seen) {
        setTimeout(() => {
          toast('Подсказка: ? — все клавиши, Ctrl+Z — отмена', 4200);
          try { localStorage.setItem(HINT_KEY, '1'); } catch (_) {}
        }, 4600);
      }
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
