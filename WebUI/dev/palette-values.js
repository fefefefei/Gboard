(function (root) {
  const catalog = [
    ['面板', '卡片', '--card'], ['面板', '卡片悬停底', '--surface'], ['面板', '弹层', '--popover'], ['面板', '容器', '--vessel'], ['面板', '容器悬停底', '--vessel-hover'], ['面板', 'Dock 胶囊底', '--dock-bg'], ['面板', '分段轨道底', '--seg-bg'],
    ['按钮', 'Dock 未选图标', '--dock-icon'], ['按钮', '分段未选内容', '--seg-icon'], ['按钮', '按钮默认底', '--fill-1'], ['按钮', '按钮悬停底', '--fill-2'], ['按钮', '粘液未激活底', '--btn-solid'], ['按钮', '激活/选中底', '--inverse'], ['按钮', '激活/选中图标', '--on-inverse'], ['按钮', '强调色上的内容', '--on-accent'],
    ['文字', '文字', '--text'], ['文字', '次级文字', '--text-2'], ['文字', '弱化文字', '--muted'], ['文字', '弱化文字 2', '--muted-2'],
    ['状态', '删除警示', '--tag-delete'], ['状态', '逾期', '--overdue'], ['状态', '逾期浅底', '--overdue-wash'], ['状态', '逾期浅底（悬停）', '--overdue-wash-hover'], ['状态', '完成绿', '--green'], ['状态', '完成浅底', '--green-soft'], ['点缀', '礼花亮绿色', '--green-text'],
    ['点缀', '选择器光晕', '--picker-glow'], ['点缀', '礼花 Tag 兜底色', '--confetti-tag'], ['点缀', '礼花金色', '--confetti-gold']
  ].map(([group, label, name]) => ({ group, label, name }));

  const backdropCatalog = [
    ['blur', '高斯模糊', 0, 60, 1, 1],
    ['saturation', '饱和度', 0, 3, 0.05, 2],
    ['brightness', '亮度', -0.5, 0.5, 0.02, 2],
    ['contrast', '对比度', 0.5, 2, 0.05, 2]
  ].map(([key, label, min, max, step, digits]) => ({ key, label, name: `backdrop.${key}`, min, max, step, digits }));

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

  function formatTint(value) {
    return `${formatColor({ r: Math.round(value.r * 255), g: Math.round(value.g * 255), b: Math.round(value.b * 255), a: 1 })} @ ${value.opacity.toFixed(2)}`;
  }

  function exportPalette(theme, tokens, defaults, glass, glassDefaults, backdrop, backdropDefaults) {
    const lines = ['# Gboard palette', `# theme: ${theme}`];
    if (backdrop && backdropDefaults) {
      for (const { key, name, digits } of backdropCatalog) {
        const value = Number(backdrop[key]).toFixed(digits);
        const baseline = Number(backdropDefaults[key]).toFixed(digits);
        lines.push(`${name}: ${value}${value !== baseline ? ' (changed)' : ''}`);
      }
    }
    if (glass && glassDefaults) {
      lines.push(`glass.style: ${glass.style}${glass.style !== glassDefaults.style ? ' (changed)' : ''}`);
      const tint = formatTint(glass.tint);
      lines.push(`glass.tint: ${tint}${tint !== formatTint(glassDefaults.tint) ? ' (changed)' : ''}`);
      lines.push(`glass.scrim: ${glass.scrim}${glass.scrim !== glassDefaults.scrim ? ' (changed)' : ''}`);
      lines.push(`glass.tintReduced: ${glass.tintReduced}${glass.tintReduced !== glassDefaults.tintReduced ? ' (changed)' : ''}`);
    }
    for (const { name } of catalog) {
      const value = formatColor(parseColor(tokens[name]));
      const changed = value !== formatColor(parseColor(defaults[name]));
      lines.push(`${name}: ${value}${changed ? ' (changed)' : ''}`);
    }
    return lines.join('\n');
  }

  const api = { catalog, backdropCatalog, parseColor, formatColor, formatTint, exportPalette };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaletteValues = api;
})(globalThis);
