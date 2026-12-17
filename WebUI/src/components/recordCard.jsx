import { getTag } from '../../modules/tag.js';
import { isOverdue } from '../../modules/calendar.js';
import { recordStateIcons, recordSecond } from '../../modules/record-components.js';
import { ICONS } from '../../modules/icons.js';
import { HoldConfirmation } from './HoldConfirmation.jsx';
import { Tag } from './Tag.jsx';

// 状态图标（循环/定时/通知）：与生产模板同形（span + aria-label），无障碍投影不在切片内变更。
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

// 卡片头部：徽章（生产 Tag）+ 标题 + 状态图标 + 时刻行；时刻与备注摘要来自记录领域层。
// headProps 供 Focus Card 切片注入聚焦交互（aria-expanded 与卡头点击），默认不注入。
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

function IconButton({ icon, ...props }) {
  return (
    <button type="button" className="sym-btn lg" {...props}>
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: 图标来自仓库内 icons.js 单一来源 */}
      <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: icon }} />
    </button>
  );
}

function HoldAction({ attr, variant, label }) {
  return (
    <span {...{ [attr]: '' }} style={{ display: 'contents' }}>
      <HoldConfirmation variant={variant} size="lg" label={label} />
    </span>
  );
}

function CardActions({ record, isRule, context }) {
  if (context === 'archive') {
    return (
      <>
        <IconButton icon={ICONS.undo} data-restore-record="" aria-label="恢复" />
        <HoldAction attr="data-purge-record" variant="danger" label="长按彻底删除" />
      </>
    );
  }
  if (record.status === 'completed') {
    return <IconButton icon={ICONS.undo} data-restore-record="" aria-label="撤销完成" />;
  }
  return (
    <>
      {context !== 'plans' ? <HoldAction attr="data-hold-complete" variant="complete" label="完成打卡" /> : null}
      <HoldAction
        attr="data-hold-archive"
        variant="archive"
        label={isRule ? '停用循环计划' : record.ruleId ? '跳过这一次' : '归档'}
      />
      <IconButton icon={ICONS.edit} data-edit-event="" aria-label="编辑" />
    </>
  );
}

// 记录卡片：结构、图章、状态图标与动作均由 React 直接渲染，focusDeck 只负责运动与写入绑定。
function RecordCard({ record, context = 'overview' }) {
  const isRule = Boolean(record.schedule);
  const classes = [
    'ex-card',
    record.completedAt ? 'completed-card' : '',
    !isRule && isOverdue(record) ? 'overdue' : ''
  ].filter(Boolean).join(' ');
  return (
    <div className={classes} data-card-id={`${isRule ? 'rule:' : ''}${record.id}`} data-module="focus-card">
      <RecordCardHead record={record} context={context} />
      <div className="ex-more">
        <div className="ex-actions">
          <CardActions record={record} isRule={isRule} context={context} />
        </div>
      </div>
    </div>
  );
}

// 列表区块为空时不渲染区块元素。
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

export { RecordCard, RecordCardHead, RecordSection };
