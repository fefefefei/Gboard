(() => {
  const { catalog, parseColor, formatColor, formatVeil, exportPalette } = window.PaletteValues;
  const native = window.webkit?.messageHandlers?.GboardPalette;
  let sequence = 0;
  const pending = new Map();
  let state;
  let defaults;
  let veilDefaults;
  let operation = Promise.resolve();
  let generation = 0;
  let focusPreview = 'unfocused';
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
    state = { theme: response.theme, tokens: response.tokens, veil: response.veil, preview: response.preview };
    defaults ||= clone(state.tokens);
    veilDefaults ||= clone(state.veil);
    render();
  }
  window.__paletteEvent = event => {
    if (event.type === 'themeChanged') { generation++; enqueue(read); }
    if (event.type === 'opened') {
      if (state) { state.preview = event.preview; render(); }
      else enqueue(read);
      enqueue(() => request('setVeilFocusPreview', { focused: focusPreview === 'focused' }));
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
    const isVeil = name.startsWith('veil.');
    const colorValue = isVeil ? value.split(' @ ')[0] : value;
    const parsed = parseColor(colorValue);
    color.value = formatColor({ ...parsed, a: 1 });
    alpha.value = isVeil ? value.split(' @ ')[1] : parsed.a;
    text.value = value;
    const update = value => {
      const nextColor = parseColor(isVeil ? value.split(' @ ')[0] : value);
      color.value = formatColor({ ...nextColor, a: 1 });
      alpha.value = isVeil ? value.split(' @ ')[1] : nextColor.a;
      text.value = value;
      row.classList.toggle('changed', value !== baseline);
      onChange(value);
    };
    const applyControls = () => {
      const next = parseColor(color.value);
      next.a = Number(alpha.value);
      update(isVeil ? `${formatColor({ ...next, a: 1 })} @ ${next.a.toFixed(2)}` : formatColor(next));
    };
    color.addEventListener('input', applyControls);
    alpha.addEventListener('input', applyControls);
    const applyText = () => {
      const value = text.value.trim();
      if (isVeil) {
        const match = /^(#[\da-f]{6})\s*@\s*(0(?:\.\d+)?|1(?:\.0+)?)$/i.exec(value);
        if (match) return update(`${match[1].toUpperCase()} @ ${Number(match[2]).toFixed(2)}`);
      } else if (parseColor(value)) return update(formatColor(parseColor(value)));
      text.value = isVeil ? formatVeil(state.veil[name.split('.')[1]]) : formatColor(parseColor(state.tokens[name]));
      message('请输入有效颜色');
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
    const groups = new Map();
    function group(name) {
      if (!groups.has(name)) {
        const section = document.createElement('section');
        const heading = document.createElement('h2'); heading.textContent = name; section.appendChild(heading);
        root.appendChild(section); groups.set(name, section);
      }
      return groups.get(name);
    }
    for (const [key, label] of [['focused', '聚焦黑纱'], ['unfocused', '失焦黑纱']]) {
      addRow(group('黑纱'), label, `veil.${key}`, formatVeil(state.veil[key]), formatVeil(veilDefaults[key]), value => {
        const [hex, opacity] = value.split(' @ '); const color = parseColor(hex);
        const next = { r: color.r / 255, g: color.g / 255, b: color.b / 255, opacity: Number(opacity) };
        state.veil[key] = next;
        enqueue(() => request('writeVeil', { state: key, color: { r: next.r, g: next.g, b: next.b }, opacity: next.opacity }));
      });
    }
    for (const item of catalog) {
      addRow(group(item.group), item.label, item.name, formatColor(parseColor(state.tokens[item.name])), formatColor(parseColor(defaults[item.name])), value => {
        state.tokens[item.name] = value;
        enqueue(() => request('writeToken', { name: item.name, value }));
      });
    }
  }
  for (const preview of ['front', 'desktop']) document.getElementById(preview).addEventListener('click', () => {
    state.preview = preview; render(); enqueue(() => request('setPreview', { preview }));
  });
  document.getElementById('copy').addEventListener('click', () => enqueue(() => request('copy', { text: exportPalette(state.theme, state.tokens, defaults, state.veil, veilDefaults) })));
  document.getElementById('reset').addEventListener('click', () => enqueue(async () => {
    await request('resetAll'); state.tokens = clone(defaults); state.veil = clone(veilDefaults); render();
  }));
  const focusButton = focus => document.getElementById(focus === 'focused' ? 'veilFocused' : 'veilUnfocused');
  function renderFocusPreview() {
    for (const focus of ['unfocused', 'focused']) focusButton(focus).classList.toggle('selected', focusPreview === focus);
  }
  for (const focus of ['unfocused', 'focused']) focusButton(focus).addEventListener('click', () => {
    focusPreview = focus;
    renderFocusPreview();
    enqueue(() => request('setVeilFocusPreview', { focused: focus === 'focused' }));
  });
  renderFocusPreview();
  enqueue(read);
  enqueue(() => request('setVeilFocusPreview', { focused: focusPreview === 'focused' }));
})();
