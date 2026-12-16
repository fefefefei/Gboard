import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserStubs, buildFocusList, StubResizeObserver } from './helpers/stub-dom.js';
import { flush, fakeClock, fire } from './helpers/test-helpers.js';

// Focus Card 行为测试：Seam 为 focusDeck 公开接口（mountFocusCard/registerContainer/
// setFocused/remeasureTargets/frameRender/exitCards/reset/inspect）与 motion.js 的
// engine.advance 可控时间。测试通过只读运动句柄（x/v/t/active）观察当前目标、
// 过时回调、交互权与卸载释放，不断言像素、帧数或弹簧耗时。

installBrowserStubs();
globalThis.ResizeObserver = StubResizeObserver;

const focusCard = await import('../../WebUI/modules/focus-card.js');
const { engine } = await import('../../WebUI/modules/motion.js');
const { ui, viewState, boardState } = await import('../../WebUI/modules/state.js');
const { StubElement } = await import('./helpers/stub-dom.js');

let docRoot;
const freshList = (options = {}) => {
  docRoot = installBrowserStubs().docRoot;
  const built = buildFocusList({ root: docRoot, ...options });
  // 先释放上一闭包的行运动，再重挂载以隔离身份映射
  // （stub 的 isConnected 不感知旧 docRoot 丢弃；生产路径旧节点会真正脱离 document）
  focusCard.focusDeck.reset();
  focusCard.mountFocusCard({ renderCurrentView() {}, switchWindowView() {}, openUnifiedEditor() {}, renderOverview() {} });
  ui.focusedId = null;
  focusCard.focusDeck.registerContainer(built.list, built.list.dataset.list);
  return built;
};

focusCard.mountFocusCard({ renderCurrentView() {}, switchWindowView() {}, openUnifiedEditor() {}, renderOverview() {} });
const focusDeck = () => focusCard.focusDeck;

test('聚焦 A：动作区延迟显现并稳定到达，同栏其余卡片退居后景', () => {
  const { cards } = freshList();
  const a = focusDeck().inspect('e0');
  const b = focusDeck().inspect('e1');
  assert.ok(a && b, 'inspect 应返回已注册卡片的运动句柄');

  focusDeck().setFocused('e0');
  assert.equal(ui.focusedId, 'e0');
  assert.ok(cards[0].card.classList.contains('expanded'), '当前目标立即取得聚焦态');
  assert.ok(cards[1].card.classList.contains('recessed'), '同栏其余卡片立即退居后景');
  assert.equal(a.a.t, 0, '动作区显现延迟未到期前目标不变');
  assert.equal(a.a.active, false);
  assert.equal(a.o.t, 1);
  assert.equal(a.s.t, 1.018);
  assert.equal(b.o.t, 0.56);
  assert.equal(b.s.t, 0.968);

  engine.advance(0.07);
  assert.equal(a.a.t, 0, '0.08s 显现延迟未到，不提前显现');
  engine.advance(0.02);
  assert.equal(a.a.t, 1, '显现延迟到期后重定目标为 1');
  assert.equal(a.a.active, true);
  engine.advance(3);
  assert.equal(a.a.x, 1, '动作区稳定到达展开值');
  assert.equal(a.a.v, 0);
  assert.equal(a.a.active, false);
  assert.equal(b.o.x, 0.56, '后景卡稳定到达退后透明度');
  assert.equal(b.s.x, 0.968);
});

const tick = seconds => {
  engine.advance(seconds);
  focusDeck().frameRender();
};

test('A 展开途中收起：从当前状态反向，过时显现回调不生效', () => {
  const { cards } = freshList();
  const a = focusDeck().inspect('e0');
  focusDeck().setFocused('e0');
  tick(0.04);
  const s0 = a.s.x;
  const v0 = a.s.v;
  focusDeck().setFocused(null);
  assert.equal(a.s.x, s0, '收起瞬间值连续（C⁰）');
  assert.equal(a.s.v, v0, '收起瞬间速度连续（C¹）');
  assert.equal(a.s.t, 1);
  tick(3);
  assert.equal(a.a.t, 0, '过时的显现回调不得改写目标');
  assert.equal(a.a.x, 0, '动作区保持隐藏');
  assert.equal(a.o.x, 1);
  assert.equal(a.s.x, 1);
  assert.equal(cards[0].more.style.pointerEvents, 'none', '收起后动作区不接收输入');
});

test('A → B 途中转向 C：无需复位，只有 C 取得交互权，旧卡动作区立即停止接收输入', () => {
  const { cards } = freshList();
  const a = focusDeck().inspect('e0');
  const b = focusDeck().inspect('e1');
  const c = focusDeck().inspect('e2');
  focusDeck().setFocused('e0');
  tick(0.5);
  assert.equal(cards[0].more.style.pointerEvents, 'auto', '展开完成后动作区可交互');
  focusDeck().setFocused('e1');
  assert.equal(cards[0].more.style.pointerEvents, 'none', '旧卡动作区立即交出交互权');
  assert.ok(cards[0].card.classList.contains('recessed'));
  assert.ok(cards[1].card.classList.contains('expanded'));
  assert.equal(String(cards[0].card.style.zIndex), '1');
  assert.equal(String(cards[1].card.style.zIndex), '6');
  tick(0.03);
  focusDeck().setFocused('e2');
  tick(3);
  assert.equal(a.a.x, 0);
  assert.equal(b.a.x, 0, 'B 的过时显现回调不生效');
  assert.equal(c.a.x, 1, '只有最终目标 C 的动作区展开');
  assert.equal(cards[2].more.style.pointerEvents, 'auto');
  assert.equal(cards[0].more.style.pointerEvents, 'none');
  assert.equal(cards[1].more.style.pointerEvents, 'none');
});

test('A → B → A：连续打断后回到 A，无过时操作排队回放', () => {
  const { cards } = freshList();
  const a = focusDeck().inspect('e0');
  const b = focusDeck().inspect('e1');
  focusDeck().setFocused('e0');
  tick(0.04);
  const s0 = a.s.x;
  const v0 = a.s.v;
  focusDeck().setFocused('e1');
  assert.equal(a.s.x, s0, '转向 B 瞬间 A 缩放值连续');
  assert.equal(a.s.v, v0, '转向 B 瞬间 A 缩放速度连续');
  tick(0.03);
  focusDeck().setFocused('e0');
  tick(3);
  assert.equal(a.a.x, 1, '最终回到 A 的动作区展开');
  assert.equal(b.a.x, 0, 'B 的过时显现回调不生效');
  assert.ok(cards[0].card.classList.contains('expanded'));
  assert.ok(cards[1].card.classList.contains('recessed'));
  assert.equal(cards[0].more.style.pointerEvents, 'auto');
  assert.equal(cards[1].more.style.pointerEvents, 'none');
});

test('重复点击当前卡片直接收起，收起途中重开从当前状态反向', () => {
  const { cards } = freshList();
  const a = focusDeck().inspect('e0');
  focusDeck().setFocused('e0');
  tick(0.5);
  assert.equal(a.a.x, 1);
  focusDeck().setFocused(null);
  assert.ok(!cards[0].card.classList.contains('expanded'), '收起立即移除聚焦态');
  tick(0.05);
  const s0 = a.s.x;
  const v0 = a.s.v;
  focusDeck().setFocused('e0');
  assert.equal(a.s.x, s0, '重开瞬间值连续');
  assert.equal(a.s.v, v0, '重开瞬间速度连续');
  assert.equal(a.s.t, 1.018);
  tick(3);
  assert.equal(a.s.x, 1.018);
  assert.equal(a.a.x, 1);
  assert.ok(cards[0].card.classList.contains('expanded'));
});

test('转换中重排：目标更新而运动延续，聚焦与交互状态保持', () => {
  const { cards, list } = freshList({ scrollWidth: 400 });
  focusDeck().setFocused('e1');
  tick(0.05);
  const a = focusDeck().inspect('e1');
  const yx0 = a.y.x;
  const yv0 = a.y.v;
  const xx0 = a.x.x;
  cards[1].head.offsetHeight = 64;
  list.clientWidth = 700;
  focusDeck().remeasureTargets();
  assert.equal(a.bh.t, 64, '重测后的高度目标生效');
  assert.equal(a.y.t, 0, '两列网格下重排更新纵向落点目标');
  assert.equal(a.x.t, 354, '两列网格下重排更新横向落点目标');
  assert.equal(a.y.x, yx0, '重排瞬间 y 值连续');
  assert.equal(a.y.v, yv0, '重排瞬间 y 速度连续');
  assert.equal(a.x.x, xx0, '重排瞬间 x 值连续');
  tick(3);
  assert.equal(a.y.x, a.y.t);
  assert.equal(a.bh.x, 64);
  assert.ok(cards[1].card.classList.contains('expanded'), '重排不打断聚焦态');
  assert.equal(cards[1].more.style.pointerEvents, 'auto');
});

test('卸载（reset）：释放全部行运动与延迟任务，重新注册从静止开始', () => {
  const { list } = freshList();
  focusDeck().setFocused('e0');
  tick(0.02);
  focusDeck().reset();
  assert.equal(engine.springs.size, 1, '仅剩共享 railPress 弹簧，行运动全部释放');
  tick(1);
  ui.focusedId = null;
  const built = buildFocusList({ root: docRoot });
  docRoot.appendChild(built.scroller);
  focusDeck().registerContainer(built.list, built.list.dataset.list);
  const a2 = focusDeck().inspect('e0');
  assert.equal(a2.a.active, false);
  assert.equal(a2.a.t, 0);
  assert.equal(a2.y.v, 0);
  tick(1);
  assert.equal(a2.a.x, 0, '旧显现延迟回调不作用于新句柄');
  assert.equal(a2.y.x, a2.y.t);
  assert.equal(list.dataset.list, 'overview-pending');
});

test('退场（exitCards）：立即交出交互权，稳定后恰一次提交', () => {
  const { cards } = freshList();
  const a = focusDeck().inspect('e0');
  let commits = 0;
  focusDeck().setFocused('e0');
  tick(0.5);
  focusDeck().exitCards([cards[0].card], () => { commits += 1; });
  assert.equal(cards[0].card.inert, true, '退场立即停止接收输入');
  assert.equal(commits, 0, '退场未稳定前不提交');
  assert.equal(a.o.t, 0);
  assert.equal(a.s.t, 0.96);
  assert.equal(a.a.t, 0);
  tick(1);
  assert.equal(commits, 1, '退场稳定后提交恰一次');
  tick(2);
  assert.equal(commits, 1, '稳定后不重复提交');
});

test('flushPendingCommits：立即执行未决退场提交且不重复', () => {
  const { cards } = freshList();
  let commits = 0;
  focusDeck().exitCards([cards[0].card], () => { commits += 1; });
  focusDeck().flushPendingCommits();
  assert.equal(commits, 1);
  tick(2);
  assert.equal(commits, 1);
});

test('减弱动态效果：无过冲，打断保持，交互权立即移交', () => {
  const { cards } = freshList();
  engine.reduceMotion = true;
  try {
    const a = focusDeck().inspect('e0');
    focusDeck().setFocused('e0');
    let maxA = 0;
    let maxS = 0;
    for (let i = 0; i < 40; i++) {
      tick(1 / 30);
      maxA = Math.max(maxA, a.a.x);
      maxS = Math.max(maxS, a.s.x);
    }
    assert.equal(a.a.x, 1);
    assert.ok(maxA <= 1 + 1e-9, '动作区不越过目标');
    assert.ok(maxS <= 1.018 + 1e-9, '缩放不越过目标');
    focusDeck().setFocused('e1');
    assert.equal(cards[0].more.style.pointerEvents, 'none', '交互权立即移交');
    tick(3);
    assert.equal(a.a.x, 0);
    assert.equal(a.s.x, 0.968);
  } finally {
    engine.reduceMotion = false;
  }
});

// 概览分栏结构：pane > (detail.overview-detail + railPane.col-pane.compressed > scroller > list[data-rail-key])
const buildOverviewPane = () => {
  const pane = new StubElement('div');
  pane.isRoot = true;
  const detail = new StubElement('div');
  detail.classList.add('overview-detail');
  const railPane = new StubElement('div');
  railPane.classList.add('col-pane');
  railPane.classList.add('compressed');
  const scroller = new StubElement('div');
  scroller.classList.add('ex-list-scroll');
  scroller.clientHeight = 600;
  scroller.clientWidth = 80;
  const content = new StubElement('section');
  content.classList.add('detail-content');
  detail.appendChild(content);
  const railCards = [];
  const buildRailList = () => {
    const list = new StubElement('div');
    list.classList.add('ex-list');
    list.setAttribute('data-list', 'overview-rail');
    list.setAttribute('data-rail-key', 'rail');
    list.clientWidth = 80;
    railCards.length = 0;
    ['e0', 'e1', 'e2'].forEach(id => {
      const card = new StubElement('div');
      card.classList.add('ex-card');
      card.setAttribute('data-card-id', id);
      const head = new StubElement('div');
      head.classList.add('ex-head');
      head.offsetHeight = 44;
      card.appendChild(head);
      list.appendChild(card);
      railCards.push(card);
    });
    return list;
  };
  const list = buildRailList();
  scroller.appendChild(list);
  railPane.appendChild(scroller);
  pane.appendChild(detail);
  pane.appendChild(railPane);
  return { pane, detail, railPane, scroller, list, buildRailList, content };
};

test('卸载收口：reset 释放在途的下落层与详情淡变，无残留句柄与临时视觉对象', () => {
  const view = buildOverviewPane();
  focusDeck().reset();
  focusCard.mountFocusCard({ renderCurrentView() {}, switchWindowView() {}, openUnifiedEditor() {}, renderOverview() {} });
  viewState.activePane = view.pane;
  ui.activeCol = 'pending';
  ui.focusedId = null;
  focusDeck().registerContainer(view.list, 'overview-rail');
  tick(1);
  focusDeck().switchColumns('completed');
  tick(0.05);
  assert.ok(view.detail.children.some(child => child.classList.contains('column-fall-layer')), '退场详情捕获层在途');
  assert.ok(view.railPane.children.some(child => child.classList.contains('column-fall-layer')), 'rail 下落层在途');

  focusDeck().reset();
  assert.equal(engine.springs.size, 1, 'reset 后仅剩共享 railPress 弹簧，在途句柄全部释放');
  assert.ok(!view.detail.children.some(child => child.classList.contains('column-fall-layer')), '详情捕获层已移除');
  assert.ok(!view.railPane.children.some(child => child.classList.contains('column-fall-layer')), 'rail 下落层已移除');
  tick(1);
  assert.equal(engine.springs.size, 1, '旧延迟任务随句柄作废，无复活句柄');
  viewState.activePane = null;
});

test('分栏切换：旧 rail 滚动区随重渲染脱离后，下落层仍沿用切换前几何而非被压成 0 宽', () => {
  const view = buildOverviewPane();
  const values = {
    clientWidth: 80,
    clientHeight: 600,
    offsetLeft: 4,
    offsetTop: 0
  };
  for (const [property, value] of Object.entries(values)) {
    let current = value;
    Object.defineProperty(view.scroller, property, {
      configurable: true,
      get: () => view.scroller.isConnected ? current : 0,
      set: next => { current = Number(next); }
    });
  }
  const renderOverview = () => {
    [...view.detail.children].forEach(child => { if (!child.classList.contains('column-fall-layer')) child.remove(); });
    const nextContent = new StubElement('section');
    nextContent.classList.add('detail-content');
    view.detail.appendChild(nextContent);

    const nextScroller = new StubElement('div');
    nextScroller.classList.add('ex-list-scroll');
    nextScroller.clientHeight = 600;
    nextScroller.clientWidth = 80;
    nextScroller.offsetLeft = 4;
    const nextList = new StubElement('div');
    nextList.classList.add('ex-list');
    nextList.setAttribute('data-list', 'overview-rail');
    nextList.setAttribute('data-rail-key', 'rail');
    ['n0', 'n1', 'n2'].forEach(id => {
      const card = new StubElement('div');
      card.classList.add('ex-card');
      card.setAttribute('data-card-id', id);
      const head = new StubElement('div');
      head.classList.add('ex-head');
      head.offsetHeight = 44;
      card.appendChild(head);
      nextList.appendChild(card);
    });
    nextScroller.appendChild(nextList);
    view.railPane.replaceChildren(nextScroller);
    focusDeck().reset();
    focusDeck().registerContainer(nextList, 'overview-rail');
  };

  focusDeck().reset();
  focusCard.mountFocusCard({ renderCurrentView() {}, switchWindowView() {}, openUnifiedEditor() {}, renderOverview });
  viewState.activePane = view.pane;
  ui.activeCol = 'pending';
  ui.focusedId = null;
  focusDeck().registerContainer(view.list, 'overview-rail');
  tick(1);

  focusDeck().switchColumns('completed');
  const layers = view.railPane.children.filter(child => child.classList.contains('column-fall-layer'));
  assert.equal(layers.length, 3, '旧 rail 每张可见卡片都应进入退场层');
  assert.ok(layers.every(layer => layer.style.width === '80px'),
    `离场层应保留切换前 rail 宽度 80px，实际 ${layers.map(layer => layer.style.width).join(', ')}`);
  assert.ok(layers.every(layer => layer.style.inset === '0px auto auto 4px'),
    `离场层应保留切换前 rail 横向位置 4px，实际 ${layers.map(layer => layer.style.inset).join(' | ')}`);
  tick(0.05);
  assert.ok(layers.some(layer => layer.children[0].style.transform !== 'translateY(0px)'),
    '退场层有非零宽度后应驱动克隆卡片向下离开');
  viewState.activePane = null;
});

test('快速换栏 A→B→A→B：多元素详情共享淡变句柄，退场捕获层不因句柄被误释放而滞留', () => {
  const view = buildOverviewPane();
  focusDeck().reset();
  viewState.activePane = view.pane;
  ui.activeCol = 'pending';
  ui.focusedId = null;
  // 真实 overview 详情含两个子元素（subview-head + ex-list-scroll）共用同一对淡变句柄；
  // 单元素夹具测不出 children.slice(1) 误释放 outgoing 共享句柄的缺陷
  const renderOverview = () => {
    [...view.detail.children].forEach(child => { if (!child.classList.contains('column-fall-layer')) child.remove(); });
    ['subview-head', 'ex-list-scroll'].forEach(cls => {
      const el = new StubElement('div');
      el.classList.add(cls);
      el.setAttribute('data-col', ui.activeCol);
      view.detail.appendChild(el);
    });
    focusDeck().reset();
    focusDeck().registerContainer(view.list, 'overview-rail');
  };
  focusCard.mountFocusCard({ renderCurrentView() {}, switchWindowView() {}, openUnifiedEditor() {}, renderOverview });
  focusDeck().registerContainer(view.list, 'overview-rail');
  tick(1);
  const baselineSprings = engine.springs.size;
  focusDeck().switchColumns('completed');
  tick(0.05);
  focusDeck().switchColumns('pending');
  tick(0.05);
  focusDeck().switchColumns('completed');
  tick(0.05);
  focusDeck().switchColumns('pending');
  tick(3);
  assert.ok(!view.detail.children.some(child => child.classList.contains('column-fall-layer')), '快速换栏后详情捕获层不滞留');
  assert.ok(!view.railPane.children.some(child => child.classList.contains('column-fall-layer')), '快速换栏后 rail 下落层不滞留');
  assert.equal(engine.springs.size, baselineSprings, '在途层句柄全部释放，无多余弹簧残留');
});

test('分栏切换：rail 卡片跨栏延续运动，退场详情层重开时从当前状态反向，完成后无残留', () => {
  const view = buildOverviewPane();
  focusDeck().reset();
  viewState.activePane = view.pane;
  ui.activeCol = 'pending';
  ui.focusedId = null;
  // 模拟真实重渲染（对齐 overview.js）：详情内容替换；rail 换新壳但保留旧卡片元素并重插，
  // 之后 reset+register，使快照在元素仍连接时捕获 y/v 接续
  const renderOverview = () => {
    [...view.detail.children].forEach(child => { if (!child.classList.contains('column-fall-layer')) child.remove(); });
    const nextContent = new StubElement('section');
    nextContent.classList.add('detail-content');
    view.detail.appendChild(nextContent);
    const previousCards = [...view.list.children];
    view.scroller.removeChild(view.list);
    view.list = view.buildRailList();
    previousCards.forEach(card => {
      const replacement = [...view.list.children].find(item => item.dataset.cardId === card.dataset.cardId);
      if (replacement) view.list.removeChild(replacement);
      else card.setAttribute('data-rail-exit', 'true');
      delete card.dataset.railExit;
      view.list.appendChild(card);
    });
    view.scroller.appendChild(view.list);
    focusDeck().reset();
    focusDeck().registerContainer(view.list, 'overview-rail');
  };
  focusCard.mountFocusCard({ renderCurrentView() {}, switchWindowView() {}, openUnifiedEditor() {}, renderOverview });
  focusDeck().registerContainer(view.list, 'overview-rail');
  tick(1);

  const yx0 = focusDeck().inspect('e0').y.x;
  const yv0 = focusDeck().inspect('e0').y.v;
  focusDeck().switchColumns('completed');
  const railRow = focusDeck().inspect('e0');
  assert.equal(railRow.y.x, yx0, '分栏重建后 rail 卡片位置连续');
  assert.equal(railRow.y.v, yv0, '分栏重建后 rail 卡片速度连续');
  tick(0.1);
  const exitingLayer = view.detail.children.find(child => child.classList.contains('column-fall-layer'));
  assert.ok(exitingLayer, '退场详情捕获层挂在详情区');
  const layerOpacity = Number(exitingLayer.style.opacity);
  assert.ok(layerOpacity > 0.1 && layerOpacity < 0.95, `退场捕获层处于淡出中段（${layerOpacity}）`);

  focusDeck().switchColumns('pending');
  const reopened = [...view.detail.children].find(child => child.classList.contains('detail-content'));
  assert.equal(Number(reopened.style.opacity), layerOpacity, '重开内容精确继承退场捕获层的当前值（C⁰）');
  tick(1 / 30);
  assert.ok(Number(reopened.style.opacity) < 1, '重开保留运动过程而非瞬间落位');
  tick(3);
  // 稳定后 frameRender 清空内联样式，透明度交还 CSS 默认（完全不透明）
  const finalOpacity = reopened.style.opacity;
  assert.ok(finalOpacity === '' || finalOpacity === undefined || Number(finalOpacity) === 1, '重开内容稳定到达完全不透明');
  assert.ok(!view.detail.children.some(child => child.classList.contains('column-fall-layer')), '退场层已销毁');
  assert.ok(!view.railPane.children.some(child => child.classList.contains('column-fall-layer')), '下落层已销毁');
  assert.equal(engine.springs.size, 23, '仅剩共享弹簧与在册行运动，无残留');
  assert.equal(focusDeck().hasPendingExits(), false);
});

// —— 视觉身份保持：数据刷新重建卡片节点时，运动、目标与交互状态按卡 id 迁移 ——

// 模拟 refreshCalendar → renderCurrentView 的同视角重渲染：同 id 新节点重建列表，
// reset 在旧元素仍连接时捕获（对齐 desktop-board.js 先 reset 后由 renderer 覆盖 DOM 的顺序）
const refreshList = (built, options = {}) => {
  const next = buildFocusList({ root: docRoot, listKey: built.list.dataset.list, cardIds: built.cards.map(entry => entry.card.dataset.cardId), ...options });
  docRoot.appendChild(next.scroller);
  focusDeck().reset();
  focusDeck().registerContainer(next.list, next.list.dataset.list);
  docRoot.removeChild(built.scroller);
  return next;
};

test('转换中刷新：聚焦卡运动与交互状态迁移到重建节点，不闪变、不重放入场', () => {
  const built = freshList();
  focusDeck().setFocused('e1');
  tick(0.05);
  const before = focusDeck().inspect('e1');
  const s0 = { x: before.s.x, v: before.s.v };
  const y0 = { x: before.y.x, v: before.y.v };
  assert.ok(before.s.active, '刷新前展开运动进行中');

  const next = refreshList(built);
  assert.ok(before.s.released, '旧行运动句柄已释放');
  const migrated = focusDeck().inspect('e1');
  assert.ok(migrated && migrated.s !== before.s, 'inspect 返回重建后新句柄（卡 id ↔ 句柄映射一致）');
  assert.equal(migrated.s.x, s0.x, '缩放值连续（C⁰）');
  assert.equal(migrated.s.v, s0.v, '缩放速度连续（C¹）');
  assert.equal(migrated.s.t, 1.018, '展开目标保持');
  assert.equal(migrated.y.x, y0.x, '纵向位置连续');
  assert.equal(migrated.y.v, y0.v, '纵向速度连续');

  const focusedCard = next.cards[1];
  assert.ok(focusedCard.card.classList.contains('expanded'), '聚焦态立即保持');
  assert.ok(next.cards[0].card.classList.contains('recessed'), '同栏退居后景保持');
  assert.equal(migrated.a.t, 0, '动作区显现延迟未过完时不提前闪现');
  engine.advance(0.09);
  focusDeck().frameRender();
  assert.equal(migrated.a.t, 1, '显现延迟在刷新后走完，不重放全程');
  tick(3);
  assert.equal(migrated.s.x, 1.018);
  assert.equal(migrated.a.x, 1);
  assert.equal(focusedCard.more.style.pointerEvents, 'auto', '交互权保持在聚焦卡');
});

test('重排与列数变化中刷新：聚焦卡运动延续到新落点，其余卡片迁移到新网格', () => {
  const built = freshList({ scrollWidth: 400 });
  focusDeck().setFocused('e2');
  tick(0.05);
  const before = focusDeck().inspect('e2');
  const y0 = before.y.x;
  const yv0 = before.y.v;

  // 其他卡完成导致排序变化 + 窗口变宽进入两列：e2 移到首位，e0 换列
  const next = refreshList(built, { cardIds: ['e2', 'e0', 'e1'], scrollWidth: 700 });
  const focused = focusDeck().inspect('e2');
  assert.equal(focused.y.x, y0, '重排刷新瞬间聚焦卡 y 值连续');
  assert.equal(focused.y.v, yv0, '重排刷新瞬间聚焦卡 y 速度连续');
  assert.equal(focused.y.t, 0, '重排后聚焦卡落点目标更新为首格');
  const moved = focusDeck().inspect('e0');
  assert.equal(moved.x.t, 354, '两列网格下 e0 横向落点更新为第二列');
  assert.equal(moved.x.x, 0, 'e0 横向运动从原位出发');
  tick(3);
  assert.equal(focused.y.x, 0);
  assert.equal(moved.x.x, 354);
  assert.ok(next.cards[0].card.classList.contains('expanded'), '聚焦态跨重排保持');
  assert.equal(next.cards[0].more.style.pointerEvents, 'auto', '交互权保持在聚焦卡');
  assert.ok(next.cards[1].card.classList.contains('recessed'), '重排后同栏卡片保持退居后景');
});

test('重复快照重渲染：已收敛的卡片保持收敛，不重播入场，交互权不变', () => {
  let built = freshList();
  focusDeck().setFocused('e1');
  tick(3);
  assert.equal(focusDeck().inspect('e1').a.x, 1);

  const samples = [];
  let last;
  for (let i = 0; i < 3; i++) {
    last = refreshList(built);
    const after = focusDeck().inspect('e1');
    engine.advance(0.02);
    focusDeck().frameRender();
    samples.push({ a: after.a.x, s: after.s.x, y: after.y.x, at: after.a.t });
    built = last;
  }
  samples.forEach(sample => {
    assert.equal(sample.at, 1, '动作区目标不回到延迟态');
    assert.equal(sample.a, 1, '动作区不重新播放显现');
    assert.equal(sample.s, 1.018, '缩放保持收敛值');
    assert.equal(sample.y, 52, '位置保持收敛落点（第二行）');
  });
  assert.equal(last.cards[1].more.style.pointerEvents, 'auto', '交互权保持在重建后的聚焦卡');
});

test('退场中刷新且数据未确认移除：不复活为可交互卡，退场接续且提交恰一次', () => {
  const built = freshList();
  let commits = 0;
  focusDeck().exitCards([built.cards[0].card], () => { commits += 1; });
  tick(0.1);
  const before = focusDeck().inspect('e0');
  assert.ok(before.o.x > 0 && before.o.x < 1, '退场淡出进行中');

  // 刷新数据仍包含该记录（权威移除未落地）：不得复活为可交互卡片
  const next = refreshList(built, { cardIds: ['e0', 'e1', 'e2'] });
  const continued = focusDeck().inspect('e0');
  assert.ok(continued, '退场卡在刷新后继续退场而非闪现');
  assert.equal(continued.o.t, 0, '继续淡出目标');
  assert.equal(continued.s.t, 0.96);
  assert.equal(next.cards[0].card.inert, true, '退场卡不接收输入');
  assert.equal(next.cards[0].more.style.pointerEvents, 'none', '交互权不移交给退场卡');
  assert.equal(focusDeck().inspect('e1').y.t, 0, '后续卡补位到腾出的首格');

  // 退场途中再次刷新仍不复活、不重复提交
  const again = refreshList(next, { cardIds: ['e0', 'e1', 'e2'] });
  tick(3);
  assert.equal(commits, 1, '稳定后提交恰一次');
  assert.equal(focusDeck().hasPendingExits(), false, '退场收口无残留');
  assert.equal(again.cards[0].card.inert, true);
});

test('退场中刷新且数据已确认移除：不再产生卡片，提交恰一次无残留', () => {
  const built = freshList();
  let commits = 0;
  focusDeck().exitCards([built.cards[0].card], () => { commits += 1; });
  tick(0.1);
  const next = refreshList(built, { cardIds: ['e1', 'e2'] });
  assert.equal(focusDeck().inspect('e0'), null, '已移除记录不再产生卡片');
  assert.equal(commits, 0, '刷新时退场未稳定不提交');
  tick(3);
  assert.equal(commits, 1, '退场收口提交恰一次');
  assert.equal(focusDeck().hasPendingExits(), false);
  assert.equal(focusDeck().inspect('e1').y.t, 0, '剩余卡补位到首格');
});

// —— Hold-to-Complete 确认即提交（注入 execute 替身，业务命令经 record-commits 写入契约） ——

const holdStore = {
  tags: [{ id: 'default', color: '#8E8E93', icon: 'circle' }],
  events: [{ id: 'e0', title: 'A', status: 'open', completedAt: null }, { id: 'e1', title: 'B', status: 'open', completedAt: null }],
  rules: [],
  prefs: { theme: 'system' },
  buckets: { overviewPending: [], overviewCompleted: [], archiveRecords: [], archiveCompleted: [], overdue: [] }
};
const completedStore = {
  ...holdStore,
  events: [{ id: 'e0', title: 'A', status: 'completed', completedAt: '2026-12-03T10:00:00' }, { id: 'e1', title: 'B', status: 'completed', completedAt: '2026-12-03T10:00:00' }]
};
const ruleStore = {
  ...holdStore,
  events: [],
  rules: [{ id: 'r1', title: 'Read', tagId: 'default', status: 'active', schedule: { kind: 'daily' } }]
};
const storeBackup = { ...boardState.store };
// 断言中途失败不把共享 store 泄漏给后续测试（afterEach 兜底恢复）
afterEach(() => { boardState.store = { ...storeBackup }; });

const freshHoldList = ({ execute, actionAttrs = ['data-hold-complete'], cardIds, store = holdStore, schedule } = {}) => {
  docRoot = installBrowserStubs().docRoot;
  const built = buildFocusList({ root: docRoot, cardIds });
  built.cards.forEach((entry, index) => {
    entry.actions = {};
    actionAttrs.forEach(attr => {
      const btn = new StubElement('button');
      btn.setAttribute(attr, '');
      const prog = new StubElement('circle');
      prog.classList.add('hold-ring-prog');
      prog.setAttribute('r', '16.5');
      btn.appendChild(prog);
      entry.more.querySelector('.ex-actions').appendChild(btn);
      entry.actions[attr] = btn;
    });
    entry.complete = entry.actions['data-hold-complete'];
  });
  boardState.store = { ...store };
  focusCard.mountFocusCard({
    renderCurrentView: () => built.renders.push('render'),
    switchWindowView: next => built.switches.push(next),
    openUnifiedEditor() {},
    renderOverview() {},
    execute,
    schedule
  });
  built.renders = [];
  built.switches = [];
  focusDeck().reset();
  ui.focusedId = null;
  focusDeck().registerContainer(built.list, built.list.dataset.list);
  return built;
};

test('打卡确认立即提交：阈值瞬间执行命令，反馈窗口后补位退场，提交与退场都完成才收尾渲染', async () => {
  const commands = [];
  let resolveCommit;
  const built = freshHoldList({
    execute: (command, payload) => {
      commands.push({ command, payload });
      return new Promise(resolve => { resolveCommit = resolve; });
    }
  });

  const press = () => fire(built.cards[0].complete, 'pointerdown');
  press();
  tick(0.4);
  assert.deepEqual(commands, [], '阈值前不得提交');
  tick(0.5);
  assert.deepEqual(commands, [{ command: 'completeEvent', payload: { id: 'e0' } }], '达到阈值立即提交，不等礼花或固定延时');
  assert.deepEqual(built.renders, [], '提交不等退场，收尾渲染也未发生');

  tick(0.6);
  assert.equal(focusDeck().hasPendingExits(), true, '确认反馈窗口走完后卡片开始补位退场');
  assert.deepEqual(built.renders, [], '退场中不收尾渲染');

  resolveCommit();
  await flush();
  assert.deepEqual(built.renders, [], '提交成功但退场未稳时不收尾渲染');
  tick(3);
  assert.deepEqual(built.renders, ['render'], '提交与退场都完成后恰一次收尾渲染');
  assert.equal(focusDeck().hasPendingExits(), false);
  boardState.store = { ...storeBackup };
});

test('明确失败立即恢复：卡片不退场，错误上报并收尾渲染一次', async () => {
  const built = freshHoldList({ execute: () => Promise.reject(new Error('native boom')) });

  fire(built.cards[0].complete, 'pointerdown');
  tick(0.95);
  await flush();
  assert.deepEqual(built.renders, ['render'], '明确未写入立即恢复正确状态');
  assert.equal(focusDeck().hasPendingExits(), false, '失败的打卡不进入退场');
  assert.match(ui.lastAction, /error:native boom/);
  boardState.store = { ...storeBackup };
});

test('失败晚于退场起点：会话终态化，残项收尾不二次渲染、不重复扣减或吃掉其他卡的反馈保护', async () => {
  const pending = {};
  const built = freshHoldList({
    execute: (command, payload) => new Promise((resolve, reject) => {
      pending[payload.id] = { resolve, reject };
    })
  });

  // e0 先确认，e1 紧随其后确认；e0 的反馈窗口走完、退场弹簧尚在飞行时让 e0 失败。
  fire(built.cards[0].complete, 'pointerdown');
  tick(0.2);
  fire(built.cards[1].complete, 'pointerdown');
  tick(1.3);
  assert.equal(viewState.confirmFeedbacks, 2, 'e0/e1 各自确认反馈入账');
  assert.equal(focusDeck().hasPendingExits(), true, 'e0 反馈窗口走完已开始补位退场');

  pending.e0.reject(new Error('late boom'));
  await flush();
  assert.deepEqual(built.renders, ['render'], '失败立即恢复只收尾一次');
  assert.equal(viewState.confirmFeedbacks, 1, '只扣减失败会话自己的反馈');

  tick(3);
  assert.deepEqual(built.renders, ['render'], '在途退场残项不得触发第二次收尾');
  assert.equal(viewState.confirmFeedbacks, 1, '退场残项收尾不得重复扣减或吃掉 e1 的反馈保护');

  pending.e1.resolve();
  await flush();
  tick(3);
  assert.equal(viewState.confirmFeedbacks, 0, 'e1 正常完成后计数归零');
  assert.equal(focusDeck().hasPendingExits(), false);
  boardState.store = { ...storeBackup };
});

test('确认后立即卸载仍提交成功：重渲染不取消已发起的提交', async () => {
  const commands = [];
  let resolveCommit;
  const built = freshHoldList({
    execute: (command, payload) => {
      commands.push({ command, payload });
      return new Promise(resolve => { resolveCommit = resolve; });
    }
  });

  fire(built.cards[0].complete, 'pointerdown');
  tick(0.95);
  assert.equal(commands.length, 1, '确认瞬间已提交');
  focusDeck().reset();
  resolveCommit();
  await flush();
  tick(3);
  assert.deepEqual(built.renders, ['render'], '卸载后提交照常收尾');
  boardState.store = { ...storeBackup };
});

test('A 提交中可确认无关的 B：两张卡各自提交、各自退场', async () => {
  const commands = [];
  const built = freshHoldList({
    execute: (command, payload) => {
      commands.push(payload.id || command);
      return Promise.resolve();
    }
  });

  fire(built.cards[0].complete, 'pointerdown');
  tick(0.95);
  fire(built.cards[1].complete, 'pointerdown');
  tick(0.95);
  assert.deepEqual(commands, ['e0', 'e1'], 'B 的确认与提交不被 A 阻塞');
  await flush();
  tick(3);
  assert.deepEqual(built.renders, ['render', 'render'], '各自退场后各自收尾');
  boardState.store = { ...storeBackup };
});

test('确认后视角卸载：hold 挂载随视图销毁，提交结算即收口，过期反馈回调不触达旧闭包', async () => {
  let resolveCommit;
  const clock = fakeClock();
  const execute = (command, payload) => {
    if (command === 'completeEvent') return new Promise(resolve => { resolveCommit = resolve; });
    return Promise.resolve({ events: [{ id: 'e0', status: 'open', completedAt: null }], rules: [] });
  };
  const sizeBeforeList = engine.springs.size;
  const built = freshHoldList({ execute, schedule: clock.schedule });
  try {
    fire(built.cards[0].complete, 'pointerdown');
    tick(0.85);
    assert.equal(viewState.confirmFeedbacks, 1, '阈值已确认，反馈窗口进行中');

    focusDeck().reset();
    assert.equal(engine.springs.size, sizeBeforeList, '卸载销毁 hold 挂载，环运动无残留');
    resolveCommit();
    await flush();
    assert.equal(viewState.confirmFeedbacks, 0, '提交结算即收口反馈计数，不等过期反馈计时');
    assert.deepEqual(built.renders, ['render'], '提交与已收口的退场都完成后恰一次收尾渲染');
    tick(3);
    assert.equal(viewState.confirmFeedbacks, 0, '旧反馈窗口走完无第二次收口');
    assert.deepEqual(built.renders, ['render'], '过期回调不再触发第二次退场或渲染');
  } finally {
    viewState.confirmFeedbacks = 0;
    boardState.store = { ...storeBackup };
  }
});

test('确认反馈播放中允许列切换：confirmFeedbacks 不再阻塞 setActiveCol', () => {
  focusCard.mountFocusCard({ renderCurrentView() {}, switchWindowView() {}, openUnifiedEditor() {}, renderOverview() {} });
  const view = buildOverviewPane();
  focusDeck().reset();
  viewState.activePane = view.pane;
  ui.activeCol = 'pending';
  ui.focusedId = null;
  viewState.confirmFeedbacks = 1;
  try {
    focusCard.setActiveCol('completed');
    assert.equal(ui.activeCol, 'completed', '确认反馈播放中列切换立即执行');
    assert.equal(viewState.deferredColumn, null, '列切换不再进入延迟队列');
  } finally {
    viewState.confirmFeedbacks = 0;
    viewState.activePane = null;
    ui.activeCol = 'pending';
    focusDeck().reset();
  }
});

// —— 恢复/撤销完成（点击确认）与归档确认：同一 record-commits 写入契约 ——

test('撤销完成点击即提交：restoreRecord 瞬间发出，提交与补位退场并行，重复点击恰一次，两路完成才收尾', async () => {
  const commands = [];
  let resolveRestore;
  const built = freshHoldList({
    actionAttrs: ['data-restore-record'],
    store: completedStore,
    execute: (command, payload) => {
      commands.push({ command, payload });
      if (command === 'restoreRecord') return new Promise(resolve => { resolveRestore = resolve; });
      return Promise.resolve();
    }
  });
  const restore = built.cards[0].actions['data-restore-record'];
  fire(restore, 'click');
  assert.deepEqual(commands, [{ command: 'restoreRecord', payload: { id: 'e0', kind: 'event' } }], '点击即确认即提交，不等退场');
  assert.equal(viewState.confirmFeedbacks, 1, '点击确认反馈入账');

  fire(restore, 'click');
  assert.equal(commands.length, 1, '提交中重复点击不再发送');

  tick(3);
  assert.equal(focusDeck().hasPendingExits(), false, '退场独立稳定');
  assert.deepEqual(built.renders, [], '退场稳定但提交未终态时不收尾');
  resolveRestore();
  await flush();
  assert.deepEqual(built.renders, ['render'], '提交与退场都完成后恰一次收尾渲染');
  assert.equal(viewState.confirmFeedbacks, 0, '确认反馈计数归零');
  assert.equal(ui.lastAction, 'restoreRecord:e0');
  boardState.store = { ...storeBackup };
});

test('归档箱恢复 Rule：restoreRecord 载荷携带 kind rule 并按成功收尾', async () => {
  const commands = [];
  const built = freshHoldList({
    actionAttrs: ['data-restore-record'],
    cardIds: ['rule:r1'],
    store: ruleStore,
    execute: (command, payload) => {
      commands.push({ command, payload });
      return Promise.resolve();
    }
  });
  fire(built.cards[0].actions['data-restore-record'], 'click');
  await flush();
  tick(3);
  assert.deepEqual(commands, [{ command: 'restoreRecord', payload: { id: 'r1', kind: 'rule' } }]);
  assert.deepEqual(built.renders, ['render']);
  boardState.store = { ...storeBackup };
});

test('恢复明确失败立即恢复原状：错误上报且不等待退场，残项清理后不二次收尾或重复扣减反馈', async () => {
  const built = freshHoldList({
    actionAttrs: ['data-restore-record'],
    store: completedStore,
    execute: () => Promise.reject(new Error('restore denied'))
  });
  fire(built.cards[0].actions['data-restore-record'], 'click');
  await flush();
  assert.deepEqual(built.renders, ['render'], '明确未写入立即重渲染恢复原状');
  assert.match(ui.lastAction, /error:restore denied/);
  assert.equal(viewState.confirmFeedbacks, 0, '失败终态化确认反馈计数');
  tick(3);
  assert.deepEqual(built.renders, ['render'], '退场残项不得触发第二次收尾');
  assert.equal(viewState.confirmFeedbacks, 0, '残项清理不得重复扣减反馈');
  boardState.store = { ...storeBackup };
});

test('恢复结果未知：超时先核对权威数据，已写入则不重发并按成功收尾', async () => {
  const clock = fakeClock();
  const commands = [];
  const built = freshHoldList({
    actionAttrs: ['data-restore-record'],
    store: completedStore,
    schedule: clock.schedule,
    execute: (command, payload) => {
      commands.push(command);
      if (command === 'restoreRecord') return new Promise(() => {});
      return Promise.resolve({ events: [{ id: 'e0', status: 'open', completedAt: null }], rules: [] });
    }
  });
  fire(built.cards[0].actions['data-restore-record'], 'click');
  tick(3);
  assert.deepEqual(built.renders, [], '提交未知期间退场稳定也不收尾');
  clock.timers[0].callback();
  await flush();
  tick(3);
  assert.deepEqual(commands, ['restoreRecord', 'syncCalendar'], '核对确认已写入则不重发');
  assert.deepEqual(built.renders, ['render'], '核对成功后收尾恰一次');
  assert.equal(viewState.confirmFeedbacks, 0);
  boardState.store = { ...storeBackup };
});

test('归档与打卡反馈对照：归档中性无礼花且短窗即退场，打卡礼花且反馈窗口更长', async () => {
  const commands = [];
  const built = freshHoldList({
    actionAttrs: ['data-hold-complete', 'data-hold-archive'],
    execute: (command, payload) => {
      commands.push({ command, payload });
      return Promise.resolve();
    }
  });
  const bodyChildren = () => document.body.children.length;
  const before = bodyChildren();

  fire(built.cards[0].actions['data-hold-archive'], 'pointerdown');
  tick(0.95);
  assert.deepEqual(commands, [{ command: 'archiveRecord', payload: { id: 'e0', kind: 'event' } }]);
  assert.equal(bodyChildren(), before, '归档确认不产生礼花元素');
  tick(0.2);
  assert.equal(focusDeck().inspect('e0').o.t, 0, '归档中性反馈窗口（120ms）结束后即补位退场');

  fire(built.cards[1].actions['data-hold-complete'], 'pointerdown');
  tick(0.95);
  assert.deepEqual(commands[1], { command: 'completeEvent', payload: { id: 'e1' } });
  assert.ok(bodyChildren() > before, '打卡确认播放所属 Tag 色礼花');
  tick(0.2);
  assert.equal(focusDeck().inspect('e1').o.t, 1, '打卡礼花反馈窗口（540ms）未走完不退场');

  await flush();
  tick(3);
  assert.deepEqual(built.renders, ['render', 'render'], '两卡各自提交退场后各自收尾');
  boardState.store = { ...storeBackup };
});

test('Plans 停用整条 Rule：Rule 卡归档命令携带 kind rule，身份为 rule 前缀', async () => {
  const commands = [];
  const built = freshHoldList({
    actionAttrs: ['data-hold-archive'],
    cardIds: ['rule:r1'],
    store: ruleStore,
    execute: (command, payload) => {
      commands.push({ command, payload });
      return Promise.resolve();
    }
  });
  fire(built.cards[0].actions['data-hold-archive'], 'pointerdown');
  tick(0.95);
  assert.deepEqual(commands, [{ command: 'archiveRecord', payload: { id: 'r1', kind: 'rule' } }]);
  await flush();
  tick(3);
  assert.deepEqual(built.renders, ['render'], 'Rule 停用提交与退场完成后收尾');
  boardState.store = { ...storeBackup };
});

// 生产重渲染路径（renderCurrentView → reset + registerContainer，不重新 mountFocusCard），
// record-commits 实例与其活跃表跨渲染存活：提交中再确认同一记录按同一操作身份被拦截。
const refreshHoldList = built => {
  const next = buildFocusList({ root: docRoot, cardIds: built.cards.map(entry => entry.card.dataset.cardId) });
  next.cards.forEach(entry => {
    entry.actions = {};
    ['data-hold-complete'].forEach(attr => {
      const btn = new StubElement('button');
      btn.setAttribute(attr, '');
      const prog = new StubElement('circle');
      prog.classList.add('hold-ring-prog');
      prog.setAttribute('r', '16.5');
      btn.appendChild(prog);
      entry.more.querySelector('.ex-actions').appendChild(btn);
      entry.actions[attr] = btn;
    });
    entry.complete = entry.actions['data-hold-complete'];
  });
  docRoot.appendChild(next.scroller);
  focusDeck().reset();
  focusDeck().registerContainer(next.list, next.list.dataset.list);
  docRoot.removeChild(built.scroller);
  return next;
};

test('提交中重渲染后对同一记录再次确认：同一操作身份被拦截，反馈计数不孤儿化', async () => {
  let resolveCommit;
  const clock = fakeClock();
  const execute = (command, payload) => {
    if (command === 'completeEvent') return new Promise(resolve => { resolveCommit = resolve; });
    return Promise.resolve({ events: [{ id: 'e0', status: 'open', completedAt: null }], rules: [] });
  };
  const built = freshHoldList({ execute, schedule: clock.schedule });
  try {
    fire(built.cards[0].complete, 'pointerdown');
    tick(0.95);
    assert.equal(viewState.confirmFeedbacks, 1, '首次确认反馈入账');

    const next = refreshHoldList(built);
    fire(next.cards[0].complete, 'pointerdown');
    tick(0.95);
    assert.equal(viewState.confirmFeedbacks, 1, '同一记录提交中再次确认不叠加反馈计数');

    resolveCommit();
    await flush();
    tick(3);
    assert.equal(viewState.confirmFeedbacks, 0, '提交解析后反馈计数归零');
    assert.equal(focusDeck().hasPendingExits(), false);
  } finally {
    viewState.confirmFeedbacks = 0;
    boardState.store = { ...storeBackup };
  }
});
