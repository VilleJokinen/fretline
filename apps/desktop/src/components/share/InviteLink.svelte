<!-- The invite link that was made: to copy, or to send with a few words. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { PRODUCT_NAME } from '../../product.ts';
  import { parseInvite } from '../../shared/client.ts';

  let { app, link, song }: { app: App; link: string; song?: string } = $props();
  let copied = $state('');
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  /** What to paste in the band's group chat. */
  const message = $derived.by(() => {
    const title = song ?? parseInvite(link)?.title;
    return `Join ${title ? `“${title}”` : 'our song'} on ${PRODUCT_NAME}, so we can edit the tab together and share takes: ${link}\nOpen it in a browser (nothing to install) and sign in with your email. It's free.`;
  });
  const mailto = $derived(`mailto:?subject=${encodeURIComponent(`Join my band on ${PRODUCT_NAME}`)}&body=${encodeURIComponent(message)}`);

  async function copyMessage() {
    try {
      await navigator.clipboard.writeText(message);
      copied = message;
    } catch {
      app.notify('Couldn’t copy. Select the link and copy it by hand.');
    }
  }
</script>

<div class="link">
  <input type="text" readonly aria-label="Invite link" value={link} onfocus={(e) => e.currentTarget.select()} />
  <p>It works for a week, for up to 10 people. They open it in a browser and sign in with their email, for free.</p>
  <div class="send">
    <button class="link" onclick={() => void copyMessage()}>{copied === message ? 'Message copied' : 'Copy a message for the group chat'}</button>
    <a class="link" href={mailto}>Email it</a>
    {#if canShare}<button class="link" onclick={() => void navigator.share({ title: 'Join my band', text: message }).catch(() => {})}>Send</button>{/if}
  </div>
</div>

<style>
  div.link {
    margin-top: 10px;
  }
  input {
    width: 100%;
    min-width: 0;
  }
  p {
    margin: 6px 0;
    color: var(--dim);
    font-size: 13.5px;
  }
  .send {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 14px;
  }
  .send .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--ink);
    font-size: 13.5px;
    text-decoration: underline;
  }
  @media (pointer: coarse) {
    .send .link {
      display: inline-flex;
      align-items: center;
      min-height: 44px;
    }
  }
</style>
