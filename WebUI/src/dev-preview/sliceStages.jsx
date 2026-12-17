import { Profiler, useCallback, useImperativeHandle, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { createAnalogClock } from '../../modules/analog-clock.js';
import { simNow } from '../../modules/environment.js';
import { createEventDraft } from '../../modules/event-draft.js';
import { EVENT_TYPES, ICONS } from '../../modules/icons.js';
import { engine, TOKENS } from '../../modules/motion.js';
import { mountPerspectiveDock, perspectiveDock } from '../../modules/perspective-dock.js';
import { railPress } from '../../modules/state.js';
import { getTag } from '../../modules/tag.js';
import { AlertSwitch } from '../components/AlertSwitch.jsx';
import { AnalogClock } from '../components/AnalogClock.jsx';
import { AppSettings } from '../components/AppSettings.jsx';
import { ArchiveBox } from '../components/ArchiveBox.jsx';
import { BaseButton } from '../components/BaseButton.jsx';
import { BaseSelection } from '../components/BaseSelection.jsx';
import { DesktopBoard } from '../components/DesktopBoard.jsx';
import { EventEditor } from '../components/EventEditor.jsx';
import { FocusCard } from '../components/FocusCard.jsx';
import { HoldConfirmation } from '../components/HoldConfirmation.jsx';
import { MagicalReveal } from '../components/MagicalReveal.jsx';
import { NumberDial } from '../components/NumberDial.jsx';
import { OverdueBoard } from '../components/OverdueBoard.jsx';
import { OverdueTrigger } from '../components/OverdueTrigger.jsx';
import { Overview } from '../components/Overview.jsx';
import { PerspectiveDock } from '../components/PerspectiveDock.jsx';
import { Plans } from '../components/Plans.jsx';
import { Tag } from '../components/Tag.jsx';
import { TagPicker } from '../components/TagPicker.jsx';
import { TagRail } from '../components/TagRail.jsx';
import { engineCounts, loadProduction, nextTick } from './hostScenes.js';

const DT = 1 / 60;
const renderTagProbe = (slot, { tagId, className = 'tag-badge' }) => {
  const root = createRoot(slot);
  const render = id => flushSync(() => root.render(<Tag tag={getTag(id)} className={className} />));
  render(tagId);
  return {
    sync: render,
    dispose() { flushSync(() => root.unmount()); }
  };
};
export const INITIAL_CARDS = [
  { id: 'a', record: { id: 'a', title: '晨间补水与维生素', note: '每日 07:30 · 空腹温水 300ml', kind: 'adhoc', status: 'open', tagId: 'default' }, context: 'overview' },
  { id: 'b', record: { id: 'b', title: '早间服药', note: '每日 08:00 · 饭后 15 分钟', kind: 'adhoc', status: 'open', tagId: 'default' }, context: 'overview' },
  { id: 'c', record: { id: 'c', title: '每日写作 30 分钟', note: '每日 10:00 · 先写草稿不回头改', kind: 'adhoc', status: 'open', tagId: 'default' }, context: 'overview' },
  { id: 'd', record: { id: 'd', title: '晚间服药', note: '每日 21:00 · 睡前 1 小时', kind: 'adhoc', status: 'open', tagId: 'default' }, context: 'overview' }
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

// 舞台草稿与表盘核心：与生产编辑器/排期卡同一状态机，预览时钟保证排期推导一致。
const makeEditorDraft = ({ tagId = 'default', scheduled = false } = {}) => {
  const draft = createEventDraft({ now: simNow, tagId });
  draft.change({ field: 'title', value: '工作台用例' });
  if (scheduled) draft.change({ field: 'scheduled', value: true });
  return draft;
};
const makeClockSession = (start, { allowAllDay = true, minuteStep = 5 } = {}, onValue = () => {}) => ({
  start,
  allowAllDay,
  minuteStep,
  clock: createAnalogClock(start, onValue, { minuteStep })
});
export const dispatchPointer = (el, type) => el.dispatchEvent(new PointerEvent(type, { button: 0, bubbles: true, cancelable: true }));
// React 的 onPointerLeave 由 pointerout/over 合成，原生 mountButton 直接监听 pointerleave；两者同时派发。
export const leavePointer = el => {
  el.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, cancelable: true, relatedTarget: document.body }));
  el.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true, cancelable: true }));
};
export const dispatchKey = (el, type, key) => el.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true }));
export const releasePointer = () => window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true }));
export const buttonScale = el => {
  const raw = el?.style.getPropertyValue('--button-scale');
  const value = raw ? Number.parseFloat(raw) : 1;
  return Number.isFinite(value) ? value : 1;
};

// 两个 Stage 的同形脚手架：运行守卫、调试时钟接管、提交计数与结果收集收口在一处，不逐 Stage 复制。
function useStageHarness({ schema, component, onResults }) {
  const runningRef = useRef(false);
  const renderCount = useRef(0);
  const actionCount = useRef(0);
  const [results, setResults] = useState(null);
  const [count, setCount] = useState(0);
  const onRender = useCallback(() => { renderCount.current += 1; }, []);
  const countAction = useCallback(() => {
    actionCount.current += 1;
    if (!runningRef.current) setCount(actionCount.current);
  }, []);
  const runAll = useCallback(async ({ reset, cases }) => {
    if (runningRef.current) return null;
    runningRef.current = true;
    pauseClock();
    const result = { schema, component, startedAt: new Date().toISOString() };
    try {
      result.cases = await cases();
    } finally {
      restoreClock();
      runningRef.current = false;
      setCount(actionCount.current);
    }
    result.finishedAt = new Date().toISOString();
    setResults(result);
    onResults?.(result);
    await reset();
    return result;
  }, [schema, component, onResults]);

  return { runningRef, renderCount, actionCount, onRender, results, count, countAction, runAll };
}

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
    x: matrix.m41,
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
  const harness = useStageHarness({ schema: 'gboard-workbench-base-button/1', component: 'Base Button', onResults });

  const getButton = () => rootRef.current?.querySelector('[data-exp-button]') ?? null;
  const reset = async () => {
    flushSync(() => {
      setDisabled(false);
      setMounted(true);
      setRemountKey(key => key + 1);
    });
    await nextTick();
    harness.renderCount.current = 0;
  };

  const runPressCancel = async () => {
    pauseClock();
    await reset();
    const el = getButton();
    const before = harness.actionCount.current;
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
      activations: harness.actionCount.current - before,
      finalScale: Number(series.at(-1).toFixed(5)),
      minScale: Number(Math.min(...series).toFixed(5)),
      maxScale: Number(Math.max(...series).toFixed(5)),
      continuity: seriesContinuity(series, events),
      renders: harness.renderCount.current
    };
    await reset();
    return metrics;
  };

  const runKeyboard = async () => {
    pauseClock();
    await reset();
    const el = getButton();
    const before = harness.actionCount.current;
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
      activations: harness.actionCount.current - before,
      suppressedClicks: traversedClicks,
      finalScale: Number(series.at(-1).toFixed(5)),
      continuity: seriesContinuity(series, events),
      renders: harness.renderCount.current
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
    const before = harness.actionCount.current;
    const series = [buttonScale(el)];
    dispatchPointer(el, 'pointerdown');
    for (let i = 0; i < 10; i += 1) { frame(); series.push(buttonScale(el)); }
    releasePointer();
    el.focus();
    dispatchKey(el, 'keydown', ' ');
    for (let i = 0; i < 10; i += 1) { frame(); series.push(buttonScale(el)); }
    dispatchKey(el, 'keyup', ' ');
    for (let i = 0; i < 10; i += 1) { frame(); series.push(buttonScale(el)); }
    const disabledActivations = harness.actionCount.current - before;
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
      enabledActivations: harness.actionCount.current - before - disabledActivations,
      disabledScaleRange: disabledRange,
      finalScale: Number(series.at(-1).toFixed(5)),
      continuity: seriesContinuity(series, events),
      renders: harness.renderCount.current
    };
    await reset();
    return metrics;
  };

  const runInterrupt = async () => {
    pauseClock();
    await reset();
    const el = getButton();
    const before = harness.actionCount.current;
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
      activations: harness.actionCount.current - before,
      finalScale: Number(series.at(-1).toFixed(5)),
      continuity: seriesContinuity(series, events),
      renders: harness.renderCount.current
    };
    await reset();
    return metrics;
  };

  const runReduced = async () => {
    pauseClock();
    await reset();
    engine.setReduceMotion(true);
    const el = getButton();
    const before = harness.actionCount.current;
    const series = [buttonScale(el)];
    dispatchPointer(el, 'pointerdown');
    for (let i = 0; i < 30; i += 1) { frame(); series.push(buttonScale(el)); }
    const pressMin = Math.min(...series);
    releasePointer();
    for (let i = 0; i < 60; i += 1) { frame(); series.push(buttonScale(el)); }
    const releaseMax = Math.max(...series.slice(31));
    const metrics = {
      frames: 90,
      activations: harness.actionCount.current - before,
      pressMin: Number(pressMin.toFixed(5)),
      releaseMax: Number(releaseMax.toFixed(5)),
      finalScale: Number(series.at(-1).toFixed(5)),
      renders: harness.renderCount.current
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

  const runCases = async () => ({
    'press-cancel': await runPressCancel(),
    keyboard: await runKeyboard(),
    disabled: await runDisabled(),
    'interrupt-reversal': await runInterrupt(),
    'reduced-motion': await runReduced(),
    'unmount-cleanup': await runCleanup()
  });

  useImperativeHandle(ref, () => ({ runAll: () => harness.runAll({ reset, cases: runCases }) }));

  return (
    <div className="wb-stage" data-wb-stage="base-button" ref={rootRef}>
      <div className="wb-demo wb-demo-button">
        {mounted ? (
          <Profiler id="base-button" onRender={harness.onRender}>
            <BaseButton key={remountKey} label="基础按钮" disabled={disabled} onActivate={harness.countAction} />
          </Profiler>
        ) : (
          <span className="wb-muted">组件已卸载</span>
        )}
      </div>
      <div className="wb-row">
        <span className="wb-tag">激活次数 {harness.count}</span>
        <span className="wb-muted">运动期间 React 提交次数见结果 renders</span>
      </div>
      {harness.results ? <pre className="wb-results" data-wb-results="">{JSON.stringify(harness.results, null, 2)}</pre> : null}
    </div>
  );
}

function FocusCardStage({ onResults, ref }) {
  const rootRef = useRef(null);
  const [cards, setCards] = useState(INITIAL_CARDS);
  const [exitingIds, setExitingIds] = useState([]);
  const [mounted, setMounted] = useState(true);
  const [remountKey, setRemountKey] = useState(0);
  const [gridWidth, setGridWidth] = useState(0);
  const exits = useRef([]);
  const harness = useStageHarness({ schema: 'gboard-workbench-focus-card/1', component: 'Focus Card', onResults });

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
      setGridWidth(0);
      setRemountKey(key => key + 1);
    });
    await nextTick();
    harness.renderCount.current = 0;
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
      renders: harness.renderCount.current,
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
      renders: harness.renderCount.current,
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
      renders: harness.renderCount.current,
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
      ...INITIAL_CARDS.map(card => ({
        ...card,
        record: { ...card.record, title: `${card.record.title} · 已刷新`, note: `${card.record.note} · 更新` }
      })),
      { id: 'e', record: { id: 'e', title: '预约牙科复查', note: '12-03 10:00 · 确认周六上午号源', kind: 'adhoc', status: 'open', tagId: 'default' }, context: 'overview' }
    ];
    flushSync(() => setCards(nextCards));
    await nextTick();
    const refreshPositionJump = maxSampleDiff(beforeRefresh, sample(ids), ids, ['y', 's', 'o', 'a']);
    const newCard = readCardSample(rootRef.current, 'e');
    for (let i = 0; i < 90; i += 1) { frame(); rec.record(); }
    const metrics = {
      frames: 98,
      renders: harness.renderCount.current,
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
      renders: harness.renderCount.current,
      maxFocusedScale: Number(maxFocusedScale.toFixed(5)),
      minRecessedOpacity: Number(minRecessedOpacity.toFixed(5)),
      final: Object.fromEntries(ids.map(id => [id, { s: final[id]?.s, o: final[id]?.o, a: final[id]?.a }]))
    };
    await reset();
    return metrics;
  };

  const runGrid = async () => {
    pauseClock();
    await reset();
    flushSync(() => setGridWidth(640));
    await nextTick();
    const ids = ['a', 'b', 'c', 'd'];
    const rec = recorder(ids);
    rec.record();
    for (let i = 0; i < 30; i += 1) { frame(); rec.record(); }
    const twoColumn = finalOf(ids);
    await clickHead('a');
    for (let i = 0; i < 8; i += 1) { frame(); rec.record(); }
    const beforeShrink = sample(ids);
    flushSync(() => setGridWidth(300));
    await nextTick();
    const shrinkJump = maxSampleDiff(beforeShrink, sample(ids), ids, ['x', 'y', 's', 'o']);
    for (let i = 0; i < 90; i += 1) { frame(); rec.record(); }
    const final = finalOf(ids);
    const metrics = {
      frames: 128,
      renders: harness.renderCount.current,
      twoColumnX: { a: twoColumn.a?.x, b: twoColumn.b?.x, c: twoColumn.c?.x, d: twoColumn.d?.x },
      focusedPreserved: rootRef.current.querySelector('[data-focus-deck]')?.dataset.focusedId === 'a',
      shrinkJump,
      continuity: focusContinuity(rec.frames, ids, ['x', 'y', 's', 'o'], []),
      final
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

  const runCases = async () => ({
    'cross-card-switch': await runCrossSwitch(),
    'interrupt-reversal': await runInterrupt(),
    'exit-retention-backfill': await runExit(),
    refresh: await runRefresh(),
    'grid-columns': await runGrid(),
    'reduced-motion': await runReduced(),
    'unmount-cleanup': await runCleanup()
  });

  useImperativeHandle(ref, () => ({ runAll: () => harness.runAll({ reset, cases: runCases }) }));

  return (
    <div className="wb-stage" data-wb-stage="focus-card" ref={rootRef}>
      <div className="wb-demo">
        {mounted ? (
          <Profiler id="focus-card" onRender={harness.onRender}>
            <FocusCard
              key={remountKey}
              cards={cards}
              exitingIds={exitingIds}
              onExitSettled={handleExitSettled}
              onAction={harness.countAction}
              width={gridWidth}
            />
          </Profiler>
        ) : (
          <span className="wb-muted">组件已卸载</span>
        )}
      </div>
      <div className="wb-row">
        <span className="wb-tag">动作次数 {harness.count}</span>
      </div>
      {harness.results ? <pre className="wb-results" data-wb-results="">{JSON.stringify(harness.results, null, 2)}</pre> : null}
    </div>
  );
}

function BaseSelectionStage({ onResults, ref }) {
  const rootRef = useRef(null);
  const [mounted, setMounted] = useState(true);
  const [remountKey, setRemountKey] = useState(0);
  const harness = useStageHarness({ schema: 'gboard-workbench-base-selection/1', component: 'Base Selection', onResults });
  const GROUP_OPTIONS = [
    { key: 'system', label: '跟随系统' },
    { key: 'dark', label: '深色' },
    { key: 'light', label: '浅色' }
  ];
  const SWITCH_OPTIONS = [
    { key: 'once', label: '一次性事件', icon: EVENT_TYPES.once.icon },
    { key: 'rule', label: '循环计划', icon: EVENT_TYPES.rule.icon }
  ];
  const reads = useRef({ selects: [], toggles: [] });
  const reset = async () => {
    reads.current = { selects: [], toggles: [] };
    flushSync(() => { setRemountKey(key => key + 1); });
    await nextTick();
    harness.renderCount.current = 0;
  };
  const groupPills = () => [...rootRef.current.querySelectorAll('[data-exp-selection=""][role="group"] .seg-pill')];
  const onGroup = () => groupPills().find(pill => pill.classList.contains('on'))?.dataset.value ?? null;
  const switchEl = () => rootRef.current.querySelector('[data-exp-selection=""][role="switch"]');
  const onSwitch = () => switchEl().querySelector('.seg-pill.on')?.dataset.switchOpt ?? null;
  const fireClick = el => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

  const runSelect = async () => {
    pauseClock();
    await reset();
    const before = reads.current.selects.length;
    fireClick(groupPills()[2]);
    const afterSelect = { pressed: groupPills().map(pill => pill.getAttribute('aria-pressed')), on: onGroup() };
    fireClick(groupPills()[2]);
    fireClick(groupPills()[2]);
    const metrics = {
      callbacks: reads.current.selects.length - before,
      firstCallback: reads.current.selects[0] ?? null,
      ...afterSelect,
      onAfterRepeat: onGroup()
    };
    await reset();
    return metrics;
  };

  const runToggle = async () => {
    pauseClock();
    await reset();
    const el = switchEl();
    const before = reads.current.toggles.length;
    fireClick(el);
    const afterFirst = { checked: el.getAttribute('aria-checked'), on: onSwitch(), title: el.title };
    fireClick(el);
    fireClick(el);
    const metrics = {
      callbacks: reads.current.toggles.length - before,
      firstCallback: reads.current.toggles[0] ?? null,
      ...afterFirst,
      checkedAfterRepeat: el.getAttribute('aria-checked'),
      onAfterRepeat: onSwitch()
    };
    await reset();
    return metrics;
  };

  const runReduced = async () => {
    pauseClock();
    await reset();
    engine.setReduceMotion(true);
    fireClick(groupPills()[1]);
    const metrics = { on: onGroup(), pressed: groupPills().map(pill => pill.getAttribute('aria-pressed')) };
    await reset();
    return metrics;
  };

  const runCleanup = async () => {
    pauseClock();
    await reset();
    fireClick(groupPills()[1]);
    fireClick(switchEl());
    const before = engineCounts(engine);
    flushSync(() => setMounted(false));
    await nextTick();
    const afterUnmount = engineCounts(engine);
    engine.advance(0.2);
    const metrics = { before, afterUnmount, afterTimers: engineCounts(engine), released: released(before, engineCounts(engine)) };
    flushSync(() => setMounted(true));
    await nextTick();
    return metrics;
  };

  const runCases = async () => ({
    'select-idempotent': await runSelect(),
    'switch-toggle': await runToggle(),
    'reduced-motion': await runReduced(),
    'unmount-cleanup': await runCleanup()
  });

  useImperativeHandle(ref, () => ({ runAll: () => harness.runAll({ reset, cases: runCases }) }));

  return (
    <div className="wb-stage" data-wb-stage="base-selection" ref={rootRef}>
      <div className="wb-demo wb-demo-button">
        {mounted ? (
          <Profiler id="base-selection" onRender={harness.onRender}>
            <BaseSelection
              key={`g${remountKey}`}
              kind="group"
              label="外观"
              options={GROUP_OPTIONS}
              value={reads.current.selects.at(-1) ?? 'system'}
              onSelect={key => { reads.current.selects.push(key); }}
            />
            <BaseSelection
              key={`s${remountKey}`}
              kind="switch"
              label="循环计划"
              options={SWITCH_OPTIONS}
              value={reads.current.toggles.at(-1) ?? 'once'}
              onSelect={key => { reads.current.toggles.push(key); }}
            />
          </Profiler>
        ) : (
          <span className="wb-muted">组件已卸载</span>
        )}
      </div>
      <div className="wb-row">
        <span className="wb-tag">选择 {reads.current.selects.length} · 切换 {reads.current.toggles.length}</span>
      </div>
      {harness.results ? <pre className="wb-results" data-wb-results="">{JSON.stringify(harness.results, null, 2)}</pre> : null}
    </div>
  );
}

function NumberDialStage({ onResults, ref }) {
  const rootRef = useRef(null);
  const [mounted, setMounted] = useState(true);
  const [remountKey, setRemountKey] = useState(0);
  const harness = useStageHarness({ schema: 'gboard-workbench-number-dial/1', component: 'Number Dial', onResults });
  const reads = useRef({ value: 9, opened: 0 });
  const reset = async () => {
    reads.current = { value: 9, opened: 0 };
    flushSync(() => { setRemountKey(key => key + 1); });
    await nextTick();
    harness.renderCount.current = 0;
  };
  const dialButton = () => rootRef.current.querySelector('[data-exp-dial]');
  const film = () => document.body.querySelector('[data-module="number-dial"]');
  const digits = () => [...film().querySelectorAll('.number-dial-option')].map(digit => digit.textContent);
  const fireClick = el => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
  const fireKey = (el, key) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  const fireWheel = (el, deltaY, timeStamp) => {
    const event = new WheelEvent('wheel', { deltaY, deltaX: 0, deltaMode: 0, cancelable: true });
    Object.defineProperty(event, 'timeStamp', { value: timeStamp });
    el.dispatchEvent(event);
  };

  const runStep = async () => {
    pauseClock();
    await reset();
    fireClick(dialButton());
    const opened = { expanded: dialButton().getAttribute('aria-expanded'), filmHidden: film().hidden, digits: digits() };
    fireKey(dialButton(), 'ArrowDown');
    const afterKey = reads.current.value;
    fireWheel(dialButton(), -120, 1000);
    engine.advance(2);
    const metrics = {
      ...opened,
      valueAfterKey: afterKey,
      valueAfterWheel: reads.current.value,
      digitsAfterStep: digits(),
      expanded: dialButton().getAttribute('aria-expanded')
    };
    await reset();
    return metrics;
  };

  const runBoundary = async () => {
    pauseClock();
    await reset();
    reads.current.value = 0;
    flushSync(() => { setRemountKey(key => key + 1); });
    await nextTick();
    fireClick(dialButton());
    fireKey(dialButton(), 'ArrowUp');
    fireKey(dialButton(), 'ArrowUp');
    const floor = reads.current.value;
    fireKey(dialButton(), 'ArrowDown');
    const metrics = {
      valueAtFloor: floor,
      valueAfterStepOut: reads.current.value,
      digits: digits()
    };
    await reset();
    return metrics;
  };

  const runReduced = async () => {
    pauseClock();
    await reset();
    engine.setReduceMotion(true);
    fireClick(dialButton());
    engine.advance(2);
    const filmHidden = film().hidden;
    fireKey(dialButton(), 'ArrowDown');
    const metrics = { filmHidden, valueAfterStep: reads.current.value, digits: digits() };
    await reset();
    return metrics;
  };

  const runCleanup = async () => {
    pauseClock();
    await reset();
    fireClick(dialButton());
    engine.advance(0.1);
    const before = engineCounts(engine);
    flushSync(() => setMounted(false));
    await nextTick();
    const afterUnmount = engineCounts(engine);
    engine.advance(0.2);
    const metrics = { before, afterUnmount, afterTimers: engineCounts(engine), released: released(before, engineCounts(engine)) };
    flushSync(() => setMounted(true));
    await nextTick();
    return metrics;
  };

  const runCases = async () => ({
    'open-step': await runStep(),
    boundary: await runBoundary(),
    'reduced-motion': await runReduced(),
    'unmount-cleanup': await runCleanup()
  });

  useImperativeHandle(ref, () => ({ runAll: () => harness.runAll({ reset, cases: runCases }) }));

  return (
    <div className="wb-stage" data-wb-stage="number-dial" ref={rootRef}>
      <div className="wb-demo wb-demo-button">
        {mounted ? (
          <Profiler id="number-dial" onRender={harness.onRender}>
            <NumberDial
              key={remountKey}
              label="小时"
              option={row => String(Math.max(0, Math.min(23, reads.current.value + row))).padStart(2, '0')}
              onStep={steps => { reads.current.value = Math.max(0, Math.min(23, reads.current.value + steps)); }}
              onOpen={() => { reads.current.opened += 1; }}
            />
          </Profiler>
        ) : (
          <span className="wb-muted">组件已卸载</span>
        )}
      </div>
      <div className="wb-row">
        <span className="wb-tag">数值 {reads.current.value} · 展开 {reads.current.opened}</span>
      </div>
      {harness.results ? <pre className="wb-results" data-wb-results="">{JSON.stringify(harness.results, null, 2)}</pre> : null}
    </div>
  );
}

function MagicalRevealStage({ onResults, ref }) {
  const rootRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(true);
  const [remountKey, setRemountKey] = useState(0);
  const harness = useStageHarness({ schema: 'gboard-workbench-magical-reveal/1', component: 'Magical Reveal', onResults });
  const presentation = useRef(null);
  const reset = async () => {
    presentation.current = null;
    flushSync(() => {
      setOpen(false);
      setMounted(true);
      setRemountKey(key => key + 1);
    });
    await nextTick();
    harness.renderCount.current = 0;
  };
  const revealCard = () => rootRef.current.querySelector('[data-exp-card-panel]');
  const pullButton = () => rootRef.current.querySelector('[data-exp-pull]');
  const cardOpacity = () => (revealCard().style.opacity === '' ? 1 : Number(revealCard().style.opacity));

  const runReversal = async () => {
    pauseClock();
    await reset();
    flushSync(() => setOpen(true));
    await nextTick();
    for (let i = 0; i < 3; i += 1) frame();
    const going = cardOpacity();
    flushSync(() => setOpen(false));
    for (let i = 0; i < 2; i += 1) frame();
    const returning = cardOpacity();
    flushSync(() => setOpen(true));
    const resumed = cardOpacity();
    for (let i = 0; i < 120; i += 1) frame();
    const metrics = {
      going: Number(going.toFixed(3)),
      returning: Number(returning.toFixed(3)),
      resumedEqualsReturning: resumed === returning,
      finalOpacity: cardOpacity(),
      finalInert: revealCard().inert,
      finalExpanded: pullButton().getAttribute('aria-expanded'),
      renders: harness.renderCount.current
    };
    await reset();
    return metrics;
  };

  const runRights = async () => {
    pauseClock();
    await reset();
    flushSync(() => setOpen(true));
    await nextTick();
    for (let i = 0; i < 120; i += 1) frame();
    const openState = { opacity: cardOpacity(), inert: revealCard().inert, dimmed: presentation.current };
    flushSync(() => setOpen(false));
    await nextTick();
    const inertOnClose = revealCard().inert;
    for (let i = 0; i < 120; i += 1) frame();
    const metrics = {
      openState,
      inertOnClose,
      hiddenAfterSettle: revealCard().hidden,
      presentationAtEnd: presentation.current,
      expanded: pullButton().getAttribute('aria-expanded')
    };
    await reset();
    return metrics;
  };

  const runCleanup = async () => {
    pauseClock();
    await reset();
    flushSync(() => setOpen(true));
    await nextTick();
    for (let i = 0; i < 2; i += 1) frame();
    const before = engineCounts(engine);
    flushSync(() => setMounted(false));
    await nextTick();
    const afterUnmount = engineCounts(engine);
    engine.advance(0.2);
    const metrics = { before, afterUnmount, afterTimers: engineCounts(engine), released: released(before, engineCounts(engine)) };
    flushSync(() => setMounted(true));
    await nextTick();
    return metrics;
  };

  const runCases = async () => ({
    'interrupt-reversal': await runReversal(),
    rights: await runRights(),
    'unmount-cleanup': await runCleanup()
  });

  useImperativeHandle(ref, () => ({ runAll: () => harness.runAll({ reset, cases: runCases }) }));

  return (
    <div className="wb-stage" data-wb-stage="magical-reveal" ref={rootRef}>
      <div className="wb-demo wb-demo-button">
        {mounted ? (
          <Profiler id="magical-reveal" onRender={harness.onRender}>
            <MagicalReveal
              key={remountKey}
              open={open}
              label="设置日期与时刻"
              anchorLabel="排期"
              anchorIcon={ICONS.overview}
              onOpenChange={setOpen}
              onPresentation={value => { presentation.current = value; }}
            >
              <div className="wb-muted">揭示内容</div>
            </MagicalReveal>
          </Profiler>
        ) : (
          <span className="wb-muted">组件已卸载</span>
        )}
      </div>
      <div className="wb-row">
        <span className="wb-tag">揭示 {open ? '展开' : '收起'}</span>
      </div>
      {harness.results ? <pre className="wb-results" data-wb-results="">{JSON.stringify(harness.results, null, 2)}</pre> : null}
    </div>
  );
}

function TagStage({ onResults, ref }) {
  const rootRef = useRef(null);
  const [mounted, setMounted] = useState(true);
  const harness = useStageHarness({ schema: 'gboard-workbench-tag/1', component: 'Tag', onResults });
  const slotHostRef = useRef(null);
  const CUSTOM_TAG = { color: '#BF5AF2', icon: 'heart' };

  // 同步换标签的探针只在异步用例上下文里创建/销毁，独立于舞台 React 子树。
  const withBridgeSlot = async run => {
    const slot = document.createElement('span');
    slot.className = 'tag-badge-slot';
    slotHostRef.current.appendChild(slot);
    const bridge = renderTagProbe(slot, { tagId: 'work', className: 'tag-badge' });
    try {
      return await run(slot, bridge);
    } finally {
      bridge.dispose();
      slot.remove();
    }
  };

  const readBadge = el => {
    if (!el) return null;
    const svg = el.querySelector('svg');
    return {
      cls: el.className,
      background: el.style.background || '',
      svgDepth: svg ? (svg.parentElement === el ? 1 : 2) : 0
    };
  };
  const badge = () => readBadge(rootRef.current?.querySelector('[data-exp-tag]'));

  const reset = async () => {
    flushSync(() => {
      setMounted(true);
    });
    await nextTick();
    harness.renderCount.current = 0;
  };

  const runParity = async () => {
    pauseClock();
    await reset();
    const metrics = await withBridgeSlot(async slot => ({
      default: badge(),
      custom: readBadge(rootRef.current?.querySelector('[data-exp-tag].custom')),
      slot: readBadge(slot.querySelector('[data-exp-tag]'))
    }));
    await reset();
    return metrics;
  };

  const runSlotSync = async () => {
    pauseClock();
    await reset();
    const metrics = await withBridgeSlot(async (slot, bridge) => {
      const before = readBadge(slot.querySelector('[data-exp-tag]'));
      bridge.sync('writing');
      const after = readBadge(slot.querySelector('[data-exp-tag]'));
      bridge.dispose();
      const disposedSlot = slot.textContent;
      const remount = renderTagProbe(slot, { tagId: 'work', className: 'tag-badge' });
      const remounted = readBadge(slot.querySelector('[data-exp-tag]'));
      remount.dispose();
      return {
        before,
        afterSync: after,
        backgroundChanged: before?.background !== after?.background,
        disposedSlotEmpty: disposedSlot === '',
        remounted
      };
    });
    await reset();
    return metrics;
  };

  const runCleanup = async () => {
    pauseClock();
    await reset();
    const before = engineCounts(engine);
    flushSync(() => setMounted(false));
    await nextTick();
    engine.advance(0.2);
    const metrics = { before, after: engineCounts(engine), released: released(before, engineCounts(engine)) };
    flushSync(() => setMounted(true));
    await nextTick();
    return metrics;
  };

  const runCases = async () => ({
    'render-parity': await runParity(),
    'slot-sync-dispose': await runSlotSync(),
    'unmount-cleanup': await runCleanup()
  });

  useImperativeHandle(ref, () => ({ runAll: () => harness.runAll({ reset, cases: runCases }) }));

  return (
    <div className="wb-stage" data-wb-stage="tag" ref={rootRef}>
      <div className="wb-demo wb-demo-button">
        {mounted ? (
          <Profiler id="tag" onRender={harness.onRender}>
            <Tag tag={getTag(null)} />
            <Tag tag={CUSTOM_TAG} className="tag-badge custom" />
            <span ref={el => { slotHostRef.current = el; }} aria-hidden="true" />
          </Profiler>
        ) : (
          <span className="wb-muted">组件已卸载</span>
        )}
      </div>
      {harness.results ? <pre className="wb-results" data-wb-results="">{JSON.stringify(harness.results, null, 2)}</pre> : null}
    </div>
  );
}

function HoldStage({ onResults, ref, stageId, stageLabel, stageVariant, confettiColor = null }) {
  const rootRef = useRef(null);
  const [mounted, setMounted] = useState(true);
  const [remountKey, setRemountKey] = useState(0);
  const harness = useStageHarness({ schema: `gboard-workbench-${stageId}/1`, component: stageLabel, onResults });
  const confirms = useRef(0);
  const feedbacks = useRef(0);

  const getButton = () => rootRef.current?.querySelector('[data-exp-hold]') ?? null;
  const reset = async () => {
    confirms.current = 0;
    feedbacks.current = 0;
    flushSync(() => {
      setMounted(true);
      // 每个用例换新 core：已确认的按钮不收第二次长按，重挂才能复测按压语义
      setRemountKey(key => key + 1);
    });
    await nextTick();
    harness.renderCount.current = 0;
  };
  const ringOffset = () => {
    const prog = getButton()?.querySelector('.hold-ring-prog');
    return prog ? Number.parseFloat(prog.style.strokeDashoffset) : null;
  };
  const burst = () => getButton()?.classList.contains('burst') ?? false;

  const runReleaseCancels = async () => {
    pauseClock();
    await reset();
    const el = getButton();
    dispatchPointer(el, 'pointerdown');
    for (let i = 0; i < 20; i += 1) frame();
    const midOffset = ringOffset();
    // 生产 mountHoldConfirm 在按钮上监听 pointerup；松手必须派发到按钮本身
    dispatchPointer(el, 'pointerup');
    for (let i = 0; i < 4; i += 1) frame();
    const metrics = {
      midOffset,
      offsetAfterRelease: ringOffset(),
      confirms: confirms.current,
      burstAfterRelease: burst(),
      holdingClassGone: !el.classList.contains('holding')
    };
    await reset();
    return metrics;
  };

  const runThreshold = async () => {
    pauseClock();
    await reset();
    const el = getButton();
    dispatchPointer(el, 'pointerdown');
    engine.advance(0.79);
    const beforeThreshold = confirms.current;
    engine.advance(0.02);
    const atThreshold = confirms.current;
    for (let i = 0; i < 60; i += 1) frame();
    const settledConfirms = confirms.current;
    const feedbackAtEnd = feedbacks.current;
    const metrics = {
      confirmsBeforeThreshold: beforeThreshold,
      confirmsAtThreshold: atThreshold,
      confirmsAfterFeedback: settledConfirms,
      feedbackEnds: feedbackAtEnd,
      offsetAtConfirm: ringOffset(),
      burst
    };
    await reset();
    return metrics;
  };

  const runKeyboard = async () => {
    pauseClock();
    await reset();
    const el = getButton();
    el.focus();
    dispatchKey(el, 'keydown', ' ');
    for (let i = 0; i < 60; i += 1) frame();
    const held = confirms.current;
    dispatchKey(el, 'keyup', ' ');
    for (let i = 0; i < 4; i += 1) frame();
    const metrics = {
      confirmsAfterHold: held,
      confirmsAfterKeyup: confirms.current,
      feedbackEnds: feedbacks.current
    };
    await reset();
    return metrics;
  };

  const runReduced = async () => {
    pauseClock();
    await reset();
    engine.setReduceMotion(true);
    const el = getButton();
    dispatchPointer(el, 'pointerdown');
    engine.advance(0.9);
    for (let i = 0; i < 60; i += 1) frame();
    const metrics = {
      confirms: confirms.current,
      offsetAtConfirm: ringOffset()
    };
    await reset();
    return metrics;
  };

  const runCleanup = async () => {
    pauseClock();
    await reset();
    const el = getButton();
    dispatchPointer(el, 'pointerdown');
    engine.advance(0.3);
    const before = engineCounts(engine);
    flushSync(() => setMounted(false));
    await nextTick();
    engine.advance(1);
    const after = engineCounts(engine);
    const metrics = { before, after, released: released(before, after), confirmsAfterUnmount: confirms.current };
    flushSync(() => setMounted(true));
    await nextTick();
    return metrics;
  };

  const runCases = async () => ({
    'release-cancels': await runReleaseCancels(),
    'threshold-commits-once': await runThreshold(),
    keyboard: await runKeyboard(),
    'reduced-motion': await runReduced(),
    'unmount-cleanup': await runCleanup()
  });

  useImperativeHandle(ref, () => ({ runAll: () => harness.runAll({ reset, cases: runCases }) }));

  return (
    <div className="wb-stage" data-wb-stage={stageId} ref={rootRef}>
      <div className="wb-demo wb-demo-button">
        {mounted ? (
          <Profiler id={stageId} onRender={harness.onRender}>
            <HoldConfirmation
              key={remountKey}
              variant={stageVariant}
              label={stageLabel}
              confettiColor={confettiColor}
              onConfirm={() => { confirms.current += 1; }}
              onFeedbackEnd={() => { feedbacks.current += 1; }}
            />
          </Profiler>
        ) : (
          <span className="wb-muted">组件已卸载</span>
        )}
      </div>
      <div className="wb-row">
        <span className="wb-tag">确认 {confirms.current} · 反馈结束 {feedbacks.current}</span>
      </div>
      {harness.results ? <pre className="wb-results" data-wb-results="">{JSON.stringify(harness.results, null, 2)}</pre> : null}
    </div>
  );
}

const HoldConfirmationStage = props => <HoldStage {...props} stageId="hold-confirmation" stageLabel="完成打卡" stageVariant="complete" />;
const HoldToCompleteStage = props => <HoldStage {...props} stageId="hold-to-complete" stageLabel="完成打卡" stageVariant="complete" confettiColor="#34C759" />;
const HoldToArchiveStage = props => <HoldStage {...props} stageId="hold-to-archive" stageLabel="归档至 Archive Box" stageVariant="archive" />;

function PerspectiveDockStage({ onResults, ref }) {
  const rootRef = useRef(null);
  const [mounted, setMounted] = useState(true);
  const [remountKey, setRemountKey] = useState(0);
  const harness = useStageHarness({ schema: 'gboard-workbench-perspective-dock/1', component: 'Perspective Dock', onResults });
  const switches = useRef([]);

  const getTabs = () => [...(rootRef.current?.querySelectorAll('[role="tab"]') ?? [])];
  const clickTab = index => getTabs()[index]?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  const dockWidth = () => Number.parseFloat(rootRef.current?.querySelector('#viewDock')?.style.width);

  // 舞台卸载会释放单例 dock：把生产单例重新绑回顶栏骨架，工作台页面的顶栏坞不受用例影响。
  const restoreProductionDock = async () => {
    const production = await loadProduction();
    const dockEl = document.getElementById('viewDock');
    const baseIcons = dockEl?.querySelector('#viewBaseIcons');
    if (!dockEl || !baseIcons) return;
    mountPerspectiveDock({
      switchWindowView: production.switchWindowView,
      dom: {
        dock: dockEl,
        bg: dockEl.querySelector('#viewDockBg'),
        mask: dockEl.querySelector('#viewDockMask'),
        track: dockEl.querySelector('#viewDockTrack'),
        baseIcons,
        topIcons: dockEl.querySelector('#viewTopIcons'),
        ind: dockEl.querySelector('#viewInd'),
        buttons: [...baseIcons.children],
        tops: [...(dockEl.querySelector('#viewTopIcons')?.children ?? [])]
      }
    });
    switches.current = [];
  };

  const reset = async () => {
    flushSync(() => {
      setMounted(true);
      setRemountKey(key => key + 1);
    });
    await nextTick();
    harness.renderCount.current = 0;
  };

  const runExpandSelect = async () => {
    pauseClock();
    await reset();
    clickTab(0);
    const expanded = perspectiveDock.isExpanded();
    for (let i = 0; i < 40; i += 1) frame();
    const expandedWidth = dockWidth();
    clickTab(0);
    const collapsedAgain = perspectiveDock.isExpanded();
    for (let i = 0; i < 40; i += 1) frame();
    const metrics = {
      expanded,
      expandedWidth: Number(expandedWidth.toFixed(3)),
      collapsedAgain,
      collapsedWidth: Number(dockWidth().toFixed(3)),
      switches: switches.current.length
    };
    await restoreProductionDock();
    await reset();
    return metrics;
  };

  const runSelectView = async () => {
    pauseClock();
    await reset();
    clickTab(0);
    clickTab(1);
    const metrics = {
      selectedKey: perspectiveDock.selectedKey(),
      switches: [...switches.current],
      expanded: perspectiveDock.isExpanded(),
      selectedAria: getTabs().map(tab => tab.getAttribute('aria-selected'))
    };
    await restoreProductionDock();
    await reset();
    return metrics;
  };

  const runIdleCollapse = async () => {
    pauseClock();
    await reset();
    clickTab(0);
    engine.advance(TOKENS.dockIdle + 0.2);
    frame();
    const metrics = { expandedAfterIdle: perspectiveDock.isExpanded() };
    await restoreProductionDock();
    await reset();
    return metrics;
  };

  const runCleanup = async () => {
    pauseClock();
    await reset();
    clickTab(0);
    frame();
    const before = engineCounts(engine);
    flushSync(() => setMounted(false));
    await nextTick();
    engine.advance(0.2);
    const after = engineCounts(engine);
    const metrics = { before, after, released: released(before, after) };
    await restoreProductionDock();
    flushSync(() => setMounted(true));
    await nextTick();
    return metrics;
  };

  const runCases = async () => ({
    'expand-collapse': await runExpandSelect(),
    'select-view': await runSelectView(),
    'idle-collapse': await runIdleCollapse(),
    'unmount-cleanup': await runCleanup()
  });

  useImperativeHandle(ref, () => ({ runAll: () => harness.runAll({ reset, cases: runCases }) }));

  return (
    <div className="wb-stage" data-wb-stage="perspective-dock" ref={rootRef}>
      <div className="wb-demo wb-demo-button">
        {mounted ? (
          <Profiler id="perspective-dock" onRender={harness.onRender}>
            <PerspectiveDock
              key={remountKey}
              switchWindowView={key => { switches.current.push(key); }}
            />
          </Profiler>
        ) : (
          <span className="wb-muted">组件已卸载</span>
        )}
      </div>
      {harness.results ? <pre className="wb-results" data-wb-results="">{JSON.stringify(harness.results, null, 2)}</pre> : null}
    </div>
  );
}

function OverdueTriggerStage({ onResults, ref }) {
  const rootRef = useRef(null);
  const [state, setState] = useState({ count: 3, active: false, visible: true });
  const [mounted, setMounted] = useState(true);
  const [remountKey, setRemountKey] = useState(0);
  const harness = useStageHarness({ schema: 'gboard-workbench-overdue-trigger/1', component: 'Overdue Trigger', onResults });
  const toggles = useRef(0);

  const getButton = () => rootRef.current?.querySelector('#btnOverdueToggle') ?? null;
  const reset = async () => {
    toggles.current = 0;
    flushSync(() => {
      setState({ count: 3, active: false, visible: true });
      setMounted(true);
      setRemountKey(key => key + 1);
    });
    await nextTick();
    harness.renderCount.current = 0;
  };

  const runVisibility = async () => {
    pauseClock();
    await reset();
    const shown = {
      wrapHidden: rootRef.current?.querySelector('#overdueTriggerWrap')?.classList.contains('hidden'),
      disabled: getButton()?.disabled,
      badge: getButton()?.querySelector('.overdue-badge-num')?.textContent
    };
    flushSync(() => setState({ count: 0, active: false, visible: false }));
    await nextTick();
    const metrics = {
      shown,
      hidden: {
        wrapHidden: rootRef.current?.querySelector('#overdueTriggerWrap')?.classList.contains('hidden'),
        disabled: getButton()?.disabled
      }
    };
    await reset();
    return metrics;
  };

  const runToggle = async () => {
    pauseClock();
    await reset();
    const el = getButton();
    // 组合根经原生监听绑定切换语义；舞台用同一条接线验证按钮可点击
    el.addEventListener('click', () => { toggles.current += 1; });
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    const metrics = {
      toggles: toggles.current,
      pressedShown: el.getAttribute('aria-pressed')
    };
    await reset();
    return metrics;
  };

  const runKeyboard = async () => {
    pauseClock();
    await reset();
    const el = getButton();
    el.addEventListener('click', () => { toggles.current += 1; });
    el.focus();
    dispatchKey(el, 'keydown', 'Enter');
    el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true, cancelable: true }));
    const metrics = { togglesAfterEnter: toggles.current };
    await reset();
    return metrics;
  };

  const runCleanup = async () => {
    pauseClock();
    await reset();
    const before = engineCounts(engine);
    flushSync(() => setMounted(false));
    await nextTick();
    engine.advance(0.2);
    const metrics = { before, after: engineCounts(engine), released: released(before, engineCounts(engine)) };
    flushSync(() => setMounted(true));
    await nextTick();
    return metrics;
  };

  const runCases = async () => ({
    visibility: await runVisibility(),
    toggle: await runToggle(),
    keyboard: await runKeyboard(),
    'unmount-cleanup': await runCleanup()
  });

  useImperativeHandle(ref, () => ({ runAll: () => harness.runAll({ reset, cases: runCases }) }));

  return (
    <div className="wb-stage" data-wb-stage="overdue-trigger" ref={rootRef}>
      <div className="wb-demo wb-demo-button">
        {mounted ? (
          <Profiler id="overdue-trigger" onRender={harness.onRender}>
            <OverdueTrigger
              key={remountKey}
              count={state.count}
              active={state.active}
              visible={state.visible}
            />
          </Profiler>
        ) : (
          <span className="wb-muted">组件已卸载</span>
        )}
      </div>
      {harness.results ? <pre className="wb-results" data-wb-results="">{JSON.stringify(harness.results, null, 2)}</pre> : null}
    </div>
  );
}

function TagRailStage({ onResults, ref }) {
  const rootRef = useRef(null);
  const [railKey, setRailKey] = useState('completed');
  const [mounted, setMounted] = useState(true);
  const [remountKey, setRemountKey] = useState(0);
  const harness = useStageHarness({ schema: 'gboard-workbench-tag-rail/1', component: 'Tag Rail', onResults });
  const toggles = useRef([]);
  const RAIL_CARDS = [
    { id: 'r1', tagId: 'work' },
    { id: 'r2', tagId: 'heart' }
  ];
  const LABELS = { pending: '今日待办', completed: '今日已完成' };

  const getPane = () => rootRef.current?.querySelector('[data-module="tag-rail"]') ?? null;
  const reset = async () => {
    toggles.current = [];
    railPress.settle(1);
    flushSync(() => {
      setRailKey('completed');
      setMounted(true);
      setRemountKey(key => key + 1);
    });
    await nextTick();
    harness.renderCount.current = 0;
  };

  const runPress = async () => {
    pauseClock();
    await reset();
    const pane = getPane();
    pane.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true, cancelable: true }));
    engine.advance(0.1);
    const pressed = railPress.x;
    pane.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true }));
    engine.advance(0.6);
    const metrics = {
      pressedScale: Number(pressed.toFixed(3)),
      releasedScale: Number(railPress.x.toFixed(3))
    };
    await reset();
    return metrics;
  };

  const runToggle = async () => {
    pauseClock();
    await reset();
    getPane().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    const clicked = [...toggles.current];
    getPane().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    const metrics = {
      clicked,
      keyboardKeepFocus: toggles.current.at(-1),
      railKeyAfterClick: rootRef.current?.querySelector('[data-rail-key]')?.dataset.railKey,
      label: getPane()?.getAttribute('aria-label')
    };
    await reset();
    return metrics;
  };

  const runCleanup = async () => {
    pauseClock();
    await reset();
    const before = engineCounts(engine);
    flushSync(() => setMounted(false));
    await nextTick();
    engine.advance(0.2);
    const metrics = { before, after: engineCounts(engine), released: released(before, engineCounts(engine)) };
    flushSync(() => setMounted(true));
    await nextTick();
    return metrics;
  };

  const runCases = async () => ({
    'press-release': await runPress(),
    toggle: await runToggle(),
    'unmount-cleanup': await runCleanup()
  });

  useImperativeHandle(ref, () => ({ runAll: () => harness.runAll({ reset, cases: runCases }) }));

  return (
    <div className="wb-stage" data-wb-stage="tag-rail" ref={rootRef}>
      <div className="wb-demo">
        {mounted ? (
          <Profiler id="tag-rail" onRender={harness.onRender}>
            <TagRail
              key={remountKey}
              railKey={railKey}
              label={LABELS[railKey]}
              cards={RAIL_CARDS}
              onToggle={keepFocus => {
                toggles.current.push(keepFocus);
                setRailKey(key => (key === 'pending' ? 'completed' : 'pending'));
              }}
            />
          </Profiler>
        ) : (
          <span className="wb-muted">组件已卸载</span>
        )}
      </div>
      {harness.results ? <pre className="wb-results" data-wb-results="">{JSON.stringify(harness.results, null, 2)}</pre> : null}
    </div>
  );
}

function AnalogClockStage({ onResults, ref }) {
  const rootRef = useRef(null);
  const reads = useRef({ value: '09:00' });
  const [mounted, setMounted] = useState(true);
  const [remountKey, setRemountKey] = useState(0);
  const [session, setSession] = useState(() => makeClockSession('09:00', {}, value => { reads.current.value = value; }));
  const harness = useStageHarness({ schema: 'gboard-workbench-analog-clock/1', component: 'Analog Clock', onResults });

  const reset = async (start = '09:00', options = {}) => {
    flushSync(() => {
      setSession(makeClockSession(start, options, value => { reads.current.value = value; }));
      setMounted(true);
      setRemountKey(key => key + 1);
    });
    await nextTick();
    harness.renderCount.current = 0;
  };
  const face = () => rootRef.current.querySelector('.analog-face');
  const readout = part => rootRef.current.querySelector(`[data-clock-part="${part}"]`);
  const labels = () => [readout('hour').getAttribute('aria-label'), readout('minute').getAttribute('aria-label')];
  const fireClick = el => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  const fireKey = (el, key) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  const fireWheel = (el, deltaY, timeStamp) => {
    const event = new WheelEvent('wheel', { deltaY, deltaX: 0, deltaMode: 0, cancelable: true });
    Object.defineProperty(event, 'timeStamp', { value: timeStamp });
    el.dispatchEvent(event);
  };

  const runAllDay = async () => {
    pauseClock();
    await reset();
    const initial = { pressed: face().getAttribute('aria-pressed'), labels: labels() };
    fireClick(face());
    for (let i = 0; i < 90; i += 1) frame();
    const allDay = { pressed: face().getAttribute('aria-pressed'), labels: labels() };
    fireWheel(face(), -120, 1000);
    engine.advance(2);
    const metrics = {
      initial,
      allDay,
      awake: { pressed: face().getAttribute('aria-pressed'), labels: labels(), value: reads.current.value }
    };
    await reset();
    return metrics;
  };

  const runFiveMinuteStep = async () => {
    pauseClock();
    await reset('23:55');
    fireWheel(face(), -120, 1000);
    const crossHour = { labels: labels(), value: reads.current.value };
    fireWheel(face(), 120, 1300);
    engine.advance(2);
    const metrics = {
      crossHour,
      stepBack: { labels: labels(), value: reads.current.value }
    };
    await reset();
    return metrics;
  };

  const runLinkage = async () => {
    pauseClock();
    await reset('23:55');
    fireClick(readout('hour'));
    fireKey(readout('hour'), 'ArrowDown');
    const hourStep = { labels: labels(), value: reads.current.value };
    fireClick(readout('minute'));
    fireKey(readout('minute'), 'ArrowDown');
    const minuteCarry = { labels: labels(), value: reads.current.value };
    engine.advance(2);
    const metrics = { hourStep, minuteCarry, expanded: readout('hour').getAttribute('aria-expanded') };
    await reset();
    return metrics;
  };

  const runReminderMinute = async () => {
    pauseClock();
    await reset('12:59', { allowAllDay: false, minuteStep: 1 });
    fireClick(readout('minute'));
    fireKey(readout('minute'), 'ArrowDown');
    const minuteCarry = { labels: labels(), value: reads.current.value };
    fireKey(readout('minute'), 'ArrowUp');
    const metrics = {
      faceLabel: face().getAttribute('aria-label'),
      pressedAbsent: face().hasAttribute('aria-pressed'),
      minuteCarry,
      minuteBack: { labels: labels(), value: reads.current.value }
    };
    await reset();
    return metrics;
  };

  const runReduced = async () => {
    pauseClock();
    await reset();
    engine.setReduceMotion(true);
    fireClick(face());
    const metrics = {
      pressed: face().getAttribute('aria-pressed'),
      labels: labels(),
      value: reads.current.value
    };
    engine.setReduceMotion(false);
    await reset();
    return metrics;
  };

  const runCleanup = async () => {
    pauseClock();
    await reset();
    fireClick(face());
    frame();
    frame();
    const before = engineCounts(engine);
    flushSync(() => setMounted(false));
    await nextTick();
    const afterUnmount = engineCounts(engine);
    engine.advance(0.2);
    const metrics = { before, afterUnmount, afterTimers: engineCounts(engine), released: released(before, engineCounts(engine)) };
    flushSync(() => setMounted(true));
    await nextTick();
    return metrics;
  };

  const runCases = async () => ({
    'all-day-toggle': await runAllDay(),
    'five-minute-step': await runFiveMinuteStep(),
    'hour-minute-linkage': await runLinkage(),
    'reminder-minute': await runReminderMinute(),
    'reduced-motion': await runReduced(),
    'unmount-cleanup': await runCleanup()
  });

  useImperativeHandle(ref, () => ({ runAll: () => harness.runAll({ reset, cases: runCases }) }));

  return (
    <div className="wb-stage" data-wb-stage="analog-clock" ref={rootRef}>
      <div className="wb-demo wb-demo-button">
        {mounted ? (
          <Profiler id="analog-clock" onRender={harness.onRender}>
            <AnalogClock
              key={remountKey}
              clock={session.clock}
              allowAllDay={session.allowAllDay}
            />
          </Profiler>
        ) : (
          <span className="wb-muted">组件已卸载</span>
        )}
      </div>
      <div className="wb-row">
        <span className="wb-tag">读数 {reads.current.value}</span>
      </div>
      {harness.results ? <pre className="wb-results" data-wb-results="">{JSON.stringify(harness.results, null, 2)}</pre> : null}
    </div>
  );
}

function AlertSwitchStage({ onResults, ref }) {
  const rootRef = useRef(null);
  const [mounted, setMounted] = useState(true);
  const [remountKey, setRemountKey] = useState(0);
  const [draft, setDraft] = useState(() => makeEditorDraft());
  const harness = useStageHarness({ schema: 'gboard-workbench-alert-switch/1', component: 'Alert Switch', onResults });
  const controlsRef = useRef(null);
  const presentation = useRef([]);
  const draftRef = useRef(null);

  const get = selector => rootRef.current?.querySelector(selector) ?? null;
  const pull = key => get(`[data-schedule-card="${key}"]`);
  const card = () => get('#scheduleCard');
  const controls = () => controlsRef.current;
  const reset = async (initial = {}) => {
    presentation.current = [];
    // 用例经 draftRef 读真源：闭包捕获的 draft 在 reset 换新后会过期
    draftRef.current = makeEditorDraft(initial);
    flushSync(() => {
      setDraft(draftRef.current);
      setMounted(true);
      setRemountKey(key => key + 1);
    });
    await nextTick();
    harness.renderCount.current = 0;
  };
  const fireClick = el => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));

  const runScheduleToggle = async () => {
    pauseClock();
    await reset();
    const calendar = get('#scheduleCalendar');
    fireClick(calendar);
    const on = {
      pressed: calendar.getAttribute('aria-pressed'),
      scheduled: draftRef.current.snapshot().scheduled,
      bellDisabled: get('#btnNotifyOnce').disabled
    };
    fireClick(calendar);
    const metrics = {
      on,
      off: { pressed: calendar.getAttribute('aria-pressed'), scheduled: draftRef.current.snapshot().scheduled }
    };
    await reset();
    return metrics;
  };

  const runBell = async () => {
    pauseClock();
    await reset({ scheduled: true });
    const bell = get('#btnNotifyOnce');
    fireClick(bell);
    const on = {
      pressed: bell.getAttribute('aria-pressed'),
      notifyOnce: draftRef.current.snapshot().notifyOnce,
      reminderDate: draftRef.current.snapshot().reminderDate,
      reminderTime: draftRef.current.snapshot().reminderTime
    };
    fireClick(bell);
    const metrics = {
      on,
      off: { pressed: bell.getAttribute('aria-pressed'), notifyOnce: draftRef.current.snapshot().notifyOnce }
    };
    await reset();
    return metrics;
  };

  const runOpenCard = async () => {
    pauseClock();
    await reset();
    fireClick(pull('due'));
    const flight = controls()?.motion().card ?? null;
    const opening = { target: flight?.target ?? null };
    for (let i = 0; i < 90; i += 1) frame();
    const metrics = {
      opening,
      settled: flight?.value ?? null,
      cardInert: card()?.inert,
      expanded: pull('due').getAttribute('aria-expanded')
    };
    await reset();
    return metrics;
  };

  const runModeSwitch = async () => {
    pauseClock();
    await reset();
    draftRef.current.change({ field: 'type', value: 'rule' });
    controls()?.syncMode();
    const mode = controls()?.motion().mode ?? null;
    for (let i = 0; i < 90; i += 1) frame();
    const recurring = {
      target: mode?.target ?? null,
      onceInert: get('[data-schedule-mode="once"]')?.inert,
      recurringInert: get('[data-schedule-mode="recurring"]')?.inert,
      kind: draftRef.current.snapshot().scheduleKind
    };
    draftRef.current.change({ field: 'type', value: 'once' });
    controls()?.syncMode();
    for (let i = 0; i < 90; i += 1) frame();
    const metrics = {
      recurring,
      once: {
        target: mode?.target ?? null,
        onceInert: get('[data-schedule-mode="once"]')?.inert,
        recurringInert: get('[data-schedule-mode="recurring"]')?.inert
      }
    };
    await reset();
    return metrics;
  };

  const runReduced = async () => {
    pauseClock();
    await reset();
    engine.setReduceMotion(true);
    const calendar = get('#scheduleCalendar');
    fireClick(calendar);
    const metrics = {
      pressed: calendar.getAttribute('aria-pressed'),
      scheduled: draftRef.current.snapshot().scheduled
    };
    engine.setReduceMotion(false);
    await reset();
    return metrics;
  };

  const runCleanup = async () => {
    pauseClock();
    await reset();
    fireClick(pull('due'));
    frame();
    frame();
    const before = engineCounts(engine);
    flushSync(() => setMounted(false));
    await nextTick();
    const afterUnmount = engineCounts(engine);
    engine.advance(0.2);
    const metrics = { before, afterUnmount, afterTimers: engineCounts(engine), released: released(before, engineCounts(engine)) };
    flushSync(() => setMounted(true));
    await nextTick();
    return metrics;
  };

  const runCases = async () => ({
    'schedule-toggle': await runScheduleToggle(),
    'bell-toggle': await runBell(),
    'open-due-card': await runOpenCard(),
    'mode-switch': await runModeSwitch(),
    'reduced-motion': await runReduced(),
    'unmount-cleanup': await runCleanup()
  });

  useImperativeHandle(ref, () => ({ runAll: () => harness.runAll({ reset, cases: runCases }) }));

  return (
    <div className="wb-stage" data-wb-stage="alert-switch" ref={rootRef}>
      <div className="wb-demo">
        {mounted ? (
          <Profiler id="alert-switch" onRender={harness.onRender}>
            <AlertSwitch
              key={remountKey}
              draft={draft}
              controlsRef={controlsRef}
              setPresentation={(opacity, inert) => { presentation.current.push([opacity, inert]); }}
            />
          </Profiler>
        ) : (
          <span className="wb-muted">组件已卸载</span>
        )}
      </div>
      <div className="wb-row">
        <span className="wb-tag">排期 {String(draft.snapshot().scheduled)} · 单次提醒 {String(draft.snapshot().notifyOnce)}</span>
      </div>
      {harness.results ? <pre className="wb-results" data-wb-results="">{JSON.stringify(harness.results, null, 2)}</pre> : null}
    </div>
  );
}

function TagPickerStage({ onResults, ref }) {
  const rootRef = useRef(null);
  const [mounted, setMounted] = useState(true);
  const [remountKey, setRemountKey] = useState(0);
  const [draft, setDraft] = useState(() => makeEditorDraft());
  const harness = useStageHarness({ schema: 'gboard-workbench-tag-picker/1', component: 'Tag Picker', onResults });
  const draftRef = useRef(null);

  const pill = id => rootRef.current?.querySelector(`[data-tag-id="${id}"]`) ?? null;
  const reset = async (tagId = 'default') => {
    // 用例经 draftRef 读真源：闭包捕获的 draft 在 reset 换新后会过期
    draftRef.current = makeEditorDraft({ tagId });
    flushSync(() => {
      setDraft(draftRef.current);
      setMounted(true);
      setRemountKey(key => key + 1);
    });
    await nextTick();
    harness.renderCount.current = 0;
  };
  const fireClick = el => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

  const runSelect = async () => {
    pauseClock();
    await reset();
    fireClick(pill('health'));
    const metrics = {
      tagId: draftRef.current.snapshot().tagId,
      healthPressed: pill('health')?.getAttribute('aria-pressed'),
      defaultPressed: pill('default')?.getAttribute('aria-pressed'),
      selectedClasses: pill('health')?.classList.contains('selected')
    };
    await reset();
    return metrics;
  };

  const runDefaultProtected = async () => {
    pauseClock();
    await reset('health');
    fireClick(pill('default'));
    const metrics = {
      tagId: draftRef.current.snapshot().tagId,
      defaultPressed: pill('default')?.getAttribute('aria-pressed'),
      defaultLabel: pill('default')?.getAttribute('aria-label'),
      pills: [...rootRef.current.querySelectorAll('[data-tag-id]')].map(el => el.dataset.tagId)
    };
    await reset();
    return metrics;
  };

  const runGhostReassign = async () => {
    pauseClock();
    await reset('ghost');
    const metrics = {
      reassigned: draftRef.current.snapshot().tagId,
      defaultPressed: pill('default')?.getAttribute('aria-pressed')
    };
    await reset();
    return metrics;
  };

  const runCleanup = async () => {
    pauseClock();
    await reset();
    fireClick(pill('health'));
    frame();
    const before = engineCounts(engine);
    flushSync(() => setMounted(false));
    await nextTick();
    const afterUnmount = engineCounts(engine);
    engine.advance(0.2);
    const metrics = { before, afterUnmount, afterTimers: engineCounts(engine), released: released(before, engineCounts(engine)) };
    flushSync(() => setMounted(true));
    await nextTick();
    return metrics;
  };

  const runCases = async () => ({
    'select-tag': await runSelect(),
    'default-protected': await runDefaultProtected(),
    'missing-tag-reassigns-default': await runGhostReassign(),
    'unmount-cleanup': await runCleanup()
  });

  useImperativeHandle(ref, () => ({ runAll: () => harness.runAll({ reset, cases: runCases }) }));

  return (
    <div className="wb-stage" data-wb-stage="tag-picker" ref={rootRef}>
      <div className="wb-demo wb-demo-tag-picker">
        {mounted ? (
          <Profiler id="tag-picker" onRender={harness.onRender}>
            <TagPicker key={remountKey} draft={draft} />
          </Profiler>
        ) : (
          <span className="wb-muted">组件已卸载</span>
        )}
      </div>
      <div className="wb-row">
        <span className="wb-tag">当前 Tag {draft.snapshot().tagId}</span>
      </div>
      {harness.results ? <pre className="wb-results" data-wb-results="">{JSON.stringify(harness.results, null, 2)}</pre> : null}
    </div>
  );
}

function AppSettingsStage({ onResults, ref }) {
  const rootRef = useRef(null);
  const [mounted, setMounted] = useState(true);
  const [remountKey, setRemountKey] = useState(0);
  const harness = useStageHarness({ schema: 'gboard-workbench-app-settings/1', component: 'App Settings', onResults });
  const prefsRef = useRef({ displayAnchor: '常驻显示器', theme: 'dark', archivePurgeDays: 30, launchAtLogin: false });
  const [prefs, setPrefs] = useState(prefsRef.current);
  const changes = useRef([]);

  const recorder = () => rootRef.current?.querySelector('#recordHotkey') ?? null;
  const group = label => rootRef.current?.querySelector(`[data-exp-selection=""][aria-label="${label}"]`) ?? null;
  const fireClick = el => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  const reset = async () => {
    changes.current = [];
    flushSync(() => {
      prefsRef.current = { displayAnchor: '常驻显示器', theme: 'dark', archivePurgeDays: 30, launchAtLogin: false };
      setPrefs(prefsRef.current);
      setMounted(true);
      setRemountKey(key => key + 1);
    });
    await nextTick();
    harness.renderCount.current = 0;
  };

  const runPrefSelect = async () => {
    pauseClock();
    await reset();
    const theme = group('外观');
    const before = [...theme.querySelectorAll('.seg-pill')].map(pill => pill.getAttribute('aria-pressed'));
    fireClick([...theme.querySelectorAll('.seg-pill')][2]);
    const afterSelect = {
      changed: changes.current,
      pressed: [...theme.querySelectorAll('.seg-pill')].map(pill => pill.getAttribute('aria-pressed')),
      value: prefsRef.current.theme
    };
    const samePill = [...theme.querySelectorAll('.seg-pill')][2];
    fireClick(samePill);
    fireClick(samePill);
    const metrics = {
      before,
      ...afterSelect,
      pressedAfterRepeat: [...theme.querySelectorAll('.seg-pill')].map(pill => pill.getAttribute('aria-pressed')),
      callbacksAfterRepeat: changes.current.length
    };
    await reset();
    return metrics;
  };

  const runHotkeyRecord = async () => {
    pauseClock();
    await reset();
    const el = recorder();
    fireClick(el);
    const recording = { pressed: el.getAttribute('aria-pressed'), text: el.textContent, cls: el.classList.contains('key-recording') };
    el.dispatchEvent(new FocusEvent('blur'));
    const metrics = {
      recording,
      stopped: { pressed: el.getAttribute('aria-pressed'), text: el.textContent, cls: el.classList.contains('key-recording') }
    };
    await reset();
    return metrics;
  };

  const runPreviewCapture = async () => {
    pauseClock();
    await reset();
    const el = recorder();
    fireClick(el);
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true, cancelable: true }));
    await nextTick();
    await nextTick();
    const metrics = {
      stoppedAfterCapture: el.getAttribute('aria-pressed') === 'false' && !el.classList.contains('key-recording')
    };
    await reset();
    return metrics;
  };

  const runReduced = async () => {
    pauseClock();
    await reset();
    engine.setReduceMotion(true);
    fireClick([...group('开机自启').querySelectorAll('.seg-pill')][1]);
    const metrics = {
      value: prefsRef.current.launchAtLogin,
      pressed: [...group('开机自启').querySelectorAll('.seg-pill')].map(pill => pill.getAttribute('aria-pressed'))
    };
    engine.setReduceMotion(false);
    await reset();
    return metrics;
  };

  const runCleanup = async () => {
    pauseClock();
    await reset();
    fireClick([...group('开机自启').querySelectorAll('.seg-pill')][1]);
    frame();
    const before = engineCounts(engine);
    flushSync(() => setMounted(false));
    await nextTick();
    const afterUnmount = engineCounts(engine);
    engine.advance(0.2);
    const metrics = { before, afterUnmount, afterTimers: engineCounts(engine), released: released(before, engineCounts(engine)) };
    flushSync(() => setMounted(true));
    await nextTick();
    return metrics;
  };

  const runCases = async () => ({
    'pref-select-idempotent': await runPrefSelect(),
    'hotkey-record': await runHotkeyRecord(),
    'preview-capture': await runPreviewCapture(),
    'reduced-motion': await runReduced(),
    'unmount-cleanup': await runCleanup()
  });

  useImperativeHandle(ref, () => ({ runAll: () => harness.runAll({ reset, cases: runCases }) }));

  return (
    <div className="wb-stage" data-wb-stage="app-settings" ref={rootRef}>
      <div className="wb-demo wb-demo-settings">
        {mounted ? (
          <Profiler id="app-settings" onRender={harness.onRender}>
            <AppSettings
              key={remountKey}
              hotkey="⌃⌥Space"
              permissionLabel="已授权"
              dataDirectory="~/Library/Application Support/Gboard"
              prefs={prefs}
              displayGroups={[
                { key: 'displayAnchor', label: '显示位置', options: [{ key: '常驻显示器', label: '常驻显示器' }, { key: '当前光标屏', label: '当前光标屏' }] },
                { key: 'theme', label: '外观', options: [{ key: 'system', label: '跟随系统' }, { key: 'dark', label: '深色' }, { key: 'light', label: '浅色' }] }
              ]}
              systemGroups={[
                { key: 'archivePurgeDays', label: '归档自动清理', options: [{ key: 0, label: '手动' }, { key: 14, label: '14 天' }, { key: 30, label: '30 天' }] },
                { key: 'launchAtLogin', label: '开机自启', options: [{ key: false, label: '关' }, { key: true, label: '开' }] }
              ]}
              onPrefChange={(key, value) => {
                changes.current.push({ key, value });
                prefsRef.current = { ...prefsRef.current, [key]: value };
                setPrefs(prefsRef.current);
              }}
              onResetFrame={() => { changes.current.push({ key: 'resetFrame' }); }}
              onExitPreview={() => { changes.current.push({ key: 'exitPreview' }); }}
              stopRecording={() => {
                const el = recorder();
                el?.classList.remove('key-recording');
                el?.setAttribute('aria-pressed', 'false');
                if (el) el.textContent = prefsRef.current.hotkey;
              }}
            />
          </Profiler>
        ) : (
          <span className="wb-muted">组件已卸载</span>
        )}
      </div>
      <div className="wb-row">
        <span className="wb-tag">外观 {prefs.theme} · 自启 {String(prefs.launchAtLogin)}</span>
      </div>
      {harness.results ? <pre className="wb-results" data-wb-results="">{JSON.stringify(harness.results, null, 2)}</pre> : null}
    </div>
  );
}

function ArchiveBoxStage({ onResults, ref }) {
  const rootRef = useRef(null);
  const [mounted, setMounted] = useState(true);
  const [remountKey, setRemountKey] = useState(0);
  const harness = useStageHarness({ schema: 'gboard-workbench-archive-box/1', component: 'Archive Box', onResults });
  const confirms = useRef(0);
  const feedbacks = useRef(0);
  const SECTIONS = [
    { key: 'inactive', label: '已停用 / 已归档', records: [{ id: 'staged-a', title: '停用的服药提醒', status: 'archived', tagId: 'health' }] },
    { key: 'history', label: '历史已完成', records: [{ id: 'staged-b', title: '已完成的历史事项', status: 'completed', completedAt: '2026-12-03T10:00:00', tagId: 'work' }] }
  ];

  const purge = () => rootRef.current?.querySelector('[data-purge-archive] button') ?? null;
  const cards = () => [...(rootRef.current?.querySelectorAll('.ex-card') ?? [])];
  const reset = async () => {
    confirms.current = 0;
    feedbacks.current = 0;
    flushSync(() => {
      setMounted(true);
      setRemountKey(key => key + 1);
    });
    await nextTick();
    harness.renderCount.current = 0;
  };

  const runSections = async () => {
    pauseClock();
    await reset();
    const metrics = {
      sections: [...rootRef.current.querySelectorAll('.record-section h3')].map(node => node.textContent),
      cardIds: cards().map(card => card.dataset.cardId),
      restoreButtons: rootRef.current.querySelectorAll('[data-restore-record]').length,
      purgeMounted: Boolean(purge())
    };
    await reset();
    return metrics;
  };

  const runReleaseCancels = async () => {
    pauseClock();
    await reset();
    const el = purge();
    dispatchPointer(el, 'pointerdown');
    for (let i = 0; i < 20; i += 1) frame();
    const midOffset = el.querySelector('.hold-ring-prog')?.style.strokeDashoffset ?? null;
    dispatchPointer(el, 'pointerup');
    for (let i = 0; i < 4; i += 1) frame();
    const metrics = {
      midOffset,
      confirms: confirms.current,
      holdingClassGone: !el.classList.contains('holding')
    };
    await reset();
    return metrics;
  };

  const runThreshold = async () => {
    pauseClock();
    await reset();
    const el = purge();
    dispatchPointer(el, 'pointerdown');
    engine.advance(0.79);
    const beforeThreshold = confirms.current;
    engine.advance(0.02);
    const atThreshold = confirms.current;
    for (let i = 0; i < 60; i += 1) frame();
    const metrics = {
      confirmsBeforeThreshold: beforeThreshold,
      confirmsAtThreshold: atThreshold,
      feedbackEnds: feedbacks.current
    };
    await reset();
    return metrics;
  };

  const runReduced = async () => {
    pauseClock();
    await reset();
    engine.setReduceMotion(true);
    const el = purge();
    dispatchPointer(el, 'pointerdown');
    engine.advance(0.9);
    for (let i = 0; i < 60; i += 1) frame();
    const metrics = { confirms: confirms.current };
    engine.setReduceMotion(false);
    await reset();
    return metrics;
  };

  const runCleanup = async () => {
    pauseClock();
    await reset();
    dispatchPointer(purge(), 'pointerdown');
    engine.advance(0.3);
    const before = engineCounts(engine);
    flushSync(() => setMounted(false));
    await nextTick();
    engine.advance(0.5);
    const metrics = { before, after: engineCounts(engine), released: released(before, engineCounts(engine)) };
    flushSync(() => setMounted(true));
    await nextTick();
    return metrics;
  };

  const runCases = async () => ({
    'section-render': await runSections(),
    'release-cancels': await runReleaseCancels(),
    'threshold-commits-once': await runThreshold(),
    'reduced-motion': await runReduced(),
    'unmount-cleanup': await runCleanup()
  });

  useImperativeHandle(ref, () => ({ runAll: () => harness.runAll({ reset, cases: runCases }) }));

  return (
    <div className="wb-stage" data-wb-stage="archive-box" ref={rootRef}>
      <div className="wb-demo">
        {mounted ? (
          <Profiler id="archive-box" onRender={harness.onRender}>
            <ArchiveBox
              key={remountKey}
              sections={SECTIONS}
              onConfirmPurge={() => { confirms.current += 1; }}
              onFeedbackEndPurge={() => { feedbacks.current += 1; }}
              onTeardownPurge={() => {}}
            />
          </Profiler>
        ) : (
          <span className="wb-muted">组件已卸载</span>
        )}
      </div>
      <div className="wb-row">
        <span className="wb-tag">确认 {confirms.current} · 反馈结束 {feedbacks.current}</span>
      </div>
      {harness.results ? <pre className="wb-results" data-wb-results="">{JSON.stringify(harness.results, null, 2)}</pre> : null}
    </div>
  );
}

function PlansStage({ onResults, ref }) {
  const rootRef = useRef(null);
  const [mounted, setMounted] = useState(true);
  const [remountKey, setRemountKey] = useState(0);
  const harness = useStageHarness({ schema: 'gboard-workbench-plans/1', component: 'Plans', onResults });
  const RULES = [
    { id: 'staged-rule', title: '每日拉伸', schedule: { kind: 'daily', time: '07:30' }, status: 'active', tagId: 'health' },
    { id: 'staged-rule-weekly', title: '每周复盘', schedule: { kind: 'weekly', weekdays: [1], time: '20:00' }, status: 'active', tagId: 'work' }
  ];
  const FUTURE = [{ id: 'staged-future', title: '预约牙科复查', scheduledAt: '2026-12-25T10:00:00', status: 'open', tagId: 'default' }];

  const reset = async () => {
    flushSync(() => {
      setMounted(true);
      setRemountKey(key => key + 1);
    });
    await nextTick();
    harness.renderCount.current = 0;
  };
  const clickHead = async cardId => {
    rootRef.current.querySelector(`[data-card-id="${cardId}"] .ex-head`)
      .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await nextTick();
  };

  const runSections = async () => {
    pauseClock();
    await reset();
    const metrics = {
      sections: [...rootRef.current.querySelectorAll('.record-section h3')].map(node => node.textContent),
      ruleCards: [...rootRef.current.querySelectorAll('[data-list="rules"] .ex-card')].map(card => card.dataset.cardId),
      disableLabel: rootRef.current.querySelector('[data-list="rules"] [data-hold-archive] button')?.getAttribute('aria-label'),
      futureLabel: rootRef.current.querySelector('[data-list="future"] [data-hold-archive] button')?.getAttribute('aria-label'),
      editButtons: rootRef.current.querySelectorAll('[data-edit-event]').length
    };
    await reset();
    return metrics;
  };

  const runFocus = async () => {
    pauseClock();
    await reset();
    await clickHead('rule:staged-rule');
    for (let i = 0; i < 60; i += 1) frame();
    const metrics = {
      expanded: rootRef.current.querySelector('[data-card-id="rule:staged-rule"]').classList.contains('expanded'),
      recessed: rootRef.current.querySelector('[data-card-id="rule:staged-rule-weekly"]').classList.contains('recessed'),
      actionsShown: Number(rootRef.current.querySelector('[data-card-id="rule:staged-rule"] [data-card-actions], [data-card-id="rule:staged-rule"] .ex-more')?.style.opacity ?? 0) > 0.25
    };
    await reset();
    return metrics;
  };

  const runCleanup = async () => {
    pauseClock();
    await reset();
    await clickHead('rule:staged-rule');
    frame();
    const before = engineCounts(engine);
    flushSync(() => setMounted(false));
    await nextTick();
    engine.advance(0.2);
    const metrics = { before, after: engineCounts(engine), released: released(before, engineCounts(engine)) };
    flushSync(() => setMounted(true));
    await nextTick();
    return metrics;
  };

  const runCases = async () => ({
    'section-render': await runSections(),
    'focus-expansion': await runFocus(),
    'unmount-cleanup': await runCleanup()
  });

  useImperativeHandle(ref, () => ({ runAll: () => harness.runAll({ reset, cases: runCases }) }));

  return (
    <div className="wb-stage" data-wb-stage="plans" ref={rootRef}>
      <div className="wb-demo">
        {mounted ? (
          <Profiler id="plans" onRender={harness.onRender}>
            <Plans
              key={remountKey}
              sections={[
                { key: 'rules', label: '循环计划', records: RULES },
                { key: 'future', label: '未来事项', records: FUTURE }
              ]}
            />
          </Profiler>
        ) : (
          <span className="wb-muted">组件已卸载</span>
        )}
      </div>
      {harness.results ? <pre className="wb-results" data-wb-results="">{JSON.stringify(harness.results, null, 2)}</pre> : null}
    </div>
  );
}

function OverdueBoardStage({ onResults, ref }) {
  const rootRef = useRef(null);
  const [mounted, setMounted] = useState(true);
  const [remountKey, setRemountKey] = useState(0);
  const harness = useStageHarness({ schema: 'gboard-workbench-overdue-board/1', component: 'Overdue Board', onResults });
  const confirms = useRef(0);
  const OVERDUE = [
    { id: 'e1', title: '未还的书籍', dueAt: '2026-12-01T18:00:00', status: 'open', tagId: 'default' },
    { id: 'e4', title: '逾期缴费', dueAt: '2026-11-20T09:00:00', status: 'open', tagId: 'work' }
  ];

  const completeButton = () => rootRef.current?.querySelector('[data-hold-complete] button') ?? null;
  const reset = async () => {
    confirms.current = 0;
    flushSync(() => {
      setMounted(true);
      setRemountKey(key => key + 1);
    });
    await nextTick();
    harness.renderCount.current = 0;
  };

  const runList = async () => {
    pauseClock();
    await reset();
    const metrics = {
      title: rootRef.current.querySelector('.subview-title.overdue-title')?.textContent,
      cards: [...rootRef.current.querySelectorAll('[data-list="overdue"] .ex-card')].map(card => card.dataset.cardId),
      allOverdueClass: [...rootRef.current.querySelectorAll('.ex-card')].every(card => card.classList.contains('overdue')),
      completeLabels: [...rootRef.current.querySelectorAll('[data-hold-complete] button')].map(button => button.getAttribute('aria-label'))
    };
    await reset();
    return metrics;
  };

  const runReleaseCancels = async () => {
    pauseClock();
    await reset();
    const el = completeButton();
    dispatchPointer(el, 'pointerdown');
    for (let i = 0; i < 20; i += 1) frame();
    const midOffset = el.querySelector('.hold-ring-prog')?.style.strokeDashoffset ?? null;
    dispatchPointer(el, 'pointerup');
    for (let i = 0; i < 4; i += 1) frame();
    const metrics = {
      midOffset,
      confirms: confirms.current,
      holdingClassGone: !el.classList.contains('holding')
    };
    await reset();
    return metrics;
  };

  const runCleanup = async () => {
    pauseClock();
    await reset();
    dispatchPointer(completeButton(), 'pointerdown');
    engine.advance(0.3);
    const before = engineCounts(engine);
    flushSync(() => setMounted(false));
    await nextTick();
    engine.advance(1);
    const metrics = { before, after: engineCounts(engine), released: released(before, engineCounts(engine)) };
    flushSync(() => setMounted(true));
    await nextTick();
    return metrics;
  };

  const runCases = async () => ({
    'list-render': await runList(),
    'release-cancels': await runReleaseCancels(),
    'unmount-cleanup': await runCleanup()
  });

  useImperativeHandle(ref, () => ({ runAll: () => harness.runAll({ reset, cases: runCases }) }));

  return (
    <div className="wb-stage" data-wb-stage="overdue-board" ref={rootRef}>
      <div className="wb-demo">
        {mounted ? (
          <Profiler id="overdue-board" onRender={harness.onRender}>
            <OverdueBoard key={remountKey} records={OVERDUE} />
          </Profiler>
        ) : (
          <span className="wb-muted">组件已卸载</span>
        )}
      </div>
      <div className="wb-row">
        <span className="wb-tag">打卡确认 {confirms.current}</span>
      </div>
      {harness.results ? <pre className="wb-results" data-wb-results="">{JSON.stringify(harness.results, null, 2)}</pre> : null}
    </div>
  );
}

function EventEditorStage({ onResults, ref }) {
  const rootRef = useRef(null);
  const [mounted, setMounted] = useState(true);
  const [remountKey, setRemountKey] = useState(0);
  const [draft, setDraft] = useState(() => makeEditorDraft());
  const draftRef = useRef(draft);
  const submissionRef = useRef(null);
  const harness = useStageHarness({ schema: 'gboard-workbench-event-editor/1', component: 'Event Editor', onResults });

  const get = selector => rootRef.current?.querySelector(selector) ?? null;
  const fireClick = el => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  const setInput = (el, value) => {
    el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const submit = () => get('#eventForm')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  const reset = async () => {
    draftRef.current = makeEditorDraft();
    submissionRef.current = null;
    flushSync(() => {
      setDraft(draftRef.current);
      setMounted(true);
      setRemountKey(key => key + 1);
    });
    await nextTick();
    harness.renderCount.current = 0;
  };

  const runSkeleton = async () => {
    pauseClock();
    await reset();
    const metrics = {
      typeSwitch: get('.editor-type-slot [role="switch"]')?.getAttribute('aria-label'),
      save: get('#btnEditorSave')?.getAttribute('aria-label'),
      tagPicker: Boolean(get('[data-module="tag-picker"]')),
      alertSwitch: Boolean(get('[data-module="alert-switch"]'))
    };
    await reset();
    return metrics;
  };

  const runCompose = async () => {
    pauseClock();
    await reset();
    fireClick(get('[data-module="tag-picker"] [data-tag-id="health"]'));
    const note = get('#edNote');
    setInput(note, '**重点**');
    note.focus();
    note.blur();
    const preview = get('#edNotePreview');
    const shown = { hidden: preview.hidden, text: preview.textContent };
    fireClick(preview);
    const metrics = {
      tagId: draftRef.current.snapshot().tagId,
      note: draftRef.current.snapshot().note,
      preview: shown,
      editingRestored: !note.hidden && document.activeElement === note
    };
    await reset();
    return metrics;
  };

  const runSaveValidation = async () => {
    pauseClock();
    await reset();
    setInput(get('#edTitle'), '');
    submit();
    const invalid = {
      message: get('#editorError')?.textContent,
      hidden: get('#editorError')?.hidden,
      titleInvalid: get('#edTitle')?.getAttribute('aria-invalid')
    };
    setInput(get('#edTitle'), '工作台保存');
    submit();
    const submitted = submissionRef.current?.prepared;
    const busy = {
      disabled: get('#btnEditorSave')?.disabled,
      ariaBusy: get('#btnEditorSave')?.getAttribute('aria-busy'),
      error: get('#editorError')?.textContent,
      titleRetained: get('#edTitle')?.value
    };
    const metrics = {
      invalid,
      command: submitted?.command,
      title: submitted?.payload?.event?.title,
      busy
    };
    await reset();
    return metrics;
  };

  const runReduced = async () => {
    pauseClock();
    await reset();
    engine.setReduceMotion(true);
    fireClick(get('.editor-type-slot [role="switch"]'));
    fireClick(get('#scheduleCalendar'));
    const metrics = {
      type: draftRef.current.snapshot().type,
      scheduled: draftRef.current.snapshot().scheduled,
      calendarPressed: get('#scheduleCalendar')?.getAttribute('aria-pressed')
    };
    engine.setReduceMotion(false);
    await reset();
    return metrics;
  };

  const runCleanup = async () => {
    pauseClock();
    await reset();
    fireClick(get('[data-schedule-card="due"]'));
    frame();
    const before = engineCounts(engine);
    flushSync(() => setMounted(false));
    await nextTick();
    engine.advance(0.3);
    const after = engineCounts(engine);
    flushSync(() => setMounted(true));
    await nextTick();
    return { before, after, released: released(before, after) };
  };

  const runCases = async () => ({
    'skeleton-composition': await runSkeleton(),
    'tag-and-markdown': await runCompose(),
    'validation-and-save-state': await runSaveValidation(),
    'reduced-motion': await runReduced(),
    'unmount-cleanup': await runCleanup()
  });

  useImperativeHandle(ref, () => ({ runAll: () => harness.runAll({ reset, cases: runCases }) }));

  return (
    <div className="wb-stage" data-wb-stage="event-editor" ref={rootRef}>
      <div className="wb-demo wb-demo-event-editor">
        {mounted ? (
          <Profiler id="event-editor" onRender={harness.onRender}>
            <EventEditor
              key={remountKey}
              draft={draft}
              onSave={(prepared, controls) => {
                submissionRef.current = { prepared, controls };
                controls.setBusy(true);
                controls.showError('保存失败');
              }}
            />
          </Profiler>
        ) : (
          <span className="wb-muted">组件已卸载</span>
        )}
      </div>
      <div className="wb-row">
        <span className="wb-tag">Tag {draft.snapshot().tagId} · 类型 {draft.snapshot().type}</span>
      </div>
      {harness.results ? <pre className="wb-results" data-wb-results="">{JSON.stringify(harness.results, null, 2)}</pre> : null}
    </div>
  );
}

function DesktopBoardStage({ onResults, ref }) {
  const rootRef = useRef(null);
  const switched = useRef([]);
  const [mounted, setMounted] = useState(true);
  const [remountKey, setRemountKey] = useState(0);
  const [activeView, setActiveView] = useState('overview');
  const [overdue, setOverdue] = useState({ count: 0, active: false, visible: false });
  const harness = useStageHarness({ schema: 'gboard-workbench-desktop-board/1', component: 'Desktop Board', onResults });
  const fireClick = el => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  const reset = async () => {
    switched.current = [];
    flushSync(() => {
      setActiveView('overview');
      setOverdue({ count: 0, active: false, visible: false });
      setMounted(true);
      setRemountKey(key => key + 1);
    });
    await nextTick();
    harness.renderCount.current = 0;
  };

  const runShell = async () => {
    pauseClock();
    await reset();
    const root = rootRef.current;
    const metrics = {
      board: Boolean(root.querySelector('[data-module="desktop-board"]')),
      tabs: [...root.querySelectorAll('[role="tab"]')].map(tab => tab.getAttribute('aria-label')),
      newLabel: root.querySelector('#btnToolNew')?.getAttribute('aria-label'),
      settingsLabel: root.querySelector('#btnToolSettings')?.getAttribute('aria-label'),
      viewport: Boolean(root.querySelector('#windowViewport')),
      resizeHandles: root.querySelectorAll('.window-resize').length
    };
    await reset();
    return metrics;
  };

  const runOverdue = async () => {
    pauseClock();
    await reset();
    flushSync(() => {
      setOverdue({ count: 2, active: true, visible: true });
      setActiveView('overdue');
    });
    const button = rootRef.current.querySelector('#btnOverdueToggle');
    const wrap = rootRef.current.querySelector('#overdueTriggerWrap');
    const metrics = {
      visible: !wrap.classList.contains('hidden'),
      pressed: button.getAttribute('aria-pressed'),
      count: button.querySelector('.overdue-badge-num')?.textContent,
      newActive: rootRef.current.querySelector('#btnToolNew')?.classList.contains('active-tool')
    };
    await reset();
    return metrics;
  };

  const runNavigation = async () => {
    pauseClock();
    await reset();
    const tabs = [...rootRef.current.querySelectorAll('[role="tab"]')];
    fireClick(tabs[0]);
    for (let i = 0; i < 20; i += 1) frame();
    fireClick(tabs[1]);
    const metrics = { switched: [...switched.current], selected: tabs[1].getAttribute('aria-selected') };
    await reset();
    return metrics;
  };

  const runCleanup = async () => {
    pauseClock();
    await reset();
    fireClick(rootRef.current.querySelectorAll('[role="tab"]')[0]);
    frame();
    const before = engineCounts(engine);
    flushSync(() => setMounted(false));
    await nextTick();
    engine.advance(0.3);
    const after = engineCounts(engine);
    flushSync(() => setMounted(true));
    await nextTick();
    return { before, after, released: released(before, after) };
  };

  const runCases = async () => ({
    'shell-structure': await runShell(),
    'overdue-projection': await runOverdue(),
    'dock-navigation': await runNavigation(),
    'unmount-cleanup': await runCleanup()
  });

  useImperativeHandle(ref, () => ({ runAll: () => harness.runAll({ reset, cases: runCases }) }));

  return (
    <div className="wb-stage" data-wb-stage="desktop-board" ref={rootRef}>
      <div className="wb-demo wb-demo-desktop-board">
        {mounted ? (
          <Profiler id="desktop-board" onRender={harness.onRender}>
            <DesktopBoard
              key={remountKey}
              activeView={activeView}
              overdue={overdue}
              onOverdue={harness.countAction}
              onNew={harness.countAction}
              onSettings={harness.countAction}
              switchWindowView={key => switched.current.push(key)}
            />
          </Profiler>
        ) : (
          <span className="wb-muted">组件已卸载</span>
        )}
      </div>
      <div className="wb-row">
        <span className="wb-tag">视角切换 {switched.current.join(', ') || '—'}</span>
      </div>
      {harness.results ? <pre className="wb-results" data-wb-results="">{JSON.stringify(harness.results, null, 2)}</pre> : null}
    </div>
  );
}

function OverviewStage({ onResults, ref }) {
  const rootRef = useRef(null);
  const overviewRef = useRef(null);
  const [mounted, setMounted] = useState(true);
  const [remountKey, setRemountKey] = useState(0);
  const [activeCol, setActiveCol] = useState('pending');
  const activeColRef = useRef(activeCol);
  const actionCount = useRef(0);
  const harness = useStageHarness({ schema: 'gboard-workbench-overview/1', component: 'Overview', onResults });
  const PENDING = [
    { id: 'e1', record: { id: 'e1', title: '早间服药', note: '饭后 15 分钟', kind: 'adhoc', status: 'open', tagId: 'health' }, context: 'overview' },
    { id: 'e4', record: { id: 'e4', title: '整理书桌走线', note: '贴魔术贴扎带', kind: 'adhoc', status: 'open', tagId: 'default' }, context: 'overview' }
  ];
  const COMPLETED = [
    { id: 'e0', record: { id: 'e0', title: '已完成事项', kind: 'adhoc', status: 'completed', completedAt: '2026-12-02T09:00:00', tagId: 'work' }, context: 'overview' }
  ];
  const setColumn = col => {
    activeColRef.current = col;
    flushSync(() => setActiveCol(col));
  };
  const reset = async () => {
    activeColRef.current = 'pending';
    actionCount.current = 0;
    flushSync(() => {
      setActiveCol('pending');
      setMounted(true);
      setRemountKey(key => key + 1);
    });
    await nextTick();
    harness.renderCount.current = 0;
  };
  const fireClick = el => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

  const runColumns = async () => {
    pauseClock();
    await reset();
    const metrics = {
      railKey: rootRef.current.querySelector('[data-list="overview-rail"]')?.dataset.railKey,
      railLabel: rootRef.current.querySelector('[data-module="tag-rail"]')?.getAttribute('aria-label'),
      detailIds: [...rootRef.current.querySelectorAll('[data-list="overview-detail"] [data-card-id]')].map(node => node.dataset.cardId),
      title: rootRef.current.querySelector('.subview-title')?.textContent
    };
    await reset();
    return metrics;
  };

  const runFocus = async () => {
    pauseClock();
    await reset();
    fireClick(rootRef.current.querySelector('[data-card-id="e1"] .ex-head'));
    for (let i = 0; i < 60; i += 1) frame();
    const focused = rootRef.current.querySelector('[data-card-id="e1"]');
    const other = rootRef.current.querySelector('[data-card-id="e4"]');
    const metrics = {
      expanded: focused.dataset.expExpanded === 'true',
      recessed: other.dataset.expRecessed === 'true',
      actionsVisible: Number(focused.querySelector('[data-card-actions]')?.style.opacity || 0) > 0.25
    };
    await reset();
    return metrics;
  };

  const runColumnsSwitch = async () => {
    pauseClock();
    await reset();
    fireClick(rootRef.current.querySelector('[data-module="tag-rail"]'));
    const switched = {
      activeCol: activeColRef.current,
      title: rootRef.current.querySelector('.subview-title')?.textContent,
      cards: [...rootRef.current.querySelectorAll('[data-list="overview-detail"] [data-card-id]')].map(node => node.dataset.cardId)
    };
    for (let i = 0; i < 90; i += 1) frame();
    fireClick(rootRef.current.querySelector('[data-module="tag-rail"]'));
    const returned = { activeCol: activeColRef.current };
    for (let i = 0; i < 90; i += 1) frame();
    await reset();
    return { switched, returned };
  };

  const runReduced = async () => {
    pauseClock();
    await reset();
    engine.setReduceMotion(true);
    fireClick(rootRef.current.querySelector('[data-card-id="e1"] .ex-head'));
    for (let i = 0; i < 40; i += 1) frame();
    const metrics = { expanded: rootRef.current.querySelector('[data-card-id="e1"]')?.dataset.expExpanded === 'true' };
    engine.setReduceMotion(false);
    await reset();
    return metrics;
  };

  const runCleanup = async () => {
    pauseClock();
    await reset();
    fireClick(rootRef.current.querySelector('[data-card-id="e1"] .ex-head'));
    frame();
    const before = engineCounts(engine);
    flushSync(() => setMounted(false));
    await nextTick();
    engine.advance(0.3);
    const after = engineCounts(engine);
    flushSync(() => setMounted(true));
    await nextTick();
    return { before, after, released: released(before, after) };
  };

  const runCases = async () => ({
    'two-columns': await runColumns(),
    'focus-continuity': await runFocus(),
    'column-switch': await runColumnsSwitch(),
    'reduced-motion': await runReduced(),
    'unmount-cleanup': await runCleanup()
  });

  useImperativeHandle(ref, () => ({ runAll: () => harness.runAll({ reset, cases: runCases }) }));

  return (
    <div className="wb-stage" data-wb-stage="overview" ref={rootRef}>
      <div className="wb-demo wb-demo-overview">
        {mounted ? (
          <Profiler id="overview" onRender={harness.onRender}>
            <Overview
              key={remountKey}
              ref={overviewRef}
              activeCol={activeCol}
              railKey={activeCol === 'pending' ? 'completed' : 'pending'}
              railLabel={activeCol === 'pending' ? '今日已完成' : '今日待办'}
              railCards={(activeCol === 'pending' ? COMPLETED : PENDING).map(card => ({ id: card.id, tagId: card.record.tagId }))}
              railExitingIds={[]}
              detailCards={activeCol === 'pending' ? PENDING : COMPLETED}
              exitingIds={[]}
              onToggleRail={() => overviewRef.current?.switchColumns(activeColRef.current === 'pending' ? 'completed' : 'pending')}
              onRailExitSettled={() => {}}
              onColumnChange={setColumn}
              onAction={() => { actionCount.current += 1; }}
              onFocusChange={() => {}}
              onExitSettled={() => {}}
            />
          </Profiler>
        ) : (
          <span className="wb-muted">组件已卸载</span>
        )}
      </div>
      <div className="wb-row">
        <span className="wb-tag">当前列 {activeCol} · 操作 {actionCount.current}</span>
      </div>
      {harness.results ? <pre className="wb-results" data-wb-results="">{JSON.stringify(harness.results, null, 2)}</pre> : null}
    </div>
  );
}

// 清单 source:react 的词条在此登记舞台；registry.json 与 REACT_STAGES 的键由组件测试钉住一致。
const REACT_STAGES = {
  'base-button': BaseButtonStage,
  'focus-card': FocusCardStage,
  'base-selection': BaseSelectionStage,
  'number-dial': NumberDialStage,
  'magical-reveal': MagicalRevealStage,
  tag: TagStage,
  'tag-rail': TagRailStage,
  'hold-confirmation': HoldConfirmationStage,
  'hold-to-complete': HoldToCompleteStage,
  'hold-to-archive': HoldToArchiveStage,
  'perspective-dock': PerspectiveDockStage,
  'overdue-trigger': OverdueTriggerStage,
  'analog-clock': AnalogClockStage,
  'alert-switch': AlertSwitchStage,
  'tag-picker': TagPickerStage,
  'app-settings': AppSettingsStage,
  'archive-box': ArchiveBoxStage,
  plans: PlansStage,
  'overdue-board': OverdueBoardStage,
  'event-editor': EventEditorStage,
  'desktop-board': DesktopBoardStage,
  overview: OverviewStage
};

export {
  AlertSwitchStage,
  AnalogClockStage,
  AppSettingsStage,
  ArchiveBoxStage,
  BaseButtonStage,
  BaseSelectionStage,
  DesktopBoardStage,
  EventEditorStage,
  FocusCardStage,
  HoldConfirmationStage,
  HoldToArchiveStage,
  HoldToCompleteStage,
  MagicalRevealStage,
  NumberDialStage,
  OverdueTriggerStage,
  OverviewStage,
  PerspectiveDockStage,
  OverdueBoardStage,
  PlansStage,
  pauseClock,
  REACT_STAGES,
  restoreClock,
  TagPickerStage,
  TagRailStage,
  TagStage
};
