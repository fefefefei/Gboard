import { useEffect, useRef, useState } from 'react';
import { engine, TOKENS } from '../../../../modules/motion.js';
import { CheckIcon } from '../../../shared/checkIcon.jsx';
import { createSpring, retargetSpring, stepSpring } from '../../../shared/motionReact.js';
import styles from './BaseButton.module.css';

const REST_SCALE = 1;
const HOVER_SCALE = 1.06;
const PRESSED_SCALE = 0.88;
const variantClass = { default: '', primary: styles.primary, danger: styles.danger };

// React state 逐帧驱动实现：弹簧积分与输入状态机都在 React 侧维护，每帧把缩放写入 state
// 触发重渲染；不使用 engine.acquire 句柄，也不经节点引用直写样式。
function BaseButtonState({ label = '基础按钮', variant = 'default', disabled = false, icon = <CheckIcon />, onActivate }) {
  const springRef = useRef(null);
  if (!springRef.current) springRef.current = createSpring({ value: REST_SCALE, params: TOKENS.buttonPress });
  const [scale, setScale] = useState(REST_SCALE);

  const stateRef = useRef({
    pressed: false, hover: false, enabled: true, pointerDown: false, inside: false, kbArmed: false, suppressClick: false
  });
  const onActivateRef = useRef(onActivate);
  onActivateRef.current = onActivate;
  const pointerUpRef = useRef(null);

  const retarget = target => { retargetSpring(springRef.current, target); };
  const restTarget = () => (stateRef.current.hover ? HOVER_SCALE : REST_SCALE);

  const press = () => {
    const state = stateRef.current;
    if (!state.enabled || state.pressed) return;
    state.pressed = true;
    retarget(PRESSED_SCALE);
  };
  const release = () => {
    const state = stateRef.current;
    if (!state.enabled || !state.pressed) return;
    state.pressed = false;
    retarget(restTarget());
    onActivateRef.current?.();
  };
  const cancel = () => {
    const state = stateRef.current;
    if (!state.pressed) return;
    state.pressed = false;
    retarget(restTarget());
  };
  const setHover = on => {
    const state = stateRef.current;
    state.hover = on;
    if (!state.pressed) retarget(on ? HOVER_SCALE : REST_SCALE);
  };
  useEffect(() => {
    const spring = springRef.current;
    return engine.onFrame(dt => {
      if (!spring.active) return;
      stepSpring(spring, dt, engine.reduceMotion);
      setScale(spring.value);
    });
  }, []);

  useEffect(() => {
    const state = stateRef.current;
    state.enabled = !disabled;
    if (disabled && state.pressed) {
      state.pressed = false;
      retargetSpring(springRef.current, state.hover ? HOVER_SCALE : REST_SCALE);
    }
  }, [disabled]);

  useEffect(() => () => {
    if (pointerUpRef.current) window.removeEventListener('pointerup', pointerUpRef.current);
  }, []);

  const onPointerDown = event => {
    if (event.button !== 0) return;
    const state = stateRef.current;
    if (state.pointerDown) return;
    state.pointerDown = true;
    state.inside = true;
    state.suppressClick = false;
    press();
    const handler = () => {
      window.removeEventListener('pointerup', handler);
      pointerUpRef.current = null;
      state.pointerDown = false;
      if (state.inside) release();
      else cancel();
    };
    pointerUpRef.current = handler;
    window.addEventListener('pointerup', handler);
  };
  const onPointerEnter = () => {
    const state = stateRef.current;
    state.inside = true;
    if (state.pointerDown) press();
    else setHover(true);
  };
  const onPointerLeave = () => {
    const state = stateRef.current;
    state.inside = false;
    if (state.pointerDown) cancel();
    else setHover(false);
  };
  const onPointerCancel = () => {
    const state = stateRef.current;
    state.pointerDown = false;
    if (pointerUpRef.current) {
      window.removeEventListener('pointerup', pointerUpRef.current);
      pointerUpRef.current = null;
    }
    cancel();
  };
  const onKeyDown = event => {
    if (event.repeat) return;
    const state = stateRef.current;
    if (event.key === ' ') {
      state.kbArmed = true;
      state.suppressClick = false;
      press();
    } else if (event.key === 'Enter') {
      state.suppressClick = false;
      press();
    } else if (event.key === 'Escape' && (state.kbArmed || state.pointerDown)) {
      state.kbArmed = false;
      cancel();
      state.suppressClick = true;
    }
  };
  const onKeyUp = event => {
    const state = stateRef.current;
    if (event.key === ' ') {
      state.kbArmed = false;
      release();
    } else if (event.key === 'Enter') {
      release();
    }
  };
  const onBlur = () => {
    const state = stateRef.current;
    state.kbArmed = false;
    state.suppressClick = false;
    setHover(false);
    cancel();
  };
  const onClickCapture = event => {
    const state = stateRef.current;
    if (!state.suppressClick) return;
    state.suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  };

  const className = `${styles.button}${variantClass[variant] ? ` ${variantClass[variant]}` : ''}`;
  return (
    <button
      type="button"
      className={className}
      aria-label={label}
      disabled={disabled}
      data-exp-button="state"
      style={{ '--button-scale': scale.toFixed(5) }}
      onPointerDown={onPointerDown}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onPointerCancel={onPointerCancel}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onBlur={onBlur}
      onClickCapture={onClickCapture}
    >
      {icon}
    </button>
  );
}

export { BaseButtonState };
