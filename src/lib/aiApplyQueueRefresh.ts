const channelName = "talentos-ai-apply-changed";

// Only a wake-up signal crosses tabs. Each page re-reads its own authorized view.
export function notifyAiApplyQueue() {
  try {
    const channel = new BroadcastChannel(channelName);
    channel.postMessage("refresh");
    channel.close();
  } catch { /* Restricted browser contexts still poll. */ }
}

export function watchAiApplyQueue(refresh: () => Promise<void>, interval: number) {
  let stopped = false;
  let running = false;
  let pending = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let channel: BroadcastChannel | undefined;
  async function wake() {
    clearTimeout(timer);
    if (stopped || document.hidden) return;
    if (running) {
      pending = true;
      return;
    }
    running = true;
    try {
      await refresh();
    } finally {
      running = false;
      if (!stopped && !document.hidden) timer = setTimeout(wake, pending ? 0 : interval);
      pending = false;
    }
  }
  try {
    channel = new BroadcastChannel(channelName);
    channel.onmessage = wake;
  } catch { /* Polling and foreground refresh remain available. */ }
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("online", wake);
  window.addEventListener("focus", wake);
  void wake();
  return () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", wake);
    window.removeEventListener("online", wake);
    window.removeEventListener("focus", wake);
    channel?.close();
  };
}
