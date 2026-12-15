(() => {
  const { catalog, backdropCatalog, parseColor, formatColor, formatTint, exportPalette } = window.PaletteValues;
  const native = window.webkit?.messageHandlers?.GboardPalette;
  let sequence = 0;
  const pending = new Map();
  let state;
  let defaults;
  const glassDefaultsByTheme = {};
  const backdropDefaultsByTheme = {};
  let operation = Promise.resolve();
  let generation = 0;
  const names = catalog.map(item => item.name);
  const clone = value => JSON.parse(JSON.stringify(value));
  const message = text => { document.getElementById('message').textContent = text; };
  window.__paletteReply = reply => {
    const callback = pending.get(reply.id);
    if (!callback) return;
    pending.delete(reply.id);
    if (reply.ok) callback.resolve(reply);
    else callback.reject(new Error(reply.error || '操作失败'));
  };
  function request(command, payload = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      pending.set(id, { resolve, reject });
      native.postMessage({ id, command, ...payload });
    });
  }
  function enqueue(action) {
    operation = operation.then(action).catch(error => message(error.message));
    return operation;
  }
  async function read() {
    const current = ++generation;
    const response = await request('read', { names });
    if (current !== generation) return;
    state = { theme: response.theme, tokens: response.tokens, glass: response.glass, backdrop: response.backdrop, preview: response.preview };
    defaults ||= clone(state.tokens);
    glassDefaultsByTheme[state.theme] ||= clone(state.glass);
    backdropDefaultsByTheme[state.theme] ||= clone(state.backdrop);
    render();
  }
  window.__paletteEvent = event => {
    if (event.type === 'themeChanged') { generation++; enqueue(read); }
    if (event.type === 'opened') {
      if (state) { state.preview = event.preview; render(); }
      else enqueue(read);
    }
  };
  function addRow(group, label, name, value, baseline, onChange) {
    const row = document.createElement('div');
    row.className = 'row';
    row.dataset.name = name;
    row.innerHTML = '<div class="row-heading"><span class="row-label"></span><span class="row-name"></span></div><div class="controls"><input type="color"><input type="range" min="0" max="1" step="0.01"><input type="text" spellcheck="false"></div>';
    row.querySelector('.row-label').textContent = label;
    row.querySelector('.row-name').textContent = name;
    row.classList.toggle('changed', value !== baseline);
    const color = row.querySelector('[type=color]');
    const alpha = row.querySelector('[type=range]');
    const text = row.querySelector('[type=text]');
    const isTint = name === 'glass.tint';
    const colorValue = isTint ? value.split(' @ ')[0] : value;
    const parsed = parseColor(colorValue);
    color.value = formatColor({ ...parsed, a: 1 });
    alpha.value = isTint ? value.split(' @ ')[1] : parsed.a;
    text.value = value;
    const update = value => {
      const nextColor = parseColor(isTint ? value.split(' @ ')[0] : value);
      color.value = formatColor({ ...nextColor, a: 1 });
      alpha.value = isTint ? value.split(' @ ')[1] : nextColor.a;
      text.value = value;
      row.classList.toggle('changed', value !== baseline);
      onChange(value);
    };
    const applyControls = () => {
      const next = parseColor(color.value);
      next.a = Number(alpha.value);
      update(isTint ? `${formatColor({ ...next, a: 1 })} @ ${next.a.toFixed(2)}` : formatColor(next));
    };
    color.addEventListener('input', applyControls);
    alpha.addEventListener('input', applyControls);
    const applyText = () => {
      const value = text.value.trim();
      if (isTint) {
        const match = /^(#[\da-f]{6})\s*@\s*(0(?:\.\d+)?|1(?:\.0+)?)$/i.exec(value);
        if (match) return update(`${match[1].toUpperCase()} @ ${Number(match[2]).toFixed(2)}`);
      } else if (parseColor(value)) return update(formatColor(parseColor(value)));
      text.value = isTint ? formatTint(state.glass.tint) : formatColor(parseColor(state.tokens[name]));
      message('请输入有效颜色');
    };
    text.addEventListener('change', applyText);
    text.addEventListener('keydown', event => { if (event.key === 'Enter') text.blur(); });
    group.appendChild(row);
  }
  function addNumberRow(group, item, value, baseline, onChange) {
    const row = document.createElement('div');
    row.className = 'row';
    row.dataset.name = item.name;
    row.innerHTML = '<div class="row-heading"><span class="row-label"></span><span class="row-name"></span></div><div class="controls-number"><input type="range"><input type="text" spellcheck="false"></div>';
    row.querySelector('.row-label').textContent = item.label;
    row.querySelector('.row-name').textContent = item.name;
    const range = row.querySelector('[type=range]');
    const text = row.querySelector('[type=text]');
    range.min = String(item.min);
    range.max = String(item.max);
    range.step = String(item.step);
    const fmt = v => Number(v).toFixed(item.digits);
    const baseText = fmt(baseline);
    const sync = v => {
      const formatted = fmt(v);
      range.value = String(v);
      text.value = formatted;
      row.classList.toggle('changed', formatted !== baseText);
    };
    sync(value);
    range.addEventListener('input', () => {
      const next = Number(range.value);
      sync(next);
      onChange(next);
    });
    const applyText = () => {
      const parsed = Number(text.value.trim());
      if (Number.isFinite(parsed) && text.value.trim() !== '' && parsed >= item.min && parsed <= item.max) {
        sync(parsed);
        return onChange(parsed);
      }
      sync(state.backdrop[item.key]);
      message('请输入有效数值');
    };
    text.addEventListener('change', applyText);
    text.addEventListener('keydown', event => { if (event.key === 'Enter') text.blur(); });
    group.appendChild(row);
  }
  function render() {
    const root = document.getElementById('groups');
    root.replaceChildren();
    document.getElementById('theme').textContent = state.theme === 'dark' ? '深色' : '浅色';
    for (const mode of ['front', 'desktop']) document.getElementById(mode).classList.toggle('selected', state.preview === mode);
    document.getElementById('glassClear').classList.toggle('selected', state.glass.style === 'clear');
    document.getElementById('glassRegular').classList.toggle('selected', state.glass.style === 'regular');
    for (const scrim of [0, 1, 2]) document.getElementById(`scrim${scrim}`).classList.toggle('selected', state.glass.scrim === scrim);
    document.getElementById('tintReducedOff').classList.toggle('selected', !state.glass.tintReduced);
    document.getElementById('tintReducedOn').classList.toggle('selected', Boolean(state.glass.tintReduced));
    const glassDefaults = glassDefaultsByTheme[state.theme];
    const backdropDefaults = backdropDefaultsByTheme[state.theme];
    const groups = new Map();
    function group(name) {
      if (!groups.has(name)) {
        const section = document.createElement('section');
        const heading = document.createElement('h2'); heading.textContent = name; section.appendChild(heading);
        root.appendChild(section); groups.set(name, section);
      }
      return groups.get(name);
    }
    for (const item of backdropCatalog) {
      addNumberRow(group('背景滤镜'), item, state.backdrop[item.key], backdropDefaults[item.key], next => {
        state.backdrop[item.key] = next;
        enqueue(() => request('writeBackdrop', { ...state.backdrop }));
      });
    }
    addRow(group('玻璃'), '玻璃着色', 'glass.tint', formatTint(state.glass.tint), formatTint(glassDefaults.tint), value => {
      const [hex, opacity] = value.split(' @ '); const color = parseColor(hex);
      const next = { r: color.r / 255, g: color.g / 255, b: color.b / 255, opacity: Number(opacity) };
      state.glass.tint = next;
      enqueue(() => request('writeGlassTint', { color: { r: next.r, g: next.g, b: next.b }, opacity: next.opacity }));
    });
    for (const item of catalog) {
      addRow(group(item.group), item.label, item.name, formatColor(parseColor(state.tokens[item.name])), formatColor(parseColor(defaults[item.name])), value => {
        state.tokens[item.name] = value;
        enqueue(() => request('writeToken', { name: item.name, value }));
      });
    }
  }
  for (const preview of ['front', 'desktop']) document.getElementById(preview).addEventListener('click', () => {
    if (!state) return;
    state.preview = preview; render(); enqueue(() => request('setPreview', { preview }));
  });
  for (const [id, style] of [['glassClear', 'clear'], ['glassRegular', 'regular']]) {
    document.getElementById(id).addEventListener('click', () => {
      if (!state) return;
      state.glass.style = style; render(); enqueue(() => request('setGlassStyle', { style }));
    });
  }
  for (const scrim of [0, 1, 2]) {
    document.getElementById(`scrim${scrim}`).addEventListener('click', () => {
      if (!state) return;
      state.glass.scrim = scrim; render(); enqueue(() => request('setGlassScrim', { scrim }));
    });
  }
  for (const [id, reduced] of [['tintReducedOff', false], ['tintReducedOn', true]]) {
    document.getElementById(id).addEventListener('click', () => {
      if (!state) return;
      state.glass.tintReduced = reduced; render(); enqueue(() => request('setGlassTintReduced', { reduced }));
    });
  }
  document.getElementById('copy').addEventListener('click', () => enqueue(() => request('copy', {
    text: exportPalette(state.theme, state.tokens, defaults, state.glass, glassDefaultsByTheme[state.theme], state.backdrop, backdropDefaultsByTheme[state.theme])
  })));
  document.getElementById('reset').addEventListener('click', () => enqueue(async () => {
    await request('resetAll');
    state.tokens = clone(defaults);
    state.glass = clone(glassDefaultsByTheme[state.theme]);
    state.backdrop = clone(backdropDefaultsByTheme[state.theme]);
    render();
  }));
  enqueue(read);
})();
