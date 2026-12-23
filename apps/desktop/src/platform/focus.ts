// Where the keyboard goes when the control that had it is gone. Browsers drop focus to <body> then, and
// Enter or Space does nothing (or something else) until Tab finds a control again.
import { tick } from 'svelte';

const nowhere = () => !document.activeElement || document.activeElement === document.body;

/** After a step in a dialog replaced its own button: the next step's main button, or the first one that works. */
export async function focusNextStep(dialog: HTMLElement | null | undefined): Promise<void> {
  await tick();
  if (!dialog || !nowhere()) return;
  (
    dialog.querySelector<HTMLElement>('button.primary:not(:disabled)') ?? dialog.querySelector<HTMLElement>('button:not(:disabled)')
  )?.focus();
}

/** The score, where Skip to score goes too: playing and editing keys work from there. */
export function focusScore(): void {
  document.getElementById('score')?.focus({ preventScroll: true });
}

/** After a dialog closed and what opened it is gone: the score. */
export function focusAfterDialog(): void {
  setTimeout(() => {
    if (nowhere() && !document.querySelector('dialog[open]')) focusScore();
  });
}
