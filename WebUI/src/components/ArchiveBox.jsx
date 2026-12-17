import { useLayoutEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { bindHoldConfirmBtn } from '../../modules/hold-confirm.js';
import { HoldConfirmation } from './HoldConfirmation.jsx';
import { RecordSection } from './recordCard.jsx';
import styles from './ArchiveBox.module.css';

// Archive Box 切片：分区骨架（已停用 / 已归档、历史已完成）由 React 承载，卡片复用
// RecordCard 记录卡片切片；整箱清理的确认手势渲染生产 Hold Confirmation（DOM-only），
// 写入契约会话由宿主（archive-box.js）持有，确认即提交、反馈窗口后补位退场。
function ArchiveBox({ sections, onConfirmPurge, onFeedbackEndPurge, onTeardownPurge }) {
  const rootRef = useRef(null);
  const latest = useRef({});
  latest.current = { onConfirmPurge, onFeedbackEndPurge, onTeardownPurge };
  const hasRecords = sections.some(section => section.records.length > 0);

  // 绑定与清理与旧 renderArchiveView 同频：挂载即绑定，卸载先销毁手势挂载再收口会话
  useLayoutEffect(() => {
    if (!hasRecords) return undefined;
    const mount = bindHoldConfirmBtn(rootRef.current.querySelector('[data-purge-archive] button'), {
      withConfetti: false,
      onConfirm: () => latest.current.onConfirmPurge?.(),
      onFeedbackEnd: () => latest.current.onFeedbackEndPurge?.()
    });
    return () => {
      mount?.destroy();
      latest.current.onTeardownPurge?.();
    };
  }, [hasRecords]);

  return (
    <div className="subview-card" data-module="archive-box" ref={rootRef}>
      <div className="subview-head">
        <span className="subview-title">归档</span>
        {hasRecords ? (
          <div className="subview-actions">
            <span className={styles.purgeSlot} data-purge-archive="">
              <HoldConfirmation variant="danger" size="sm" label="长按清空归档箱" withConfetti={false} />
            </span>
          </div>
        ) : null}
      </div>
      <div className="ex-list-scroll record-sections" data-scroll="archive">
        {sections.map(section => (
          <RecordSection key={section.key} listKey={section.key} label={section.label} records={section.records} context="archive" />
        ))}
      </div>
    </div>
  );
}

// 迁移期挂载桥（#119 收口）：legacy 渲染点临时挂 React 根；flushSync 保证挂载返回后
// registerFocusLists 的测量与场景查询看到已提交 DOM。结构化替身宿主（直测）没有 React
// 渲染面：非真实元素返回无操作桥，与 Tag 槽位守卫同类。
function mountArchiveViewSlot(container, initialProps = {}) {
  if (!container || container.nodeType !== 1) return { render() {}, dispose() {} };
  let root = null;
  let props = initialProps;
  const render = next => {
    if (next) props = next;
    root ??= createRoot(container);
    flushSync(() => { root.render(<ArchiveBox {...props} />); });
  };
  render();
  return {
    render,
    dispose() {
      root?.unmount();
      root = null;
      container.textContent = '';
    }
  };
}

export { ArchiveBox, mountArchiveViewSlot };
