import { TOKENS, engine } from './motion.js';

const REST_SCALE = 1;
const HOVER_SCALE = 1.06;
const PRESSED_SCALE = 0.88;

function createButtonCore({ engine: motion = engine, params = TOKENS.buttonPress, onActivate } = {}) {
  const handle = motion.acquire({ value: REST_SCALE, params });
  let pressed = false;
  let hover = false;
  let enabled = true;
  let dead = false;

  const restTarget = () => (hover ? HOVER_SCALE : REST_SCALE);

  const core = {
    press() {
      if (dead || !enabled || pressed) return;
      pressed = true;
      handle.retarget(PRESSED_SCALE);
    },
    release() {
      if (dead || !enabled) return;
      if (!pressed) return;
      pressed = false;
      handle.retarget(restTarget());
      if (onActivate) onActivate();
    },
    cancel() {
      if (dead) return;
      if (!pressed) return;
      pressed = false;
      handle.retarget(restTarget());
    },
    setHover(on) {
      if (dead) return;
      hover = on;
      if (!pressed) handle.retarget(on ? HOVER_SCALE : REST_SCALE);
    },
    setEnabled(on) {
      if (dead) return;
      enabled = on;
      if (!on) core.cancel();
    },
    destroy() {
      if (dead) return;
      dead = true;
      pressed = false;
      handle.release();
    }
  };

  for (const [prop, key] of [['scale', 'value'], ['velocity', 'velocity'], ['target', 'target']]) {
    Object.defineProperty(core, prop, { get: () => handle[key], enumerable: true });
  }
  Object.defineProperty(core, 'active', { get: () => handle.active, enumerable: true });
  Object.defineProperty(core, 'released', { get: () => dead, enumerable: true });
  Object.defineProperty(core, 'enabled', { get: () => enabled, enumerable: true });
  return core;
}

// DOM 适配器：按压反馈走 core，激活只由原生 click 承载，保留辅助技术、合成点击与键盘默认行为。
function mountButton(element, { engine: motion = engine, targetWindow = globalThis, onActivate } = {}) {
  const core = createButtonCore({ engine: motion });
  let pointerDown = false;
  let inside = false;
  let kbArmed = false;
  let suppressClick = false;
  let lastScale = null;

  const offFrame = motion.onFrame(() => {
    const next = core.scale.toFixed(3);
    if (next === lastScale) return;
    lastScale = next;
    element.style.setProperty('--button-scale', next);
  });

  const onWindowPointerUp = () => {
    pointerDown = false;
    targetWindow.removeEventListener('pointerup', onWindowPointerUp);
    if (inside) core.release();
    else core.cancel();
  };
  const beginPointer = () => {
    if (pointerDown) return;
    pointerDown = true;
    inside = true;
    suppressClick = false;
    core.press();
    targetWindow.addEventListener('pointerup', onWindowPointerUp);
  };
  const onKeyDown = e => {
    if (e.repeat) return;
    if (e.key === ' ') {
      kbArmed = true;
      suppressClick = false;
      core.press();
    } else if (e.key === 'Enter') {
      suppressClick = false;
      core.press();
    } else if (e.key === 'Escape' && (kbArmed || pointerDown)) {
      kbArmed = false;
      core.cancel();
      suppressClick = true;
    }
  };
  const onKeyUp = e => {
    if (e.key === ' ') {
      kbArmed = false;
      core.release();
    } else if (e.key === 'Enter') {
      core.release();
    }
  };
  const onPointerDown = e => {
    if (e.button !== 0) return;
    beginPointer();
  };
  const onPointerEnter = () => {
    inside = true;
    if (pointerDown) core.press();
    else core.setHover(true);
  };
  const onPointerLeave = () => {
    inside = false;
    if (pointerDown) core.cancel();
    else core.setHover(false);
  };
  const onPointerCancel = () => {
    pointerDown = false;
    targetWindow.removeEventListener('pointerup', onWindowPointerUp);
    core.cancel();
  };
  const onClick = e => {
    if (suppressClick) {
      suppressClick = false;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (!core.enabled || e.defaultPrevented) return;
    onActivate?.();
  };
  const onBlur = () => {
    kbArmed = false;
    suppressClick = false;
    core.setHover(false);
    core.cancel();
  };

  element.addEventListener('keydown', onKeyDown);
  element.addEventListener('keyup', onKeyUp);
  element.addEventListener('pointerdown', onPointerDown);
  element.addEventListener('pointerenter', onPointerEnter);
  element.addEventListener('pointerleave', onPointerLeave);
  element.addEventListener('pointercancel', onPointerCancel);
  element.addEventListener('click', onClick, true);
  element.addEventListener('blur', onBlur);
  element.setAttribute('data-base-button', '');

  return {
    core,
    // 忙态/禁用统一走挂载级接口：交互权在 core 收口，disabled 同步投影给原生表单语义与禁用外观
    setEnabled(on) {
      core.setEnabled(on);
      element.disabled = !on;
    },
    dispose() {
      pointerDown = false;
      targetWindow.removeEventListener('pointerup', onWindowPointerUp);
      element.removeEventListener('keydown', onKeyDown);
      element.removeEventListener('keyup', onKeyUp);
      element.removeEventListener('pointerdown', onPointerDown);
      element.removeEventListener('pointerenter', onPointerEnter);
      element.removeEventListener('pointerleave', onPointerLeave);
      element.removeEventListener('pointercancel', onPointerCancel);
      element.removeEventListener('click', onClick, true);
      element.removeEventListener('blur', onBlur);
      offFrame();
      core.destroy();
    }
  };
}

export { createButtonCore, mountButton };
