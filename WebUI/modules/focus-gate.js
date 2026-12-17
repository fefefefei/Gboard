// 退出与确认反馈的公共帧闸门：各视角控制器登记在途退场，组合根据此延迟重建视图与套用权威快照。
const providers = new Set();

function registerExitProvider(provider) {
  providers.add(provider);
  return () => providers.delete(provider);
}

function hasPendingExits() {
  for (const provider of providers) {
    if (provider.count() > 0) return true;
  }
  return false;
}

function flushPendingExits() {
  for (const provider of [...providers]) provider.flush();
}

export { registerExitProvider, hasPendingExits, flushPendingExits };
