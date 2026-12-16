import { ICONS } from './icons.js';
import { TOKENS, clamp, engine, f2 } from './motion.js';
import { renderInspectorOnly } from './inspector.js';
import { ui } from './state.js';

let perspectiveDock;
const PERSPECTIVE_VIEWS = [
  { key: 'overview', label: '今日', icon: ICONS.overview },
  { key: 'plans', label: '计划', icon: ICONS.calendar },
  { key: 'archive', label: '归档', icon: ICONS.archive }
];

// dom 缺省走生产 index.html 骨架并自行创建页签；React 宿主经 dom 注入同构骨架与页签。
function mountPerspectiveDock({ switchWindowView, dom } = {}) {
  if (perspectiveDock) perspectiveDock.dispose();
  const VIEWS = PERSPECTIVE_VIEWS;
  const TAB = 40, GAP = 4, N = VIEWS.length, TW = N * TAB + (N - 1) * GAP;
  const COL_W = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--perspective-size')), EXP_W = TW + 8;
  const cx = i => TAB / 2 + i * (TAB + GAP);

  const dock = dom?.dock ?? document.getElementById('viewDock');
  const bg = dom?.bg ?? document.getElementById('viewDockBg');
  const mask = dom?.mask ?? document.getElementById('viewDockMask');
  const track = dom?.track ?? document.getElementById('viewDockTrack');
  const baseIcons = dom?.baseIcons ?? document.getElementById('viewBaseIcons');
  const topIcons = dom?.topIcons ?? document.getElementById('viewTopIcons');
  const ind = dom?.ind ?? document.getElementById('viewInd');

  let btns;
  let tops;
  if (dom?.buttons) {
    btns = dom.buttons;
    tops = dom.tops;
  } else {
    VIEWS.forEach(v => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-label', v.label);
      b.innerHTML = v.icon;
      baseIcons.appendChild(b);

      const d = document.createElement('div');
      d.innerHTML = v.icon;
      topIcons.appendChild(d);
    });
    btns = [...baseIcons.children];
    tops = [...topIcons.children];
  }

  const L = engine.acquire({ value: cx(0) - TAB / 2, params: TOKENS.dockLead });
  const R = engine.acquire({ value: cx(0) + TAB / 2, params: TOKENS.dockLead });
  const W = engine.acquire({ value: COL_W, params: TOKENS.dockOpenW });
  const stripX = engine.acquire({ value: 0, params: TOKENS.dockOpenW });
  const pops = btns.map(() => engine.acquire({ value: 1, params: TOKENS.dockPop }));
  const idle = engine.acquire({ value: 0, params: TOKENS.dockClose });

  let active = 0;
  let expanded = false;
  let hoverIdx = -1;
  let layoutW = COL_W;
  btns[active].setAttribute('aria-selected', 'true');

  const impulse = (handle, delta) => {
    if (!delta) return;
    handle.cancel();
    handle.retarget(handle.t, { velocity: handle.v + delta });
  };

  // 空闲收起是转换作用域会话：重新计时即作废上一次会话，其延迟回调随之失效
  function resetIdleTimer() {
    idle.cancel();
    if (!expanded) return;
    idle.retarget(1);
    idle.after(TOKENS.dockIdle, () => setExpanded(false));
  }

  function moveIndicator(i) {
    const center = cx(i);
    const dir = Math.sign(center - (L.x + R.x) / 2);
    const [leftParams, rightParams] = dir === 0
      ? [TOKENS.dockSnap, TOKENS.dockSnap]
      : dir > 0 ? [TOKENS.dockTrail, TOKENS.dockLead] : [TOKENS.dockLead, TOKENS.dockTrail];
    L.retarget(center - TAB / 2, { params: leftParams });
    R.retarget(center + TAB / 2, { params: rightParams });
  }

  function setExpanded(v) {
    idle.cancel();
    if (v === expanded) return;
    expanded = v;
    dock.classList.toggle('expanded', v);
    if (!v) hoverIdx = -1;
    if (v) {
      W.retarget(EXP_W, { params: TOKENS.dockOpenW });
      stripX.retarget(0, { params: TOKENS.dockOpenW });
      engine.setActiveToken('--dock-open-w(340,21)');
      resetIdleTimer();
    } else {
      W.retarget(COL_W, { params: TOKENS.dockClose });
      stripX.retarget(-active * (TAB + GAP), { params: TOKENS.dockStripClose });
      engine.setActiveToken('--dock-close(340,21)');
    }
    impulse(pops[active], -2.2);
    renderInspectorOnly();
  }

  function selectIndex(i, keepOpen = true) {
    i = clamp(i, 0, N - 1);
    active = i;
    moveIndicator(i);
    impulse(pops[i], -3.2);
    btns.forEach((b, j) => b.setAttribute('aria-selected', j === i));
    switchWindowView(VIEWS[i].key);
    if (expanded && keepOpen) {
      resetIdleTimer();
    } else if (!expanded) {
      stripX.retarget(-active * (TAB + GAP));
    }
  }

  dock.addEventListener('click', e => {
    if (!expanded && !e.target.closest('button')) btns[active].click();
  });

  btns.forEach((b, i) => {
    b.addEventListener('pointerenter', () => { hoverIdx = i; });
    b.addEventListener('pointerleave', () => { if (hoverIdx === i) hoverIdx = -1; });
    b.addEventListener('click', e => {
      e.stopPropagation();
      if (ui.view !== VIEWS[active].key) {
        switchWindowView(VIEWS[active].key);
        setExpanded(false);
        return;
      }
      if (!expanded) {
        setExpanded(true);
        return;
      }
      if (i === active && ui.view === VIEWS[i].key) {
        setExpanded(false);
      } else {
        selectIndex(i, true);
      }
    });
  });

  function frameRender() {
    const visW = Math.max(COL_W, W.x);
    layoutW = expanded ? visW : Math.min(layoutW, visW);
    btns.forEach((btn, i) => { btn.tabIndex = expanded || i === active ? 0 : -1; });
    dock.style.width = f2(layoutW) + 'px';
    mask.style.width = f2(visW) + 'px';
    bg.style.width = f2(visW) + 'px';
    if (W.x < COL_W) {
      const under = clamp((COL_W - W.x) / COL_W, 0, 0.30);
      const sx = 1 - under * 0.42;
      const sy = 1 + under * 0.28;
      const tf = `scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
      bg.style.transform = tf;
      mask.style.transform = tf;
    } else {
      bg.style.transform = 'scale(1, 1)';
      mask.style.transform = 'scale(1, 1)';
    }
    const minStripX = -active * (TAB + GAP);
    const maxStripX = Math.max(minStripX, visW - 8 - active * (TAB + GAP) - TAB);
    const renderStripX = expanded ? stripX.x : clamp(stripX.x, minStripX, maxStripX);
    track.style.transform = `translateX(${f2(renderStripX)}px)`;

    let l = L.x, r = R.x;
    if (r < l) [l, r] = [r, l];
    const iw = Math.max(r - l, 20);
    const ih = TAB * clamp(1 / Math.sqrt(iw / TAB), 0.68, 1.08);
    const top = (TAB - ih) / 2;
    ind.style.width = f2(iw) + 'px';
    ind.style.height = f2(ih) + 'px';
    ind.style.borderRadius = f2(ih / 2) + 'px';
    ind.style.transform = `translate3d(${f2(l)}px,${f2(top)}px,0)`;
    topIcons.style.clipPath = `inset(${f2(top)}px ${f2(TW - l - iw)}px ${f2(TAB - top - ih)}px ${f2(l)}px round ${f2(ih / 2)}px)`;

    pops.forEach((p, i) => {
      const lift = expanded && hoverIdx === i ? 1.08 : 1;
      const t = `scale(${(p.x * lift).toFixed(4)})`;
      btns[i].firstChild.style.transform = t;
      tops[i].firstChild.style.transform = t;
    });
  }

  perspectiveDock = {
    isExpanded: () => expanded,
    selectedKey: () => VIEWS[active].key,
    setExpanded,
    selectKey(key, keepOpen = false) {
      const idx = VIEWS.findIndex(v => v.key === key);
      if (idx >= 0) selectIndex(idx, keepOpen);
    },
    frameRender,
    dispose() {
      [L, R, W, stripX, idle, ...pops].forEach(handle => handle.release());
    },
    // 只读运动观察：供行为测试与展示环境查看当前值、速度、目标与转换状态
    inspect: () => ({ L, R, W, stripX, pops, idle }),
    telemetry: () => ({ w: W.x, stripX: stripX.x, expanded })
  };

}

export { PERSPECTIVE_VIEWS, perspectiveDock, mountPerspectiveDock };
