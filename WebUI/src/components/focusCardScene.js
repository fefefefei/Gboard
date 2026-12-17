import {
  CARD_EXIT_SCALE,
  CARD_FOCUSED_SCALE,
  CARD_GAP,
  CARD_RECESSED_OPACITY,
  CARD_RECESSED_SCALE,
  DIVIDER_SPACE,
  TWO_COLUMN_MIN
} from '../../modules/focus-card.js';

const CARD_HEIGHT = 60;

function layoutHomes(cards, exitingIds = [], { width = 0, compressed = false } = {}) {
  const exiting = new Set(exitingIds);
  const cols = width >= TWO_COLUMN_MIN && !compressed ? 2 : 1;
  const colW = cols === 2 ? (width - CARD_GAP) / 2 : (width || null);
  const homes = new Map();
  let accY = 0;
  let colIdx = 0;
  let rowH = 0;
  for (const card of cards) {
    if (exiting.has(card.id)) continue;
    if (card.divider) {
      if (colIdx) { accY += rowH; colIdx = 0; }
      else if (accY > 0) accY -= CARD_GAP;
      homes.set(card.id, { divider: true, y: accY + DIVIDER_SPACE });
      accY += DIVIDER_SPACE * 2 + (card.baseH ?? 1);
      continue;
    }
    const baseH = card.baseH ?? CARD_HEIGHT;
    if (!colIdx) rowH = baseH;
    homes.set(card.id, { x: colIdx ? colW + CARD_GAP : 0, y: accY });
    colIdx += 1;
    if (colIdx >= cols) { accY += rowH + CARD_GAP; colIdx = 0; }
  }
  if (colIdx) accY += rowH + CARD_GAP;
  return { homes, cols, colW, height: Math.max(40, accY) };
}

function cardTargets({ id, focusedId, exiting = false }) {
  if (exiting) return { a: 0, o: 0, s: CARD_EXIT_SCALE };
  if (!focusedId) return { a: 0, o: 1, s: 1 };
  if (id === focusedId) return { a: 1, o: 1, s: CARD_FOCUSED_SCALE };
  return { a: 0, o: CARD_RECESSED_OPACITY, s: CARD_RECESSED_SCALE };
}

export { CARD_HEIGHT, CARD_GAP, cardTargets, layoutHomes };
