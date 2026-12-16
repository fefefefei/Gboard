// 展示用例：全部通过生产组件的公开入口挂载（导出函数 / data-module / 公开回调），
// 不复制组件实现；脚本化操作经 ctx.later（公共机制 after + 用例代守卫），受慢放与暂停控制。
import { engine, TOKENS } from '../modules/motion.js';
import { boardState, railPress, ui, viewState } from '../modules/state.js';
import { EVENT_TYPES, ICONS } from '../modules/icons.js';
import { getTag, getTagIconSvg, renderTagBadgeHtml } from '../modules/tag.js';
import { escapeHtml } from '../modules/event-note.js';
import { renderOverview } from '../modules/overview.js';
import { focusDeck, mountFocusCard } from '../modules/focus-card.js';
import { mountPerspectiveDock, perspectiveDock } from '../modules/perspective-dock.js';
import { mountGenie, mountGooSplit } from '../modules/magical-reveal.js';
import { updateTopBarUI } from '../modules/desktop-board.js';
import { renderHoldConfirmBtnHtml, bindHoldConfirmBtn, HOLD_SECONDS, CONFETTI_FEEDBACK_SECONDS, PLAIN_FEEDBACK_SECONDS } from '../modules/hold-confirm.js';
import { createNumberDial } from '../modules/number-dial.js';
import { createAnalogClock, mountAnalogClock, renderAnalogClock } from '../modules/analog-clock.js';
import { mountScheduleFields, renderScheduleFields } from '../modules/alert-switch.js';
import { renderTagPickerSection } from '../modules/tag-picker.js';
import { createEventDraft } from '../modules/event-draft.js';
import { disposeViewEffects } from '../modules/view-effects.js';
import { nativeCommand } from '../modules/native-state.js';
import { simNow } from '../modules/environment.js';
import { buttonHtml, mountButton } from '../modules/button.js';
import { mountSegmented, mountToggleSwitch, renderToggleSwitchHtml } from '../modules/segmented-control.js';

const pointer = (type, target) => target.dispatchEvent(new PointerEvent(type, { button: 0, bubbles: true }));

// 视角坞演示结构与生产 index.html 同构：概览与视角坞两个用例共用，避免手抄漂移
const VIEW_DOCK_HTML = `
  <div id="viewDock" class="view-dock" data-module="perspective-dock" aria-label="Perspective Dock">
    <div id="viewDockBg" class="view-dock-bg"></div>
    <div id="viewDockMask" class="view-dock-mask">
      <div id="viewDockTrack" class="view-dock-track">
        <div id="viewBaseIcons" class="view-icons base" role="tablist"></div>
        <div id="viewInd" class="view-indicator"></div>
        <div id="viewTopIcons" class="view-icons top" aria-hidden="true"></div>
      </div>
    </div>
  </div>`;


function mountOverview(stage, ctx) {
  stage.innerHTML = `
    <div class="sc-board-frame">
      <header class="sc-overview-topbar">${VIEW_DOCK_HTML}</header>
      <div class="window-viewport"></div>
    </div>`;
  const viewport = stage.querySelector('.window-viewport');
  const pane = document.createElement('div');
  pane.className = 'view-pane';
  viewport.appendChild(pane);
  viewState.activePane = pane;
  ui.focusedId = null;
  ui.activeCol = 'pending';
  viewState.columnEntering = false;
  // 看板组合里 Focus Card 与 Perspective Dock 共生：点击卡片与 rail 切换都会查询 dock 展开态。
  mountPerspectiveDock({ switchWindowView: key => ctx.log('', `switchWindowView→${key}（演示桩）`) });
  mountFocusCard({
    renderCurrentView: () => renderOverview(viewState.activePane),
    switchWindowView: key => ctx.log('', `switchWindowView→${key}（演示桩：展示环境不切换整窗视角）`),
    openUnifiedEditor: () => ctx.log('', 'openUnifiedEditor（演示桩）'),
    renderOverview
  });
  renderOverview(pane);
  const collapse = e => {
    if (ui.focusedId && !e.target.closest('.ex-card.expanded')) focusDeck.setFocused(null);
  };
  document.addEventListener('click', collapse);

  ctx.script('rail 按压 A→B', () => railPress.retarget(0.97, r => ctx.log(r, 'railPress.retarget(0.97)')));
  ctx.script('rail 释放 B→A', () => railPress.retarget(1, r => ctx.log(r, 'railPress.retarget(1)')));
  ctx.script('rail 途中反向（0.18s 后自动反向）', () => {
    railPress.retarget(0.97, r => ctx.log(r, 'railPress.retarget(0.97)'));
    ctx.later(0.18, () => railPress.retarget(1, r => ctx.log(r, '途中反向 railPress.retarget(1)')));
  });
  ctx.script('rail 连续打断 ×4', () => {
    [0.97, 1, 0.97, 1].forEach((target, index) =>
      ctx.later(index * 0.14, () => railPress.retarget(target, r => ctx.log(r, `连续打断 #${index + 1} → ${target}`))));
  });
  ctx.script('聚焦另一张卡（展开途中转向）', () => {
    const heads = [...pane.querySelectorAll('.ex-list:not([data-list="overview-rail"]) .ex-card .ex-head')];
    if (!heads.length) return;
    heads[0].click();
    ctx.later(0.12, () => heads[1]?.click());
  });
  return {
    frame: () => {
      perspectiveDock.frameRender();
      focusDeck.frameRender();
    },
    reset() {
      document.removeEventListener('click', collapse);
      focusDeck.reset();
      railPress.settle(1);
      ui.focusedId = null;
      ui.activeCol = 'pending';
    }
  };
}

function mountHold(stage, ctx) {
  const tags = boardState.store.tags;
  const confettiColor = getTag(tags[1]?.id ?? tags[0].id).color;
  stage.innerHTML = `
    <div class="sc-demo-grid">
      ${[['complete', 'Hold-to-Complete · lg', 'lg'], ['complete', 'complete · sm', 'sm'],
         ['archive', 'Hold-to-Archive', 'lg'], ['danger', 'danger · 永久清理', 'lg']].map(([variant, label, size]) => `
        <div class="sc-demo-cell">${renderHoldConfirmBtnHtml({ variant, size, label: '长按确认' })}
          <span class="sc-demo-label">${label}</span></div>`).join('')}
      <div class="sc-demo-cell">${renderHoldConfirmBtnHtml({ variant: 'complete', label: '长按确认（禁用）' })}
        <span class="sc-demo-label">disabled</span></div>
    </div>
    <p class="sc-log-note">对照三类领域反馈：打卡播放 Tag 色礼花（反馈窗口 ${Math.round(CONFETTI_FEEDBACK_SECONDS * 1000)}ms），归档/停用与永久清理保持中性/警示反馈（${Math.round(PLAIN_FEEDBACK_SECONDS * 1000)}ms）。阈值（${HOLD_SECONDS}s）前松开即取消，达到阈值立即按操作身份提交，反馈窗口结束后才退场收尾。提交为演示桩，不写任何数据。</p>`;
  const buttons = [...stage.querySelectorAll('.hold-done-btn')];
  // 变体与提交命令都读生产属性 data-hold-usage，不再按样式类分叉识别
  const commandOf = btn => ({ complete: 'completeEvent', archive: 'archiveRecord', danger: 'purgeRecord / purgeArchive' })[btn.dataset.holdUsage] || 'unknown';
  buttons.forEach(btn => {
    const command = commandOf(btn);
    bindHoldConfirmBtn(btn, {
      withConfetti: btn.dataset.holdUsage === 'complete',
      confettiColor,
      onConfirm: () => ctx.log('completed', `确认即提交：${command}（演示桩，提交已发起）`),
      onFeedbackEnd: () => ctx.log('', `${command}：反馈窗口结束=退场与收尾起点`)
    });
  });
  buttons.at(-1).disabled = true;

  const holdFor = seconds => {
    const btn = buttons[0];
    pointer('pointerdown', btn);
    ctx.later(seconds, () => pointer('pointerup', btn));
  };
  ctx.script('阈值前松手（0.3s 后自动松开=取消）', () => holdFor(0.3));
  ctx.script('达到阈值（0.9s 后自动松开=提交）', () => holdFor(0.9));
  ctx.script('暂停时间后按住（环形进度应冻结）', () => {
    engine.setDebugClock({ paused: true });
    pointer('pointerdown', buttons[0]);
    ctx.log('', '已暂停：逐步推进观察进度；继续后 0.3s 自动松开');
    ctx.later(0.3, () => pointer('pointerup', buttons[0]));
  });
  return { reset() {} };
}

function mountDock(stage, ctx) {
  stage.innerHTML = `
    <div class="sc-topbar-demo">
      ${VIEW_DOCK_HTML}
    </div>
    <p class="sc-log-note">悬停或点击展开；点击图标请求切换视角（日志显示演示桩收到的视角键）。空闲 3 秒自动收拢。</p>`;
  mountPerspectiveDock({ switchWindowView: key => ctx.log('', `switchWindowView→${key}（演示桩）`) });
  ctx.script('展开', () => perspectiveDock.setExpanded(true));
  ctx.script('收拢', () => perspectiveDock.setExpanded(false));
  ctx.script('展开途中收拢（0.15s）', () => {
    perspectiveDock.setExpanded(true);
    ctx.later(0.15, () => perspectiveDock.setExpanded(false));
  });
  ctx.script('切换到「计划」视角', () => perspectiveDock.selectKey('plans', false));
  return {
    frame: () => perspectiveDock.frameRender(),
    reset() {}
  };
}

function mountOverdue(stage, ctx) {
  stage.innerHTML = `
    <div class="sc-topbar-demo">
      <div id="overdueTriggerWrap" class="overdue-trigger-wrap" data-module="overdue-trigger">
        <button type="button" class="overdue-trigger-btn" id="btnOverdueToggle" aria-label="逾期"></button>
      </div>
      <button type="button" class="sym-btn" id="btnToolNew" aria-label="新建事件"></button>
      <button type="button" class="sym-btn" id="btnToolSettings" aria-label="设置"></button>
    </div>
    <p class="sc-log-note">入口显隐、角标计数与 active 态由生产 updateTopBarUI 依据演示数据渲染。</p>`;
  document.getElementById('btnToolNew').innerHTML = ICONS.plus;
  document.getElementById('btnToolSettings').innerHTML = ICONS.settings;
  ui.view = 'overview';
  updateTopBarUI();
  const toggle = () => {
    ui.view = ui.view === 'overdue' ? 'overview' : 'overdue';
    updateTopBarUI();
    ctx.log('', `ui.view=${ui.view}（用例内切换 active 态）`);
  };
  document.getElementById('btnOverdueToggle').addEventListener('click', e => {
    e.stopPropagation();
    toggle();
  });
  ctx.script('制造 / 清空逾期数据', async () => {
    await nativeCommand('demoOverdue');
    updateTopBarUI();
    ctx.log('', `逾期数据已切换，当前 ${boardState.store.buckets.overdue.length} 条`);
  });
  ctx.script('切换 active（逾期 ↔ 今日）', toggle);
  return { reset() { ui.view = 'overview'; } };
}

function mountTagPicker(stage, ctx) {
  stage.innerHTML = `
    <div class="sc-editor"><div class="subview-card">
      <div class="editor-block">
        <div class="editor-main">
          <div class="editor-title-glass"></div>
          <p class="sc-log-note">Tag Picker（图标标签器）在 Event Editor 右侧；此处提供最小编辑器骨架。轨道项超出高度后进入循环轨道。</p>
        </div>
        <div data-module="tag-picker" id="tagPickerRoot" class="sc-tag-host"></div>
      </div>
    </div></div>`;
  const draft = createEventDraft({ now: simNow });
  renderTagPickerSection(draft);
  ctx.log('', `当前 tagId=${draft.snapshot().tagId}`);
  return { reset() { disposeViewEffects(); } };
}

function mountAlertSwitch(stage, ctx) {
  const draft = createEventDraft({ now: simNow });
  draft.change({ field: 'scheduled', value: true });
  stage.innerHTML = `
    <div class="sc-editor"><div class="subview-card">
      ${renderScheduleFields(draft.snapshot())}
      <p class="sc-log-note">跨卡直切：展开截止日期后立即点提醒拉出按钮（日期 → 提醒 → 日期），卡片从当前运动状态跟随最新目标；收起途中再点同一按钮即反向。快速连打多个拉出按钮，最后目标生效，无过时面板回放。</p>
    </div></div>`;
  mountScheduleFields(stage.querySelector('.editor-foot'), draft, () => {}, { setPresentation: () => {} });
  ctx.log('', `type=${draft.snapshot().type} scheduled=${draft.snapshot().scheduled}`);
  return { reset() { disposeViewEffects(); } };
}

function mountMagicalReveal(stage, ctx) {
  stage.innerHTML = `
    <div class="sc-magic-host">
      <div class="editor-foot">
        <div class="schedule-row" data-reveal-row>
          <svg class="goo-fluid" aria-hidden="true"></svg>
          <div class="schedule-side">
            <button type="button" class="sym-btn md schedule-anchor" id="scMagicAnchor" aria-label="锚点">${ICONS.calendar}</button>
            <span class="schedule-slot">
              <button type="button" class="sym-btn md goo-pull-btn" id="scMagicPull" aria-label="上拉揭示" aria-expanded="false">${ICONS.chevronU}</button>
            </span>
          </div>
        </div>
        <div class="schedule-card-layer">
          <div class="schedule-card sc-magical-card" id="scMagicCard" role="dialog" aria-label="Magical Reveal 内容" hidden>
            <strong>Magical Reveal</strong>
            <p>gooey 上拉分离与 genie 原位揭示</p>
          </div>
        </div>
      </div>
    </div>
    <p class="sc-log-note">点击锚点拉出或收回上拉按钮；点击上拉按钮揭示或收起内容。揭示途中再次点击会从当前位置反向，慢放和暂停可观察完整曲线。</p>`;
  const row = stage.querySelector('[data-reveal-row]');
  const anchor = stage.querySelector('#scMagicAnchor');
  const pull = stage.querySelector('#scMagicPull');
  const card = stage.querySelector('#scMagicCard');
  const foot = stage.querySelector('.editor-foot');
  const split = mountGooSplit(row, anchor, pull, true, {}, engine);
  const genie = mountGenie(foot, card, {
    controlsFor: button => button.closest('.schedule-row'),
    controlSelector: '.schedule-anchor, .goo-pull-btn'
  });
  const flight = engine.acquire({ value: 0, params: TOKENS.magicalReveal, range: [0, 1] });
  let open = false;
  let ready = false;
  const draw = () => {
    const target = Number(open);
    if (flight.target !== target) flight.retarget(target);
    const settledOpen = target === 1 && !flight.active;
    const progress = Math.max(0, Math.min(1, flight.value));
    const showCard = ready && !settledOpen;
    if (showCard) genie?.draw(1 - progress);
    else genie?.hide();
    card.style.visibility = settledOpen || !ready ? 'visible' : 'hidden';
    card.style.opacity = ready ? '' : String(progress);
    card.style.transform = ready ? '' : `translate3d(0, ${(1 - progress) * 8}px, 0) scale(${0.96 + 0.04 * progress})`;
    card.inert = !settledOpen;
    if (!open && !flight.active) {
      card.hidden = true;
      ready = false;
    }
  };
  const offFrame = engine.onFrame(draw);
  const capture = () => {
    try { return Boolean(genie?.capture(pull, [])); }
    catch { return false; }
  };
  const reveal = next => {
    if (next === open) return;
    if (next) {
      card.hidden = false;
      card.style.visibility = 'hidden';
      ready = capture();
      open = true;
    } else {
      if (ready) ready = capture();
      open = false;
    }
    draw();
  };
  anchor.addEventListener('click', () => {
    const shown = split.target() === 1;
    if (shown) reveal(false);
    split(!shown);
    pull.setAttribute('aria-expanded', 'false');
    ctx.log('', shown ? '上拉按钮收回' : '上拉按钮拉出');
  });
  pull.addEventListener('click', () => {
    reveal(!open);
    pull.setAttribute('aria-expanded', String(open));
    ctx.log('', open ? 'genie 揭示' : 'genie 收起');
  });
  ctx.script('揭示', () => { reveal(true); pull.setAttribute('aria-expanded', 'true'); });
  ctx.script('收起', () => { reveal(false); pull.setAttribute('aria-expanded', 'false'); });
  ctx.script('揭示途中反向（0.18s）', () => {
    reveal(true);
    ctx.later(0.18, () => reveal(false));
  });
  return { reset() {
    offFrame();
    flight.release();
    genie?.dispose();
    split.dispose();
  } };
}

function mountDial(stage, ctx) {
  let hour = 9;
  let minute = 30;
  const pad = n => String(n).padStart(2, '0');
  const wrap = (n, m) => (n % m + m) % m;
  stage.innerHTML = `
    <div class="sc-demo-row">
      <div class="sc-demo-cell"><button type="button" class="sym-btn md" data-dial="hour" aria-label="小时"><span class="tabular" data-hour>09</span></button>
        <span class="sc-demo-label">小时 0-23</span></div>
      <div class="sc-demo-cell"><button type="button" class="sym-btn md" data-dial="minute" aria-label="分钟"><span class="tabular" data-minute>30</span></button>
        <span class="sc-demo-label">分钟 · 5 分钟步进</span></div>
    </div>
    <p class="sc-log-note">点击展开拨盘；滚轮、纵向移动鼠标或 ↑/↓ 连续改值（连续步进即连续打断）；点击其他处收拢。</p>`;
  const dial = createNumberDial(stage);
  const hourLabel = stage.querySelector('[data-hour]');
  const minuteLabel = stage.querySelector('[data-minute]');
  dial.bind(stage.querySelector('[data-dial="hour"]'), {
    option: offset => pad(wrap(hour + offset, 24)),
    step: steps => { hour = wrap(hour + steps, 24); hourLabel.textContent = pad(hour); },
    onOpen: () => ctx.log('', '小时拨盘展开')
  });
  dial.bind(stage.querySelector('[data-dial="minute"]'), {
    option: offset => pad(wrap(minute + offset * 5, 60)),
    step: steps => { minute = wrap(minute + steps * 5, 60); minuteLabel.textContent = pad(minute); },
    onOpen: () => ctx.log('', '分钟拨盘展开')
  });
  return { reset() { dial.dispose(); } };
}

function mountClock(stage, ctx) {
  stage.innerHTML = `
    <div class="sc-demo-row">
      <div class="sc-demo-cell" data-clock-host></div>
      <div class="sc-demo-cell"><span class="tabular sc-clock-out">--:--</span>
        <span class="sc-demo-label">Analog Clock 输出值</span></div>
    </div>
    <p class="sc-log-note">表盘拖拽 / 点击 ±5 分钟；小时与分钟拨盘精确到一分钟；点击表盘切换全天 ↔ 时刻（滑动可中途反向）。</p>`;
  const host = stage.querySelector('[data-clock-host]');
  const out = stage.querySelector('.sc-clock-out');
  const clock = createAnalogClock('09:30', value => { out.textContent = value || '--:--'; }, { allowAllDay: true, minuteStep: 5 });
  host.innerHTML = renderAnalogClock(true);
  const dial = createNumberDial(stage);
  const controls = mountAnalogClock(host, clock, dial, { engine });
  out.textContent = clock.snapshot().display;
  return {
    reset() {
      controls.dispose();
      dial.dispose();
    }
  };
}

function mountTagOrb(stage, ctx) {
  const tags = boardState.store.tags;
  stage.innerHTML = `
    <div class="sc-demo-grid">
      ${tags.map(tag => `
        <div class="sc-demo-cell">${renderTagBadgeHtml(getTag(tag.id))}
          <span class="sc-demo-label">${escapeHtml(tag.icon)}${tag.isDefault ? ' · 默认' : ''}</span></div>`).join('')}
    </div>
    <div class="sc-demo-grid">
      ${['circle', 'activity', 'pen', 'home'].map(icon => `
        <div class="sc-demo-cell"><span class="tag-badge orb-surface" style="background:var(--fill-2)">${getTagIconSvg(icon)}</span>
          <span class="sc-demo-label">icon: ${icon}</span></div>`).join('')}
    </div>`;
  return { reset() {} };
}

function mountBaseButton(stage, ctx) {
  stage.innerHTML = `
    <div class="sc-demo-grid">
      ${[['默认', ''], ['主操作', 'primary'], ['警示', 'danger']].map(([label, cls]) => `
        <div class="sc-demo-cell">${buttonHtml({ id: `scBtn${cls || 'Default'}`, className: cls, label: `${label}按钮`, icon: ICONS.check })}
          <span class="sc-demo-label">${label}</span></div>`).join('')}
      <div class="sc-demo-cell">${buttonHtml({ id: 'scBtnDisabled', label: '禁用按钮', icon: ICONS.check })}
        <span class="sc-demo-label">disabled</span></div>
    </div>
    <p class="sc-log-note">按压缩放由公共动效机制驱动（遥测见表）。按住拖出即取消；Escape 取消按住的空格；激活仍由原生 click 触发。</p>`;
  const mounts = [...stage.querySelectorAll('button')].map(el => mountButton(el, {
    onActivate: () => ctx.log('completed', `激活：${el.getAttribute('aria-label')}（演示桩）`)
  }));
  mounts.at(-1).setEnabled(false);
  ctx.script('按住 0.25s 后中途取消', () => {
    const el = stage.querySelector('#scBtnDefault');
    el.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true }));
    ctx.later(0.25, () => el.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true })));
  });
  ctx.script('连续打断：按下→取消→按下→激活', () => {
    const el = stage.querySelector('#scBtnDefault');
    el.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true }));
    ctx.later(0.12, () => el.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true })));
    ctx.later(0.24, () => el.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true })));
    ctx.later(0.36, () => el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })));
  });
  return { reset() { mounts.forEach(mount => mount.dispose()); } };
}

function mountSelection(stage, ctx) {
  stage.innerHTML = `
    <div class="sc-demo-grid">
      <div class="sc-demo-cell sc-demo-wide">
        <div class="seg-pills" role="group" aria-label="外观（互斥选择）"></div>
        <span class="sc-demo-label">互斥选择：点击已选中项为无操作</span>
      </div>
      <div class="sc-demo-cell">
        ${renderToggleSwitchHtml(EVENT_TYPES, { label: '事件类型（二态开关）' })}
        <span class="sc-demo-label">二态开关：任意点击切换状态</span>
      </div>
    </div>
    <p class="sc-log-note">最新选择立即成为指示器目标；重复同步相同状态不重播；键盘 Tab + Space/Enter 与鼠标同规则。快速反向脚本见下方用例。</p>`;
  const group = stage.querySelector('[aria-label="外观（互斥选择）"]');
  group.innerHTML = [['深色', 'dark'], ['浅色', 'light'], ['跟随系统', 'system']].map(([text, value]) =>
    `<button type="button" class="seg-pill" data-value="${value}" aria-pressed="false">${text}</button>`).join('');
  group.querySelector('[data-value="dark"]').classList.add('on');
  let switchValue = 'once';
  const switchEl = stage.querySelector('[role="switch"]');
  const selection = mountSegmented(group, {
    onSelect: key => ctx.log('select', `互斥选择 → ${key}`)
  });
  const toggle = mountToggleSwitch(switchEl, EVENT_TYPES, () => switchValue, next => {
    switchValue = next;
    ctx.log('toggle', `二态开关 → ${next}（${EVENT_TYPES[next].label}）`);
  });
  ctx.script('快速反向：深色→浅色途中返回深色', () => {
    const light = group.querySelector('[data-value="light"]');
    ctx.later(0.08, () => light.click());
    ctx.later(0.2, () => group.querySelector('[data-value="dark"]').click());
  });
  ctx.script('跨目标连续切换：深色→浅色→跟随系统', () => {
    ctx.later(0.08, () => group.querySelector('[data-value="light"]').click());
    ctx.later(0.16, () => group.querySelector('[data-value="system"]').click());
    ctx.later(0.24, () => group.querySelector('[data-value="dark"]').click());
  });
  ctx.script('二态开关快速连打', () => {
    ctx.later(0.08, () => switchEl.click());
    ctx.later(0.16, () => switchEl.click());
    ctx.later(0.24, () => switchEl.click());
  });
  return { reset() { selection.dispose(); toggle.dispose(); group.querySelector('[data-value="dark"]').classList.add('on'); group.querySelectorAll('.seg-pill').forEach(o => o.setAttribute('aria-pressed', String(o.dataset.value === 'dark'))); switchValue = 'once'; toggle.sync(); } };
}

const CASES = {
  overview: mountOverview,
  hold: mountHold,
  dock: mountDock,
  overdue: mountOverdue,
  'tag-picker': mountTagPicker,
  'alert-switch': mountAlertSwitch,
  'magical-reveal': mountMagicalReveal,
  dial: mountDial,
  clock: mountClock,
  'tag-orb': mountTagOrb,
  'base-button': mountBaseButton,
  selection: mountSelection
};

export function mountCase(id, stage, ctx) {
  const mount = CASES[id];
  if (!mount) throw new Error(`未注册的展示用例: ${id}`);
  return mount(stage, ctx);
}
