import { Profiler, useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import '../../styles/tokens.generated.css';
import '../../styles/tokens.css';
import './workbench.css';
import { engine } from '../../modules/motion.js';
import { WORKBENCH_TERMS } from './registry.js';
import { BaseButtonHook } from '../components/BaseButtonHook.jsx';
import { BaseButtonState } from '../components/BaseButtonState.jsx';
import { FocusCardHook } from '../components/FocusCardHook.jsx';
import { FocusCardState } from '../components/FocusCardState.jsx';
import { BaseButtonHook as LayeredBaseButtonHook } from '../layers/base/BaseButton/BaseButtonHook.jsx';
import { BaseButtonState as LayeredBaseButtonState } from '../layers/base/BaseButton/BaseButtonState.jsx';
import { FocusCardHook as LayeredFocusCardHook } from '../layers/domain/FocusCard/FocusCardHook.jsx';
import { FocusCardState as LayeredFocusCardState } from '../layers/domain/FocusCard/FocusCardState.jsx';

const DT = 1 / 60;
const ENGINE_BASELINE = { handles: 0, springs: 0, timers: 0, frameHooks: 0 };
const INITIAL_CARDS = [
  { id: 'a', title: '晨间补水与维生素', meta: '每日 07:30 · 空腹温水 300ml' },
  { id: 'b', title: '早间服药', meta: '每日 08:00 · 饭后 15 分钟' },
  { id: 'c', title: '每日写作 30 分钟', meta: '每日 10:00 · 先写草稿不回头改' },
  { id: 'd', title: '晚间服药', meta: '每日 21:00 · 睡前 1 小时' }
];

const engineCounts = () => ({
  handles: engine.handles.size,
  springs: engine.springs.size,
  timers: engine.timers.length,
  frameHooks: engine.frameHooks.size
});

const nextTick = () => new Promise(resolve => setTimeout(resolve, 0));
const pauseClock = () => {
  engine.setDebugClock({ paused: true, timeScale: 1 });
  engine.setReduceMotion(false);
};
const resumeClock = () => {
  engine.setDebugClock({ paused: false, timeScale: 1 });
  engine.setReduceMotion(false);
};
const frame = () => { flushSync(() => { engine.advance(DT); }); };
const dispatchPointer = (el, type) => el.dispatchEvent(new PointerEvent(type, { button: 0, bubbles: true, cancelable: true }));
// React 的 onPointerLeave 由 pointerout/over 合成，原生 mountButton 直接监听 pointerleave；
// 同时派发两者让两套实现走同一真实事件语义（实际浏览器用户移出指针时两者都会触发）。
const leavePointer = el => {
  el.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, cancelable: true, relatedTarget: document.body }));
  el.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true, cancelable: true }));
};
const dispatchKey = (el, type, key) => el.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true }));
const clickEl = el => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

const buttonScale = el => {
  const raw = el?.style.getPropertyValue('--button-scale');
  const value = raw ? Number.parseFloat(raw) : 1;
  return Number.isFinite(value) ? value : 1;
};

const readCardSample = id => {
  const el = document.querySelector(`[data-demo="focus-card"] [data-exp-card][data-card-id="${id}"]`);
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
    inert: Boolean(el.inert),
    actionsPointer: moreStyle.pointerEvents
  };
};

const sampleCards = ids => {
  const out = {};
  for (const id of ids) {
    const sample = readCardSample(id);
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

const createFocusRecorder = ids => {
  const frames = [];
  return {
    frames,
    record() { frames.push({ frame: frames.length, cards: sampleCards(ids) }); }
  };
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

const demoFlagAtLoad = (() => {
  const params = new URLSearchParams(location.search);
  const demo = params.get('demo');
  return {
    demo: demo === 'base-button' || demo === 'focus-card' ? demo : 'all',
    scheme: params.get('scheme') === 'layered' ? 'layered' : 'flat',
    baseVariant: params.get('baseVariant') === 'state' ? 'state' : 'hook',
    focusVariant: params.get('focusVariant') === 'state' ? 'state' : 'hook'
  };
})();

function Workbench() {
  const showBase = demoFlagAtLoad.demo !== 'focus-card';
  const showFocus = demoFlagAtLoad.demo !== 'base-button';
  const [scheme, setScheme] = useState(demoFlagAtLoad.scheme);
  const [baseVariant, setBaseVariant] = useState(demoFlagAtLoad.baseVariant);
  const [focusVariant, setFocusVariant] = useState(demoFlagAtLoad.focusVariant);
  const [baseDisabled, setBaseDisabled] = useState(false);
  const [baseMounted, setBaseMounted] = useState(true);
  const [baseKey, setBaseKey] = useState(0);
  const [focusCards, setFocusCards] = useState(INITIAL_CARDS);
  const [focusExiting, setFocusExiting] = useState([]);
  const [focusMounted, setFocusMounted] = useState(true);
  const [focusKey, setFocusKey] = useState(0);
  const [results, setResults] = useState(null);
  const [running, setRunning] = useState(false);
  const [baseActivationCount, setBaseActivationCount] = useState(0);
  const [focusActionCount, setFocusActionCount] = useState(0);

  const renderCountsRef = useRef({ base: 0, focus: 0 });
  const activationRef = useRef(0);
  const actionRef = useRef(0);
  const exitEventsRef = useRef([]);
  const resultsRef = useRef(null);
  const runningRef = useRef(false);

  const onBaseRender = useCallback(() => { renderCountsRef.current.base += 1; }, []);
  const onFocusRender = useCallback(() => { renderCountsRef.current.focus += 1; }, []);

  useEffect(() => {
    window.__gbEngineBaseline = ENGINE_BASELINE;
    return () => { window.__gbExperiment = undefined; };
  }, []);

  // 交互计数用于页面展示：用例运行期间只累计到 ref，避免 state 更新影响 Profiler 渲染计数。
  const handleBaseActivate = useCallback(() => {
    activationRef.current += 1;
    if (!runningRef.current) setBaseActivationCount(activationRef.current);
  }, []);
  const handleFocusAction = useCallback(() => {
    actionRef.current += 1;
    if (!runningRef.current) setFocusActionCount(actionRef.current);
  }, []);
  const handleExitSettled = useCallback(ids => {
    exitEventsRef.current.push({ ids, frame: exitEventsRef.current.length });
    setFocusCards(previous => previous.filter(card => !ids.includes(card.id)));
    setFocusExiting([]);
  }, []);

  const BaseComponent = scheme === 'flat'
    ? (baseVariant === 'hook' ? BaseButtonHook : BaseButtonState)
    : (baseVariant === 'hook' ? LayeredBaseButtonHook : LayeredBaseButtonState);
  const FocusComponent = scheme === 'flat'
    ? (focusVariant === 'hook' ? FocusCardHook : FocusCardState)
    : (focusVariant === 'hook' ? LayeredFocusCardHook : LayeredFocusCardState);

  const getBaseEl = () => document.querySelector('[data-demo="base-button"] [data-exp-button]');
  const getDeckFocused = () => document.querySelector('[data-demo="focus-card"] [data-focus-deck]')?.dataset.focusedId ?? '';

  const resetBaseDemo = async () => {
    if (!showBase) return;
    flushSync(() => {
      setBaseDisabled(false);
      setBaseMounted(true);
      setBaseKey(key => key + 1);
    });
    await nextTick();
    renderCountsRef.current.base = 0;
  };

  const resetFocusDemo = async () => {
    if (!showFocus) return;
    exitEventsRef.current = [];
    flushSync(() => {
      setFocusCards(INITIAL_CARDS);
      setFocusExiting([]);
      setFocusMounted(true);
      setFocusKey(key => key + 1);
    });
    await nextTick();
    renderCountsRef.current.focus = 0;
  };

  const clickCardHead = async id => {
    const card = document.querySelector(`[data-demo="focus-card"] [data-exp-card][data-card-id="${id}"]`);
    if (!card) throw new Error(`missing card ${id}`);
    card.querySelector('[data-card-head]').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await nextTick();
  };

  const runBasePressCancel = async () => {
    pauseClock();
    await resetBaseDemo();
    const el = getBaseEl();
    const acts = activationRef.current;
    const series = [buttonScale(el)];
    const events = [];
    dispatchPointer(el, 'pointerdown');
    for (let i = 0; i < 4; i += 1) { frame(); series.push(buttonScale(el)); }
    events.push(series.length - 1);
    leavePointer(el);
    for (let i = 0; i < 120; i += 1) { frame(); series.push(buttonScale(el)); }
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    const metrics = {
      frames: 124,
      activations: activationRef.current - acts,
      finalScale: Number(series.at(-1).toFixed(5)),
      minScale: Number(Math.min(...series).toFixed(5)),
      maxScale: Number(Math.max(...series).toFixed(5)),
      continuity: seriesContinuity(series, events),
      renders: renderCountsRef.current.base
    };
    await resetBaseDemo();
    return metrics;
  };

  const runBaseKeyboard = async () => {
    pauseClock();
    await resetBaseDemo();
    const el = getBaseEl();
    const acts = activationRef.current;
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
    clickEl(el);
    el.removeEventListener('click', clickProbe);
    for (let i = 0; i < 60; i += 1) { frame(); series.push(buttonScale(el)); }
    const metrics = {
      frames: 148,
      activations: activationRef.current - acts,
      suppressedClicks: traversedClicks,
      finalScale: Number(series.at(-1).toFixed(5)),
      continuity: seriesContinuity(series, events),
      renders: renderCountsRef.current.base
    };
    await resetBaseDemo();
    return metrics;
  };

  const runBaseDisabled = async () => {
    pauseClock();
    await resetBaseDemo();
    flushSync(() => setBaseDisabled(true));
    await nextTick();
    let el = getBaseEl();
    const acts = activationRef.current;
    const series = [buttonScale(el)];
    dispatchPointer(el, 'pointerdown');
    for (let i = 0; i < 10; i += 1) { frame(); series.push(buttonScale(el)); }
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    el.focus();
    dispatchKey(el, 'keydown', ' ');
    for (let i = 0; i < 10; i += 1) { frame(); series.push(buttonScale(el)); }
    dispatchKey(el, 'keyup', ' ');
    for (let i = 0; i < 10; i += 1) { frame(); series.push(buttonScale(el)); }
    const disabledActivations = activationRef.current - acts;
    const disabledRange = [Number(Math.min(...series).toFixed(5)), Number(Math.max(...series).toFixed(5))];
    flushSync(() => setBaseDisabled(false));
    await nextTick();
    el = getBaseEl();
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
      enabledActivations: activationRef.current - acts - disabledActivations,
      disabledScaleRange: disabledRange,
      finalScale: Number(series.at(-1).toFixed(5)),
      continuity: seriesContinuity(series, events),
      renders: renderCountsRef.current.base
    };
    await resetBaseDemo();
    return metrics;
  };

  const runBaseInterrupt = async () => {
    pauseClock();
    await resetBaseDemo();
    const el = getBaseEl();
    const acts = activationRef.current;
    const series = [buttonScale(el)];
    const events = [];
    dispatchPointer(el, 'pointerdown');
    for (let i = 0; i < 3; i += 1) { frame(); series.push(buttonScale(el)); }
    events.push(series.length - 1);
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    for (let i = 0; i < 2; i += 1) { frame(); series.push(buttonScale(el)); }
    events.push(series.length - 1);
    dispatchPointer(el, 'pointerdown');
    for (let i = 0; i < 2; i += 1) { frame(); series.push(buttonScale(el)); }
    events.push(series.length - 1);
    leavePointer(el);
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    for (let i = 0; i < 2; i += 1) { frame(); series.push(buttonScale(el)); }
    dispatchPointer(el, 'pointerdown');
    for (let i = 0; i < 2; i += 1) { frame(); series.push(buttonScale(el)); }
    events.push(series.length - 1);
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    for (let i = 0; i < 90; i += 1) { frame(); series.push(buttonScale(el)); }
    const metrics = {
      frames: 99,
      activations: activationRef.current - acts,
      finalScale: Number(series.at(-1).toFixed(5)),
      continuity: seriesContinuity(series, events),
      renders: renderCountsRef.current.base
    };
    await resetBaseDemo();
    return metrics;
  };

  const runBaseReduced = async () => {
    pauseClock();
    await resetBaseDemo();
    engine.setReduceMotion(true);
    const el = getBaseEl();
    const acts = activationRef.current;
    const series = [buttonScale(el)];
    dispatchPointer(el, 'pointerdown');
    for (let i = 0; i < 30; i += 1) { frame(); series.push(buttonScale(el)); }
    const pressMin = Math.min(...series);
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    for (let i = 0; i < 60; i += 1) { frame(); series.push(buttonScale(el)); }
    const releaseMax = Math.max(...series.slice(31));
    const metrics = {
      frames: 90,
      activations: activationRef.current - acts,
      pressMin: Number(pressMin.toFixed(5)),
      releaseMax: Number(releaseMax.toFixed(5)),
      finalScale: Number(series.at(-1).toFixed(5)),
      renders: renderCountsRef.current.base
    };
    engine.setReduceMotion(false);
    await resetBaseDemo();
    return metrics;
  };

  const runBaseCleanup = async () => {
    pauseClock();
    await resetBaseDemo();
    const el = getBaseEl();
    dispatchPointer(el, 'pointerdown');
    frame();
    frame();
    const before = engineCounts();
    flushSync(() => setBaseMounted(false));
    await nextTick();
    const afterUnmount = engineCounts();
    engine.advance(0.2);
    const afterTimers = engineCounts();
    const metrics = {
      before,
      afterUnmount,
      afterTimers,
      baselineInitial: ENGINE_BASELINE,
      isolated: showBase && !showFocus
    };
    flushSync(() => setBaseMounted(true));
    await nextTick();
    return metrics;
  };

  const runFocusCrossSwitch = async () => {
    pauseClock();
    await resetFocusDemo();
    const ids = ['a', 'b', 'c', 'd'];
    const rec = createFocusRecorder(ids);
    rec.record();
    const events = [];
    await clickCardHead('a');
    for (let i = 0; i < 50; i += 1) { frame(); rec.record(); }
    events.push(rec.frames.length - 1);
    const beforeSwitch = sampleCards(ids);
    await clickCardHead('b');
    const afterSwitch = sampleCards(ids);
    const eventPositionJump = maxSampleDiff(beforeSwitch, afterSwitch, ids, ['y', 's', 'o', 'a']);
    for (let i = 0; i < 90; i += 1) { frame(); rec.record(); }
    const final = sampleCards(ids);
    const metrics = {
      frames: 140,
      renders: renderCountsRef.current.focus,
      eventPositionJump,
      continuity: focusContinuity(rec.frames, ids, ['s', 'o', 'a'], events),
      final: Object.fromEntries(ids.map(id => [id, final[id]]))
    };
    await resetFocusDemo();
    return metrics;
  };

  const runFocusInterrupt = async () => {
    pauseClock();
    await resetFocusDemo();
    const ids = ['a', 'b', 'c', 'd'];
    const rec = createFocusRecorder(ids);
    rec.record();
    const events = [];
    const jumps = [];
    await clickCardHead('a');
    for (let i = 0; i < 4; i += 1) { frame(); rec.record(); }
    events.push(rec.frames.length - 1);
    let before = sampleCards(ids);
    await clickCardHead('b');
    jumps.push(maxSampleDiff(before, sampleCards(ids), ids, ['y', 's', 'o', 'a']));
    for (let i = 0; i < 2; i += 1) { frame(); rec.record(); }
    events.push(rec.frames.length - 1);
    before = sampleCards(ids);
    await clickCardHead('a');
    jumps.push(maxSampleDiff(before, sampleCards(ids), ids, ['y', 's', 'o', 'a']));
    for (let i = 0; i < 2; i += 1) { frame(); rec.record(); }
    events.push(rec.frames.length - 1);
    before = sampleCards(ids);
    await clickCardHead('a');
    jumps.push(maxSampleDiff(before, sampleCards(ids), ids, ['y', 's', 'o', 'a']));
    for (let i = 0; i < 3; i += 1) { frame(); rec.record(); }
    events.push(rec.frames.length - 1);
    before = sampleCards(ids);
    await clickCardHead('a');
    jumps.push(maxSampleDiff(before, sampleCards(ids), ids, ['y', 's', 'o', 'a']));
    for (let i = 0; i < 120; i += 1) { frame(); rec.record(); }
    const final = sampleCards(ids);
    const metrics = {
      frames: 131,
      renders: renderCountsRef.current.focus,
      eventPositionJump: Math.max(...jumps),
      continuity: focusContinuity(rec.frames, ids, ['s', 'o', 'a'], events),
      final: Object.fromEntries(ids.map(id => [id, final[id]]))
    };
    await resetFocusDemo();
    return metrics;
  };

  const runFocusExit = async () => {
    pauseClock();
    await resetFocusDemo();
    exitEventsRef.current = [];
    const ids = ['a', 'b', 'c', 'd'];
    const rec = createFocusRecorder(ids);
    rec.record();
    const events = [];
    await clickCardHead('a');
    for (let i = 0; i < 50; i += 1) { frame(); rec.record(); }
    events.push(rec.frames.length - 1);
    const beforeExit = sampleCards(ids);
    flushSync(() => setFocusExiting(['b']));
    await nextTick();
    const afterExit = sampleCards(ids);
    const exitPositionJump = maxSampleDiff(beforeExit, afterExit, ids, ['y', 's', 'o', 'a']);
    let retainedFrames = 0;
    let commitFrame = 0;
    let exitingPresentBeforeCommit = false;
    for (let i = 0; i < 180; i += 1) {
      frame();
      rec.record();
      if (exitEventsRef.current.length) {
        commitFrame = i + 1;
        break;
      }
      const b = readCardSample('b');
      if (b) {
        retainedFrames += 1;
        if (b.exiting && b.inert) exitingPresentBeforeCommit = true;
      }
    }
    const afterCommitIds = [...document.querySelectorAll('[data-demo="focus-card"] [data-exp-card]')].map(el => el.dataset.cardId);
    for (let i = 0; i < 10; i += 1) { frame(); rec.record(); }
    const final = sampleCards(['a', 'c', 'd']);
    const metrics = {
      frames: 60 + commitFrame + 10,
      renders: renderCountsRef.current.focus,
      exitCommitFrame: commitFrame,
      retainedFrames,
      exitingPresentBeforeCommit,
      exitPositionJump,
      exitEvents: exitEventsRef.current.length,
      cardsAfterCommit: afterCommitIds,
      continuity: focusContinuity(rec.frames, ids, ['y', 's', 'o', 'a'], events),
      final: Object.fromEntries(['a', 'c', 'd'].map(id => [id, final[id]]))
    };
    await resetFocusDemo();
    return metrics;
  };

  const runFocusRefresh = async () => {
    pauseClock();
    await resetFocusDemo();
    const ids = ['a', 'b', 'c', 'd'];
    const rec = createFocusRecorder(ids);
    rec.record();
    const events = [];
    await clickCardHead('a');
    for (let i = 0; i < 8; i += 1) { frame(); rec.record(); }
    events.push(rec.frames.length - 1);
    const beforeRefresh = sampleCards(ids);
    const nextCards = [
      ...INITIAL_CARDS.map(card => ({ ...card, title: `${card.title} · 已刷新`, meta: `${card.meta} · 更新` })),
      { id: 'e', title: '预约牙科复查', meta: '12-03 10:00 · 确认周六上午号源' }
    ];
    flushSync(() => setFocusCards(nextCards));
    await nextTick();
    const afterRefresh = sampleCards(ids);
    const refreshPositionJump = maxSampleDiff(beforeRefresh, afterRefresh, ids, ['y', 's', 'o', 'a']);
    const newCard = readCardSample('e');
    for (let i = 0; i < 90; i += 1) { frame(); rec.record(); }
    const final = sampleCards(['a', 'b', 'c', 'd', 'e']);
    const metrics = {
      frames: 98,
      renders: renderCountsRef.current.focus,
      eventPositionJump: refreshPositionJump,
      focusedPreserved: getDeckFocused() === 'a',
      newCard: newCard ? { y: newCard.y, s: newCard.s, o: newCard.o } : null,
      continuity: focusContinuity(rec.frames, ids, ['s', 'o', 'a'], events),
      final: Object.fromEntries(['a', 'b', 'c', 'd'].map(id => [id, final[id]]))
    };
    await resetFocusDemo();
    return metrics;
  };

  const runFocusReduced = async () => {
    pauseClock();
    await resetFocusDemo();
    engine.setReduceMotion(true);
    const ids = ['a', 'b', 'c', 'd'];
    const rec = createFocusRecorder(ids);
    rec.record();
    await clickCardHead('a');
    for (let i = 0; i < 60; i += 1) { frame(); rec.record(); }
    const maxFocusedScale = Math.max(...rec.frames.map(entry => entry.cards.a?.s ?? 0));
    const minRecessedOpacity = Math.min(...rec.frames.map(entry => entry.cards.b?.o ?? 1));
    await clickCardHead('b');
    for (let i = 0; i < 60; i += 1) { frame(); rec.record(); }
    const final = sampleCards(ids);
    engine.setReduceMotion(false);
    const metrics = {
      frames: 120,
      renders: renderCountsRef.current.focus,
      maxFocusedScale: Number(maxFocusedScale.toFixed(5)),
      minRecessedOpacity: Number(minRecessedOpacity.toFixed(5)),
      final: Object.fromEntries(ids.map(id => [id, { s: final[id]?.s, o: final[id]?.o, a: final[id]?.a }]))
    };
    await resetFocusDemo();
    return metrics;
  };

  const runFocusCleanup = async () => {
    pauseClock();
    await resetFocusDemo();
    await clickCardHead('a');
    frame();
    frame();
    const before = engineCounts();
    flushSync(() => setFocusMounted(false));
    await nextTick();
    const afterUnmount = engineCounts();
    engine.advance(0.2);
    const afterTimers = engineCounts();
    const metrics = {
      before,
      afterUnmount,
      afterTimers,
      baselineInitial: ENGINE_BASELINE,
      isolated: showFocus && !showBase
    };
    flushSync(() => setFocusMounted(true));
    await nextTick();
    return metrics;
  };

  const runAll = async () => {
    if (runningRef.current) return null;
    runningRef.current = true;
    setRunning(true);
    pauseClock();
    const result = {
      schema: 'gboard-workbench-experiment/1',
      startedAt: new Date().toISOString(),
      demo: demoFlagAtLoad.demo,
      scheme,
      baseVariant,
      focusVariant,
      engineBaseline: ENGINE_BASELINE
    };
    try {
      if (showBase) {
        result.base = {
          'press-cancel': await runBasePressCancel(),
          keyboard: await runBaseKeyboard(),
          disabled: await runBaseDisabled(),
          'interrupt-reversal': await runBaseInterrupt(),
          'reduced-motion': await runBaseReduced(),
          'unmount-cleanup': await runBaseCleanup()
        };
      }
      if (showFocus) {
        result.focus = {
          'cross-card-switch': await runFocusCrossSwitch(),
          'interrupt-reversal': await runFocusInterrupt(),
          'exit-retention-backfill': await runFocusExit(),
          refresh: await runFocusRefresh(),
          'reduced-motion': await runFocusReduced(),
          'unmount-cleanup': await runFocusCleanup()
        };
      }
    } finally {
      resumeClock();
      runningRef.current = false;
      setRunning(false);
      setBaseActivationCount(activationRef.current);
      setFocusActionCount(actionRef.current);
    }
    result.finishedAt = new Date().toISOString();
    resultsRef.current = result;
    window.__gbExperiment = result;
    setResults(result);
    await resetBaseDemo();
    await resetFocusDemo();
    return result;
  };

  const grouped = {};
  for (const entry of WORKBENCH_TERMS) {
    if (!grouped[entry.section]) grouped[entry.section] = [];
    grouped[entry.section].push(entry);
  }

  return (
    <div className="wb" data-workbench="">
      <header className="wb-header">
        <h1>Gboard Component Workbench</h1>
        <span className="wb-subtitle">垂直切片实验 · Base Button / Focus Card</span>
        <nav className="wb-nav">
          <a className="wb-link" href="../index.html" data-workbench-to-web-preview="">← Web Preview</a>
        </nav>
      </header>

      <section className="wb-controls" aria-label="实验控制">
        <label className="wb-field">目录方案
          <select data-wb-scheme="" value={scheme} onChange={event => setScheme(event.target.value)}>
            <option value="flat">平铺目录（components/）</option>
            <option value="layered">按层分目录（layers/base、layers/domain）</option>
          </select>
        </label>
        <label className="wb-field">Base Button 动效方案
          <select data-wb-base-variant="" value={baseVariant} onChange={event => setBaseVariant(event.target.value)}>
            <option value="hook">薄 Hook + engine 句柄 + 节点引用</option>
            <option value="state">React state 逐帧驱动</option>
          </select>
        </label>
        <label className="wb-field">Focus Card 动效方案
          <select data-wb-focus-variant="" value={focusVariant} onChange={event => setFocusVariant(event.target.value)}>
            <option value="hook">薄 Hook + engine 句柄 + 节点引用</option>
            <option value="state">React state 逐帧驱动</option>
          </select>
        </label>
        <button type="button" className="wb-button" data-wb-run="" disabled={running} onClick={() => { runAll(); }}>
          {running ? '运行中…' : '运行全部用例'}
        </button>
      </section>

      <section className="wb-grid">
        {showBase ? (
          <article className="wb-panel" data-panel="base-button">
            <h2>Base Button（基础按钮）</h2>
            <p>直接渲染生产切片组件；按压、取消、键盘、禁用与减弱动态效果由共享弹簧引擎或 React state 驱动。</p>
            <div className="wb-demo" data-demo="base-button">
              {baseMounted ? (
                <Profiler id="base-button" onRender={onBaseRender}>
                  <BaseComponent
                    key={`${scheme}-${baseVariant}-${baseKey}`}
                    label="基础按钮"
                    disabled={baseDisabled}
                    onActivate={handleBaseActivate}
                  />
                </Profiler>
              ) : (
                <span className="wb-count">组件已卸载</span>
              )}
            </div>
            <div className="wb-row" style={{ marginTop: '12px' }}>
              <label className="wb-field" style={{ flexDirection: 'row', alignItems: 'center', gap: '8px' }}>
                <input
                  type="checkbox"
                  data-wb-base-disabled=""
                  checked={baseDisabled}
                  onChange={event => setBaseDisabled(event.target.checked)}
                />
                disabled
              </label>
              <span className="wb-tag">激活次数 {baseActivationCount}</span>
              <span className="wb-count">当前渲染：{baseVariant === 'hook' ? '薄 Hook' : 'React state'} · {scheme === 'flat' ? '平铺' : '分层'}</span>
            </div>
          </article>
        ) : null}

        {showFocus ? (
          <article className="wb-panel" data-panel="focus-card">
            <h2>Focus Card（聚焦展开卡）</h2>
            <p>点击卡片头部聚焦/收起；同一组切片用例覆盖跨卡切换、退场留存、兄弟补位、刷新身份与中断反向。</p>
            <div className="wb-demo" data-demo="focus-card">
              {focusMounted ? (
                <Profiler id="focus-card" onRender={onFocusRender}>
                  <FocusComponent
                    key={`${scheme}-${focusVariant}-${focusKey}`}
                    cards={focusCards}
                    exitingIds={focusExiting}
                    onExitSettled={handleExitSettled}
                    onAction={handleFocusAction}
                  />
                </Profiler>
              ) : (
                <span className="wb-count">组件已卸载</span>
              )}
            </div>
            <div className="wb-row" style={{ marginTop: '12px' }}>
              <span className="wb-tag">动作次数 {focusActionCount}</span>
              <span className="wb-count">当前渲染：{focusVariant === 'hook' ? '薄 Hook' : 'React state'} · {scheme === 'flat' ? '平铺' : '分层'}</span>
            </div>
          </article>
        ) : null}
      </section>

      <h2 className="wb-section-title">术语清单（GLOSSARY.md 全量词条）</h2>
      <div className="wb-terms">
        {Object.entries(grouped).map(([section, entries]) => (
          <section key={section} className="wb-term-group" aria-label={section}>
            <h3 className="wb-term-group-title">{section}</h3>
            <div className="wb-term-grid">
              {entries.map(entry => (
                <div key={entry.id} className="wb-term" data-term-id={entry.id} data-status={entry.status}>
                  <div className="wb-term-head">
                    <span className="wb-term-en">{entry.term.en}</span>
                    <span className="wb-term-zh">{entry.term.zh}</span>
                    <span className="wb-term-badge">{entry.status}</span>
                  </div>
                  {entry.sources ? (
                    <span className="wb-term-status">源码：{entry.sources[scheme].join('、')}</span>
                  ) : null}
                  {entry.status === 'legacy' ? (
                    <span className="wb-term-status">沿用旧模块：{entry.legacyModules.join('、')}</span>
                  ) : null}
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>

      {results ? (
        <section className="wb-results" aria-label="实验测量结果">
          <pre data-wb-results="">{JSON.stringify(results, null, 2)}</pre>
        </section>
      ) : null}
    </div>
  );
}

createRoot(document.getElementById('workbenchRoot')).render(<Workbench />);
