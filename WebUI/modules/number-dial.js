import { TOKENS, clamp, engine, f2, mk } from './motion.js';
import { syncTransient } from './view-effects.js';

const offsets = [-2, -1, 1, 2];
const stepDistance = 16;

function createNumberDial(scope) {
  const film = document.createElement('span');
  film.className = 'number-dial tabular';
  film.hidden = true;
  film.setAttribute('aria-hidden', 'true');
  const digits = offsets.map(() => {
    const digit = document.createElement('span');
    digit.className = 'number-dial-option';
    film.append(digit);
    return digit;
  });
  document.body.append(film);
  const unfold = mk(0, TOKENS.tagOrb);
  const scroll = mk(0, TOKENS.tagIcon);
  const input = new AbortController();
  const options = { capture: true, signal: input.signal };
  let active;
  let anchor;
  let pointerY;
  let wheelTravel = 0;
  let wheelAt = -Infinity;
  let lastStepAt = -Infinity;

  function paint() {
    if (!anchor) return;
    const openness = clamp(unfold.x, 0, 1);
    if (!active && openness < 0.01) {
      anchor = null;
      film.hidden = true;
      return;
    }
    const rect = anchor.button.getBoundingClientRect();
    film.style.left = f2(rect.left + rect.width / 2) + 'px';
    film.style.top = f2(rect.top + rect.height / 2) + 'px';
    film.style.width = f2(Math.max(rect.width + 12, 46)) + 'px';
    film.style.opacity = f2(openness);
    film.style.setProperty('--dial-fold', f2(engine.reduceMotion ? 1 : openness));
    digits.forEach((digit, index) => {
      const row = offsets[index];
      const latitude = (row + scroll.x) * 0.43;
      const depth = Math.max(0, Math.cos(latitude));
      const y = Math.sin(latitude) * 48 * (engine.reduceMotion ? 1 : openness);
      digit.textContent = anchor.option(row);
      digit.style.translate = `-50% calc(-50% + ${f2(y)}px)`;
      digit.style.scale = `1 ${f2(Math.max(0.35, depth))}`;
      digit.style.opacity = f2(depth ** 2 * clamp(Math.abs(row + scroll.x) * 1.4, 0, 1));
    });
  }

  function close(immediate = false) {
    if (active) {
      active.button.setAttribute('aria-expanded', 'false');
      active = null;
      syncTransient(close, false);
    }
    unfold.t = 0;
    if (immediate) {
      unfold.x = unfold.v = 0;
      paint();
    }
  }

  function step(steps) {
    if (!steps || !active) return;
    const before = active.option(0);
    active.step(steps);
    if (!engine.reduceMotion && before !== active.option(0)) {
      scroll.x = clamp(scroll.x + Math.sign(steps) * 0.8, -1, 1);
    }
    paint();
  }

  function bind(button, { option, step: change, onOpen }) {
    const entry = { button, option, step: change };
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', event => {
      if (active === entry) {
        close();
        return;
      }
      if (anchor && anchor !== entry) close(true);
      active = anchor = entry;
      pointerY = event.detail ? event.clientY : undefined;
      wheelTravel = 0;
      wheelAt = lastStepAt = -Infinity;
      scroll.x = scroll.v = 0;
      unfold.t = 1;
      film.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      syncTransient(close, true);
      onOpen?.();
      paint();
    });
    button.addEventListener('keydown', event => {
      if (active !== entry) return;
      const steps = { ArrowUp: -1, ArrowDown: 1, PageUp: -5, PageDown: 5 }[event.key];
      if (!steps) return;
      event.preventDefault();
      step(steps);
    });
  }

  document.addEventListener('pointerdown', event => {
    if (active && !active.button.contains(event.target)) close();
  }, options);
  document.addEventListener('focusin', event => {
    if (active && !active.button.contains(event.target)) close();
  }, options);
  document.addEventListener('pointermove', event => {
    if (!active || event.pointerType !== 'mouse' || event.buttons) return;
    const rect = active.button.getBoundingClientRect();
    if (event.clientX < rect.left - 10 || event.clientX > rect.right + 10) {
      pointerY = undefined;
      return;
    }
    pointerY ??= event.clientY;
    const steps = Math.trunc((event.clientY - pointerY) / stepDistance);
    pointerY += steps * stepDistance;
    step(steps);
  }, options);
  document.addEventListener('wheel', event => {
    if (!active || !scope.contains(event.target) || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    event.preventDefault();
    event.stopPropagation();
    const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scope.clientHeight : 1;
    const delta = event.deltaY * scale;
    if (event.timeStamp - wheelAt > 150 || Math.sign(delta) !== Math.sign(wheelTravel)) wheelTravel = 0;
    wheelAt = event.timeStamp;
    wheelTravel += delta;
    if (Math.abs(wheelTravel) < 10 || event.timeStamp - lastStepAt < 70) return;
    lastStepAt = event.timeStamp;
    const direction = Math.sign(wheelTravel);
    wheelTravel = 0;
    step(direction);
  }, { ...options, passive: false });
  window.addEventListener('blur', () => close(), { signal: input.signal });
  engine.frameHooks.add(paint);

  return {
    bind,
    close,
    dispose() {
      close(true);
      input.abort();
      engine.frameHooks.delete(paint);
      engine.springs.delete(unfold);
      engine.springs.delete(scroll);
      film.remove();
    }
  };
}

export { createNumberDial };
