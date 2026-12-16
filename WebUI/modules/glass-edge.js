import { engine } from './motion.js';

// 玻璃表面清单在装配时扫描（initGlassEdges）；装配前 updateGlassEdges 直接跳过。
let glassSelector = null;
const glassTurns = new WeakMap();
const glassTurnLimit = 26;
const glassTurnFalloff = 96;
let glassFrame = 0;
let glassPointer = null;
function glassTurn(rect) {
  if (!glassPointer || engine.reduceMotion) return 0;
  const dx = glassPointer.x - rect.left - rect.width / 2;
  const dy = glassPointer.y - rect.top - rect.height / 2;
  const tangent = (dx + dy) / Math.SQRT2;
  return Math.round(glassTurnLimit * tangent / (Math.hypot(dx, dy) + glassTurnFalloff));
}
function updateGlassEdges() {
  glassFrame = 0;
  if (!glassSelector) return;
  const changes = [];
  document.querySelectorAll(glassSelector).forEach(el => {
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const turn = describeGlassEdge(el, rect).turn;
    if (glassTurns.get(el) !== turn) changes.push([el, turn]);
  });
  for (const [el, turn] of changes) {
    glassTurns.set(el, turn);
    el.style.setProperty('--glass-edge-turn', `${turn}deg`);
  }
}
function scheduleGlassEdges() { if (!glassFrame) glassFrame = requestAnimationFrame(updateGlassEdges); }
function setGlassPointer(point) {
  glassPointer = point;
  if (!engine.reduceMotion) scheduleGlassEdges();
}
function resetGlassMotion() {
  glassPointer = null;
  scheduleGlassEdges();
}
const refreshGlass = () => { if (glassPointer && !engine.reduceMotion) scheduleGlassEdges(); };

// 装配入口：扫描玻璃表面清单并接上指针来源。指针来源由 composition root 注入——
// 原生宿主传 client.subscribe 订阅 glassPointerDidMove，浏览器预览/展示环境不传参走
// DOM pointermove——本模块（L1 公共机制）因此不依赖数据/传输层。
function initGlassEdges({ nativePointer = null } = {}) {
  glassSelector = [...document.styleSheets].flatMap(sheet => {
    try { return [...sheet.cssRules]; } catch { return []; }
  }).find(rule => rule.style?.getPropertyValue('--glass-edge') === '1')?.selectorText.replace(/::before$/, '');
  if (nativePointer) {
    nativePointer((event, point) => {
      if (event === 'glassPointerDidMove') setGlassPointer(point);
    });
  } else {
    document.addEventListener('pointermove', event => setGlassPointer({ x: event.clientX, y: event.clientY }), { passive: true });
    document.documentElement.addEventListener('pointerleave', resetGlassMotion);
  }
  const glassBoard = document.getElementById('boardWindow');
  new MutationObserver(records => {
    if (records.some(record => [...record.addedNodes].some(node => node.nodeType === Node.ELEMENT_NODE))) refreshGlass();
  }).observe(glassBoard, { childList: true, subtree: true });
  glassBoard.addEventListener('scroll', refreshGlass, { capture: true, passive: true });
  window.addEventListener('resize', refreshGlass);
}

function describeGlassEdge(element, rect) {
  const style = getComputedStyle(element, '::before');
  const turn = glassTurn(rect);
  const angle = parseFloat(style.getPropertyValue('--glass-edge-angle'));
  return {
    enabled: style.getPropertyValue('--glass-edge') === '1', turn,
    clear: style.getPropertyValue('--glass-edge-clear').trim(),
    layers: ['ambient', 'glint'].map(layer => ({
      angle: angle + (layer === 'glint' ? turn : 0),
      color: style.getPropertyValue(`--glass-edge-${layer}-color`).trim(),
      spread: parseFloat(style.getPropertyValue(`--glass-edge-${layer}-spread`)) / 100
    }))
  };
}

export { describeGlassEdge, initGlassEdges, resetGlassMotion, setGlassPointer };
