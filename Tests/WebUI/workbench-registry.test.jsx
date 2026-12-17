import { describe, expect, test } from 'vitest';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import registry from '../../WebUI/src/dev-preview/registry.json';
import { HOST_SCENES, locateEntry } from '../../WebUI/src/dev-preview/hostScenes.js';
import { REACT_STAGES } from '../../WebUI/src/dev-preview/sliceStages.jsx';

// Component Workbench 清单一致性：registry.json 是唯一的工作台词条清单，React 舞台、宿主场景与源码路径必须真实可加载。

const thisFile = import.meta.url.startsWith('file:') ? fileURLToPath(import.meta.url) : import.meta.url;
const repoRoot = resolve(dirname(thisFile), '../..');
const hostSceneOf = entry => entry.host?.scene ?? entry.scene;

describe('Component Workbench 清单', () => {
  test('source 标注如实对应源码承载身份，React 舞台只对应 React 词条', () => {
    const reactEntries = registry.filter(entry => entry.source === 'react');
    const reactIds = reactEntries.map(entry => entry.id);
    for (const id of Object.keys(REACT_STAGES)) {
      expect(reactIds, `React 舞台 ${id} 必须来自 React 词条`).toContain(id);
    }
    for (const entry of reactEntries) {
      expect(entry.modules.some(path => path.endsWith('.jsx')), `React 词条 ${entry.id} 应列出 React 组件源码`).toBe(true);
      expect(
        typeof REACT_STAGES[entry.id] === 'function' || Boolean(hostSceneOf(entry)),
        `词条 ${entry.id} 既没有 React 舞台，也没有生产宿主场景`
      ).toBe(true);
    }
    for (const entry of registry.filter(item => item.source === 'module')) {
      expect(entry.modules.every(path => !path.endsWith('.jsx') && !path.startsWith('Sources/')), `领域模块词条 ${entry.id} 不应列 React 组件或 Swift 宿主源码`).toBe(true);
      expect(Boolean(hostSceneOf(entry)), `领域模块词条 ${entry.id} 应由生产宿主场景承载`).toBe(true);
    }
    for (const entry of registry.filter(item => item.source === 'host')) {
      expect(entry.modules.some(path => path.startsWith('Sources/')), `宿主词条 ${entry.id} 应列出 Swift 宿主源码`).toBe(true);
      expect(Boolean(hostSceneOf(entry)), `宿主词条 ${entry.id} 应由生产宿主场景承载`).toBe(true);
    }
    for (const entry of registry.filter(item => item.source === 'tooling')) {
      expect(REACT_STAGES[entry.id], `工具词条 ${entry.id} 不应有 React 舞台`).toBeUndefined();
    }
  });

  test('每个词条的宿主场景都已注册', () => {
    for (const entry of registry) {
      const scene = hostSceneOf(entry);
      if (!scene) continue;
      expect(HOST_SCENES[scene], `词条 ${entry.id} 的宿主场景 ${scene} 未注册`).toBeTypeOf('function');
    }
  });

  test('清单声明的源码路径都真实存在', () => {
    for (const entry of registry) {
      for (const path of entry.modules) {
        expect(existsSync(resolve(repoRoot, path)), `清单源码缺失：${entry.id} → ${path}`).toBe(true);
      }
    }
  });

  test('词条 id 唯一，供 ?term= 直达路由定位', () => {
    const ids = registry.map(entry => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test('工具词条定位跳过宿主场景，不报未注册场景错误', async () => {
    for (const entry of registry.filter(item => item.source === 'tooling')) {
      const probe = await locateEntry(entry);
      expect(probe.skipped, `工具词条 ${entry.id} 应跳过定位`).toBe(true);
    }
  });

  test('共用基础组件标明领域用法，引用都可跳转到清单词条', () => {
    const byId = new Map(registry.map(entry => [entry.id, entry]));
    for (const entry of registry) {
      for (const id of entry.usages ?? []) {
        expect(byId.has(id), `词条 ${entry.id} 的领域用法 ${id} 不在清单中`).toBe(true);
        expect(id, '领域用法不指向自身').not.toBe(entry.id);
      }
    }
    for (const entry of registry.filter(item => item.section === '统一交互组件')) {
      expect(entry.usages?.length > 0, `共用基础组件 ${entry.id} 未标明领域用法`).toBe(true);
    }
  });
});
