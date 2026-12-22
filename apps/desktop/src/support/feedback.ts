/**
 * Send feedback (docs/30 §5): what the user typed plus the app version and build, as plain text.
 * Like Report a problem, nothing is sent from here: the user reads the text and copies or mails it.
 */
import { APP_VERSION, mailto } from './diagnostics.ts';
import { scrub } from './scrub.ts';
import { PRODUCT_NAME } from '../product.ts';

export interface Feedback {
  /** What they were doing. */
  doing: string;
  /** What they'd like. */
  like: string;
  /** Where to answer, if they want an answer. */
  reply: string;
}

/** Longest answer the form takes, per field. */
export const FEEDBACK_MAX = 4000;

export function feedbackReady(f: Feedback): boolean {
  return !!(f.doing.trim() || f.like.trim());
}

/**
 * The whole text, exactly as it is copied or mailed. The answers are scrubbed like a problem report
 * (a pasted invite link or file path loses its secret part); the reply address is kept as typed.
 */
export function feedbackText(f: Feedback, build: 'desktop' | 'web', version = APP_VERSION): string {
  const reply = f.reply.replace(/\s+/g, ' ').trim();
  return [
    `${PRODUCT_NAME} feedback`,
    `App: ${version} ${build}`,
    '',
    'What I was doing:',
    scrub(f.doing.trim()) || '(not filled in)',
    '',
    "What I'd like:",
    scrub(f.like.trim()) || '(not filled in)',
    ...(reply ? ['', `Reply to: ${reply}`] : []),
  ].join('\n');
}

/** A mail with the text in it, or, when it is too long for a mail link, with a line asking to paste it. */
export function feedbackMail(to: string, text: string, version = APP_VERSION): string {
  return mailto(to, `Feedback: ${PRODUCT_NAME} ${version}`, text, 'My feedback is on the clipboard: paste it here.');
}
