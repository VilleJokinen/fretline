/**
 * For what a button opens and Esc or a click outside puts away (Menu, Popup): `close(true)` when the focus should go
 * back to `opener`. A press on the opener is left to it: it closes what it opened.
 */
export function dismiss(node: HTMLElement, opener: () => HTMLElement | undefined, close: (back: boolean) => void): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    e.stopPropagation();
    close(true);
  };
  const onDown = (e: PointerEvent) => {
    const at = e.target as Node;
    if (!node.contains(at) && !opener()?.contains(at)) close(false);
  };
  node.addEventListener('keydown', onKey);
  window.addEventListener('pointerdown', onDown, true);
  return () => {
    node.removeEventListener('keydown', onKey);
    window.removeEventListener('pointerdown', onDown, true);
  };
}
