import { escapeHtml } from './event-note.js';
import { mountElasticSegmented } from './view-effects.js';
import { TOKENS, engine } from './motion.js';

// 互斥选择与二态开关共用的选择状态机：重复与未知目标幂等，外部真源同步静默。
function createSegmentedCore({ options, selected, onSelect, disabled = false } = {}) {
  const keys = new Set(options);
  let current = keys.has(selected) ? selected : null;
  let enabled = !disabled;
  let dead = false;
  return {
    select(key) {
      if (dead || !enabled || !keys.has(key) || key === current) return;
      current = key;
      onSelect?.(current);
    },
    setSelected(key) {
      if (dead || !keys.has(key) || key === current) return;
      current = key;
    },
    setEnabled(on) {
      if (dead) return;
      enabled = Boolean(on);
    },
    destroy() {
      if (dead) return;
      dead = true;
      onSelect = null;
    },
    get selected() { return current; },
    get enabled() { return enabled; },
    get released() { return dead; }
  };
}

const optionKeyOf = el => el.dataset.switchOpt ?? el.dataset.value;

// 互斥选择组（role="group"）：DOM .on 类是外部可写投影（native 同步直改），点击先对账再决策。
function mountSegmented(groupEl, { onSelect, autoDispose = true, engine: motion = engine } = {}) {
  if (!groupEl) return null;
  const options = [...groupEl.querySelectorAll('.seg-pill')];
  const selectedKey = () => optionKeyOf(options.find(el => el.classList.contains('on')));
  const elastic = mountElasticSegmented(groupEl, { autoDispose, engine: motion });
  const core = createSegmentedCore({
    options: options.map(optionKeyOf),
    selected: selectedKey(),
    onSelect: key => {
      options.forEach(el => {
        const on = optionKeyOf(el) === key;
        el.classList.toggle('on', on);
        el.setAttribute('aria-pressed', String(on));
      });
      elastic?.sync(false);
      onSelect?.(key, options.find(el => optionKeyOf(el) === key));
    }
  });
  const onClick = e => {
    const option = e.target?.closest?.('.seg-pill');
    if (!option || option.disabled) return;
    core.setSelected(selectedKey());
    core.select(optionKeyOf(option));
  };
  groupEl.addEventListener('click', onClick);
  return {
    core,
    elastic,
    sync(immediate = false) {
      options.forEach(el => el.setAttribute('aria-pressed', String(el.classList.contains('on'))));
      elastic?.sync(immediate);
    },
    dispose() {
      groupEl.removeEventListener('click', onClick);
      elastic?.dispose();
    }
  };
}

function renderToggleSwitchHtml(config, { cls = '', label = '', attrs = '' } = {}) {
  return `
    <button type="button" class="seg-pills editor-intent ${cls}" role="switch" aria-label="${escapeHtml(label)}" data-elastic-seg ${attrs}>
      ${Object.entries(config).map(([key, { icon = '' }]) => `<span class="seg-pill" data-switch-opt="${key}" aria-hidden="true">${icon}</span>`).join('')}
    </button>
  `;
}

// 二态开关（role="switch"）：getValue 是逻辑真源，getVisual 是视觉投影（可与逻辑分离）；
// 任意点击切换到另一状态，重复同步相同状态不重播。
function mountToggleSwitch(switchEl, config, getValue, onToggle, { getVisual = getValue, autoElastic = true, autoDispose = true, engine: motion = engine } = {}) {
  if (!switchEl) return null;
  const keys = Object.keys(config);
  const [firstKey, secondKey] = keys;
  const options = [...switchEl.querySelectorAll('.seg-pill')];
  const core = createSegmentedCore({ options: keys, selected: getValue(), onSelect: onToggle });
  function sync() {
    const current = getValue();
    const visual = getVisual();
    core.setSelected(current);
    switchEl.setAttribute('aria-checked', String(current === secondKey));
    switchEl.title = config[current].label;
    options.forEach(option => option.classList.toggle('on', option.dataset.switchOpt === visual));
  }
  sync();
  const elastic = mountElasticSegmented(switchEl, { autoDispose, trail: TOKENS.selectOpen, engine: motion });
  const onClick = () => {
    core.select(getValue() === firstKey ? secondKey : firstKey);
    sync();
    if (autoElastic) elastic?.sync(false);
  };
  switchEl.addEventListener('click', onClick);
  return {
    core,
    elastic,
    sync,
    dispose() {
      switchEl.removeEventListener('click', onClick);
      elastic?.dispose();
    },
    isAt: index => elastic?.isAt(index) || false,
    syncElastic(immediate = true) {
      sync();
      elastic?.sync(immediate);
    }
  };
}

export { createSegmentedCore, mountSegmented, renderToggleSwitchHtml, mountToggleSwitch };
