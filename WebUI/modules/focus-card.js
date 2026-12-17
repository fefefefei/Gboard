import { clamp } from './motion.js';

const CARD_GAP = 8;
const TWO_COLUMN_MIN = 570;
// Focus Card 动效目标与逐帧收敛阈值的唯一定义：React 切片与测试引用同一常量，不复制数值。
const CARD_FOCUSED_SCALE = 1.018;
const CARD_RECESSED_SCALE = 0.968;
const CARD_RECESSED_OPACITY = 0.56;
const CARD_EXIT_SCALE = 0.96;
const CARD_ACTION_DELAY = 0.08;
const DIVIDER_SPACE = 10;

// 徽章越出滚动视口边缘按比例淡出：Tag Rail 与 Overview 下落层共用同一映射。
function railBadgeOpacity(center, viewportHeight, badgeSize) {
  const clearance = Math.min(center, viewportHeight - center) - badgeSize / 2;
  return clamp(clearance / (badgeSize / 4), 0, 1);
}

export {
  CARD_ACTION_DELAY,
  CARD_EXIT_SCALE,
  CARD_FOCUSED_SCALE,
  CARD_GAP,
  CARD_RECESSED_OPACITY,
  CARD_RECESSED_SCALE,
  DIVIDER_SPACE,
  TWO_COLUMN_MIN,
  railBadgeOpacity
};
