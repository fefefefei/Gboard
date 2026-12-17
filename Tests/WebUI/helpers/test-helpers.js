// 测试套件共享的确定性时钟、异步排空与事件派发助手。
// 多个套件曾各自复制这些定义（fakeClock ×5、flush ×6、fire ×2、engine0 ×3），
// 行为漂移风险随副本增长，这里收口为唯一实现；套件只注入边界，不模拟被测逻辑。

import { createMotionEngine } from '../../../WebUI/modules/motion.js';

// 让出到宏任务队列的下一轮：排空当前已入队的微任务链（Promise 回调）。
const flush = () => new Promise(resolve => setImmediate(resolve));

// 可控时钟替身：回调不自动执行，测试显式 fire() 或 fireNext()。
// fireNext 按触发顺序推进下一个未取消、未触发过的定时器，避免依赖 timers[i] 下标。
function fakeClock() {
  const timers = [];
  const schedule = (callback, delay) => {
    const timer = {
      callback,
      delay,
      cancelled: false,
      fired: false,
      fire: async () => {
        timer.fired = true;
        if (!timer.cancelled) await callback();
      }
    };
    timers.push(timer);
    return () => { timer.cancelled = true; };
  };
  const fireNext = async () => {
    const timer = timers.find(item => !item.fired && !item.cancelled);
    if (!timer) throw new Error('fakeClock: 没有待触发的定时器');
    await timer.fire();
  };
  return { schedule, timers, fireNext };
}

// 独立可控时间的动效引擎（生产单例留给集成行为测试）
const engine0 = (reduceMotion = false) => createMotionEngine({ reduceMotion });

// 对 StubElement 的监听器表直接派发事件：补默认事件字段（button/key/repeat 与空路由方法），
// 显式传入的字段覆盖默认值。
const fire = (el, type, event = {}) => {
  (el.listeners[type] || []).forEach(fn => fn({
    button: 0, key: '', repeat: false, preventDefault() {}, stopPropagation() {}, ...event
  }));
};

const engineCounts = motion => ({
  handles: motion.handles.size,
  springs: motion.springs.size,
  timers: motion.timers.length,
  frameHooks: motion.frameHooks.size
});

export { flush, fakeClock, engine0, fire, engineCounts };
