import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEV_REGISTRY } from '../../WebUI/dev/registry.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const glossary = readFileSync(`${root}GLOSSARY.md`, 'utf8');
const releaseManifest = new Set(readFileSync(`${root}scripts/webui-resources.txt`, 'utf8')
  .split('\n').map(line => line.trim()).filter(Boolean));

// 术语表「统一交互组件」节是组件展示环境名称的唯一来源。
function unifiedInteractionTerms() {
  const section = glossary.split('### 统一交互组件')[1].split('### ')[0];
  return [...section.matchAll(/\*\*([A-Za-z- ]+?)（([^()]+?)）\*\*:/g)]
    .map(([, en, zh]) => ({ en, zh }));
}

function allGlossaryNames() {
  return new Set([...glossary.matchAll(/\*\*([A-Za-z- ]+?)（[^()]+?）\*\*:/g)].map(([, en]) => en));
}

test('术语表统一交互组件逐一有展示清单条目，中英文名称逐字一致', () => {
  const terms = unifiedInteractionTerms();
  assert.ok(terms.length >= 11, `术语表统一交互组件应至少 11 条，实际 ${terms.length}`);
  for (const term of terms) {
    const matches = DEV_REGISTRY.filter(entry => entry.term?.en === term.en && entry.term?.zh === term.zh);
    assert.equal(matches.length, 1, `术语 ${term.en}（${term.zh}）应恰有 1 条展示清单条目，实际 ${matches.length}`);
  }
});

test('展示清单的自拟名称必须能在术语表中找到，避免第二名称来源', () => {
  const names = allGlossaryNames();
  for (const entry of DEV_REGISTRY) {
    if (!entry.term) continue;
    assert.ok(names.has(entry.term.en), `展示清单条目 ${entry.term.en} 不在术语表中（名称只能来自 GLOSSARY.md）`);
  }
});

test('每条展示条目引用的生产模块真实存在且在发行包资源清单中', () => {
  for (const entry of DEV_REGISTRY) {
    assert.ok(Array.isArray(entry.modules) && entry.modules.length >= 1, `${entry.id} 应声明至少一个生产模块`);
    for (const module of entry.modules) {
      assert.ok(module.startsWith('WebUI/'), `${entry.id} 的模块 ${module} 应为仓库内 WebUI 路径`);
      assert.ok(existsSync(`${root}${module}`), `${entry.id} 引用的生产模块不存在：${module}`);
      assert.ok(releaseManifest.has(module.replace(/^WebUI\//, '')), `${entry.id} 引用的 ${module} 不在发行包资源清单，展示环境只能引用生产资源`);
    }
  }
});

test('领域用法标注必须指向术语表中的其他词条', () => {
  const names = allGlossaryNames();
  for (const entry of DEV_REGISTRY) {
    for (const usage of entry.usages || []) {
      assert.ok(names.has(usage), `${entry.id} 的领域用法 ${usage} 不在术语表中`);
    }
  }
});

// 领域用法按组件定义与依赖推导校验（#88 Testing Decisions：避免手工平行清单）：
// 统一交互组件词条的 usages 必须能用代码事实解释——要么与目标词条共享生产模块（同一
// 模块实例化，如 record-components 同时承载 Hold Confirmation 与 Hold-to-*），要么存在
// 直接生产导入边（组合，如 alert-switch 导入 number-dial）。视角词条（Overview 等）
// 没有生产模块条目，仅要求存在于术语表（由上一条校验覆盖）。
function directImports(modulePath) {
  return [...readFileSync(`${root}${modulePath}`, 'utf8').matchAll(/from\s+'\.\/([\w.-]+\.js)'/g)]
    .map(match => `WebUI/modules/${match[1]}`);
}

test('统一交互组件的领域用法可由模块共享或直接导入推导，非手工平行清单', () => {
  const unified = new Set(unifiedInteractionTerms().map(term => term.en));
  for (const entry of DEV_REGISTRY) {
    const imported = new Set(entry.modules.flatMap(directImports));
    for (const usage of entry.usages || []) {
      if (!unified.has(usage)) continue;
      const target = DEV_REGISTRY.find(other => other.term?.en === usage);
      assert.ok(target, `领域用法 ${usage} 应有展示清单条目`);
      const shared = target.modules.some(modulePath => entry.modules.includes(modulePath));
      const composed = target.modules.some(modulePath => imported.has(modulePath));
      const consumedByTarget = target.modules.flatMap(directImports)
        .some(modulePath => entry.modules.includes(modulePath));
      assert.ok(shared || composed || consumedByTarget,
        `${entry.id} → ${usage} 无法由模块共享、直接导入或目标组合关系推导（手工平行清单嫌疑）`);
    }
  }
});

test('每条展示条目都声明展示用例标识与用途描述', () => {
  for (const entry of DEV_REGISTRY) {
    assert.equal(typeof entry.case, 'string');
    assert.match(entry.case, /^[a-z][a-z-]*$/, `${entry.id} 的展示用例标识应为 kebab-case`);
    assert.ok(entry.purpose && entry.purpose.length >= 8, `${entry.id} 应写明用途`);
  }
});
