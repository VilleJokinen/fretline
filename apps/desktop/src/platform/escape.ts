/**
 * Escape on a question asked inside a dialog answers "no" to the question instead of closing the whole
 * dialog. `cancel` returns false when nothing is being asked, and Escape does what it always does.
 * The focus has to be inside the element, so move it into the question when it opens.
 */
export function escapeCancels(node: HTMLElement, cancel: () => boolean | void) {
  let current = cancel;
  const onkeydown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || current() === false) return;
    e.preventDefault();
    e.stopPropagation();
  };
  node.addEventListener('keydown', onkeydown);
  return {
    update: (next: () => boolean | void) => void (current = next),
    destroy: () => node.removeEventListener('keydown', onkeydown),
  };
}
