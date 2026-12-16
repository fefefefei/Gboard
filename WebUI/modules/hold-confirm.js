import { clamp, engine, TOKENS } from './motion.js';
import { ICONS } from './icons.js';
import { escapeHtml } from './event-note.js';

const HOLD_SECONDS = 0.8;
// 确认反馈窗口等值迁移：礼花变体 540ms、无礼花变体 120ms
const CONFETTI_FEEDBACK_SECONDS = 0.54;
const PLAIN_FEEDBACK_SECONDS = 0.12;

// Hold Confirmation 核心：阈值计时与进度运动都挂在公共动效句柄上。
// 达到阈值即视为用户确认，onConfirm 同步发起业务提交；句柄释放时阈值与反馈计时一并失效。
function createHoldConfirmCore({ engine: motion = engine, holdSeconds = HOLD_SECONDS, feedbackSeconds = 0.54, onConfirm = null, onFeedbackEnd = null } = {}) {
  let ring = null;
  let holding = false;
  let confirmed = false;
  let dead = false;

  const core = {
    press() {
      if (dead || holding || confirmed) return false;
      holding = true;
      ring = motion.acquire({ value: 0, params: TOKENS.holdConfirm });
      ring.retarget(1);
      ring.after(holdSeconds, () => {
        if (dead || !holding) return;
        holding = false;
        confirmed = true;
        ring.settle(1);
        onConfirm?.();
        ring.after(feedbackSeconds, () => {
          ring.release();
          ring = null;
          if (!dead) onFeedbackEnd?.();
        });
      });
      return true;
    },
    lift() {
      if (dead || !holding) return;
      holding = false;
      ring.cancel();
      ring.settle(0);
      // 抬手即释放：下次按压重新获取，取消路径不遗留句柄（句柄集合随 press/lift 无界增长）
      ring.release();
      ring = null;
    },
    destroy() {
      if (dead) return;
      dead = true;
      holding = false;
      ring?.release();
      ring = null;
    }
  };
  Object.defineProperty(core, 'progress', { get: () => ring?.x ?? 0, enumerable: true });
  Object.defineProperty(core, 'holding', { get: () => holding, enumerable: true });
  Object.defineProperty(core, 'confirmed', { get: () => confirmed, enumerable: true });
  Object.defineProperty(core, 'released', { get: () => dead, enumerable: true });
  return core;
}

function spawnConfetti(btnEl, tagColor, motion = engine) {
  const rect = btnEl.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const styles = getComputedStyle(btnEl);
  const token = name => styles.getPropertyValue(name).trim();
  const palette = [token('--green'), token('--green-text'), token('--on-accent'), tagColor || token('--confetti-tag'), token('--confetti-gold')];

  for (let i = 0; i < 8; i++) {
    const dot = document.createElement('span');
    dot.className = 'confetti-dot';
    const size = 5 + (i % 3);
    const angle = (Math.PI * 2 * i) / 8 + (Math.random() - 0.5) * 0.35;
    const dist = motion.reduceMotion ? 0 : 24 + Math.random() * 16;
    dot.style.width = size + 'px';
    dot.style.height = size + 'px';
    dot.style.left = cx + 'px';
    dot.style.top = cy + 'px';
    dot.style.background = palette[i % palette.length];
    dot.style.transform = 'translate(-50%, -50%) scale(0.4)';
    dot.style.opacity = '1';
    document.body.appendChild(dot);

    // 粒子是 clock 值驱动的一次性反馈动画：帧泵走公共机制（慢放同放、暂停冻结），结束自退订。
    const tx = Math.cos(angle) * dist;
    const ty = Math.sin(angle) * dist;
    const start = motion.clock;
    const stopFrame = motion.onFrame(() => {
      const u = clamp((motion.clock - start) / 0.52, 0, 1);
      const ease = 1 - Math.pow(1 - u, 3);
      dot.style.transform = `translate(calc(-50% + ${(tx * ease).toFixed(1)}px), calc(-50% + ${(ty * ease).toFixed(1)}px)) scale(${(1 - u * 0.6).toFixed(2)})`;
      dot.style.opacity = (1 - Math.pow(u, 1.8)).toFixed(3);
      if (u >= 1) {
        stopFrame();
        dot.remove();
      }
    });
  }
}

function renderHoldConfirmBtnHtml({ variant = 'complete', size = 'lg', label = '完成打卡', attrs = '' } = {}) {
  const r = size === 'sm' ? 13.5 : 16.5;
  const vb = size === 'sm' ? 32 : 38;
  const cxy = vb / 2;
  const circ = (2 * Math.PI * r).toFixed(2);
  const iconSvg = variant === 'danger' ? ICONS.trash : variant === 'archive' ? ICONS.archive : ICONS.check;
  return `
    <button type="button" class="hold-done-btn ${size === 'sm' ? 'sm' : ''} ${variant === 'danger' ? 'danger' : variant === 'archive' ? 'archive' : ''}" data-module="hold-confirm" data-hold-usage="${variant}" ${attrs} aria-label="${escapeHtml(label)}">
      <svg class="hold-ring-svg" viewBox="0 0 ${vb} ${vb}">
        <circle class="hold-ring-track" cx="${cxy}" cy="${cxy}" r="${r}"></circle>
        <circle class="hold-ring-prog" cx="${cxy}" cy="${cxy}" r="${r}" stroke-dasharray="${circ}" stroke-dashoffset="${circ}"></circle>
      </svg>
      <span class="hold-core">${iconSvg}</span>
    </button>
  `;
}

// DOM 适配器：指针与键盘输入映射到同一 core，环形进度按帧写入；确认礼花立即发起业务提交。
function mountHoldConfirm(btnEl, { engine: motion = engine, onConfirm = null, onFeedbackEnd = null, confettiColor = null, withConfetti = true } = {}) {
  const core = createHoldConfirmCore({
    engine: motion,
    feedbackSeconds: withConfetti ? CONFETTI_FEEDBACK_SECONDS : PLAIN_FEEDBACK_SECONDS,
    onConfirm: () => {
      btnEl.classList.remove('holding');
      btnEl.classList.add('burst');
      lastOffset = '0.00';
      progCircle.style.strokeDashoffset = lastOffset;
      if (withConfetti) spawnConfetti(btnEl, confettiColor, motion);
      onConfirm?.();
    },
    onFeedbackEnd
  });
  const progCircle = btnEl.querySelector('.hold-ring-prog');
  const r = parseFloat(progCircle.getAttribute('r')) || 16.5;
  const circ = 2 * Math.PI * r;
  progCircle.style.strokeDasharray = `${circ.toFixed(2)}`;
  progCircle.style.strokeDashoffset = `${circ.toFixed(2)}`;
  let lastOffset = `${circ.toFixed(2)}`;
  let offFrame = null;

  const writeProgress = () => {
    if (!core.holding) return stopFrame();
    if (!btnEl.isConnected) return mount.destroy();
    const offset = (circ * (1 - clamp(core.progress, 0, 1))).toFixed(2);
    if (offset !== lastOffset) {
      lastOffset = offset;
      progCircle.style.strokeDashoffset = offset;
    }
  };
  const startFrame = () => { offFrame ||= motion.onFrame(writeProgress); };
  const stopFrame = () => { offFrame?.(); offFrame = null; };

  const begin = () => {
    if (!core.press()) return;
    btnEl.classList.add('holding');
    startFrame();
  };
  const onPointerDown = e => { e.stopPropagation(); if (e.button === 0) begin(); };
  const onPointerUp = e => { e.stopPropagation(); lift(); };
  const onKeyDown = e => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    begin();
  };
  const onKeyUp = e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); lift(); } };
  const lift = () => {
    core.lift();
    btnEl.classList.remove('holding');
    stopFrame();
    if (!core.holding && !core.confirmed) progCircle.style.strokeDashoffset = `${circ.toFixed(2)}`;
  };

  btnEl.addEventListener('pointerdown', onPointerDown);
  btnEl.addEventListener('pointerup', onPointerUp);
  btnEl.addEventListener('pointerleave', lift);
  btnEl.addEventListener('pointercancel', lift);
  btnEl.addEventListener('keydown', onKeyDown);
  btnEl.addEventListener('keyup', onKeyUp);
  btnEl.addEventListener('blur', lift);

  const mount = {
    core,
    destroy() {
      stopFrame();
      core.destroy();
      btnEl.classList.remove('holding');
      btnEl.removeEventListener('pointerdown', onPointerDown);
      btnEl.removeEventListener('pointerup', onPointerUp);
      btnEl.removeEventListener('pointerleave', lift);
      btnEl.removeEventListener('pointercancel', lift);
      btnEl.removeEventListener('keydown', onKeyDown);
      btnEl.removeEventListener('keyup', onKeyUp);
      btnEl.removeEventListener('blur', lift);
    }
  };
  return mount;
}

function bindHoldConfirmBtn(btnEl, opts = {}) {
  if (!btnEl) return null;
  return mountHoldConfirm(btnEl, opts);
}

function renderHoldToArchiveBtnHtml({ id = '', attrs = '', label = '归档至 Archive Box' } = {}) {
  return renderHoldConfirmBtnHtml({ variant: 'archive', label, attrs: `${id ? `id="${id}"` : ''} ${attrs}` });
}

export { createHoldConfirmCore, mountHoldConfirm, renderHoldConfirmBtnHtml, bindHoldConfirmBtn, renderHoldToArchiveBtnHtml, HOLD_SECONDS, CONFETTI_FEEDBACK_SECONDS, PLAIN_FEEDBACK_SECONDS };
