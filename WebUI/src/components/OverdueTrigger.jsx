import { ICONS } from '../../modules/icons.js';
import styles from './OverdueTrigger.module.css';

function OverdueTrigger({ count = 0, active = false, visible = false, onClick }) {
  return (
    <div
      id="overdueTriggerWrap"
      className={`overdue-trigger-wrap${visible ? '' : ' hidden'}`}
      data-module="overdue-trigger"
      data-visible={visible ? 'true' : 'false'}
    >
      <button
        type="button"
        className={`overdue-trigger-btn${active ? ' active' : ''}`}
        id="btnOverdueToggle"
        aria-label="逾期"
        aria-pressed={active}
        disabled={!visible}
        onClick={onClick}
      >
        <span
          aria-hidden="true"
          className={styles.icon}
          // biome-ignore lint/security/noDangerouslySetInnerHtml: 图标字符串来自仓库内 icons.js 单一来源，与生产模板同源注入
          dangerouslySetInnerHTML={{ __html: ICONS.overdue }}
        />
        <span className="overdue-badge-num tabular" data-overdue-count="">{count}</span>
      </button>
    </div>
  );
}

export { OverdueTrigger };
