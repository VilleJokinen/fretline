<!-- "With your band": who is in it and the link that lets someone in. For a song of the user's own, the way to start a band with it. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { checkoutUrl } from '../../account/checkout.ts';
  import type { SongEntry } from '../../library/library.ts';
  import { midSentence } from '../../shared/shared.svelte.ts';
  import Avatar from '../../ui/Avatar.svelte';
  import Button from '../../ui/Button.svelte';
  import LinkSimple from '../../ui/icons/LinkSimple.svelte';
  import UsersThree from '../../ui/icons/UsersThree.svelte';
  import Card from './Card.svelte';
  import InviteLink from './InviteLink.svelte';
  import type { BandWay } from './ways.ts';

  let {
    app,
    entry,
    way,
    done,
    main,
    onstart,
    onpeople,
  }: { app: App; entry: SongEntry; way: BandWay; done?: string; main: boolean; onstart: () => void; onpeople: () => void } = $props();

  const sh = $derived(app.shared);
  const account = $derived(app.account);
  const s = $derived(sh.byId(entry.id));
  const band = $derived(s && sh.rooms.find((b) => b.room === s.room));
  const people = $derived(band ? sh.peopleIn(band) : []);
  const owner = $derived(people.find((p) => p.role === 'owner'));
  const SHOWN = 5;
  const kind = $derived(main ? 'main' : 'quiet');
  let copied = $state('');
  let copying = $state(false);

  async function copyLink() {
    if (!s) return;
    copying = true;
    const ok = await sh.copyInvite(s);
    copying = false;
    copied = ok ? (sh.link ?? '') : '';
  }
  function settings() {
    app.share = null;
    app.openSettings('account');
  }
  function renew() {
    const id = account.accountId;
    if (id) void account.openPage(checkoutUrl('bands', id));
    else settings();
  }
  // The window's song is gone with it: each of these holds on to it first.
  function ownCopy() {
    const { id } = entry;
    app.share = null;
    void sh.copy(id);
  }
  function demoCopy() {
    const demo = entry;
    app.share = null;
    void app.copyDemoToShare(demo, 'band');
  }
  async function edit() {
    const song = entry;
    app.share = null;
    // The part the user plays, not a menu to choose one from: what was asked for is a song that can be shared.
    if (await app.goToSong(song)) app.setMode('edit', app.lastEditedTrack ?? app.mixer.find((t) => t.mine)?.index ?? 0);
  }
  function retry() {
    sh.reconnectNow();
    if (s) void sh.checkChanges(true, s.room);
  }
</script>

{#snippet faces()}
  {#each people.slice(0, SHOWN) as p (p.id)}<span class="face"><Avatar name={p.name || 'Bandmate'} color={p.color} /></span>{/each}
  {#if people.length > SHOWN}<span class="more">+{people.length - SHOWN}</span>{/if}
{/snippet}

{#snippet actions()}
  {#if way === 'start' || way === 'startOffline'}
    <Button {kind} disabled={way === 'startOffline'} onclick={onstart}>{sh.bands.length ? 'Share it with a band' : 'Start a band with this song'}</Button>
  {:else if way === 'demo'}
    {#if app.library.saveSong}<Button {kind} onclick={demoCopy}>Make a copy</Button>{/if}
  {:else if way === 'convert'}
    {#if !app.smallScreen && app.canEditSongs}<Button {kind} onclick={() => void edit()}>Open it in Edit</Button>{/if}
  {:else}
    {#if way === 'ready'}
      <Button {kind} icon={LinkSimple} busy={copying} busyWord="Making a link" onclick={() => void copyLink()}>{copied && copied === sh.link ? 'Copied' : 'Copy invite link'}</Button>
    {:else if way === 'offline'}
      <Button {kind} onclick={retry}>Try again</Button>
    {:else if way === 'lapsed'}
      <Button {kind} disabled={account.busy} onclick={renew}>Renew Bands</Button>
      <Button disabled={account.busy} onclick={() => void account.restore()}>I have Bands, check again</Button>
    {:else if way === 'shutOut' && account.status !== 'signedIn'}
      <Button {kind} onclick={settings}>Sign in</Button>
    {:else}
      <Button {kind} onclick={ownCopy}>Make a copy</Button>
    {/if}
    {#if band && way !== 'shutOut'}<Button onclick={onpeople}>Who can edit</Button>{/if}
  {/if}
{/snippet}

<Card icon={UsersThree} title="With {band ? midSentence(band.name) : 'your band'}" aside={people.length ? faces : undefined} {actions}>
  {#if way === 'demo'}
    <p>The demo songs are the same for everyone. Make a copy of your own, then share that.</p>
  {:else if way === 'convert'}
    <p>
      {app.smallScreen ? 'An imported tab has to be edited once before a band can share it, on a larger screen.' : 'An imported tab has to be edited once before a band can share it. It stays in your songs.'}
    </p>
  {:else if way === 'startOffline'}
    <p>You’re offline. Starting a band needs a connection.</p>
  {:else if way === 'offline'}
    <p>{app.online ? 'The band’s server doesn’t answer right now' : 'You’re offline'}. A new invite link needs a connection; the song still plays.</p>
  {:else if way === 'shutOut'}
    <p>This device can’t get into the band any more.{account.status === 'signedIn' ? ' You can still play the last version you saw here, or make a copy of it.' : ' Signing in may let you back in.'}</p>
  {:else if way === 'viewer'}
    <p>You can play and practise this song, but not edit it or invite anyone. Ask {owner?.name || 'the owner'} for an editing invite.</p>
  {:else if way === 'lapsed'}
    <p>Your Bands has ended. The band can play and copy its songs, but not edit them or invite anyone until you renew.</p>
    {#if account.awaitingPurchase}<p role="status">Finish the purchase in your browser, then come back here.</p>
    {:else if account.notice}<p role="status">{account.notice}</p>{/if}
    {#if account.error}<p class="err" role="alert">{account.error}</p>{/if}
  {:else if way === 'readOnly'}
    <p>The band’s subscription has ended, so nobody can edit its songs or invite. You can play and copy them. {owner?.name || 'The owner'} can renew it.</p>
  {:else}
    <p role={done ? 'status' : undefined}>{done ?? 'Everyone writes the same tab live and hears each other’s takes. Bandmates join free, in a browser.'}</p>
  {/if}
  {#if sh.error}<p class="err" role="alert">{sh.error}</p>{/if}
  {#if sh.link && way === 'ready'}<InviteLink {app} link={sh.link} song={entry.title} />{/if}
</Card>

<style>
  .face {
    display: inline-grid;
    border-radius: 50%;
    box-shadow: 0 0 0 2px var(--key);
  }
  .face + .face {
    margin-left: -6px;
  }
  .more {
    margin-left: 6px;
    color: var(--dim);
    font-size: 12.5px;
  }
</style>
