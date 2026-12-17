import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const webui = join(root, 'WebUI');
const sourceExtensions = new Set(['.js', '.jsx', '.mjs', '.json', '.css', '.html']);

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(path) : sourceExtensions.has(extname(entry.name)) ? [path] : [];
  });
}

const files = sourceFiles(webui);
const source = path => readFileSync(path, 'utf8');

test('迁移完成：生产源码不再保留 #119 临时挂载桥标记', () => {
  const leftovers = files
    .filter(path => source(path).includes('#119'))
    .map(path => relative(root, path));
  assert.deepEqual(leftovers, []);
});

test('迁移完成：组件不暴露 legacy 槽位挂载桥', () => {
  const bridgeNames = [
    'mountDesktopBoardSlot',
    'mountAppSettingsViewSlot',
    'mountArchiveViewSlot',
    'mountOverdueTriggerSlot',
    'mountPerspectiveDockSlot',
    'mountAlertSwitchSlot',
    'mountTagSlot',
    'mountTagPickerSlot',
    'mountBaseButtonSlot',
    'mountBaseSelectionSlot',
    'mountHoldConfirmSlot',
    'mountHoldConfirmTarget',
    'mountViewSlot'
  ];
  const found = [];
  for (const path of files.filter(file => /\.(?:js|jsx)$/.test(file))) {
    const text = source(path);
    for (const name of bridgeNames) {
      if (new RegExp(`\\b${name}\\b`).test(text)) found.push(`${relative(root, path)}: ${name}`);
    }
  }
  assert.deepEqual(found, []);
});

test('生产 WebUI 只有一个 React 根，组件不再各自创建根', () => {
  const roots = files
    .filter(path => /\.(?:js|jsx)$/.test(path) && !path.includes(`${join('WebUI', 'src', 'dev-preview')}`))
    .filter(path => /\bcreateRoot\s*\(/.test(source(path)))
    .map(path => relative(root, path));
  assert.deepEqual(roots, ['WebUI/modules/app.js']);
});

test('Component Workbench 标注如实对应承载身份，不保留旧模块对照页签', () => {
  const registry = JSON.parse(source(join(webui, 'src/dev-preview/registry.json')));
  assert.deepEqual([...new Set(registry.map(entry => entry.source))].sort(), ['host', 'module', 'react', 'tooling']);
  const workbench = source(join(webui, 'src/dev-preview/workbench.jsx'));
  assert.doesNotMatch(workbench, /生产宿主中的旧模块|setStageChoice/);
});

test('node:test 不再需要 JSX 加载钩子，分层实验目录不残留', () => {
  assert.equal(readdirSync(join(root, 'Tests/WebUI/helpers')).includes('jsx-register.mjs'), false);
  assert.equal(readdirSync(join(root, 'Tests/WebUI/helpers')).includes('jsx-module-hook.mjs'), false);
  assert.doesNotMatch(source(join(root, 'scripts/test.sh')), /jsx-register|jsx-module-hook/);
  assert.equal(readdirSync(join(webui, 'src')).includes('layers'), false);
});

test('检查图标几何仅由 icons.js 定义，React 组件通过共享 CheckIcon 渲染', () => {
  const icon = source(join(webui, 'src/components/checkIcon.jsx'));
  const button = source(join(webui, 'src/components/BaseButton.jsx'));
  const icons = source(join(webui, 'modules/icons.js'));
  assert.match(icon, /CHECK_ICON_GEOMETRY/, 'React 图标组件应复用 icons.js 的单一定义');
  assert.match(button, /from '\.\/checkIcon\.jsx'/, 'Base Button 应使用共享 CheckIcon JSX 组件');
  assert.doesNotMatch(button, /dangerouslySetInnerHTML/, 'React 组件不得用 dangerouslySetInnerHTML 注入旧 SVG 字符串');
  assert.match(icons, /CHECK_ICON_GEOMETRY/, '几何单一定义仍在 icons.js');
});
