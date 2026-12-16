import test from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserStubs, StubElement } from './helpers/stub-dom.js';

// Perspective Dock 行为测试：Seam 为 perspectiveDock 公开接口（setExpanded/selectKey/
// frameRender/telemetry/inspect/dispose）与 motion.js 的 engine.advance 可控时间。
// stub 的 --perspective-size 为 16，dock 布局常量 TAB=40、GAP=4、N=3，因此
// 展开宽度 136、单步滑移 44；断言只针对目标、连续性、交互权与生命周期，
// 不断言像素、帧数或弹簧耗时。

// 浏览器边界替身必须先于任何 WebUI 模块导入安装。
installBrowserStubs();

const dockModule = await import('../../WebUI/modules/perspective-dock.js');
const { engine } = await import('../../WebUI/modules/motion.js');
const { ui } = await import('../../WebUI/modules/state.js');

const COL_W = 16;
const EXP_W = 136;
const STRIP_STEP = 44;

// dock 骨架（index.html 的 #viewDock 结构）：mountPerspectiveDock 按这些 id 装配
const DOCK_SKELETON_HTML = `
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

let switchedViews = [];
const freshDock = () => {
  const { docRoot } = installBrowserStubs();
  const skeleton = new StubElement('div');
  skeleton.innerHTML = DOCK_SKELETON_HTML;
  docRoot.appendChild(skeleton);
  switchedViews = [];
  dockModule.mountPerspectiveDock({
    switchWindowView: key => switchedViews.push(key)
  });
  return dockModule.perspectiveDock;
};

test('展开：宽度与滑轨目标立即更新并稳定收敛', () => {
  const dock = freshDock();
  const view = dock.inspect();
  assert.equal(view.W.t, COL_W, '初始目标为收起宽度');
  dock.setExpanded(true);
  assert.equal(dock.isExpanded(), true);
  assert.equal(view.W.t, EXP_W, '展开目标立即生效');
  assert.equal(view.stripX.t, 0);
  assert.equal(view.W.active, true);
  engine.advance(2);
  dock.frameRender();
  assert.equal(view.W.x, EXP_W);
  assert.equal(view.W.active, false);
  assert.equal(dock.telemetry().expanded, true);
});

test('展开途中收起：同一句柄从当前状态反向，值与速度连续', () => {
  const dock = freshDock();
  const view = dock.inspect();
  dock.setExpanded(true);
  engine.advance(0.15);
  const x0 = view.W.x;
  const v0 = view.W.v;
  assert.notEqual(v0, 0, '前置条件：收起瞬间处于运动中');
  dock.setExpanded(false);
  assert.equal(view.W.x, x0, '收起瞬间值连续（C⁰）');
  assert.equal(view.W.v, v0, '收起瞬间速度连续（C¹）');
  assert.equal(view.W.t, COL_W);
  engine.advance(4);
  assert.equal(view.W.x, COL_W);
  assert.equal(view.W.active, false);
});

test('收起途中重新呼出：复用同一运动句柄反向，无复位重播', () => {
  const dock = freshDock();
  const view = dock.inspect();
  dock.setExpanded(true);
  engine.advance(2);
  dock.setExpanded(false);
  engine.advance(0.12);
  const x0 = view.W.x;
  const v0 = view.W.v;
  assert.notEqual(x0, COL_W, '前置条件：收起仍在途中');
  dock.setExpanded(true);
  assert.equal(view.W.x, x0, '重新呼出瞬间值连续');
  assert.equal(view.W.v, v0, '重新呼出瞬间速度连续');
  engine.advance(2);
  assert.equal(view.W.x, EXP_W);
});

test('重复展开同状态：不重启、不重复冲量', () => {
  const dock = freshDock();
  const view = dock.inspect();
  dock.setExpanded(true);
  engine.advance(0.1);
  const w0 = { x: view.W.x, v: view.W.v };
  const pop0 = { x: view.pops[0].x, v: view.pops[0].v };
  dock.setExpanded(true);
  assert.equal(view.W.x, w0.x);
  assert.equal(view.W.v, w0.v);
  assert.equal(view.pops[0].x, pop0.x, '重复声明不重复施加图标冲量');
  assert.equal(view.pops[0].v, pop0.v);
});

test('选择切换：视角路由立即交给新目标，指示器从当前状态转向', () => {
  const dock = freshDock();
  const view = dock.inspect();
  const homeL = view.L.t;
  dock.selectKey('plans');
  assert.deepEqual(switchedViews, ['plans'], '选择立即调用视角切换');
  assert.equal(dock.selectedKey(), 'plans');
  assert.notEqual(view.L.t, homeL, '指示器目标移向新视角');
  engine.advance(0.08);
  const x0 = view.L.x;
  const v0 = view.L.v;
  assert.notEqual(v0, 0, '前置条件：指示器处于运动中');
  dock.selectKey('overview');
  assert.deepEqual(switchedViews, ['plans', 'overview'], '途中返回同样立即交给新目标');
  assert.equal(view.L.x, x0, '返回瞬间值连续');
  assert.equal(view.L.v, v0, '返回瞬间速度连续');
  engine.advance(4);
  assert.equal(view.L.t, homeL);
  assert.equal(view.L.x, homeL);
  assert.equal(view.R.x, homeL + 40, '右缘落位到初始指示宽度');
});

test('重复选择同目标：指示器不重启（路由层同目标幂等由 switchWindowView 保证）', () => {
  const dock = freshDock();
  const view = dock.inspect();
  dock.selectKey('plans');
  engine.advance(0.06);
  const x0 = view.L.x;
  const v0 = view.L.v;
  dock.selectKey('plans');
  assert.equal(view.L.x, x0, '重复指定目标瞬间值不变');
  assert.equal(view.L.v, v0, '重复指定目标瞬间速度不变');
  engine.advance(4);
  assert.equal(view.L.x, view.L.t);
});

test('连续打断 A→B→C→A：最终回到 A，无排队回放', () => {
  const dock = freshDock();
  const view = dock.inspect();
  const homeL = view.L.t;
  dock.selectKey('plans');
  engine.advance(0.05);
  dock.selectKey('archive');
  engine.advance(0.05);
  dock.selectKey('overview');
  engine.advance(4);
  assert.equal(dock.selectedKey(), 'overview');
  assert.equal(view.L.x, homeL, '指示器稳定回到 A 左缘');
  assert.equal(view.L.active, false);
});

test('收起状态下选择：滑轨目标移到当前视角，视角路由立即发生', () => {
  const dock = freshDock();
  const view = dock.inspect();
  dock.selectKey('plans');
  assert.equal(view.stripX.t, -STRIP_STEP, '收起滑轨移到当前视角图标');
  assert.deepEqual(switchedViews, ['plans']);
});

test('空闲 3 秒自动收拢', () => {
  const dock = freshDock();
  dock.setExpanded(true);
  engine.advance(2.9);
  assert.equal(dock.isExpanded(), true, '期限内保持展开');
  engine.advance(0.2);
  assert.equal(dock.isExpanded(), false, '空闲期限到自动收拢');
  const view = dock.inspect();
  engine.advance(4);
  assert.equal(view.W.x, COL_W);
});

test('空闲计时与用户操作竞争：重新选择重新计时，旧期限失效', () => {
  const dock = freshDock();
  dock.setExpanded(true);
  engine.advance(2.9);
  dock.selectKey('plans', true);
  engine.advance(0.2);
  assert.equal(dock.isExpanded(), true, '越过旧期限仍保持展开');
  engine.advance(2.85);
  assert.equal(dock.isExpanded(), false, '从最近一次操作起算的新期限生效');
});

test('手动收起使空闲回调失效', () => {
  const dock = freshDock();
  const view = dock.inspect();
  dock.setExpanded(true);
  engine.advance(1);
  dock.setExpanded(false);
  engine.advance(10);
  assert.equal(dock.isExpanded(), false);
  assert.equal(view.W.x, COL_W, '保持收起落位，无二次运动');
  assert.equal(view.W.active, false);
});

test('减弱动态效果：展开无过冲且保持反向能力', () => {
  engine.reduceMotion = true;
  try {
    const dock = freshDock();
    const view = dock.inspect();
    dock.setExpanded(true);
    let peak = 0;
    for (let i = 0; i < 40; i++) {
      engine.advance(0.05);
      peak = Math.max(peak, view.W.x);
    }
    assert.ok(peak <= EXP_W + 1e-6, `展开无过冲（峰值 ${peak.toFixed(4)} ≤ ${EXP_W}）`);
    dock.setExpanded(false);
    engine.advance(0.1);
    const x0 = view.W.x;
    const v0 = view.W.v;
  dock.setExpanded(true);
  assert.equal(view.W.x, x0, '减弱动态效果下反向仍值连续');
  assert.equal(view.W.v, v0, '减弱动态效果下反向仍速度连续');
  engine.advance(2);
  assert.equal(view.W.x, EXP_W);
  } finally {
    engine.reduceMotion = false;
  }
});

test('重新挂载释放旧坞运动：旧句柄 disposed，旧空闲任务不作用于新坞', () => {
  const first = freshDock();
  const oldView = first.inspect();
  first.setExpanded(true);
  engine.advance(2.5);
  const second = freshDock();
  assert.equal(oldView.W.released, true, '旧坞运动句柄已释放');
  second.setExpanded(true);
  engine.advance(1);
  assert.equal(second.isExpanded(), true, '旧坞空闲任务不得收起新坞');
  engine.advance(2.1);
  assert.equal(second.isExpanded(), false, '新坞自己的空闲期限正常生效');
  assert.equal(oldView.W.released, true);
});

test('点击活动标签收起：交互语义保持，收起从当前状态继续', () => {
  const dock = freshDock();
  const view = dock.inspect();
  ui.view = 'overview';
  dock.selectKey('overview');
  assert.deepEqual(switchedViews, ['overview']);
  dock.setExpanded(true);
  engine.advance(0.2);
  dock.setExpanded(false);
  assert.equal(dock.isExpanded(), false);
  engine.advance(4);
  assert.equal(view.W.x, COL_W);
  ui.view = 'overview';
});
