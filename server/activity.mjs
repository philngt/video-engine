// Telegram clears an action after a message and expires it within five seconds.
// One best-effort heartbeat per chat, even when multiple workers are rendering.
export function chatActivity(api, chatId, signal) {
  const active = new Map();
  let timer, inflight, lastAction, refreshAt = 0, blockedUntil = 0;

  function stop() {
    clearTimeout(timer);
    inflight?.abort();
    lastAction = undefined;
    refreshAt = 0;
  }

  function update() {
    clearTimeout(timer);
    if (signal.aborted || !active.size || !api.sendChatAction) return stop();
    if (inflight) return;
    const action = [...active.values()].includes('upload_video') ? 'upload_video' : 'typing';
    const next = Math.max(blockedUntil, action === lastAction ? refreshAt : 0);
    if (next > Date.now()) {
      timer = setTimeout(update, next - Date.now());
      timer.unref?.();
      return;
    }
    lastAction = action;
    refreshAt = Date.now() + 3800;
    inflight = new AbortController();
    void pulse(action, inflight);
  }

  async function pulse(action, controller) {
    try {
      await api.sendChatAction(chatId, action, controller.signal);
    } catch (error) {
      // An unavailable indicator must never delay a reply, upload or cancellation.
      if (error?.retryAfter > 0) blockedUntil = Date.now() + error.retryAfter * 1000;
      else if (!controller.signal.aborted) blockedUntil = Date.now() + 4000;
    } finally {
      inflight = undefined;
      update();
    }
  }

  signal.addEventListener('abort', stop, { once: true });
  return {
    set(id, action) {
      if (action) active.set(id, action);
      else active.delete(id);
      update();
    },
    messageSent() {
      if (!active.size) return;
      refreshAt = Math.min(refreshAt, Date.now() + 650);
      update();
    },
  };
}
