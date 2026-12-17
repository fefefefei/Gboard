import { useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { mountScheduleFields } from '../../modules/alert-switch.js';
import { ICONS, SCHEDULE_FREQUENCIES } from '../../modules/icons.js';
import { engine } from '../../modules/motion.js';
import './AlertSwitch.module.css';

const pullButton = (card, label) => (
  <span className="schedule-slot">
    <button
      type="button"
      className="sym-btn md goo-pull-btn"
      data-schedule-card={card}
      aria-label={label}
      title={label}
      aria-controls="scheduleCard"
      aria-expanded="false"
      // biome-ignore lint/security/noDangerouslySetInnerHtml: 图标字符串来自仓库内 icons.js 单一来源，与生产模板同源注入
      dangerouslySetInnerHTML={{ __html: ICONS.chevronU }}
    />
  </span>
);

const bellButton = id => (
  <button type="button" className="sym-btn md bell-btn schedule-anchor" id={id} aria-label="提醒" title="提醒" aria-pressed="false" />
);

// Alert Switch 切片：底栏骨架由 React 承载；模式行交叉淡化、排期卡 genie 飞行、铃铛
// 碰撞物理与卡片内容（日历/表盘）全部复用生产 mountScheduleFields，运动由共享机制独占。
// 骨架按编辑器打开时的草稿类型渲染一次，类型切换经 syncMode 驱动行交叉，与旧模板一致。
function AlertSwitch({ draft, clearError, setPresentation, controlsRef }) {
  const ref = useRef(null);
  const latest = useRef({});
  latest.current = { clearError, setPresentation };

  useLayoutEffect(() => {
    const controls = mountScheduleFields(ref.current, draft, () => latest.current.clearError?.(), {
      setPresentation: (opacity, inert) => latest.current.setPresentation?.(opacity, inert),
      engine
    });
    if (controlsRef) controlsRef.current = controls;
    return () => {
      if (controlsRef) controlsRef.current = null;
      controls.dispose();
    };
  }, [draft, controlsRef]);

  return (
    <div ref={ref} className="subview-foot editor-foot" data-module="alert-switch" data-exp-alert-switch="">
      <div className="schedule-card-layer" id="scheduleCardLayer">
        <div className="schedule-card" id="scheduleCard" role="dialog" aria-label="排期设置" hidden />
      </div>
      <div className="schedule-modes">
        <div className="schedule-row" data-schedule-mode="once">
          <svg className="goo-fluid" aria-hidden="true" />
          <div className="schedule-side">
            <button type="button" className="sym-btn md schedule-anchor" id="scheduleCalendar" aria-label="排期" title="排期" aria-pressed="false">
              <svg viewBox="0 0 32 32" aria-hidden="true">
                <g transform="translate(4 4)">
                  <path data-calendar-line d="M3 10h18" />
                  <path d="M8 2v4m8-4v4" />
                  <g transform="translate(12 13)">
                    <path data-calendar-outline="" />
                    <path data-calendar-edge="" pathLength="100" d="M9 5.25V7C9 8.104 8.104 9 7 9H-7C-8.104 9-9 8.104-9 7V5.25" />
                  </g>
                </g>
              </svg>
            </button>
            {pullButton('due', '设置日期与时刻')}
          </div>
          <div className="schedule-side end">
            {pullButton('reminder', '设置提醒时间')}
            {bellButton('btnNotifyOnce')}
          </div>
        </div>
        <div className="schedule-row" data-schedule-mode="recurring">
          <svg className="goo-fluid" aria-hidden="true" />
          <div className="schedule-side schedule-primary">
            {draft.snapshot().type !== 'instance' ? (
              <>
                <button type="button" className="seg-pills editor-intent schedule-frequency schedule-anchor" role="switch" aria-label="每周循环" aria-checked="false" data-elastic-seg="">
                  {Object.entries(SCHEDULE_FREQUENCIES).map(([key, { icon }]) => (
                    <span
                      key={key}
                      className="seg-pill"
                      data-switch-opt={key}
                      aria-hidden="true"
                      // biome-ignore lint/security/noDangerouslySetInnerHtml: 图标字符串来自仓库内 icons.js 单一来源，与生产模板同源注入
                      dangerouslySetInnerHTML={{ __html: icon }}
                    />
                  ))}
                </button>
                {pullButton('weekdays', '设置每周触发日')}
              </>
            ) : null}
          </div>
          <div className="schedule-side end">
            {pullButton('recurringReminder', '设置提醒时刻')}
            {bellButton('btnNotifyRecurring')}
          </div>
        </div>
      </div>
    </div>
  );
}

// 迁移期挂载桥（#119 收口）：legacy 渲染点临时挂 React 根；flushSync 保证生产
// mountScheduleFields 在桥返回前完成绑定。syncMode/reveal/motion 转发生产公开返回值。
// 结构化替身宿主（直测）没有 React 渲染面：非真实元素返回无操作桥，与 Tag 槽位守卫同类。
function mountAlertSwitchSlot(slot, initialProps = {}) {
  if (!slot || slot.nodeType !== 1) {
    return {
      syncMode() {},
      reveal() { return null; },
      motion: () => ({ card: null, mode: null }),
      dispose() {}
    };
  }
  const root = createRoot(slot);
  const controlsRef = { current: null };
  const render = () => flushSync(() => {
    root.render(<AlertSwitch draft={initialProps.draft} clearError={initialProps.clearError} setPresentation={initialProps.setPresentation} controlsRef={controlsRef} />);
  });
  render();
  const controls = () => controlsRef.current ?? {
    syncMode() {},
    reveal() { return null; },
    motion: () => ({ card: null, mode: null })
  };
  return {
    syncMode() { controls().syncMode(); },
    reveal(field) { return controls().reveal(field); },
    motion: () => controls().motion(),
    dispose() {
      root.unmount();
      slot.textContent = '';
    }
  };
}

export { AlertSwitch, mountAlertSwitchSlot };
