import { TOKENS, clamp, engine, f2, mk, tune } from './motion.js';
import { client } from './environment.js';

function runFlip(containerEl, selector, mutateFn, dur = 280) {
  if (!containerEl || engine.reduceMotion) {
    mutateFn();
    return;
  }
  const beforeEls = [...containerEl.querySelectorAll(selector)];
  const beforeRects = new Map(beforeEls.map(el => [el, el.getBoundingClientRect()]));
  mutateFn();
  const afterEls = [...containerEl.querySelectorAll(selector)];
  afterEls.forEach(el => {
    const prev = beforeRects.get(el);
    if (!prev) return;
    const next = el.getBoundingClientRect();
    const dx = prev.left - next.left;
    const dy = prev.top - next.top;
    if (Math.hypot(dx, dy) < 0.5) return;
    el.animate(
      [
        { transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)` },
        { transform: 'translate(0px, 0px)' }
      ],
      { duration: dur / engine.timeScale, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
    );
  });
}

let viewDisposers = [];
let transients = [];
function disposeViewEffects() {
  viewDisposers.forEach(fn => fn());
  viewDisposers = [];
  transients = [];
}
function syncTransient(cancel, active) {
  if (!active) transients = transients.filter(item => item !== cancel);
  else if (!transients.includes(cancel)) transients.push(cancel);
}
function cancelTopTransient() {
  const cancel = transients.at(-1);
  if (!cancel) return false;
  cancel();
  return true;
}

function mountElasticSegmented(groupEl, { autoClick = true, trail = TOKENS.dockTrail } = {}) {
  if (!groupEl || groupEl.dataset.elasticMounted) return;
  const buttons = [...groupEl.querySelectorAll('.seg-pill')];
  if (buttons.length < 2) return;
  groupEl.dataset.elasticMounted = '1';

  const track = document.createElement('span');
  track.className = 'seg-pills-track';
  const base = document.createElement('span');
  base.className = 'seg-pills-base';
  buttons.forEach(b => base.appendChild(b));

  const ind = document.createElement('span');
  ind.className = 'elastic-seg-ind';
  const top = document.createElement('span');
  top.className = 'elastic-seg-top';
  top.setAttribute('aria-hidden', 'true');
  buttons.forEach(b => {
    const clone = document.createElement('span');
    clone.className = 'seg-pill-ghost';
    clone.innerHTML = b.innerHTML;
    top.appendChild(clone);
  });

  track.append(base, ind, top);
  groupEl.appendChild(track);
  groupEl.classList.add('elastic-mounted');

  const L = mk(0, TOKENS.dockLead);
  const R = mk(20, TOKENS.dockLead);

  function activeMetrics() {
    const idx = Math.max(0, buttons.findIndex(b => b.classList.contains('on')));
    const b = buttons[idx];
    const w = b ? b.offsetWidth : 0;
    const left = b ? b.offsetLeft : 0;
    const h = track.offsetHeight || 24;
    const tw = track.offsetWidth || 80;
    return { idx, left, right: left + w, w, h, tw };
  }

  function sync(immediate = false) {
    const m = activeMetrics();
    if (m.w <= 0) return;
    if (immediate) {
      L.x = L.t = m.left;
      R.x = R.t = m.right;
      L.v = R.v = 0;
      return;
    }
    const curCenter = (L.x + R.x) / 2;
    const nextCenter = (m.left + m.right) / 2;
    const dir = Math.sign(nextCenter - curCenter);
    if (dir === 0) {
      tune(L, 600, 44);
      tune(R, 600, 44);
    } else {
      const [lTok, rTok] = dir > 0 ? [trail, TOKENS.dockLead] : [TOKENS.dockLead, trail];
      tune(L, ...lTok);
      tune(R, ...rTok);
    }
    L.t = m.left;
    R.t = m.right;
  }

  sync(true);

  const hook = () => {
    const m = activeMetrics();
    if (m.w <= 0) return;
    let l = L.x, r = R.x;
    if (r < l) [l, r] = [r, l];
    const iw = Math.max(r - l, 18);
    const refW = Math.max(m.w, 24);
    const ih = m.h * clamp(1 / Math.sqrt(iw / refW), 0.78, 1.04);
    const topY = (m.h - ih) / 2;
    ind.style.width = f2(iw) + 'px';
    ind.style.height = f2(ih) + 'px';
    ind.style.transform = `translate3d(${f2(l)}px,${f2(topY)}px,0)`;
    top.style.clipPath = `inset(${f2(topY)}px ${f2(Math.max(0, m.tw - l - iw))}px ${f2(Math.max(0, m.h - topY - ih))}px ${f2(Math.max(0, l))}px round 999px)`;
  };

  engine.frameHooks.add(hook);
  hook();

  groupEl._syncElastic = sync;
  groupEl._isElasticAt = idx => {
    const b = buttons[idx];
    if (!b || b.offsetWidth <= 0) return false;
    const left = b.offsetLeft;
    const right = left + b.offsetWidth;
    if (Math.abs(L.t - left) > 0.5 || Math.abs(R.t - right) > 0.5) return false;
    return L.x >= left - 4 && L.x <= left + 4 && R.x >= right - 2 && R.x <= right + 4;
  };
  if (autoClick) groupEl.addEventListener('click', () => requestAnimationFrame(() => sync(false)));
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    if (Math.abs(L.v) < 0.5 && Math.abs(R.v) < 0.5) sync(true);
  }) : null;
  if (ro) ro.observe(track);

  viewDisposers.push(() => {
    engine.springs.delete(L);
    engine.springs.delete(R);
    engine.frameHooks.delete(hook);
    if (ro) ro.disconnect();
  });
}

function bindScrollEdgeFade(el, maxFade = 16) {
  if (!el) return;
  el.classList.add('scroll-edge-fade');
  const sync = () => {
    const overflow = Math.max(0, el.scrollHeight - el.clientHeight);
    const top = overflow > 1 ? clamp(el.scrollTop, 0, maxFade) : 0;
    const bottom = overflow > 1 ? clamp(overflow - el.scrollTop, 0, maxFade) : 0;
    el.style.setProperty('--fade-top', `${f2(top)}px`);
    el.style.setProperty('--fade-bottom', `${f2(bottom)}px`);
  };
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(sync) : null;
  if (ro) {
    ro.observe(el);
    [...el.children].forEach(child => ro.observe(child));
  }
  el.addEventListener('scroll', sync, { passive: true });
  sync();
  const raf = requestAnimationFrame(sync);
  viewDisposers.push(() => {
    cancelAnimationFrame(raf);
    el.removeEventListener('scroll', sync);
    if (ro) ro.disconnect();
  });
}

export { runFlip, viewDisposers, syncTransient, cancelTopTransient, disposeViewEffects, mountElasticSegmented, bindScrollEdgeFade };

const glassSelector = [...document.styleSheets].flatMap(sheet => {
  try { return [...sheet.cssRules]; } catch { return []; }
}).find(rule => rule.style?.getPropertyValue('--glass-edge') === '1')?.selectorText.replace(/::before$/, '');
const glassTurns = new WeakMap();
const glassTurnLimit = 26;
const glassTurnFalloff = 96;
let glassFrame = 0;
let glassPointer = null;
function glassTurn(rect) {
  if (!glassPointer || engine.reduceMotion) return 0;
  const dx = glassPointer.x - rect.left - rect.width / 2;
  const dy = glassPointer.y - rect.top - rect.height / 2;
  const tangent = (dx + dy) / Math.SQRT2;
  return Math.round(glassTurnLimit * tangent / (Math.hypot(dx, dy) + glassTurnFalloff));
}
function updateGlassEdges() {
  glassFrame = 0;
  if (!glassSelector) return;
  const changes = [];
  document.querySelectorAll(glassSelector).forEach(el => {
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const turn = glassTurn(rect);
    if (glassTurns.get(el) !== turn) changes.push([el, turn]);
  });
  for (const [el, turn] of changes) {
    glassTurns.set(el, turn);
    el.style.setProperty('--glass-edge-turn', `${turn}deg`);
  }
}
function scheduleGlassEdges() { if (!glassFrame) glassFrame = requestAnimationFrame(updateGlassEdges); }
function setGlassPointer(point) {
  glassPointer = point;
  if (!engine.reduceMotion) scheduleGlassEdges();
}
function resetGlassMotion() {
  glassPointer = null;
  scheduleGlassEdges();
}
const glassBoard = document.getElementById('boardWindow');
if (client.capabilities.nativeWindow) {
  client.subscribe((event, point) => {
    if (event === 'glassPointerDidMove') setGlassPointer(point);
  });
} else {
  document.addEventListener('pointermove', event => setGlassPointer({ x: event.clientX, y: event.clientY }), { passive: true });
  document.documentElement.addEventListener('pointerleave', resetGlassMotion);
}
const refreshGlass = () => { if (glassPointer && !engine.reduceMotion) scheduleGlassEdges(); };
new MutationObserver(records => {
  if (records.some(record => [...record.addedNodes].some(node => node.nodeType === Node.ELEMENT_NODE))) refreshGlass();
}).observe(glassBoard, { childList: true, subtree: true });
glassBoard.addEventListener('scroll', refreshGlass, { capture: true, passive: true });
window.addEventListener('resize', refreshGlass);

export { glassTurn, resetGlassMotion };
