import test from 'node:test';
import assert from 'node:assert/strict';
import { createMotionEngine, TOKENS } from '../../WebUI/modules/motion.js';
import { mountGenie, mountGooSplit } from '../../WebUI/modules/magical-reveal.js';

test('Magical Reveal 暴露可独立组合的 goo 分离与 genie 揭示入口', () => {
  assert.equal(typeof mountGooSplit, 'function');
  assert.equal(typeof mountGenie, 'function');
});

test('Alert Switch 的 goo 开关反馈保持即时响应，不沿用卡片的慢 Reveal 节奏', () => {
  for (const token of ['gooOut', 'gooIn']) {
    const motion = createMotionEngine();
    const handle = motion.acquire({ value: 0, params: TOKENS[token] });
    handle.retarget(1);
    motion.advance(0.16);
    assert.ok(handle.value >= 0.9, `${token} 在 160ms 时应已完成至少 90% 的开关反馈，实际 ${handle.value.toFixed(3)}`);
  }
});

test('Base Selection 保留独立 selectOpen 节奏，不随 Magical Reveal 放慢', () => {
  const motion = createMotionEngine();
  const handle = motion.acquire({ value: 0, params: TOKENS.selectOpen, range: [0, 1] });
  handle.retarget(1);
  motion.advance(0.16);
  assert.ok(handle.value >= 0.9, `selectOpen 在 160ms 时应达到至少 90%，实际 ${handle.value.toFixed(3)}`);
});

test('Magical Reveal 1× 节奏对齐旧版 420ms 余弦揭示，不抢先冲到终点', () => {
  const motion = createMotionEngine();
  const handle = motion.acquire({ value: 0, params: TOKENS.magicalReveal, range: [0, 1] });
  handle.retarget(1);
  const sample = seconds => {
    while (motion.clock < seconds - 1e-9) motion.advance(1 / 120);
    return handle.value;
  };
  const at150 = sample(0.15);
  const at200 = sample(0.20);
  const at300 = sample(0.30);
  const at350 = sample(0.35);
  assert.ok(at150 > 0.26 && at150 < 0.38, `150ms 应处于原版缓入段，实际 ${at150.toFixed(3)}`);
  assert.ok(at200 > 0.42 && at200 < 0.55, `200ms 应接近半程，实际 ${at200.toFixed(3)}`);
  assert.ok(at300 > 0.74 && at300 < 0.86, `300ms 应处于原版缓出段，实际 ${at300.toFixed(3)}`);
  assert.ok(at350 > 0.85 && at350 <= 1, `350ms 不应过早落位，实际 ${at350.toFixed(3)}`);
  sample(0.50);
  assert.equal(handle.value, 1, '500ms 内完成揭示');
  assert.equal(handle.active, false);
});
