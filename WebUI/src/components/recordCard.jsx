import { useId, useRef, useState } from 'react';
import { getTag } from '../../modules/tag.js';
import { recordCardId, recordStateIcons, recordSecond } from '../../modules/record-components.js';
import { FocusCard } from './FocusCard.jsx';
import { Tag } from './Tag.jsx';

const stateIcon = icon => (
  <span
    key={icon.label}
    role="img"
    className="card-state-icon"
    aria-label={icon.label}
    // biome-ignore lint/security/noDangerouslySetInnerHtml: 图标字符串来自仓库内 icons.js 单一来源，与生产模板同源注入
    dangerouslySetInnerHTML={{ __html: icon.icon }}
  />
);

function RecordCardHead({ record, context = 'overview', headProps }) {
  const second = recordSecond(record, context);
  const icons = recordStateIcons(record);
  return (
    <div className="ex-head" data-card-head="" {...headProps}>
      <div className="card-title-row">
        <Tag tag={getTag(record.tagId)} className="tag-badge card-lead-badge" />
        <span className="card-title">{record.title}</span>
        {icons.length ? <span className="card-state-icons">{icons.map(stateIcon)}</span> : null}
      </div>
      {second ? (
        <div
          className="card-time tabular"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: 时刻行包含经净化的 Markdown 摘要
          dangerouslySetInnerHTML={{ __html: second }}
        />
      ) : null}
    </div>
  );
}

const EMPTY = [];

function RecordSections({ sections, context = 'overview', exitingIds = EMPTY, onExitSettled, onAction, onFocusChange }) {
  const [focusedId, setFocusedId] = useState(null);
  const baseId = useId();
  const latest = useRef({});
  latest.current = { onFocusChange };
  const handleFocusChange = next => {
    setFocusedId(next);
    latest.current.onFocusChange?.(next);
  };
  return sections.map(section => {
    if (!section.records.length) return null;
    const cards = section.records.map(record => ({ id: recordCardId(record), record, context: section.context ?? context }));
    const sectionExiting = exitingIds.filter(id => cards.some(card => card.id === id));
    const headingId = `${baseId}-${section.key}`;
    return (
      <section className="record-section" key={section.key} aria-labelledby={headingId}>
        <h3 id={headingId}>{section.label}</h3>
        <FocusCard
          listKey={section.key}
          cards={cards}
          exitingIds={sectionExiting}
          onExitSettled={onExitSettled}
          onAction={onAction}
          focusedId={focusedId}
          onFocusChange={handleFocusChange}
        />
      </section>
    );
  });
}

export { RecordCardHead, RecordSections };
