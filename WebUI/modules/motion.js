
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const f2 = n => n.toFixed(2);
const S = (x, k = 400, c = 30) => ({ x, v: 0, t: x, k, c });

// clockSlide：Analog Clock 读数全天↔时刻滑动（等值迁移原 180ms ease-in-out 数字滑动的手感；临界阻尼无过冲）
const TOKENS = {
  tagOrb:         [360, 24],
  tagIcon:        [420, 32],
  fade:           [420, 32],
  soft:           [260, 24],
  cardPosition:   [300, 30],
  cardFade:       [300, 30],
  cardHeight:     [260, 24],
  cardActions:    [260, 28],
  cardScale:      [300, 26],
  columnFall:     [260, 24],
  push:           [420, 41],
  dockLead:       [640, 38],
  dockTrail:      [150, 16],
  dockSnap:       [600, 44],
  dockOpenW:      [340, 21],
  dockClose:      [340, 21],
  dockStripClose: [720, 53.7],
  dockPop:        [520, 16],
  dockIdle:       3,
  gooOut:         [300, 18],
  gooIn:          [520, 34],
  buttonPress:    [360, 24],
  holdConfirm:    [80, 18],
  clockSlide:     [420, 41],
  selectOpen:     [360, 24],
  segAlign:       [600, 44],
  genieDuration:  0.42
};

// 转换结果契约：每次独立转换恰以其中一种结束，且对每个观察者只送达一次。
const COMPLETED = 'completed';
const SUPERSEDED = 'superseded';
const CANCELLED = 'cancelled';
const DISPOSED = 'disposed';

// 收敛判定用相对容差：位置 0.1%、速度 2%（以 |目标| 与 1 的较大者为尺度），落位瞬间的补齐不可感知。
const SETTLE_POSITION = 1e-3;
const SETTLE_VELOCITY = 2e-2;
const FRAME_SECONDS = 1 / 30;
const SUBSTEPS = 4;

function createMotionEngine({ reduceMotion = false } = {}) {
  const engine = {
    timeScale: 1.0,
    clock: 0,
    paused: false,
    reduceMotion,
    activeToken: 'idle',
    springs: new Set(),
    timers: [],
    frameHooks: new Set(),
    lastNow: 0,
    handles: new Set()
  };

  function stepSpring(s, dt) {
    const effC = engine.reduceMotion ? 2 * Math.sqrt(s.k) : s.c;
    const a = -s.k * (s.x - s.t) - effC * s.v;
    s.v += a * dt;
    s.x += s.v * dt;
  }

  function finish(transition, result) {
    if (!transition || transition.ended) return;
    transition.ended = result;
    const observers = transition.observers;
    transition.observers = [];
    observers.forEach(fn => fn(result));
  }

  function clampRange(handle) {
    if (!handle.range) return;
    const [lo, hi] = handle.range;
    const s = handle.spring;
    if (s.x > hi) { s.x = hi; if (s.v > 0) s.v = 0; }
    if (s.x < lo) { s.x = lo; if (s.v < 0) s.v = 0; }
  }

  function checkSettled(handle) {
    const transition = handle.current;
    if (handle.dead || !transition || transition.ended) return;
    const s = handle.spring;
    const scale = Math.max(1, Math.abs(s.t));
    if (Math.abs(s.x - s.t) <= SETTLE_POSITION * scale && Math.abs(s.v) <= SETTLE_VELOCITY * scale) {
      s.x = s.t;
      s.v = 0;
      finish(transition, COMPLETED);
    }
  }

  function stepFrame(rawDt) {
    const dt = Math.max(rawDt, 0.0001) * engine.timeScale;
    engine.clock += dt;
    for (let i = engine.timers.length - 1; i >= 0; i--) {
      if (engine.clock >= engine.timers[i].at) {
        const entry = engine.timers.splice(i, 1)[0];
        if (entry.handle && entry.handle.current !== entry.transition) continue;
        entry.fn();
      }
    }
    const step = dt / SUBSTEPS;
    for (let i = 0; i < SUBSTEPS; i++) {
      engine.springs.forEach(s => stepSpring(s, step));
      engine.handles.forEach(clampRange);
    }
    engine.handles.forEach(checkSettled);
    engine.frameHooks.forEach(fn => fn(dt));
  }

  engine.advance = rawSeconds => {
    let remaining = Math.max(Number(rawSeconds) || 0, 0);
    while (remaining > 1e-9) {
      const frame = Math.min(remaining, FRAME_SECONDS);
      remaining -= frame;
      stepFrame(frame);
    }
  };

  // 开发专用：组件展示环境等调试面板的可控时间入口；运动状态由公共机制独占，生产路径不调用。
  engine.setDebugClock = ({ timeScale, paused } = {}) => {
    if (timeScale !== undefined) engine.timeScale = timeScale;
    if (paused !== undefined) engine.paused = Boolean(paused);
  };
  engine.onFrame = fn => {
    engine.frameHooks.add(fn);
    return () => engine.frameHooks.delete(fn);
  };
  engine.setActiveToken = token => { engine.activeToken = String(token); };
  engine.setReduceMotion = on => { engine.reduceMotion = Boolean(on); };

  engine.acquire = ({ value = 0, params = [400, 30], range = null } = {}) => {
    const [k, c] = params;
    const spring = S(value, k, c);
    if (range) spring.x = spring.t = clamp(spring.x, range[0], range[1]);
    engine.springs.add(spring);
    const handle = { spring, range, current: null, dead: false };
    engine.handles.add(handle);

    const rejected = onResult => { if (onResult) onResult(DISPOSED); };

    handle.retarget = (target, opts = {}, onResult) => {
      if (typeof opts === 'function') { onResult = opts; opts = {}; }
      if (handle.dead) return rejected(onResult);
      const current = handle.current;
      if (current && !current.ended && spring.t === target) {
        if (onResult) current.observers.push(onResult);
        return;
      }
      if (current && !current.ended) finish(current, SUPERSEDED);
      if (opts.velocity !== undefined) spring.v = opts.velocity;
      if (opts.params) { spring.k = opts.params[0]; spring.c = opts.params[1]; }
      spring.t = target;
      engine.springs.add(spring);
      handle.current = { observers: onResult ? [onResult] : [], ended: null };
    };

    handle.settle = (target, onResult) => {
      if (typeof target === 'function') { onResult = target; target = undefined; }
      if (handle.dead) return rejected(onResult);
      const current = handle.current;
      if (target !== undefined && current && !current.ended && spring.t !== target) finish(current, SUPERSEDED);
      if (target !== undefined) spring.t = target;
      spring.x = spring.t;
      spring.v = 0;
      if (!current || current.ended) handle.current = { observers: [], ended: null };
      if (onResult) handle.current.observers.push(onResult);
      finish(handle.current, COMPLETED);
    };

    handle.cancel = onResult => {
      if (handle.dead) return rejected(onResult);
      const current = handle.current;
      if (current && !current.ended) {
        finish(current, CANCELLED);
        engine.springs.delete(spring);
        handle.current = null;
      }
      if (onResult) onResult(CANCELLED);
    };

    handle.release = onResult => {
      if (handle.dead) return rejected(onResult);
      handle.dead = true;
      finish(handle.current, DISPOSED);
      engine.springs.delete(spring);
      handle.current = null;
      engine.handles.delete(handle);
      if (onResult) onResult(DISPOSED);
    };

    handle.after = (seconds, fn) => {
      if (handle.dead) return;
      const entry = { at: engine.clock + seconds, fn, handle, transition: handle.current };
      engine.timers.push(entry);
    };

    for (const [prop, key] of [['x', 'x'], ['v', 'v'], ['t', 't'],
      ['value', 'x'], ['velocity', 'v'], ['target', 't']]) {
      Object.defineProperty(handle, prop, { get: () => spring[key], enumerable: true });
    }
    Object.defineProperty(handle, 'active', { get: () => !!handle.current && !handle.current.ended, enumerable: true });
    Object.defineProperty(handle, 'released', { get: () => handle.dead, enumerable: true });

    return handle;
  };

  return engine;
}

const hasDom = typeof window !== 'undefined' && typeof document !== 'undefined';
const engine = createMotionEngine({
  reduceMotion: hasDom && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
});
engine.lastNow = hasDom ? performance.now() : 0;

const mk = (x, [k, c]) => { const s = S(x, k, c); engine.springs.add(s); return s; };
const tune = (s, k, c) => { s.k = k; s.c = c; };
const after = (sec, fn) => {
  const entry = { at: engine.clock + sec, fn };
  engine.timers.push(entry);
  return entry;
};

function syncFadeVar() {
  if (!hasDom) return;
  document.documentElement.style.setProperty('--fade', (0.19 / engine.timeScale).toFixed(3) + 's');
}
if (hasDom) {
  syncFadeVar();
  const tick = now => {
    const rawDt = Math.min((now - engine.lastNow) / 1000, FRAME_SECONDS);
    engine.lastNow = now;
    if (!engine.paused) engine.advance(rawDt);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

export { clamp, f2, TOKENS, engine, mk, tune, after, syncFadeVar, createMotionEngine };
