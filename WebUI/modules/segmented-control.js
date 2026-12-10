import { escapeHtml } from './event-note.js';
import { mountElasticSegmented } from './view-effects.js';
import { TOKENS } from './motion.js';

function renderToggleSwitchHtml(config, { cls = '', label = '', attrs = '' } = {}) {
  return `
    <button type="button" class="seg-pills editor-intent ${cls}" role="switch" aria-label="${escapeHtml(label)}" data-elastic-seg ${attrs}>
      ${Object.entries(config).map(([key, { icon = '' }]) => `<span class="seg-pill" data-switch-opt="${key}" aria-hidden="true">${icon}</span>`).join('')}
    </button>
  `;
}

function mountToggleSwitch(switchEl, config, getValue, onToggle, { getVisual = getValue, autoElastic = true, autoDispose = true } = {}) {
  if (!switchEl) return null;
  const [firstKey, secondKey] = Object.keys(config);
  const options = [...switchEl.querySelectorAll('.seg-pill')];
  function sync() {
    const current = getValue();
    const visual = getVisual();
    switchEl.setAttribute('aria-checked', String(current === secondKey));
    switchEl.title = config[current].label;
    options.forEach(option => option.classList.toggle('on', option.dataset.switchOpt === visual));
  }
  sync();
  const elastic = mountElasticSegmented(switchEl, { autoClick: false, autoDispose, trail: TOKENS.selectOpen });
  switchEl.addEventListener('click', () => {
    const next = getValue() === firstKey ? secondKey : firstKey;
    onToggle(next);
    sync();
    if (autoElastic) elastic?.sync();
  });
  return {
    sync,
    dispose: () => elastic?.dispose(),
    isAt: index => elastic?.isAt(index) || false,
    syncElastic(immediate = true) {
      sync();
      elastic?.sync(immediate);
    }
  };
}

export { renderToggleSwitchHtml, mountToggleSwitch };
