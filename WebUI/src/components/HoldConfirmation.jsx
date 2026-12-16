import { useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ICONS } from '../../modules/icons.js';
import { mountHoldConfirm } from '../../modules/hold-confirm.js';
import styles from './HoldConfirmation.module.css';

const RING = {
  lg: { r: 16.5, view: 38 },
  sm: { r: 13.5, view: 32 }
};
const ICON_BY_VARIANT = { danger: ICONS.trash, archive: ICONS.archive, complete: ICONS.check };
const variantClass = variant => (variant === 'danger' ? ' danger' : variant === 'archive' ? ' archive' : '');

// Hold Confirmation 切片：阈值计时、进度运动与确认礼花完全复用生产 mountHoldConfirm，
// React 只拥有按钮 DOM 与 aria 投影；达到阈值立即经 onConfirm 提交，不经过组件状态。
// 自挂载模式（传入 onConfirm/onFeedbackEnd）内部绑定生产机制；DOM-only 模式（不传回调）
// 供宿主把生产 bindHoldConfirmBtn 绑到按钮上，确认会话仍归宿主所有。
function HoldConfirmation({
  variant = 'complete',
  size = 'lg',
  label = '完成打卡',
  onConfirm,
  onFeedbackEnd,
  confettiColor = null,
  withConfetti
}) {
  const ref = useRef(null);
  const propsRef = useRef({});
  propsRef.current = {
    onConfirm,
    onFeedbackEnd,
    confettiColor,
    withConfetti: withConfetti ?? variant === 'complete'
  };
  const selfMount = Boolean(onConfirm || onFeedbackEnd);

  useEffect(() => {
    if (!selfMount) return undefined;
    const mount = mountHoldConfirm(ref.current, {
      onConfirm: () => propsRef.current.onConfirm?.(),
      onFeedbackEnd: () => propsRef.current.onFeedbackEnd?.(),
      confettiColor: propsRef.current.confettiColor,
      withConfetti: propsRef.current.withConfetti
    });
    return () => mount.destroy();
  }, [selfMount]);

  const ring = RING[size === 'sm' ? 'sm' : 'lg'];
  const circumference = (2 * Math.PI * ring.r).toFixed(2);
  const center = ring.view / 2;
  return (
    <button
      ref={ref}
      type="button"
      className={`hold-done-btn${size === 'sm' ? ' sm' : ''}${variantClass(variant)}`}
      data-module="hold-confirm"
      data-hold-usage={variant}
      data-exp-hold=""
      aria-label={label}
    >
      <svg className="hold-ring-svg" viewBox={`0 0 ${ring.view} ${ring.view}`} aria-hidden="true">
        <circle className="hold-ring-track" cx={center} cy={center} r={ring.r} />
        <circle
          className="hold-ring-prog"
          cx={center}
          cy={center}
          r={ring.r}
          strokeDasharray={circumference}
          strokeDashoffset={circumference}
        />
      </svg>
      <span className="hold-core">
        <span
          aria-hidden="true"
          className={styles.icon}
          // biome-ignore lint/security/noDangerouslySetInnerHtml: 图标字符串来自仓库内 icons.js 单一来源，与生产模板同源注入
          dangerouslySetInnerHTML={{ __html: ICON_BY_VARIANT[variant] ?? ICONS.check }}
        />
      </span>
    </button>
  );
}

// 迁移期挂载桥（#119 收口）：legacy 渲染点临时挂 React 根；flushSync 保证宿主绑定前按钮已就位。
// 结构化替身宿主（直测）没有 React 渲染面：非真实元素返回无操作桥，与 ResizeObserver 能力守卫同类。
function mountHoldConfirmSlot(slot, initialProps = {}) {
  if (!slot || slot.nodeType !== 1) return { button: null, dispose() {} };
  const root = createRoot(slot);
  const props = { ...initialProps };
  const render = () => flushSync(() => {
    root.render(<HoldConfirmation {...props} />);
  });
  render();
  return {
    button: slot.querySelector('button'),
    dispose() {
      root.unmount();
      slot.textContent = '';
    }
  };
}

// 迁移期挂载目标解析：直连按钮（直测替身与未迁宿主）直接绑定；空槽位按槽位 data 属性
// 渲染按钮 DOM（#119 随视角收口移除直连分支）。
function mountHoldConfirmTarget(el, overrides = {}) {
  if (!el) return null;
  if (el.tagName === 'BUTTON') return { el, dispose: null };
  const bridge = mountHoldConfirmSlot(el, {
    variant: el.dataset.holdVariant ?? 'complete',
    size: el.dataset.holdSize ?? 'lg',
    label: el.dataset.holdLabel ?? '',
    ...overrides
  });
  return { el: bridge.button, dispose: bridge.dispose };
}

export { HoldConfirmation, mountHoldConfirmSlot, mountHoldConfirmTarget };
