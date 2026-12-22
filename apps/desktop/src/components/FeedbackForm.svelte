<!-- Settings → Help: Send feedback (docs/30 §5). Nothing is sent from here: the box shows the whole
     text, and the user copies or mails it themselves. Works without an account. -->
<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { SUPPORT_EMAIL } from '../support/address.ts';
  import { diagnosticsBackend } from '../support/diagnostics.ts';
  import { FEEDBACK_MAX, feedbackMail, feedbackReady, feedbackText } from '../support/feedback.ts';
  import { copyText, mailText, type SendStatus } from '../support/send.ts';
  import { PRODUCT_NAME } from '../product.ts';

  let { app }: { app: App } = $props();

  let doing = $state('');
  let like = $state('');
  let reply = $state('');
  let status = $state<SendStatus | null>(null);
  let first: HTMLTextAreaElement | undefined = $state();

  const feedback = $derived({ doing, like, reply });
  const ready = $derived(feedbackReady(feedback));
  const text = $derived(feedbackText(feedback, diagnosticsBackend() ? 'desktop' : 'web'));

  // Opened from the command palette: start in the form, not at the top of Settings.
  $effect(() => {
    if (!app.settingsOpen || app.helpPart !== 'feedback' || !first) return;
    app.helpPart = null;
    const el = first;
    requestAnimationFrame(() => {
      el.scrollIntoView({ block: 'center' });
      el.focus();
    });
  });
</script>

<h4>Send feedback</h4>
<p class="sub">
  Tell us what works, what doesn't and what's missing. Below the form you see exactly what is sent. Nothing is sent until you send it.
</p>
<label class="field">
  <span class="lbl">What were you doing?</span>
  <textarea bind:this={first} bind:value={doing} rows="2" maxlength={FEEDBACK_MAX} placeholder="For example: writing a chorus with our bass player."></textarea>
</label>
<label class="field">
  <span class="lbl">What would you like?</span>
  <textarea bind:value={like} rows="2" maxlength={FEEDBACK_MAX} placeholder="What would have made it easier or better?"></textarea>
</label>
<label class="field">
  <span class="lbl">Email for a reply (optional)</span>
  <input type="email" bind:value={reply} maxlength="254" autocomplete="email" spellcheck="false" />
</label>
{#if ready}
  <label class="field">
    <span class="lbl">This is all that is sent</span>
    <textarea class="preview" readonly value={text} rows={Math.min(14, text.split('\n').length + 1)}></textarea>
  </label>
  <div class="actions">
    <button onclick={async () => (status = await copyText(text, 'feedback'))}>Copy feedback</button>
    {#if SUPPORT_EMAIL}
      {@const to = SUPPORT_EMAIL}
      <button onclick={async () => (status = await mailText(text, 'feedback', feedbackMail(to, text)))}>Email feedback</button>
    {/if}
  </div>
  {#if !SUPPORT_EMAIL}
    <p class="sub">Support by email isn't set up yet. Press Copy feedback, and send it to the person who gave you {PRODUCT_NAME}.</p>
  {/if}
{/if}
{#if status}<p class={status.bad ? 'warn' : 'ok'} role="status">{status.text}</p>{/if}

<style>
  h4 {
    margin: 14px 0 0;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--text-dim);
  }
  p {
    margin: 0;
    font-size: 12px;
  }
  .sub {
    color: var(--text-dim);
  }
  .warn {
    color: var(--danger);
  }
  .ok {
    color: var(--good);
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .lbl {
    font-size: 13px;
  }
  textarea,
  input {
    width: 100%;
    box-sizing: border-box;
    resize: vertical;
    padding: 7px 9px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    color: var(--text);
    font: inherit;
  }
  .preview {
    font-family: var(--mono);
    font-size: 11px;
  }
  .actions {
    display: flex;
    gap: 6px;
  }
</style>
