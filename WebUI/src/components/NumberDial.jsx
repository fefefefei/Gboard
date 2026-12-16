import { useEffect, useRef } from 'react';
import { engine } from '../../modules/motion.js';
import { createNumberDial } from '../../modules/number-dial.js';
import styles from './NumberDial.module.css';

// 复用生产 createNumberDial 的展开/滚轮/步进状态机与共享弹簧句柄；React 只拥有触发按钮，
// aria-expanded 与 film 由生产模块直写。option/onStep 经 ref 取最新闭包，业务边界由回调钳制。
function NumberDial({ label = '拨盘', option = () => '', onStep, onOpen, pointerMove = true, children }) {
  const scopeRef = useRef(null);
  const ref = useRef(null);
  const latest = useRef({});
  latest.current = { option, onStep, onOpen, pointerMove };

  useEffect(() => {
    const dial = createNumberDial(scopeRef.current, { engine });
    dial.bind(ref.current, {
      option: row => latest.current.option(row),
      step: steps => latest.current.onStep?.(steps),
      onOpen: () => latest.current.onOpen?.(),
      pointerMove: latest.current.pointerMove
    });
    return () => dial.dispose();
  }, []);

  return (
    <span ref={scopeRef} className={styles.scope}>
      <button ref={ref} type="button" className={styles.dial} data-exp-dial="" aria-label={label}>
        {children ?? option(0)}
      </button>
    </span>
  );
}

export { NumberDial };
