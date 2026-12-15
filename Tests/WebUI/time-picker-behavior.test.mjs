import test from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserStubs, StubElement } from './helpers/stub-dom.js';

// Number Dial（数字拨盘）/ Analog Clock（模拟钟表）/ 日期选择（schedule-calendar）行为测试：
// Seam 为三个组件的公开入口——createNumberDial(scope, { engine })、
// mountAnalogClock(panel, clock, dial, { engine })、mountScheduleCalendarPanel(..., { engine })，
// 以及拨盘/钟表的只读运动句柄访问器 motion() 与 DOM/aria 观察。运动值与速度经只读句柄观察，
// 交互权经 aria-expanded/inert 观察；可控时间由 createMotionEngine 提供，
// 不断言像素、帧数、耗时或私有实现。

installBrowserStubs();

const { createMotionEngine } = await import('../../WebUI/modules/motion.js');
const { createNumberDial } = await import('../../WebUI/modules/number-dial.js');
const { createAnalogClock, renderAnalogClock, mountAnalogClock } = await import('../../WebUI/modules/analog-clock.js');
const { mountScheduleCalendarPanel } = await import('../../WebUI/modules/schedule-calendar.js');

const click = (el, extra = {}) => el.dispatchEvent({
  type: 'click', target: el, detail: 1, clientY: 0,
  stopPropagation() {}, preventDefault() {}, ...extra
});
const wheelEvent = (target, deltaY, timeStamp) => ({
  type: 'wheel', deltaY, deltaX: 0, deltaMode: 0, timeStamp, target,
  preventDefault() {}, stopPropagation() {}
});

// Number Dial 替身环境：film 挂在 document.body，绑定按钮持有业务值。
// stub 文档监听器不感知 AbortController，逐用例清掉上一例的拨盘实例保持隔离。
const liveDials = [];
function setupDial({ reduceMotion = false } = {}) {
  while (liveDials.length) liveDials.pop().dispose();
  const motion = createMotionEngine({ reduceMotion });
  const scope = new StubElement('div');
  document.body.appendChild(scope);
  const dial = createNumberDial(scope, { engine: motion });
  liveDials.push(dial);
  const state = { value: 9 };
  const button = new StubElement('button');
  scope.appendChild(button);
  dial.bind(button, {
    option: offset => String((state.value + offset + 2400) % 24).padStart(2, '0'),
    step: steps => { state.value = (state.value + steps + 2400) % 24; }
  });
  const filmEl = document.body.children.at(-1);
  const film = () => (filmEl.parent === document.body ? filmEl : undefined);
  return {
    motion, dial, state, button, scope, film,
    unfold: () => dial.motion().unfold,
    scroll: () => dial.motion().scroll,
    wheel: (deltaY, timeStamp) => document.dispatchEvent(wheelEvent(button, deltaY, timeStamp)),
    key: key => button.dispatchEvent({ type: 'keydown', key, target: button, preventDefault() {} }),
    point: (clientX, clientY) => document.dispatchEvent({
      type: 'pointermove', pointerType: 'mouse', buttons: 0, clientX, clientY, target: document
    })
  };
}

test('打开拨盘：最新目标立即接管，落位后 film 可见且 aria 展开', () => {
  const { motion, button, film, unfold } = setupDial();
  click(button);
  const handle = unfold();
  assert.ok(handle, '公开只读展开句柄');
  assert.equal(handle.target, 1, '点击即以展开为目标');
  assert.equal(handle.active, true, '展开转换立即启动');
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  assert.equal(film().hidden, false);
  motion.advance(3);
  assert.equal(handle.value, 1);
  assert.equal(handle.active, false, '稳定到达后转换完成');
  assert.equal(film().hidden, false, '落位后保持显示');
});

test('收起途中重开同一拨盘：从当前值与速度反向（C⁰/C¹），不回到起点', () => {
  const { motion, button, unfold } = setupDial();
  click(button);
  motion.advance(0.12);
  click(button);
  motion.advance(0.07);
  const handle = unfold();
  assert.ok(handle.active, '前置条件：收起转换进行中');
  const x0 = handle.value;
  const v0 = handle.velocity;
  assert.ok(Math.abs(v0) > 1e-4, '前置条件：采样点速度非零');
  click(button);
  assert.equal(handle.value, x0, '重定目标同瞬间值连续（C⁰）');
  assert.equal(handle.velocity, v0, '重定目标同瞬间速度连续（C¹）');
  assert.equal(handle.target, 1);
  motion.advance(3);
  assert.equal(handle.value, 1);
  assert.equal(button.getAttribute('aria-expanded'), 'true', '最终回到展开');
});

test('滚轮步进：业务值立即更新，拨位从当前值回中且不改业务值', () => {
  const { motion, button, state, scroll, wheel } = setupDial();
  click(button);
  wheel(-120, 1000);
  assert.equal(state.value, 8, '一次有效滚轮立即步进');
  const handle = scroll();
  assert.ok(handle.value < 0, '拨位视觉偏移向步进方向跳变（等值迁移旧直接写入）');
  assert.equal(handle.target, 0, '拨位以回中为目标');
  motion.advance(2);
  assert.equal(handle.value, 0);
  assert.equal(handle.active, false, '拨位回中后稳定');
  assert.equal(state.value, 8, '回中不改业务值');
});

test('步进中断反向：快速反向滚轮立即反转步进方向', () => {
  const { button, state, wheel } = setupDial();
  click(button);
  wheel(-120, 1000);
  wheel(120, 1100);
  assert.equal(state.value, 9, '反向滚轮立即接管：值回到原值');
  wheel(-120, 1200);
  assert.equal(state.value, 8, '再次反向继续有效');
});

test('快速滚轮连续输入：连续步进即时生效且不丢步', () => {
  const { button, state, scroll, wheel } = setupDial();
  click(button);
  for (let index = 0; index < 4; index++) wheel(120, 1000 + index * 100);
  assert.equal(state.value, 13, '四个连续滚轮各步进一次，无丢失');
  assert.ok(scroll().value <= 1, '拨位偏移按合法范围钳制');
});

test('方向键与纵向移动复用同一步进行为', () => {
  const { motion, button, state, key, point } = setupDial();
  click(button);
  key('ArrowDown');
  assert.equal(state.value, 10, '方向键 +1');
  key('ArrowUp');
  assert.equal(state.value, 9, '方向键反向');
  key('PageDown');
  assert.equal(state.value, 14, 'PageDown +5');
  motion.advance(2);
  point(0, 0);
  point(0, 17);
  assert.equal(state.value, 15, '纵向移动 17px 步进 +1');
});

test('重复目标幂等：收起途中再次 close 不重启收起运动', () => {
  const { motion, button, dial, unfold } = setupDial();
  click(button);
  motion.advance(0.1);
  click(button);
  motion.advance(0.05);
  const handle = unfold();
  assert.ok(handle.active, '前置条件：收起进行中');
  const x0 = handle.value;
  const v0 = handle.velocity;
  dial.close();
  assert.equal(handle.value, x0, '同目标重复 close 不重启：值不变');
  assert.equal(handle.velocity, v0, '同目标重复 close 不重启：速度不变');
  motion.advance(3);
  assert.equal(handle.value, 0);
  assert.equal(handle.active, false);
  assert.equal(button.getAttribute('aria-expanded'), 'false');
});

test('外层编辑器销毁：句柄释放、film 移除，推进与文档输入无残留回调', () => {
  const { motion, button, dial, film, state, unfold, wheel } = setupDial();
  click(button);
  motion.advance(0.08);
  dial.dispose();
  assert.equal(unfold().released, true, '展开句柄已释放');
  assert.equal(dial.motion().scroll.released, true, '拨位句柄已释放');
  assert.equal(film(), undefined, 'film 已随卸载移除');
  motion.advance(1);
  assert.equal(state.value, 9, '卸载后推进不触发任何步进');
  wheel(-120, 2000);
  assert.equal(state.value, 9, '卸载后文档滚轮不再作用');
  document.dispatchEvent({ type: 'pointerdown', target: new StubElement('div') });
  document.dispatchEvent({ type: 'focusin', target: new StubElement('div') });
});

test('减弱动态效果：展开仍可达且无过冲，步进不产生拨位偏移', () => {
  const { motion, button, state, unfold, scroll, wheel } = setupDial({ reduceMotion: true });
  click(button);
  let max = 0;
  for (let index = 0; index < 90; index++) {
    motion.advance(1 / 30);
    max = Math.max(max, unfold().value);
  }
  assert.ok(max <= 1, '临界阻尼无过冲');
  assert.equal(unfold().value, 1);
  wheel(-120, 1000);
  assert.equal(state.value, 8, '减弱动态下步进仍立即生效');
  assert.equal(scroll().value, 0, '减弱动态下无拨位偏移动画');
  assert.equal(scroll().active, false);
});


// Analog Clock 替身环境：真实 renderAnalogClock 输出 + 注入引擎 + 只读句柄访问器。
function setupClock({ value = '', allowAllDay = true, minuteStep = 5, reduceMotion = false } = {}) {
  const motion = createMotionEngine({ reduceMotion });
  const panel = new StubElement('div');
  document.body.appendChild(panel);
  const published = [];
  const clock = createAnalogClock(value, time => published.push(time), { allowAllDay, minuteStep });
  panel.innerHTML = renderAnalogClock(allowAllDay);
  const dial = createNumberDial(panel, { engine: motion });
  liveDials.push(dial);
  const controls = mountAnalogClock(panel, clock, dial, { engine: motion });
  return {
    motion, clock, controls, dial, panel, published,
    face: panel.querySelector('.analog-face'),
    hourEl: panel.querySelector('[data-clock-part="hour"]'),
    minuteEl: panel.querySelector('[data-clock-part="minute"]'),
    hour: () => controls.motion().hour,
    minute: () => controls.motion().minute,
    slide: () => controls.motion().slide,
    strips: () => panel.querySelectorAll('.analog-readout-slide'),
    faceWheel: (deltaY, timeStamp) => face().dispatchEvent(wheelEvent(undefined, deltaY, timeStamp))
  };
  function face() { return panel.querySelector('.analog-face'); }
}

test('挂载：指针句柄持有时间快照角度并同步 aria', () => {
  const { hour, minute, hourEl, face } = setupClock({ value: '23:55' });
  assert.equal(hour().value, 357.5, '时针初始角 = (23%12)×30 + 55/2');
  assert.equal(minute().value, 330, '分针初始角 = 55×6');
  assert.equal(hour().active, false);
  assert.ok(hourEl.getAttribute('aria-label').includes('23'), '读数 aria 同步');
  assert.equal(face.getAttribute('aria-pressed'), 'true');
});

test('表盘滚轮步进中断反向：目标立即回退，指针保持 C⁰/C¹', () => {
  const { motion, clock, minute, hour, faceWheel } = setupClock({ value: '09:30' });
  faceWheel(-120, 1000);
  assert.equal(clock.snapshot().display, '09:35', '滚轮立即 +5 分钟');
  assert.equal(minute().target, 210, '分针目标 = 180 + 5×6');
  motion.advance(0.04);
  const m0 = minute().value;
  const mv0 = minute().velocity;
  const h0 = hour().value;
  const hv0 = hour().velocity;
  assert.ok(Math.abs(mv0) > 1e-4, '前置条件：分针速度非零');
  faceWheel(120, 1100);
  assert.equal(clock.snapshot().display, '09:30', '反向滚轮立即接管');
  assert.equal(minute().value, m0, '分针值连续（C⁰）');
  assert.equal(minute().velocity, mv0, '分针速度连续（C¹）');
  assert.equal(hour().value, h0, '时针值连续（C⁰）');
  assert.equal(hour().velocity, hv0, '时针速度连续（C¹）');
  motion.advance(3);
  assert.equal(minute().value, 180, '稳定回到 09:30 角度');
  assert.equal(clock.snapshot().display, '09:30');
});

test('分钟跨整点回绕的中断语义：连续角度反向，不跳变不回绕', () => {
  const { motion, clock, minute, hour, faceWheel } = setupClock({ value: '23:55' });
  faceWheel(-120, 1000);
  assert.equal(clock.snapshot().display, '00:00', '跨整点联动：小时同步进位');
  assert.equal(minute().target, 360, '分针走连续角度 360（未回绕）');
  assert.equal(hour().target, 360, '时针走连续角度 360');
  motion.advance(0.04);
  const m0 = minute().value;
  const mv0 = minute().velocity;
  faceWheel(120, 1100);
  assert.equal(clock.snapshot().display, '23:55', '反向立即回退到 23:55');
  assert.equal(minute().value, m0, '跨回绕反向值连续');
  assert.equal(minute().velocity, mv0, '跨回绕反向速度连续');
  motion.advance(3);
  assert.equal(minute().value, 330);
  assert.equal(hour().value, 357.5);
  assert.equal(clock.snapshot().minuteAngle, 330, '模型角度回退不累积');
});

test('小时回绕（24 小时）的中断语义：方向键反向立即回退', () => {
  const { motion, clock, hour, hourEl } = setupClock({ value: '23:30' });
  hourEl.dispatchEvent({ type: 'keydown', key: 'ArrowUp', target: hourEl, preventDefault() {} });
  assert.equal(clock.snapshot().display, '00:30', '小时拨盘步进跨午夜');
  motion.advance(0.04);
  const h0 = hour().value;
  const hv0 = hour().velocity;
  hourEl.dispatchEvent({ type: 'keydown', key: 'ArrowDown', target: hourEl, preventDefault() {} });
  assert.equal(clock.snapshot().display, '23:30');
  assert.equal(hour().value, h0, '24 小时回绕反向值连续');
  assert.equal(hour().velocity, hv0, '24 小时回绕反向速度连续');
  motion.advance(3);
  assert.equal(hour().value, 345, '(23%12)×30 + 30/2 = 345');
});

test('全天 ↔ 时刻切换：滑动进度归公共句柄，中途反向保持 C⁰/C¹', () => {
  const { motion, face, hourEl, slide, strips } = setupClock({ value: '' });
  assert.equal(face.getAttribute('aria-pressed'), 'false', '初始全天档');
  face.dispatchEvent({ type: 'click', target: face, detail: 0, preventDefault() {} });
  assert.equal(face.getAttribute('aria-pressed'), 'true', '切换立即生效');
  assert.equal(slide().target, 1, '滑动句柄以时刻为目标');
  assert.equal(strips().length, 2, '小时与分钟各一条滑动条带');
  motion.advance(0.04);
  const x0 = slide().value;
  const v0 = slide().velocity;
  assert.ok(Math.abs(v0) > 1e-4, '前置条件：滑动速度非零');
  face.dispatchEvent({ type: 'click', target: face, detail: 0, preventDefault() {} });
  assert.equal(slide().value, x0, '中途反向值连续（C⁰）');
  assert.equal(slide().velocity, v0, '中途反向速度连续（C¹）');
  assert.equal(slide().target, 0);
  motion.advance(3);
  assert.equal(slide().value, 0);
  assert.equal(slide().active, false, '反向滑动稳定完成');
  assert.equal(strips().length, 0, '完成后条带移除');
  assert.equal(hourEl.lastElementChild.textContent, '--', '读数回到全天占位');
  assert.equal(face.getAttribute('aria-pressed'), 'false');
});

test('表盘拖拽步进：跨 30° 触发步进，松手后指针稳定到步进位置', () => {
  const { motion, clock, minute, face } = setupClock({ value: '09:30' });
  face.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 1, clientX: 100, clientY: 0, target: face });
  face.dispatchEvent({ type: 'pointermove', pointerId: 1, clientX: 0, clientY: 100, target: face });
  assert.equal(clock.snapshot().display, '09:45', '拖过 90° 触发 3 个五分钟步进');
  face.dispatchEvent({ type: 'pointerup', pointerId: 1, clientX: 0, clientY: 100, target: face });
  motion.advance(3);
  assert.equal(minute().value, 270, '松手后指针从拖拽位置弹回到 09:45');
  assert.equal(minute().active, false);
  assert.equal(clock.snapshot().display, '09:45');
});

test('提醒分钟拨盘：一分钟精度并跨整点联动（Number Dial × Analog Clock）', () => {
  const { motion, clock, minuteEl, published } = setupClock({ value: '12:59', allowAllDay: false, minuteStep: 1 });
  click(minuteEl);
  assert.equal(minuteEl.getAttribute('aria-expanded'), 'true', '分钟拨盘展开');
  document.dispatchEvent(wheelEvent(minuteEl, 120, 1000));
  assert.equal(clock.snapshot().display, '13:00', '一分钟精度 + 跨整点联动');
  assert.deepEqual(published, ['13:00']);
  motion.advance(2);
  assert.equal(clock.snapshot().display, '13:00');
});

test('重复目标幂等：已启用时打开拨盘不产生滑动，重复 settle 不重启指针', () => {
  const { motion, controls, minuteEl, slide, strips, hour, minute } = setupClock({ value: '09:30' });
  click(minuteEl);
  assert.equal(slide().active, false, '已启用：wake 幂等早退，无滑动转换');
  assert.equal(strips().length, 0);
  controls.settle();
  controls.settle();
  assert.equal(hour().active, false);
  assert.equal(minute().active, false);
  motion.advance(1);
  assert.equal(hour().active, false, '重复 settle 不产生新运动');
});

test('外层编辑器销毁：三句柄释放、条带移除、无残留回调', () => {
  const { motion, controls, face, hourEl, slide, strips, hour, minute } = setupClock({ value: '' });
  face.dispatchEvent({ type: 'click', target: face, detail: 0, preventDefault() {} });
  motion.advance(0.04);
  assert.equal(strips().length, 2, '前置条件：滑动进行中');
  controls.dispose();
  assert.equal(hour().released, true);
  assert.equal(minute().released, true);
  assert.equal(slide().released, true);
  assert.equal(strips().length, 0, 'dispose 立即清空条带');
  motion.advance(1);
  assert.equal(strips().length, 0, '推进后无条带重建（完成回调已失效）');
  assert.equal(hourEl.lastElementChild.textContent, '09', '读数定格在当前时刻');
});

test('减弱动态效果：切换立即落位、指针无中间角度', () => {
  const { motion, face, hourEl, strips, slide, minute } = setupClock({ value: '', reduceMotion: true });
  face.dispatchEvent({ type: 'click', target: face, detail: 0, preventDefault() {} });
  assert.equal(strips().length, 0, '减弱动态下不创建滑动条带');
  assert.equal(slide().value, 1, '滑动句柄立即落位');
  assert.equal(hourEl.lastElementChild.textContent, '09', '读数立即显示时刻');
  document.dispatchEvent(wheelEvent(face, -120, 1000));
  motion.advance(1 / 30);
  assert.equal(minute().active, false, '指针立即落位无中间角度');
  assert.equal(minute().value, minute().target);
});

// 日期选择（schedule-calendar）替身环境：真实面板渲染 + 注入引擎；滚轮面是 panel.parentElement，
// 运动经月网格 translate/aria/inert 与 onSelect 观察（无独立句柄访问器，清理函数契约不变）。
function setupCalendar({ initialDate = '2026-06-15', todayYmd = '2026-12-16', reduceMotion = false } = {}) {
  const motion = createMotionEngine({ reduceMotion });
  const holder = new StubElement('div');
  const panel = new StubElement('div');
  holder.appendChild(panel);
  document.body.appendChild(holder);
  const heading = new StubElement('div');
  holder.appendChild(heading);
  const selected = [];
  const dial = createNumberDial(holder, { engine: motion });
  liveDials.push(dial);
  const dispose = mountScheduleCalendarPanel(heading, panel, initialDate, todayYmd,
    ymd => selected.push(ymd), dial, { engine: motion });
  const gridByLabel = label => panel.descendants('.cal-grid').find(el => el.getAttribute('aria-label') === label) || null;
  return {
    motion, heading, panel, holder, dial, selected, dispose,
    yearBtn: () => heading.querySelector('[data-cal-part="year"]'),
    monthBtn: () => heading.querySelector('[data-cal-part="month"]'),
    viewport: () => panel.querySelector('.cal-month-viewport'),
    grid: gridByLabel,
    grids: () => panel.descendants('.cal-grid').filter(el => el.getAttribute('aria-label')),
    wheel: (deltaY, timeStamp) => holder.dispatchEvent({
      type: 'wheel', deltaY, deltaX: 0, deltaMode: 0, timeStamp, target: panel,
      defaultPrevented: false, preventDefault() {}, stopPropagation() {}
    })
  };
}

test('挂载：渲染标题与初始月网格，选中日 aria-pressed', () => {
  const { heading, grid, yearBtn, monthBtn } = setupCalendar();
  assert.equal(yearBtn().textContent, '2026年');
  assert.equal(monthBtn().textContent, '6月');
  const june = grid('2026年 6月');
  assert.ok(june, '初始网格在场');
  const picked = june.descendants('[data-cal-date="2026-06-15"]')[0];
  assert.equal(picked.getAttribute('aria-pressed'), 'true');
  assert.equal(june.inert, false);
});

test('滚轮翻月可中断：反向从当前位置继续（C⁰），最终回到原月', () => {
  const { motion, monthBtn, grid, grids, wheel } = setupCalendar();
  wheel(120, 1000);
  assert.equal(monthBtn().textContent, '7月', '逻辑目标立即更新');
  motion.advance(0.05);
  const before = grids().map(el => el.style.translate);
  assert.equal(grids().length, 2, '前置条件：两月网格在飞');
  wheel(-120, 1200);
  assert.equal(grids().map(el => el.style.translate).join('|'), before.join('|'), '反向同瞬间位置连续');
  assert.equal(monthBtn().textContent, '6月');
  motion.advance(3);
  assert.equal(grid('2026年 6月')?.style.translate, '0 0.00%', '原月落位');
  assert.equal(grids().length, 1, '离场网格被清理');
  assert.equal(grid('2026年 6月').inert, false);
});

test('快速滚轮连续输入：最新月份为目标且逻辑月即时推进', () => {
  const { motion, monthBtn, grid, wheel } = setupCalendar();
  for (let index = 0; index < 3; index++) wheel(120, 1000 + index * 130);
  assert.equal(monthBtn().textContent, '9月', '三次滚轮各推进一个月');
  motion.advance(3);
  assert.equal(grid('2026年 9月')?.style.translate, '0 0.00%');
  assert.equal(monthBtn().textContent, '9月');
});

test('边界钳制：末月继续滚动无转换，越界年拨盘选项为空', () => {
  const { motion, monthBtn, wheel, dial, yearBtn } = setupCalendar({ initialDate: '9999-12-15' });
  assert.equal(monthBtn().textContent, '12月');
  wheel(120, 1000);
  wheel(120, 1200);
  assert.equal(monthBtn().textContent, '12月', '末月后滚动钳制');
  motion.advance(1);
  click(yearBtn());
  assert.equal(dial.motion().unfold.target, 1, '年拨盘展开');
  yearBtn().dispatchEvent({ type: 'keydown', key: 'ArrowDown', target: yearBtn(), preventDefault() {} });
  assert.equal(yearBtn().textContent, '9999年', '越界步进钳制');
});

test('日期点击：立即选中并跳转到所在月，同月重复点击不重启运动', () => {
  const { motion, panel, selected, viewport, grid, grids, monthBtn } = setupCalendar();
  const outside = grid('2026年 6月').descendants('[data-cal-date="2026-07-01"]')[0];
  viewport().dispatchEvent({ type: 'click', target: outside, stopPropagation() {} });
  assert.deepEqual(selected, ['2026-07-01'], 'onSelect 收到点击日期');
  assert.equal(monthBtn().textContent, '7月', '跳转到所在月');
  assert.equal(grid('2026年 7月')?.style.translate, '0 0.00%', '点击即落位');
  assert.equal(grids().length, 1);
  const inside = grid('2026年 7月').descendants('[data-cal-date="2026-07-15"]')[0];
  viewport().dispatchEvent({ type: 'click', target: inside, stopPropagation() {} });
  assert.deepEqual(selected, ['2026-07-01', '2026-07-15']);
  assert.equal(grid('2026年 7月')?.style.translate, '0 0.00%', '同月重复点击无运动重启');
});

test('外层编辑器销毁：清理后推进与滚轮不再改写网格', () => {
  const { motion, holder, panel, dispose, grids, wheel } = setupCalendar();
  wheel(120, 1000);
  motion.advance(0.05);
  const before = grids().map(el => el.style.translate).join('|');
  dispose();
  motion.advance(1);
  assert.equal(grids().map(el => el.style.translate).join('|'), before, '销毁后推进不改写网格');
  wheel(-120, 2000);
  motion.advance(1);
  assert.equal(grids().map(el => el.style.translate).join('|'), before, '销毁后滚轮无残留作用');
  assert.ok(panel.querySelector('.cal-month-viewport'), '面板 DOM 由卡片卸载负责，清理不越权移除');
});

test('减弱动态效果：翻月立即落位，无中间帧', () => {
  const { motion, monthBtn, grid, grids, wheel } = setupCalendar({ reduceMotion: true });
  wheel(120, 1000);
  motion.advance(1 / 30);
  assert.equal(monthBtn().textContent, '7月');
  assert.equal(grid('2026年 7月')?.style.translate, '0 0.00%', '立即落位');
  assert.equal(grids().length, 1, '无中间网格');
});
