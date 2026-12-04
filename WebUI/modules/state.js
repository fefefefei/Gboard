import { DEFAULT_TAG_COLORS } from './icons.js';
import { TOKENS, mk } from './motion.js';
import { isNative } from './environment.js';
import { createSeedStore } from './preview-store.js';

const ui = {
  view: 'overview',
  prevView: 'overview',
  activeCol: 'pending',
  inspectorOpen: false,
  focusedId: null,
  editorDraft: null,
  tagBarMode: null,
  newTagColor: DEFAULT_TAG_COLORS[3],
  newTagIcon: 'circle',
  openTagPopover: null,
  lastAction: 'init'
};

const railPress = mk(1, TOKENS.soft);
const viewLayers = new Map();

const nativeState = { systemAppearance: null, notificationPermission: null, dataDirectory: '', nativeMutationCount: 0, deferredNativeState: null };

const viewState = { pendingConfirmations: 0, deferredView: null, deferredColumn: null, activePane: null, columnEntering: false, lastOverdue: '' };

const boardState = { store: isNative ? {
  tags: [{ id: 'default', color: '#8E8E93', icon: 'circle', isDefault: true }],
  rules: [], events: [], tagColors: [...DEFAULT_TAG_COLORS],
  prefs: { hotkey: '', displayAnchor: '常驻显示器', archivePurgeDays: 0, theme: 'system', launchAtLogin: false }
} : createSeedStore() };

export { ui, railPress, viewLayers, nativeState, viewState, boardState };
