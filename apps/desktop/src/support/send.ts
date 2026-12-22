/** How Report a problem and Send feedback leave the app: the clipboard, or the user's own mail program. */
import { SUPPORT_EMAIL } from './address.ts';
import { diagnosticsBackend, errorText } from './diagnostics.ts';

export interface SendStatus {
  text: string;
  bad?: boolean;
}

/** `what` names the text in messages: "report", "feedback". */
export async function copyText(text: string, what: string): Promise<SendStatus> {
  try {
    await navigator.clipboard.writeText(text);
    return { text: `Copied the ${what}.` };
  } catch {
    return { text: `Couldn't copy. Select the ${what} and press Ctrl+C.`, bad: true };
  }
}

/** Copy the text, then open a mail with it. Only for when SUPPORT_EMAIL is set. */
export async function mailText(text: string, what: string, link: string): Promise<SendStatus> {
  const copied = await copyText(text, what);
  const desktop = diagnosticsBackend();
  try {
    if (desktop) await desktop.openMail(link);
    else location.href = link;
  } catch (e) {
    const why = errorText(e).split('\n')[0];
    return { text: `Couldn't open a mail program (${why}). Send the ${what} to ${SUPPORT_EMAIL} yourself.`, bad: true };
  }
  if (copied.bad) return { text: `Opened a mail to ${SUPPORT_EMAIL}, but couldn't copy the ${what} to your clipboard.`, bad: true };
  return { text: `Opened a mail to ${SUPPORT_EMAIL}. The ${what} is also on your clipboard.` };
}
