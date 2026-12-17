import { useEffect, useLayoutEffect, useRef } from 'react';
import { bindScrollEdgeFade } from '../../modules/view-effects.js';
import { HoldConfirmation } from './HoldConfirmation.jsx';
import { RecordSections } from './recordCard.jsx';
import styles from './ArchiveBox.module.css';

const EMPTY = [];

// Archive Box 切片：分区骨架与卡片复用 Focus Card，整箱清理由生产 Hold Confirmation 承载。
function ArchiveBox({
  sections,
  exitingIds = EMPTY,
  onExitSettled,
  onAction,
  onFocusChange,
  onConfirmPurge,
  onFeedbackEndPurge,
  onTeardownPurge,
  onTeardown
}) {
  const scrollerRef = useRef(null);
  const latest = useRef({});
  latest.current = { onConfirmPurge, onFeedbackEndPurge, onTeardownPurge, onTeardown };
  const hasRecords = sections.some(section => section.records.length > 0);

  useLayoutEffect(() => { bindScrollEdgeFade(scrollerRef.current); }, []);
  useEffect(() => () => {
    latest.current.onTeardownPurge?.();
    latest.current.onTeardown?.();
  }, []);

  return (
    <div className="subview-card" data-module="archive-box">
      <div className="subview-head">
        <span className="subview-title" data-view-title="">归档</span>
        {hasRecords ? (
          <div className="subview-actions">
            <span className={styles.purgeSlot} data-purge-archive="">
              <HoldConfirmation
                variant="danger"
                size="sm"
                label="长按清空归档箱"
                withConfetti={false}
                onConfirm={() => latest.current.onConfirmPurge?.()}
                onFeedbackEnd={() => latest.current.onFeedbackEndPurge?.()}
              />
            </span>
          </div>
        ) : null}
      </div>
      <div className="ex-list-scroll record-sections" data-scroll="archive" ref={scrollerRef}>
        <RecordSections
          sections={sections}
          context="archive"
          exitingIds={exitingIds}
          onExitSettled={onExitSettled}
          onAction={onAction}
          onFocusChange={onFocusChange}
        />
      </div>
    </div>
  );
}

export { ArchiveBox };
