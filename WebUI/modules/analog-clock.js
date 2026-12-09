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
  return {
    snapshot,
    valueAt: (part, offset = 0) => pad(part === 'hour' ? hourAt(offset) : minuteAt(offset)),
    toggle() { if (allowAllDay) { enabled = !enabled; publish(); } },
    wake() { if (!enabled) { enabled = true; publish(); } },
    stepMinutes(steps) {
      enabled = true;
      const total = wrap(hour * 60 + minute + steps * 5, 1440);
      hour = Math.floor(total / 60); minute = total % 60;
      minuteAngle += steps * 30; hourAngle += steps * 2.5;
      publish();
    },
    stepMinuteSegment(steps) {
      enabled = true; const previous = minute; minute = minuteAt(steps);
      minuteAngle += steps * minuteStep * 6; hourAngle += (minute - previous) / 2; publish();
    },
    stepHours(steps) {
      enabled = true; hour = hourAt(steps); hourAngle += steps * 30; publish();
    }
  };
}

export { createAnalogClock };

function renderAnalogClock(allowAllDay) {
  const ticks = Array.from({ length: 12 }, (_, i) =>
    `<line class="analog-tick" x1="50" y1="8" x2="50" y2="12" transform="rotate(${i * 30} 50 50)"/>`).join('');
  return `<div class="analog-clock">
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

function mountAnalogClock(panel, clock, dial) {
  const face = panel.querySelector('.analog-face');
  const hour = panel.querySelector('[data-clock-part="hour"]');
  const minute = panel.querySelector('[data-clock-part="minute"]');
  const hands = [panel.querySelector('.analog-hand.hour'), panel.querySelector('.analog-hand.minute')];
  const readout = [hour, minute];
  let reels = [];
  let pulse;
  const reduceMotion = () => document.body.classList.contains('reduce-motion');

  function stopReels() {
    reels.forEach(({ strip, animation }) => {
      animation.onfinish = null;
      animation.cancel();
      strip.remove();
    });
    reels = [];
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
    hands[0].style.transform = `rotate(${state.hourAngle}deg)`;
    hands[1].style.transform = `rotate(${state.minuteAngle}deg)`;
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
    stopReels();
    pulse?.cancel();
    draw();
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
    const scale = pulse?.playState === 'running' ? getComputedStyle(face).scale : '1';
    pulse?.cancel();
    pulse = face.animate([
      { scale }, { scale: enabled ? '1.055' : '0.95', offset: 0.34 }, { scale: '1' }
    ], { duration: 310, easing: 'ease-in-out' });
    if (reels.length) {
      syncClock();
      reels.forEach(({ animation }) => {
        animation.updatePlaybackRate(direction);
        animation.play();
      });
      return;
    }
    draw();
    reels = readout.map(el => {
      const part = el.dataset.clockPart;
      const strip = document.createElement('span');
      strip.className = 'analog-reel';
      strip.setAttribute('aria-hidden', 'true');
      const values = ['--', ...Array.from({ length: 20 }, (_, i) => clock.valueAt(part, i - 19))];
      strip.replaceChildren(...values.map(value => {
        const row = document.createElement('span');
        row.textContent = value;
        return row;
      }));
      el.append(strip);
      const duration = 440;
      const animation = strip.animate([
        { transform: 'translateY(0)' }, { transform: `translateY(-${100 * (values.length - 1) / values.length}%)` }
      ], { duration, fill: 'both', easing: 'cubic-bezier(0.45, 0, 0.25, 1)' });
      animation.currentTime = enabled ? 0 : duration;
      animation.playbackRate = direction;
      animation.play();
      return { strip, animation };
    });
    reels.at(-1).animation.onfinish = () => {
      stopReels();
      draw();
    };
  }

  function adjust(el, step) {
    let lastStep = -Infinity;
    let wheelAt = -Infinity;
    let travel = 0;
    el.addEventListener('wheel', e => {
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
      stopReels();
      step(direction);
      draw(direction);
    }, { passive: false });
    el.addEventListener('keydown', e => {
      if (e.defaultPrevented || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault();
      const direction = e.key === 'ArrowUp' ? 1 : -1;
      stopReels();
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
      if (!moved) { stopReels(); clock.wake(); draw(); }
      moved = true;
      let delta = angle(event) - last;
      if (delta > Math.PI) delta -= 2 * Math.PI;
      if (delta < -Math.PI) delta += 2 * Math.PI;
      last = angle(event); accumulated += delta;
      const steps = Math.trunc(accumulated / (Math.PI / 6));
      if (steps) { accumulated -= steps * Math.PI / 6; clock.stepMinutes(steps); draw(Math.sign(steps)); }
    };
    const end = event => {
      face.removeEventListener('pointermove', move); face.removeEventListener('pointerup', end); face.removeEventListener('pointercancel', cancel);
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
      stopReels();
      change(steps);
      draw(Math.sign(steps));
    };
    dial.bind(el, {
      option: offset => clock.valueAt(part, offset),
      onOpen: () => activate(clock.wake),
      step
    });
    adjust(el, change);
  });
  draw();
  return settle;
}

export { renderAnalogClock, mountAnalogClock };
