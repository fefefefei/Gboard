(() => {
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const variants = {
    A: { name: '直排', mapping: '角度=色相，半径=饱和度，滚轮=明度' },
    B: { name: '侧轨', mapping: '横向=色相，纵向=饱和度，滚轮=明度' },
    C: { name: '书写', mapping: '横向=色相，纵向=明度，滚轮=饱和度' }
  };
  let app;
  let picker;
  let snapEnabled = true;
  let lastEmission = 0;
  let latestState;
  let variant = 'A';
  if (!variants[variant]) variant = 'A';
  let mapping = new URL(location.href).searchParams.get('mapping') || variant;
  if (!variants[mapping]) mapping = variant;
  document.documentElement.dataset.layout = variant;

  function hsv(hex) {
    const values = hex.match(/[a-f\d]{2}/gi).map(n => parseInt(n, 16) / 255);
    const [r, g, b] = values;
    const max = Math.max(...values), min = Math.min(...values), delta = max - min;
    let h = delta === 0 ? 0 : max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
    return { h: (h * 60 + 360) % 360, s: max ? delta / max : 0, v: max };
  }
  function hex({ h, s, v }) {
    const f = n => {
      const k = (n + h / 60) % 6;
      return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255).toString(16).padStart(2, '0');
    };
    return `#${f(5)}${f(3)}${f(1)}`.toUpperCase();
  }
  function metrics() {
    const rect = selector => {
      const el = selector === '#boardWindow' ? document.querySelector(selector) : document.querySelector('.view-pane:not([inert])')?.querySelector(selector);
      if (!el || !el.getClientRects().length) return null;
      const r = el.getBoundingClientRect();
      return { width: +r.width.toFixed(1), height: +r.height.toFixed(1), scroll: Math.max(0, el.scrollHeight - el.clientHeight) };
    };
    return { board: rect('#boardWindow'), title: rect('#edTitle'), note: rect('#edNote:not([hidden]), #edNotePreview:not([hidden])'), tags: rect('#edTagZone'), settings: rect('.settings-stack') };
  }
  function emit(force = false) {
    if (!app || (!force && performance.now() - lastEmission < 80)) return;
    lastEmission = performance.now();
    latestState = {
      prototype: '#30 + #31 — THROWAWAY', variant, name: variants[variant].name, mappingKey: mapping, mapping: variants[mapping].mapping,
      snapEnabled, view: app.ui.view, focus: app.ui.focusedId, draft: app.ui.editorDraft,
      picker: picker?.state || { phase: 'idle' }, metrics: metrics(),
      motion: { timeScale: app.engine.timeScale, reduceMotion: app.engine.reduceMotion },
      tags: app.store.tags, prefs: app.store.prefs, events: app.store.events, rules: app.store.rules
    };
    const summary = `布局 ${variant} · ${variants[variant].name} | ${latestState.metrics.board?.width}×${latestState.metrics.board?.height} | ${app.ui.view} | note=${latestState.metrics.note?.height || 0}pt | ${latestState.picker.phase} | ${latestState.picker.color || ''} | 选色=${mapping} | snap=${snapEnabled}`;
    const output = document.querySelector('.prototype-lab output');
    if (output) output.textContent = summary;
    const pre = document.querySelector('.prototype-lab pre');
    if (pre) pre.textContent = JSON.stringify(latestState, null, 2);
    window.webkit?.messageHandlers?.prototypeLab?.postMessage({ kind: 'state', summary, json: JSON.stringify(latestState) });
    if (force) console.log(latestState);
  }

  window.mountPrototypeTagPicker = context => {
    const { store, ui, d, getTagIconSvg, makeOrbBackground, ICONS, TAG_ICON_KEYS, mk, TOKENS, engine, runFlip, bindOrbDragDeleteItem, viewDisposers } = context;
    const root = document.getElementById('tagPickerRoot');
    root.innerHTML = '<div class="tag-zone" id="edTagZone"></div>';
    const zone = root.firstElementChild;
    let session = null;
    let serial = 0;
    const state = { phase: 'idle' };
    const controller = { state, cancel: () => close(false), back: () => setPhase('color') };
    picker = controller;
    window.prototypeCancelPicker = controller.cancel;

    function tagButton(tag) {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'tag-icon-pill orb-surface'; button.dataset.tagId = tag.id;
      zone.appendChild(button);
      bindOrbDragDeleteItem(button, {
        zoneEl: zone, outThreshold: 38,
        getBg: () => makeOrbBackground(tag.color), getGlyphSvg: () => getTagIconSvg(tag.icon), canDelete: () => !tag.isDefault,
        onClick: () => {
          if (d.tagId === tag.id) open(button, tag);
          else { d.tagId = tag.id; sync(); emit(true); }
        },
        onDelete: () => {
          store.tags = store.tags.filter(t => t.id !== tag.id);
          store.events.forEach(e => { if (e.tagId === tag.id) e.tagId = store.tags[0].id; });
          store.rules.forEach(r => { if (r.tagId === tag.id) r.tagId = store.tags[0].id; });
          if (d.tagId === tag.id) d.tagId = store.tags[0].id;
          sync(); emit(true);
        }
      });
      return button;
    }
    function sync() {
      runFlip(zone, '.tag-icon-pill, #btnToggleTagCreate', () => {
        zone.querySelectorAll('[data-tag-id]').forEach(b => { if (!store.tags.some(t => t.id === b.dataset.tagId)) b.remove(); });
        store.tags.forEach(tag => {
          const button = [...zone.children].find(b => b.dataset.tagId === tag.id) || tagButton(tag);
          button.style.background = makeOrbBackground(tag.color); button.innerHTML = getTagIconSvg(tag.icon);
          button.classList.toggle('selected', d.tagId === tag.id);
          button.setAttribute('aria-label', `${d.tagId === tag.id ? '修改颜色' : '选择 Tag'} ${tag.id}`);
        });
        zone.appendChild(add);
      });
    }
    const add = document.createElement('button');
    add.type = 'button'; add.id = 'btnToggleTagCreate'; add.className = 'sym-btn sm'; add.innerHTML = ICONS.plus; add.setAttribute('aria-label', '新建 Tag');
    add.addEventListener('click', e => { e.stopPropagation(); open(add, null); });
    zone.appendChild(add);
    sync(); ui.syncTagPicker = sync;
    viewDisposers.push(() => close(false));

    function open(origin, tag) {
      if (session) { if (state.phase === 'closing') { session.progress.t = 1; state.phase = session.resume; } return; }
      const board = document.getElementById('boardWindow');
      const from = origin.getBoundingClientRect(), boardRect = board.getBoundingClientRect();
      const overlay = document.createElement('div');
      overlay.className = 'prototype-tag-layer'; overlay.dataset.module = 'tag-picker';
      overlay.innerHTML = '<button type="button" class="prototype-orb orb-surface" aria-label="锁定颜色"></button><span class="prototype-snap"></span><button type="button" class="sym-btn sm prototype-grid-toggle" aria-label="图标总览" aria-expanded="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/></svg></button><div class="prototype-icon-grid" role="group" aria-label="Tag 图标"></div>';
      board.appendChild(overlay);
      const orb = overlay.querySelector('.prototype-orb');
      const candidate = tag ? { ...tag } : { id: `prototype-tag-${Date.now()}-${++serial}`, color: '#3898FF', icon: 'circle', isDefault: false };
      const progress = mk(0, TOKENS.soft), phase = mk(0, TOKENS.soft), grid = mk(0, TOKENS.soft);
      progress.t = 1;
      session = { origin, tag, candidate, color: hsv(candidate.color), from: { x: from.x - boardRect.x + from.width / 2, y: from.y - boardRect.y + from.height / 2 }, overlay, orb, progress, phase, grid, started: engine.clock, lastClick: -1, resume: 'color', commit: false, snapped: null, sourceOpacity: origin.style.opacity, pointer: null };
      Object.assign(state, { phase: 'color', source: tag?.id || 'new', color: candidate.color, icon: candidate.icon, snapped: null, hsv: { ...session.color } });
      origin.style.opacity = '0';
      overlay.dataset.phase = 'color';
      lockPointer(true);
      session.iconKeys = tag?.isDefault ? ['circle'] : TAG_ICON_KEYS;
      const gridToggle = overlay.querySelector('.prototype-grid-toggle');
      const iconGrid = overlay.querySelector('.prototype-icon-grid');
      function showGrid(open) {
        session.grid.t = open ? 1 : 0; state.gridOpen = open;
        gridToggle.setAttribute('aria-expanded', String(open)); emit(true);
      }
      gridToggle.addEventListener('click', e => {
        e.stopPropagation(); if (armed() && state.phase === 'icon') showGrid(!state.gridOpen);
      });
      session.iconKeys.forEach(key => {
        const button = document.createElement('button');
        button.type = 'button'; button.className = 'sym-btn prototype-grid-icon';
        button.innerHTML = getTagIconSvg(key); button.dataset.icon = key;
        button.setAttribute('aria-label', `图标 ${key}`);
        button.addEventListener('click', e => {
          e.stopPropagation(); if (!armed() || !state.gridOpen) return;
          candidate.icon = key; paint(); showGrid(false);
        });
        iconGrid.appendChild(button);
      });
      function move(dx, dy) {
        if (state.phase !== 'color' || !armed()) return;
        const point = session.pointer || project(session.candidate.color);
        session.pointer = { x: point.x + dx, y: point.y + dy };
        const p = plane();
        session.pointer.x = clamp(session.pointer.x, 0, p.w);
        session.pointer.y = clamp(session.pointer.y, 0, p.h);
        sample(session.pointer); emit();
      }
      window.prototypePointerDelta = move;
      overlay.addEventListener('pointermove', e => {
        if (!window.webkit?.messageHandlers?.prototypeLab) move(e.movementX, e.movementY);
      });
      overlay.addEventListener('wheel', e => {
        e.preventDefault(); if (!armed()) return;
        if (state.phase !== 'color') return;
        const key = mapping === 'C' ? 's' : 'v';
        session.color[key] = clamp(session.color[key] - e.deltaY * 0.002, 0.1, 1);
        session.snapped = null; candidate.color = hex(session.color); paint(); emit();
      }, { passive: false });
      overlay.addEventListener('contextmenu', e => { e.preventDefault(); close(false); });
      overlay.addEventListener('click', e => {
        e.stopPropagation();
        if (!session || !armed()) return;
        if (e.target.closest('.prototype-icon-grid, .prototype-grid-toggle')) return;
        if (state.phase === 'color') setPhase('icon');
        else if (e.target.closest('.prototype-orb') && state.phase === 'icon') close(true);
        else close(false);
      });
      session.keyHandler = e => { if (e.key === 'Escape') { e.stopPropagation(); close(false); } };
      document.addEventListener('keydown', session.keyHandler, true);
      session.draw = draw; engine.frameHooks.add(draw);
      paint(); draw(); emit(true);
    }
    function lockPointer(locked) {
      if (window.webkit?.messageHandlers?.prototypeLab) {
        window.webkit.messageHandlers.prototypeLab.postMessage({ kind: 'pointer', locked });
      } else if (locked) {
        session?.overlay.requestPointerLock?.()?.catch(() => close(false));
      } else if (document.pointerLockElement) document.exitPointerLock();
      state.pointerLocked = locked;
    }
    function armed() {
      return session && engine.clock - session.started > 0.24 && engine.clock - session.lastClick > 0.22 && session.progress.x > 0.9 && state.phase !== 'closing';
    }
    function setPhase(next) {
      if (!session || state.phase === 'closing') return;
      lockPointer(next === 'color');
      session.overlay.dataset.phase = next;
      session.lastClick = engine.clock; state.phase = next; session.resume = next; session.phase.t = next === 'icon' ? 1 : 0;
      session.orb.setAttribute('aria-label', next === 'icon' ? '确认 Tag' : '锁定颜色');
      paint(); emit(true);
    }
    function plane() {
      const r = document.getElementById('boardWindow').getBoundingClientRect();
      return { w: r.width, h: r.height, cx: r.width / 2, cy: r.height / 2 + 12, radius: Math.min(r.width - 70, r.height - 100) / 2 };
    }
    function project(color) {
      const p = plane(), c = hsv(color);
      if (mapping === 'A') return { x: p.cx + Math.cos(c.h * Math.PI / 180) * c.s * p.radius, y: p.cy + Math.sin(c.h * Math.PI / 180) * c.s * p.radius };
      return { x: 30 + c.h / 360 * (p.w - 60), y: 80 + (mapping === 'B' ? 1 - c.s : 1 - c.v) * (p.h - 120) };
    }
    function sample(point) {
      const p = plane(), c = session.color;
      if (mapping === 'A') {
        c.h = (Math.atan2(point.y - p.cy, point.x - p.cx) * 180 / Math.PI + 360) % 360;
        c.s = clamp(Math.hypot(point.x - p.cx, point.y - p.cy) / p.radius, 0, 1);
      } else {
        c.h = clamp((point.x - 30) / (p.w - 60), 0, 0.999) * 360;
        c[mapping === 'B' ? 's' : 'v'] = clamp(1 - (point.y - 80) / (p.h - 120), 0.12, 1);
      }
      if (snapEnabled) {
        if (session.snapped) {
          const position = project(session.snapped.color);
          if (Math.hypot(position.x - point.x, position.y - point.y) > 20) session.snapped = null;
        }
        if (!session.snapped) session.snapped = store.tags.find(tag => {
          const position = project(tag.color);
          return Math.hypot(position.x - point.x, position.y - point.y) < 10;
        }) || null;
      } else session.snapped = null;
      session.candidate.color = session.snapped?.color || hex(c);
      paint();
    }
    function paint() {
      if (!session) return;
      const { overlay, orb, candidate, color, snapped } = session;
      orb.style.background = makeOrbBackground(candidate.color);
      orb.innerHTML = state.phase === 'icon' ? getTagIconSvg(candidate.icon) : '';
      Object.assign(state, { color: candidate.color, icon: candidate.icon, hsv: hsv(candidate.color), inputHSV: { ...color }, snapped: snapped?.id || null });
      overlay.querySelectorAll('[data-icon]').forEach(button => {
        const selected = button.dataset.icon === candidate.icon;
        button.classList.toggle('primary', selected); button.setAttribute('aria-pressed', String(selected));
      });
      overlay.querySelector('.prototype-snap').style.opacity = snapped ? '1' : '0';

    }
    function close(commit) {
      if (!session || state.phase === 'closing') return;
      lockPointer(false);
      session.commit = commit; session.progress.t = 0; session.phase.t = 0; session.grid.t = 0; state.gridOpen = false;
      state.phase = 'closing'; emit(true);
    }
    function draw() {
      if (!session) return;
      const { overlay, orb, origin, progress, phase, grid } = session;
      const g = clamp(progress.x, 0, 1.12), q = clamp(phase.x, 0, 1);
      state.spring = { grow: progress.x, growVelocity: progress.v, icons: phase.x, iconsVelocity: phase.v };
      const boardRect = document.getElementById('boardWindow').getBoundingClientRect();
      const originRect = origin.getClientRects().length ? origin.getBoundingClientRect() : null;
      const from = originRect ? { x: originRect.x - boardRect.x + originRect.width / 2, y: originRect.y - boardRect.y + originRect.height / 2 } : session.from;
      const x = from.x, y = from.y;
      const size = 32 + (32 * 1.3 - 32) * g;
      orb.style.cssText += `;left:${x - size / 2}px;top:${y - size / 2}px;width:${size}px;height:${size}px;opacity:${Math.min(1, progress.x * 4)};`;
      orb.querySelector('svg')?.style.setProperty('opacity', String(q));
      const toggle = overlay.querySelector('.prototype-grid-toggle');
      const boardWidth = boardRect.width;
      const toggleX = x + size / 2 + 8 + 16 < boardWidth - 16 ? x + size / 2 + 8 : x - size / 2 - 40;
      toggle.style.cssText = `left:${toggleX}px;top:${y - 16}px;opacity:${q * g};pointer-events:${state.phase === 'icon' ? 'auto' : 'none'};`;
      const iconGrid = overlay.querySelector('.prototype-icon-grid');
      const width = Math.min(248, boardWidth - 32), height = Math.ceil(session.iconKeys.length / 5) * 40 + 16;
      const left = clamp(x - width / 2, 16, boardWidth - width - 16);
      const top = clamp(y - size / 2 - 12 - height, 16, boardRect.height - height - 16);
      const t = clamp(grid.x, 0, 1.1);
      iconGrid.style.cssText = `left:${left}px;top:${top}px;width:${width}px;transform-origin:${x - left}px ${y - top}px;transform:scale(${0.85 + 0.15 * t}) translateY(${(1 - t) * 12}px);opacity:${clamp(t, 0, 1) * g};pointer-events:${state.gridOpen && t > 0.8 && state.phase === 'icon' ? 'auto' : 'none'};`;
      iconGrid.setAttribute('aria-hidden', String(!state.gridOpen));
      const snap = overlay.querySelector('.prototype-snap'); snap.style.left = `${x + size * 0.2}px`; snap.style.top = `${y - size * 0.28}px`;
      if (state.phase === 'closing' && Math.abs(progress.x) < 0.001 && Math.abs(progress.v) < 0.02 && Math.abs(grid.x) < 0.001 && Math.abs(grid.v) < 0.02) finish();
    }
    function finish() {
      const { origin, sourceOpacity, overlay, progress, phase, grid, keyHandler, draw, commit, candidate, tag } = session;
      if (commit) {
        if (tag) { tag.color = candidate.color; if (!tag.isDefault) tag.icon = candidate.icon; }
        else { store.tags.push(candidate); d.tagId = candidate.id; }
        sync();
      }
      lockPointer(false);
      window.prototypePointerDelta = null;
      origin.style.opacity = sourceOpacity;
      overlay.remove(); document.removeEventListener('keydown', keyHandler, true);
      engine.frameHooks.delete(draw); engine.springs.delete(progress); engine.springs.delete(phase); engine.springs.delete(grid);
      session = null; Object.keys(state).forEach(key => delete state[key]); state.phase = 'idle';
      emit(true);
    }
  };

  window.startLayoutTagPrototype = context => {
    app = context;
    const lab = document.createElement('aside'); lab.className = 'prototype-lab';
    lab.innerHTML = `<div class="prototype-lab-row">THROWAWAY #30 / #31 · <button data-action="prev">←</button><span id="prototypeVariant"></span><button data-action="next">→</button><button data-action="mapping">选色映射</button><button data-action="snap">吸附</button><button data-action="slow">0.25×</button><button data-action="reduce">减弱动态</button><button data-action="theme">浅 / 深</button></div><div class="prototype-lab-row"><button data-size="364,382">364 × 382</button><button data-size="752,382">752 × 382</button><button data-size="752,518">752 × 518</button><button data-view="editor">Event Editor</button><button data-view="settings">App Settings</button><button data-view="overview">Overview</button><button data-view="plans">Plans</button><button data-view="overdue">Overdue</button><button data-view="archive">Archive</button><button data-action="reset">重置</button></div><output></output><details><summary>完整状态与映射</summary><pre></pre></details>`;
    document.body.appendChild(lab);
    const api = {
      get state() { emit(true); return latestState; },
      variant(next) {
        picker?.cancel(); variant = 'A'; document.documentElement.dataset.layout = variant;
        const url = new URL(location.href); url.searchParams.set('variant', variant); url.searchParams.set('mapping', mapping); history.replaceState(null, '', url);
        document.getElementById('prototypeVariant').textContent = `${variant} · ${variants[variant].name}`;
        requestAnimationFrame(() => { app.remeasure(); emit(true); });
      },
      mapping(next) {
        picker?.cancel(); mapping = variants[next] ? next : Object.keys(variants)[(Object.keys(variants).indexOf(mapping) + 1) % 3];
        const url = new URL(location.href); url.searchParams.set('mapping', mapping); history.replaceState(null, '', url);
        emit(true);
      },
      size(w, h) {
        if (window.webkit?.messageHandlers?.prototypeLab) window.webkit.messageHandlers.prototypeLab.postMessage({ kind: 'size', width: w, height: h });
        else { document.getElementById('boardWindow').style.width = `${w}px`; document.getElementById('boardWindow').style.height = `${h}px`; }
        requestAnimationFrame(() => { app.remeasure(); emit(true); });
      },
      view(view) { picker?.cancel(); if (view === 'editor') app.openEditor(); else app.switchView(view); emit(true); },
      snap() { snapEnabled = !snapEnabled; emit(true); },
      slow() { app.engine.timeScale = app.engine.timeScale === 1 ? 0.25 : 1; emit(true); },
      reduce() { app.setReducedMotion(!app.engine.reduceMotion); emit(true); },
      theme() { app.setTheme(document.body.dataset.theme === 'dark' ? 'light' : 'dark'); emit(true); },
      reset() { location.reload(); },
      sample() {
        api.view('editor'); app.ui.editorDraft.title = '整理论文终稿'; app.ui.editorDraft.note = '**图 3** 核对坐标单位\n\n- 图注与正文保持一致\n- 导出 PDF';
        app.render(); emit(true);
      }
    };
    window.prototypeLab = api;
    lab.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.view) api.view(b.dataset.view);
      if (b.dataset.size) api.size(...b.dataset.size.split(',').map(Number));
      const action = b.dataset.action;
      if (action === 'prev' || action === 'next') api.variant(Object.keys(variants)[(Object.keys(variants).indexOf(variant) + (action === 'next' ? 1 : 2)) % 3]);
      else api[action]?.();
    });
    document.addEventListener('keydown', e => {
      if (e.target.closest('input, textarea, [contenteditable="true"]')) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); api.variant(Object.keys(variants)[(Object.keys(variants).indexOf(variant) + (e.key === 'ArrowRight' ? 1 : 2)) % 3]); }
    });
    document.addEventListener('click', () => requestAnimationFrame(() => emit(true)));
    document.addEventListener('input', () => emit());
    const board = document.getElementById('boardWindow');
    new ResizeObserver(() => {
      board.style.setProperty('--prototype-board-height', `${board.clientHeight}px`);
      emit();
    }).observe(board);
    app.engine.timers.push({ at: app.engine.clock + 1.2, fn: () => emit(true) });
    api.variant(variant); api.sample();
  };
})();
