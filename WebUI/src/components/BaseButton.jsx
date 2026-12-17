import { useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { mountButton } from '../../modules/button.js';
import { CheckIcon } from './checkIcon.jsx';
import styles from './BaseButton.module.css';

const variantClass = { default: '', primary: styles.primary, danger: styles.danger };
const sizeClass = { default: '', sm: styles.sm, md: styles.md, lg: styles.lg };

// 复用生产 mountButton 的状态机与共享弹簧句柄，每帧经节点引用写入 --button-scale，运动期间零重渲染。
function BaseButton({
  label = '基础按钮',
  variant = 'default',
  size = 'default',
  type = 'button',
  form,
  id,
  disabled = false,
  busy = false,
  icon = <CheckIcon />,
  className = '',
  buttonRef,
  onActivate
}) {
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

  const variantName = variantClass[variant] ? ` ${variantClass[variant]}` : '';
  const sizeName = sizeClass[size] ? ` ${sizeClass[size]}` : '';
  const extraName = className ? ` ${className}` : '';
  return (
    <button
      ref={node => {
        ref.current = node;
        if (buttonRef) buttonRef.current = node;
      }}
      type={type}
      form={form}
      id={id}
      className={`${styles.button}${variantName}${sizeName}${extraName}`}
      aria-label={label}
      aria-busy={busy || undefined}
      disabled={disabled}
      data-exp-button=""
    >
      {icon}
    </button>
  );
}

// 迁移期挂载桥（#119 收口）：legacy 渲染点临时挂 React 根；setEnabled/setBusy 投影为 props。
// flushSync 保证 legacy 调用方（innerHTML 模板之后的立即查询）看到已提交的 DOM。
function mountBaseButtonSlot(slot, initialProps = {}) {
  const root = createRoot(slot);
  let props = { ...initialProps };
  const render = () => flushSync(() => root.render(<BaseButton {...props} />));
  render();
  return {
    setEnabled(on) {
      props = { ...props, disabled: !on };
      render();
    },
    setBusy(on) {
      props = { ...props, busy: Boolean(on) };
      render();
    },
    dispose() {
      root.unmount();
      slot.textContent = '';
    }
  };
}

export { BaseButton, mountBaseButtonSlot };
