/* ============================================================
   app.js — состояние, интерфейс, история, «мои обои», ссылки, GIF
   ============================================================ */
(function (global) {
  'use strict';
  const A = global.ASCII;
  const $ = (id) => document.getElementById(id);
  const KEY = 'ascii-live-v1';

  const presets = A.getPresets();
  const engine = new A.AsciiEngine($('wall'));

  const DEFAULT_VIEW = {
    presetId: 'dark', paletteMode: 'author', accent: '#7de3c3', mouseMode: 'glow',
    params: Object.assign({}, A.DEFAULT_PARAMS)
  };

  const state = {
    presetId: 'dark', paletteMode: 'author', accent: '#7de3c3', mouseMode: 'glow',
    params: Object.assign({}, A.DEFAULT_PARAMS),
    customSlots: [], favorites: [], recents: [], favOnly: false
  };

  const cloneView = (v) => ({
    presetId: v.presetId, paletteMode: v.paletteMode, accent: v.accent,
    mouseMode: v.mouseMode, params: Object.assign({}, v.params)
  });
  const viewSnapshot = () => cloneView(state);
  const clampNum = (s, min, max, def) => {
    const n = parseFloat(s);
    return isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
  };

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
    u.disabled = !past.length; r.disabled = !future.length;
    u.style.opacity = past.length ? '1' : '.35';
    r.style.opacity = future.length ? '1' : '.35';
  }
  function undo() {
    if (!past.length) { toast('Отменять нечего'); return; }
    future.push(viewSnapshot());
    setView(past.pop(), { silent: true });
    commit();
    toast('Отменено · Ctrl+Shift+Z вернёт');
  }
  function redo() {
    if (!future.length) { toast('Возвращать нечего'); return; }
    past.push(viewSnapshot());
    setView(future.pop(), { silent: true });
    commit();
    toast('Возвращено');
  }
  function resetView() {
    pushHistory();
    setView(DEFAULT_VIEW);
    commit();
    toast('Вид сброшен · мои обои и избранное на месте');
  }

  /* ── ссылка с полным состоянием ────────────────────────── */
  function parseHash() {
    const h = location.hash.replace(/^#/, '');
    if (!h) return null;
    const parts = h.split('&');
    if (!presets.some((p) => p.id === parts[0])) return null;
    /* старая короткая ссылка меняет только поле, не сбрасывая настройки */
    if (parts.length === 1) return { presetId: parts[0] };
    const v = cloneView(DEFAULT_VIEW);
    v.presetId = parts[0];
    for (const part of parts.slice(1)) {
      const eq = part.indexOf('=');
      if (eq < 0) continue;
      const k = part.slice(0, eq), raw = decodeURIComponent(part.slice(eq + 1));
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
    const p = state.params;
    return '#' + state.presetId +
      '&palette=' + state.paletteMode +
      '&density=' + p.density + '&speed=' + p.speed +
      '&contrast=' + p.contrast + '&glow=' + p.glow + '&grain=' + p.grain +
      '&originalColors=' + (p.originalColors ? '1' : '0') +
      '&accent=' + encodeURIComponent(state.accent) +
      '&mouse=' + state.mouseMode;
  }
  function updateHash() {
    const h = viewHash();
    if (location.hash !== h) history.replaceState(null, '', h);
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
    const input = $('shareUrl');
    input.value = url;
    $('shareSheet').hidden = false;
    input.focus(); input.select();
  }

  /* ── сохранение / восстановление ───────────────────────── */
  function sanitizeView(r) {
    const v = cloneView(DEFAULT_VIEW);
    if (r.presetId && presets.some((p) => p.id === r.presetId)) v.presetId = r.presetId;
    if (r.paletteMode && A.PALETTE_MODES.some((m) => m.id === r.paletteMode)) v.paletteMode = r.paletteMode;
    if (typeof r.accent === 'string' && /^#[0-9a-f]{6}$/i.test(r.accent)) v.accent = r.accent.toLowerCase();
    if (['glow', 'ripple', 'void', 'off'].indexOf(r.mouseMode) >= 0) v.mouseMode = r.mouseMode;
    if (r.params && typeof r.params === 'object') {
      for (const k of Object.keys(v.params)) {
        const val = r.params[k];
        if (k === 'originalColors') { if (typeof val === 'boolean') v.params[k] = val; }
        else if (typeof val === 'number' && isFinite(val)) v.params[k] = val;
      }
    }
    return v;
  }
  function loadState() {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (raw && typeof raw === 'object') {
        Object.assign(state, sanitizeView(raw));
        if (Array.isArray(raw.customSlots)) state.customSlots = raw.customSlots.filter((s) => s && s.view && typeof s.name === 'string').slice(0, 20);
        if (Array.isArray(raw.favorites)) state.favorites = raw.favorites.filter((id) => presets.some((p) => p.id === id)).slice(0, 30);
        if (Array.isArray(raw.recents)) state.recents = raw.recents.filter((id) => presets.some((p) => p.id === id)).slice(0, 10);
        state.favOnly = !!raw.favOnly;
      }
    } catch (_) {}
    const fromHash = parseHash();
    if (fromHash) Object.assign(state, fromHash);
    if (state.presetId === 'media' && !A.Media.ready) state.presetId = 'dark';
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
  function toast(msg, ms) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('is-on'), ms || 2400);
  }
  const pad2 = (n) => String(n).padStart(2, '0');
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
  let idleTimer;
  function wake() {
    document.body.classList.remove('is-idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (!document.body.classList.contains('cinema')) document.body.classList.add('is-idle');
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

  /* ── тема интерфейса следует за обоями ─────────────────── */
  function applyTheme(p) {
    const rgb = A.parseColor(p.accent);
    const root = document.documentElement.style;
    root.setProperty('--accent', p.accent);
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
  function stopHover(card, restore) {
    const s = hoverSessions.get(card);
    if (!s) return;
    cancelAnimationFrame(s.raf);
    hoverSessions.delete(card);
    if (restore !== false) {
      const p = presets.find((x) => x.id === card.dataset.id);
      const c = card.querySelector('canvas');
      if (p && !(p.media && !A.Media.ready)) A.renderPreview(c, p, previewOpts());
      else drawMediaPlaceholder(c);
    }
  }
  function previewOpts() { return { paletteMode: state.paletteMode, accent: state.accent }; }
  function startHover(card, p) {
    if (p.media && !A.Media.ready) return;
    stopHover(card, false);
    const c = card.querySelector('canvas');
    const pv = A.createPreview(c, p, previewOpts());
    pv.render(3.7);                       // сразу показываем кадр, без мигания пустоты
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
    const W = Math.max(40, Math.round(c.clientWidth || 140)), H = 42;
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.fillStyle = '#040407'; g.fillRect(0, 0, W, H);
    const chars = '.:-=+*#%@';
    g.font = '10px monospace'; g.fillStyle = 'rgba(125,227,195,.45)';
    for (let y = 0; y < 5; y++) {
      let s = '';
      for (let x = 0; x < Math.ceil(W / 6); x++) s += chars[(x * 7 + y * 13) % chars.length];
      g.fillText(s, 0, 9 + y * 8);
    }
    g.fillStyle = 'rgba(4,4,7,.78)'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#7de3c3'; g.font = '10px monospace';
    g.fillText(A.Media.ready ? '↥ ЗАМЕНИТЬ ФАЙЛ' : '↥ ФАЙЛ → ASCII', 10, 24);
  }
  function refreshPreviews() {
    stopAllHover();
    Array.prototype.forEach.call($('presetGrid').children, (card) => {
      const p = presets.find((x) => x.id === card.dataset.id);
      if (!p) return;
      const c = card.querySelector('canvas');
      if (p.media && !A.Media.ready) drawMediaPlaceholder(c);
      else A.renderPreview(c, p, previewOpts());
    });
  }
  let previewTimer;
  function refreshPreviewsSoon() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(refreshPreviews, 220);
  }

  /* ── карточки обоев ────────────────────────────────────── */
  function buildCards() {
    stopAllHover();
    const grid = $('presetGrid');
    grid.innerHTML = '';
    presets.forEach((p, i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'preset-card'; b.dataset.id = p.id;
      b.title = p.name + ' — ' + p.desc;
      const c = document.createElement('canvas');
      const fav = document.createElement('span');
      fav.className = 'preset-card__fav';
      fav.setAttribute('role', 'button'); fav.setAttribute('aria-label', 'В избранное');
      fav.tabIndex = 0; fav.textContent = '★';
      fav.addEventListener('click', (e) => { e.stopPropagation(); toggleFav(p.id); });
      fav.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); toggleFav(p.id); }
      });
      const foot = document.createElement('div'); foot.className = 'preset-card__foot';
      const name = document.createElement('span'); name.className = 'preset-card__name'; name.textContent = p.name;
      const num = document.createElement('span'); num.className = 'preset-card__num'; num.textContent = pad2(i + 1);
      foot.appendChild(name); foot.appendChild(num);
      b.appendChild(c); b.appendChild(fav); b.appendChild(foot);
      b.addEventListener('mouseenter', () => startHover(b, p));
      b.addEventListener('mouseleave', () => stopHover(b));
      b.addEventListener('click', () => {
        dismissIntro(); wake();
        if (p.media && !A.Media.ready) {
          $('mediaInput').click();
          toast('Выберите фото или видео — превратим в ASCII');
          return;
        }
        applyPreset(p.id);
      });
      grid.appendChild(b);
    });
    applyFilter();
    refreshPreviews();
  }
  function updateActiveCards() {
    Array.prototype.forEach.call($('presetGrid').children, (card) => {
      card.classList.toggle('is-on', card.dataset.id === state.presetId);
    });
  }
  function applyFilter() {
    const favs = state.favorites;
    let visible = 0;
    Array.prototype.forEach.call($('presetGrid').children, (card) => {
      const isFav = favs.indexOf(card.dataset.id) >= 0;
      const show = !state.favOnly || isFav;
      card.hidden = !show;
      if (show) visible++;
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
  function updateSlots() {
    const list = $('slotList');
    list.innerHTML = '';
    state.customSlots.forEach((s) => {
      const p = presets.find((x) => x.id === s.view.presetId) || presets[0];
      const row = document.createElement('div'); row.className = 'slot';
      const dot = document.createElement('span'); dot.className = 'slot__dot'; dot.style.background = p.accent;
      const name = document.createElement('span'); name.className = 'slot__name'; name.textContent = s.name;
      const use = document.createElement('button'); use.type = 'button'; use.className = 'slot__use'; use.textContent = 'Открыть';
      use.addEventListener('click', () => { pushHistory(); setView(s.view); commit(); toast('Применено: ' + s.name); });
      const del = document.createElement('button'); del.type = 'button'; del.className = 'slot__del'; del.textContent = '×';
      del.title = 'Удалить';
      del.addEventListener('click', () => {
        state.customSlots = state.customSlots.filter((x) => x !== s);
        updateSlots(); saveState(); toast('Слот удалён');
      });
      row.appendChild(dot); row.appendChild(name); row.appendChild(use); row.appendChild(del);
      list.appendChild(row);
    });
  }
  function openSlotForm() {
    const f = $('slotForm'), input = $('slotName');
    f.hidden = false;
    input.value = defaultSlotName();
    input.focus(); input.select();
  }
  function closeSlotForm() { $('slotForm').hidden = true; }
  function saveSlot(e) {
    e.preventDefault();
    const name = ($('slotName').value || '').trim() || defaultSlotName();
    state.customSlots.push({ id: 's' + Date.now(), name: name.slice(0, 28), view: viewSnapshot(), created: Date.now() });
    closeSlotForm(); updateSlots(); saveState();
    toast('Сохранено: ' + name);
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
        updatePalettes(); refreshPreviews(); commit(); wake();
      });
      row.appendChild(b);
    });
  }
  function updatePalettes() {
    Array.prototype.forEach.call($('paletteRow').children, (b) => {
      b.classList.toggle('is-on', b.dataset.id === state.paletteMode);
      if (b.dataset.id === 'custom') b.querySelector('.pal-chip__bar').style.background = gradient(['#000000', state.accent, '#ffffff']);
    });
  }

  /* ── слайдеры ──────────────────────────────────────────── */
  const SLIDERS = [
    { id: 'density', key: 'density', fmt: (v) => Math.round(v) + ' px', debounce: 90 },
    { id: 'speed', key: 'speed', fmt: (v) => Number(v).toFixed(2).replace(/0$/, '') + '×' },
    { id: 'contrast', key: 'contrast', fmt: (v) => Number(v).toFixed(2) },
    { id: 'glow', key: 'glow', fmt: (v) => Math.round(v * 100) + '%' },
    { id: 'grain', key: 'grain', fmt: (v) => Math.round(v * 100) + '%' }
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
      let t;
      const apply = () => {
        const v = +el.value;
        state.params[s.key] = v;
        engine.setParams({ [s.key]: v });
      };
      el.addEventListener('input', () => {
        beginSliderGesture();
        out.textContent = s.fmt(el.value);
        fillTrack(el);
        if (s.debounce) { clearTimeout(t); t = setTimeout(apply, s.debounce); }
        else apply();
        commit(); wake();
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
  }
  function syncControls() {
    SLIDERS.forEach((s) => {
      const el = $(s.id);
      el.value = state.params[s.key];
      $(s.id + 'Val').textContent = s.fmt(el.value);
      fillTrack(el);
    });
    $('accentColor').value = state.accent;
    $('accentHex').textContent = state.accent.toUpperCase();
    $('accentSwatch').style.background = state.accent;
    $('originalColors').checked = !!state.params.originalColors;
    Array.prototype.forEach.call($('mouseModes').children, (b) => b.classList.toggle('is-on', b.dataset.mode === state.mouseMode));
    updatePalettes();
    updateHistoryButtons();
  }
  /* полное приведение движка и интерфейса к state */
  function renderState(opts) {
    opts = opts || {};
    let p = presets.find((x) => x.id === state.presetId);
    if (!p || (p.media && !A.Media.ready)) { p = presets[0]; state.presetId = p.id; }
    /* не просто копируем: смена крупности/свечения должна пересобрать сетку и атлас */
    engine.setParams(state.params);
    engine.setMouseMode(state.mouseMode);
    engine.setPalette(state.paletteMode, state.accent);
    engine.setPreset(p);
    applyTheme(p);
    syncControls();
    updateActiveCards();
    applyFilter();
    updateRecents();
    updateHud();
    updateSlots();
    refreshPreviews();
    if (!opts.silent) flash();
  }
  function setView(v, opts) {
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
  /* Адекватные комбинации: у каждого поля свои подходящие палитры и коридор
     крупности, а движение собирается одним связным профилем — не бывает
     тусклого + почти неподвижного + выжженного поля разом.
     Контраст в движке — показатель степени pow(v, gamma): чем он больше,
     тем темнее. Поэтому у еле светящихся полей он должен быть МЕНЬШЕ,
     иначе случайный вид уходит в почти чистый чёрный. */
  const RANDOM_FIELDS = {
    /* «Тьма» и «Туманность» еле светятся: им нужен низкий контраст и
       светлая палитра, иначе случайный вид выглядит пустым чёрным экраном */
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
  /* тихое / обычное / живое: скорость, свечение и дрожь связаны, контраст
     берётся отсюда, если поле не задало свой; скорость всегда 0.5…2× */
  const RANDOM_MOODS = [
    { speed: [0.5, 0.9],  contrast: [0.9, 1.2],  glow: [0.25, 0.5],  grain: [0.08, 0.18] },
    { speed: [0.95, 1.25], contrast: [1.1, 1.45], glow: [0.4, 0.65],  grain: [0.14, 0.28] },
    { speed: [1.3, 2.0],  contrast: [1.3, 1.7],  glow: [0.55, 0.9],  grain: [0.22, 0.4] }
  ];

  /* «Случайно» = весь вид целиком: поле, цвета и всё движение.
     Один вызов = одна запись в истории, Ctrl+Z откатывает сразу всё. */
  function randomPreset() {
    const recent = state.recents.slice(0, 2);
    let pool = presets.filter((p) => (!p.media || A.Media.ready) && p.id !== state.presetId && recent.indexOf(p.id) < 0);
    if (!pool.length) pool = presets.filter((p) => (!p.media || A.Media.ready) && p.id !== state.presetId);
    if (!pool.length) pool = presets.filter((p) => !p.media || A.Media.ready);
    if (!pool.length) return;

    const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
    /* округляем до шага слайдеров, чтобы state и положение ползунков совпадали */
    const rnd = (min, max, step) => +((Math.round((min + Math.random() * (max - min)) / step) * step).toFixed(2));
    const rndInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1));
    /* насыщенный случайный акцент: не чёрный и не выбеленный */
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
      /* только волны или свечение: «пустота» и «выкл» в случайность не попадают */
      mouseMode: pick(['glow', 'ripple']),
      params: {
        density: rndInt(field.density[0], field.density[1]),
        speed: rnd(mood.speed[0], mood.speed[1], 0.05),        // 0.5…2×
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
    b.innerHTML = paused ? '<span>▶</span> Продолжить' : '<span>⏸</span> Пауза';
    if (paused) $('fps').textContent = 'пауза';
  }
  function togglePause() {
    if (GIF.active) { toast('Пауза недоступна во время записи GIF'); return; }
    engine.togglePause();
    syncPauseButton();
    toast(engine.paused ? 'Пауза' : 'Поехали');
    dismissIntro();
  }
  function fullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => toast('Полный экран недоступен'));
  }
  function saveFrame() {
    engine.savePNG('ascii-live-' + state.presetId + '-' + Date.now() + '.png');
    toast('Кадр сохранён в PNG');
  }
  function toggleCinema(force) {
    const on = force != null ? force : !document.body.classList.contains('cinema');
    document.body.classList.toggle('cinema', on);
    if (on) toast('Чистый экран · нажмите H, чтобы вернуть интерфейс', 3400);
    dismissIntro();
  }
  function togglePanel(force) {
    const collapsed = force != null ? force : !document.body.classList.contains('panel-collapsed');
    document.body.classList.toggle('panel-collapsed', collapsed);
    $('panelOpen').hidden = !collapsed;
    wake();
  }

  /* ── запись GIF ────────────────────────────────────────── */
  const GIF = { active: false, duration: 3, fps: 12, w: 640, h: 360 };
  function startGif() {
    if (GIF.active) return;
    GIF.w = 640;
    GIF.h = Math.max(180, Math.round(640 * global.innerHeight / Math.max(1, global.innerWidth)));
    GIF.tmp = document.createElement('canvas');
    GIF.tmp.width = GIF.w; GIF.tmp.height = GIF.h;
    GIF.ctx = GIF.tmp.getContext('2d', { willReadFrequently: true, alpha: false });
    GIF.enc = new A.GifEncoder(GIF.w, GIF.h, { delay: Math.round(100 / GIF.fps), loop: 0 });
    GIF.wasPaused = engine.paused;
    if (engine.paused) engine.setPaused(false);
    GIF.active = true;
    syncPauseButton();
    $('btnPause').disabled = true;
    $('btnPause').title = 'Пауза недоступна во время записи GIF';
    engine.setMouseLock(true);          // в запись уходит чистое поле, без реакции на курсор
    GIF.start = performance.now();
    GIF.next = GIF.start;
    GIF.frames = 0;
    GIF.stamps = [];
    $('btnGif').classList.add('is-recording');
    toast('Пишем GIF · 3 секунды', 1300);
  }
  function gifTick(now) {
    if (!GIF.active) return;
    const elapsed = (now - GIF.start) / 1000;
    const btn = $('btnGif');
    btn.innerHTML = '<span>●</span> ' + Math.min(GIF.duration, elapsed).toFixed(1) + ' / ' + GIF.duration.toFixed(1) + ' с';
    if (now >= GIF.next && GIF.frames < Math.ceil(GIF.duration * GIF.fps)) {
      GIF.ctx.drawImage(engine.canvas, 0, 0, GIF.w, GIF.h);
      GIF.enc.addFrame(GIF.ctx.getImageData(0, 0, GIF.w, GIF.h));
      GIF.frames++;
      GIF.stamps.push(elapsed);
      GIF.next += 1000 / GIF.fps;
    }
    if (elapsed >= GIF.duration) finishGif();
  }
  function finishGif() {
    GIF.active = false;
    engine.setMouseLock(false);         // курсор снова действует на поле
    const btn = $('btnGif');
    btn.classList.remove('is-recording');
    btn.innerHTML = '<span>●</span> GIF';
    $('btnPause').disabled = false;
    $('btnPause').title = 'Пауза / продолжить (пробел)';
    if (GIF.wasPaused) engine.setPaused(true);
    syncPauseButton();
    toast('Собираем GIF…', 1600);
    setTimeout(() => {
      try {
        /* длительность кадра берём из реальных интервалов: если браузер
           отдаёт rAF редко, ролик всё равно проживёт свои 3 секунды */
        if (GIF.stamps.length > 1) {
          const span = GIF.stamps[GIF.stamps.length - 1] - GIF.stamps[0];
          GIF.enc.delay = Math.max(2, Math.min(200, Math.round((span / (GIF.stamps.length - 1)) * 100)));
        } else if (GIF.stamps.length === 1) GIF.enc.delay = 100;
        const blob = GIF.enc.finish();
        if (!blob) throw new Error('нет кадров');
        download(blob, 'ascii-live-' + state.presetId + '-' + Date.now() + '.gif');
        toast('GIF готов · ' + GIF.frames + ' кадров · ' + (blob.size / 1048576).toFixed(1) + ' МБ', 3600);
      } catch (err) {
        toast('Не удалось собрать GIF: ' + err.message, 4200);
      }
      GIF.enc = null; GIF.tmp = null; GIF.ctx = null;
    }, 80);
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
    ['G', 'записать GIF (3 секунды)'],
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
    s.hidden = !open;
    if (open) $('sheetClose').focus();
  }

  /* ── файлы ─────────────────────────────────────────────── */
  async function handleFile(file) {
    if (!file) return;
    const okType = /^(image|video)\//.test(file.type) || /\.(png|jpe?g|gif|webp|bmp|avif|mp4|webm|mov|m4v|ogv)$/i.test(file.name);
    if (!okType) { toast('Нужен файл изображения или видео'); return; }
    toast('Превращаем в ASCII…');
    try {
      const type = await A.Media.load(file);
      $('mediaStatus').textContent = file.name.length > 34 ? file.name.slice(0, 31) + '…' : file.name;
      $('mediaActions').hidden = false;
      $('originalColors').checked = !!state.params.originalColors;
      refreshPreviews();
      applyPreset('media', { force: true });
      toast(type === 'video' ? 'Видео → живые ASCII-обои' : 'Файл → живые ASCII-обои');
    } catch (err) {
      toast(err.message || 'Не удалось открыть файл', 3600);
    }
  }
  function clearMedia() {
    A.Media.clear();
    $('mediaStatus').textContent = 'Перетащите файл сюда или нажмите';
    $('mediaActions').hidden = true;
    $('mediaInput').value = '';
    state.params.originalColors = false;
    $('originalColors').checked = false;
    engine.setParams({ originalColors: false });
    if (state.presetId === 'media') applyPreset('dark', { force: true });
    refreshPreviews();
    commit();
    toast('Файл убран');
  }

  /* ── привязка событий ──────────────────────────────────── */
  function bindEvents() {
    $('panelClose').addEventListener('click', () => togglePanel(true));
    $('panelOpen').addEventListener('click', () => togglePanel(false));
    $('prevPreset').addEventListener('click', () => cycle(-1));
    $('nextPreset').addEventListener('click', () => cycle(1));
    $('btnPause').addEventListener('click', togglePause);
    $('btnRandom').addEventListener('click', randomPreset);
    $('btnFullscreen').addEventListener('click', fullscreen);
    $('btnSave').addEventListener('click', saveFrame);
    $('btnGif').addEventListener('click', startGif);
    $('btnShare').addEventListener('click', shareLink);
    $('btnCinema').addEventListener('click', () => toggleCinema(true));
    $('btnHelp').addEventListener('click', () => toggleSheet(true));
    $('btnUndo').addEventListener('click', undo);
    $('btnRedo').addEventListener('click', redo);
    $('btnReset').addEventListener('click', resetView);
    $('sheetClose').addEventListener('click', () => toggleSheet(false));
    $('shortcuts').addEventListener('click', (e) => { if (e.target === $('shortcuts')) toggleSheet(false); });
    $('shareClose').addEventListener('click', () => { $('shareSheet').hidden = true; });
    $('shareSheet').addEventListener('click', (e) => { if (e.target === $('shareSheet')) $('shareSheet').hidden = true; });

    $('btnAddSlot').addEventListener('click', openSlotForm);
    $('slotCancel').addEventListener('click', closeSlotForm);
    $('slotForm').addEventListener('submit', saveSlot);
    $('slotName').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeSlotForm(); } });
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
      toast(e.target.checked ? 'Цвета оригинала (требует больше ресурсов)' : 'Цвета текущей палитры');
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

    global.addEventListener('keydown', (e) => {
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      const k = e.key;
      if (e.ctrlKey || e.metaKey) {
        const c = k.toLowerCase();
        if (c === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
        else if (c === 'y') { e.preventDefault(); redo(); }
        return;
      }
      if (k === '?') { e.preventDefault(); toggleSheet(); }
      else if (k === 'Escape') {
        if (!$('shortcuts').hidden) toggleSheet(false);
        else if (!$('shareSheet').hidden) $('shareSheet').hidden = true;
        else if (document.body.classList.contains('cinema')) toggleCinema(false);
        else togglePanel(true);
      } else if (k === ' ') { e.preventDefault(); togglePause(); }
      else if (k === 'ArrowRight') { e.preventDefault(); cycle(1); }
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
    global.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; document.body.classList.add('is-dragging'); });
    global.addEventListener('dragover', (e) => { e.preventDefault(); });
    global.addEventListener('dragleave', (e) => {
      e.preventDefault(); dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) document.body.classList.remove('is-dragging');
    });
    global.addEventListener('drop', (e) => {
      e.preventDefault(); dragDepth = 0;
      document.body.classList.remove('is-dragging');
      if (e.dataTransfer && e.dataTransfer.files.length) handleFile(e.dataTransfer.files[0]);
    });

    let resizeTimer;
    global.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => { engine.resize(); }, 150);
    });
    document.addEventListener('fullscreenchange', () => {
      $('btnFullscreen').innerHTML = document.fullscreenElement
        ? '<span>⛶</span> Выйти' : '<span>⛶</span> Экран';
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) engine.last = 0; });
  }

  /* ── запуск ────────────────────────────────────────────── */
  function init() {
    loadState();
    Object.assign(engine.params, state.params);
    engine.onFrame = (fps) => { if (!engine.paused) $('fps').textContent = fps + ' fps'; };
    engine.onTick = () => { if (GIF.active) gifTick(performance.now()); };

    buildCards();
    buildPalettes();
    buildSheet();
    bindSliders();
    bindEvents();
    renderState({ silent: true });
    updateHash();
    engine.start();
    wake();
    setTimeout(dismissIntro, 3900);
    setTimeout(() => toast('Подсказка: ? — все клавиши, Ctrl+Z — отмена', 4200), 4600);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
