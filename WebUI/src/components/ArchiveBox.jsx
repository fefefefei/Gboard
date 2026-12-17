import { useEffect, useLayoutEffect, useRef } from 'react';
import { registerFocusLists } from '../../modules/record-components.js';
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

  useLayoutEffect(() => registerFocusLists(rootRef.current));
  useEffect(() => () => latest.current.onTeardownPurge?.(), []);

  return (
    <div className="subview-card" data-module="archive-box" ref={rootRef}>
      <div className="subview-head">
        <span className="subview-title">归档</span>
        {hasRecords ? (
          <div className="subview-actions">
            <span className={styles.purgeSlot} data-purge-archive="">
              <HoldConfirmation
                variant="danger"
                size="sm"
                label="长按清空归档箱"
                withConfetti={false}
                onConfirm={() => latest.current.onConfirmPurge?.()}
                onFeedbackEnd={() => latest.current.onFeedbackEndPurge?.(rootRef.current)}
              />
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

export { ArchiveBox };
