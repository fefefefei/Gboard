import test from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserStubs, StubElement } from './helpers/stub-dom.js';

// stub-dom 语义契约自测：共享替身的每条语义假设在此逐条钉住（见 helpers/stub-dom.js
// 头部契约说明）。修改替身语义时必须让本文件与受影响套件一起评审更新——#101 合并时
// 两种 innerHTML 语义假设曾互相破坏（DECISION-LOG D036），这是防复发钉子。

test('契约 1：innerHTML 解析为结构化替身树，重复赋值先清空旧子树，data-* 进 dataset', () => {
  const el = new StubElement('div');
  el.innerHTML = '<button type="button" class="sym-btn md" data-schedule-card="due" aria-label="排期"></button><span class="hold-core">文本</span>';
  const btn = el.querySelector('button.sym-btn');
  assert.ok(btn, '按标签与 class 复合选择器可查');
  assert.equal(btn.getAttribute('type'), 'button');
  assert.equal(btn.dataset.scheduleCard, 'due', 'data-* 属性映射进 dataset（驼峰化）');
  assert.equal(el.children.length, 2, '重复元素全部保留（元素级结构树）');
  assert.equal(btn.textContent, undefined, '文本节点不建模');
  el.innerHTML = '<i></i>';
  assert.equal(el.querySelectorAll('button').length, 0, '重复赋值先清空旧子树');
  assert.equal(el.querySelectorAll('i').length, 1);
});

test('契约 2：样式与几何是注入的测试输入，不做布局', () => {
  const el = new StubElement('div');
  assert.equal(el.offsetHeight, 0, '几何默认 0');
  assert.equal(el.style.getPropertyValue('--x'), '', '未设置的属性按 DOM 语义返回空串');
  el.style.setProperty('--x', '4px');
  assert.equal(el.style.getPropertyValue('--x'), '4px', 'style 直存直取');
  el.style.removeProperty('--x');
  assert.equal(el.style.getPropertyValue('--x'), '');
});

test('契约 3：事件按类型记录、按注册顺序同步派发，无捕获冒泡', () => {
  const el = new StubElement('button');
  const seen = [];
  el.addEventListener('click', () => seen.push('first'));
  el.addEventListener('click', () => seen.push('second'));
  el.removeEventListener('click', () => seen.push('removed'), {});
  assert.deepEqual(seen, []);
  el.dispatchEvent({ type: 'click', preventDefault() {}, stopPropagation() {} });
  assert.deepEqual(seen, ['first', 'second'], '注册顺序同步执行');
  const child = new StubElement('div');
  el.appendChild(child);
  const bubbled = [];
  el.addEventListener('click', () => bubbled.push('parent'));
  assert.equal(child.dispatchEvent({ type: 'click' }), true);
  assert.deepEqual(bubbled, [], '不模拟冒泡');
});

test('契约 3a：dispatchEvent 缺省把 target/currentTarget 指向派发元素，显式提供的保留', () => {
  installBrowserStubs();
  const el = new StubElement('button');
  const targets = [];
  el.addEventListener('pointerdown', event => targets.push([event.target, event.currentTarget]));
  el.dispatchEvent({ type: 'pointerdown' });
  assert.deepEqual(targets.at(-1), [el, el], '缺省 target/currentTarget 是派发元素');
  const source = new StubElement('span');
  el.dispatchEvent({ type: 'pointerdown', target: source });
  assert.deepEqual(targets.at(-1), [source, el], '显式 target 保留（模拟冒泡来源），currentTarget 是监听者');
  const docTargets = [];
  document.addEventListener('custom', event => docTargets.push([event.target, event.currentTarget]));
  document.dispatchEvent({ type: 'custom' });
  assert.deepEqual(docTargets.at(-1), [globalThis.document, globalThis.document], 'window/document 注册面同规则');
});

test('契约 4：isConnected 只认 installBrowserStubs 的 docRoot；整棵 docRoot 丢弃不更新旧节点', () => {
  const { docRoot } = installBrowserStubs();
  const inside = new StubElement('div');
  docRoot.appendChild(inside);
  assert.equal(inside.isConnected, true);
  const orphan = new StubElement('div');
  assert.equal(orphan.isConnected, false, '游离节点为假');
  const oldRoot = installBrowserStubs().docRoot;
  const stale = new StubElement('div');
  oldRoot.appendChild(stale);
  installBrowserStubs();
  assert.equal(stale.isConnected, true, '已知偏差：docRoot 被丢弃后旧节点 isConnected 仍为真');
});

test('契约 5：画布与 Web Animation 是空能力边界', () => {
  const el = new StubElement('canvas');
  assert.equal(el.getContext('2d'), null, 'getContext 返回 null，组件退回非定制绘制路径');
  const anim = el.animate([], {});
  assert.equal(typeof anim.cancel, 'function');
  assert.deepEqual(el.getAnimations(), []);
});

test('契约 6：getElementById 只返回已登记元素，未渲染或拼错的 id 返回 null', () => {
  const { docRoot } = installBrowserStubs();
  assert.equal(document.getElementById('neverRegistered'), null, '不凭空造元素（掩盖拼错/未渲染 id）');
  const parsed = new StubElement('div');
  parsed.innerHTML = '<input id="edTitle" aria-label="标题" />';
  docRoot.appendChild(parsed);
  assert.equal(document.getElementById('edTitle'), parsed.querySelector('#edTitle'), 'innerHTML 解析出的 id 可查');
  const explicit = new StubElement('button');
  explicit.setAttribute('id', 'btnExplicit');
  docRoot.appendChild(explicit);
  assert.equal(document.getElementById('btnExplicit'), explicit, '显式创建并登记的 id 可查');
  docRoot.removeChild(parsed);
  assert.equal(document.getElementById('edTitle'), null, '脱离文档后不再可查');
});
