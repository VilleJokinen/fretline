import { CONTROLS, nowhere, works } from './focus.ts';

/**
 * For a window, and Settings on its page: when the control that has the focus goes away, the focus goes to the nearest one that
 * is there now, so that the keyboard goes on from the same place. One that is only off while something is done gets it back.
 * What a window does itself about it comes first. Returns what ends it.
 */
export function keepFocus(root: HTMLElement): () => void {
  let at: HTMLElement | null = null;
  /** What it lies in, from the inside out, and where in it. */
  let path: { box: Element; i: number }[] = [];
  let soon: ReturnType<typeof setTimeout> | undefined;

  function note(el: HTMLElement) {
    if (el === root) return;
    at = el;
    path = [];
    for (let child: Element = el; child !== root && child.parentElement; child = child.parentElement)
      path.push({ box: child.parentElement, i: [...child.parentElement.children].indexOf(child) });
  }
  function nearest(): HTMLElement | undefined {
    for (const { box, i } of path) {
      if (!root.contains(box)) continue;
      const in_ = (some: Element[]) =>
        some.flatMap((c) => [...(c.matches(CONTROLS) ? [c] : []), ...c.querySelectorAll(CONTROLS)] as HTMLElement[]).filter(works);
      const children = [...box.children];
      const all = [...in_(children.slice(i)), ...in_(children.slice(0, i)).reverse()];
      // Not one that deletes, when there is another.
      const next = all.find((c) => !c.matches('.danger')) ?? all[0];
      if (next) return next;
    }
  }
  function look(late = false) {
    clearTimeout(soon);
    if (!at || (!nowhere() && document.activeElement !== at)) return;
    if (works(at)) return at.focus();
    if (root.contains(at) && !late) return void (soon = setTimeout(() => look(true), 800));
    nearest()?.focus();
  }
  const onFocus = (e: FocusEvent) => note(e.target as HTMLElement);
  // A press beside the controls takes the focus from them on purpose.
  const onDown = (e: PointerEvent) => {
    if (!at?.contains(e.target as Node)) at = null;
  };
  const seen = new MutationObserver(() => {
    clearTimeout(soon);
    soon = setTimeout(look);
  });
  root.addEventListener('focusin', onFocus);
  window.addEventListener('pointerdown', onDown, true);
  seen.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled', 'hidden'] });
  if (document.activeElement instanceof HTMLElement && root.contains(document.activeElement)) note(document.activeElement);
  return () => {
    clearTimeout(soon);
    seen.disconnect();
    root.removeEventListener('focusin', onFocus);
    window.removeEventListener('pointerdown', onDown, true);
  };
}
