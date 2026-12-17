import { TOKENS, clamp, engine, f2 } from './motion.js';
import { syncTransient } from './view-effects.js';

const offsets = [-2, -1, 1, 2];
const stepDistance = 16;
const membraneReach = 34;

function createNumberDial(scope, { engine: motion = engine } = {}) {
  const film = document.createElement('span');
  film.className = 'number-dial tabular';
  film.setAttribute('data-module', 'number-dial');
  film.hidden = true;
  film.setAttribute('aria-hidden', 'true');
  const membrane = document.createElement('span');
  membrane.className = 'picker-membrane number-dial-membrane';
  film.append(membrane);
  const digits = offsets.map(() => {
    const digit = document.createElement('span');
    digit.className = 'number-dial-option';
    digit.dataset.dialOption = '';
    film.append(digit);
    return digit;
  });
  document.body.append(film);
  // 运动状态由公共动效机制独占：unfold 展开度、scroll 滚轮拨位偏移，均为只读句柄。
  // scroll 的步进拨位沿用旧视觉：位置向步进方向瞬时跳变（settle），再弹回回中（retarget 0）。
  const unfold = motion.acquire({ value: 0, params: TOKENS.tagOrb, range: [0, 1] });
  const scroll = motion.acquire({ value: 0, params: TOKENS.tagIcon, range: [-1, 1] });
  const input = new AbortController();
  const options = { capture: true, signal: input.signal };
  let active;
  let anchor;
  let pointerY;
  let wheelTravel = 0;
  let wheelAt = -Infinity;
  let lastStepAt = -Infinity;

  function hideFilm() {
    anchor = null;
    film.hidden = true;
  }

  function paint() {
    if (!anchor) return;
    const openness = clamp(unfold.value, 0, 1);
    const rect = anchor.button.getBoundingClientRect();
    film.style.left = f2(rect.left + rect.width / 2) + 'px';
    film.style.top = f2(rect.top + rect.height / 2) + 'px';
    const fold = motion.reduceMotion ? 1 : openness;
    const fieldEdge = rect.height / 2;
    film.style.width = f2(rect.width) + 'px';
    film.style.height = f2(rect.height + 2 * membraneReach * fold) + 'px';
    film.style.opacity = f2(openness);
    film.style.setProperty('--dial-field-edge', f2(fieldEdge) + 'px');
    digits.forEach((digit, index) => {
      const row = offsets[index];
      const latitude = (row + scroll.value) * 0.43;
      const depth = Math.max(0, Math.cos(latitude));
      const travel = Math.abs(Math.sin(latitude)) * membraneReach * fold;
      const y = Math.sign(latitude) * (fieldEdge + travel);
      digit.textContent = anchor.option(row);
      digit.style.translate = `-50% calc(-50% + ${f2(y)}px)`;
      digit.style.scale = `1 ${f2(Math.max(0.35, depth))}`;
      digit.style.opacity = f2(depth ** 2 * clamp((travel - 4) / 6, 0, 1));
    });
  }

  function close(immediate = false) {
    if (active) {
      active.button.setAttribute('aria-expanded', 'false');
      active = null;
      syncTransient(close, false);
    }
    if (immediate) {
      unfold.settle(0);
      hideFilm();
    } else {
      unfold.retarget(0, result => {
        if (result !== 'completed' || active) return;
        hideFilm();
      });
    }
  }

  function step(steps) {
    if (!steps || !active) return;
    const before = active.option(0);
    active.step(steps);
    if (!motion.reduceMotion && before !== active.option(0)) {
      scroll.settle(clamp(scroll.value + Math.sign(steps) * 0.8, -1, 1));
      scroll.retarget(0);
    }
    paint();
  }

  function bind(button, { option, step: change, onOpen, pointerMove = true }) {
    const entry = { button, option, step: change, pointerMove };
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
      scroll.settle(0);
      unfold.retarget(1);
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
    if (!active?.pointerMove || event.pointerType !== 'mouse' || event.buttons) return;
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
  const offFrame = motion.onFrame(paint);

  return {
    bind,
    close,
    motion: () => ({ unfold, scroll }),
    dispose() {
      close(true);
      input.abort();
      offFrame();
      unfold.release();
      scroll.release();
      film.remove();
    }
  };
}

export { createNumberDial };
