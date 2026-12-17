// 本页即生产 index.html：只经生产公开入口把看板带到词条所在的真实宿主，不复制宿主结构。

let productionPromise = null;

export function loadProduction() {
  productionPromise ??= Promise.all([
    import('../../modules/desktop-board.js'),
    import('../../modules/event-editor.js'),
    import('../../modules/focus-card.js'),
    import('../../modules/perspective-dock.js'),
    import('../../modules/state.js'),
    import('../../modules/motion.js'),
    import('../../modules/app-settings.js')
  ]).then(([board, editor, focus, dock, state, motion, settings]) => ({
    boardWindow: board.boardWindow,
    switchWindowView: board.switchWindowView,
    openUnifiedEditor: editor.openUnifiedEditor,
    focusDeck: focus.focusDeck,
    perspectiveDock: dock.perspectiveDock,
    ui: state.ui,
    engine: motion.engine,
    setReducedMotion: settings.setReducedMotion
  }));
  return productionPromise;
}

export const nextTick = () => new Promise(resolve => setTimeout(resolve, 0));

// 等公共机制的在途转换收敛；调试暂停或慢放时按超时返回，不依赖真实帧率做断言。
export async function settleMotion(engine, timeout = 1600) {
  const deadline = performance.now() + timeout;
  while (performance.now() < deadline) {
    let active = false;
    engine.handles.forEach(handle => { if (handle.active) active = true; });
    if (!active) {
      // 让 React 的卸载清理在当前任务后运行，再确认资源计数确实收敛。
      await new Promise(resolve => setTimeout(resolve, 0));
      let stillActive = false;
      engine.handles.forEach(handle => { if (handle.active) stillActive = true; });
      if (!stillActive) return true;
    }
    await new Promise(resolve => setTimeout(resolve, 16));
  }
  return false;
}

const click = selector => {
  const target = document.querySelector(selector);
  target?.click();
  return Boolean(target);
};

const detailHead = '[data-module="overview"] [data-list="overview-detail"] [data-module="focus-card"] .ex-head';

export const HOST_SCENES = {
  async overview(production) {
    production.switchWindowView('overview');
  },
  async plans(production) {
    production.perspectiveDock.selectKey('plans', false);
  },
  async archive(production) {
    production.perspectiveDock.selectKey('archive', false);
  },
  async overdue(production) {
    production.switchWindowView('overdue');
  },
  async settings(production) {
    production.switchWindowView('settings');
  },
  async editor(production) {
    if (production.ui.view === 'editor') {
      // 同视角切换是空操作：先回概览再进编辑器，强制重建编辑器 DOM，重置排期卡层等在途状态。
      production.switchWindowView('overview');
      await nextTick();
    }
    production.openUnifiedEditor();
  },
  async 'card-focus'(production) {
    await HOST_SCENES.overview(production);
    await nextTick();
    // 已有聚焦卡时不再点击：重复点击同一卡头会把聚焦态收起，场景要求停留在聚焦态。
    if (!production.ui.focusedId) click(detailHead);
  },
  async 'due-card'(production) {
    await HOST_SCENES.editor(production);
    await nextTick();
    click('[data-schedule-card="due"]');
  },
  async 'due-time'(production) {
    await HOST_SCENES['due-card'](production);
    await settleMotion(production.engine);
    click('.schedule-page-switch');
  },
  async 'due-time-dial'(production) {
    await HOST_SCENES['due-time'](production);
    await settleMotion(production.engine);
    click('.analog-clock [data-clock-part="hour"]');
  },
  // 打开编辑器并切到循环模式，定位生产 Alert Switch 的频次开关。
  async 'frequency-switch'(production) {
    await HOST_SCENES.editor(production);
    await nextTick();
    click('.editor-type-slot [role="switch"]');
    await settleMotion(production.engine);
  }
};

export async function runHostScene(name) {
  const production = await loadProduction();
  production.boardWindow.hidden = false;
  const scene = HOST_SCENES[name];
  if (!scene) throw new Error(`未注册的生产宿主场景：${name}`);
  await scene(production);
  await nextTick();
  await settleMotion(production.engine);
  return production;
}

export function showHost(visible) {
  return loadProduction().then(production => {
    production.boardWindow.hidden = !visible;
    if (visible) production.focusDeck.remeasureTargets();
  });
}

// 空布局探针：命中元素必须真实占位且未被祖先隐藏；宽度塌缩为 0 的宿主结构在此暴露。
export function probeFocus(selector) {
  const elements = [...document.querySelectorAll(selector)];
  const visible = elements.filter(element => {
    const rect = element.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return false;
    for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (node.hidden || style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    }
    return true;
  });
  const first = visible[0]?.getBoundingClientRect();
  return {
    matched: elements.length,
    visible: visible.length,
    width: first ? Math.round(first.width) : 0,
    height: first ? Math.round(first.height) : 0
  };
}

export function focusOutline(selector) {
  const visible = [...document.querySelectorAll(selector)].filter(element => {
    const rect = element.getBoundingClientRect();
    return rect.width >= 1 && rect.height >= 1 && getComputedStyle(element).visibility !== 'hidden';
  });
  if (!visible.length) return null;
  let left = Infinity; let top = Infinity; let right = -Infinity; let bottom = -Infinity;
  for (const element of visible.slice(0, 6)) {
    const rect = element.getBoundingClientRect();
    left = Math.min(left, rect.left); top = Math.min(top, rect.top);
    right = Math.max(right, rect.right); bottom = Math.max(bottom, rect.bottom);
  }
  return { left, top, width: right - left, height: bottom - top, count: visible.length };
}

export function engineCounts(engine) {
  return {
    handles: engine.handles.size,
    springs: engine.springs.size,
    timers: engine.timers.length,
    frameHooks: engine.frameHooks.size
  };
}

export const hostSceneOf = entry => entry.host?.scene ?? entry.scene;
export const hostFocusOf = entry => entry.host?.focus ?? entry.focus;

// 词条定位：工具词条没有生产宿主场景，返回 skipped 而不是把 undefined 场景当缺陷抛出。
export async function locateEntry(entry, drainErrors = () => []) {
  const scene = hostSceneOf(entry);
  if (!scene) return { skipped: true };
  await runHostScene(scene);
  return { ...probeFocus(hostFocusOf(entry)), errors: drainErrors() };
}
