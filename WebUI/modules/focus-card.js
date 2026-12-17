import { getTag } from './tag.js';
import { boardState, nativeState, railPress, ui, viewState } from './state.js';
import { TOKENS, clamp, engine, f2 } from './motion.js';
import { perspectiveDock } from './perspective-dock.js';
import { renderInspectorOnly } from './inspector.js';
import { getBuckets } from './calendar.js';
import { nativeCommand } from './native-state.js';
import { bindHoldConfirmBtn } from './hold-confirm.js';
import { mountHoldConfirmTarget } from '../src/components/HoldConfirmation.jsx';
import { createRecordCommits, eventCompletedIn, recordArchivedIn, recordPurgedFrom, recordRestoredIn } from './record-commits.js';

const CARD_GAP = 8;
const TWO_COLUMN_MIN = 570;
// Focus Card 动效目标与逐帧收敛阈值的唯一定义：React 切片与测试引用同一常量，不复制数值。
const CARD_FOCUSED_SCALE = 1.018;
const CARD_RECESSED_SCALE = 0.968;
const CARD_RECESSED_OPACITY = 0.56;
const CARD_EXIT_SCALE = 0.96;
const CARD_ACTION_DELAY = 0.08;
const CARD_SETTLED_POSITION = 0.01;
const CARD_SETTLED_VELOCITY = 0.04;
// 分层分隔线上下严格居中，各留 10px 喘息空间
const DIVIDER_SPACE = 10;
// 列表子元素按 DOM 顺序对应到分隔线或行，未注册的子元素忽略
const listItems = (el, rowsByCard) => [...el.children].flatMap(child =>
  child.classList.contains('tier-divider') ? [{ divider: child }] : rowsByCard.has(child) ? [{ row: rowsByCard.get(child) }] : []);
const liveRows = container => container.items.flatMap(item => item.row && !item.row.exiting ? [item.row] : []);

let focusDeck;
// 迁移期桥（#119 收口）：Overview 视角退场与换栏改由 React 切片编排后，未决退场经外部
// 提供者并入公共闸门（视角切换延迟、状态同步延迟与 pagehide 强制收口共用同一判据），
// 换栏编排经注册委托接管（railPress 冲量、聚焦收起等全局副作用仍留在 setActiveCol）。
let externalExits = { count: () => 0, flush() {} };
let externalColumnSwitch = null;
const registerExternalExits = provider => { externalExits = provider; };
const registerColumnSwitch = handler => { externalColumnSwitch = handler; };
function mountFocusCard({ renderCurrentView, switchWindowView, openUnifiedEditor, renderOverview, execute = nativeCommand, schedule } = {}) {
  const recordCommits = createRecordCommits({ execute, schedule });
  let rows = [];
  let listContainers = [];
  // 确认后的 hold 挂载随视图卸载销毁：反馈计时不再触达过期闭包，未决退场按已收口结算
  let holdTeardowns = [];
  // 视觉身份映射：容器键 → { railKey, cw, rows: 卡 id → 各句柄运动快照 }，跨重渲染迁移运动与交互状态
  let identity = null;
  const pendingExits = new Set();
  const hasPendingExits = () => pendingExits.size > 0 || externalExits.count() > 0;
  let departures = [];
  const detailFades = new Map();
  const detailScroll = new WeakMap();
  // 目标未变时保持原转换（幂等），仅目标变化才重定；velocity 只在真重定时声明
  const aim = (handle, target, opts) => {
    if (handle.t !== target) handle.retarget(target, opts);
  };
  const grab = handle => ({ x: handle.x, v: handle.v, t: handle.t });
  // 身份迁移：以快照当前值与速度新建句柄，再重定向到刷新后的目标（C⁰/C¹ 连续）
  const adoptHandle = (token, snapH, target) => {
    const handle = engine.acquire({ value: snapH.x, params: token });
    if (target !== snapH.t || snapH.v) handle.retarget(target, snapH.v ? { velocity: snapH.v } : undefined);
    return handle;
  };
  // 同目标速度冲量走 cancel+retarget：以显式声明的速度保持 C⁰/C¹ 连续
  const impulse = (handle, delta) => {
    if (!delta) return;
    handle.cancel();
    handle.retarget(handle.t, { velocity: handle.v + delta });
  };
  // 减弱动态效果的速度上界：临界阻尼极限，方向受限时按需收紧
  const reducedVelocity = (handle, target) => {
    const limit = -Math.sqrt(TOKENS.fade[0]) * (handle.x - target);
    return handle.x === target ? 0 : handle.x < target ? Math.min(handle.v, limit) : Math.max(handle.v, limit);
  };
  const releaseRow = r => [r.bh, r.a, r.x, r.y, r.drop, r.o, r.s].forEach(handle => handle.release());
  // 窗口 resize 事件可能早于 web 布局，容器尺寸观察才保证跨档重排
  const gridObserver = new ResizeObserver(() => remeasureTargets());

  // 行主序网格落点与容器高度的唯一来源；分隔线重开一行并计入高度
  function stackHomes(container) {
    const width = container.el.clientWidth;
    const cols = width >= TWO_COLUMN_MIN && !container.el.closest('.compressed') ? 2 : 1;
    const colW = cols === 2 ? (width - CARD_GAP) / 2 : width;
    let accY = 0;
    let colIdx = 0;
    let rowH = 0;
    container.items.forEach(item => {
      if (item.divider) {
        if (colIdx) { accY += rowH; colIdx = 0; }
        else if (accY > 0) accY -= CARD_GAP;
        item.divider.style.transform = `translateY(${accY + DIVIDER_SPACE}px)`;
        accY += DIVIDER_SPACE * 2 + item.divider.offsetHeight;
        return;
      }
      const r = item.row;
      if (r.exiting) return;
      if (!colIdx) rowH = r.baseH;
      r.homeX = colIdx ? colW + CARD_GAP : 0;
      r.homeY = accY;
      colIdx += 1;
      if (colIdx >= cols) { accY += rowH + CARD_GAP; colIdx = 0; }
    });
    if (colIdx) accY += rowH + CARD_GAP;
    container.cols = cols;
    container.colW = colW;
    container.totalH = Math.max(40, accY);
  }

  function registerContainer(el, colType) {
    const cards = [...el.querySelectorAll('.ex-card')];
    const cardMeta = cards.map((card, idx) => {
      const head = card.querySelector('.ex-head') || card;
      const more = card.querySelector('.ex-more');
      // offsetHeight 不含缩放，聚焦态重排也不会测到 CARD_FOCUSED_SCALE 的放大高度
      const baseH = Math.max(36, head.offsetHeight);
      return { card, head, more, baseH, idx, id: card.dataset.cardId };
    });
    const metaByCard = new Map(cardMeta.map(m => [m.card, m]));
    const container = { el, colType, totalH: 40 };
    // rail 仅同栏键迁移（换栏由下落层编排接续）；其余容器在非换栏重渲染时迁移
    const snap = identity?.get(colType) || null;
    const adopt = Boolean(snap && (colType === 'overview-rail' ? snap.railKey === el.dataset.railKey : !viewState.columnEntering));
    // 行对象创建时要读落点，所以先借测量对象算一遍，建好行后再把 items 指向行
    container.items = listItems(el, metaByCard);
    stackHomes(container);
    // 退场中的卡刷新重现时保持退场身份：先按全量取得合法落点，再腾位重算补位落点
    cardMeta.forEach(m => {
      m.prior = adopt ? snap.rows.get(m.id) || null : null;
      m.exiting = m.card.dataset.railExit === 'true' || Boolean(m.prior?.exiting);
    });
    if (cardMeta.some(m => m.exiting)) stackHomes(container);
    container.cw = adopt ? adoptHandle(TOKENS.cardPosition, snap.cw, container.colW) : engine.acquire({ value: container.colW, params: TOKENS.cardPosition });

    const focusedMeta = ui.focusedId ? cardMeta.find(m => m.id === ui.focusedId) : null;
    const sameColFocused = Boolean(focusedMeta);

    cardMeta.forEach(m => {
      const isFocused = ui.focusedId === m.id;
      const prior = m.prior;
      const arriving = colType === 'overview-rail' && adopt && !prior;
      const railExit = m.card.dataset.railExit === 'true';
      const exiting = m.exiting;
      const startY = prior ? prior.y.x : (arriving ? Math.max(m.homeY + m.baseH, el.closest('.ex-list-scroll').clientHeight + el.closest('.ex-list-scroll').scrollTop) : m.homeY);
      const yTarget = railExit ? Math.max(m.homeY + m.baseH, el.closest('.ex-list-scroll').clientHeight + el.closest('.ex-list-scroll').scrollTop + m.baseH) : m.homeY;

      const r = {
        id: m.id,
        colType,
        container,
        el: m.card,
        head: m.head,
        more: m.more,
        baseH: m.baseH,
        homeX: m.homeX,
        homeY: m.homeY,
        cw: container.cw,
        idx: m.idx,
        bh: prior ? adoptHandle(TOKENS.cardHeight, prior.bh, m.baseH) : engine.acquire({ value: m.baseH, params: TOKENS.cardHeight }),
        a: prior ? adoptHandle(TOKENS.cardActions, prior.a, isFocused ? prior.a.t : 0) : engine.acquire({ value: isFocused ? 1 : 0, params: TOKENS.cardActions }),
        x: prior ? adoptHandle(TOKENS.cardPosition, prior.x, m.homeX) : engine.acquire({ value: m.homeX, params: TOKENS.cardPosition }),
        y: prior ? adoptHandle(TOKENS.cardPosition, prior.y, yTarget) : engine.acquire({ value: startY, params: TOKENS.cardPosition }),
        drop: prior ? adoptHandle(TOKENS.columnFall, prior.drop, 0) : engine.acquire({ value: viewState.columnEntering && el.closest('.compressed') ? -1 : 0, params: TOKENS.columnFall }),
        arrivalTravel: m.homeY + m.baseH + 24,
        railArriving: arriving,
        railExiting: railExit,
        exiting,
        o: prior ? adoptHandle(TOKENS.cardFade, prior.o, exiting ? 0 : sameColFocused ? (isFocused ? 1 : CARD_RECESSED_OPACITY) : 1) : engine.acquire({ value: sameColFocused ? (isFocused ? 1 : CARD_RECESSED_OPACITY) : 1, params: TOKENS.cardFade }),
        s: prior ? adoptHandle(TOKENS.cardScale, prior.s, exiting ? CARD_EXIT_SCALE : sameColFocused ? (isFocused ? CARD_FOCUSED_SCALE : CARD_RECESSED_SCALE) : 1) : engine.acquire({ value: sameColFocused ? (isFocused ? CARD_FOCUSED_SCALE : CARD_RECESSED_SCALE) : 1, params: TOKENS.cardScale })
      };
      if (!prior) {
        // 换栏重挂载时按声明继承原速度，新到卡片以速度冲量入场，退场卡滑向下视口
        const carryV = arriving && !engine.reduceMotion ? -Math.max(450, (startY - yTarget) * 5) : undefined;
        if (r.y.t !== yTarget || carryV) r.y.retarget(yTarget, carryV !== undefined ? { velocity: carryV } : undefined);
      }
      // 迁移的聚焦卡若显现延迟未走完，按原延迟补完（不闪现，也不重放全程）
      if (prior && isFocused && prior.a.t !== 1) r.a.after(CARD_ACTION_DELAY, () => { if (ui.focusedId === m.id && !r.exiting) aim(r.a, 1); });
      m.card.style.height = Math.max(36, r.bh.x) + 'px';
      m.card.style.width = container.cw.x + 'px';
      m.card.style.transform = `translate(${m.homeX}px, ${r.y.x + r.drop.x * r.arrivalTravel}px) scale(${r.s.x})`;
      m.card.style.opacity = String(r.o.x);
      m.card.style.zIndex = isFocused ? 6 : 1;
      m.card.classList.toggle('expanded', isFocused);
      m.card.classList.toggle('recessed', sameColFocused && !isFocused);
      m.row = r;
      rows.push(r);
      // 刷新重现的退场卡：立即维持交互权移交，并把未决退场提交接到新行上收口
      if (exiting && !railExit) {
        r.el.inert = true;
        r.el.style.zIndex = 2;
        r.el.classList.remove('expanded', 'recessed');
        if (r.more) r.more.style.pointerEvents = 'none';
        pendingExits.forEach(entry => {
          const index = entry.rows.findIndex(row => row.id === r.id && !row.el.isConnected);
          if (index >= 0) entry.rows[index] = r;
        });
      }
      if (viewState.columnEntering && el.closest('.compressed')) {
        const groupDelay = el.closest('.compressed') ? 0 : 0.10;
        const rowDelay = (cardMeta.length - 1 - m.idx) * 0.035;
        r.drop.after(groupDelay + rowDelay + CARD_ACTION_DELAY, () => aim(r.drop, 0));
      }
      if (!m.more) return;

      m.head.addEventListener('click', e => {
        if (m.card.closest('.compressed')) return;
        e.stopPropagation();
        if (perspectiveDock.isExpanded()) perspectiveDock.setExpanded(false);
        setFocused(ui.focusedId === r.id ? null : r.id);
      });

      bindCardActions(m.card, r);
    });

    container.items = listItems(el, new Map(cardMeta.map(m => [m.card, m.row])));
    if (colType === 'overview-rail') {
      container.items.forEach(item => { if (item.row?.railExiting) item.row.exiting = true; });
      stackHomes(container);
      liveRows(container).forEach(row => aim(row.y, row.homeY));
    }
    if (adopt) identity.delete(colType);

    listContainers.push(container);
    gridObserver.observe(el);
    el.style.minHeight = Math.ceil(container.totalH) + 'px';
  }

  function remeasureTargets() {
    if (!rows.length) return;
    listContainers.forEach(c => {
      liveRows(c).forEach(r => {
        const nextBase = Math.max(36, r.more ? r.head.offsetHeight : r.el.scrollHeight);
        r.baseH = nextBase;
        aim(r.bh, nextBase);
      });
      stackHomes(c);
      aim(c.cw, c.colW);
      liveRows(c).forEach(r => {
        aim(r.x, r.homeX);
        aim(r.y, r.homeY);
      });
    });
  }

  function setFocused(id) {
    ui.focusedId = id;
    ui.lastAction = id ? `focus-card:${id}` : 'focus-collapse';
    engine.setActiveToken(id ? 'expand-card(240,21)' : 'collapse-card(240,21)');
    const activeRow = id ? rows.find(x => x.id === id && !x.exiting) : null;

    rows.forEach(r => {
      if (r.exiting) return;
      if (r.id !== id && r.more) r.more.style.pointerEvents = 'none';
      if (!id) {
        aim(r.a, 0);
        aim(r.x, r.homeX);
        aim(r.y, r.homeY);
        aim(r.o, 1);
        aim(r.s, 1);
        r.el.classList.remove('expanded', 'recessed');
        r.el.style.zIndex = 1;
      } else if (r.id === id) {
        r.el.classList.add('expanded');
        r.el.classList.remove('recessed');
        r.el.style.zIndex = 6;
        aim(r.x, r.homeX);
        aim(r.y, r.homeY);
        aim(r.o, 1);
        aim(r.s, CARD_FOCUSED_SCALE);
        // 显现回调挂在动作区句柄上：换目标后该转换被取代或句柄已释放，回调自动失效
        r.a.after(CARD_ACTION_DELAY, () => { if (ui.focusedId === id && !r.exiting) aim(r.a, 1); });

        const scroller = r.el.closest('.ex-list-scroll');
        if (scroller) {
          const needBottom = r.homeY + r.baseH + 12;
          const visBottom = scroller.scrollTop + scroller.clientHeight;
          if (needBottom > visBottom) {
            scroller.scrollTo({ top: Math.max(0, needBottom - scroller.clientHeight), behavior: engine.reduceMotion ? 'auto' : 'smooth' });
          } else if (r.homeY < scroller.scrollTop) {
            scroller.scrollTo({ top: Math.max(0, r.homeY - 4), behavior: engine.reduceMotion ? 'auto' : 'smooth' });
          }
        }
      } else if (activeRow && r.colType === activeRow.colType) {
        r.el.classList.remove('expanded');
        r.el.classList.add('recessed');
        r.el.style.zIndex = 1;
        aim(r.a, 0);
        aim(r.o, CARD_RECESSED_OPACITY);
        aim(r.s, CARD_RECESSED_SCALE);
        aim(r.x, r.homeX);
        aim(r.y, r.homeY);
      } else {
        r.el.classList.remove('expanded', 'recessed');
        r.el.style.zIndex = 1;
        aim(r.a, 0);
        aim(r.x, r.homeX);
        aim(r.y, r.homeY);
        aim(r.o, 1);
        aim(r.s, 1);
      }
    });
    renderInspectorOnly();
  }

  function exitCards(cards, commit) {
    const targets = new Set(cards);
    const exiting = rows.filter(row => targets.has(row.el));
    if (exiting.some(row => row.exiting)) return;
    if (!exiting.length) { commit(); return; }

    pendingExits.add({ rows: exiting, commit });
    ui.focusedId = null;
    exiting.forEach(row => {
      row.exiting = true;
      row.el.inert = true;
      row.el.classList.remove('expanded', 'recessed');
      row.el.style.zIndex = 2;
      if (row.more) row.more.style.pointerEvents = 'none';
      aim(row.o, 0);
      aim(row.s, CARD_EXIT_SCALE);
      aim(row.a, 0);
    });

    new Set(exiting.map(row => row.container)).forEach(container => {
      stackHomes(container);
      liveRows(container).forEach(row => {
        aim(row.x, row.homeX);
        aim(row.y, row.homeY);
        aim(row.a, 0);
        aim(row.o, 1);
        aim(row.s, 1);
        row.el.classList.remove('expanded', 'recessed');
        row.el.style.zIndex = 1;
        if (row.more) row.more.style.pointerEvents = 'none';
      });
    });
  }

  function bindCardActions(card, row) {
    const ev = boardState.store.events.find(e => e.id === row.id);
    const rule = row.id.startsWith('rule:') ? boardState.store.rules.find(r => r.id === row.id.slice(5)) : null;
    if (!ev && !rule) return;

    const finish = () => {
      if (ui.view === 'overdue' && !getBuckets().overdue.length) {
        switchWindowView(perspectiveDock.selectedKey());
      } else {
        renderCurrentView();
      }
    };
    const recordId = rule?.id || ev.id;
    const kind = rule ? 'rule' : 'event';

    // Hold 确认动作（打卡/归档/清理）：确认即提交，独立于组件生命周期；提交成功后反馈窗口走完
    // 再补位退场，提交终态与退场都完成才收尾渲染；明确失败立即恢复并放弃退场。
    // done 终态闩：giveUp（含失败晚于退场起点）与 conclude 恰有一个收尾会话，反馈计数恰扣一次。
    const holdCommit = (target, { command, verify, ...bindOpts }) => {
      if (!target?.el) return;
      const session = { ownsExit: false, commitSettled: false, exitSettled: false, done: false };
      const conclude = () => {
        if (!session.commitSettled || !session.exitSettled || session.done) return;
        session.done = true;
        viewState.confirmFeedbacks = Math.max(0, viewState.confirmFeedbacks - 1);
        finish();
      };
      const giveUp = message => {
        if (session.done) return;
        session.done = true;
        session.ownsExit = false;
        viewState.confirmFeedbacks = Math.max(0, viewState.confirmFeedbacks - 1);
        ui.lastAction = `error:${message}`;
        renderCurrentView();
      };
      const mount = bindHoldConfirmBtn(target.el, {
        ...bindOpts,
        onConfirm: () => {
          // 反馈计数只在提交身份成立时入账：同记录提交中再确认不叠加（否则计数永不回落，状态同步被无限推迟）
          session.ownsExit = recordCommits.start({
            id: `${command}:${recordId}`,
            command,
            payload: { id: recordId, ...(command === 'completeEvent' ? {} : { kind }) },
            verify: verify ? async () => verify(await execute('syncCalendar', {}), recordId) : null,
            onCommitted: () => { ui.lastAction = `${command}:${row.id}`; session.commitSettled = true; conclude(); },
            onFailed: error => giveUp(error?.message || '操作失败'),
            onUnknown: () => giveUp('操作结果未确认')
          });
          if (session.ownsExit) viewState.confirmFeedbacks += 1;
        },
        onFeedbackEnd: () => {
          if (!session.ownsExit || session.exitSettled) return;
          exitCards([card], () => { session.exitSettled = true; conclude(); });
        }
      });
      holdTeardowns.push(() => {
        mount.destroy();
        target.dispose?.();
        if (session.ownsExit && !session.exitSettled && !session.done) {
          session.exitSettled = true;
          conclude();
        }
      });
    };

    // 恢复/撤销完成走同一写入契约：点击即确认并立即提交，与补位退场并行，两路都结束才收尾。
    // 失败或结果未确认时终态化会话并恢复原状，已在途的退场残项不得再触发收尾或重复扣减反馈。
    const restoreCommit = btnEl => {
      if (!btnEl) return;
      const session = { commitSettled: false, exitSettled: false, done: false };
      const settle = () => {
        if (!session.commitSettled || !session.exitSettled || session.done) return;
        session.done = true;
        viewState.confirmFeedbacks = Math.max(0, viewState.confirmFeedbacks - 1);
        finish();
      };
      const giveUp = message => {
        if (session.done) return;
        session.done = true;
        viewState.confirmFeedbacks = Math.max(0, viewState.confirmFeedbacks - 1);
        ui.lastAction = `error:${message}`;
        renderCurrentView();
      };
      btnEl.addEventListener('click', event => {
        event.stopPropagation();
        if (session.done || recordCommits.pending(`restoreRecord:${recordId}`) || row.exiting) return;
        viewState.confirmFeedbacks += 1;
        session.commitSettled = false;
        session.exitSettled = false;
        session.done = false;
        recordCommits.start({
          id: `restoreRecord:${recordId}`,
          command: 'restoreRecord',
          payload: { id: recordId, kind },
          verify: async () => recordRestoredIn(await execute('syncCalendar', {}), recordId),
          onCommitted: () => { ui.lastAction = `restoreRecord:${row.id}`; session.commitSettled = true; settle(); },
          onFailed: error => giveUp(error?.message || '恢复失败'),
          onUnknown: () => giveUp('恢复结果未确认')
        });
        exitCards([card], () => { session.exitSettled = true; settle(); });
      });
    };

    const complete = mountHoldConfirmTarget(card.querySelector('[data-hold-complete]'));
    if (complete) holdCommit(complete, {
      command: 'completeEvent',
      verify: eventCompletedIn,
      confettiColor: ev ? getTag(ev.tagId).color : null,
      withConfetti: true
    });
    const archive = mountHoldConfirmTarget(card.querySelector('[data-hold-archive]'));
    if (archive) holdCommit(archive, { command: 'archiveRecord', verify: recordArchivedIn, withConfetti: false });
    card.querySelector('[data-edit-event]')?.addEventListener('click', event => {
      event.stopPropagation();
      openUnifiedEditor(rule ? { ruleId: rule.id } : { eventId: ev.id });
    });
    restoreCommit(card.querySelector('[data-restore-record]'));
    const purge = mountHoldConfirmTarget(card.querySelector('[data-purge-record]'));
    holdCommit(purge, { command: 'purgeRecord', verify: recordPurgedFrom, withConfetti: false });
  }

  function reset() {
    holdTeardowns.forEach(teardown => teardown());
    holdTeardowns = [];
    if (rows.length) {
      identity = new Map(listContainers.map(container => {
        const captured = new Map();
        rows.forEach(r => {
          if (r.container !== container || !r.el.isConnected) return;
          captured.set(r.id, { exiting: r.exiting, bh: grab(r.bh), a: grab(r.a), x: grab(r.x), y: grab(r.y), drop: grab(r.drop), o: grab(r.o), s: grab(r.s) });
        });
        return [container.colType, { railKey: container.colType === 'overview-rail' ? container.el.dataset.railKey : null, cw: grab(container.cw), rows: captured }];
      }));
    }
    // 卸载即销毁：在途的下落层与详情淡变随视图卸载释放，旧延迟任务随句柄作废
    departures.forEach(item => { item.layer.remove(); item.fall.release(); });
    departures = [];
    detailFades.forEach((motion, el) => {
      if (!motion.entering) el.remove();
      else { el.style.opacity = ''; el.style.transform = ''; }
      motion.opacity.release();
      motion.position.release();
    });
    detailFades.clear();
    rows.forEach(releaseRow);
    listContainers.forEach(c => c.cw.release());
    gridObserver.disconnect();
    rows = [];
    listContainers = [];
  }

  const rowPosition = row => row.y.x + row.drop.x * row.arrivalTravel;

  function getRailMetrics(pane) {
    const scroll = pane?.querySelector('.ex-list-scroll');
    if (!scroll) return null;
    return {
      width: scroll.clientWidth,
      left: scroll.offsetLeft,
      top: scroll.offsetTop,
      height: scroll.clientHeight,
      listTop: scroll.querySelector('.ex-list').offsetTop - scroll.scrollTop,
      badgeSize: parseFloat(getComputedStyle(scroll).getPropertyValue('--tag-size'))
    };
  }

  function railBadgeOpacity(center, viewportHeight, badgeSize) {
    const clearance = Math.min(center, viewportHeight - center) - badgeSize / 2;
    return clamp(clearance / (badgeSize / 4), 0, 1);
  }

  function frameRender() {
    const settled = spring => Math.abs(spring.x - spring.t) < CARD_SETTLED_POSITION && Math.abs(spring.v) < CARD_SETTLED_VELOCITY;
    const finished = [...pendingExits].filter(entry => entry.rows.every(row => !row.el.isConnected ||
      (settled(row.o) && settled(row.s))) &&
      rows.every(row => row.exiting || (settled(row.x) && settled(row.y) && settled(row.s))));
    finished.forEach(entry => pendingExits.delete(entry));
    finished.forEach(entry => entry.commit?.());
    const rail = viewState.activePane?.querySelector('.col-pane.compressed');
    const railMetrics = getRailMetrics(rail);
    departures = departures.filter(item => {
      if (!item.layer.isConnected || (item.fall.t === 1 && settled(item.fall))) {
        item.layer.remove();
        item.fall.release();
        return false;
      }
      const y = item.fall.x * item.travel;
      item.el.style.transform = `translateY(${f2(y)}px)`;
      if (railMetrics) {
        item.layer.style.height = `${railMetrics.height}px`;
        item.el.style.opacity = railBadgeOpacity(item.center + y, railMetrics.height, railMetrics.badgeSize).toFixed(3);
      }
      return true;
    });
    for (const [el, { opacity, position, entering }] of detailFades) {
      if (!el.isConnected || (settled(opacity) && settled(position))) {
        if (!entering) el.remove();
        else { el.style.opacity = ''; el.style.transform = ''; }
        detailFades.delete(el);
        opacity.release();
        position.release();
      } else {
        el.style.opacity = String(clamp(opacity.x, 0, 1));
        el.style.transform = `translateY(${f2(position.x)}px)`;
      }
    }
    if (rail) rail.style.transform = `scale(${railPress.x.toFixed(4)})`;
    if (!rows.length) return;
    rows.forEach(r => {
      if (r.railArriving && r.y.x <= r.y.t) {
        r.railArriving = false;
        if (!engine.reduceMotion) {
          const siblings = rows.filter(row => row.colType === r.colType && !row.exiting && row.homeY < r.homeY).sort((a, b) => b.homeY - a.homeY).slice(0, 3);
          siblings.forEach((row, index) => impulse(row.y, -65 / (index + 1)));
        }
      }
      if (r.railExiting && settled(r.y)) {
        r.el.remove();
        r.railExiting = false;
      }
      const height = Math.max(36, r.bh.x);
      const y = rowPosition(r);
      const railOpacity = r.colType === 'overview-rail' && railMetrics
        ? railBadgeOpacity(railMetrics.listTop + y + height / 2, railMetrics.height, railMetrics.badgeSize)
        : 1;
      r.el.style.height = f2(height) + 'px';
      r.el.style.width = f2(r.cw.x) + 'px';
      r.el.style.transform = `translate(${f2(r.x.x)}px, ${f2(y)}px) scale(${r.s.x.toFixed(4)})`;
      r.el.style.opacity = (clamp(r.o.x, 0, 1) * railOpacity).toFixed(3);
      r.el.style.pointerEvents = r.exiting || Math.abs(r.drop.x) > 0.02 ? 'none' : 'auto';
      if (!r.more) return;

      const a = clamp(r.a.x, 0, 1);
      r.more.style.opacity = a.toFixed(3);
      r.more.style.transform = `translateX(${f2((1 - r.a.x) * 10)}px)`;
      r.more.style.pointerEvents = ui.focusedId === r.id && a > 0.25 ? 'auto' : 'none';
    });
    listContainers.forEach(c => {
      // 保留退场行的占位，避免后续分类在淡出期间整段跳动。
      if (c.items.some(({ row }) => row?.exiting && !row.railExiting && row.el.isConnected)) return;
      c.el.style.minHeight = Math.ceil(c.totalH) + 'px';
    });
  }

  function captureColumnFade(pane, children, offset) {
    const frame = pane.getBoundingClientRect();
    const layer = document.createElement('div');
    layer.className = 'column-fall-layer';
    layer.setAttribute('aria-hidden', 'true');
    layer.inert = true;
    detailScroll.set(layer, children.map(child => child.scrollTop));
    children.forEach(child => {
      const rect = child.getBoundingClientRect();
      const clone = child.cloneNode(true);
      clone.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
      clone.removeAttribute('id');
      clone.style.cssText += `;position:absolute;left:${rect.left - frame.left}px;top:${rect.top - frame.top - offset}px;width:${rect.width}px;height:${rect.height}px;pointer-events:none;`;
      clone.style.transform = 'none';
      clone.style.opacity = '1';
      layer.appendChild(clone);
    });
    return layer;
  }

  // 取走分层运动记录供复用（句柄保持存活，由复用方重定目标或由调用方释放）
  function takeDetailMotion(el) {
    const motion = detailFades.get(el);
    if (motion) detailFades.delete(el);
    return motion || null;
  }

  function startDetailMotion(el, entering, prior, key) {
    const opacity = prior?.opacity ?? engine.acquire({ value: entering ? 0 : 1, params: TOKENS.fade });
    const position = prior?.position ?? engine.acquire({ value: entering ? -10 : 0, params: TOKENS.fade });
    const opacityTarget = entering ? 1 : 0;
    const positionTarget = entering ? 0 : 10;
    const reduced = engine.reduceMotion;
    opacity.retarget(opacityTarget, reduced ? { velocity: reducedVelocity(opacity, opacityTarget) } : undefined);
    position.retarget(positionTarget, reduced ? { velocity: reducedVelocity(position, positionTarget) } : undefined);
    el.style.opacity = String(clamp(opacity.x, 0, 1));
    el.style.transform = `translateY(${f2(position.x)}px)`;
    detailFades.set(el, { opacity, position, entering, key });
  }

  function switchColumns(col) {
    const detail = viewState.activePane.querySelector('.overview-detail');
    const rail = viewState.activePane.querySelector('.col-pane.compressed');
    const detailContent = pane => [...pane.children].filter(child => !child.classList.contains('column-fall-layer'));
    const previousDetailLayers = [...detail.children].filter(child => child.classList.contains('column-fall-layer'));
    const children = detailContent(detail);
    const outgoing = takeDetailMotion(children[0]);
    // 同列进入元素共享同一对淡变句柄：与 outgoing 同句柄的在途运动继续交给退场层反向，
    // 若随 slice(1) 释放，已死句柄的 retarget 不再推进，退场捕获层会永远停在半途
    const sharedWithOutgoing = motion => outgoing
      && (motion.opacity === outgoing.opacity || motion.position === outgoing.position);
    children.slice(1).forEach(el => {
      const motion = takeDetailMotion(el);
      if (!motion || sharedWithOutgoing(motion)) return;
      motion.opacity.release();
      motion.position.release();
    });
    const detailLayer = captureColumnFade(detail, children, outgoing?.position.x ?? 0);
    const returningLayer = previousDetailLayers.find(layer => detailFades.get(layer)?.key === col);
    const returning = returningLayer ? takeDetailMotion(returningLayer) : null;
    const returningScroll = detailScroll.get(returningLayer) || [];
    returningLayer?.remove();
    // 非回收详情层的在途运动随层带走，重渲染后再重注，穿越内部 reset 仍复用原对象
    const carriedLayers = previousDetailLayers
      .filter(layer => layer !== returningLayer)
      .map(layer => ({ layer, motion: takeDetailMotion(layer) }));
    // 重渲染会替换并脱离旧滚动区，浏览器随后把其布局读数归零；下落层只能使用切换前的快照。
    const { width, left, top, height, listTop, badgeSize } = getRailMetrics(rail);
    // 下落层参数取自旧 rail 布局；层与句柄在重渲染（内部 reset 清理在途层）之后创建并挂载
    const railRows = rows.filter(row => row.colType === 'overview-rail');
    const railFalls = railRows.map((row, idx) => {
      const top = rowPosition(row) + listTop;
      const center = top + row.bh.x / 2;
      return { el: row.el, top, center, height: row.bh.x, opacity: railBadgeOpacity(center, height, badgeSize), delay: (railRows.length - 1 - idx) * 0.035, travel: height - top + row.bh.x };
    }).filter(spec => spec.opacity > 0);
    ui.activeCol = col;
    viewState.columnEntering = true;
    renderOverview(viewState.activePane);
    viewState.columnEntering = false;
    const nextDetail = viewState.activePane.querySelector('.overview-detail');
    const nextRail = viewState.activePane.querySelector('.col-pane.compressed');
    const enteringDetail = detailContent(nextDetail);
    enteringDetail.forEach((el, index) => { if (returningScroll[index] != null) el.scrollTop = returningScroll[index]; });
    carriedLayers.forEach(({ layer, motion }) => {
      if (motion) detailFades.set(layer, motion);
      nextDetail.appendChild(layer);
    });
    nextDetail.appendChild(detailLayer);
    [...carriedLayers.map(({ layer }) => layer), detailLayer].forEach(layer => {
      [...layer.children].forEach((child, index) => { child.scrollTop = detailScroll.get(layer)[index]; });
    });
    startDetailMotion(detailLayer, false, outgoing, ui.activeCol === 'pending' ? 'completed' : 'pending');
    enteringDetail.forEach(el => startDetailMotion(el, true, returning, col));
    railFalls.forEach(spec => {
      const layer = document.createElement('div');
      layer.className = 'column-fall-layer';
      layer.setAttribute('aria-hidden', 'true');
      layer.inert = true;
      Object.assign(layer.style, {
        inset: `${top}px auto auto ${left}px`,
        width: `${width}px`,
        height: `${height}px`,
        borderRadius: '0'
      });
      const clone = spec.el.cloneNode(true);
      clone.removeAttribute('data-card-id');
      clone.style.cssText = `top:${spec.top}px;height:${spec.height}px;opacity:${spec.opacity};pointer-events:none;`;
      layer.appendChild(clone);
      const fall = engine.acquire({ value: 0, params: TOKENS.columnFall });
      fall.after(spec.delay, () => aim(fall, 1));
      departures.push({ el: clone, layer, fall, center: spec.center, travel: spec.travel });
    });
    departures.forEach(item => nextRail.appendChild(item.layer));
  }

  function flushPendingCommits() {
    const entries = [...pendingExits];
    pendingExits.clear();
    entries.forEach(entry => entry.commit?.());
    externalExits.flush();
  }

  // 只读运动观察：返回卡片各运动句柄（x/v/t/active 只读），供测试与展示环境查看当前值、速度与目标
  const inspect = id => {
    const row = rows.find(entry => entry.id === id);
    return row ? { a: row.a, o: row.o, s: row.s, x: row.x, y: row.y, bh: row.bh, drop: row.drop } : null;
  };

  focusDeck = { reset, registerContainer, remeasureTargets, setFocused, frameRender, exitCards, switchColumns, hasPendingExits, flushPendingCommits, inspect, registerExternalExits, registerColumnSwitch };

}

function setActiveCol(col, keepFocus) {
  if (focusDeck.hasPendingExits() || nativeState.nativeMutationCount) { viewState.deferredColumn = { col, keepFocus }; return; }
  if (ui.activeCol === col) return;
  if (ui.focusedId) focusDeck.setFocused(null);
  railPress.retarget(1, { velocity: railPress.v - 0.7 });
  if (externalColumnSwitch) externalColumnSwitch(col);
  else focusDeck.switchColumns(col);
  if (keepFocus) viewState.activePane?.querySelector('.compressed')?.focus({ preventScroll: true });
  engine.setActiveToken('column-fall(260,24)');
  ui.lastAction = `focus-col:${col}`;
  renderInspectorOnly();
}

export {
  CARD_ACTION_DELAY,
  CARD_EXIT_SCALE,
  CARD_FOCUSED_SCALE,
  CARD_GAP,
  CARD_RECESSED_OPACITY,
  CARD_RECESSED_SCALE,
  CARD_SETTLED_POSITION,
  CARD_SETTLED_VELOCITY,
  DIVIDER_SPACE,
  TWO_COLUMN_MIN,
  focusDeck,
  mountFocusCard,
  setActiveCol
};
