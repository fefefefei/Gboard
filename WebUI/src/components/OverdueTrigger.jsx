import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ICONS } from '../../modules/icons.js';
import styles from './OverdueTrigger.module.css';

// Overdue Trigger 切片：条件显隐、逾期角标与按下态投影为 props；点击与 Escape 的
// 视角切换语义留在组合根，组合根经桥 button 绑定原生监听（与旧骨架接线一致）。
function OverdueTrigger({ count = 0, active = false, visible = false }) {
  return (
    <div
      id="overdueTriggerWrap"
      className={`overdue-trigger-wrap${visible ? '' : ' hidden'}`}
      data-module="overdue-trigger"
    >
      <button
        type="button"
        className={`overdue-trigger-btn${active ? ' active' : ''}`}
        id="btnOverdueToggle"
        aria-label="逾期"
        aria-pressed={active}
        disabled={!visible}
      >
        <span
          aria-hidden="true"
          className={styles.icon}
          // biome-ignore lint/security/noDangerouslySetInnerHtml: 图标字符串来自仓库内 icons.js 单一来源，与生产模板同源注入
          dangerouslySetInnerHTML={{ __html: ICONS.overdue }}
        />
        <span className="overdue-badge-num tabular">{count}</span>
      </button>
    </div>
  );
}

// 迁移期挂载桥（#119 收口）：desktop-board 经 connect 注入的桥做状态投影；flushSync
// 保证 refreshCalendar 一秒一拍的同步立即呈现，button 引用供组合根绑原生监听。
function mountOverdueTriggerSlot(slot, initialProps = {}) {
  const root = createRoot(slot);
  let props = { ...initialProps };
  const render = () => flushSync(() => {
    root.render(<OverdueTrigger {...props} />);
  });
  render();
  return {
    sync(next) {
      props = { ...props, ...next };
      render();
    },
    get button() {
      return slot.querySelector('#btnOverdueToggle');
    },
    dispose() {
      root.unmount();
      slot.textContent = '';
    }
  };
}

export { OverdueTrigger, mountOverdueTriggerSlot };
