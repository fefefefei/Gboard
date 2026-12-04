import { engine } from './motion.js';

function mountBellButton(btn, isSubscribed, onPress) {
  const STEP = 1 / 240;
  const BELL_STIFFNESS = 380, BELL_DAMPING = 5;
  const CLAPPER_STIFFNESS = 150, CLAPPER_DAMPING = 4;
  const LIP = 13, RESTITUTION = 0.45, RECOIL = 0.18;
  const STRIKE_SPEED = 260, RING_KICK = 600, NUDGE_KICK = 160, MUTE_KICK = 300;
  const PIVOT = { x: 12, y: 2.5 };

  btn.innerHTML = `
    <svg viewBox="0 0 24 24">
      <path class="wave-r" d="M21.5 4.5c1.2 1.6 1.8 3.4 1.8 5.5" opacity="0"></path>
      <path class="wave-l" d="M2.5 4.5C1.3 6.1.7 7.9.7 10" opacity="0"></path>
      <path class="bell-clapper" d="M10.27 21a2 2 0 0 0 3.46 0"></path>
      <g class="bell-body">
        <path class="bell-fill" d="M3.26 15.33A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.67C19.41 13.96 18 12.5 18 8A6 6 0 0 0 6 8c0 4.5-1.41 5.96-2.74 7.33"></path>
        <path class="bell-slash" d="M3 3l18 18" stroke-dasharray="26"></path>
      </g>
    </svg>
  `;

  const bellEl = btn.querySelector('.bell-body');
  const fillEl = btn.querySelector('.bell-fill');
  const slashEl = btn.querySelector('.bell-slash');
  const clapEl = btn.querySelector('.bell-clapper');
  const waveL = btn.querySelector('.wave-l');
  const waveR = btn.querySelector('.wave-r');

  const sim = {
    on: isSubscribed,
    bell: 0, bellSpeed: 0,
    clapper: 0, clapperSpeed: 0,
    muffled: !isSubscribed,
    raf: 0, last: 0, carry: 0, lastNudge: 0
  };

  function syncVisualState() {
    btn.classList.toggle('on', sim.on);
    fillEl.setAttribute('fill', sim.on ? 'currentColor' : 'none');
    slashEl.setAttribute('stroke-dashoffset', sim.on ? '26' : '0');
  }
  syncVisualState();

  function flare(side, strength) {
    if (engine.reduceMotion) return;
    const wave = side > 0 ? waveR : waveL;
    wave.animate(
      [
        { opacity: 0, transform: 'scale(0.86)' },
        { opacity: Math.min(1, strength), transform: 'scale(1.06)', offset: 0.25 },
        { opacity: 0, transform: 'scale(1.16)' }
      ],
      { duration: 420 / engine.timeScale, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }
    );
  }

  function draw() {
    bellEl.setAttribute('transform', `rotate(${sim.bell.toFixed(2)} ${PIVOT.x} ${PIVOT.y})`);
    clapEl.setAttribute('transform', `rotate(${sim.clapper.toFixed(2)} ${PIVOT.x} ${PIVOT.y})`);
  }

  function integrate(dt) {
    const steps = Math.min(Math.ceil((dt + sim.carry) / STEP), 16);
    sim.carry = Math.max(0, dt + sim.carry - steps * STEP);
    for (let i = 0; i < steps; i++) {
      const ba = -BELL_STIFFNESS * sim.bell - BELL_DAMPING * sim.bellSpeed;
      sim.bellSpeed += ba * STEP;
      sim.bell += sim.bellSpeed * STEP;

      if (sim.muffled) {
        sim.clapper = sim.bell;
        sim.clapperSpeed = sim.bellSpeed;
        continue;
      }
      const ca = -CLAPPER_STIFFNESS * sim.clapper - CLAPPER_DAMPING * sim.clapperSpeed;
      sim.clapperSpeed += ca * STEP;
      sim.clapper += sim.clapperSpeed * STEP;

      const diff = sim.clapper - sim.bell;
      if (Math.abs(diff) > LIP) {
        const sign = Math.sign(diff);
        sim.clapper = sim.bell + sign * LIP;
        const rel = sim.clapperSpeed - sim.bellSpeed;
        if (rel * sign > 0) {
          sim.clapperSpeed = sim.bellSpeed - rel * RESTITUTION;
          sim.bellSpeed += rel * RECOIL;
          if (Math.abs(rel) > STRIKE_SPEED) flare(sign, Math.abs(rel) / 600);
        }
      }
    }
  }

  function loop(now) {
    const dt = Math.min((now - sim.last) / 1000, 0.05) * engine.timeScale;
    sim.last = now;
    integrate(dt);
    draw();
    const quiet = Math.abs(sim.bell) < 0.05 && Math.abs(sim.bellSpeed) < 0.05 &&
                  Math.abs(sim.clapper) < 0.05 && Math.abs(sim.clapperSpeed) < 0.05;
    if (quiet) {
      sim.bell = sim.bellSpeed = sim.clapper = sim.clapperSpeed = 0;
      draw();
      sim.raf = 0;
      return;
    }
    sim.raf = requestAnimationFrame(loop);
  }

  function kick(speed) {
    if (engine.reduceMotion) return;
    sim.bellSpeed += speed;
    if (!sim.raf) {
      sim.last = performance.now();
      sim.raf = requestAnimationFrame(loop);
    }
  }

  btn.addEventListener('pointerenter', e => {
    if (e.pointerType !== 'mouse' || sim.muffled) return;
    if (e.timeStamp - sim.lastNudge < 700) return;
    sim.lastNudge = e.timeStamp;
    kick(sim.bellSpeed >= 0 ? NUDGE_KICK : -NUDGE_KICK);
  });

  function setSubscribed(on) {
    if (sim.on === on) return;
    sim.on = on;
    sim.muffled = !on;
    syncVisualState();
    if (sim.on) {
      kick(RING_KICK);
      flare(1, 0.8);
      flare(-1, 0.6);
    } else {
      kick(-MUTE_KICK);
    }
  }
  btn.addEventListener('click', () => onPress(sim.on));
  return setSubscribed;
}

export { mountBellButton };
