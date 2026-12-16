import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { engine } from '../../modules/motion.js';
import registry from './registry.json';
import { engineCounts, focusOutline, hostFocusOf, loadProduction, locateEntry, runHostScene, showHost } from './hostScenes.js';
import { REACT_STAGES } from './sliceStages.jsx';
import './workbench.css';

const SOURCE_LABEL = { legacy: '生产宿主', react: 'React', tooling: '工具' };
const KIND_LABEL = { domain: '领域概念', view: '视角', component: '组件', tooling: '开发工具' };
const TIME_SCALES = [1, 0.5, 0.25, 0.0625];

// 工作台收集本页运行期错误：每个词条定位前后清零，空布局或加载失败在此与探针一并暴露。
const errors = [];
const drainErrors = () => errors.splice(0, errors.length);
window.addEventListener('error', event => errors.push(`error: ${event.message}`));
window.addEventListener('unhandledrejection', event => errors.push(`unhandledrejection: ${event.reason?.message ?? event.reason}`));
const originalError = console.error;
console.error = (...args) => {
  errors.push(args.map(arg => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' '));
  originalError.apply(console, args);
};

// 清单声明的生产源码必须能由 Dev Preview 开发服务按同一路径加载。
async function checkSources(entry) {
  const results = [];
  for (const path of entry.modules) {
    if (!path.startsWith('WebUI/')) continue;
    const response = await fetch(`/${path.slice('WebUI/'.length)}`, { cache: 'no-store' });
    results.push({ path, status: response.status });
  }
  return results;
}

async function locate(entry) {
  drainErrors();
  return locateEntry(entry, drainErrors);
}

const readClock = () => ({ paused: engine.paused, timeScale: engine.timeScale, reduceMotion: engine.reduceMotion });
const initialTerm = () => registry.some(entry => entry.id === new URLSearchParams(location.search).get('term'))
  ? new URLSearchParams(location.search).get('term')
  : registry[0].id;

function Workbench() {
  const [termId, setTermId] = useState(initialTerm);
  const [stageChoice, setStageChoice] = useState('react');
  const [probe, setProbe] = useState(null);
  const [locating, setLocating] = useState(false);
  const [sources, setSources] = useState(null);
  const [clock, setClock] = useState(readClock);
  const [sweep, setSweep] = useState(null);
  const [sweeping, setSweeping] = useState(false);
  const [sweepAt, setSweepAt] = useState('');
  const outlineRef = useRef(null);
  const stageRef = useRef(null);
  const entry = registry.find(item => item.id === termId) ?? registry[0];
  const stageMode = entry.source === 'react' && stageChoice !== 'host' ? 'react' : 'host';
  const focusSelector = stageMode === 'host' ? hostFocusOf(entry) : null;
  const StageComponent = REACT_STAGES[entry.id];

  const selectTerm = id => {
    setTermId(id);
    setStageChoice('react');
    setProbe(null);
  };

  useEffect(() => {
    history.replaceState(null, '', `/workbench?term=${entry.id}`);
    document.title = `Gboard Component Workbench · ${entry.term.en}`;
  }, [entry]);

  useEffect(() => {
    let cancelled = false;
    setSources(null);
    checkSources(entry).then(results => { if (!cancelled) setSources(results); });
    return () => { cancelled = true; };
  }, [entry]);

  // 词条变化时定位；检查结束或手动重新定位时复用同一条路径。
  const relocate = useCallback(() => {
    let cancelled = false;
    setLocating(true);
    setProbe(null);
    locate(entry)
      .then(result => { if (!cancelled) setProbe(result); })
      .catch(error => { if (!cancelled) setProbe({ matched: 0, visible: 0, width: 0, height: 0, error: error.message, errors: drainErrors() }); })
      .finally(() => { if (!cancelled) setLocating(false); });
    return () => { cancelled = true; };
  }, [entry]);

  useEffect(() => {
    if (stageMode === 'react') {
      setProbe(null);
      showHost(false).catch(error => errors.push(`host: ${error.message}`));
      return undefined;
    }
    // 宿主场景会经挂载桥 flushSync 渲染 React 根；定时任务里执行，避免进入渲染生命周期。
    let cancelled = false;
    let cleanup = null;
    const timer = setTimeout(() => {
      if (cancelled) return;
      cleanup = relocate();
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      cleanup?.();
    };
  }, [stageMode, relocate]);

  // 高亮框经节点引用逐帧跟随生产宿主中的词条区域，不进入 React 状态。
  useEffect(() => {
    const outline = outlineRef.current;
    if (!outline || !focusSelector) return undefined;
    const paint = () => {
      const rect = focusOutline(focusSelector);
      if (!rect) {
        outline.hidden = true;
        return;
      }
      outline.hidden = false;
      outline.style.left = `${rect.left}px`;
      outline.style.top = `${rect.top}px`;
      outline.style.width = `${rect.width}px`;
      outline.style.height = `${rect.height}px`;
      outline.dataset.count = String(rect.count);
    };
    paint();
    const off = engine.onFrame(paint);
    window.addEventListener('resize', paint);
    return () => {
      off();
      window.removeEventListener('resize', paint);
      outline.hidden = true;
    };
  }, [focusSelector]);

  useEffect(() => {
    const timer = setInterval(() => setClock(readClock()), 400);
    return () => clearInterval(timer);
  }, []);

  const setDebugClock = async patch => {
    (await loadProduction()).engine.setDebugClock(patch);
    setClock(readClock());
  };
  const toggleReducedMotion = async () => {
    const production = await loadProduction();
    production.setReducedMotion(!engine.reduceMotion);
    setClock(readClock());
  };

  // 逐项加载检查：按清单顺序把每个词条的真实宿主场景跑一遍并探测占位，最后比对公共机制句柄数。
  const runSweep = useCallback(async () => {
    const saved = readClock();
    engine.setDebugClock({ paused: false, timeScale: 1 });
    setSweeping(true);
    setSweep(null);
    const report = { schema: 'gboard-workbench-sweep/1', startedAt: new Date().toISOString(), terms: [] };
    try {
      await runHostScene('overview');
      const before = engineCounts(engine);
      for (const item of registry) {
        setSweepAt(item.id);
        drainErrors();
        const itemSources = await checkSources(item);
        let itemProbe = null;
        try {
          itemProbe = await locateEntry(item, drainErrors);
        } catch (error) {
          itemProbe = { error: error.message };
        }
        report.terms.push({ id: item.id, term: item.term.en, source: item.source, sources: itemSources, probe: itemProbe, errors: drainErrors() });
      }
      await runHostScene('overview');
      report.engine = { before, after: engineCounts(engine) };
    } finally {
      engine.setDebugClock({ paused: saved.paused, timeScale: saved.timeScale });
      setSweeping(false);
      relocate();
      setClock(readClock());
    }
    report.finishedAt = new Date().toISOString();
    report.summary = {
      total: report.terms.length,
      failed: report.terms.filter(item => item.error || item.errors.length || item.probe?.error
        || (item.probe && !item.probe.skipped && !item.probe.visible)).length,
      unresolvedSources: report.terms.flatMap(item => item.sources).filter(item => item.status !== 200).length,
      engineReleased: Object.keys(report.engine.before).every(key => report.engine.before[key] === report.engine.after[key])
    };
    window.__gbWorkbenchSweep = report;
    setSweep(report);
  }, [relocate]);

  const runCases = async () => {
    const result = await stageRef.current?.runAll();
    window.__gbWorkbenchCases = result ?? window.__gbWorkbenchCases;
  };

  const groups = [];
  for (const item of registry) {
    let group = groups.find(([section]) => section === item.section);
    if (!group) {
      group = [item.section, []];
      groups.push(group);
    }
    group[1].push(item);
  }

  return (
    <div className="wb" data-workbench="">
      <aside className="wb-terms" aria-label="术语清单">
        <header className="wb-terms-head">
          <strong>Component Workbench</strong>
          <span className="wb-muted">GLOSSARY 全量词条 · {registry.length}</span>
        </header>
        {groups.map(([section, items]) => (
          <section key={section} className="wb-term-group" aria-label={section}>
            <h3 className="wb-term-group-title">{section}</h3>
            {items.map(item => (
              <button
                key={item.id}
                type="button"
                className={`wb-term${item.id === entry.id ? ' on' : ''}`}
                data-term-id={item.id}
                data-source={item.source}
                aria-current={item.id === entry.id ? 'true' : undefined}
                onClick={() => selectTerm(item.id)}
              >
                <span className="wb-term-en">{item.term.en}</span>
                <span className="wb-term-zh">{item.term.zh}</span>
                <span className="wb-term-badge">{SOURCE_LABEL[item.source]}</span>
              </button>
            ))}
          </section>
        ))}
      </aside>

      <section className="wb-panel" aria-label="词条详情">
        <header className="wb-panel-head">
          <h1>{entry.term.en}<span className="wb-title-zh">{entry.term.zh}</span></h1>
          <p className="wb-muted">{entry.section} · {KIND_LABEL[entry.kind]} · {SOURCE_LABEL[entry.source]}</p>
          {entry.usages?.length ? (
            <p className="wb-usages">
              <span className="wb-muted">领域用法</span>
              {entry.usages.map(id => {
                const usage = registry.find(item => item.id === id);
                return (
                  <button key={id} type="button" className="wb-chip" title={usage?.term.zh} onClick={() => selectTerm(id)}>
                    {usage?.term.en ?? id}
                  </button>
                );
              })}
            </p>
          ) : null}
        </header>

        <fieldset className="wb-controls">
          <button type="button" className="wb-chip" data-wb-pause="" aria-pressed={clock.paused} onClick={() => setDebugClock({ paused: !clock.paused })}>
            {clock.paused ? '继续' : '暂停'}
          </button>
          <button type="button" className="wb-chip" onClick={() => { engine.advance(1 / 30); }}>逐步推进</button>
          <label className="wb-field">慢放
            <select data-wb-timescale="" value={clock.timeScale} onChange={event => setDebugClock({ timeScale: Number(event.target.value) })}>
              {TIME_SCALES.map(scale => <option key={scale} value={scale}>{scale}×</option>)}
            </select>
          </label>
          <button type="button" className="wb-chip" aria-pressed={clock.reduceMotion} onClick={toggleReducedMotion}>减弱动态效果</button>
        </fieldset>

        {entry.source === 'react' ? (
          <div className="wb-tabs" role="tablist" aria-label="舞台">
            <button type="button" role="tab" className="wb-tab" aria-selected={stageMode === 'react'} onClick={() => setStageChoice('react')}>React 组件</button>
            <button type="button" role="tab" className="wb-tab" aria-selected={stageMode === 'host'} onClick={() => setStageChoice('host')}>生产宿主中的旧模块</button>
          </div>
        ) : null}

        {StageComponent && stageMode === 'react' ? (
          <section className="wb-stage-wrap" aria-label={`${entry.term.en} 舞台`}>
            <div className="wb-row">
              <button type="button" className="wb-chip wb-primary" data-wb-run="" onClick={runCases}>运行全部用例</button>
              <span className="wb-muted">直接渲染生产组件源码；逐帧推进公共机制并统计 React 提交次数。</span>
            </div>
            <StageComponent ref={stageRef} />
          </section>
        ) : null}

        {stageMode === 'host' ? (
          <section className="wb-probe" aria-label="生产宿主占位探针">
            <div className="wb-row">
              <button type="button" className="wb-chip" data-wb-sweep="" disabled={sweeping} onClick={runSweep}>
                {sweeping ? `检查中 · ${sweepAt}` : '逐项加载检查'}
              </button>
              <button type="button" className="wb-chip" disabled={locating} onClick={() => relocate()}>重新定位</button>
              {locating ? <span className="wb-muted">定位中…</span> : null}
            </div>
            {probe ? (
              <p className={`wb-verdict${probe.error || (!probe.skipped && !probe.visible) ? ' fail' : ''}`} data-wb-probe="">
                {probe.error
                  ? `加载失败：${probe.error}`
                  : probe.skipped
                    ? '工具词条没有生产宿主场景，跳过定位'
                    : probe.visible
                      ? `已在生产宿主中定位：${probe.visible}/${probe.matched} 处可见，首处 ${probe.width}×${probe.height}`
                      : `未占位：匹配 ${probe.matched} 处，可见 0 处`}
                {probe.errors?.length ? ` · 运行期错误 ${probe.errors.length} 条` : ''}
              </p>
            ) : null}
            {probe?.errors?.length ? <pre className="wb-results">{probe.errors.join('\n')}</pre> : null}
          </section>
        ) : null}

        <section className="wb-sources" aria-label="生产源码">
          <h2 className="wb-section-title">生产源码</h2>
          <ul>
            {entry.modules.map(path => {
              const status = sources?.find(item => item.path === path)?.status;
              return (
                <li key={path}>
                  <code>{path}</code>
                  {status === undefined ? null : <span className={status === 200 ? 'wb-ok' : 'wb-fail'}>{status === 200 ? '开发服务可加载' : `加载失败 ${status}`}</span>}
                </li>
              );
            })}
          </ul>
        </section>

        {sweep ? (
          <section className="wb-results-wrap" aria-label="逐项加载检查结果">
            <h2 className="wb-section-title">逐项加载检查</h2>
            <p className={`wb-verdict${sweep.summary.failed || sweep.summary.unresolvedSources || !sweep.summary.engineReleased ? ' fail' : ''}`}>
              {sweep.summary.total - sweep.summary.failed}/{sweep.summary.total} 项通过
              {sweep.summary.unresolvedSources ? ` · 源码不可加载 ${sweep.summary.unresolvedSources} 项` : ''}
              {sweep.summary.engineReleased ? ' · 公共机制句柄无残留' : ' · 公共机制句柄有残留'}
            </p>
            <pre className="wb-results" data-wb-sweep-results="">{JSON.stringify(sweep, null, 2)}</pre>
          </section>
        ) : null}
      </section>

      <div className="wb-outline" ref={outlineRef} aria-hidden="true" hidden>
        <span className="wb-outline-label">{entry.term.en}</span>
      </div>
    </div>
  );
}

document.documentElement.setAttribute('data-dev-preview-workbench', '');
const host = document.createElement('div');
host.id = 'gboard-component-workbench';
document.body.appendChild(host);
createRoot(host).render(<Workbench />);
