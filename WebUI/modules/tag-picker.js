import { newRecordId } from './record-id.js';
import { boardState, ui } from './state.js';
import { getTag, getTagIconSvg, makeOrbBackground, hexToHsl } from './tag.js';
import { ICONS, TAG_ICON_KEYS } from './icons.js';
import { syncTransient, viewDisposers } from './view-effects.js';
import { client } from './environment.js';
import { nativeCommand, reportNativeError } from './native-state.js';
import { renderInspectorOnly } from './inspector.js';
import { createTagWrites, tagRemovedFrom, tagWrittenIn } from './tag-save.js';
import { TOKENS, clamp, engine, f2, mk } from './motion.js';

// 提交中同一 Tag 的再次写入（重复提交或删除冲突）按 ADR-0006 拦截并反馈
const TAG_WRITE_BUSY_MESSAGE = '该 Tag 正在保存中，请稍后再试';
// 登记 Tag 写入的身份与互斥：跨 Picker 实例按记录 id 生效（写入独立于组件生命周期）
const tagWrites = createTagWrites();

const TAG_PICKER = {
  size: 32, gap: 8, padY: 8, scale: 1.3, radius: 46, lightness: 58,
  huePerPoint: 1, saturationPerPoint: 0.4, snap: 10, release: 20,
  openGuard: 0.24, phaseGuard: 0.22, iconColumns: 5, iconStep: 32, iconRest: 0.14,
  iconSize: 16, iconAngle: 0.66, iconEdgeFade: 0.5,
  restDistance: 0.002, restSpeed: 0.04
};
let gesture = null;

function tagSpringAtRest(spring) {
  return Math.abs(spring.x - spring.t) < TAG_PICKER.restDistance && Math.abs(spring.v) < TAG_PICKER.restSpeed;
}

function tagIconIndex(column, row) {
  const wrap = value => ((Math.round(value) % TAG_PICKER.iconColumns) + TAG_PICKER.iconColumns) % TAG_PICKER.iconColumns;
  return wrap(row) * TAG_PICKER.iconColumns + wrap(column);
}

function renderTagPickerSection(draft) {
  const root = document.getElementById('tagPickerRoot');
  if (!root) return;
  root.innerHTML = `<div class="tag-zone" id="edTagZone">
    <button type="button" class="sym-btn sm" id="btnToggleTagCreate" aria-label="新建 Tag">${ICONS.plus}</button>
  </div>`;
  const zone = root.firstElementChild;
  const add = zone.firstElementChild;
  zone.style.setProperty('--tag-picker-size', `${TAG_PICKER.size}px`);
  const stride = TAG_PICKER.size + TAG_PICKER.gap;
  let scrollOffset = 0;
  let initialAligned = false;
  let mirror = null;
  const positions = new Map();
  let circular = false;
  let ringLen = 0;

  function clearMirror() {
    mirror?.remove();
    mirror = null;
  }

  function drawRail() {
    const viewH = zone.clientHeight;
    let mirrorSrc = null;
    let mirrorY = 0;
    positions.forEach((spring, item) => {
      let y = spring.x;
      if (circular && ringLen) {
        const raw = ((y % ringLen) + ringLen) % ringLen;
        y = raw >= Math.max(viewH, ringLen - TAG_PICKER.size) ? raw - ringLen : raw;
      }
      item.style.translate = `0 ${f2(y)}px`;
      if (circular && y > viewH - TAG_PICKER.size && y - ringLen + TAG_PICKER.size > 0) {
        mirrorSrc = item;
        mirrorY = y - ringLen;
      }
    });
    if (!mirrorSrc) { clearMirror(); return; }
    if (!mirror) {
      mirror = document.createElement('div');
      mirror.setAttribute('aria-hidden', 'true');
      mirror.inert = true;
      zone.appendChild(mirror);
    }
    const isPill = mirrorSrc.classList.contains('tag-icon-pill');
    mirror.className = `tag-wrap-mirror ${isPill ? 'is-pill orb-surface' : 'is-add'}${mirrorSrc.classList.contains('selected') ? ' selected' : ''}`;
    mirror.style.background = isPill ? mirrorSrc.style.background : '';
    mirror.style.translate = `0 ${f2(mirrorY)}px`;
    if (mirror.innerHTML !== mirrorSrc.innerHTML) mirror.innerHTML = mirrorSrc.innerHTML;
  }

  function layoutRail() {
    const items = [...zone.querySelectorAll(':scope > .tag-icon-pill, :scope > #btnToggleTagCreate')];
    const viewH = zone.clientHeight;
    const linearH = items.length * stride - TAG_PICKER.gap + TAG_PICKER.padY * 2;
    const wasCircular = circular;
    const oldRingLen = ringLen;
    circular = items.length >= 4 && viewH > 0 && linearH > viewH + 1;
    ringLen = items.length * stride;
    zone.classList.toggle('circular', circular);
    if (!circular) scrollOffset = 0;
    if (circular && !initialAligned) {
      initialAligned = true;
      const selected = items.findIndex(item => item.classList.contains('selected'));
      if (selected >= 0 && selected * stride + TAG_PICKER.padY + TAG_PICKER.size > viewH - TAG_PICKER.padY) {
        scrollOffset = Math.max(0, selected * stride + TAG_PICKER.padY - (viewH - TAG_PICKER.size) / 2);
      }
    }
    for (const [item, spring] of positions) {
      if (!items.includes(item)) { engine.springs.delete(spring); positions.delete(item); }
    }
    items.forEach((item, index) => {
      const target = index * stride + TAG_PICKER.padY - scrollOffset;
      let spring = positions.get(item);
      if (!spring) {
        const start = positions.get(add)?.x ?? target;
        spring = mk(start, TOKENS.cardPosition);
        positions.set(item, spring);
      } else if (wasCircular && oldRingLen && (oldRingLen !== ringLen || !circular)) {
        const raw = ((spring.x % oldRingLen) + oldRingLen) % oldRingLen;
        spring.x = raw >= Math.max(viewH, oldRingLen - TAG_PICKER.size) ? raw - oldRingLen : raw;
      }
      spring.t = target;
      if (circular && wasCircular && oldRingLen !== ringLen) {
        spring.x += Math.round((target - spring.x) / ringLen) * ringLen;
      }
    });
    drawRail();
  }

  ui.syncTagPicker = () => {
    if (!boardState.store.tags.some(tag => tag.id === draft.snapshot().tagId)) draft.change({ field: 'tagId', value: 'default' });
    const mutate = () => {
      zone.querySelectorAll('[data-tag-id]').forEach(pill => {
        if (!boardState.store.tags.some(tag => tag.id === pill.dataset.tagId)) pill.remove();
      });
      boardState.store.tags.forEach(tag => {
        let pill = [...zone.querySelectorAll('[data-tag-id]')].find(el => el.dataset.tagId === tag.id);
        if (!pill) {
          pill = document.createElement('button');
          pill.type = 'button';
          pill.className = 'tag-icon-pill orb-surface';
          pill.dataset.tagId = tag.id;
          pill.setAttribute('aria-label', tag.id === 'default' ? '默认 Tag' : 'Tag');
          zone.insertBefore(pill, add);
          bindOrbDragDeleteItem(pill, {
            zoneEl: zone, outThreshold: 38,
            getBg: el => makeOrbBackground(getTag(el.dataset.tagId).color),
            getGlyphSvg: el => getTagIconSvg(getTag(el.dataset.tagId).icon),
            canDelete: el => el.dataset.tagId !== 'default',
            onClick: el => select(el),
            onDelete: el => deleteTag(el)
          });
          pill.addEventListener('click', e => { if (e.detail === 0 || (gesture?.source === pill && gesture.closing)) select(pill); });
        }
        pill.style.background = makeOrbBackground(tag.color);
        pill.innerHTML = getTagIconSvg(tag.icon);
        pill.classList.toggle('selected', draft.snapshot().tagId === tag.id);
        pill.setAttribute('aria-pressed', String(draft.snapshot().tagId === tag.id));
      });
    };
    mutate();
    layoutRail();
  };

  function select(pill) {
    if (draft.snapshot().tagId === pill.dataset.tagId) beginTagGesture(pill, getTag(draft.snapshot().tagId), commit);
    else {
      draft.change({ field: 'tagId', value: pill.dataset.tagId });
      ui.syncTagPicker();
      renderInspectorOnly();
    }
  }

  // 写入契约（save-commit）：成功才选中新 Tag；飞行中保留用户更新过的选择；卸载不丢弃已确认写入
  function commit(tag) {
    const selectedBefore = draft.snapshot().tagId;
    const proceed = tagWrites.start({
      id: tag.id,
      send: () => nativeCommand('upsertTag', { tag }),
      verify: async () => tagWrittenIn(await nativeCommand('syncCalendar'), tag),
      onCommitted: () => {
        if (draft.snapshot().tagId === selectedBefore) draft.change({ field: 'tagId', value: tag.id });
        ui.syncTagPicker?.();
        renderInspectorOnly();
      },
      onError: message => reportNativeError(new Error(message))
    });
    if (!proceed) reportNativeError(new Error(TAG_WRITE_BUSY_MESSAGE));
  }

  function deleteTag(el) {
    const id = el.dataset.tagId;
    const proceed = tagWrites.start({
      id,
      send: () => nativeCommand('deleteTag', { id }),
      verify: async () => tagRemovedFrom(await nativeCommand('syncCalendar'), id),
      onCommitted: () => { ui.syncTagPicker?.(); renderInspectorOnly(); },
      onError: message => { el.classList.remove('dragging-origin'); reportNativeError(new Error(message)); }
    });
    if (!proceed) { el.classList.remove('dragging-origin'); reportNativeError(new Error(TAG_WRITE_BUSY_MESSAGE)); }
  }

  const onWheel = e => {
    if (!zone.classList.contains('circular') || gesture) return;
    e.preventDefault();
    scrollOffset += e.deltaY;
    layoutRail();
  };
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(layoutRail) : null;
  if (ro) ro.observe(zone);
  zone.addEventListener('wheel', onWheel, { passive: false });
  engine.frameHooks.add(drawRail);
  add.addEventListener('click', () => beginTagGesture(add, null, commit));
  ui.syncTagPicker();
  const raf = requestAnimationFrame(layoutRail);
  viewDisposers.push(() => {
    cancelAnimationFrame(raf);
    zone.removeEventListener('wheel', onWheel);
    engine.frameHooks.delete(drawRail);
    positions.forEach(spring => engine.springs.delete(spring));
    if (ro) ro.disconnect();
    gesture?.cancel();
  });
}

function hslColor(h, s) {
  const l = TAG_PICKER.lightness / 100;
  const a = s / 100 * Math.min(l, 1 - l);
  const channel = n => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0');
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`.toUpperCase();
}

function beginTagGesture(source, tag, commit) {
  if (gesture) {
    if (gesture.source === source && gesture.closing) gesture.reopen();
    return;
  }
  const origin = source.getBoundingClientRect();
  const start = { x: origin.x + origin.width / 2, y: origin.y + origin.height / 2 };
  const board = document.getElementById('boardWindow').getBoundingClientRect();
  const safe = { x: clamp(start.x, board.left + TAG_PICKER.radius, board.right - TAG_PICKER.radius),
    y: clamp(start.y, board.top + TAG_PICKER.radius, board.bottom - TAG_PICKER.radius) };
  const overlay = document.createElement('div');
  overlay.className = 'tag-gesture';
  overlay.dataset.tagGesture = 'color';
  overlay.setAttribute('role', 'img');
  overlay.setAttribute('aria-label', 'Tag Picker');
  overlay.style.setProperty('--tag-membrane-size', `${TAG_PICKER.radius * 2}px`);
  overlay.style.setProperty('--tag-orb-size', `${TAG_PICKER.size}px`);
  overlay.style.setProperty('--tag-icon-size', `${TAG_PICKER.iconSize}px`);
  overlay.innerHTML = `<div class="picker-membrane tag-membrane" data-tag-membrane></div><div class="tag-gesture-orb orb-surface" data-tag-orb></div>
    <div class="tag-sphere-icons">${TAG_ICON_KEYS.map(key => `<span data-tag-icon="${key}">${getTagIconSvg(key)}</span>`).join('')}</div>`;
  document.body.appendChild(overlay);
  source.classList.add('tag-gesture-origin');
  const orb = overlay.querySelector('[data-tag-orb]');
  const membrane = overlay.querySelector('[data-tag-membrane]');
  const icons = [...overlay.querySelectorAll('[data-tag-icon]')];
  const expand = mk(0, TOKENS.tagOrb);
  const film = mk(0, TOKENS.tagOrb);
  const initialIcon = Math.max(0, TAG_ICON_KEYS.indexOf(tag?.icon || 'circle'));
  const iconScrollX = mk(initialIcon % TAG_PICKER.iconColumns, TOKENS.tagIcon);
  const iconScrollY = mk(Math.floor(initialIcon / TAG_PICKER.iconColumns), TOKENS.tagIcon);
  expand.t = 1;
  let phase = 'color', ready = !client.capabilities.lockedPointer, confirmed = false;
  let began = engine.clock, changed = engine.clock, moved = engine.clock;
  let [hue, saturation] = hexToHsl(tag?.color || '#BF5AF2');
  let color = tag?.color || hslColor(hue, saturation);
  let snapped = tag?.color || null;
  let iconOffsetX = iconScrollX.x, iconOffsetY = iconScrollY.x;
  let pointer = null;
  const unsubscribe = client.capabilities.lockedPointer ? client.subscribe((event, payload) => {
    if (event === 'tagGestureDidBegin') {
      if (phase === 'closing') unlock();
      else ready = true;
    }
    if (event === 'tagGestureDidCancel') cancel();
    if (event === 'tagGestureInput') input(payload);
  }) : () => {};

  function unlock() {
    ready = false;
    if (client.capabilities.lockedPointer) client.execute('endTagGesture').catch(reportNativeError);
    document.documentElement.classList.remove('tag-gesture-active');
  }

  function lock() {
    document.documentElement.classList.add('tag-gesture-active');
    if (client.capabilities.lockedPointer) client.execute('beginTagGesture').catch(error => { cancel(); reportNativeError(error); });
  }

  function close(save) {
    if (save) {
      iconOffsetX = Math.round(iconOffsetX);
      iconOffsetY = Math.round(iconOffsetY);
      iconScrollX.t = iconOffsetX;
      iconScrollY.t = iconOffsetY;
    }
    confirmed = save;
    phase = 'closing';
    overlay.dataset.tagGesture = phase;
    expand.t = 0;
    film.t = 0;
    unlock();
    syncTransient(cancel, false);
  }
  function cancel() { close(false); }

  function distance(hex) {
    const [h, s] = hexToHsl(hex);
    const dh = Math.min(Math.abs(h - hue), 360 - Math.abs(h - hue));
    return Math.hypot(dh / TAG_PICKER.huePerPoint, (s - saturation) / TAG_PICKER.saturationPerPoint);
  }

  function pickColor() {
    if (snapped && distance(snapped) > TAG_PICKER.release) snapped = null;
    if (!snapped) {
      const nearest = boardState.store.tags.map(t => t.color).sort((a, b) => distance(a) - distance(b))[0];
      if (nearest && distance(nearest) <= TAG_PICKER.snap) snapped = nearest;
    }
    color = snapped || hslColor(hue, saturation);
  }

  function input({ kind, dx = 0, dy = 0 }) {
    if (!ready || phase === 'closing') return;
    if (kind === 'confirm') {
      if (engine.clock - began < TAG_PICKER.openGuard || expand.x <= 0.9 || engine.clock - changed < TAG_PICKER.phaseGuard) return;
      if (phase === 'color' && tag?.id !== 'default') {
        phase = 'icons';
        overlay.dataset.tagGesture = phase;
        film.t = 1;
        changed = engine.clock;
      } else close(true);
    } else if (phase === 'color') {
      if (kind === 'move') hue = ((hue + (Math.abs(dx) >= Math.abs(dy) ? dx : dy) * TAG_PICKER.huePerPoint) % 360 + 360) % 360;
      if (kind === 'scroll') saturation = clamp(saturation + dy * TAG_PICKER.saturationPerPoint, 0, 100);
      pickColor();
    } else if (kind === 'move') {
      iconOffsetX -= dx / TAG_PICKER.iconStep;
      iconOffsetY -= dy / TAG_PICKER.iconStep;
      iconScrollX.t = iconOffsetX;
      iconScrollY.t = iconOffsetY;
      moved = engine.clock;
    }
  }

  function confirm(e) {
    if (e.button !== 0 || !ready) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!client.capabilities.lockedPointer) input({ kind: 'confirm' });
  }
  function cancelContext(e) { e.preventDefault(); e.stopImmediatePropagation(); cancel(); }
  function move(e) {
    if (client.capabilities.lockedPointer) return;
    const dx = e.movementX || (pointer ? e.clientX - pointer.x : 0);
    const dy = e.movementY || (pointer ? e.clientY - pointer.y : 0);
    pointer = { x: e.clientX, y: e.clientY };
    input({ kind: 'move', dx, dy });
  }
  function scroll(e) {
    e.preventDefault();
    if (!client.capabilities.lockedPointer) input({ kind: 'scroll', dy: -e.deltaY });
  }

  function finish() {
    const selected = tagIconIndex(iconScrollX.x, iconScrollY.x);
    const result = { id: tag?.id || `tag_${newRecordId()}`, color, icon: tag?.id === 'default' ? 'circle' : TAG_ICON_KEYS[selected] };
    overlay.remove();
    source.classList.remove('tag-gesture-origin');
    [expand, film, iconScrollX, iconScrollY].forEach(s => engine.springs.delete(s));
    engine.frameHooks.delete(draw);
    unsubscribe();
    document.removeEventListener('pointerdown', confirm, true);
    document.removeEventListener('pointermove', move, true);
    document.removeEventListener('wheel', scroll, true);
    document.removeEventListener('contextmenu', cancelContext, true);
    window.removeEventListener('blur', cancel);
    window.removeEventListener('pagehide', cancel);
    syncTransient(cancel, false);
    gesture = null;
    if (confirmed) Promise.resolve(commit(result)).catch(reportNativeError);
  }

  function draw() {
    const p = expand.x;
    overlay.style.left = `${start.x + (safe.x - start.x) * p}px`;
    overlay.style.top = `${start.y + (safe.y - start.y) * p}px`;
    const scale = 1 + (TAG_PICKER.scale - 1) * p;
    orb.style.transform = `translate(-50%, -50%) scale(${scale})`;
    orb.style.background = makeOrbBackground(color);
    membrane.style.opacity = String(clamp(film.x, 0, 1));
    membrane.style.transform = `translate(-50%, -50%) scale(${0.7 + 0.3 * film.x})`;
    if (engine.clock - moved >= TAG_PICKER.iconRest) {
      iconScrollX.t = Math.round(iconOffsetX);
      iconScrollY.t = Math.round(iconOffsetY);
    }
    const column = Math.round(iconScrollX.x), row = Math.round(iconScrollY.x);
    const halfGrid = (TAG_PICKER.iconColumns - 1) / 2;
    icons.forEach((el, index) => {
      const c = column + index % TAG_PICKER.iconColumns - halfGrid;
      const r = row + Math.floor(index / TAG_PICKER.iconColumns) - halfGrid;
      const dx = c - iconScrollX.x, dy = r - iconScrollY.x;
      const longitude = dx * TAG_PICKER.iconAngle, latitude = dy * TAG_PICKER.iconAngle;
      const depth = Math.max(0, Math.cos(longitude) * Math.cos(latitude));
      const edge = clamp((halfGrid - Math.max(Math.abs(dx), Math.abs(dy))) / TAG_PICKER.iconEdgeFade, 0, 1);
      const visible = Math.abs(longitude) < Math.PI / 2 && Math.abs(latitude) < Math.PI / 2 && tag?.id !== 'default';
      const key = TAG_ICON_KEYS[tagIconIndex(c, r)];
      if (el.dataset.tagIcon !== key) {
        el.dataset.tagIcon = key;
        el.innerHTML = getTagIconSvg(key);
      }
      const x = Math.sin(longitude) * Math.cos(latitude) * TAG_PICKER.radius;
      const y = Math.sin(latitude) * TAG_PICKER.radius;
      el.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px) scale(${0.6 + 0.4 * depth}) scaleX(${Math.max(0.15, Math.cos(longitude))}) scaleY(${Math.max(0.15, Math.cos(latitude))})`;
      const opacity = visible ? depth ** 3 * edge * clamp(film.x, 0, 1) : 0;
      el.style.opacity = String(opacity);
      el.setAttribute('aria-hidden', String(opacity < 0.01));
    });
    if (phase === 'closing' && tagSpringAtRest(expand) && tagSpringAtRest(film) && (!confirmed || (tagSpringAtRest(iconScrollX) && tagSpringAtRest(iconScrollY)))) finish();
  }

  gesture = { source, cancel, get closing() { return phase === 'closing'; }, reopen() {
    phase = film.x > 0.5 ? 'icons' : 'color';
    overlay.dataset.tagGesture = phase;
    confirmed = false;
    expand.t = 1;
    film.t = phase === 'icons' ? 1 : 0;
    began = changed = engine.clock;
    syncTransient(cancel, true);
    lock();
  } };
  syncTransient(cancel, true);
  document.addEventListener('pointerdown', confirm, true);
  document.addEventListener('pointermove', move, true);
  document.addEventListener('wheel', scroll, { capture: true, passive: false });
  document.addEventListener('contextmenu', cancelContext, true);
  window.addEventListener('blur', cancel);
  window.addEventListener('pagehide', cancel);
  lock();
  draw();
  engine.frameHooks.add(draw);
}

function returnDraggedOrb(origin, ghost) {
  const from = ghost.getBoundingClientRect();
  const initialOpacity = Number(getComputedStyle(origin).opacity);
  const ghostWidth = ghost.offsetWidth;
  const ring = ghost.querySelector('.tag-drag-ring');
  ring.style.opacity = '0';
  ghost.style.transition = 'none';
  origin.style.opacity = String(initialOpacity);
  origin.classList.add('returning-origin');
  origin.classList.remove('dragging-origin');
  const progress = mk(0, TOKENS.soft);
  progress.t = 1;
  let handoff = 0;

  function finish() {
    origin.classList.remove('returning-origin');
    origin.style.removeProperty('opacity');
    ghost.remove();
    engine.springs.delete(progress);
    engine.frameHooks.delete(draw);
  }

  function draw() {
    if (!origin.isConnected || !origin.getClientRects().length) {
      finish();
      return;
    }
    const to = origin.getBoundingClientRect();
    const interpolate = (start, end) => start + (end - start) * progress.x;
    const width = interpolate(from.width, to.width);
    ghost.style.left = `${interpolate(from.left + from.width / 2, to.left + to.width / 2)}px`;
    ghost.style.top = `${interpolate(from.top + from.height / 2, to.top + to.height / 2)}px`;
    ghost.style.transform = `translate(-50%, -50%) scale(${width / ghostWidth})`;
    handoff = Math.max(handoff, clamp((progress.x - 0.9) / 0.1, 0, 1));
    ghost.style.opacity = String(1 - handoff);
    origin.style.opacity = String(initialOpacity + (1 - initialOpacity) * handoff);
    if (tagSpringAtRest(progress)) finish();
  }

  draw();
  engine.frameHooks.add(draw);
  return finish;
}

function dismissDraggedOrb(origin, ghost, onDelete) {
  const progress = mk(1, TOKENS.tagOrb);
  progress.t = 0;
  ghost.style.transition = 'none';
  origin.inert = true;
  const draw = () => {
    const p = clamp(progress.x, 0, 1);
    ghost.style.opacity = String(p);
    ghost.style.transform = `translate(-50%, -50%) scale(${1.16 + (1 - p) * 0.32})`;
    origin.style.opacity = String(p * 0.16);
    if (tagSpringAtRest(progress)) {
      engine.springs.delete(progress);
      engine.frameHooks.delete(draw);
      ghost.remove();
      Promise.resolve(onDelete(origin)).finally(() => { origin.style.removeProperty('opacity'); origin.inert = false; });
    }
  };
  engine.frameHooks.add(draw);
}

function bindOrbDragDeleteItem(el, { zoneEl, outThreshold = 38, getBg, getGlyphSvg, canDelete, onClick, onDelete }) {
  let finishReturn;
  let cancelDrag;
  viewDisposers.push(() => { cancelDrag?.(); finishReturn?.(); });
  el.addEventListener('pointerdown', e => {
    if (e.button !== 0 || gesture) return;
    e.stopPropagation();
    const startX = e.clientX, startY = e.clientY;
    let dragging = false;
    let ghost = null;
    let armStart = null;
    let armed = false;
    let rafId = null;
    const ARM_MS = 450;

    function distOutsideRect(x, y, r) {
      const dx = x < r.left ? r.left - x : (x > r.right ? x - r.right : 0);
      const dy = y < r.top ? r.top - y : (y > r.bottom ? y - r.bottom : 0);
      return Math.hypot(dx, dy);
    }

    function updateArmLoop() {
      if (!dragging || !ghost) return;
      if (armStart !== null && canDelete(el)) {
        const elapsed = (performance.now() - armStart) * engine.timeScale;
        const progress = clamp(elapsed / ARM_MS, 0, 1);
        const circ = 2 * Math.PI * 21.5;
        const ring = ghost.querySelector('.arm-ring');
        if (ring) ring.style.strokeDashoffset = (circ * (1 - progress)).toFixed(2);
        if (progress >= 1 && !armed) {
          armed = true;
          ghost.classList.add('armed');
          const orbEl = ghost.querySelector('.tag-drag-orb');
          if (orbEl) orbEl.innerHTML = ICONS.trash.replace('<svg ', '<svg class="glyph" ');
        }
      }
      rafId = requestAnimationFrame(updateArmLoop);
    }

    function onMove(ev) {
      if (ev.pointerId !== e.pointerId) return;
      const moved = Math.hypot(ev.clientX - startX, ev.clientY - startY);
      if (!dragging && moved >= 6) {
        finishReturn?.();
        finishReturn = null;
        dragging = true;
        document.documentElement.classList.add('tag-drag-lock');
        window.getSelection()?.removeAllRanges();
        el.classList.add('dragging-origin');
        if (zoneEl) zoneEl.classList.add('drag-active');
        ghost = document.createElement('div');
        ghost.className = 'tag-drag-ghost';
        const circ = (2 * Math.PI * 21.5).toFixed(2);
        const rawGlyph = getGlyphSvg(el);
        const glyphHtml = rawGlyph ? rawGlyph.replace('<svg ', '<svg class="glyph" ') : '';
        ghost.innerHTML = `
          <div class="tag-drag-orb orb-surface" style="background:${getBg(el)};">${glyphHtml}</div>
          <svg class="tag-drag-ring" viewBox="0 0 50 50" style="opacity:0;">
            <circle cx="25" cy="25" r="21.5" fill="none" style="stroke: color-mix(in srgb, var(--tag-delete) 28%, transparent);" stroke-width="2.6"></circle>
            <circle class="arm-ring" cx="25" cy="25" r="21.5" fill="none" style="stroke: var(--tag-delete);" stroke-width="2.6" stroke-dasharray="${circ}" stroke-dashoffset="${circ}" stroke-linecap="round"></circle>
          </svg>
        `;
        document.body.appendChild(ghost);
        rafId = requestAnimationFrame(updateArmLoop);
      }
      if (!dragging || !ghost) return;
      ghost.style.left = ev.clientX + 'px';
      ghost.style.top = ev.clientY + 'px';

      if (!canDelete(el)) return;
      const zr = (zoneEl || el).getBoundingClientRect();
      const outDist = distOutsideRect(ev.clientX, ev.clientY, zr);
      const ringSvg = ghost.querySelector('.tag-drag-ring');

      if (outDist >= outThreshold) {
        if (armStart === null) armStart = performance.now();
        if (ringSvg) ringSvg.style.opacity = '1';
      } else {
        armStart = null;
        if (armed) {
          armed = false;
          ghost.classList.remove('armed');
          const rawGlyph = getGlyphSvg(el);
          const orbEl = ghost.querySelector('.tag-drag-orb');
          if (orbEl) orbEl.innerHTML = rawGlyph ? rawGlyph.replace('<svg ', '<svg class="glyph" ') : '';
        }
        if (ringSvg) ringSvg.style.opacity = '0';
      }
    }

    function cleanup() {
      if (rafId) cancelAnimationFrame(rafId);
      document.documentElement.classList.remove('tag-drag-lock');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', abort);
      syncTransient(abort, false);
      cancelDrag = null;
    }

    function onUp(ev) {
      if (ev.pointerId !== e.pointerId) return;
      cleanup();
      if (zoneEl) zoneEl.classList.remove('drag-active');
      const cancelled = ev.type === 'pointercancel';
      if (!dragging) {
        if (!cancelled) onClick?.(el);
        return;
      }
      if (!cancelled && armed && ghost && canDelete(el)) {
        dismissDraggedOrb(el, ghost, onDelete);
      } else if (ghost) {
        if (armed) {
          ghost.classList.remove('armed');
          const rawGlyph = getGlyphSvg(el);
          ghost.querySelector('.tag-drag-orb').innerHTML = rawGlyph ? rawGlyph.replace('<svg ', '<svg class="glyph" ') : '';
        }
        finishReturn = returnDraggedOrb(el, ghost);
      }
    }

    function abort() { onUp({ pointerId: e.pointerId, type: 'pointercancel' }); }
    cancelDrag = abort;
    syncTransient(abort, true);
    window.addEventListener('blur', abort);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });
}

export { renderTagPickerSection };
