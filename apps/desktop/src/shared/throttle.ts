// A trailing throttle that sends the latest value: `poke()` opens a window if none is open, and
// when the window closes `send()` runs once and reads the state as it is then. A value captured
// when the window opened would go stale: changes made inside the window would never be sent.

export function latestEvery(ms: number, send: () => void): { poke(): void; cancel(): void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    poke() {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        send();
      }, ms);
    },
    cancel() {
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
