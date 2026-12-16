import { useId, useLayoutEffect, useRef } from 'react';
import { TOKENS, clamp, engine, f2 } from '../../modules/motion.js';
import { mountGenie, mountGooSplit } from '../../modules/magical-reveal.js';
import { ICONS } from '../../modules/icons.js';
import styles from './MagicalReveal.module.css';

// 复用生产 mountGooSplit 与 mountGenie：goo 分离与 genie 变形的运动状态由共享机制独占，
// 揭示飞行是一条 magicalReveal 句柄；每帧经节点引用写卡片呈现与交互权，React 只渲染目标态。
function MagicalReveal({
  open = false,
  onOpenChange,
  label = '展开',
  anchorLabel = '',
  anchorIcon = '',
  dim = 1,
  alignEnd = false,
  origin = 'bottom left',
  onPresentation,
  children
}) {
  const rootRef = useRef(null);
  const surfaceRef = useRef(null);
  const anchorRef = useRef(null);
  const pullRef = useRef(null);
  const layerRef = useRef(null);
  const cardRef = useRef(null);
  const gooRef = useRef(null);
  const genieRef = useRef(null);
  const flightRef = useRef(null);
  const presentationRef = useRef('1.00');
  const propsRef = useRef({});
  propsRef.current = { open, dim, onPresentation };
  const cardId = useId();

  const captureCard = () => {
    try {
      return Boolean(genieRef.current?.capture(pullRef.current, [anchorRef.current]));
    } catch {
      return false;
    }
  };

  const hideFlight = () => {
    const flight = flightRef.current;
    if (flight) {
      genieRef.current?.hide();
      flight.handle.release();
      flightRef.current = null;
    }
    const card = cardRef.current;
    if (card) {
      card.hidden = true;
      card.inert = true;
    }
    if (presentationRef.current !== '1.00') {
      presentationRef.current = '1.00';
      propsRef.current.onPresentation?.(1);
    }
  };

  const drawFlight = () => {
    const flight = flightRef.current;
    const card = cardRef.current;
    if (!flight || !card || card.hidden) return;
    const wanted = Number(Boolean(propsRef.current.open));
    if (flight.handle.target !== wanted) flight.handle.retarget(wanted);
    const settledOpen = wanted === 1 && !flight.handle.active;
    const progress = clamp(flight.handle.value, 0, 1);
    if (flight.ready && !engine.reduceMotion) {
      if (settledOpen) genieRef.current?.hide();
      else genieRef.current?.draw(1 - progress);
      card.style.visibility = settledOpen ? 'visible' : 'hidden';
      card.inert = !settledOpen;
    } else {
      genieRef.current?.hide();
      card.style.visibility = 'visible';
      card.style.opacity = f2(progress);
      card.style.transform = `translate3d(0, ${f2((1 - progress) * 8)}px, 0) scale(${f2(0.96 + 0.04 * progress)})`;
      card.inert = !wanted;
    }
    const presentation = f2(1 - progress * flight.dim);
    if (presentation !== presentationRef.current) {
      presentationRef.current = presentation;
      propsRef.current.onPresentation?.(Number(presentation));
    }
    // 收起转换 completed 才收尾：旧目标的收尾不落到新目标上
    if (wanted === 0 && !flight.handle.active && flight.handle.value <= 0.01) hideFlight();
  };

  const syncReveal = () => {
    const { open: isOpen, dim: flightDim } = propsRef.current;
    const card = cardRef.current;
    const goo = gooRef.current;
    const genie = genieRef.current;
    let flight = flightRef.current;
    if (isOpen) {
      if (!flight) {
        flight = { dim: flightDim, ready: false, handle: engine.acquire({ value: 0, params: TOKENS.magicalReveal, range: [0, 1] }) };
        flightRef.current = flight;
        card.hidden = false;
        card.style.visibility = 'visible';
        card.style.transform = '';
        card.style.opacity = '';
        flight.ready = !engine.reduceMotion && captureCard();
      } else {
        flight.dim = flightDim;
        if (!card.hidden) {
          // 收起途中重开同一卡片：从当前运动状态反向，genie 口回收向拉出按钮
          if (flight.ready) genie?.retarget(pullRef.current, 1 - flight.handle.value);
        } else {
          card.hidden = false;
          card.style.visibility = 'visible';
          card.style.transform = '';
          card.style.opacity = '';
          flight.ready = !engine.reduceMotion && captureCard();
        }
      }
      flight.handle.retarget(1);
    } else if (flight) {
      flight.handle.retarget(0);
    }
    goo?.(isOpen);
    drawFlight();
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: 机制挂载一次；drawFlight/syncReveal 只经 refs 与 propsRef 读取，闭包行为等价
  useLayoutEffect(() => {
    gooRef.current = mountGooSplit(surfaceRef.current, anchorRef.current, pullRef.current, Number(Boolean(propsRef.current.open)), {}, engine);
    genieRef.current = mountGenie(rootRef.current, cardRef.current, {
      controlsFor: () => surfaceRef.current,
      controlSelector: '.sym-btn'
    });
    const offFlight = engine.onFrame(() => drawFlight());
    syncReveal();
    return () => {
      offFlight();
      const flight = flightRef.current;
      if (flight) {
        flight.handle.release();
        flightRef.current = null;
      }
      gooRef.current?.dispose();
      genieRef.current?.dispose();
      gooRef.current = null;
      genieRef.current = null;
    };
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: 目标变化经 syncReveal 重定运动目标，函数身份随渲染变化但行为等价
  useLayoutEffect(() => {
    syncReveal();
  }, [open, dim]);

  return (
    <div ref={rootRef} className={styles.layer} data-exp-reveal="">
      <div ref={surfaceRef} className={styles.row}>
        <svg className="goo-fluid" aria-hidden="true" />
        <button
          ref={anchorRef}
          type="button"
          className={`sym-btn md ${styles.anchor}`}
          aria-label={anchorLabel}
        >
          {typeof anchorIcon === 'string' ? (
            // biome-ignore lint/security/noDangerouslySetInnerHtml: 图标字符串来自仓库内 icons.js 单一来源，与生产模板同源注入
            <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: anchorIcon }} />
          ) : anchorIcon}
        </button>
        <span className={styles.slot}>
          <button
            ref={pullRef}
            type="button"
            className="sym-btn md goo-pull-btn"
            data-exp-pull=""
            aria-label={label}
            aria-controls={cardId}
            aria-expanded={Boolean(open)}
            onClick={() => onOpenChange?.(!open)}
          >
            {/* biome-ignore lint/security/noDangerouslySetInnerHtml: 图标字符串来自仓库内 icons.js 单一来源，与生产模板同源注入 */}
            <span aria-hidden="true" className={styles.icon} dangerouslySetInnerHTML={{ __html: ICONS.chevronU }} />
          </button>
        </span>
      </div>
      <div ref={layerRef} className={`${styles.cardLayer}${alignEnd ? ` ${styles.alignEnd}` : ''}`}>
        <div
          id={cardId}
          ref={cardRef}
          role="dialog"
          aria-label={label}
          className={styles.card}
          data-exp-card-panel=""
          hidden
          style={{ transformOrigin: origin }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}

export { MagicalReveal };
