import { clamp, engine } from './motion.js';
import { ICONS } from './icons.js';
import { escapeHtml } from './event-note.js';
import { nativeState, viewState } from './state.js';

function spawnConfetti(btnEl, tagColor) {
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
    const dist = engine.reduceMotion ? 0 : 24 + Math.random() * 16;
    dot.style.width = size + 'px';
    dot.style.height = size + 'px';
    dot.style.left = cx + 'px';
    dot.style.top = cy + 'px';
    dot.style.background = palette[i % palette.length];
    dot.style.transform = 'translate(-50%, -50%) scale(0.4)';
    dot.style.opacity = '1';
    document.body.appendChild(dot);

    const tx = Math.cos(angle) * dist;
    const ty = Math.sin(angle) * dist;
    const start = engine.clock;

    function anim() {
      const u = clamp((engine.clock - start) / 0.52, 0, 1);
      const ease = 1 - Math.pow(1 - u, 3);
      dot.style.transform = `translate(calc(-50% + ${(tx * ease).toFixed(1)}px), calc(-50% + ${(ty * ease).toFixed(1)}px)) scale(${(1 - u * 0.6).toFixed(2)})`;
      dot.style.opacity = (1 - Math.pow(u, 1.8)).toFixed(3);
      if (u < 1) requestAnimationFrame(anim);
      else dot.remove();
    }
    requestAnimationFrame(anim);
  }
}

function renderHoldConfirmBtnHtml({ variant = 'complete', size = 'lg', label = '完成打卡', attrs = '' } = {}) {
  const r = size === 'sm' ? 13.5 : 16.5;
  const vb = size === 'sm' ? 32 : 38;
  const cxy = vb / 2;
  const circ = (2 * Math.PI * r).toFixed(2);
  const iconSvg = variant === 'danger' ? ICONS.trash : variant === 'archive' ? ICONS.archive : ICONS.check;
  const modAttr = variant === 'complete' ? 'data-module="hold-to-complete"' : variant === 'archive' ? 'data-module="hold-to-archive"' : '';
  return `
    <button type="button" class="hold-done-btn ${size === 'sm' ? 'sm' : ''} ${variant === 'danger' ? 'danger' : variant === 'archive' ? 'archive' : ''}" ${modAttr} ${attrs} aria-label="${escapeHtml(label)}">
      <svg class="hold-ring-svg" viewBox="0 0 ${vb} ${vb}">
        <circle class="hold-ring-track" cx="${cxy}" cy="${cxy}" r="${r}"></circle>
        <circle class="hold-ring-prog" cx="${cxy}" cy="${cxy}" r="${r}" stroke-dasharray="${circ}" stroke-dashoffset="${circ}"></circle>
      </svg>
      <span class="hold-core">${iconSvg}</span>
    </button>
  `;
}

function bindHoldConfirmBtn(btnEl, { onConfirm, hasPendingExits, confettiColor = null, withConfetti = true } = {}) {
  if (!btnEl) return;
  const progCircle = btnEl.querySelector('.hold-ring-prog');
  const r = parseFloat(progCircle.getAttribute('r')) || 16.5;
  const circ = 2 * Math.PI * r;
  progCircle.style.strokeDasharray = `${circ.toFixed(2)}`;
  progCircle.style.strokeDashoffset = `${circ.toFixed(2)}`;
  let holding = false;
  let confirmed = false;
  let holdStart = 0;
  let holdRaf = null;
  const HOLD_MS = 800;

  function stopHold() {
    if (!holding) return;
    holding = false;
    if (holdRaf) cancelAnimationFrame(holdRaf);
    btnEl.classList.remove('holding');
    progCircle.style.strokeDashoffset = `${circ.toFixed(2)}`;
  }

  function holdLoop() {
    if (!holding) return;
    if (!btnEl.isConnected) { stopHold(); return; }
    const elapsed = (engine.clock - holdStart) * 1000;
    const u = clamp(elapsed / HOLD_MS, 0, 1);
    progCircle.style.strokeDashoffset = (circ * (1 - u)).toFixed(2);
    if (u >= 1) {
      holding = false;
      confirmed = true;
      btnEl.classList.remove('holding');
      btnEl.classList.add('burst');
      viewState.pendingConfirmations += 1;
      if (withConfetti) spawnConfetti(btnEl, confettiColor);
      setTimeout(() => {
        onConfirm?.();
        viewState.pendingConfirmations -= 1;
      }, withConfetti ? 540 : 120);
      return;
    }
    holdRaf = requestAnimationFrame(holdLoop);
  }

  btnEl.addEventListener('pointerdown', e => {
    e.stopPropagation();
    if (e.button !== 0 || holding || confirmed || viewState.pendingConfirmations || hasPendingExits() || nativeState.nativeMutationCount) return;
    holding = true;
    holdStart = engine.clock;
    btnEl.classList.add('holding');
    holdRaf = requestAnimationFrame(holdLoop);
  });
  btnEl.addEventListener('pointerup', e => { e.stopPropagation(); stopHold(); });
  btnEl.addEventListener('pointerleave', stopHold);
  btnEl.addEventListener('pointercancel', stopHold);
  btnEl.addEventListener('keydown', e => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat || holding || confirmed || viewState.pendingConfirmations || hasPendingExits() || nativeState.nativeMutationCount) return;
    holding = true;
    holdStart = engine.clock;
    btnEl.classList.add('holding');
    holdRaf = requestAnimationFrame(holdLoop);
  });
  btnEl.addEventListener('keyup', e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); stopHold(); } });
  btnEl.addEventListener('blur', stopHold);
}

function renderHoldToArchiveBtnHtml({ id = '', attrs = '', label = '归档至 Archive Box' } = {}) {
  return renderHoldConfirmBtnHtml({ variant: 'archive', label, attrs: `${id ? `id="${id}"` : ''} ${attrs}` });
}

function bindHoldToArchiveBtn(btnEl, { onCommit, hasPendingExits } = {}) {
  bindHoldConfirmBtn(btnEl, { withConfetti: false, onConfirm: onCommit, hasPendingExits });
}

export { renderHoldConfirmBtnHtml, bindHoldConfirmBtn, renderHoldToArchiveBtnHtml, bindHoldToArchiveBtn };
