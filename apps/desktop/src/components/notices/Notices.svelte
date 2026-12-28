<!--
  What needs the user, in one line under the top bar or a page's head: the most urgent of what there is (order.ts,
  docs/07#notices). In a song and on the pages; only one of the two is on the screen.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { checkoutUrl } from '../../account/checkout.ts';
  import { hasBands } from '../../account/prices.ts';
  import type { App } from '../../app.svelte.ts';
  import { focusScore } from '../../platform/focus.ts';
  import { PACK } from '../../player/soundfonts.ts';
  import { PRODUCT_NAME } from '../../product.ts';
  import { notesSummary, progressLabel } from '../../runtime/updates.ts';
  import Button from '../../ui/Button.svelte';
  import ArrowCircleUp from '../../ui/icons/ArrowCircleUp.svelte';
  import DownloadSimple from '../../ui/icons/DownloadSimple.svelte';
  import Info from '../../ui/icons/Info.svelte';
  import SpeakerHigh from '../../ui/icons/SpeakerHigh.svelte';
  import UsersThree from '../../ui/icons/UsersThree.svelte';
  import Warning from '../../ui/icons/Warning.svelte';
  import WifiSlash from '../../ui/icons/WifiSlash.svelte';
  import NoticeLine from '../../ui/NoticeLine.svelte';
  import DraftNotice from './DraftNotice.svelte';
  import { mostUrgent } from './order.ts';
  import TakeNotice from './TakeNotice.svelte';

  /** `song`: this is the place in the song, else the one on the pages. `tip`: a tip for beginners is on the screen. */
  let { app, song = false, tip = false }: { app: App; song?: boolean; tip?: boolean } = $props();

  const sh = $derived(app.shared);
  /** The band this is about: the open song's, or the one whose page it is. */
  const room = $derived(song ? (app.current?.source === 'shared' ? sh.byId(app.current.id)?.room : undefined) : app.band?.room);
  const band = $derived(sh.rooms.find((b) => b.room === room));
  /** Its connection, when a song of it is open. */
  const live = $derived(sh.conn && (song || sh.conn.shared.room === room) ? sh.state : null);

  let now = $state(Date.now());
  /** Connecting for more than a moment (a first connect that hangs, or reconnecting). */
  let slow = $state(false);
  $effect(() => {
    if (sh.state !== 'connecting') return void (slow = false);
    const t = setTimeout(() => (slow = true), 2000);
    return () => clearTimeout(t);
  });
  $effect(() => {
    if (sh.state !== 'offline') return;
    const t = setInterval(() => (now = Date.now()), 1000);
    now = Date.now();
    return () => clearInterval(t);
  });
  const cut = $derived(sh.state === 'offline' || (sh.state === 'connecting' && slow));
  const retryIn = $derived(sh.retryAt ? Math.max(0, Math.ceil((sh.retryAt - now) / 1000)) : null);
  /** The owner's own plan says it without asking the server. */
  const lapsed = $derived(!!band?.own && app.account.cert !== null && !hasBands(app.account.bandsUntil));
  const owner = $derived(room ? sh.peopleIn(band!).find((m) => m.role === 'owner') : undefined);

  const updating = $derived(app.updateStatus === 'installing');
  const notes = $derived(notesSummary(app.update?.notes ?? null));

  // What can wait doesn't push the tab down while it is played: it comes when the music stops, and then stays.
  const canWait = $derived({ update: !!app.update, sounds: app.soundOffer });
  let mayCome = $state(false);
  $effect(() => {
    if (!canWait.update && !canWait.sounds) mayCome = false;
    else if (!song || (!tip && !app.playing && (app.rec?.status ?? 'idle') === 'idle')) mayCome = true;
  });

  const kind = $derived(
    mostUrgent({
      take: !!app.rec?.unsaved,
      save: !!app.saveError,
      ...(!app.practiceMode && {
        review: song && !!app.openDraft && app.drafts.reviewing === app.openDraft.songId,
        offline: (!!live && cut) || (!song && ((!!band && (!app.online || sh.reach[band.room] === 'away')) || (!!sh.unsentEdits && (!app.online || cut)))),
        readOnly: live ? live === 'online' && sh.readOnly : lapsed,
        viewer: song && live === 'online' && sh.conn?.you?.role === 'viewer',
        listening: !song && band?.role === 'viewer',
        gone: live === 'gone' || (!song && !!band && sh.shutOut(band.room)),
        quota: live === 'online' && sh.quotaFull,
        draft: song && !!app.openDraft,
        update: mayCome && canWait.update,
        cloud: !song && app.cloudBackup.untold,
        backup: !song && !!app.backup?.notice && !app.cloudBackup.keeping,
        sounds: mayCome && canWait.sounds,
      }),
    }),
  );
  /** Ink for what this place is about now; on a page the main button is the page's own. */
  const main = $derived(song ? 'main' : 'quiet');

  function openSettings(page: 'backup' | 'account') {
    app.settingsPage = page;
    app.settingsOpen = true;
  }
  function renew() {
    const id = app.account.accountId;
    if (id) void app.account.openPage(checkoutUrl('bands', id));
    else openSettings('account');
  }
  const copy = () => sh.conn && void sh.copy(sh.conn.shared.id);

  let whatsNew = $state(false);
  $effect(() => {
    void app.update;
    whatsNew = false;
  });

  // A phone: the message after joining a band sits over the top of the screen, so it goes when the
  // connection is down ("Reconnecting" included).
  $effect(() => {
    if (kind === 'offline' && app.toast && untrack(() => app.toast === app.yieldingToast)) untrack(() => app.dismissToast());
  });

  // The button that answered it is gone with it: on to the page or the tab.
  let hadFocus = false;
  $effect(() => {
    void kind;
    if (hadFocus && (!document.activeElement || document.activeElement === document.body)) focusScore();
    hadFocus = false;
  });
</script>

{#snippet news()}
  {#if notes.length}
    <ul>
      {#each notes as line, i (i)}<li>{line}</li>{/each}
    </ul>
  {/if}
  <Button kind="plain" size="small" onclick={() => app.dismissUpdate(true)}>Skip this version</Button>
{/snippet}

<!-- Always there: a live region added together with its text often goes unread. -->
<div class="notices" class:song aria-live="polite" onfocusin={() => (hadFocus = true)} onfocusout={(e) => (hadFocus = !e.relatedTarget && hadFocus)}>
  {#if kind === 'take' && app.rec}
    <TakeNotice {app} rec={app.rec} {main} />
  {:else if kind === 'save'}
    <NoticeLine title="Your edits aren’t saved" icon={Warning} data-notice="save">
      {song ? '' : `${app.current?.title}: `}{app.saveError}
      <!-- In a song the top bar has it, beside "Not saved" (edit/SaveState). -->
      {#snippet actions()}{#if !song || app.smallScreen || app.practiceMode}<Button kind={main} size="small" onclick={() => void app.flushSave()}>Try again</Button>{/if}{/snippet}
    </NoticeLine>
  {:else if kind === 'review' || kind === 'draft'}
    <DraftNotice {app} />
  {:else if kind === 'offline'}
    <NoticeLine
      title={!app.online ? 'Offline' : live === 'connecting' ? 'Reconnecting to the band' : 'Can’t reach the band’s server'}
      icon={WifiSlash}
      data-notice="offline"
    >
      {song ? 'You can play and practise. Editing waits for the connection.' : 'You can play the songs that are here. The rest waits for the connection.'}
      {#if sh.unsentEdits}Your last {sh.unsentEdits === 1 ? 'edit is' : `${sh.unsentEdits} edits are`} kept, and sent when you’re back.{/if}
      <!-- Not read out every second. -->
      {#if live === 'offline' && retryIn !== null}<span class="count" aria-live="off">Trying again in {retryIn} s.</span>{/if}
      {#snippet actions()}
        {#if song && live === 'offline'}<Button kind="plain" size="small" onclick={copy}>Make a copy</Button>{/if}
        {#if live === 'offline' || !room}
          <Button size="small" onclick={() => sh.reconnectNow()}>Try now</Button>
        {:else if room && !live}
          <Button size="small" onclick={() => void sh.checkChanges(true, room)}>Try now</Button>
        {/if}
      {/snippet}
    </NoticeLine>
  {:else if kind === 'readOnly'}
    <NoticeLine title={band?.own ? 'Your Bands has ended' : 'Editing is paused'} icon={UsersThree} data-notice="readOnly">
      {#if band?.own}
        The band can play and copy its songs, but not edit them until you renew.
      {:else}
        The band’s subscription has ended. You can still play and copy its songs. {owner ? `${owner.name || 'The owner'} can renew it.` : ''}
      {/if}
      {#snippet actions()}
        {#if song}<Button kind={band?.own ? 'plain' : 'quiet'} size="small" onclick={copy}>Make a copy</Button>{/if}
        {#if band?.own}<Button kind={main} size="small" onclick={renew}>Renew Bands</Button>{/if}
      {/snippet}
    </NoticeLine>
  {:else if kind === 'viewer' || kind === 'listening'}
    <NoticeLine title="Listen-only" icon={UsersThree} data-notice="viewer">
      You can play and practise {song ? 'this song' : 'the band’s songs'}, but not edit {song ? 'it' : 'them'}. Ask the owner for an editing invite.
    </NoticeLine>
  {:else if kind === 'gone'}
    <NoticeLine title={(live && sh.why) || 'This device can’t get into the band any more'} icon={Warning} data-notice="gone">
      {song ? 'You can still play the last version you saw here, or make a copy of it.' : 'You can still play the songs that are here.'}
      {app.account.status === 'signedIn' ? '' : 'Signing in may let you back in.'}
      {#snippet actions()}
        {#if song}<Button kind={app.account.status === 'signedIn' ? 'quiet' : 'plain'} size="small" onclick={copy}>Make a copy</Button>{/if}
        {#if app.account.status !== 'signedIn'}<Button kind={main} size="small" onclick={() => openSettings('account')}>Sign in</Button>{/if}
      {/snippet}
    </NoticeLine>
  {:else if kind === 'quota'}
    <NoticeLine title="Your band’s recordings are full" icon={Warning} data-notice="quota">
      New takes stay on this computer until some old ones are deleted.
      {#snippet actions()}
        <Button kind="plain" size="small" onclick={() => room && sh.manage(sh.conn?.shared.id ?? band!.base.id)}>See usage</Button>
        {#if !app.smallScreen}<Button size="small" onclick={() => (app.showSong(), app.setMode('tracks'))}>Open Tracks</Button>{/if}
      {/snippet}
    </NoticeLine>
  {:else if kind === 'update' && app.update}
    <NoticeLine
      title={updating ? `Updating to ${PRODUCT_NAME} ${app.update.version}` : `${PRODUCT_NAME} ${app.update.version} is ready`}
      icon={ArrowCircleUp}
      data-notice="update"
      more={whatsNew && !updating ? news : undefined}
    >
      {#if updating}
        <span class="count" aria-live="off">{app.updateProgress ? progressLabel(app.updateProgress) : 'Starting the download'}.</span>
        Your work is saved, and it restarts when it’s done.
      {:else if app.updateError}
        <span class="failed">{app.updateError}</span>
      {:else}
        You have {app.update.currentVersion}. Your work is saved first.
      {/if}
      {#snippet actions()}
        {#if !updating}
          <Button kind="plain" size="small" aria-expanded={whatsNew} onclick={() => (whatsNew = !whatsNew)}>What’s new</Button>
          <Button kind="plain" size="small" onclick={() => app.dismissUpdate(false)}>Later</Button>
          <Button size="small" onclick={() => void app.installUpdate()}>Update and restart</Button>
        {/if}
      {/snippet}
    </NoticeLine>
  {:else if kind === 'cloud'}
    <NoticeLine title="Cloud backup is on" icon={Info} data-notice="cloud" data-testid="cloud-backup-notice">
      Copies of your own songs are kept in your account. You can turn it off in Settings.
      {#snippet actions()}
        <Button kind="plain" size="small" onclick={() => (app.cloudBackup.dismissTold(), openSettings('account'))}>Backup settings</Button>
        <Button size="small" onclick={() => app.cloudBackup.dismissTold()}>Got it</Button>
      {/snippet}
    </NoticeLine>
  {:else if kind === 'backup' && app.backup}
    {@const backup = app.backup}
    <NoticeLine
      title={backup.notice === 'warn' ? 'Songs are saved in this browser only' : 'Back up your songs?'}
      icon={DownloadSimple}
      data-notice="backup"
      data-testid="backup-notice"
    >
      {backup.notice === 'warn' ? 'Clearing its browsing data deletes them.' : 'Some have changed since the last backup, and they are kept only in this browser.'}
      {#snippet actions()}
        <Button kind="plain" size="small" onclick={() => openSettings('backup')}>More</Button>
        <Button kind="plain" size="small" onclick={() => backup.dismiss()}>{backup.notice === 'warn' ? 'Got it' : 'Later'}</Button>
        <Button size="small" busy={backup.busy === 'backup'} busyWord="Backing up" onclick={() => void backup.backupAll()}>Back up</Button>
      {/snippet}
    </NoticeLine>
  {:else if kind === 'sounds'}
    <NoticeLine title={app.packProgress === null ? 'Better sounds?' : 'Better sounds'} icon={SpeakerHigh} aria-label="Better sounds" data-notice="sounds">
      {#if app.packProgress === null}
        Fuller guitars, basses and drums, {PACK.sizeMb} MB, one time.{app.smallScreen ? ' On mobile data it counts against your plan.' : ''}
      {:else}
        <!-- Only the word is announced: a percentage read out at every step would drown everything else. -->
        Downloading <span class="count" aria-live="off">{Math.round(app.packProgress * 100)} %</span>
      {/if}
      {#snippet actions()}
        {#if app.packProgress === null}
          <Button kind="plain" size="small" onclick={() => app.finishSoundOffer()}>Not now</Button>
          <Button size="small" onclick={() => void app.downloadSoundPack()}>Download {PACK.sizeMb} MB</Button>
        {/if}
      {/snippet}
    </NoticeLine>
  {/if}
</div>

<style>
  /* Nothing to say: no room for it. */
  .notices:has(> :global(*)) {
    margin-bottom: 22px;
  }
  .notices.song {
    flex: none;
    margin: 0;
  }
  .notices.song:has(> :global(*)) {
    padding: 10px 10px 0;
  }
  .count {
    font-variant-numeric: tabular-nums;
  }
  .failed {
    color: var(--danger);
  }
  ul {
    margin: 2px 0 6px;
    padding-left: 18px;
  }
</style>
