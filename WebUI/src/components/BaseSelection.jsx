import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { TOKENS, engine } from '../../modules/motion.js';
import { createSegmentedCore } from '../../modules/segmented-control.js';
import { mountElasticSegmented } from '../../modules/view-effects.js';
import './BaseSelection.module.css';

// 互斥选择组：选择状态机复用生产 createSegmentedCore，弹性指示器复用生产 mountElasticSegmented；
// React 只拥有选项 DOM 与 aria 投影，重复同步相同状态由机制内部幂等。
function BaseSelection({ kind = 'group', label = '', options = [], value, variant = '', onSelect }) {
  const ref = useRef(null);
  const elasticRef = useRef(null);
  const coreRef = useRef(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const currentRef = useRef(value);
  const [current, setCurrent] = useState(value);
  // 弹性机制会重排选项父级，选项序列必须挂载期稳定；变化经挂载桥整体重建。
  const optionsKey = options.map(option => String(option.key)).join('\u0000');

  // biome-ignore lint/correctness/useExhaustiveDependencies: 选项序列稳定后机制挂载一次；value 的外部对账走专用 effect
  useEffect(() => {
    const groupEl = ref.current;
    const core = createSegmentedCore({ options: options.map(option => option.key), selected: value });
    coreRef.current = core;
    const trail = kind === 'switch' ? TOKENS.selectOpen : TOKENS.dockTrail;
    const elastic = mountElasticSegmented(groupEl, { trail, engine });
    elasticRef.current = elastic;
    return () => {
      elastic?.dispose();
      coreRef.current = null;
      elasticRef.current = null;
      // 弹性机制把选项移入轨道结构；卸载前放回原父级，React 卸载与重建才能按原结构移除节点
      for (const pill of [...groupEl.querySelectorAll('.seg-pill')]) groupEl.appendChild(pill);
      groupEl.querySelector('.seg-pills-track')?.remove();
      groupEl.classList.remove('elastic-mounted');
      delete groupEl.dataset.elasticMounted;
    };
  }, [optionsKey]);

  useEffect(() => {
    coreRef.current?.setSelected(value);
    currentRef.current = value;
    setCurrent(value);
    elasticRef.current?.sync(false);
  }, [value]);

  // 最新选择立即接受为目标：aria/选中类同步直写（乐观回显与 legacy 一致），
  // React 状态随后对齐同一真源；业务回调恰一次，快速反向以真源引用即时可读。
  const choose = key => {
    const core = coreRef.current;
    const groupEl = ref.current;
    if (!core || !groupEl || key === currentRef.current) return;
    core.select(key);
    if (core.selected !== key) return;
    currentRef.current = key;
    const isSwitch = groupEl.getAttribute('role') === 'switch';
    if (isSwitch) {
      const secondKey = options[1]?.key;
      const active = options.find(option => option.key === key) ?? options[0];
      groupEl.setAttribute('aria-checked', String(key === secondKey));
      groupEl.title = active?.label ?? '';
      groupEl.dataset.switchValue = key ?? '';
    } else {
      groupEl.dataset.selectionValue = key ?? '';
    }
    for (const pill of groupEl.querySelectorAll('.seg-pill')) {
      // dataset 读出的键恒为字符串：与数字/布尔键回显必须经同一字符串投影对账
      const on = String(pill.dataset.value ?? pill.dataset.switchOpt) === String(key);
      pill.classList.toggle('on', on);
      if (!isSwitch) pill.setAttribute('aria-pressed', String(on));
    }
    setCurrent(key);
    elasticRef.current?.sync(false);
    onSelectRef.current?.(key);
  };

  if (kind === 'switch') {
    const [firstKey, secondKey] = options.map(option => option.key);
    const active = options.find(option => option.key === current) ?? options[0];
    return (
      <button
        ref={ref}
        type="button"
        role="switch"
        className={`seg-pills editor-intent${variant ? ` ${variant}` : ''}`}
        aria-label={label}
        aria-checked={current === secondKey}
        title={active?.label ?? ''}
        data-exp-selection=""
        data-switch-value={current ?? ''}
        onClick={() => choose(currentRef.current === firstKey ? secondKey : firstKey)}
      >
        {options.map(option => (
          <span
            key={option.key}
            className={`seg-pill${option.key === current ? ' on' : ''}`}
            data-switch-opt={option.key}
            aria-hidden="true"
          >
            {typeof option.icon === 'string' ? (
              // biome-ignore lint/security/noDangerouslySetInnerHtml: 图标字符串来自仓库内 icons.js 单一来源，与生产模板同源注入
              <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: option.icon }} />
            ) : option.icon}
          </span>
        ))}
      </button>
    );
  }

  return (
    <div
      ref={ref}
      role="group"
      className={`seg-pills${variant ? ` ${variant}` : ''}`}
      aria-label={label}
      data-exp-selection=""
      data-selection-value={current ?? ''}
    >
      {options.map(option => (
        <button
          key={option.key}
          type="button"
          className={`seg-pill${option.key === current ? ' on' : ''}`}
          data-value={option.key}
          aria-pressed={option.key === current}
          onClick={() => choose(option.key)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

// 迁移期挂载桥（#119 收口）：legacy 渲染点临时挂 React 根；sync 投影外部真源变化。
// flushSync 保证 legacy 调用方（innerHTML 模板之后的场景点击、立即查询）看到已提交的 DOM。
function mountBaseSelectionSlot(slot, initialProps = {}) {
  const root = createRoot(slot);
  let props = { ...initialProps };
  const render = () => flushSync(() => root.render(<BaseSelection {...props} />));
  render();
  return {
    sync(value) {
      props = { ...props, value };
      render();
    },
    dispose() {
      root.unmount();
      slot.textContent = '';
    }
  };
}

export { BaseSelection, mountBaseSelectionSlot };
