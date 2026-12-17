import { useEffect, useLayoutEffect, useRef } from 'react';
import { bindScrollEdgeFade } from '../../modules/view-effects.js';
import { RecordSections } from './recordCard.jsx';
import styles from './Plans.module.css';

function Plans({ sections, exitingIds, onExitSettled, onAction, onFocusChange, onTeardown }) {
  const scrollerRef = useRef(null);
  const teardownRef = useRef(onTeardown);
  teardownRef.current = onTeardown;
  useLayoutEffect(() => { bindScrollEdgeFade(scrollerRef.current); }, []);
  useEffect(() => () => teardownRef.current?.(), []);
  return (
    <div className={`${styles.view} subview-card`} data-module="plans">
      <div className="subview-head"><span className="subview-title" data-view-title="">计划</span></div>
      <div className="ex-list-scroll record-sections" data-scroll="plans" ref={scrollerRef}>
        <RecordSections
          sections={sections}
          context="plans"
          exitingIds={exitingIds}
          onExitSettled={onExitSettled}
          onAction={onAction}
          onFocusChange={onFocusChange}
        />
      </div>
    </div>
  );
}

export { Plans };
