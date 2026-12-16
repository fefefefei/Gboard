import { describe, expect, test } from 'vitest';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import registry from '../../WebUI/src/dev-preview/registry.json';
import { HOST_SCENES } from '../../WebUI/src/dev-preview/hostScenes.js';
import { REACT_STAGES } from '../../WebUI/src/dev-preview/sliceStages.jsx';

// Component Workbench 清单一致性：registry.json 是唯一的工作台词条清单，
// 它声明的 React 舞台、宿主场景与源码路径必须真实可加载，词条 id 供 ?term= 直达路由使用。

const thisFile = import.meta.url.startsWith('file:') ? fileURLToPath(import.meta.url) : import.meta.url;
const repoRoot = resolve(dirname(thisFile), '../..');
const hostSceneOf = entry => entry.host?.scene ?? entry.scene;

describe('Component Workbench 清单', () => {
  test('source:react 词条与 React 舞台一一对应', () => {
    const reactIds = registry.filter(entry => entry.source === 'react').map(entry => entry.id);
    for (const id of reactIds) {
      expect(REACT_STAGES[id], `词条 ${id} 缺少 React 舞台`).toBeTypeOf('function');
    }
    expect(Object.keys(REACT_STAGES).sort()).toEqual([...reactIds].sort());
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
});
