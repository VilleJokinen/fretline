/** Another gesture's: a slider is dragged sideways and a list of choices is the system's. */
const NOT_OURS = 'input, select, textarea';
/** Further down than this, or this quickly (px a ms), and it goes. */
const FAR = 90;
const QUICK = 0.45;

/**
 * For what lies at the bottom edge (Sheet, and Window's `sheet`): a swipe down puts it away. Not one that begins on a slider
 * or a field, goes sideways, or scrolls a list back to its top: a list that isn't at its top keeps the whole gesture. The
 * handle always moves the sheet. Use it as an attachment.
 */
export const swipeAway = (close: () => void) => (node: HTMLElement) => {
  let from: { x: number; y: number; at: number } | null = null;
  /** The sheet follows the finger. */
  let moving = false;
  let down = 0;

  function scrolled(target: Element): boolean {
    for (let el: Element | null = target; el; el = el === node ? null : el.parentElement) if (el.scrollTop > 0) return true;
    return false;
  }
  function start(e: TouchEvent) {
    const target = e.target as Element;
    if (moving && e.touches.length > 1) back();
    from = null;
    if (e.touches.length > 1 || target.closest(NOT_OURS)) return;
    // What lies over it, like a menu that was opened from it, has its own.
    if (!target.closest('[data-grab]') && scrolled(target)) return;
    from = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY, at: e.timeStamp };
  }
  function move(e: TouchEvent) {
    if (!from) return;
    const [x, y] = [e.touches[0]!.clientX - from.x, e.touches[0]!.clientY - from.y];
    if (!moving) {
      if (Math.max(Math.abs(x), Math.abs(y)) < 4) return;
      // Up or sideways, or the browser scrolls already.
      if (y <= Math.abs(x) || !e.cancelable) return void (from = null);
      moving = true;
      node.style.animation = 'none';
    }
    e.preventDefault();
    down = Math.max(0, y);
    node.style.translate = `0 ${down}px`;
  }
  function end(e: TouchEvent) {
    if (!moving || !from) return;
    const quick = down / Math.max(1, e.timeStamp - from.at) > QUICK && down > 24;
    if (e.type === 'touchend' && (down > Math.min(FAR, node.offsetHeight / 3) || quick)) go();
    else back();
  }
  /** Moves it on from where the finger left it, and then `after`. */
  function glide(to: string, after?: () => void) {
    const began = node.style.translate;
    from = null;
    moving = false;
    node.style.translate = '';
    if (document.documentElement.hasAttribute('data-still')) return after?.();
    const glides = node.animate({ translate: [began, to] }, { duration: 120, easing: 'ease-out', fill: after ? 'forwards' : 'none' });
    if (!after) return;
    glides.onfinish = () => {
      after();
      // A window stays where it is while it is closed.
      setTimeout(() => glides.cancel(), 50);
    };
  }
  const back = () => glide('0 0');
  const go = () => glide('0 100%', close);

  node.addEventListener('touchstart', start, { passive: true });
  node.addEventListener('touchmove', move, { passive: false });
  node.addEventListener('touchend', end);
  node.addEventListener('touchcancel', end);
  return () => {
    node.removeEventListener('touchstart', start);
    node.removeEventListener('touchmove', move);
    node.removeEventListener('touchend', end);
    node.removeEventListener('touchcancel', end);
  };
};
