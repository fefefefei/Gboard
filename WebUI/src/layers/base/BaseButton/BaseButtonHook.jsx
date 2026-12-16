import { useEffect, useRef } from 'react';
import { mountButton } from '../../../../modules/button.js';
import { CheckIcon } from '../../../shared/checkIcon.jsx';
import styles from './BaseButton.module.css';

const variantClass = { default: '', primary: styles.primary, danger: styles.danger };

// 薄 Hook 实现：不复制按钮状态机，直接复用生产 mountButton（内部使用 createButtonCore +
// 共享 engine.acquire），每帧经节点引用写入 --button-scale，React 只在挂载与属性变化时渲染。
function BaseButtonHook({ label = '基础按钮', variant = 'default', disabled = false, icon = <CheckIcon />, onActivate }) {
  const ref = useRef(null);
  const mountRef = useRef(null);
  const onActivateRef = useRef(onActivate);
  onActivateRef.current = onActivate;

  useEffect(() => {
    const mount = mountButton(ref.current, { onActivate: () => onActivateRef.current?.() });
    mountRef.current = mount;
    return () => {
      mountRef.current = null;
      mount.dispose();
    };
  }, []);

  useEffect(() => {
    mountRef.current?.setEnabled(!disabled);
  }, [disabled]);

  const className = `${styles.button}${variantClass[variant] ? ` ${variantClass[variant]}` : ''}`;
  return (
    <button
      ref={ref}
      type="button"
      className={className}
      aria-label={label}
      disabled={disabled}
      data-exp-button="hook"
    >
      {icon}
    </button>
  );
}

export { BaseButtonHook };
