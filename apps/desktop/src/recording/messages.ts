/** Whether a recording message (RecordSession.message) reports a problem, or that something worked. */
export function isProblem(message: string): boolean {
  return /couldn['’]t|can['’]t|isn['’]t|not saved|failed|missing|silent|dropouts?\b|\blost\b|stopped(?! before)|^No notes|no notes|Wait for|only they|has no|Set a|Leave|Demo songs|not running/i.test(
    message,
  );
}
