import { useEffect, useRef } from 'react';
import { mountButton } from '../../modules/button.js';
import { CheckIcon } from './checkIcon.jsx';
import styles from './BaseButton.module.css';

const variantClass = { default: '', primary: styles.primary, danger: styles.danger };

// 复用生产 mountButton 的状态机与共享弹簧句柄，每帧经节点引用写入 --button-scale，运动期间零重渲染。
function BaseButton({ label = '基础按钮', variant = 'default', disabled = false, icon = <CheckIcon />, onActivate }) {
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
      data-exp-button=""
    >
      {icon}
    </button>
  );
}

export { BaseButton };
