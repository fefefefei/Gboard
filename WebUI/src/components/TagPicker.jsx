import { useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { ICONS } from '../../modules/icons.js';
import { ui } from '../../modules/state.js';
import { mountTagPickerSection, TAG_PICKER } from '../../modules/tag-picker.js';
import './TagPicker.module.css';

// Tag Picker 切片：标签轨骨架（轨道与新建入口）由 React 承载；标签球装配、环形重排、
// 拖拽删除与编辑手势全部复用生产 mountTagPickerSection，运动句柄由共享机制独占。
function TagPicker({ draft }) {
  const zoneRef = useRef(null);

  useLayoutEffect(() => {
    const zone = zoneRef.current;
    const dispose = mountTagPickerSection(zone, draft);
    const sync = ui.syncTagPicker;
    return () => {
      dispose();
      // 卸载后撤销本节的同步登记：迟到的 Tag 写入不再驱动已脱离的轨道取新弹簧句柄
      if (ui.syncTagPicker === sync) ui.syncTagPicker = null;
    };
  }, [draft]);

  return (
    <div
      ref={zoneRef}
      className="tag-zone"
      id="edTagZone"
      data-module="tag-picker"
      data-exp-tag-picker=""
      style={{ '--tag-picker-size': `${TAG_PICKER.size}px` }}
    >
      <button
        type="button"
        className="sym-btn sm"
        id="btnToggleTagCreate"
        aria-label="新建 Tag"
        // biome-ignore lint/security/noDangerouslySetInnerHtml: 图标字符串来自仓库内 icons.js 单一来源，与生产模板同源注入
        dangerouslySetInnerHTML={{ __html: ICONS.plus }}
      />
    </div>
  );
}

// 迁移期挂载桥（#119 收口）：legacy 渲染点临时挂 React 根；flushSync 保证挂载后的
// 同步查询与焦点定位看到已提交的标签轨。结构化替身宿主（直测）没有 React 渲染面。
function mountTagPickerSlot(slot, draft) {
  if (!slot || slot.nodeType !== 1) return { dispose() {} };
  const root = createRoot(slot);
  const render = () => flushSync(() => root.render(<TagPicker draft={draft} />));
  render();
  return {
    dispose() {
      root.unmount();
      slot.textContent = '';
    }
  };
}

export { mountTagPickerSlot, TagPicker };
