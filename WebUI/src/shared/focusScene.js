// Focus Card 垂直切片共享的场景几何与目标表：状态驱动与薄 Hook 两种实现共用，
// 确保两者对比的只有动效驱动方式。切片采用固定 60px 卡高与单列布局。
const CARD_HEIGHT = 60;
const CARD_GAP = 8;
const ACTION_REVEAL_DELAY = 0.08;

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
  if (exiting) return { a: 0, o: 0, s: 0.96 };
  if (!focusedId) return { a: 0, o: 1, s: 1 };
  if (id === focusedId) return { a: 1, o: 1, s: 1.018 };
  return { a: 0, o: 0.56, s: 0.968 };
}

export { CARD_HEIGHT, CARD_GAP, ACTION_REVEAL_DELAY, layoutHomes, cardTargets };
