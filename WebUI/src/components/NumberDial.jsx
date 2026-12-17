import { useEffect, useRef } from 'react';
import { engine } from '../../modules/motion.js';
import { createNumberDial } from '../../modules/number-dial.js';
import styles from './NumberDial.module.css';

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
