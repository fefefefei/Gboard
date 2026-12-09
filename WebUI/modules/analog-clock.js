function createAnalogClock(value = '', onChange = () => {}, { allowAllDay = true, minuteStep = 5 } = {}) {
  const valid = /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  let enabled = valid || !allowAllDay;
  let [hour, minute] = (valid ? value : '09:00').split(':').map(Number);
  let minuteAngle = minute * 6;
  let hourAngle = (hour % 12) * 30 + minute / 2;
  const pad = n => String(n).padStart(2, '0');
  const snapshot = () => ({ display: enabled ? `${pad(hour)}:${pad(minute)}` : '--:--', minuteAngle, hourAngle, enabled });
  const publish = () => onChange(enabled ? `${pad(hour)}:${pad(minute)}` : '');
  const wrap = (n, max) => (n % max + max) % max;
  return {
    snapshot,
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
      enabled = true; const previous = minute; minute = wrap(minute + steps * minuteStep, 60);
      minuteAngle += steps * minuteStep * 6; hourAngle += (minute - previous) / 2; publish();
    },
    stepHours(steps) {
      enabled = true; hour = wrap(hour + steps, 24); hourAngle += steps * 30; publish();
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

function mountAnalogClock(panel, clock) {
  const face = panel.querySelector('.analog-face');
  const hour = panel.querySelector('[data-clock-part="hour"]');
  const minute = panel.querySelector('[data-clock-part="minute"]');
  const hands = [panel.querySelector('.analog-hand.hour'), panel.querySelector('.analog-hand.minute')];
  function settleDigits(el) {
    for (const digit of el.children) digit.getAnimations().forEach(animation => animation.cancel());
    if (el.lastElementChild) el.replaceChildren(el.lastElementChild);
    delete el.dataset.direction;
  }
  function draw(direction = 0) {
    const state = clock.snapshot();
    panel.classList.toggle('dormant', !state.enabled);
    if (face.hasAttribute('aria-pressed')) face.setAttribute('aria-pressed', String(state.enabled));
    hands[0].style.transform = `rotate(${state.hourAngle}deg)`;
    hands[1].style.transform = `rotate(${state.minuteAngle}deg)`;
    [hour, minute].forEach((el, i) => {
      const value = state.display.slice(i ? 3 : 0, i ? 5 : 2);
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
      if (!direction || !old || document.body.classList.contains('reduce-motion')) {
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
      step(direction);
      draw(direction);
    }, { passive: false });
    el.addEventListener('keydown', e => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const direction = e.key === 'ArrowUp' ? 1 : -1;
      step(direction);
      draw(direction);
    });
  }
  adjust(face, clock.stepMinutes);
  adjust(hour, clock.stepHours);
  adjust(minute, clock.stepMinuteSegment);
  face.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    face.setPointerCapture(e.pointerId);
    const startX = e.clientX, startY = e.clientY;
    const rect = face.getBoundingClientRect();
    const angle = event => Math.atan2(event.clientY - (rect.top + rect.height / 2), event.clientX - (rect.left + rect.width / 2));
    let last = angle(e), accumulated = 0, moved = false;
    const move = event => {
      if (!moved && Math.hypot(event.clientX - startX, event.clientY - startY) < 4) return;
      if (!moved) { clock.wake(); draw(); }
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
      if (!moved && event.type === 'pointerup') { clock.toggle(); draw(); }
    };
    const cancel = event => end(event);
    face.addEventListener('pointermove', move); face.addEventListener('pointerup', end); face.addEventListener('pointercancel', cancel);
  });
  face.addEventListener('click', e => { if (e.detail === 0) { clock.toggle(); draw(); } });
  [hour, minute].forEach((el, i) => {
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      el.setPointerCapture(e.pointerId);
      const start = e.clientY; let last = start, moved = false;
      const move = event => {
        if (!moved && Math.abs(event.clientY - start) >= 4) { moved = true; clock.wake(); draw(); }
        const steps = Math.trunc((last - event.clientY) / 12);
        if (steps) { last -= steps * 12; (i ? clock.stepMinuteSegment : clock.stepHours)(steps); draw(Math.sign(steps)); }
      };
      const end = event => {
        el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end);
        if (!moved && event.type === 'pointerup') { clock.wake(); draw(); }
      };
      el.addEventListener('pointermove', move); el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
    });
    el.addEventListener('click', e => { if (e.detail === 0) { clock.wake(); draw(); } });
  });
  draw();
  return () => [hour, minute].forEach(settleDigits);
}

export { renderAnalogClock, mountAnalogClock };
