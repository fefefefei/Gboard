import { boardState, ui } from './state.js';
import { getTag } from './calendar.js';
import { getTagIconSvg, makeOrbBackground } from './tag.js';
import { ICONS, TAG_ICON_KEYS } from './icons.js';
import { runFlip } from './view-effects.js';
import { isNative } from './environment.js';
import { nativeCommand, reportNativeError } from './native-state.js';
import { renderInspectorOnly } from './inspector.js';
import { TOKENS, clamp, engine, mk } from './motion.js';

function renderTagPickerSection(d) {
    const tpRoot = document.getElementById('tagPickerRoot');
    if (!tpRoot) return;
    const activeColor = ui.tagBarMode === 'recolor-default' ? getTag(boardState.store.tags[0].id).color : ui.newTagColor;
    const isOpen = Boolean(ui.tagBarMode);

    tpRoot.innerHTML = `
      <span class="field-label">Tag</span>
      <div class="tag-zone" id="edTagZone">
        ${boardState.store.tags.map(t => `
          <button type="button" class="tag-icon-pill orb-surface ${ui.tagBarMode !== 'create' && d.tagId === t.id ? 'selected' : ''}" data-tag-id="${t.id}" style="background:${makeOrbBackground(t.color)};">
            ${getTagIconSvg(t.icon)}
          </button>
        `).join('')}
        <button type="button" class="sym-btn sm ${ui.tagBarMode === 'create' ? 'rotate-open' : ''}" id="btnToggleTagCreate" aria-label="新建 Tag">${ICONS.plus}</button>
      </div>

      <div class="editor-collapse ${isOpen ? 'open open-overflow' : ''}" id="tagCreatorCollapse">
        <div class="editor-collapse-inner">
          <div class="tag-creator-bar ${ui.tagBarMode === 'recolor-default' ? 'recolor-only' : ''}" id="tagCreatorBar">
            <div class="compartment" id="compColors">
              <div class="compartment-items" id="quickColorsRow">
                ${boardState.store.tagColors.slice(0, 4).map(c => `<button type="button" class="swatch-dot orb-surface ${activeColor === c ? 'selected' : ''}" data-pick-color="${c}" style="background:${makeOrbBackground(c)};"></button>`).join('')}
              </div>
              <button type="button" class="expand-up-btn ${ui.openTagPopover === 'colors' ? 'open' : ''}" id="btnExpandColors" aria-label="展开颜色">${ICONS.chevronU}</button>
              <div class="picker-popover colors ${ui.openTagPopover === 'colors' ? 'open' : ''}" id="popColors">
                ${boardState.store.tagColors.map(c => `<button type="button" class="swatch-dot orb-surface ${activeColor === c ? 'selected' : ''}" data-pop-color="${c}" style="background:${makeOrbBackground(c)};width:24px;height:24px;"></button>`).join('')}
                <button type="button" class="swatch-add-btn" id="btnAddColor" aria-label="新建颜色">${ICONS.plus}</button>
                <input type="color" id="nativeColorInput" value="${activeColor}" style="position:absolute;left:0;top:0;opacity:0;pointer-events:none;" />
              </div>
            </div>

            <div class="compartment" id="compIcons">
              <div class="compartment-items">
                ${TAG_ICON_KEYS.slice(0, 4).map(k => `<button type="button" class="icon-choice-btn ${ui.newTagIcon === k ? 'selected' : ''}" data-pick-icon="${k}">${getTagIconSvg(k)}</button>`).join('')}
              </div>
              <button type="button" class="expand-up-btn ${ui.openTagPopover === 'icons' ? 'open' : ''}" id="btnExpandIcons" aria-label="展开图标">${ICONS.chevronU}</button>
              <div class="picker-popover icons ${ui.openTagPopover === 'icons' ? 'open' : ''}" id="popIcons">
                ${TAG_ICON_KEYS.map(k => `<button type="button" class="icon-choice-btn ${ui.newTagIcon === k ? 'selected' : ''}" data-pick-icon="${k}" style="width:30px;height:30px;">${getTagIconSvg(k)}</button>`).join('')}
              </div>
            </div>

            <button type="button" class="sym-btn sm primary" id="btnConfirmTagCreate" aria-label="确认">${ICONS.check}</button>
          </div>
        </div>
      </div>
    `;

    const zone = document.getElementById('edTagZone');
    const colEl = document.getElementById('tagCreatorCollapse');
    const barEl = document.getElementById('tagCreatorBar');
    const toggleBtn = document.getElementById('btnToggleTagCreate');
    const popColorsEl = document.getElementById('popColors');
    const popIconsEl = document.getElementById('popIcons');
    const btnExpandColors = document.getElementById('btnExpandColors');
    const btnExpandIcons = document.getElementById('btnExpandIcons');
    const quickColorsRow = document.getElementById('quickColorsRow');
    const nativeColorInput = document.getElementById('nativeColorInput');
    let overflowTimer = null;

    ui.syncTagPicker = () => {
      if (!boardState.store.tags.some(tag => tag.id === d.tagId)) d.tagId = boardState.store.tags[0].id;
      runFlip(zone, '.tag-icon-pill, #btnToggleTagCreate', () => {
        zone.querySelectorAll('[data-tag-id]').forEach(pill => {
          if (!boardState.store.tags.some(tag => tag.id === pill.dataset.tagId)) pill.remove();
        });
        boardState.store.tags.forEach(tag => {
          let pill = [...zone.querySelectorAll('[data-tag-id]')].find(el => el.dataset.tagId === tag.id);
          if (!pill) {
            pill = ui.pendingTagId === tag.id ? document.getElementById('previewTagPill') : null;
            if (pill) {
              pill.removeAttribute('id');
              pill.classList.remove('preview-tag', 'orb-enter');
              d.tagId = tag.id;
            } else {
              pill = document.createElement('button');
              pill.type = 'button';
              pill.className = 'tag-icon-pill orb-surface orb-enter';
              zone.insertBefore(pill, toggleBtn);
            }
            pill.dataset.tagId = tag.id;
            bindTagPill(pill);
          }
          pill.style.background = makeOrbBackground(tag.color);
          pill.innerHTML = getTagIconSvg(tag.icon);
          pill.classList.toggle('selected', d.tagId === tag.id && (!ui.tagBarMode || ui.pendingTagId === tag.id));
        });
      });
      runFlip(popColorsEl, '.swatch-dot, #btnAddColor', () => {
        popColorsEl.querySelectorAll('[data-pop-color]').forEach(swatch => {
          if (!boardState.store.tagColors.includes(swatch.dataset.popColor)) swatch.remove();
        });
        boardState.store.tagColors.forEach(color => {
          if ([...popColorsEl.querySelectorAll('[data-pop-color]')].some(el => el.dataset.popColor === color)) return;
          const swatch = document.createElement('button');
          swatch.type = 'button';
          swatch.className = 'swatch-dot orb-surface orb-enter';
          swatch.dataset.popColor = color;
          swatch.style.cssText = 'width:24px;height:24px;';
          swatch.style.background = makeOrbBackground(color);
          popColorsEl.insertBefore(swatch, document.getElementById('btnAddColor'));
          bindColorSwatch(swatch);
        });
      });
      rebuildQuickColors();
      syncColorSelection();
    };

    function getTargetColor() {
      return ui.tagBarMode === 'recolor-default' ? getTag(boardState.store.tags[0].id).color : ui.newTagColor;
    }

    function syncColorSelection() {
      const cur = getTargetColor();
      tpRoot.querySelectorAll('[data-pick-color]').forEach(b => b.classList.toggle('selected', b.dataset.pickColor === cur));
      tpRoot.querySelectorAll('[data-pop-color]').forEach(b => b.classList.toggle('selected', b.dataset.popColor === cur));
      if (nativeColorInput && /^#[0-9A-Fa-f]{6}$/.test(cur)) nativeColorInput.value = cur;
    }

    function rebuildQuickColors() {
      const cur = getTargetColor();
      quickColorsRow.innerHTML = boardState.store.tagColors.slice(0, 4).map(c =>
        `<button type="button" class="swatch-dot orb-surface ${cur === c ? 'selected' : ''}" data-pick-color="${c}" style="background:${makeOrbBackground(c)};"></button>`
      ).join('');
      quickColorsRow.querySelectorAll('[data-pick-color]').forEach(btn => {
        btn.addEventListener('click', e => {
          e.stopPropagation();
          applyPickedColor(btn.dataset.pickColor);
        });
      });
    }

    function applyPickedColor(hex) {
      if (ui.tagBarMode === 'recolor-default') {
        const defTag = boardState.store.tags[0];
        if (isNative) {
          nativeCommand('upsertTag', { tag: { ...defTag, color: hex } }).catch(reportNativeError);
          return;
        }
        defTag.color = hex;
        const defPill = zone.querySelector(`[data-tag-id="${defTag.id}"]`);
        if (defPill) defPill.style.background = makeOrbBackground(hex);
        ui.lastAction = `recolor-default-tag:${hex}`;
      } else {
        ui.newTagColor = hex;
        const pv = document.getElementById('previewTagPill');
        if (pv) pv.style.background = makeOrbBackground(hex);
        ui.lastAction = `pick-tag-color:${hex}`;
      }
      syncColorSelection();
      renderInspectorOnly();
    }

    function anchorNativeColorInput() {
      const addBtn = document.getElementById('btnAddColor');
      const origin = popColorsEl.getBoundingClientRect();
      const rect = addBtn.getBoundingClientRect();
      nativeColorInput.style.left = `${Math.round(rect.left - origin.left)}px`;
      nativeColorInput.style.top = `${Math.round(rect.top - origin.top)}px`;
    }

    function setOpenPopover(which) {
      ui.openTagPopover = which;
      popColorsEl.classList.toggle('open', which === 'colors');
      popIconsEl.classList.toggle('open', which === 'icons');
      btnExpandColors.classList.toggle('open', which === 'colors');
      btnExpandIcons.classList.toggle('open', which === 'icons');
      if (which === 'colors') anchorNativeColorInput();
    }

    function setBarMode(nextMode) {
      if (overflowTimer) { clearTimeout(overflowTimer); overflowTimer = null; }
      const prevMode = ui.tagBarMode;
      ui.tagBarMode = nextMode;
      toggleBtn.classList.toggle('rotate-open', nextMode === 'create');
      barEl.classList.toggle('recolor-only', nextMode === 'recolor-default');

      if (nextMode === 'create' && prevMode !== 'create') {
        ui.newTagIcon = 'circle';
        tpRoot.querySelectorAll('[data-pick-icon]').forEach(b => b.classList.toggle('selected', b.dataset.pickIcon === ui.newTagIcon));
        zone.querySelectorAll('.tag-icon-pill').forEach(p => p.classList.remove('selected'));
        runFlip(zone, '.tag-icon-pill, #btnToggleTagCreate', () => {
          if (!document.getElementById('previewTagPill')) {
            const pv = document.createElement('button');
            pv.type = 'button';
            pv.id = 'previewTagPill';
            pv.className = 'tag-icon-pill orb-surface preview-tag selected orb-enter';
            pv.style.background = makeOrbBackground(ui.newTagColor);
            pv.innerHTML = getTagIconSvg(ui.newTagIcon);
            zone.insertBefore(pv, toggleBtn);
          }
        });
      } else if (nextMode !== 'create') {
        const existingPv = document.getElementById('previewTagPill');
        if (existingPv) {
          runFlip(zone, '.tag-icon-pill, #btnToggleTagCreate', () => existingPv.remove());
        }
        zone.querySelectorAll('.tag-icon-pill').forEach(p => p.classList.toggle('selected', p.dataset.tagId === d.tagId));
      }

      if (nextMode) {
        syncColorSelection();
        colEl.classList.add('open');
        overflowTimer = setTimeout(() => {
          if (ui.tagBarMode) colEl.classList.add('open-overflow');
        }, 280 / engine.timeScale);
      } else {
        setOpenPopover(null);
        colEl.classList.remove('open-overflow');
        colEl.classList.remove('open');
      }
      renderInspectorOnly();
    }

    function bindTagPill(pill) {
      bindOrbDragDeleteItem(pill, {
        zoneEl: zone,
        outThreshold: 38,
        getBg: el => makeOrbBackground(getTag(el.dataset.tagId).color),
        getGlyphSvg: el => getTagIconSvg(getTag(el.dataset.tagId).icon),
        canDelete: el => !getTag(el.dataset.tagId).isDefault,
        onClick: el => {
          const tagId = el.dataset.tagId;
          const isDef = Boolean(getTag(tagId).isDefault);
          if (isDef && d.tagId === tagId) {
            setBarMode(ui.tagBarMode === 'recolor-default' ? null : 'recolor-default');
            return;
          }
          d.tagId = tagId;
          ui.lastAction = `select-tag:${d.tagId}`;
          if (ui.tagBarMode) setBarMode(null);
          else {
            zone.querySelectorAll('.tag-icon-pill').forEach(p => p.classList.toggle('selected', p.dataset.tagId === d.tagId));
            renderInspectorOnly();
          }
        },
        onDelete: el => {
          const delId = el.dataset.tagId;
          const fallbackId = boardState.store.tags[0].id;
          if (isNative) {
            nativeCommand('deleteTag', { id: delId }).catch(reportNativeError);
            return;
          }
          boardState.store.tags = boardState.store.tags.filter(t => t.id !== delId);
          boardState.store.rules.forEach(r => { if (r.tagId === delId) r.tagId = fallbackId; });
          boardState.store.events.forEach(ev => { if (ev.tagId === delId) ev.tagId = fallbackId; });
          if (d.tagId === delId) d.tagId = fallbackId;
          runFlip(zone, '.tag-icon-pill, #btnToggleTagCreate', () => el.remove());
          zone.querySelectorAll('.tag-icon-pill').forEach(p => p.classList.toggle('selected', p.dataset.tagId === d.tagId));
          ui.lastAction = `drag-delete-tag:${delId}`;
          renderInspectorOnly();
        }
      });
    }

    function bindColorSwatch(btn) {
      bindOrbDragDeleteItem(btn, {
        zoneEl: popColorsEl,
        outThreshold: 26,
        getBg: el => makeOrbBackground(el.dataset.popColor),
        getGlyphSvg: () => '',
        canDelete: () => boardState.store.tagColors.length > 1,
        onClick: el => applyPickedColor(el.dataset.popColor),
        onDelete: el => {
          const delColor = el.dataset.popColor;
          if (isNative) {
            nativeCommand('deleteTagPaletteColor', { color: delColor }).then(() => {
              if (getTargetColor() === delColor) applyPickedColor(boardState.store.tagColors[0]);
            }).catch(reportNativeError);
            return;
          }
          boardState.store.tagColors = boardState.store.tagColors.filter(c => c !== delColor);
          runFlip(popColorsEl, '.swatch-dot, #btnAddColor', () => el.remove());
          if (getTargetColor() === delColor) applyPickedColor(boardState.store.tagColors[0]);
          else syncColorSelection();
          rebuildQuickColors();
          ui.lastAction = `drag-delete-color:${delColor}`;
          renderInspectorOnly();
        }
      });
    }

    zone.querySelectorAll('.tag-icon-pill').forEach(bindTagPill);
    popColorsEl.querySelectorAll('[data-pop-color]').forEach(bindColorSwatch);

    toggleBtn.addEventListener('click', () => {
      setBarMode(ui.tagBarMode === 'create' ? null : 'create');
    });

    btnExpandColors.addEventListener('click', e => {
      e.stopPropagation();
      setOpenPopover(ui.openTagPopover === 'colors' ? null : 'colors');
    });
    btnExpandIcons.addEventListener('click', e => {
      e.stopPropagation();
      setOpenPopover(ui.openTagPopover === 'icons' ? null : 'icons');
    });

    quickColorsRow.querySelectorAll('[data-pick-color]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        applyPickedColor(btn.dataset.pickColor);
      });
    });

    tpRoot.querySelectorAll('[data-pick-icon]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        ui.newTagIcon = btn.dataset.pickIcon;
        tpRoot.querySelectorAll('[data-pick-icon]').forEach(b => b.classList.toggle('selected', b.dataset.pickIcon === ui.newTagIcon));
        const pv = document.getElementById('previewTagPill');
        if (pv) pv.innerHTML = getTagIconSvg(ui.newTagIcon);
      });
    });

    document.getElementById('btnAddColor').addEventListener('click', e => {
      e.stopPropagation();
      anchorNativeColorInput();
      nativeColorInput.click();
    });
    nativeColorInput.addEventListener('change', e => {
      const hex = String(e.target.value || '').toUpperCase();
      if (!hex) return;
      if (isNative) {
        nativeCommand('upsertTagPaletteColor', { color: hex }).then(() => applyPickedColor(hex)).catch(reportNativeError);
        return;
      }
      if (!boardState.store.tagColors.includes(hex)) {
        boardState.store.tagColors.push(hex);
        const addBtn = document.getElementById('btnAddColor');
        runFlip(popColorsEl, '.swatch-dot, #btnAddColor', () => {
          const sw = document.createElement('button');
          sw.type = 'button';
          sw.className = 'swatch-dot orb-surface orb-enter';
          sw.dataset.popColor = hex;
          sw.style.background = makeOrbBackground(hex);
          sw.style.width = '24px';
          sw.style.height = '24px';
          popColorsEl.insertBefore(sw, addBtn);
          bindColorSwatch(sw);
        });
        rebuildQuickColors();
      }
      applyPickedColor(hex);
    });

    document.getElementById('btnConfirmTagCreate').addEventListener('click', () => {
      const id = 'tag_' + Date.now();
      const created = { id, color: ui.newTagColor, icon: ui.newTagIcon };
      if (isNative) {
        ui.pendingTagId = id;
        nativeCommand('upsertTag', { tag: created }).then(() => {
          d.tagId = id;
          ui.pendingTagId = null;
          setBarMode(null);
        }).catch(reportNativeError);
        return;
      }
      boardState.store.tags.push(created);
      d.tagId = id;
      ui.lastAction = `create-tag:${ui.newTagIcon}`;
      const pv = document.getElementById('previewTagPill');
      if (pv) {
        pv.removeAttribute('id');
        pv.classList.remove('preview-tag', 'orb-enter');

        pv.dataset.tagId = id;
        bindTagPill(pv);
      } else {
        const newPill = document.createElement('button');
        newPill.type = 'button';
        newPill.className = 'tag-icon-pill orb-surface selected orb-enter';
        newPill.dataset.tagId = id;
        newPill.style.background = makeOrbBackground(created.color);
        newPill.innerHTML = getTagIconSvg(created.icon);
        runFlip(zone, '.tag-icon-pill, #btnToggleTagCreate', () => zone.insertBefore(newPill, toggleBtn));
        bindTagPill(newPill);
      }
      setBarMode(null);
    });
  }
function returnDraggedOrb(origin, ghost) {
  const from = ghost.getBoundingClientRect();
  const initialOpacity = Number(getComputedStyle(origin).opacity);
  const ghostWidth = ghost.offsetWidth;
  const ring = ghost.querySelector('.tag-drag-ring');
  ring.style.opacity = '0';
  ghost.style.transition = 'none';
  origin.style.opacity = String(initialOpacity);
  origin.classList.add('returning-origin');
  origin.classList.remove('dragging-origin');
  const progress = mk(0, TOKENS.soft);
  progress.t = 1;
  let handoff = 0;

  function finish() {
    origin.classList.remove('returning-origin');
    origin.style.removeProperty('opacity');
    ghost.remove();
    engine.springs.delete(progress);
    engine.frameHooks.delete(draw);
  }

  function draw() {
    if (!origin.isConnected || !origin.getClientRects().length) {
      finish();
      return;
    }
    const to = origin.getBoundingClientRect();
    const interpolate = (start, end) => start + (end - start) * progress.x;
    const width = interpolate(from.width, to.width);
    ghost.style.left = `${interpolate(from.left + from.width / 2, to.left + to.width / 2)}px`;
    ghost.style.top = `${interpolate(from.top + from.height / 2, to.top + to.height / 2)}px`;
    ghost.style.transform = `translate(-50%, -50%) scale(${width / ghostWidth})`;
    handoff = Math.max(handoff, clamp((progress.x - 0.9) / 0.1, 0, 1));
    ghost.style.opacity = String(1 - handoff);
    origin.style.opacity = String(initialOpacity + (1 - initialOpacity) * handoff);
    if (Math.abs(progress.x - 1) < 0.002 && Math.abs(progress.v) < 0.04) finish();
  }

  draw();
  engine.frameHooks.add(draw);
  return finish;
}

function bindOrbDragDeleteItem(el, { zoneEl, outThreshold = 38, getBg, getGlyphSvg, canDelete, onClick, onDelete }) {
  let finishReturn;
  el.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const startX = e.clientX, startY = e.clientY;
    let dragging = false;
    let ghost = null;
    let armStart = null;
    let armed = false;
    let rafId = null;
    const ARM_MS = 450;

    function distOutsideRect(x, y, r) {
      const dx = x < r.left ? r.left - x : (x > r.right ? x - r.right : 0);
      const dy = y < r.top ? r.top - y : (y > r.bottom ? y - r.bottom : 0);
      return Math.hypot(dx, dy);
    }

    function updateArmLoop() {
      if (!dragging || !ghost) return;
      if (armStart !== null && canDelete(el)) {
        const elapsed = (performance.now() - armStart) * engine.timeScale;
        const progress = clamp(elapsed / ARM_MS, 0, 1);
        const circ = 2 * Math.PI * 21.5;
        const ring = ghost.querySelector('.arm-ring');
        if (ring) ring.style.strokeDashoffset = (circ * (1 - progress)).toFixed(2);
        if (progress >= 1 && !armed) {
          armed = true;
          ghost.classList.add('armed');
          const orbEl = ghost.querySelector('.tag-drag-orb');
          if (orbEl) orbEl.innerHTML = ICONS.trash.replace('<svg ', '<svg class="glyph" ');
        }
      }
      rafId = requestAnimationFrame(updateArmLoop);
    }

    function onMove(ev) {
      if (ev.pointerId !== e.pointerId) return;
      const moved = Math.hypot(ev.clientX - startX, ev.clientY - startY);
      if (!dragging && moved >= 6) {
        finishReturn?.();
        finishReturn = null;
        dragging = true;
        el.classList.add('dragging-origin');
        if (zoneEl) zoneEl.classList.add('drag-active');
        ghost = document.createElement('div');
        ghost.className = 'tag-drag-ghost';
        const circ = (2 * Math.PI * 21.5).toFixed(2);
        const rawGlyph = getGlyphSvg(el);
        const glyphHtml = rawGlyph ? rawGlyph.replace('<svg ', '<svg class="glyph" ') : '';
        ghost.innerHTML = `
          <div class="tag-drag-orb orb-surface" style="background:${getBg(el)};">${glyphHtml}</div>
          <svg class="tag-drag-ring" viewBox="0 0 50 50" style="opacity:0;">
            <circle cx="25" cy="25" r="21.5" fill="none" stroke="rgba(255,77,66,0.28)" stroke-width="2.6"></circle>
            <circle class="arm-ring" cx="25" cy="25" r="21.5" fill="none" stroke="#FF4D42" stroke-width="2.6" stroke-dasharray="${circ}" stroke-dashoffset="${circ}" stroke-linecap="round"></circle>
          </svg>
        `;
        document.body.appendChild(ghost);
        rafId = requestAnimationFrame(updateArmLoop);
      }
      if (!dragging || !ghost) return;
      ghost.style.left = ev.clientX + 'px';
      ghost.style.top = ev.clientY + 'px';

      if (!canDelete(el)) return;
      const zr = (zoneEl || el).getBoundingClientRect();
      const outDist = distOutsideRect(ev.clientX, ev.clientY, zr);
      const ringSvg = ghost.querySelector('.tag-drag-ring');

      if (outDist >= outThreshold) {
        if (armStart === null) armStart = performance.now();
        if (ringSvg) ringSvg.style.opacity = '1';
      } else {
        armStart = null;
        if (armed) {
          armed = false;
          ghost.classList.remove('armed');
          const rawGlyph = getGlyphSvg(el);
          const orbEl = ghost.querySelector('.tag-drag-orb');
          if (orbEl) orbEl.innerHTML = rawGlyph ? rawGlyph.replace('<svg ', '<svg class="glyph" ') : '';
        }
        if (ringSvg) ringSvg.style.opacity = '0';
      }
    }

    function cleanup() {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    }

    function onUp(ev) {
      if (ev.pointerId !== e.pointerId) return;
      cleanup();
      if (zoneEl) zoneEl.classList.remove('drag-active');
      const cancelled = ev.type === 'pointercancel';
      if (!dragging) {
        if (!cancelled) onClick?.(el);
        return;
      }
      if (!cancelled && armed && ghost && canDelete(el)) {
        ghost.classList.add('poof-out');
        setTimeout(() => ghost && ghost.remove(), 240);
        if (onDelete) onDelete(el);
      } else if (ghost) {
        if (armed) {
          ghost.classList.remove('armed');
          const rawGlyph = getGlyphSvg(el);
          ghost.querySelector('.tag-drag-orb').innerHTML = rawGlyph ? rawGlyph.replace('<svg ', '<svg class="glyph" ') : '';
        }
        finishReturn = returnDraggedOrb(el, ghost);
      }
    }

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });
}

function closeOpenTagPopoverInPlace() {
  ui.openTagPopover = null;
  document.getElementById('popColors')?.classList.remove('open');
  document.getElementById('popIcons')?.classList.remove('open');
  document.getElementById('btnExpandColors')?.classList.remove('open');
  document.getElementById('btnExpandIcons')?.classList.remove('open');
}

export { renderTagPickerSection, closeOpenTagPopoverInPlace };
