<!-- Settings → About and updates → Send feedback (docs/30 §5). Nothing is sent from here: the box shows the whole
     text, and the user copies or mails it themselves. Works without an account. -->
<script lang="ts">
  import { SUPPORT_EMAIL } from '../../support/address.ts';
  import { diagnosticsBackend } from '../../support/diagnostics.ts';
  import { FEEDBACK_MAX, feedbackMail, feedbackReady, feedbackText } from '../../support/feedback.ts';
  import { copyText, mailText, type SendStatus } from '../../support/send.ts';
  import { PRODUCT_NAME } from '../../product.ts';
  import Button from '../../ui/Button.svelte';
  import { view } from './view.svelte.ts';

  let status = $state<SendStatus | null>(null);

  const feedback = view.feedback;
  const ready = $derived(feedbackReady(feedback));
  const text = $derived(feedbackText(feedback, diagnosticsBackend() ? 'desktop' : 'web'));

  /** It is a form and nothing else: start in it. */
  const start = (el: HTMLElement) => void requestAnimationFrame(() => el.focus());
</script>

<p>
  Tell us what works, what doesn't and what's missing. Below the form you see exactly what is sent. Nothing is sent until you send it.
</p>
<label class="field">
  <span class="lbl">What were you doing?</span>
  <textarea use:start bind:value={feedback.doing} rows="2" maxlength={FEEDBACK_MAX} placeholder="For example: writing a chorus with our bass player."></textarea>
</label>
<label class="field">
  <span class="lbl">What would you like?</span>
  <textarea bind:value={feedback.like} rows="2" maxlength={FEEDBACK_MAX} placeholder="What would have made it easier or better?"></textarea>
</label>
<label class="field">
  <span class="lbl">Email for a reply (optional)</span>
  <input type="email" bind:value={feedback.reply} maxlength="254" autocomplete="email" spellcheck="false" />
</label>
{#if ready}
  <label class="field">
    <span class="lbl">This is all that is sent</span>
    <textarea class="mono" readonly value={text} rows={Math.min(9, text.split('\n').length + 1)}></textarea>
  </label>
  <div class="acts">
    <Button kind="main" onclick={async () => (status = await copyText(text, 'feedback'))}>Copy feedback</Button>
    {#if SUPPORT_EMAIL}
      {@const to = SUPPORT_EMAIL}
      <Button onclick={async () => (status = await mailText(text, 'feedback', feedbackMail(to, text)))}>Email feedback</Button>
    {/if}
  </div>
  {#if !SUPPORT_EMAIL}
    <p>Support by email isn't set up yet. Press Copy feedback, and send it to the person who gave you {PRODUCT_NAME}.</p>
  {/if}
{/if}
{#if status}<p class={status.bad ? 'warn' : 'ok'} role="status">{status.text}</p>{/if}

<style>
  .field {
    display: grid;
    gap: 5px;
    margin: 12px 0;
  }
  .lbl {
    font-weight: 600;
  }
  textarea,
  input {
    width: 100%;
    padding: 8px 11px;
    resize: vertical;
  }
  .mono {
    font-family: var(--mono);
    font-size: 12.5px;
  }
</style>
