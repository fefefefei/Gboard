import { TOKENS, engine } from './motion.js';
import { client } from './environment.js';

const ui = {
  view: 'overview',
  prevView: 'overview',
  activeCol: 'pending',
  inspectorOpen: false,
  focusedId: null,
  editorDraft: null,
  lastAction: 'init'
};

const railPress = engine.acquire({ value: 1, params: TOKENS.soft });
const viewLayers = new Map();

const nativeState = { systemAppearance: null, notificationPermission: null, dataDirectory: '', sourceCommit: 'preview', nativeMutationCount: 0, deferredNativeState: null };

const viewState = { pendingConfirmations: 0, deferredView: null, deferredColumn: null, activePane: null, columnEntering: false, lastOverdue: '' };

const boardState = { store: client.snapshot() };

export { ui, railPress, viewLayers, nativeState, viewState, boardState };
