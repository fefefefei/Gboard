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

test('export marks changes and includes both veils in either theme', () => {
  const tokens = Object.fromEntries(catalog.map(item => [item.name, '#FFFFFF']));
  const defaults = { ...tokens, '--card': '#000000' };
  const veil = { focused: { r: 5 / 255, g: 6 / 255, b: 8 / 255, opacity: 0.8 }, unfocused: { r: 5 / 255, g: 6 / 255, b: 8 / 255, opacity: 0.6 } };
  const dark = exportPalette('dark', tokens, defaults, veil, veil);
  assert.match(dark, /^# Gboard palette\n# theme: dark\nveil\.focused: #050608 @ 0\.80\nveil\.unfocused: #050608 @ 0\.60/m);
  assert.match(dark, /--card: #FFFFFF \(changed\)/);
  assert.match(dark, /--surface: #FFFFFF\n/);
  assert.match(exportPalette('light', tokens, defaults, veil, veil), /veil\.focused: #050608 @ 0\.80\nveil\.unfocused: #050608 @ 0\.60/);
});

test('light theme overrides the palette that differs from dark', () => {
  const css = fs.readFileSync(`${__dirname}/styles/tokens.css`, 'utf8');
  const light = css.match(/body\[data-theme="light"\]\s*\{([^}]*)\}/)[1];
  const overrides = [...light.matchAll(/(--[\w-]+):/g)].map(match => match[1]);
  assert.deepEqual(overrides, ['--stage-bg', '--board', '--vessel', '--card', '--surface', '--popover',
    '--fill-1', '--fill-2', '--fill-3', '--inverse', '--on-inverse', '--btn-solid',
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
