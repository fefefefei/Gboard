// 组件展示环境主装配：术语清单、可控时间控制、弹簧遥测与转换结果日志。
// 遥测只读 engine 公共状态；时间控制只经 engine.setDebugClock / engine.advance 公共接口。
import { engine, TOKENS } from '../modules/motion.js';
import { setReducedMotion, setTheme } from '../modules/app-settings.js';
import { nativeCommand } from '../modules/native-state.js';
import { initGlassEdges } from '../modules/glass-edge.js';
import { DEV_REGISTRY } from './registry.js';
import { mountCase } from './cases.js';

// 展示环境与生产 app.js 走同一装配入口接玻璃边缘（浏览器指针路径）。
initGlassEdges();

const stage = document.getElementById('scStage');
const springRows = document.getElementById('scSpringRows');
const resultLog = document.getElementById('scResultLog');
const clockLabel = document.getElementById('scClock');
const activeTokenLabel = document.getElementById('scActiveToken');

const MAX_SPRING_ROWS = 32;
const springRowBySpring = new Map();
let generation = 0;
let currentCase = null;
let currentReset = null;
let currentFrame = null;

function tokenLabel(k, c) {
  const hit = Object.entries(TOKENS).find(([, [tk, tc]]) => tk === k && tc === c);
  return hit ? `${hit[0]}(${k},${c})` : `(${k},${c})`;
}

function settled(s) {
  const scale = Math.max(1, Math.abs(s.t));
  return Math.abs(s.x - s.t) <= 1e-3 * scale && Math.abs(s.v) <= 2e-2 * scale;
}

function renderSprings() {
  const seen = new Set();
  let rendered = 0;
  for (const spring of engine.springs) {
    seen.add(spring);
    if (rendered >= MAX_SPRING_ROWS) continue;
    rendered += 1;
    let row = springRowBySpring.get(spring);
    if (!row) {
      row = document.createElement('tr');
      row.innerHTML = `<td class="sc-param tabular">${tokenLabel(spring.k, spring.c)}</td><td class="tabular"></td><td class="tabular"></td><td class="tabular"></td><td></td>`;
      springRowBySpring.set(spring, row);
    }
    const cells = row.children;
    cells[1].textContent = spring.x.toFixed(3);
    cells[2].textContent = spring.v.toFixed(2);
    cells[3].textContent = spring.t.toFixed(3);
    const isSettled = settled(spring);
    cells[4].textContent = isSettled ? '收敛' : '进行中';
    cells[4].className = isSettled ? 'settled' : 'active';
    if (!row.isConnected) springRows.append(row);
  }
  for (const [spring, row] of springRowBySpring) {
    if (!seen.has(spring)) {
      row.remove();
      springRowBySpring.delete(spring);
    }
  }
  const total = engine.springs.size;
  if (total > MAX_SPRING_ROWS && !springRows.lastElementChild?.classList.contains('sc-more')) {
    const more = document.createElement('tr');
    more.className = 'sc-more';
    more.innerHTML = `<td colspan="5" class="empty">其余 ${total - MAX_SPRING_ROWS} 根弹簧未列出（全部计入 engine 公共状态）</td>`;
    springRows.append(more);
  } else if (total <= MAX_SPRING_ROWS) {
    springRows.querySelector('.sc-more')?.remove();
  }
}

function tickTelemetry() {
  clockLabel.textContent = `clock ${engine.clock.toFixed(2)}s · ${engine.paused ? 'paused' : `${engine.timeScale}×`}`;
  activeTokenLabel.textContent = engine.activeToken;
  renderSprings();
  currentFrame?.();
  requestAnimationFrame(tickTelemetry);
}
requestAnimationFrame(tickTelemetry);

function log(result, message) {
  const item = document.createElement('li');
  if (result) item.dataset.result = result;
  item.textContent = result ? `[${result}] ${message}` : message;
  resultLog.append(item);
  while (resultLog.children.length > 40) resultLog.firstElementChild.remove();
}

const ctx = {
  log,
  script(label, fn) {
    const captured = generation;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sc-chip';
    button.textContent = label;
    button.addEventListener('click', () => {
      if (captured !== generation) {
        log('disposed', `过时脚本「${label}」不生效（用例已重置，旧回调失效）`);
        return;
      }
      fn();
    });
    document.getElementById('scCaseControls').append(button);
  },
  later(seconds, fn) {
    // 机制级 after 已收口：演示脚本用临时句柄的转换作用域延迟（engine 时钟，慢放同放），
    // generation 守卫保证重置后旧脚本不生效。
    const captured = generation;
    const scratch = engine.acquire();
    scratch.after(seconds, () => {
      scratch.release();
      if (captured !== generation) return;
      fn();
    });
  }
};

function caseEntries(id) {
  return DEV_REGISTRY.filter(entry => entry.case === id);
}

function renderRegistry(activeId) {
  const list = document.getElementById('scRegistryList');
  list.innerHTML = '';
  for (const entry of DEV_REGISTRY) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `sc-registry-item${entry.case === activeId ? ' on' : ''}`;
    button.innerHTML = `<span class="en">${entry.term ? entry.term.en : entry.id}</span><span class="zh">${entry.term ? entry.term.zh : ''}</span>`;
    button.addEventListener('click', () => selectCase(entry.case));
    list.append(button);
  }
}

function renderCaseHead(id) {
  const entries = caseEntries(id);
  document.getElementById('scCaseName').textContent =
    [...new Set(entries.filter(e => e.term).map(e => `${e.term.en}（${e.term.zh}）`))].join(' · ') || id;
  document.getElementById('scCasePurpose').textContent =
    entries.map(e => e.purpose).join(' ');
  const usages = [...new Set(entries.flatMap(e => e.usages))];
  document.getElementById('scCaseUsages').textContent =
    usages.length ? `领域用法：${usages.join('、')}` : '';
  const variants = [...new Set(entries.flatMap(e => e.variants))];
  document.getElementById('scCaseVariants').textContent =
    variants.length ? `状态与变体：${variants.join(' · ')}` : '';
}

function selectCase(id) {
  generation += 1;
  currentReset?.();
  disposeStage();
  currentCase = id;
  document.getElementById('scCaseControls').innerHTML = '';
  renderCaseHead(id);
  renderRegistry(id);
  const mounted = mountCase(id, stage, ctx) ?? {};
  currentReset = mounted.reset ?? null;
  currentFrame = mounted.frame ?? null;
}

function disposeStage() {
  stage.innerHTML = '';
  for (const [, row] of springRowBySpring) row.remove();
  springRowBySpring.clear();
}

document.getElementById('scTheme').addEventListener('change', e => setTheme(e.target.value));
document.getElementById('scReduceMotion').addEventListener('click', e => {
  setReducedMotion(!engine.reduceMotion);
  e.currentTarget.setAttribute('aria-pressed', String(engine.reduceMotion));
});
document.getElementById('scTimeScale').addEventListener('change', e => {
  engine.setDebugClock({ timeScale: Number(e.target.value) });
});
document.getElementById('scPause').addEventListener('click', e => {
  engine.setDebugClock({ paused: !engine.paused });
  e.currentTarget.setAttribute('aria-pressed', String(engine.paused));
  e.currentTarget.textContent = engine.paused ? '继续' : '暂停';
});
document.getElementById('scStep').addEventListener('click', () => {
  if (!engine.paused) {
    engine.setDebugClock({ paused: true });
    const pause = document.getElementById('scPause');
    pause.setAttribute('aria-pressed', 'true');
    pause.textContent = '继续';
  }
  engine.advance(1 / 30);
});
document.getElementById('scWidth').addEventListener('input', e => {
  stage.style.setProperty('--sc-stage-width', `${e.target.value}px`);
});
document.getElementById('scReset').addEventListener('click', () => currentCase && selectCase(currentCase));
document.getElementById('scResetData').addEventListener('click', async () => {
  await nativeCommand('resetPreview');
  log('', '演示数据已重置（preview 存储回种子，不触碰真实用户数据）');
  if (currentCase) selectCase(currentCase);
});
document.getElementById('scClearLog').addEventListener('click', () => { resultLog.innerHTML = ''; });

selectCase('overview');
