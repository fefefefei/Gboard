import { useEffect, useRef } from 'react';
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
      data-hold-size={size === 'sm' ? 'sm' : 'lg'}
      data-hold-state="idle"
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

export { HoldConfirmation };
