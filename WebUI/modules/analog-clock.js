function createAnalogClock(value = '', onChange = () => {}) {
  const valid = /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  let enabled = valid;
  let [hour, minute] = (valid ? value : '09:00').split(':').map(Number);
  let minuteAngle = minute * 6;
  let hourAngle = (hour % 12) * 30 + minute / 2;
  const pad = n => String(n).padStart(2, '0');
  const snapshot = () => ({ display: enabled ? `${pad(hour)}:${pad(minute)}` : '--:--', minuteAngle, hourAngle, enabled });
  const publish = () => onChange(enabled ? `${pad(hour)}:${pad(minute)}` : '');
  const wrap = (n, max) => (n % max + max) % max;
  return {
    snapshot,
    toggle() { enabled = !enabled; publish(); },
    wake() { if (!enabled) { enabled = true; publish(); } },
    stepMinutes(steps) {
      enabled = true;
      const total = wrap(hour * 60 + minute + steps * 5, 1440);
      hour = Math.floor(total / 60); minute = total % 60;
      minuteAngle += steps * 30; hourAngle += steps * 2.5;
      publish();
    },
    stepMinuteSegment(steps) {
      enabled = true; const previous = minute; minute = wrap(minute + steps * 5, 60);
      minuteAngle += steps * 30; hourAngle += (minute - previous) / 2; publish();
    },
    stepHours(steps) {
      enabled = true; hour = wrap(hour + steps, 24); hourAngle += steps * 30; publish();
    }
  };
}

export { createAnalogClock };

function renderAnalogClock() {
  const ticks = Array.from({ length: 12 }, (_, i) => `<span class="analog-tick" style="--tick:${i}"></span>`).join('');
  return `<div class="analog-clock">
    <button type="button" class="analog-face" aria-label="切换时刻" aria-pressed="false">${ticks}<span class="analog-hand hour"></span><span class="analog-hand minute"></span><span class="analog-center"></span></button>
    <div class="analog-readout tabular"><button type="button" data-clock-part="hour" aria-label="小时"></button><span>:</span><button type="button" data-clock-part="minute" aria-label="分钟"></button></div>
  </div>`;
}

function mountAnalogClock(panel, clock) {
  const face = panel.querySelector('.analog-face');
  const hour = panel.querySelector('[data-clock-part="hour"]');
  const minute = panel.querySelector('[data-clock-part="minute"]');
  const hands = [panel.querySelector('.analog-hand.hour'), panel.querySelector('.analog-hand.minute')];
  function draw(animate = true, direction = 0) {
    const state = clock.snapshot();
    panel.classList.toggle('dormant', !state.enabled);
    face.setAttribute('aria-pressed', String(state.enabled));
    hands[0].style.transform = `rotate(${state.hourAngle}deg)`;
    hands[1].style.transform = `rotate(${state.minuteAngle}deg)`;
    [hour, minute].forEach((el, i) => {
      const value = state.display.slice(i ? 3 : 0, i ? 5 : 2);
      if (el.dataset.value === value) return;
      const reduced = document.body.classList.contains('reduce-motion');
      const old = [...el.children];
      el.dataset.value = value;
      const next = document.createElement('span');
      next.textContent = value;
      next.className = 'analog-digit';
      if (!animate || reduced || !direction || !old.length) {
        el.replaceChildren(next);
        return;
      }
      const height = el.clientHeight;
      old.forEach(digit => {
        const offset = new DOMMatrixReadOnly(getComputedStyle(digit).transform).m42;
        digit.getAnimations().forEach(animation => animation.cancel());
        const animation = digit.animate([
          { transform: `translateY(${offset}px)` },
          { transform: `translateY(${offset - direction * height}px)` }
        ], { duration: 180, easing: 'ease-out', fill: 'forwards' });
        animation.onfinish = () => digit.remove();
      });
      el.appendChild(next);
      next.animate([{ transform: `translateY(${direction * 100}%)` }, { transform: 'translateY(0)' }],
        { duration: 180, easing: 'ease-out', fill: 'forwards' });
    });
  }
  function wheel(el, step) {
    el.addEventListener('wheel', e => { e.preventDefault(); const direction = e.deltaY < 0 ? 1 : -1; step(direction); draw(true, direction); }, { passive: false });
  }
  wheel(face, n => clock.stepMinutes(n));
  wheel(hour, n => clock.stepHours(n));
  wheel(minute, n => clock.stepMinuteSegment(n));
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
      if (steps) { accumulated -= steps * Math.PI / 6; clock.stepMinutes(steps); draw(true, Math.sign(steps)); }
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
        if (steps) { last -= steps * 12; (i ? clock.stepMinuteSegment : clock.stepHours)(steps); draw(true, Math.sign(steps)); }
      };
      const end = event => {
        el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end);
        if (!moved && event.type === 'pointerup') { clock.wake(); draw(); }
      };
      el.addEventListener('pointermove', move); el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
    });
    el.addEventListener('click', e => { if (e.detail === 0) { clock.wake(); draw(); } });
  });
  draw(false);
}

export { renderAnalogClock, mountAnalogClock };
