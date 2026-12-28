/** Why there is no Record on a demo song; the button beside it is Make a copy. */
export const DEMO_CANT = 'Demo songs can’t hold recordings. Record on a copy of this one, or on a song of your own.';

/** Whether a recording message (RecordSession.message) reports a problem, or that something worked. */
export function isProblem(message: string): boolean {
  return /couldn['’]t|can['’]t|isn['’]t|not saved|failed|missing|silent|dropouts?\b|\blost\b|stopped(?! before)|^No notes|no notes|Wait for|only they|has no|Set a|Leave|Demo songs|stood still|wasn['’]t started|not running/i.test(
    message,
  );
}
