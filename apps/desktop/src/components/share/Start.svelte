<!-- A step of starting a band with a song (start.svelte.ts). Its buttons are the window's. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { bandsPriceText } from '../../account/prices.ts';
  import type { SongEntry } from '../../library/library.ts';
  import { midSentence } from '../../shared/shared.svelte.ts';
  import Check from '../../ui/icons/Check.svelte';
  import SignInForm from '../SignInForm.svelte';
  import { counted } from './size.ts';
  import { STEP_NAMES, type StartFlow } from './start.svelte.ts';

  let { app, flow, entry }: { app: App; flow: StartFlow; entry: SongEntry } = $props();
  const account = $derived(app.account);
  const shared = $derived(app.shared);
  const first = $derived(flow.steps[0] === flow.at || (flow.steps[0] === 'band' && flow.steps[1] === flow.at));
</script>

{#if flow.steps.length > 1 && !(flow.into && flow.at === 'band')}
  <ol class="trail" aria-label="Steps">
    {#each flow.steps as s, i (s)}
      {@const done = flow.isDone(s) && s !== flow.at}
      <li class:here={s === flow.at} aria-current={s === flow.at ? 'step' : undefined}>
        <span class="mark" class:done aria-hidden="true">{#if done}<Check size={12} />{:else}{i + 1}{/if}</span>
        <span class="word">{STEP_NAMES[s]}</span>{#if done}<span class="sr-only">, done</span>{/if}
      </li>
    {/each}
  </ol>
{/if}

{#if flow.at === 'band'}
  <fieldset>
    <legend>Which band gets it?</legend>
    {#each shared.bands as b (b.room)}
      <label class="choice" class:on={flow.room === b.room}>
        <input type="radio" name="share-band" value={b.room} bind:group={flow.room} />
        <span><strong>{b.name}</strong><span class="sub">{counted(b.songs, 'song')}, same invite link, nothing to set up</span></span>
      </label>
    {/each}
    <label class="choice" class:on={flow.room === ''}>
      <input type="radio" name="share-band" value="" bind:group={flow.room} />
      <span><strong>A new band</strong><span class="sub">Its own invite link and bandmates</span></span>
    </label>
  </fieldset>
{:else if first}
  <ul class="what">
    <li><strong>Edit together, live.</strong> You see each other’s cursors in the same tab.</li>
    <li><strong>Record your part.</strong> Your takes and your notes on bars reach the whole band.</li>
    <li><strong>Nothing to install for them.</strong> Bandmates open your link in a browser, for free.</li>
  </ul>
{/if}

{#if flow.at === 'name'}
  <label class="field">
    <span>Your name in the band</span>
    <!-- svelte-ignore a11y_autofocus: it is what this step asks for. -->
    <input
      type="text"
      maxlength="40"
      placeholder="Shown to bandmates"
      autofocus
      bind:value={flow.name}
      onkeydown={(e) => {
        if (e.key !== 'Enter' || !flow.name.trim()) return;
        e.preventDefault();
        flow.next();
      }}
    />
  </label>
{:else if flow.at === 'account'}
  <SignInForm {app} why="Sign in so the band's songs follow you to any computer. It's free." />
{:else if flow.at === 'bands'}
  <p>
    Sharing songs with your band needs Bands. It’s <strong>{bandsPriceText()}</strong> for the whole band: only the person who shares pays, and everyone else
    joins free.
  </p>
  <p>If Bands ends, nothing is deleted: everyone can still open, play and copy the band’s songs.</p>
{:else if flow.at === 'share'}
  <p>
    You are <strong>{flow.name.trim() || 'Bandmate'}</strong> in the band. <button class="link" onclick={() => flow.rename()}>Change your name</button>
  </p>
  <p>Signed in as {account.email}.</p>
{/if}

{#if flow.at === 'share' || (flow.at === 'band' && !flow.closed)}
  <p>
    {entry.title} moves to {flow.into ? `${midSentence(flow.into.name).replace(/^your band$/, 'your band’s')}${flow.into.name === 'Your band' ? '' : '’s'} songs` : 'the band’s songs'}. Editing
    it needs a connection; you can always make a personal copy to work on offline.
  </p>
{/if}
{#if !flow.into && (flow.at === 'name' || flow.at === 'account') && !(flow.signedIn && !flow.needsBands)}
  <p>Sharing needs Bands: {bandsPriceText()} for the whole band. Only you pay; bandmates join free.</p>
{/if}

{#if flow.at === 'band' && flow.closed === 'lapsed'}
  <p role="status">Your Bands has ended, so this band is read-only. Renew Bands to add songs to it.</p>
{:else if flow.at === 'band' && flow.closed}
  <p role="status">This band is read-only until its owner renews Bands, so songs can’t be added to it.</p>
{/if}
{#if flow.at === 'bands' || flow.closed === 'lapsed'}
  {#if account.awaitingPurchase}<p role="status">Finish the purchase in your browser, then come back here.</p>
  {:else if account.notice}<p role="status">{account.notice}</p>{/if}
  {#if account.error}<p class="err" role="alert">{account.error}</p>{/if}
{/if}
{#if !app.online}<p class="err" role="alert">You’re offline. Connect to the internet to go on; nothing is sent until then.</p>{/if}
{#if shared.error && !shared.errorNeeds && !flow.closed}<p class="err" role="alert">{shared.error}</p>{/if}

<style>
  .trail {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 16px;
    margin: 0 0 16px;
    padding: 0;
    list-style: none;
    color: var(--dim);
    font-size: 12.5px;
    font-weight: 500;
  }
  .trail li {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .trail .here {
    color: var(--ink);
    font-weight: 600;
  }
  .mark {
    display: grid;
    flex: none;
    place-items: center;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: var(--key);
    color: var(--dim);
  }
  .here .mark {
    background: var(--key2);
    color: var(--ink);
  }
  .mark.done {
    background: var(--ink);
    color: var(--on-ink);
  }
  .what {
    display: grid;
    gap: 6px;
    margin: 0 0 14px;
    padding: 0;
    list-style: none;
    color: var(--dim);
    font-size: 13.5px;
  }
  .what strong {
    color: var(--ink);
    font-weight: 600;
  }
  p {
    margin: 12px 0 0;
    color: var(--dim);
    font-size: 13.5px;
  }
  p strong {
    color: var(--ink);
  }
  p:first-child {
    margin-top: 0;
  }
  .err {
    color: var(--danger);
  }
  .field {
    display: grid;
    gap: 6px;
    font-weight: 600;
  }
  fieldset {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 0;
    border: 0;
  }
  legend {
    margin-bottom: 8px;
    padding: 0;
    font-weight: 600;
  }
  fieldset label {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 14px;
    border-radius: 12px;
    background: var(--key);
  }
  fieldset label.on {
    background: var(--key2);
  }
  fieldset label > span {
    display: grid;
  }
  .sub {
    color: var(--dim);
    font-size: 12.5px;
  }
  .on .sub {
    color: color-mix(in oklab, var(--ink) 80%, var(--key2));
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--ink);
    text-decoration: underline;
  }
  @media (max-width: 480px) {
    .trail li:not(.here) .word {
      display: none;
    }
  }
</style>
