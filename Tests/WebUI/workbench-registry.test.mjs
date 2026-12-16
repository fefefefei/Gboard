import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WORKBENCH_TERMS } from '../../WebUI/src/dev-preview/registry.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const glossary = readFileSync(`${root}GLOSSARY.md`, 'utf8');

function glossaryTerms() {
  let section = '';
  const entries = [];
  for (const line of glossary.split('\n')) {
    if (line.startsWith('### ')) section = line.slice(4).trim();
    const match = line.match(/^\*\*([A-Za-z0-9- ]+?)（([^()]+?)）\*\*:/);
    if (match) entries.push({ section, en: match[1], zh: match[2] });
  }
  return entries;
}

test('Component Workbench 术语清单与 GLOSSARY 全量词条逐字一致（顺序、分组、中英文）', () => {
  const expected = glossaryTerms();
  assert.ok(expected.length >= 25, `术语表应含全量词条，实际 ${expected.length}`);
  assert.deepEqual(
    WORKBENCH_TERMS.map(({ section, term }) => ({ section, en: term.en, zh: term.zh })),
    expected
  );
});

test('Base Button 与 Focus Card 切片声明 flat/layered 双方案源码且文件真实存在', () => {
  for (const en of ['Base Button', 'Focus Card']) {
    const entry = WORKBENCH_TERMS.find(item => item.term.en === en);
    assert.ok(entry, `缺少术语条目 ${en}`);
    assert.equal(entry.status, 'slice', `${en} 应为垂直切片状态`);
    for (const scheme of ['flat', 'layered']) {
      const files = entry.sources?.[scheme];
      assert.ok(Array.isArray(files) && files.length >= 3, `${en} 的 ${scheme} 方案应列出组件、状态/hook 与 CSS Modules`);
      for (const file of files) {
        assert.ok(file.startsWith(`WebUI/src/${scheme === 'flat' ? 'components' : 'layers'}/`), `${file} 应位于 ${scheme} 目录方案`);
        assert.ok(existsSync(`${root}${file}`), `源码不存在：${file}`);
      }
    }
  }
});

test('沿用的旧模块路径全部真实存在，且不在发行清单的 src 前缀下', () => {
  for (const entry of WORKBENCH_TERMS) {
    for (const modulePath of entry.legacyModules || []) {
      assert.ok(modulePath.startsWith('WebUI/'), `${entry.id} 的旧模块路径应为 WebUI 路径：${modulePath}`);
      assert.ok(existsSync(`${root}${modulePath}`), `${entry.id} 引用的旧模块不存在：${modulePath}`);
    }
  }
  const manifest = readFileSync(`${root}scripts/webui-resources.txt`, 'utf8').split('\n');
  assert.ok(!manifest.some(line => line.startsWith('src/')), 'Vite/React 源目录不得进入旧零构建发行清单');
});

test('工作台直接导入生产切片源码，不复制组件模板或摘要实现', () => {
  const workbench = readFileSync(`${root}WebUI/src/dev-preview/workbench.jsx`, 'utf8');
  for (const file of [
    '../components/BaseButtonHook.jsx',
    '../components/BaseButtonState.jsx',
    '../components/FocusCardHook.jsx',
    '../components/FocusCardState.jsx',
    '../layers/base/BaseButton/BaseButtonHook.jsx',
    '../layers/base/BaseButton/BaseButtonState.jsx',
    '../layers/domain/FocusCard/FocusCardHook.jsx',
    '../layers/domain/FocusCard/FocusCardState.jsx'
  ]) {
    assert.ok(workbench.includes(`from '${file}'`), `工作台应直接导入 ${file}`);
  }
  for (const duplicate of ['buttonHtml', 'renderExpandableCardHtml', 'renderTagBadgeHtml', 'mountButton(']) {
    assert.ok(!workbench.includes(duplicate), `工作台不得重复拼装生产实现：${duplicate}`);
  }
  assert.ok(workbench.includes("href=\"../index.html\""), 'Component Workbench 需提供返回 Web Preview 的可见链接');
});
