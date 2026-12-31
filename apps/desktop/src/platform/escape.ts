/** The questions and steps there are. Escape is for the innermost one that is open. */
const open: { node: HTMLElement; scope: HTMLElement; cancel: (e: KeyboardEvent) => boolean | void }[] = [];

const depth = (el: Element | null): number => (el ? 1 + depth(el.parentElement) : 0);

function answer(e: KeyboardEvent, scope: HTMLElement): void {
  if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return;
  for (const q of open.filter((x) => x.scope === scope).sort((a, b) => depth(b.node) - depth(a.node))) {
    if (q.cancel(e) === false) continue;
    e.preventDefault();
    e.stopPropagation();
    return;
  }
}

/**
 * Escape on a question asked inside a window or Settings answers "no" to the question, or goes a step back, instead of
 * closing all of it. `cancel` returns false when nothing is being asked, and Escape does what it always does. It works
 * wherever the focus is in there, and also when it is nowhere: a press on the text took it, or its button is gone.
 * Elsewhere the focus has to be inside the element.
 */
export function escapeCancels(node: HTMLElement, cancel: (e: KeyboardEvent) => boolean | void) {
  const around = node.closest<HTMLElement>('dialog') ?? node.closest<HTMLElement>('.settings');
  const scope = around ?? node;
  const question = { node, scope, cancel };
  open.push(question);
  const inside = (e: KeyboardEvent) => answer(e, scope);
  const nowhere = (e: KeyboardEvent) => {
    const top = document.querySelector('dialog[open]');
    if (e.target instanceof Element && e.target.matches('body, #page') && (!top || top === scope)) answer(e, scope);
  };
  scope.addEventListener('keydown', inside);
  if (around) document.addEventListener('keydown', nowhere, true);
  return {
    update: (next: (e: KeyboardEvent) => boolean | void) => void (question.cancel = next),
    destroy: () => {
      open.splice(open.indexOf(question), 1);
      scope.removeEventListener('keydown', inside);
      document.removeEventListener('keydown', nowhere, true);
    },
  };
}
