import { getTag } from '../../modules/tag.js';
import { isOverdue } from '../../modules/calendar.js';
import { recordStateIcons, renderFocusActionsHtml, renderRecordSecondHtml } from '../../modules/record-components.js';
import { Tag } from './Tag.jsx';

const stateIcon = icon => (
  // biome-ignore lint/a11y/useAriaPropsSupportedByRole: 与生产模板同形（span 状态图标 + aria-label），无障碍投影不在切片内变更
  <span
    key={icon.label}
    className="card-state-icon"
    aria-label={icon.label}
    // biome-ignore lint/security/noDangerouslySetInnerHtml: 图标字符串来自仓库内 icons.js 单一来源，与生产模板同源注入
    dangerouslySetInnerHTML={{ __html: icon.icon }}
  />
);

// 记录卡片切片：卡片容器与头部由 React 承载，徽章复用生产 Tag；时刻行与动作区的内容
// 语义（转义时刻、Markdown 摘要、Hold 槽位）取自 record-components 的唯一定义，两套
// 渲染共享同一来源。卡片运动与写入契约仍由生产 focusDeck / Write Contract 编排。
function RecordCard({ record, context = 'overview' }) {
  const isRule = Boolean(record.schedule);
  const second = renderRecordSecondHtml(record, context);
  const icons = recordStateIcons(record);
  const classes = [
    'ex-card',
    record.completedAt ? 'completed-card' : '',
    !isRule && isOverdue(record) ? 'overdue' : ''
  ].filter(Boolean).join(' ');
  return (
    <div className={classes} data-card-id={`${isRule ? 'rule:' : ''}${record.id}`} data-module="focus-card">
      <div className="ex-head">
        <div className="card-title-row">
          <Tag tag={getTag(record.tagId)} className="tag-badge card-lead-badge" />
          <span className="card-title">{record.title}</span>
          {icons.length ? (
            <span className="card-state-icons">{icons.map(stateIcon)}</span>
          ) : null}
        </div>
        {second ? (
          <div
            className="card-time tabular"
            // biome-ignore lint/security/noDangerouslySetInnerHtml: 时刻行内容来自 record-components 唯一定义（转义时刻 + Markdown 摘要），与 legacy 模板同源注入
            dangerouslySetInnerHTML={{ __html: second }}
          />
        ) : null}
      </div>
      <div
        className="ex-more"
      >
        <div
          className="ex-actions"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: 动作区含 Hold 槽位与图标，来自 record-components 唯一定义，与 legacy 模板同源注入
          dangerouslySetInnerHTML={{ __html: renderFocusActionsHtml(record, isRule, context) }}
        />
      </div>
    </div>
  );
}

// 列表区块为空时不渲染区块元素，与 legacy renderRecordSection 一致。
function RecordSection({ listKey, label, records, context }) {
  if (!records.length) return null;
  return (
    <section className="record-section">
      <h3>{label}</h3>
      <div className="ex-list" data-list={listKey}>
        {records.map(record => <RecordCard key={record.id} record={record} context={context} />)}
      </div>
    </section>
  );
}

export { RecordCard, RecordSection };
