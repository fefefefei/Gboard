import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { getTag, getTagIconSvg, makeOrbBackground } from '../../modules/tag.js';
import './Tag.module.css';

// Tag 切片：渐变球底与图标复用生产 tag.js 的唯一定义，默认标签回退与生产模板一致。
function Tag({ tag, className = 'tag-badge' }) {
  const current = tag ?? getTag(null);
  return (
    <span
      className={`${className} orb-surface`}
      style={{ background: makeOrbBackground(current.color) }}
      data-exp-tag=""
      // biome-ignore lint/security/noDangerouslySetInnerHtml: 图标字符串来自仓库内 icons.js 单一来源，与生产模板同源注入
      dangerouslySetInnerHTML={{ __html: getTagIconSvg(current.icon) }}
    />
  );
}

// 迁移期挂载桥（#119 收口）：legacy 渲染点临时挂 React 根；flushSync 保证模板之后的
// 场景查询与 registerContainer 测量看到已提交的徽章 DOM。sync 投影 tagId 变化。
// 结构化替身宿主（直测）没有 React 渲染面：非真实元素返回无操作桥，与 ResizeObserver
// 能力守卫同类。
function mountTagSlot(slot, initialProps = {}) {
  if (!slot || slot.nodeType !== 1) return { sync() {}, dispose() {} };
  const root = createRoot(slot);
  let props = { ...initialProps };
  const render = () => flushSync(() => {
    root.render(<Tag tag={getTag(props.tagId)} className={props.className} />);
  });
  render();
  return {
    sync(tagId) {
      props = { ...props, tagId };
      render();
    },
    dispose() {
      root.unmount();
      slot.textContent = '';
    }
  };
}

export { Tag, mountTagSlot };
