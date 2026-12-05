const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { catalog, parseColor, formatColor, exportPalette } = require('./modules/palette-values.js');

test('catalog covers the interface color tokens', () => {
  const root = fs.readFileSync(`${__dirname}/styles/tokens.css`, 'utf8').split('}')[0];
  const colors = [...root.matchAll(/(--[\w-]+):\s*(#[\da-f]+|rgba?\([^;]+\)|radial-gradient\([^;]+\));/gi)].map(match => match[1]);
  assert.deepEqual([...colors].sort(), [...catalog.map(item => item.name), '--stage-bg', '--board'].sort());
});

test('color parsing and serialization round trip', () => {
  assert.deepEqual(parseColor('#1f2A30'), { r: 31, g: 42, b: 48, a: 1 });
  assert.deepEqual(parseColor('rgba(255, 77, 66, 0.14)'), { r: 255, g: 77, b: 66, a: 0.14 });
  assert.equal(formatColor(parseColor('#1f2A30')), '#1F2A30');
  assert.equal(formatColor(parseColor('rgba(255, 77, 66, 0.14)')), 'rgba(255, 77, 66, 0.14)');
});

test('export marks changes and includes both backdrops in either theme', () => {
  const tokens = Object.fromEntries(catalog.map(item => [item.name, '#FFFFFF']));
  const defaults = { ...tokens, '--card': '#000000' };
  const backdrop = { front: { r: 18 / 255, g: 20 / 255, b: 26 / 255, opacity: 0.96 }, desktop: { r: 11 / 255, g: 13 / 255, b: 17 / 255, opacity: 1 } };
  const dark = exportPalette('dark', tokens, defaults, backdrop, backdrop);
  assert.match(dark, /^# Gboard palette\n# theme: dark\nbackdrop\.front: #12141A @ 0\.96\nbackdrop\.desktop: #0B0D11 @ 1\.00/m);
  assert.match(dark, /--card: #FFFFFF \(changed\)/);
  assert.match(dark, /--surface: #FFFFFF\n/);
  assert.match(exportPalette('light', tokens, defaults, backdrop, backdrop), /backdrop\.front: #12141A @ 0\.96\nbackdrop\.desktop: #0B0D11 @ 1\.00/);
});

test('light theme overrides only background tokens', () => {
  const css = fs.readFileSync(`${__dirname}/styles/tokens.css`, 'utf8');
  const light = css.match(/body\[data-theme="light"\]\s*\{([^}]*)\}/)[1];
  const overrides = [...light.matchAll(/(--[\w-]+):/g)].map(match => match[1]);
  const exceptions = ['--stage-bg', '--board'];
  const backgrounds = catalog.filter(item => item.themeBackground).map(item => item.name);
  assert.deepEqual(overrides.filter(name => !exceptions.includes(name)).filter(name => !backgrounds.includes(name)), []);
});
