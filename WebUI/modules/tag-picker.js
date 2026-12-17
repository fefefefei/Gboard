import { client } from './environment.js';
import { ICONS, TAG_ICON_KEYS } from './icons.js';
import { renderInspectorOnly } from './inspector.js';
import { clamp, engine, f2, TOKENS } from './motion.js';
import { nativeCommand, reportNativeError } from './native-state.js';
import { newRecordId } from './record-id.js';
import { boardState, ui } from './state.js';
import { getTag, getTagIconSvg, hexToHsl, makeOrbBackground } from './tag.js';
import { createTagWrites, tagRemovedFrom, tagWrittenIn } from './tag-save.js';
import { syncTransient, viewDisposers } from './view-effects.js';

// 提交中同一 Tag 的再次写入（重复提交或删除冲突）按 ADR-0006 拦截并反馈
const TAG_WRITE_BUSY_MESSAGE = '该 Tag 正在保存中，请稍后再试';
// 登记 Tag 写入的身份与互斥：跨 Picker 实例按记录 id 生效（写入独立于组件生命周期）
const tagWrites = createTagWrites();
const SVG_NS = 'http://www.w3.org/2000/svg';

const TAG_PICKER = {
  size: 32, gap: 8, padY: 8, scale: 1.3, radius: 46, lightness: 58,
  huePerPoint: 1, saturationPerPoint: 0.4, snap: 10, release: 20,
  openGuard: 0.24, phaseGuard: 0.22, iconColumns: 5, iconStep: 32, iconRest: 0.14,
  iconSize: 16, iconAngle: 0.66, iconEdgeFade: 0.5,
  restDistance: 0.002, restSpeed: 0.04,
  // 拖拽位移确认 450ms 短于静止长按 800ms（hold-confirm）：离开轨道的位移本身已是强意图
  armHold: 0.45
};
let gesture = null;

// 编辑手势核心：相位机与运动状态经公共动效接口独占，输入全程可打断；
// 确认阈值一过立即提交（ADR-0006），收起动画只是反馈，不承载提交时序。
function createTagGestureCore({
  engine: motion = engine, tag = null, snapColors = () => [], onCommit = null, onClose = null
} = {}) {
  const [initialHue, initialSaturation] = hexToHsl(tag?.color || '#BF5AF2');
  const initialIcon = Math.max(0, TAG_ICON_KEYS.indexOf(tag?.icon || 'circle'));
  const expand = motion.acquire({ value: 0, params: TOKENS.tagOrb });
  const film = motion.acquire({ value: 0, params: TOKENS.tagOrb });
  const iconScrollX = motion.acquire({ value: initialIcon % TAG_PICKER.iconColumns, params: TOKENS.tagIcon });
  const iconScrollY = motion.acquire({ value: Math.floor(initialIcon / TAG_PICKER.iconColumns), params: TOKENS.tagIcon });
  let phase = 'color';
  let ready = false;
  let confirmed = false;
  let began = motion.clock;
  let changed = motion.clock;
  let moved = motion.clock;
  let [hue, saturation] = [initialHue, initialSaturation];
  let color = tag?.color || hslColor(hue, saturation);
  let snapped = tag?.color || null;
  let iconOffsetX = iconScrollX.x;
  let iconOffsetY = iconScrollY.x;

  function distance(hex) {
    const [h, s] = hexToHsl(hex);
    const dh = Math.min(Math.abs(h - hue), 360 - Math.abs(h - hue));
    return Math.hypot(dh / TAG_PICKER.huePerPoint, (s - saturation) / TAG_PICKER.saturationPerPoint);
  }

  function pickColor() {
    if (snapped && distance(snapped) > TAG_PICKER.release) snapped = null;
    if (!snapped) {
      const nearest = snapColors().sort((a, b) => distance(a) - distance(b))[0];
      if (nearest && distance(nearest) <= TAG_PICKER.snap) snapped = nearest;
    }
    color = snapped || hslColor(hue, saturation);
  }

  function buildResult() {
    const selected = tagIconIndex(Math.round(iconOffsetX), Math.round(iconOffsetY));
    return { id: tag?.id || `tag_${newRecordId()}`, color, icon: tag?.id === 'default' ? 'circle' : TAG_ICON_KEYS[selected] };
  }

  function close(save) {
    if (phase === 'closing') return;
    if (save) {
      iconOffsetX = Math.round(iconOffsetX);
      iconOffsetY = Math.round(iconOffsetY);
      iconScrollX.retarget(iconOffsetX);
      iconScrollY.retarget(iconOffsetY);
    }
    confirmed = save;
    phase = 'closing';
    // 确认即提交：后续收起/销毁/重开只能改变视觉目标，不能撤销或重复本次写入
    if (save) onCommit?.(buildResult());
    expand.retarget(0);
    film.retarget(0);
    onClose?.();
  }

  function tick() {
    if (phase === 'closing') return;
    if (motion.clock - moved >= TAG_PICKER.iconRest) {
      iconScrollX.retarget(Math.round(iconOffsetX));
      iconScrollY.retarget(Math.round(iconOffsetY));
    }
  }
  const stopTick = motion.onFrame(tick);

  function input({ kind, dx = 0, dy = 0 }) {
    if (!ready || phase === 'closing') return;
    if (kind === 'confirm') {
      if (motion.clock - began < TAG_PICKER.openGuard || expand.x <= 0.9 || motion.clock - changed < TAG_PICKER.phaseGuard) return;
      if (phase === 'color' && tag?.id !== 'default') {
        phase = 'icons';
        film.retarget(1);
        changed = motion.clock;
      } else close(true);
    } else if (phase === 'color') {
      if (kind === 'move') hue = ((hue + (Math.abs(dx) >= Math.abs(dy) ? dx : dy) * TAG_PICKER.huePerPoint) % 360 + 360) % 360;
      if (kind === 'scroll') saturation = clamp(saturation + dy * TAG_PICKER.saturationPerPoint, 0, 100);
      pickColor();
    } else if (kind === 'move') {
      iconOffsetX -= dx / TAG_PICKER.iconStep;
      iconOffsetY -= dy / TAG_PICKER.iconStep;
      iconScrollX.retarget(iconOffsetX);
      iconScrollY.retarget(iconOffsetY);
      moved = motion.clock;
    }
  }

  expand.retarget(1);

  return {
    expand, film, iconScrollX, iconScrollY,
    input,
    setReady(value) { ready = Boolean(value); },
    cancel() { close(false); },
    reopen() {
      if (phase !== 'closing') return;
      phase = film.x > 0.5 ? 'icons' : 'color';
      confirmed = false;
      expand.retarget(1);
      film.retarget(phase === 'icons' ? 1 : 0);
      began = changed = motion.clock;
    },
    destroy() {
      stopTick();
      [expand, film, iconScrollX, iconScrollY].forEach(handle => handle.release());
    },
    get phase() { return phase; },
    get closing() { return phase === 'closing'; },
    get ready() { return ready; },
    get confirmed() { return confirmed; },
    get color() { return color; }
  };
}

function tagSpringAtRest(handle) {
  return Math.abs(handle.x - handle.t) < TAG_PICKER.restDistance && Math.abs(handle.v) < TAG_PICKER.restSpeed;
}

function tagIconIndex(column, row) {
  const wrap = value => ((Math.round(value) % TAG_PICKER.iconColumns) + TAG_PICKER.iconColumns) % TAG_PICKER.iconColumns;
  return wrap(row) * TAG_PICKER.iconColumns + wrap(column);
}

function renderTagPickerSection(draft) {
  const root = document.getElementById('tagPickerRoot');
  if (!root) return;
  const zone = document.createElement('div');
  zone.className = 'tag-zone';
  zone.id = 'edTagZone';
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'sym-btn sm';
  add.id = 'btnToggleTagCreate';
  add.setAttribute('aria-label', '新建 Tag');
  add.innerHTML = ICONS.plus;
  zone.appendChild(add);
  root.replaceChildren(zone);
  zone.style.setProperty('--tag-picker-size', `${TAG_PICKER.size}px`);
  viewDisposers.push(mountTagPickerSection(zone, draft, { add }));
}

// 标签轨装配（React 切片与 legacy 模板共用的生产状态机）：zone 需已含新建入口
// （React 骨架按 sym-btn 类解析）；标签球、环形重排、业务写入与手势绑定都由本函数独占。
function mountTagPickerSection(zone, draft, { add = null, engine: motion = engine } = {}) {
  const addButton = add ?? zone.querySelector('.sym-btn');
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
    positions.forEach((handle, item) => {
      let y = handle.x;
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

  // 环形重排的整环平移与可见区回绕是表述修正：经 settle 保持视觉位置（C⁰），
  // 并以显式 velocity 把既有时速带进重定目标，保持 C¹。
  function rewrapIntoView(handle, target, oldRingLen, viewH) {
    const raw = ((handle.x % oldRingLen) + oldRingLen) % oldRingLen;
    const wrapped = raw >= Math.max(viewH, oldRingLen - TAG_PICKER.size) ? raw - oldRingLen : raw;
    if (wrapped !== handle.x) {
      const v0 = handle.v;
      handle.settle(wrapped);
      handle.retarget(target, v0 ? { velocity: v0 } : undefined);
    }
  }

  function shiftToNearestRing(handle, target) {
    const shift = Math.round((target - handle.x) / ringLen) * ringLen;
    if (!shift) return;
    const v0 = handle.v;
    handle.settle(handle.x + shift);
    handle.retarget(target, v0 ? { velocity: v0 } : undefined);
  }

  function layoutRail() {
    const items = [...zone.querySelectorAll(':scope > .tag-icon-pill'), addButton];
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
    for (const [item, handle] of positions) {
      if (!items.includes(item)) { handle.release(); positions.delete(item); }
    }
    items.forEach((item, index) => {
      const target = index * stride + TAG_PICKER.padY - scrollOffset;
      let handle = positions.get(item);
      if (!handle) {
        const start = positions.get(addButton)?.x ?? target;
        handle = motion.acquire({ value: start, params: TOKENS.cardPosition });
        positions.set(item, handle);
      } else if (wasCircular && oldRingLen && (oldRingLen !== ringLen || !circular)) {
        rewrapIntoView(handle, target, oldRingLen, viewH);
      }
      handle.retarget(target);
      if (circular && wasCircular && oldRingLen !== ringLen) shiftToNearestRing(handle, target);
    });
    drawRail();
  }

  const sectionSync = () => {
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
          pill.setAttribute('data-tag-id', tag.id);
          pill.setAttribute('aria-label', tag.id === 'default' ? '默认 Tag' : 'Tag');
          zone.insertBefore(pill, addButton);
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
  ui.syncTagPicker = sectionSync;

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
  const stopDrawRail = motion.onFrame(drawRail);
  addButton.addEventListener('click', () => beginTagGesture(addButton, null, commit));
  ui.syncTagPicker();
  const stopFirstFrame = motion.onFrame(() => { stopFirstFrame(); layoutRail(); });
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    stopFirstFrame();
    zone.removeEventListener('wheel', onWheel);
    stopDrawRail();
    positions.forEach(handle => handle.release());
    positions.clear();
    if (ro) ro.disconnect();
    gesture?.cancel();
    if (ui.syncTagPicker === sectionSync) ui.syncTagPicker = null;
  };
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
  const membrane = document.createElement('div');
  membrane.className = 'picker-membrane tag-membrane';
  membrane.dataset.tagMembrane = '';
  const orb = document.createElement('div');
  orb.className = 'tag-gesture-orb orb-surface';
  orb.dataset.tagOrb = '';
  const sphere = document.createElement('div');
  sphere.className = 'tag-sphere-icons';
  const icons = TAG_ICON_KEYS.map(key => {
    const span = document.createElement('span');
    span.dataset.tagIcon = key;
    span.innerHTML = getTagIconSvg(key);
    sphere.appendChild(span);
    return span;
  });
  overlay.append(membrane, orb, sphere);
  document.body.appendChild(overlay);
  source.classList.add('tag-gesture-origin');

  const core = createTagGestureCore({
    tag,
    snapColors: () => boardState.store.tags.map(item => item.color),
    onCommit: result => { Promise.resolve(commit(result)).catch(reportNativeError); },
    onClose: () => { unlock(); syncTransient(cancelGesture, false); }
  });
  let pointer = null;

  function unlock() {
    core.setReady(false);
    if (client.capabilities.lockedPointer) nativeCommand('endTagGesture').catch(reportNativeError);
    document.documentElement.classList.remove('tag-gesture-active');
  }

  function lock() {
    document.documentElement.classList.add('tag-gesture-active');
    if (client.capabilities.lockedPointer) nativeCommand('beginTagGesture').catch(error => { cancelGesture(); reportNativeError(error); });
  }

  function cancelGesture() { core.cancel(); }
  function reopenGesture() {
    core.reopen();
    overlay.dataset.tagGesture = core.phase;
    syncTransient(cancelGesture, true);
    lock();
  }

  const unsubscribe = client.capabilities.lockedPointer ? client.subscribe((event, payload) => {
    if (event === 'tagGestureDidBegin') {
      if (core.closing) unlock();
      else core.setReady(true);
    }
    if (event === 'tagGestureDidCancel') cancelGesture();
    if (event === 'tagGestureInput') core.input(payload);
  }) : () => {};

  const draw = () => {
    if (overlay.dataset.tagGesture !== core.phase) overlay.dataset.tagGesture = core.phase;
    const p = core.expand.x;
    overlay.style.left = `${start.x + (safe.x - start.x) * p}px`;
    overlay.style.top = `${start.y + (safe.y - start.y) * p}px`;
    const scale = 1 + (TAG_PICKER.scale - 1) * p;
    orb.style.transform = `translate(-50%, -50%) scale(${scale})`;
    orb.style.background = makeOrbBackground(core.color);
    membrane.style.opacity = String(clamp(core.film.x, 0, 1));
    membrane.style.transform = `translate(-50%, -50%) scale(${0.7 + 0.3 * core.film.x})`;
    const column = Math.round(core.iconScrollX.x), row = Math.round(core.iconScrollY.x);
    const halfGrid = (TAG_PICKER.iconColumns - 1) / 2;
    icons.forEach((el, index) => {
      const c = column + index % TAG_PICKER.iconColumns - halfGrid;
      const r = row + Math.floor(index / TAG_PICKER.iconColumns) - halfGrid;
      const dx = c - core.iconScrollX.x, dy = r - core.iconScrollY.x;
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
      const opacity = visible ? depth ** 3 * edge * clamp(core.film.x, 0, 1) : 0;
      el.style.opacity = String(opacity);
      el.setAttribute('aria-hidden', String(opacity < 0.01));
    });
    if (core.closing && tagSpringAtRest(core.expand) && tagSpringAtRest(core.film)
      && (!core.confirmed || (tagSpringAtRest(core.iconScrollX) && tagSpringAtRest(core.iconScrollY)))) finish();
  };
  const stopDraw = engine.onFrame(draw);

  function finish() {
    overlay.remove();
    source.classList.remove('tag-gesture-origin');
    stopDraw();
    core.destroy();
    unsubscribe();
    document.removeEventListener('pointerdown', confirm, true);
    document.removeEventListener('pointermove', move, true);
    document.removeEventListener('wheel', scroll, true);
    document.removeEventListener('contextmenu', cancelContext, true);
    window.removeEventListener('blur', cancelGesture);
    window.removeEventListener('pagehide', cancelGesture);
    gesture = null;
  }

  function confirm(e) {
    if (e.button !== 0 || !core.ready) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!client.capabilities.lockedPointer) core.input({ kind: 'confirm' });
  }
  function cancelContext(e) { e.preventDefault(); e.stopImmediatePropagation(); cancelGesture(); }
  function move(e) {
    if (client.capabilities.lockedPointer) return;
    const dx = e.movementX || (pointer ? e.clientX - pointer.x : 0);
    const dy = e.movementY || (pointer ? e.clientY - pointer.y : 0);
    pointer = { x: e.clientX, y: e.clientY };
    core.input({ kind: 'move', dx, dy });
  }
  function scroll(e) {
    e.preventDefault();
    if (!client.capabilities.lockedPointer) core.input({ kind: 'scroll', dy: -e.deltaY });
  }

  gesture = { source, cancel: cancelGesture, get closing() { return core.closing; }, reopen: reopenGesture };
  core.setReady(!client.capabilities.lockedPointer);
  syncTransient(cancelGesture, true);
  document.addEventListener('pointerdown', confirm, true);
  document.addEventListener('pointermove', move, true);
  document.addEventListener('wheel', scroll, { capture: true, passive: false });
  document.addEventListener('contextmenu', cancelContext, true);
  window.addEventListener('blur', cancelGesture);
  window.addEventListener('pagehide', cancelGesture);
  lock();
  draw();
}

function returnDraggedOrb(origin, ghost) {
  const from = ghost.getBoundingClientRect();
  const initialOpacity = Number(getComputedStyle(origin).opacity);
  const ghostWidth = ghost.offsetWidth;
  const ring = ghost.querySelector('.tag-drag-ring');
  if (ring) ring.style.opacity = '0';
  ghost.style.transition = 'none';
  origin.style.opacity = String(initialOpacity);
  origin.classList.add('returning-origin');
  origin.classList.remove('dragging-origin');
  const progress = engine.acquire({ value: 0, params: TOKENS.soft });
  progress.retarget(1);
  let handoff = 0;

  function finish() {
    origin.classList.remove('returning-origin');
    origin.style.removeProperty('opacity');
    ghost.remove();
    progress.release();
    stopFrame();
  }

  function draw() {
    if (!origin.isConnected || !origin.getClientRects().length) {
      finish();
      return;
    }
    const to = origin.getBoundingClientRect();
    const interpolate = (a, b) => a + (b - a) * progress.x;
    const width = interpolate(from.width, to.width);
    ghost.style.left = `${interpolate(from.left + from.width / 2, to.left + to.width / 2)}px`;
    ghost.style.top = `${interpolate(from.top + from.height / 2, to.top + to.height / 2)}px`;
    ghost.style.transform = `translate(-50%, -50%) scale(${width / ghostWidth})`;
    handoff = Math.max(handoff, clamp((progress.x - 0.9) / 0.1, 0, 1));
    ghost.style.opacity = String(1 - handoff);
    origin.style.opacity = String(initialOpacity + (1 - initialOpacity) * handoff);
    if (tagSpringAtRest(progress)) finish();
  }

  const stopFrame = engine.onFrame(draw);
  draw();
  return finish;
}

// 删除已确认（达阈值）：拖拽球退场只是反馈；写入已在阈值瞬间发起，与本动画解耦
function dismissDraggedOrb(origin, ghost) {
  const progress = engine.acquire({ value: 1, params: TOKENS.tagOrb });
  progress.retarget(0);
  ghost.style.transition = 'none';
  origin.inert = true;
  function draw() {
    const p = clamp(progress.x, 0, 1);
    ghost.style.opacity = String(p);
    ghost.style.transform = `translate(-50%, -50%) scale(${1.16 + (1 - p) * 0.32})`;
    origin.style.opacity = String(p * 0.16);
    if (tagSpringAtRest(progress)) {
      stopFrame();
      progress.release();
      ghost.remove();
      origin.style.removeProperty('opacity');
      origin.inert = false;
    }
  }
  const stopFrame = engine.onFrame(draw);
}

function buildDragGhost(el, { getBg, getGlyphSvg }) {
  const ghost = document.createElement('div');
  ghost.className = 'tag-drag-ghost';
  const orbEl = document.createElement('div');
  orbEl.className = 'tag-drag-orb orb-surface';
  orbEl.style.background = getBg(el);
  const rawGlyph = getGlyphSvg(el);
  orbEl.innerHTML = rawGlyph ? rawGlyph.replace('<svg ', '<svg class="glyph" ') : '';
  const ringSvg = document.createElementNS(SVG_NS, 'svg');
  ringSvg.setAttribute('class', 'tag-drag-ring');
  ringSvg.setAttribute('viewBox', '0 0 50 50');
  ringSvg.style.opacity = '0';
  const track = document.createElementNS(SVG_NS, 'circle');
  track.setAttribute('cx', '25');
  track.setAttribute('cy', '25');
  track.setAttribute('r', '21.5');
  track.setAttribute('fill', 'none');
  track.setAttribute('style', 'stroke: color-mix(in srgb, var(--tag-delete) 28%, transparent); stroke-width: 2.6;');
  const armRing = document.createElementNS(SVG_NS, 'circle');
  armRing.setAttribute('class', 'arm-ring');
  armRing.setAttribute('cx', '25');
  armRing.setAttribute('cy', '25');
  armRing.setAttribute('r', '21.5');
  armRing.setAttribute('fill', 'none');
  armRing.setAttribute('style', 'stroke: var(--tag-delete); stroke-width: 2.6; stroke-linecap: round;');
  const circ = (2 * Math.PI * 21.5).toFixed(2);
  armRing.setAttribute('stroke-dasharray', circ);
  armRing.setAttribute('stroke-dashoffset', circ);
  ringSvg.append(track, armRing);
  ghost.append(orbEl, ringSvg);
  return ghost;
}

function bindOrbDragDeleteItem(el, { zoneEl, outThreshold = 38, getBg, getGlyphSvg, canDelete, onClick, onDelete }) {
  let finishReturn;
  let cancelDrag;
  viewDisposers.push(() => { cancelDrag?.(); finishReturn?.(); });
  el.addEventListener('pointerdown', e => {
    if (e.button !== 0 || gesture) return;
    e.stopPropagation();
    const startX = e.clientX, startY = e.clientY;
    const pointerId = e.pointerId;
    let dragging = false;
    let ghost = null;
    let armStart = null;
    let armed = false;
    let dismissStarted = false;

    function distOutsideRect(x, y, r) {
      const dx = x < r.left ? r.left - x : (x > r.right ? x - r.right : 0);
      const dy = y < r.top ? r.top - y : (y > r.bottom ? y - r.bottom : 0);
      return Math.hypot(dx, dy);
    }

    function updateArmLoop() {
      if (!dragging || !ghost || dismissStarted) return;
      if (armStart !== null && canDelete(el)) {
        const progress = clamp((engine.clock - armStart) / TAG_PICKER.armHold, 0, 1);
        const circ = 2 * Math.PI * 21.5;
        const ring = ghost.querySelector('.arm-ring');
        if (ring) ring.style.strokeDashoffset = (circ * (1 - progress)).toFixed(2);
        if (progress >= 1 && !armed) {
          armed = true;
          ghost.classList.add('armed');
          const orbEl = ghost.querySelector('.tag-drag-orb');
          if (orbEl) orbEl.innerHTML = ICONS.trash.replace('<svg ', '<svg class="glyph" ');
          startDismiss();
        }
      }
    }

    // 达到确认阈值立即提交（ADR-0006）；退场动画与其解耦，失败时由退场收尾恢复原球
    function startDismiss() {
      if (dismissStarted) return;
      dismissStarted = true;
      onDelete(el);
      dismissDraggedOrb(el, ghost);
    }

    function onMove(ev) {
      if (ev.pointerId !== pointerId || dismissStarted) return;
      const moved = Math.hypot(ev.clientX - startX, ev.clientY - startY);
      if (!dragging && moved >= 6) {
        finishReturn?.();
        finishReturn = null;
        dragging = true;
        document.documentElement.classList.add('tag-drag-lock');
        window.getSelection()?.removeAllRanges();
        el.classList.add('dragging-origin');
        if (zoneEl) zoneEl.classList.add('drag-active');
        ghost = buildDragGhost(el, { getBg, getGlyphSvg });
        document.body.appendChild(ghost);
      }
      if (!dragging || !ghost) return;
      ghost.style.left = ev.clientX + 'px';
      ghost.style.top = ev.clientY + 'px';

      if (!canDelete(el)) return;
      const zr = (zoneEl || el).getBoundingClientRect();
      const outDist = distOutsideRect(ev.clientX, ev.clientY, zr);
      const ringSvg = ghost.querySelector('.tag-drag-ring');

      if (outDist >= outThreshold) {
        if (armStart === null) armStart = engine.clock;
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
      stopArmFrame();
      document.documentElement.classList.remove('tag-drag-lock');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', abort);
      syncTransient(abort, false);
      cancelDrag = null;
    }

    function onUp(ev) {
      if (ev.pointerId !== pointerId) return;
      cleanup();
      if (zoneEl) zoneEl.classList.remove('drag-active');
      const cancelled = ev.type === 'pointercancel';
      if (!dragging) {
        if (!cancelled) onClick?.(el);
        return;
      }
      if (dismissStarted) return;
      finishReturn = returnDraggedOrb(el, ghost);
    }

    function abort() { onUp({ pointerId, type: 'pointercancel' }); }
    const stopArmFrame = engine.onFrame(updateArmLoop);
    cancelDrag = abort;
    syncTransient(abort, true);
    window.addEventListener('blur', abort);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });
}

export { createTagGestureCore, mountTagPickerSection, renderTagPickerSection, TAG_PICKER };
