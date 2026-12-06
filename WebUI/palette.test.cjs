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

test('export marks changes and includes glass and backdrop settings in either theme', () => {
  const tokens = Object.fromEntries(catalog.map(item => [item.name, '#FFFFFF']));
  const defaults = { ...tokens, '--card': '#000000' };
  const glassDefaults = { style: 'clear', tint: { r: 10 / 255, g: 12 / 255, b: 16 / 255, opacity: 0.8 }, scrim: 2, tintReduced: false };
  const glass = { style: 'regular', tint: { r: 10 / 255, g: 12 / 255, b: 16 / 255, opacity: 0.55 }, scrim: 1, tintReduced: true };
  const backdropDefaults = { blur: 3, saturation: 2.5, brightness: 0, contrast: 1.5 };
  const backdrop = { blur: 24, saturation: 1.8, brightness: -0.1, contrast: 1.5 };
  const exported = exportPalette('dark', tokens, defaults, glass, glassDefaults, backdrop, backdropDefaults);
  assert.match(exported, /^# Gboard palette\n# theme: dark\nbackdrop\.blur: 24\.0 \(changed\)\nbackdrop\.saturation: 1\.80 \(changed\)\nbackdrop\.brightness: -0\.10 \(changed\)\nbackdrop\.contrast: 1\.50\nglass\.style: regular \(changed\)\nglass\.tint: #0A0C10 @ 0\.55 \(changed\)\nglass\.scrim: 1 \(changed\)\nglass\.tintReduced: true \(changed\)\n--card: #FFFFFF \(changed\)/m);
  assert.match(exported, /--surface: #FFFFFF\n/);
  assert.match(exportPalette('light', tokens, defaults, glass, glassDefaults, backdrop, backdropDefaults), /# theme: light\nbackdrop\.blur: 24\.0 \(changed\)/);
});

test('light theme overrides the palette that differs from dark', () => {
  const css = fs.readFileSync(`${__dirname}/styles/tokens.css`, 'utf8');
  const light = css.match(/body\[data-theme="light"\]\s*\{([^}]*)\}/)[1];
  const overrides = [...light.matchAll(/(--[\w-]+):/g)].map(match => match[1]);
  assert.deepEqual(overrides, ['--stage-bg', '--board', '--vessel', '--card', '--surface', '--dock-bg', '--dock-icon', '--seg-bg', '--seg-icon', '--popover',
    '--fill-1', '--fill-2', '--inverse', '--on-inverse', '--btn-solid',
    '--text', '--text-2', '--muted', '--muted-2',
    '--overdue', '--overdue-wash', '--overdue-wash-hover', '--green', '--green-soft', '--green-text']);
});

test('no other stylesheet branches on the light theme', () => {
  const dir = `${__dirname}/styles`;
  const offenders = fs.readdirSync(dir)
    .filter(file => file.endsWith('.css') && file !== 'tokens.css')
    .filter(file => fs.readFileSync(`${dir}/${file}`, 'utf8').includes('data-theme="light"'));
  assert.deepEqual(offenders, []);
});
