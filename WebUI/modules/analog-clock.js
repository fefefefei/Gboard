import { TOKENS, engine, f2 } from './motion.js';

const pad = n => String(n).padStart(2, '0');
const wrap = (n, max) => (n % max + max) % max;

function createAnalogClock(value = '', onChange = () => {}, { allowAllDay = true, minuteStep = 5 } = {}) {
  const valid = /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  let enabled = valid || !allowAllDay;
  let [hour, minute] = (valid ? value : '09:00').split(':').map(Number);
  let minuteAngle = minute * 6;
  let hourAngle = (hour % 12) * 30 + minute / 2;
  const snapshot = () => ({ display: enabled ? `${pad(hour)}:${pad(minute)}` : '--:--', minuteAngle, hourAngle, enabled });
  const hourAt = offset => wrap(hour + offset, 24);
  const minuteAt = offset => wrap(minute + offset * minuteStep, 60);
  const publish = () => onChange(enabled ? `${pad(hour)}:${pad(minute)}` : '');
  function advanceMinutes(delta) {
    enabled = true;
    const total = wrap(hour * 60 + minute + delta, 1440);
    hour = Math.floor(total / 60);
    minute = total % 60;
    minuteAngle += delta * 6;
    hourAngle += delta / 2;
    publish();
  }
  return {
    snapshot,
    valueAt: (part, offset = 0) => pad(part === 'hour' ? hourAt(offset) : minuteAt(offset)),
    toggle() { if (allowAllDay) { enabled = !enabled; publish(); } },
    wake() { if (!enabled) { enabled = true; publish(); } },
    stepMinutes: steps => advanceMinutes(steps * 5),
    stepMinuteSegment: steps => advanceMinutes(steps * minuteStep),
    stepHours(steps) {
      enabled = true; hour = hourAt(steps); hourAngle += steps * 30; publish();
    }
  };
}

export { createAnalogClock };

function renderAnalogClock(allowAllDay) {
  const ticks = Array.from({ length: 12 }, (_, i) =>
    `<line class="analog-tick" x1="50" y1="8" x2="50" y2="12" transform="rotate(${i * 30} 50 50)"/>`).join('');
  return `<div class="analog-clock" data-module="analog-clock">
    <button type="button" class="analog-face" aria-label="${allowAllDay ? '切换全天与时刻' : '调整时刻'}"${allowAllDay ? ' aria-pressed="false"' : ''}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle class="analog-dial" cx="50" cy="50" r="50"/>${ticks}
        <line class="analog-hand hour" x1="50" y1="50" x2="50" y2="27"/>
        <line class="analog-hand minute" x1="50" y1="50" x2="50" y2="16"/>
        <circle class="analog-center" cx="50" cy="50" r="2.3"/>
      </svg>
    </button>
    <div class="analog-readout tabular"><button type="button" data-clock-part="hour" aria-label="小时"></button><span>:</span><button type="button" data-clock-part="minute" aria-label="分钟"></button></div>
  </div>`;
}

function mountAnalogClock(panel, clock, dial, { engine: motion = engine } = {}) {
  const face = panel.querySelector('.analog-face');
  const hour = panel.querySelector('[data-clock-part="hour"]');
  const minute = panel.querySelector('[data-clock-part="minute"]');
  const hands = [panel.querySelector('.analog-hand.hour'), panel.querySelector('.analog-hand.minute')];
  const readout = [hour, minute];
  const initial = clock.snapshot();
  // 运动状态由公共动效机制独占：时针/分针角度与全天↔时刻读数滑动进度均为只读句柄。
  // 手角沿用连续角度（跨整点不回绕），重定目标由公共机制保持 C⁰/C¹。
  const handHandles = [
    motion.acquire({ value: initial.hourAngle, params: TOKENS.push }),
    motion.acquire({ value: initial.minuteAngle, params: TOKENS.push })
  ];
  const slideHandle = motion.acquire({ value: initial.enabled ? 1 : 0, params: TOKENS.clockSlide, range: [0, 1] });
  const paintedAngles = [];
  let dragAngle = null;
  let dragOffsets;
  let slides = [];
  const reduceMotion = () => motion.reduceMotion;

  function paintHands(immediate = false) {
    handHandles.forEach((handle, index) => {
      let degrees;
      if (dragAngle !== null && !immediate) {
        degrees = handle.target + dragOffsets[index] + dragAngle / (index === 0 ? 12 : 1);
      } else {
        if (immediate || reduceMotion()) {
          if (handle.active) handle.settle();
        }
        degrees = handle.value;
      }
      const display = f2(degrees);
      if (display === paintedAngles[index]) return;
      paintedAngles[index] = display;
      hands[index].style.transform = `rotate(${display}deg)`;
    });
  }

  function paintSlides() {
    const progress = slideHandle.value;
    slides.forEach(({ strip }) => {
      strip.style.transform = `translateY(${f2(-50 * progress)}%)`;
    });
  }

  const drawHands = () => paintHands();
  const offFrame = motion.onFrame(() => {
    drawHands();
    paintSlides();
  });

  function stopSlides() {
    slides.forEach(({ strip }) => strip.remove());
    slides = [];
  }

  function settleDigits(el) {
    for (const digit of el.children) digit.getAnimations().forEach(animation => animation.cancel());
    if (el.lastElementChild) el.replaceChildren(el.lastElementChild);
    delete el.dataset.direction;
  }
  const syncHand = (handle, degrees) => {
    if (!handle.active && handle.target === degrees) return;
    handle.retarget(degrees);
  };
  function syncClock() {
    const state = clock.snapshot();
    panel.classList.toggle('dormant', !state.enabled);
    if (face.hasAttribute('aria-pressed')) face.setAttribute('aria-pressed', String(state.enabled));
    syncHand(handHandles[0], state.hourAngle);
    syncHand(handHandles[1], state.minuteAngle);
    paintHands();
    readout.forEach((el, i) => {
      const value = state.display.slice(i ? 3 : 0, i ? 5 : 2);
      el.setAttribute('aria-label', `${i ? '分钟' : '小时'} ${value}`);
    });
    return state;
  }

  function draw(direction = 0) {
    const { display } = syncClock();
    readout.forEach((el, i) => {
      const value = display.slice(i ? 3 : 0, i ? 5 : 2);
      const old = el.lastElementChild;
      if (old?.textContent === value) return;
      if (el.dataset.direction === String(direction)) {
        old.textContent = value;
        return;
      }
      settleDigits(el);
      const next = document.createElement('span');
      next.textContent = value;
      next.className = 'analog-digit';
      if (!direction || !old || reduceMotion()) {
        el.replaceChildren(next);
        return;
      }
      el.appendChild(next);
      el.dataset.direction = direction;
      const options = { duration: 180, easing: 'ease-out', fill: 'both' };
      old.animate([{ transform: 'translateY(0)' }, { transform: `translateY(${-direction * 120}%)` }], options);
      const animation = next.animate([{ transform: `translateY(${direction * 120}%)` }, { transform: 'translateY(0)' }], options);
      animation.onfinish = () => settleDigits(el);
    });
  }
  function settle() {
    stopSlides();
    face.getAnimations().find(animation => animation.transitionProperty === 'scale')?.finish();
    draw();
    paintHands(true);
    readout.forEach(settleDigits);
  }

  function activate(action) {
    const before = clock.snapshot().enabled;
    action();
    const enabled = clock.snapshot().enabled;
    if (before === enabled || reduceMotion()) {
      if (before !== enabled) {
        slideHandle.settle(enabled ? 1 : 0);
        settle();
      }
      return;
    }
    const target = enabled ? 1 : 0;
    if (slides.length) {
      syncClock();
    } else {
      draw();
      slides = readout.map(el => {
        const part = el.dataset.clockPart;
        const strip = document.createElement('span');
        strip.className = 'analog-readout-slide';
        strip.setAttribute('aria-hidden', 'true');
        for (const value of ['--', clock.valueAt(part)]) {
          const row = document.createElement('span');
          row.textContent = value;
          strip.append(row);
        }
        el.append(strip);
        return { strip };
      });
      // 出发端瞬移后向最新目标滑动（等值迁移旧 WAAPI currentTime 跳变）；
      // 中途反向 = 重定目标，C⁰/C¹ 由公共机制保持。
      slideHandle.settle(enabled ? 0 : 1);
      paintSlides();
    }
    slideHandle.retarget(target, result => {
      if (result === 'completed' && slides.length) {
        stopSlides();
        draw();
      }
    });
  }

  function adjust(el, step, { wheel = true } = {}) {
    let lastStep = -Infinity;
    let wheelAt = -Infinity;
    let travel = 0;
    if (wheel) el.addEventListener('wheel', e => {
      if (!e.deltaY || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1);
      if (e.timeStamp - wheelAt > 150 || Math.sign(travel) !== Math.sign(delta)) travel = 0;
      wheelAt = e.timeStamp;
      travel += delta;
      if (Math.abs(travel) < 8 || e.timeStamp - lastStep < 75) return; // One notch can dispatch several events.
      lastStep = e.timeStamp;
      const direction = -Math.sign(travel);
      travel = 0;
      stopSlides();
      step(direction);
      draw(direction);
    }, { passive: false });
    el.addEventListener('keydown', e => {
      if (e.defaultPrevented || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault();
      const direction = e.key === 'ArrowUp' ? 1 : -1;
      stopSlides();
      step(direction);
      draw(direction);
    });
  }
  adjust(face, clock.stepMinutes);
  face.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    face.setPointerCapture(e.pointerId);
    const startX = e.clientX, startY = e.clientY;
    const rect = face.getBoundingClientRect();
    const angle = event => Math.atan2(event.clientY - (rect.top + rect.height / 2), event.clientX - (rect.left + rect.width / 2));
    let last = angle(e), accumulated = 0, moved = false;
    const move = event => {
      if (!moved && Math.hypot(event.clientX - startX, event.clientY - startY) < 4) return;
      if (!moved) {
        stopSlides();
        clock.wake();
        draw();
        dragOffsets = handHandles.map(handle => handle.value - handle.target);
        moved = true;
      }
      let delta = angle(event) - last;
      if (delta > Math.PI) delta -= 2 * Math.PI;
      if (delta < -Math.PI) delta += 2 * Math.PI;
      last = angle(event); accumulated += delta;
      const steps = Math.trunc(accumulated / (Math.PI / 6));
      accumulated -= steps * Math.PI / 6;
      dragAngle = accumulated * 180 / Math.PI;
      if (steps) {
        clock.stepMinutes(steps);
        draw(Math.sign(steps));
      } else {
        paintHands();
      }
    };
    // 松手：拖拽合成显示位置经 settle 落进公共句柄，再向步进目标回弹
    // （等值迁移旧的 x/v 直写释放路径：从拖拽位置继续、速度为零、C⁰ 连续）。
    function releaseDragScrub() {
      const state = clock.snapshot();
      const displays = handHandles.map((handle, index) =>
        handle.target + dragOffsets[index] + dragAngle / (index === 0 ? 12 : 1));
      handHandles.forEach((handle, index) => {
        handle.settle(displays[index]);
        handle.retarget(index === 0 ? state.hourAngle : state.minuteAngle);
      });
    }
    const end = event => {
      face.removeEventListener('pointermove', move); face.removeEventListener('pointerup', end); face.removeEventListener('pointercancel', cancel);
      if (moved) releaseDragScrub();
      dragAngle = null;
      if (!moved && event.type === 'pointerup') activate(clock.toggle);
    };
    const cancel = event => end(event);
    face.addEventListener('pointermove', move); face.addEventListener('pointerup', end); face.addEventListener('pointercancel', cancel);
  });
  face.addEventListener('click', e => { if (e.detail === 0) activate(clock.toggle); });
  readout.forEach(el => {
    const part = el.dataset.clockPart;
    const change = part === 'hour' ? clock.stepHours : clock.stepMinuteSegment;
    const step = steps => {
      stopSlides();
      change(steps);
      draw(Math.sign(steps));
    };
    dial.bind(el, {
      option: offset => clock.valueAt(part, offset),
      onOpen: () => activate(clock.wake),
      pointerMove: false,
      step
    });
    adjust(el, change, { wheel: false });
  });
  draw();
  return {
    settle,
    motion: () => ({ hour: handHandles[0], minute: handHandles[1], slide: slideHandle }),
    dispose() {
      settle();
      offFrame();
      handHandles.forEach(handle => handle.release());
      slideHandle.release();
    }
  };
}

export { renderAnalogClock, mountAnalogClock };
