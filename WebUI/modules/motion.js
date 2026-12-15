
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const f2 = n => n.toFixed(2);
const S = (x, k = 400, c = 30) => ({ x, v: 0, t: x, k, c });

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
  dockOpenW:      [340, 21],
  dockClose:      [340, 21],
  dockStripClose: [720, 53.7],
  dockPop:        [520, 16],
  gooOut:         [300, 18],
  gooIn:          [520, 34],
  selectOpen:     [360, 24],
  genieDuration:  0.42
};

const engine = {
  timeScale: 1.0,
  clock: 0,
  reduceMotion: window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  activeToken: 'idle',
  springs: new Set(),
  timers: [],
  frameHooks: new Set(),
  lastNow: performance.now()
};

const mk = (x, [k, c]) => { const s = S(x, k, c); engine.springs.add(s); return s; };
const tune = (s, k, c) => { s.k = k; s.c = c; };
const after = (sec, fn) => {
  const entry = { at: engine.clock + sec, fn };
  engine.timers.push(entry);
  return entry;
};

function syncFadeVar() {
  document.documentElement.style.setProperty('--fade', (0.19 / engine.timeScale).toFixed(3) + 's');
}
syncFadeVar();

function stepSpring(s, dt) {
  const effC = engine.reduceMotion ? 2 * Math.sqrt(s.k) : s.c;
  const a = -s.k * (s.x - s.t) - effC * s.v;
  s.v += a * dt;
  s.x += s.v * dt;
}

function tick(now) {
  const rawDt = Math.min((now - engine.lastNow) / 1000, 1 / 30);
  engine.lastNow = now;
  const dt = Math.max(rawDt, 0.0001) * engine.timeScale;
  engine.clock += dt;

  for (let i = engine.timers.length - 1; i >= 0; i--) {
    if (engine.clock >= engine.timers[i].at) {
      const fn = engine.timers[i].fn;
      engine.timers.splice(i, 1);
      fn();
    }
  }
  const sub = 4;
  const step = dt / sub;
  for (let i = 0; i < sub; i++) engine.springs.forEach(s => stepSpring(s, step));
  engine.frameHooks.forEach(fn => fn(dt));
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

export { clamp, f2, TOKENS, engine, mk, tune, after, syncFadeVar };
