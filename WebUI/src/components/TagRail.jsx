import { useRef } from 'react';
import { railPress } from '../../modules/state.js';
import { getTag } from '../../modules/tag.js';
import { Tag } from './Tag.jsx';
import './TagRail.module.css';

// Tag Rail 切片：Overview 左栏的互补状态轨。按压回弹复用生产 railPress 弹簧句柄，
// 待办与已完成互换经 onToggle(keepFocus) 上抛；栏内换装随 #118 Overview 视角接入。
function TagRail({ railKey, label, cards, onToggle }) {
  const paneRef = useRef(null);
  const callbacksRef = useRef({});
  callbacksRef.current = { cards, onToggle };

  const press = event => {
    if (event.button !== 0) return;
    railPress.retarget(0.97);
  };
  const release = () => {
    railPress.retarget(1);
  };
  const toggle = keepFocus => {
    callbacksRef.current.onToggle?.(keepFocus);
  };
  const handleKeyDown = event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      toggle(true);
    }
  };

  return (
    <div
      ref={paneRef}
      className="col-pane compressed"
      data-module="tag-rail"
      role="button"
      tabIndex={0}
      aria-label={label}
      title={label}
      onPointerDown={press}
      onPointerUp={release}
      onPointerCancel={release}
      onPointerLeave={release}
      onClick={event => {
        event.stopPropagation();
        toggle(false);
      }}
      onKeyDown={handleKeyDown}
    >
      <div className="ex-list-scroll" data-scroll="overview-rail">
        <div className="ex-list" data-list="overview-rail" data-rail-key={railKey} aria-hidden="true">
          {cards.map(card => (
            <div key={card.id} className="ex-card rail-card" data-card-id={card.id}>
              <div className="ex-head">
                <Tag tag={getTag(card.tagId)} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export { TagRail };
