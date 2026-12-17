import { getTag, getTagIconSvg, makeOrbBackground } from '../../modules/tag.js';
import styles from './Tag.module.css';

function Tag({ tag, className = 'tag-badge' }) {
  const current = tag ?? getTag(null);
  return (
    <span
      className={`${className} ${styles.badge} orb-surface`}
      style={{ background: makeOrbBackground(current.color) }}
      data-exp-tag=""
      data-tag-color={current.color}
      data-tag-icon={current.icon}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: 图标字符串来自仓库内 icons.js 单一来源，与生产模板同源注入
      dangerouslySetInnerHTML={{ __html: getTagIconSvg(current.icon) }}
    />
  );
}

export { Tag };
