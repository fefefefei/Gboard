import test from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserStubs, StubResizeObserver } from './helpers/stub-dom.js';
import { TOKENS } from '../../WebUI/modules/motion.js';
import { tokenLabel } from '../../WebUI/dev/showcase-utils.js';

test('组件展示用例模块完成初始化并可挂载 Overview', async () => {
  installBrowserStubs();
  globalThis.ResizeObserver = StubResizeObserver;
  globalThis.matchMedia = window.matchMedia;

  const { mountCase } = await import(`../../WebUI/dev/cases.js?bootstrap=${Date.now()}`);
  assert.equal(typeof mountCase, 'function', 'cases.js 应导出 mountCase');
});

test('弹簧遥测跳过数值令牌并标出 Magical Reveal 相关弹簧', () => {
  assert.doesNotThrow(() => tokenLabel(TOKENS, 300, 18));
  assert.equal(tokenLabel(TOKENS, 300, 18), 'gooOut(300,18)');
  assert.equal(tokenLabel(TOKENS, 44, 8), 'magicalReveal(44,8)');
});
