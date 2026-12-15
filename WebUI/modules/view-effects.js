import { TOKENS, clamp, engine, f2 } from './motion.js';
import { resetGlassMotion } from './glass-edge.js';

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

const elasticControls = new WeakMap();
function syncElastic(group, immediate = false) { elasticControls.get(group)?.sync(immediate); }

function mountElasticSegmented(groupEl, { trail = TOKENS.dockTrail, autoDispose = true, engine: motion = engine } = {}) {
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

  const left = motion.acquire({ value: 0, params: TOKENS.dockLead });
  const right = motion.acquire({ value: 20, params: TOKENS.dockLead });

  function activeMetrics() {
    const idx = Math.max(0, buttons.findIndex(b => b.classList.contains('on')));
    const b = buttons[idx];
    const w = b ? b.offsetWidth : 0;
    const at = b ? b.offsetLeft : 0;
    const h = track.offsetHeight || 24;
    const tw = track.offsetWidth || 80;
    return { idx, left: at, right: at + w, w, h, tw };
  }

  function sync(immediate = false) {
    const m = activeMetrics();
    if (m.w <= 0) return;
    if (immediate) {
      left.settle(m.left);
      right.settle(m.right);
      return;
    }
    if (left.target === m.left && right.target === m.right) return;
    const dir = Math.sign((m.left + m.right) / 2 - (left.value + right.value) / 2);
    const [lTok, rTok] = dir > 0 ? [trail, TOKENS.dockLead]
      : dir < 0 ? [TOKENS.dockLead, trail] : [TOKENS.segAlign, TOKENS.segAlign];
    left.retarget(m.left, { params: lTok });
    right.retarget(m.right, { params: rTok });
  }

  sync(true);

  const hook = () => {
    const m = activeMetrics();
    if (m.w <= 0) return;
    let l = left.value, r = right.value;
    if (r < l) [l, r] = [r, l];
    const iw = Math.max(r - l, m.w * 0.75);
    const ih = m.h * clamp(1 / Math.sqrt(iw / m.w), 0.78, 1.04);
    const topY = (m.h - ih) / 2;
    ind.style.width = f2(iw) + 'px';
    ind.style.height = f2(ih) + 'px';
    ind.style.transform = `translate3d(${f2(l)}px,${f2(topY)}px,0)`;
    top.style.clipPath = `inset(${f2(topY)}px ${f2(Math.max(0, m.tw - l - iw))}px ${f2(Math.max(0, m.h - topY - ih))}px ${f2(Math.max(0, l))}px round 999px)`;
  };

  const offFrame = motion.onFrame(hook);
  hook();

  const isAt = idx => {
    const b = buttons[idx];
    if (!b || b.offsetWidth <= 0) return false;
    const at = b.offsetLeft;
    const edge = at + b.offsetWidth;
    if (Math.abs(left.target - at) > 0.5 || Math.abs(right.target - edge) > 0.5) return false;
    return left.value >= at - 4 && left.value <= at + 4 && right.value >= edge - 2 && right.value <= edge + 4;
  };
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    left.release();
    right.release();
    offFrame();
    if (ro) ro.disconnect();
    elasticControls.delete(groupEl);
  };
  const controls = { sync, isAt, dispose, motion: { left, right } };
  elasticControls.set(groupEl, controls);
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    if (Math.abs(left.velocity) < 0.5 && Math.abs(right.velocity) < 0.5) sync(true);
  }) : null;
  if (ro) ro.observe(track);

  if (autoDispose) viewDisposers.push(dispose);
  return controls;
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

export { runFlip, viewDisposers, syncTransient, cancelTopTransient, disposeViewEffects, mountElasticSegmented, bindScrollEdgeFade, syncElastic, resetGlassMotion };
