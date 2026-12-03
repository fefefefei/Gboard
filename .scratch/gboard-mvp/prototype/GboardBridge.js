(() => {
  const handler = window.webkit?.messageHandlers?.GboardBridge;
  const pending = new Map();
  const subscribers = new Set();
  let nextId = 0;
  window.GboardBridge = {
    isNative: Boolean(handler),
    request(command, payload = {}) {
      if (!handler) return Promise.reject(new Error('Native GboardBridge unavailable'));
      const id = String(++nextId);
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        try {
          handler.postMessage({ id, command, payload });
        } catch (error) {
          pending.delete(id);
          reject(error);
        }
      });
    },
    subscribe(callback) {
      subscribers.add(callback);
      return () => subscribers.delete(callback);
    },
    receive(message) {
      if (message.event) {
        subscribers.forEach(callback => callback(message.event, message.payload));
        return;
      }
      const request = pending.get(message.id);
      if (!request) return;
      pending.delete(message.id);
      if (message.error) request.reject(new Error(typeof message.error === 'string' ? message.error : message.error.message));
      else request.resolve(message.result);
    }
  };
})();
