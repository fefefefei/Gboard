import { ICONS } from './icons.js';
import { TOKENS, clamp, engine, f2, mk, tune } from './motion.js';
import { renderInspectorOnly } from './inspector.js';
import { switchWindowView } from './desktop-board.js';
import { boardState, ui } from './state.js';

let perspectiveDock;
function mountPerspectiveDock() {
  const VIEWS = [
    { key: 'overview', label: '今日', icon: ICONS.overview },
    { key: 'plans', label: '计划', icon: ICONS.calendar },
    { key: 'archive', label: '归档', icon: ICONS.archive }
  ];
  const TAB = 40, GAP = 4, N = VIEWS.length, TW = N * TAB + (N - 1) * GAP;
  const COL_W = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--perspective-size')), EXP_W = TW + 8;
  const cx = i => TAB / 2 + i * (TAB + GAP);

  const dock = document.getElementById('viewDock');
  const bg = document.getElementById('viewDockBg');
  const mask = document.getElementById('viewDockMask');
  const track = document.getElementById('viewDockTrack');
  const baseIcons = document.getElementById('viewBaseIcons');
  const topIcons = document.getElementById('viewTopIcons');
  const ind = document.getElementById('viewInd');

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
  const btns = [...baseIcons.children];
  const tops = [...topIcons.children];

  const L = mk(cx(0) - TAB / 2, TOKENS.dockLead);
  const R = mk(cx(0) + TAB / 2, TOKENS.dockLead);
  const W = mk(COL_W, TOKENS.dockOpenW);
  const stripX = mk(0, TOKENS.dockOpenW);
  const pops = btns.map(() => mk(1, TOKENS.dockPop));

  let active = 0;
  let expanded = false;
  let hoverIdx = -1;
  let idleTimer = null;
  let layoutW = COL_W;
  btns[active].setAttribute('aria-selected', 'true');

  function resetIdleTimer() {
    if (idleTimer) clearTimeout(idleTimer);
    if (!expanded) return;
    idleTimer = setTimeout(() => {
      setExpanded(false);
    }, 3000 / engine.timeScale);
  }

  function moveIndicator(i) {
    const center = cx(i);
    const dir = Math.sign(center - (L.x + R.x) / 2);
    if (dir === 0) { tune(L, 600, 44); tune(R, 600, 44); }
    else {
      const [l, r] = dir > 0 ? [TOKENS.dockTrail, TOKENS.dockLead] : [TOKENS.dockLead, TOKENS.dockTrail];
      tune(L, ...l); tune(R, ...r);
    }
    L.t = center - TAB / 2;
    R.t = center + TAB / 2;
  }

  function setExpanded(v) {
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
    if (v === expanded) return;
    expanded = v;
    dock.classList.toggle('expanded', v);
    if (!v) hoverIdx = -1;
    if (v) {
      tune(W, ...TOKENS.dockOpenW);
      tune(stripX, ...TOKENS.dockOpenW);
      W.t = EXP_W;
      stripX.t = 0;
      engine.activeToken = '--dock-open-w(340,21)';
      resetIdleTimer();
    } else {
      tune(W, ...TOKENS.dockClose);
      tune(stripX, ...TOKENS.dockStripClose);
      W.t = COL_W;
      stripX.t = -active * (TAB + GAP);
      engine.activeToken = '--dock-close(340,21)';
    }
    pops[active].v -= 2.2;
    renderInspectorOnly();
  }

  function selectIndex(i, keepOpen = true) {
    i = clamp(i, 0, N - 1);
    active = i;
    moveIndicator(i);
    pops[i].v -= 3.2;
    btns.forEach((b, j) => b.setAttribute('aria-selected', j === i));
    switchWindowView(VIEWS[i].key);
    if (expanded && keepOpen) {
      resetIdleTimer();
    } else if (!expanded) {
      stripX.t = -active * (TAB + GAP);
    }
  }

  function updateBadges() {
    const arcCount = boardState.store.rules.filter(r => r.status === 'archived').length + boardState.store.events.filter(e => e.status === 'archived').length;
    btns[VIEWS.findIndex(view => view.key === 'archive')].classList.toggle('has-dot', arcCount > 0);
  }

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

  updateBadges();
  perspectiveDock = {
    isExpanded: () => expanded,
    selectedKey: () => VIEWS[active].key,
    setExpanded,
    selectKey(key, keepOpen = false) {
      const idx = VIEWS.findIndex(v => v.key === key);
      if (idx >= 0) selectIndex(idx, keepOpen);
    },
    updateBadges,
    frameRender,
    telemetry: () => ({ w: W.x, stripX: stripX.x, expanded })
  };

}

export { perspectiveDock, mountPerspectiveDock };
