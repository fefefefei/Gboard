import { CHECK_ICON_GEOMETRY } from '../../modules/icons.js';

// 旧模板用 SVG 字符串 innerHTML，React 子节点会把字符串转义成文本，改用同一几何定义的 JSX 节点。
function CheckIcon() {
  return (
    <svg viewBox={CHECK_ICON_GEOMETRY.viewBox} aria-hidden="true">
      <path d={CHECK_ICON_GEOMETRY.path} />
    </svg>
  );
}

export { CheckIcon };
