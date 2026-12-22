import { describe, expect, test } from 'bun:test';
import { feedbackMail, feedbackReady, feedbackText } from '../src/support/feedback.ts';
import { PRODUCT_NAME } from '../../../product-name.ts';

const f = { doing: 'Writing a chorus', like: 'A louder click', reply: '' };

describe('Send feedback', () => {
  test('holds the answers, the version and the build, and nothing else', () => {
    expect(feedbackText(f, 'web', '0.14.0')).toBe(
      `${PRODUCT_NAME} feedback\nApp: 0.14.0 web\n\nWhat I was doing:\nWriting a chorus\n\nWhat I'd like:\nA louder click`,
    );
  });

  test('keeps the reply address on one line, and only when given', () => {
    expect(feedbackText({ ...f, reply: ' bass@band.test\n' }, 'desktop', '0.14.0')).toEndWith('\n\nReply to: bass@band.test');
    expect(feedbackText(f, 'web')).not.toContain('Reply to');
  });

  test('needs one answer; an empty one says so', () => {
    expect(feedbackReady({ doing: ' ', like: '', reply: 'a@b.test' })).toBe(false);
    expect(feedbackReady({ doing: '', like: 'x', reply: '' })).toBe(true);
    expect(feedbackText({ doing: '', like: 'x', reply: '' }, 'web')).toContain('What I was doing:\n(not filled in)');
  });

  test('a pasted invite link loses its token', () => {
    const text = feedbackText({ ...f, doing: 'Opened https://app.test/#i=AbCdEf123456 and it failed' }, 'web');
    expect(text).toContain('#i=<token>');
    expect(text).not.toContain('AbCdEf123456');
  });

  test('the mail holds the same text; a long one asks for a paste', () => {
    const text = feedbackText(f, 'web', '0.14.0');
    const link = feedbackMail('a@b.invalid', text, '0.14.0');
    expect(link).toStartWith(`mailto:a@b.invalid?subject=${encodeURIComponent(`Feedback: ${PRODUCT_NAME} 0.14.0`)}&body=`);
    expect(decodeURIComponent(link.split('body=')[1]!)).toBe(text);
    expect(decodeURIComponent(feedbackMail('a@b.invalid', 'x'.repeat(5000)).split('body=')[1]!)).toContain('paste it here');
  });
});
