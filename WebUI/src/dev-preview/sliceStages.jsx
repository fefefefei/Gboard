import { Profiler, useCallback, useImperativeHandle, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { engine } from '../../modules/motion.js';
import { BaseButton } from '../components/BaseButton.jsx';
import { FocusCard } from '../components/FocusCard.jsx';
import { engineCounts, nextTick } from './hostScenes.js';

const DT = 1 / 60;
const INITIAL_CARDS = [
  { id: 'a', title: '晨间补水与维生素', meta: '每日 07:30 · 空腹温水 300ml' },
  { id: 'b', title: '早间服药', meta: '每日 08:00 · 饭后 15 分钟' },
  { id: 'c', title: '每日写作 30 分钟', meta: '每日 10:00 · 先写草稿不回头改' },
  { id: 'd', title: '晚间服药', meta: '每日 21:00 · 睡前 1 小时' }
];

// 用例统一经调试时钟接管，结束后恢复现场：暂停、慢放与减弱动态效果不跨用例残留。
let savedClock = null;
const pauseClock = () => {
  savedClock ??= { timeScale: engine.timeScale, paused: engine.paused, reduceMotion: engine.reduceMotion };
  engine.setDebugClock({ paused: true, timeScale: 1 });
  engine.setReduceMotion(false);
};
const restoreClock = () => {
  if (!savedClock) return;
  engine.setReduceMotion(savedClock.reduceMotion);
  engine.setDebugClock({ paused: savedClock.paused, timeScale: savedClock.timeScale });
  savedClock = null;
};

const frame = () => { flushSync(() => { engine.advance(DT); }); };
const dispatchPointer = (el, type) => el.dispatchEvent(new PointerEvent(type, { button: 0, bubbles: true, cancelable: true }));
// React 的 onPointerLeave 由 pointerout/over 合成，原生 mountButton 直接监听 pointerleave；两者同时派发。
const leavePointer = el => {
  el.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, cancelable: true, relatedTarget: document.body }));
  el.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true, cancelable: true }));
};
const dispatchKey = (el, type, key) => el.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true }));
const releasePointer = () => window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
const buttonScale = el => {
  const raw = el?.style.getPropertyValue('--button-scale');
  const value = raw ? Number.parseFloat(raw) : 1;
  return Number.isFinite(value) ? value : 1;
};

const seriesContinuity = (series, events) => {
  let maxStep = 0;
  for (let i = 1; i < series.length; i += 1) maxStep = Math.max(maxStep, Math.abs(series[i] - series[i - 1]));
  let maxVelocityJump = 0;
  for (const k of events) {
    if (k < 1 || k + 1 >= series.length) continue;
    const before = (series[k] - series[k - 1]) / DT;
    const after = (series[k + 1] - series[k]) / DT;
    maxVelocityJump = Math.max(maxVelocityJump, Math.abs(after - before));
  }
  return { maxStep: Number(maxStep.toFixed(5)), maxVelocityJump: Number(maxVelocityJump.toFixed(5)) };
};

const readCardSample = (root, id) => {
  const el = root.querySelector(`[data-exp-card][data-card-id="${id}"]`);
  if (!el) return null;
  const style = getComputedStyle(el);
  const matrix = new DOMMatrixReadOnly(style.transform);
  const more = el.querySelector('[data-card-actions]');
  const moreStyle = getComputedStyle(more);
  const moreMatrix = new DOMMatrixReadOnly(moreStyle.transform);
  return {
    y: matrix.m42,
    s: matrix.m11,
    o: Number(style.opacity),
    a: Number(moreStyle.opacity),
    ax: moreMatrix.m41,
    expanded: el.dataset.expExpanded === 'true',
    recessed: el.dataset.expRecessed === 'true',
    exiting: el.dataset.expExiting === 'true',
    inert: Boolean(el.inert)
  };
};

const sampleCards = (root, ids) => {
  const out = {};
  for (const id of ids) {
    const sample = readCardSample(root, id);
    if (sample) out[id] = sample;
  }
  return out;
};

const maxSampleDiff = (a, b, ids, props) => {
  let max = 0;
  for (const id of ids) {
    for (const prop of props) {
      const av = a[id]?.[prop];
      const bv = b[id]?.[prop];
      if (typeof av === 'number' && typeof bv === 'number') max = Math.max(max, Math.abs(av - bv));
    }
  }
  return Number(max.toFixed(5));
};

const focusContinuity = (frames, ids, props, events) => {
  const report = {};
  for (const id of ids) {
    for (const prop of props) {
      const series = frames.map(entry => entry.cards[id]?.[prop]).filter(value => typeof value === 'number');
      report[`${id}.${prop}`] = seriesContinuity(series, events);
    }
  }
  return report;
};

const released = (before, after) => Object.fromEntries(
  Object.keys(before).map(key => [key, before[key] - after[key]]));

function BaseButtonStage({ onResults, ref }) {
  const rootRef = useRef(null);
  const [disabled, setDisabled] = useState(false);
  const [mounted, setMounted] = useState(true);
  const [remountKey, setRemountKey] = useState(0);
  const [results, setResults] = useState(null);
  const [activationCount, setActivationCount] = useState(0);
  const renderCount = useRef(0);
  const activations = useRef(0);
  const runningRef = useRef(false);

  const onRender = useCallback(() => { renderCount.current += 1; }, []);
  const handleActivate = useCallback(() => {
    activations.current += 1;
    if (!runningRef.current) setActivationCount(activations.current);
  }, []);

  const getButton = () => rootRef.current?.querySelector('[data-exp-button]') ?? null;
  const reset = async () => {
    flushSync(() => {
      setDisabled(false);
      setMounted(true);
      setRemountKey(key => key + 1);
    });
    await nextTick();
    renderCount.current = 0;
  };

  const runPressCancel = async () => {
    pauseClock();
    await reset();
    const el = getButton();
    const before = activations.current;
    const series = [buttonScale(el)];
    const events = [];
    dispatchPointer(el, 'pointerdown');
    for (let i = 0; i < 4; i += 1) { frame(); series.push(buttonScale(el)); }
    events.push(series.length - 1);
    leavePointer(el);
    for (let i = 0; i < 120; i += 1) { frame(); series.push(buttonScale(el)); }
    releasePointer();
    const metrics = {
      frames: 124,
      activations: activations.current - before,
      finalScale: Number(series.at(-1).toFixed(5)),
      minScale: Number(Math.min(...series).toFixed(5)),
      maxScale: Number(Math.max(...series).toFixed(5)),
      continuity: seriesContinuity(series, events),
      renders: renderCount.current
    };
    await reset();
    return metrics;
  };

  const runKeyboard = async () => {
    pauseClock();
    await reset();
    const el = getButton();
    const before = activations.current;
    const series = [buttonScale(el)];
    const events = [];
    el.focus();
    dispatchKey(el, 'keydown', ' ');
    for (let i = 0; i < 3; i += 1) { frame(); series.push(buttonScale(el)); }
    events.push(series.length - 1);
    dispatchKey(el, 'keyup', ' ');
    for (let i = 0; i < 40; i += 1) { frame(); series.push(buttonScale(el)); }
    dispatchKey(el, 'keydown', 'Enter');
    for (let i = 0; i < 3; i += 1) { frame(); series.push(buttonScale(el)); }
    events.push(series.length - 1);
    dispatchKey(el, 'keyup', 'Enter');
    for (let i = 0; i < 40; i += 1) { frame(); series.push(buttonScale(el)); }
    dispatchKey(el, 'keydown', ' ');
    for (let i = 0; i < 3; i += 1) { frame(); series.push(buttonScale(el)); }
    events.push(series.length - 1);
    dispatchKey(el, 'keydown', 'Escape');
    for (let i = 0; i < 2; i += 1) { frame(); series.push(buttonScale(el)); }
    let traversedClicks = 0;
    const clickProbe = event => { if (!event.defaultPrevented) traversedClicks += 1; };
    el.addEventListener('click', clickProbe);
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    el.removeEventListener('click', clickProbe);
    for (let i = 0; i < 60; i += 1) { frame(); series.push(buttonScale(el)); }
    const metrics = {
      frames: 148,
      activations: activations.current - before,
      suppressedClicks: traversedClicks,
      finalScale: Number(series.at(-1).toFixed(5)),
      continuity: seriesContinuity(series, events),
      renders: renderCount.current
    };
    await reset();
    return metrics;
  };

  const runDisabled = async () => {
    pauseClock();
    await reset();
    flushSync(() => setDisabled(true));
    await nextTick();
    let el = getButton();
    const before = activations.current;
    const series = [buttonScale(el)];
    dispatchPointer(el, 'pointerdown');
    for (let i = 0; i < 10; i += 1) { frame(); series.push(buttonScale(el)); }
    releasePointer();
    el.focus();
    dispatchKey(el, 'keydown', ' ');
    for (let i = 0; i < 10; i += 1) { frame(); series.push(buttonScale(el)); }
    dispatchKey(el, 'keyup', ' ');
    for (let i = 0; i < 10; i += 1) { frame(); series.push(buttonScale(el)); }
    const disabledActivations = activations.current - before;
    const disabledRange = [Number(Math.min(...series).toFixed(5)), Number(Math.max(...series).toFixed(5))];
    flushSync(() => setDisabled(false));
    await nextTick();
    el = getButton();
    el.focus();
    const events = [];
    dispatchKey(el, 'keydown', ' ');
    for (let i = 0; i < 3; i += 1) { frame(); series.push(buttonScale(el)); }
    events.push(series.length - 1);
    dispatchKey(el, 'keyup', ' ');
    for (let i = 0; i < 60; i += 1) { frame(); series.push(buttonScale(el)); }
    const metrics = {
      frames: 93,
      disabledActivations,
      enabledActivations: activations.current - before - disabledActivations,
      disabledScaleRange: disabledRange,
      finalScale: Number(series.at(-1).toFixed(5)),
      continuity: seriesContinuity(series, events),
      renders: renderCount.current
    };
    await reset();
    return metrics;
  };

  const runInterrupt = async () => {
    pauseClock();
    await reset();
    const el = getButton();
    const before = activations.current;
    const series = [buttonScale(el)];
    const events = [];
    dispatchPointer(el, 'pointerdown');
    for (let i = 0; i < 3; i += 1) { frame(); series.push(buttonScale(el)); }
    events.push(series.length - 1);
    releasePointer();
    for (let i = 0; i < 2; i += 1) { frame(); series.push(buttonScale(el)); }
    events.push(series.length - 1);
    dispatchPointer(el, 'pointerdown');
    for (let i = 0; i < 2; i += 1) { frame(); series.push(buttonScale(el)); }
    events.push(series.length - 1);
    leavePointer(el);
    releasePointer();
    for (let i = 0; i < 2; i += 1) { frame(); series.push(buttonScale(el)); }
    dispatchPointer(el, 'pointerdown');
    for (let i = 0; i < 2; i += 1) { frame(); series.push(buttonScale(el)); }
    events.push(series.length - 1);
    releasePointer();
    for (let i = 0; i < 90; i += 1) { frame(); series.push(buttonScale(el)); }
    const metrics = {
      frames: 99,
      activations: activations.current - before,
      finalScale: Number(series.at(-1).toFixed(5)),
      continuity: seriesContinuity(series, events),
      renders: renderCount.current
    };
    await reset();
    return metrics;
  };

  const runReduced = async () => {
    pauseClock();
    await reset();
    engine.setReduceMotion(true);
    const el = getButton();
    const before = activations.current;
    const series = [buttonScale(el)];
    dispatchPointer(el, 'pointerdown');
    for (let i = 0; i < 30; i += 1) { frame(); series.push(buttonScale(el)); }
    const pressMin = Math.min(...series);
    releasePointer();
    for (let i = 0; i < 60; i += 1) { frame(); series.push(buttonScale(el)); }
    const releaseMax = Math.max(...series.slice(31));
    const metrics = {
      frames: 90,
      activations: activations.current - before,
      pressMin: Number(pressMin.toFixed(5)),
      releaseMax: Number(releaseMax.toFixed(5)),
      finalScale: Number(series.at(-1).toFixed(5)),
      renders: renderCount.current
    };
    await reset();
    return metrics;
  };

  const runCleanup = async () => {
    pauseClock();
    await reset();
    const el = getButton();
    dispatchPointer(el, 'pointerdown');
    frame();
    frame();
    const before = engineCounts(engine);
    flushSync(() => setMounted(false));
    await nextTick();
    const afterUnmount = engineCounts(engine);
    engine.advance(0.2);
    const afterTimers = engineCounts(engine);
    const metrics = { before, afterUnmount, afterTimers, released: released(before, afterTimers) };
    flushSync(() => setMounted(true));
    await nextTick();
    return metrics;
  };

  const runAll = async () => {
    if (runningRef.current) return null;
    runningRef.current = true;
    pauseClock();
    const result = { schema: 'gboard-workbench-base-button/1', component: 'Base Button', startedAt: new Date().toISOString() };
    try {
      result.cases = {
        'press-cancel': await runPressCancel(),
        keyboard: await runKeyboard(),
        disabled: await runDisabled(),
        'interrupt-reversal': await runInterrupt(),
        'reduced-motion': await runReduced(),
        'unmount-cleanup': await runCleanup()
      };
    } finally {
      restoreClock();
      runningRef.current = false;
      setActivationCount(activations.current);
    }
    result.finishedAt = new Date().toISOString();
    setResults(result);
    onResults?.(result);
    await reset();
    return result;
  };

  useImperativeHandle(ref, () => ({ runAll }));

  return (
    <div className="wb-stage" data-wb-stage="base-button" ref={rootRef}>
      <div className="wb-demo wb-demo-button">
        {mounted ? (
          <Profiler id="base-button" onRender={onRender}>
            <BaseButton key={remountKey} label="基础按钮" disabled={disabled} onActivate={handleActivate} />
          </Profiler>
        ) : (
          <span className="wb-muted">组件已卸载</span>
        )}
      </div>
      <div className="wb-row">
        <span className="wb-tag">激活次数 {activationCount}</span>
        <span className="wb-muted">运动期间 React 提交次数见结果 renders</span>
      </div>
      {results ? <pre className="wb-results" data-wb-results="">{JSON.stringify(results, null, 2)}</pre> : null}
    </div>
  );
}

function FocusCardStage({ onResults, ref }) {
  const rootRef = useRef(null);
  const [cards, setCards] = useState(INITIAL_CARDS);
  const [exitingIds, setExitingIds] = useState([]);
  const [mounted, setMounted] = useState(true);
  const [remountKey, setRemountKey] = useState(0);
  const [results, setResults] = useState(null);
  const [actionCount, setActionCount] = useState(0);
  const renderCount = useRef(0);
  const actions = useRef(0);
  const exits = useRef([]);
  const runningRef = useRef(false);

  const onRender = useCallback(() => { renderCount.current += 1; }, []);
  const handleAction = useCallback(() => {
    actions.current += 1;
    if (!runningRef.current) setActionCount(actions.current);
  }, []);
  const handleExitSettled = useCallback(ids => {
    exits.current.push({ ids });
    setCards(previous => previous.filter(card => !ids.includes(card.id)));
    setExitingIds([]);
  }, []);

  const reset = async () => {
    exits.current = [];
    flushSync(() => {
      setCards(INITIAL_CARDS);
      setExitingIds([]);
      setMounted(true);
      setRemountKey(key => key + 1);
    });
    await nextTick();
    renderCount.current = 0;
  };

  const clickHead = async id => {
    const head = rootRef.current.querySelector(`[data-exp-card][data-card-id="${id}"] [data-card-head]`);
    if (!head) throw new Error(`missing card ${id}`);
    head.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await nextTick();
  };
  const sample = ids => sampleCards(rootRef.current, ids);
  const recorder = ids => {
    const frames = [];
    return { frames, record() { frames.push({ frame: frames.length, cards: sample(ids) }); } };
  };
  const finalOf = ids => Object.fromEntries(ids.map(id => [id, readCardSample(rootRef.current, id)]));

  const runCrossSwitch = async () => {
    pauseClock();
    await reset();
    const ids = ['a', 'b', 'c', 'd'];
    const rec = recorder(ids);
    rec.record();
    const events = [];
    await clickHead('a');
    for (let i = 0; i < 50; i += 1) { frame(); rec.record(); }
    events.push(rec.frames.length - 1);
    const beforeSwitch = sample(ids);
    await clickHead('b');
    const eventPositionJump = maxSampleDiff(beforeSwitch, sample(ids), ids, ['y', 's', 'o', 'a']);
    for (let i = 0; i < 90; i += 1) { frame(); rec.record(); }
    const metrics = {
      frames: 140,
      renders: renderCount.current,
      eventPositionJump,
      continuity: focusContinuity(rec.frames, ids, ['s', 'o', 'a'], events),
      final: finalOf(ids)
    };
    await reset();
    return metrics;
  };

  const runInterrupt = async () => {
    pauseClock();
    await reset();
    const ids = ['a', 'b', 'c', 'd'];
    const rec = recorder(ids);
    rec.record();
    const events = [];
    const jumps = [];
    await clickHead('a');
    for (let i = 0; i < 4; i += 1) { frame(); rec.record(); }
    events.push(rec.frames.length - 1);
    let before = sample(ids);
    await clickHead('b');
    jumps.push(maxSampleDiff(before, sample(ids), ids, ['y', 's', 'o', 'a']));
    for (let i = 0; i < 2; i += 1) { frame(); rec.record(); }
    events.push(rec.frames.length - 1);
    before = sample(ids);
    await clickHead('a');
    jumps.push(maxSampleDiff(before, sample(ids), ids, ['y', 's', 'o', 'a']));
    for (let i = 0; i < 2; i += 1) { frame(); rec.record(); }
    events.push(rec.frames.length - 1);
    before = sample(ids);
    await clickHead('a');
    jumps.push(maxSampleDiff(before, sample(ids), ids, ['y', 's', 'o', 'a']));
    for (let i = 0; i < 3; i += 1) { frame(); rec.record(); }
    events.push(rec.frames.length - 1);
    before = sample(ids);
    await clickHead('a');
    jumps.push(maxSampleDiff(before, sample(ids), ids, ['y', 's', 'o', 'a']));
    for (let i = 0; i < 120; i += 1) { frame(); rec.record(); }
    const metrics = {
      frames: 131,
      renders: renderCount.current,
      eventPositionJump: Math.max(...jumps),
      continuity: focusContinuity(rec.frames, ids, ['s', 'o', 'a'], events),
      final: finalOf(ids)
    };
    await reset();
    return metrics;
  };

  const runExit = async () => {
    pauseClock();
    await reset();
    exits.current = [];
    const ids = ['a', 'b', 'c', 'd'];
    const rec = recorder(ids);
    rec.record();
    const events = [];
    await clickHead('a');
    for (let i = 0; i < 50; i += 1) { frame(); rec.record(); }
    events.push(rec.frames.length - 1);
    const beforeExit = sample(ids);
    flushSync(() => setExitingIds(['b']));
    await nextTick();
    const exitPositionJump = maxSampleDiff(beforeExit, sample(ids), ids, ['y', 's', 'o', 'a']);
    let retainedFrames = 0;
    let commitFrame = 0;
    let exitingPresentBeforeCommit = false;
    for (let i = 0; i < 180; i += 1) {
      frame();
      rec.record();
      if (exits.current.length) {
        commitFrame = i + 1;
        break;
      }
      const b = readCardSample(rootRef.current, 'b');
      if (b) {
        retainedFrames += 1;
        if (b.exiting && b.inert) exitingPresentBeforeCommit = true;
      }
    }
    const cardsAfterCommit = [...rootRef.current.querySelectorAll('[data-exp-card]')].map(el => el.dataset.cardId);
    for (let i = 0; i < 10; i += 1) { frame(); rec.record(); }
    const metrics = {
      frames: 60 + commitFrame + 10,
      renders: renderCount.current,
      exitCommitFrame: commitFrame,
      retainedFrames,
      exitingPresentBeforeCommit,
      exitPositionJump,
      exitEvents: exits.current.length,
      cardsAfterCommit,
      continuity: focusContinuity(rec.frames, ids, ['y', 's', 'o', 'a'], events),
      final: finalOf(['a', 'c', 'd'])
    };
    await reset();
    return metrics;
  };

  const runRefresh = async () => {
    pauseClock();
    await reset();
    const ids = ['a', 'b', 'c', 'd'];
    const rec = recorder(ids);
    rec.record();
    const events = [];
    await clickHead('a');
    for (let i = 0; i < 8; i += 1) { frame(); rec.record(); }
    events.push(rec.frames.length - 1);
    const beforeRefresh = sample(ids);
    const nextCards = [
      ...INITIAL_CARDS.map(card => ({ ...card, title: `${card.title} · 已刷新`, meta: `${card.meta} · 更新` })),
      { id: 'e', title: '预约牙科复查', meta: '12-03 10:00 · 确认周六上午号源' }
    ];
    flushSync(() => setCards(nextCards));
    await nextTick();
    const refreshPositionJump = maxSampleDiff(beforeRefresh, sample(ids), ids, ['y', 's', 'o', 'a']);
    const newCard = readCardSample(rootRef.current, 'e');
    for (let i = 0; i < 90; i += 1) { frame(); rec.record(); }
    const metrics = {
      frames: 98,
      renders: renderCount.current,
      eventPositionJump: refreshPositionJump,
      focusedPreserved: rootRef.current.querySelector('[data-focus-deck]')?.dataset.focusedId === 'a',
      newCard: newCard ? { y: newCard.y, s: newCard.s, o: newCard.o } : null,
      continuity: focusContinuity(rec.frames, ids, ['s', 'o', 'a'], events),
      final: finalOf(ids)
    };
    await reset();
    return metrics;
  };

  const runReduced = async () => {
    pauseClock();
    await reset();
    engine.setReduceMotion(true);
    const ids = ['a', 'b', 'c', 'd'];
    const rec = recorder(ids);
    rec.record();
    await clickHead('a');
    for (let i = 0; i < 60; i += 1) { frame(); rec.record(); }
    const maxFocusedScale = Math.max(...rec.frames.map(entry => entry.cards.a?.s ?? 0));
    const minRecessedOpacity = Math.min(...rec.frames.map(entry => entry.cards.b?.o ?? 1));
    await clickHead('b');
    for (let i = 0; i < 60; i += 1) { frame(); rec.record(); }
    const final = finalOf(ids);
    const metrics = {
      frames: 120,
      renders: renderCount.current,
      maxFocusedScale: Number(maxFocusedScale.toFixed(5)),
      minRecessedOpacity: Number(minRecessedOpacity.toFixed(5)),
      final: Object.fromEntries(ids.map(id => [id, { s: final[id]?.s, o: final[id]?.o, a: final[id]?.a }]))
    };
    await reset();
    return metrics;
  };

  const runCleanup = async () => {
    pauseClock();
    await reset();
    await clickHead('a');
    frame();
    frame();
    const before = engineCounts(engine);
    flushSync(() => setMounted(false));
    await nextTick();
    const afterUnmount = engineCounts(engine);
    engine.advance(0.2);
    const afterTimers = engineCounts(engine);
    const metrics = { before, afterUnmount, afterTimers, released: released(before, afterTimers) };
    flushSync(() => setMounted(true));
    await nextTick();
    return metrics;
  };

  const runAll = async () => {
    if (runningRef.current) return null;
    runningRef.current = true;
    pauseClock();
    const result = { schema: 'gboard-workbench-focus-card/1', component: 'Focus Card', startedAt: new Date().toISOString() };
    try {
      result.cases = {
        'cross-card-switch': await runCrossSwitch(),
        'interrupt-reversal': await runInterrupt(),
        'exit-retention-backfill': await runExit(),
        refresh: await runRefresh(),
        'reduced-motion': await runReduced(),
        'unmount-cleanup': await runCleanup()
      };
    } finally {
      restoreClock();
      runningRef.current = false;
      setActionCount(actions.current);
    }
    result.finishedAt = new Date().toISOString();
    setResults(result);
    onResults?.(result);
    await reset();
    return result;
  };

  useImperativeHandle(ref, () => ({ runAll }));

  return (
    <div className="wb-stage" data-wb-stage="focus-card" ref={rootRef}>
      <div className="wb-demo">
        {mounted ? (
          <Profiler id="focus-card" onRender={onRender}>
            <FocusCard
              key={remountKey}
              cards={cards}
              exitingIds={exitingIds}
              onExitSettled={handleExitSettled}
              onAction={handleAction}
            />
          </Profiler>
        ) : (
          <span className="wb-muted">组件已卸载</span>
        )}
      </div>
      <div className="wb-row">
        <span className="wb-tag">动作次数 {actionCount}</span>
      </div>
      {results ? <pre className="wb-results" data-wb-results="">{JSON.stringify(results, null, 2)}</pre> : null}
    </div>
  );
}

// 清单 source:react 的词条在此登记舞台；registry.json 与 REACT_STAGES 的键由组件测试钉住一致。
const REACT_STAGES = { 'base-button': BaseButtonStage, 'focus-card': FocusCardStage };

export { BaseButtonStage, FocusCardStage, pauseClock, restoreClock, REACT_STAGES };
