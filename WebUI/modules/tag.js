import { boardState } from './state.js';
import { TAG_ICONS } from './icons.js';
import { DESIGN_TOKENS } from './design-tokens.js';

const getTag = id => boardState.store.tags.find(t => t.id === id) || boardState.store.tags[0];

function hexToHsl(hex) {
  let clean = String(hex || DESIGN_TOKENS.tagColorDefault).replace('#', '');
  if (clean.length === 3) clean = clean.split('').map(c => c + c).join('');
  const num = parseInt(clean, 16) || 0;
  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
  const b = (num & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }
  return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
}

function makeOrbBackground(hex) {
  const [h, s, l] = hexToHsl(hex);
  const isNeutral = s < 14;
  const h1 = isNeutral ? h : (h + 26) % 360;
  const h2 = isNeutral ? h : (h + 332) % 360;
  const sHi = isNeutral ? s : Math.min(98, Math.max(s + 12, 72));
  const sGlow = isNeutral ? s : Math.min(96, Math.max(s + 6, 68));
  const lHi = Math.min(92, l + 28);
  const lGlow = Math.min(82, l + 16);
  const lDeep = Math.max(24, l - 12);
  return [
    `radial-gradient(circle at 22% 22%, hsla(${h1}, ${sHi}%, ${lHi}%, 0.94) 0%, hsla(${h1}, ${sHi}%, ${lHi}%, 0) 60%)`,
    `radial-gradient(circle at 82% 84%, hsla(${h2}, ${sGlow}%, ${lGlow}%, 0.82) 0%, hsla(${h2}, ${sGlow}%, ${lGlow}%, 0) 62%)`,
    `linear-gradient(145deg, hsl(${h}, ${s}%, ${Math.min(72, l + 6)}%) 0%, hsl(${h2}, ${s}%, ${lDeep}%) 100%)`
  ].join(', ');
}

function renderTagBadgeHtml(tag, cls = 'tag-badge') {
  const t = tag || boardState.store.tags[0];
  return `<span class="${cls} orb-surface" style="background:${makeOrbBackground(t.color)};">${getTagIconSvg(t.icon)}</span>`;
}

const getTagIconSvg = key => TAG_ICONS[key === 'pill' ? 'activity' : key] || TAG_ICONS.circle;

export { hexToHsl, getTag, makeOrbBackground, renderTagBadgeHtml, getTagIconSvg };
