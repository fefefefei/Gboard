// React state 逐帧驱动实验用的纯 JS 弹簧积分器。
// 与 WebUI/modules/motion.js 的积分路径保持同一常数与子步划分，便于逐帧对比；
// 状态字段使用 value/velocity/target 命名，避免与运动引擎句柄字段混淆。
const SUBSTEPS = 4;
const SETTLE_POSITION = 1e-3;
const SETTLE_VELOCITY = 2e-2;
const FRAME_SETTLED_POSITION = 0.01;
const FRAME_SETTLED_VELOCITY = 0.04;

function createSpring({ value = 0, params = [400, 30] } = {}) {
  const [k, c] = params;
  return { value, velocity: 0, target: value, k, c, active: false, revision: 0 };
}

// 目标未变时不重定（与 legacy aim 幂等语义一致）；否则创建新的在途转换并递增值版。
function retargetSpring(spring, target, { velocity } = {}) {
  if (spring.active && spring.target === target) return false;
  if (velocity !== undefined) spring.velocity = velocity;
  spring.target = target;
  spring.active = true;
  spring.revision += 1;
  return true;
}

function settleSpring(spring, target) {
  if (target !== undefined) spring.target = target;
  spring.value = spring.target;
  spring.velocity = 0;
  spring.active = false;
  spring.revision += 1;
}

function stepSpring(spring, dt, reduceMotion) {
  if (!spring.active) return false;
  const effC = reduceMotion ? 2 * Math.sqrt(spring.k) : spring.c;
  const step = dt / SUBSTEPS;
  for (let i = 0; i < SUBSTEPS; i += 1) {
    const acceleration = -spring.k * (spring.value - spring.target) - effC * spring.velocity;
    spring.velocity += acceleration * step;
    spring.value += spring.velocity * step;
  }
  const scale = Math.max(1, Math.abs(spring.target));
  if (Math.abs(spring.value - spring.target) <= SETTLE_POSITION * scale
      && Math.abs(spring.velocity) <= SETTLE_VELOCITY * scale) {
    spring.value = spring.target;
    spring.velocity = 0;
    spring.active = false;
  }
  return true;
}

const frameSettled = spring =>
  Math.abs(spring.value - spring.target) < FRAME_SETTLED_POSITION
  && Math.abs(spring.velocity) < FRAME_SETTLED_VELOCITY;

const frameSettledHandle = handle =>
  Math.abs(handle.x - handle.t) < FRAME_SETTLED_POSITION
  && Math.abs(handle.v) < FRAME_SETTLED_VELOCITY;

export { createSpring, retargetSpring, settleSpring, stepSpring, frameSettled, frameSettledHandle };
