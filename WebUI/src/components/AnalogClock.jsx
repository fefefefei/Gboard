import { useEffect, useRef } from 'react';
import { mountAnalogClock } from '../../modules/analog-clock.js';
import { engine } from '../../modules/motion.js';
import { createNumberDial } from '../../modules/number-dial.js';
import styles from './AnalogClock.module.css';

const TICKS = Array.from({ length: 12 }, (_, index) => index * 30);

// Analog Clock 切片：表盘骨架由 React 承载，指针角度、全天↔时刻读数滑动与拖拽步进
// 状态机完全复用生产 mountAnalogClock；clock 核心由业务层创建并经 onChange 回写真源，
// dial 未提供时按生产同款 createNumberDial 自建并随挂载释放。
function AnalogClock({ clock, dial = null, allowAllDay = true }) {
  const ref = useRef(null);

  useEffect(() => {
    const dialCore = dial ?? createNumberDial(ref.current, { engine });
    const controls = mountAnalogClock(ref.current, clock, dialCore, { engine });
    return () => {
      controls.dispose();
      if (!dial) dialCore.dispose();
    };
  }, [clock, dial]);

  return (
    <div ref={ref} className={`${styles.cardScope} analog-clock`} data-module="analog-clock" data-exp-clock="">
      <button
        type="button"
        className="analog-face"
        aria-label={allowAllDay ? '切换全天与时刻' : '调整时刻'}
        aria-pressed={allowAllDay ? 'false' : undefined}
      >
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle className="analog-dial" cx="50" cy="50" r="50" />
          {TICKS.map(angle => (
            <line key={angle} className="analog-tick" x1="50" y1="8" x2="50" y2="12" transform={`rotate(${angle} 50 50)`} />
          ))}
          <line className="analog-hand hour" x1="50" y1="50" x2="50" y2="27" />
          <line className="analog-hand minute" x1="50" y1="50" x2="50" y2="16" />
          <circle className="analog-center" cx="50" cy="50" r="2.3" />
        </svg>
      </button>
      <div className="analog-readout tabular">
        <button type="button" data-clock-part="hour" aria-label="小时" />
        <span>:</span>
        <button type="button" data-clock-part="minute" aria-label="分钟" />
      </div>
    </div>
  );
}

export { AnalogClock };
