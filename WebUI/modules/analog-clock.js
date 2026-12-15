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

function mountAnalogClock(panel, clock, dial, { TOKENS, engine, f2, mk }) {
  const face = panel.querySelector('.analog-face');
  const hour = panel.querySelector('[data-clock-part="hour"]');
  const minute = panel.querySelector('[data-clock-part="minute"]');
  const hands = [panel.querySelector('.analog-hand.hour'), panel.querySelector('.analog-hand.minute')];
  const readout = [hour, minute];
  const initial = clock.snapshot();
  const handAngles = [mk(initial.hourAngle, TOKENS.push), mk(initial.minuteAngle, TOKENS.push)];
  const paintedAngles = [];
  let dragAngle = null;
  let dragOffsets;
  let slides = [];
  const reduceMotion = () => engine.reduceMotion;

  function paintHands(immediate = false) {
    handAngles.forEach((angle, index) => {
      if (dragAngle !== null && !immediate) {
        angle.x = angle.t + dragOffsets[index] + dragAngle / (index === 0 ? 12 : 1);
        angle.v = 0;
      } else if (immediate || reduceMotion()) {
        angle.x = angle.t;
        angle.v = 0;
      }
      const degrees = f2(angle.x);
      if (degrees === paintedAngles[index]) return;
      paintedAngles[index] = degrees;
      hands[index].style.transform = `rotate(${degrees}deg)`;
    });
  }

  const drawHands = () => paintHands();
  engine.frameHooks.add(drawHands);

  function stopSlides() {
    slides.forEach(({ strip, animation }) => {
      animation.onfinish = null;
      animation.cancel();
      strip.remove();
    });
    slides = [];
  }

  function settleDigits(el) {
    for (const digit of el.children) digit.getAnimations().forEach(animation => animation.cancel());
    if (el.lastElementChild) el.replaceChildren(el.lastElementChild);
    delete el.dataset.direction;
  }
  function syncClock() {
    const state = clock.snapshot();
    panel.classList.toggle('dormant', !state.enabled);
    if (face.hasAttribute('aria-pressed')) face.setAttribute('aria-pressed', String(state.enabled));
    handAngles[0].t = state.hourAngle;
    handAngles[1].t = state.minuteAngle;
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
      if (before !== enabled) settle();
      return;
    }
    const direction = enabled ? 1 : -1;
    if (slides.length) {
      syncClock();
      slides.forEach(({ animation }) => {
        animation.updatePlaybackRate(direction);
        animation.play();
      });
      return;
    }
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
      const duration = 180;
      const animation = strip.animate([
        { transform: 'translateY(0)' }, { transform: 'translateY(-50%)' }
      ], { duration, fill: 'both', easing: 'ease-in-out' });
      animation.currentTime = enabled ? 0 : duration;
      animation.playbackRate = direction;
      animation.play();
      return { strip, animation };
    });
    slides.at(-1).animation.onfinish = () => {
      stopSlides();
      draw();
    };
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
        dragOffsets = handAngles.map(angle => angle.x - angle.t);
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
    const end = event => {
      face.removeEventListener('pointermove', move); face.removeEventListener('pointerup', end); face.removeEventListener('pointercancel', cancel);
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
    dispose() {
      settle();
      engine.frameHooks.delete(drawHands);
      handAngles.forEach(angle => engine.springs.delete(angle));
    }
  };
}

export { renderAnalogClock, mountAnalogClock };
