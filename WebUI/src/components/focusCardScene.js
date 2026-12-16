// Focus Card 切片的场景几何与目标表：数值引用生产模块的唯一定义，切片采用固定 60px 卡高与单列布局。
import {
  CARD_EXIT_SCALE,
  CARD_FOCUSED_SCALE,
  CARD_GAP,
  CARD_RECESSED_OPACITY,
  CARD_RECESSED_SCALE,
  CARD_SETTLED_POSITION,
  CARD_SETTLED_VELOCITY
} from '../../modules/focus-card.js';

const CARD_HEIGHT = 60;

function layoutHomes(cards, exitingIds = []) {
  const exiting = new Set(exitingIds);
  const homes = new Map();
  let index = 0;
  for (const card of cards) {
    if (exiting.has(card.id)) continue;
    homes.set(card.id, index * (CARD_HEIGHT + CARD_GAP));
    index += 1;
  }
  return { homes, height: Math.max(1, index) * (CARD_HEIGHT + CARD_GAP) };
}

function cardTargets({ id, focusedId, exiting = false }) {
  if (exiting) return { a: 0, o: 0, s: CARD_EXIT_SCALE };
  if (!focusedId) return { a: 0, o: 1, s: 1 };
  if (id === focusedId) return { a: 1, o: 1, s: CARD_FOCUSED_SCALE };
  return { a: 0, o: CARD_RECESSED_OPACITY, s: CARD_RECESSED_SCALE };
}

const frameSettledHandle = handle =>
  Math.abs(handle.x - handle.t) < CARD_SETTLED_POSITION
  && Math.abs(handle.v) < CARD_SETTLED_VELOCITY;

export { CARD_HEIGHT, CARD_GAP, cardTargets, frameSettledHandle, layoutHomes };
