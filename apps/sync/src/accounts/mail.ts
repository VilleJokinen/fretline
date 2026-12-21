// Sending sign-in codes (docs/28 §4). Resend in production; the dev transport keeps mails in
// memory and prints them to the `wrangler dev` terminal. Nothing else ever prints a code.

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

export class MailError extends Error {}

/** Keeps the last mails; prints them when `print` is set (wrangler dev). Tests read `sent`. */
export class DevMailer implements Mailer {
  readonly sent: Mail[] = [];
  constructor(private readonly print = false) {}
  async send(mail: Mail): Promise<void> {
    this.sent.push(mail);
    if (this.sent.length > 50) this.sent.shift();
    if (this.print) console.log(`[dev mail] to ${mail.to}: ${mail.subject}\n${mail.text}`);
  }
}

export class ResendMailer implements Mailer {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {}
  async send(mail: Mail): Promise<void> {
    const res = await this.fetcher('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: this.from, to: [mail.to], subject: mail.subject, text: mail.text }),
    });
    // The response body may echo the address; only the status is kept.
    if (!res.ok) throw new MailError(`Resend answered ${res.status}`);
  }
}

export function codeMail(app: string, to: string, code: string, purpose: 'signin' | 'delete'): Mail {
  const what = purpose === 'delete' ? `delete your ${app} account` : `sign in to ${app}`;
  return {
    to,
    subject: purpose === 'delete' ? `Confirm deleting your ${app} account` : `Your ${app} sign-in code`,
    text: [
      `Your code to ${what}:`,
      '',
      `    ${code}`,
      '',
      'It works once and expires in 10 minutes.',
      '',
      `If you didn't ask for this, ignore this mail. Nobody can ${purpose === 'delete' ? 'delete your account' : 'sign in'} without the code.`,
    ].join('\n'),
  };
}
