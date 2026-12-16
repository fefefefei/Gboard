import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { engine } from '../../WebUI/modules/motion.js';
import { getTag } from '../../WebUI/modules/tag.js';
import { Tag, mountTagSlot } from '../../WebUI/src/components/Tag.jsx';
import { engineCounts } from '../../WebUI/src/dev-preview/hostScenes.js';

// Seam 是组件公开 props 与徽章节点的类名、球底背景与图标结构；默认标签回退走生产 getTag。

let page = null;
const mount = async initialProps => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(() => {
    root.render(<Tag tag={initialProps.tag} className={initialProps.className} />);
  });
  page = {
    container,
    el: () => container.querySelector('[data-exp-tag]'),
    unmount: () => {
      act(() => { root.unmount(); });
      container.remove();
      page = null;
    }
  };
  return page;
};

beforeEach(() => {
  act(() => { engine.setDebugClock({ paused: true, timeScale: 1 }); });
});

afterEach(() => {
  if (page) page.unmount();
});

describe('Tag 切片', () => {
  test('默认标签：球底背景与图标结构与生产徽章一致，未知 tagId 回退默认标签', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(<div>
        <Tag tag={getTag(null)} />
        <Tag tag={getTag('missing-id')} />
      </div>);
    });
    const badges = [...container.querySelectorAll('[data-exp-tag]')];
    expect(badges).toHaveLength(2);
    for (const badge of badges) {
      expect(badge.className).toBe('tag-badge orb-surface');
      expect(badge.style.background).toContain('radial-gradient');
      expect(badge.querySelector('svg circle'), '默认图标为 circle 几何').toBeTruthy();
    }
    expect(badges[0].style.background).toBe(badges[1].style.background);
    act(() => { root.unmount(); });
    container.remove();
  });

  test('自定义标签：颜色换底、图标换形，pill 图标别名映射 activity', async () => {
    await mount({ tag: { color: '#BF5AF2', icon: 'heart' } });
    const customBackground = page.el().style.background;
    expect(customBackground).toContain('radial-gradient');
    expect(page.el().querySelector('svg path'), 'heart 图标为 path 几何').toBeTruthy();
    page.unmount();

    await mount({ tag: { color: '#3898FF', icon: 'pill' } });
    expect(page.el().style.background, '不同颜色渲染不同球底').not.toBe(customBackground);
    expect(page.el().querySelector('svg path')).toBeTruthy();
  });

  test('挂载桥：槽位渲染徽章，sync 换标签，dispose 清空槽位且句柄回基线', () => {
    const baseline = engineCounts(engine);
    const slot = document.createElement('span');
    slot.className = 'tag-badge-slot';
    document.body.appendChild(slot);
    const bridge = mountTagSlot(slot, { tagId: 'health', className: 'tag-badge' });
    const badge = slot.querySelector('[data-exp-tag]');
    expect(badge, 'flushSync 后徽章立即可查询').toBeTruthy();
    expect(badge.className).toBe('tag-badge orb-surface');
    const before = badge.style.background;

    bridge.sync('writing');
    expect(slot.querySelector('[data-exp-tag]').style.background).not.toBe(before);

    bridge.dispose();
    expect(slot.textContent).toBe('');
    expect(engineCounts(engine)).toEqual(baseline);
    slot.remove();
  });

  test('卸载释放：句柄计数回到基线', async () => {
    const baseline = engineCounts(engine);
    await mount({ tag: { color: '#34C759', icon: 'activity' } });
    expect(page.el()).toBeTruthy();
    page.unmount();
    expect(engineCounts(engine)).toEqual(baseline);
  });
});
