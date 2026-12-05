(function (root) {
  const catalog = [
    ['面板', '卡片', '--card'], ['面板', '表面', '--surface'], ['面板', '弹层', '--popover'], ['面板', '容器', '--vessel'],
    ['按钮', '填充 1', '--fill-1'], ['按钮', '填充 2', '--fill-2'], ['按钮', '填充 3', '--fill-3'], ['按钮', '实心按钮', '--btn-solid'], ['按钮', '反色底', '--inverse'], ['按钮', '反色上的内容', '--on-inverse'], ['按钮', '强调色上的内容', '--on-accent'],
    ['文字', '文字', '--text'], ['文字', '次级文字', '--text-2'], ['文字', '弱化文字', '--muted'], ['文字', '弱化文字 2', '--muted-2'],
    ['状态', '删除警示', '--tag-delete'], ['状态', '逾期', '--overdue'], ['状态', '逾期浅底', '--overdue-wash'], ['状态', '逾期浅底（悬停）', '--overdue-wash-hover'], ['状态', '完成绿', '--green'], ['状态', '完成浅底', '--green-soft'], ['点缀', '礼花亮绿色', '--green-text'],
    ['点缀', '选择器光晕', '--picker-glow'], ['点缀', '礼花 Tag 兜底色', '--confetti-tag'], ['点缀', '礼花金色', '--confetti-gold']
  ].map(([group, label, name]) => ({ group, label, name, themeBackground: ['--card', '--surface', '--popover', '--vessel', '--fill-1', '--fill-2', '--fill-3', '--btn-solid', '--inverse', '--overdue-wash', '--overdue-wash-hover', '--green-soft'].includes(name) }));

  function parseColor(value) {
    const hex = /^#([\da-f]{6})$/i.exec(value.trim());
    if (hex) return { r: parseInt(hex[1].slice(0, 2), 16), g: parseInt(hex[1].slice(2, 4), 16), b: parseInt(hex[1].slice(4, 6), 16), a: 1 };
    const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(value.trim());
    if (!rgb) return null;
    const [r, g, b] = rgb.slice(1, 4).map(Number);
    const a = rgb[4] === undefined ? 1 : Number(rgb[4]);
    return [r, g, b].every(n => n <= 255) && a <= 1 ? { r, g, b, a } : null;
  }

  function formatColor({ r, g, b, a }) {
    if (a < 1) return `rgba(${r}, ${g}, ${b}, ${Number(a.toFixed(3))})`;
    return `#${[r, g, b].map(n => Math.round(n).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
  }

  function formatBackdrop(value) {
    return `${formatColor({ r: Math.round(value.r * 255), g: Math.round(value.g * 255), b: Math.round(value.b * 255), a: 1 })} @ ${value.opacity.toFixed(2)}`;
  }

  function exportPalette(theme, tokens, defaults, backdrop, backdropDefaults) {
    const lines = ['# Gboard palette', `# theme: ${theme}`];
    for (const state of ['front', 'desktop']) {
      const value = formatBackdrop(backdrop[state]);
      const changed = formatBackdrop(backdrop[state]) !== formatBackdrop(backdropDefaults[state]);
      lines.push(`backdrop.${state}: ${value}${changed ? ' (changed)' : ''}`);
    }
    for (const { name } of catalog) {
      const value = formatColor(parseColor(tokens[name]));
      const changed = value !== formatColor(parseColor(defaults[name]));
      lines.push(`${name}: ${value}${changed ? ' (changed)' : ''}`);
    }
    return lines.join('\n');
  }

  const api = { catalog, parseColor, formatColor, formatBackdrop, exportPalette };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaletteValues = api;
})(globalThis);
