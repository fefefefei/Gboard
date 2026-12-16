import { createBoardClient } from './board-client.js';
import { createSeedStore, previewClock, simNow as previewNow } from './preview-store.js';
import { DESIGN_TOKENS } from './design-tokens.js';

const transport = window.GboardBridge.isNative ? window.GboardBridge : null;
const seed = createSeedStore;
const initial = transport ? { ...seed(), rules: [], events: [], tags: [{ id: 'default', color: DESIGN_TOKENS.tagColorDefault, icon: 'circle' }], buckets: { overviewPending: [], overviewCompleted: [], overdue: [], plansRules: [], plansEvents: [], archiveRecords: [], archiveCompleted: [] } } : seed();
const client = createBoardClient({ transport, store: initial, clock: transport ? () => new Date() : previewNow, seed,
  resetClock: () => { previewClock.simOffset = 0; },
  advanceClock: () => { const now = previewNow(); const next = new Date(now); next.setHours(24, 0, 0, 0); previewClock.simOffset += next - now; } });
const simNow = () => client.now();
if (client.capabilities.nativeWindow) document.documentElement.dataset.native = '';

export { client, simNow };
