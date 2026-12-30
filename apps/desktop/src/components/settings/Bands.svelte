<!-- Settings → Bands: what bandmates see of you, the songs you share, and the links that let people in. -->
<script lang="ts">
  import { PROFILE_COLORS } from '@fretline/song-core';
  import { hasBands } from '../../account/prices.ts';
  import type { App } from '../../app.svelte.ts';
  import Button from '../../ui/Button.svelte';
  import UsersThree from '../../ui/icons/UsersThree.svelte';
  import WifiSlash from '../../ui/icons/WifiSlash.svelte';
  import Notice from '../../ui/Notice.svelte';
  import Group from './Group.svelte';
  import InviteLinks from './InviteLinks.svelte';
  import PartButton from './PartButton.svelte';
  import Row from './Row.svelte';
  import { view } from './view.svelte.ts';

  let { app }: { app: App } = $props();
  const sh = $derived(app.shared);
  const profile = $derived(app.settings.profile);
  const signedIn = $derived(app.account.status === 'signedIn');
  const owned = $derived(sh.rooms.filter((b) => b.own));
  const lapsed = $derived(signedIn && owned.length > 0 && app.account.cert !== null && !hasBands(app.account.bandsUntil));
  const songs = $derived(sh.list.length);
  let asking = $state(false);
  async function get() {
    asking = true;
    const n = await sh.fromAccount();
    asking = false;
    if (!n) app.notify('No shared songs to add.');
  }
</script>

{#if view.part === 'bands/links'}
  <InviteLinks {app} />
{:else}
  {#if !app.online}
    <Notice title="You’re offline" icon={WifiSlash}>You can play the band’s songs that are here. The rest waits for the connection.</Notice>
  {:else if lapsed}
    <Notice title="Your Bands has ended" icon={UsersThree}>
      The band can play and copy its songs, but not edit them until you renew.
      {#snippet actions()}<Button onclick={() => view.go('account')}>See your plan</Button>{/snippet}
    </Notice>
  {:else if !signedIn && songs}
    <Notice title="You’re signed out" icon={UsersThree}>
      This device keeps the band’s songs, but another one can’t get them without signing in.
      {#snippet actions()}<Button onclick={() => view.go('account')}>Sign in</Button>{/snippet}
    </Notice>
  {/if}
  <Group title="You">
    <Row title="Your name" wide>
      {#snippet children(ids)}
        <input
          class="name"
          type="text"
          maxlength="40"
          placeholder="Shown to bandmates"
          aria-labelledby={ids.title}
          value={profile.name}
          onchange={(e) => app.updateSettings((s) => (s.profile.name = e.currentTarget.value))}
        />
      {/snippet}
    </Row>
    <Row title="Your colour" sub="Marks your changes and your caret in shared songs" wide>
      {#snippet children(ids)}
        <div class="swatches" role="radiogroup" aria-labelledby={ids.title}>
          {#each PROFILE_COLORS as c, i (c)}
            <label class="swatch" class:on={profile.color === c} style:--swatch={c}>
              <input
                type="radio"
                name="profile-color"
                aria-label={`Colour ${i + 1}`}
                checked={profile.color === c}
                onchange={() => app.updateSettings((s) => (s.profile.color = c))}
              />
            </label>
          {/each}
        </div>
      {/snippet}
    </Row>
  </Group>
  <Group title="Shared songs">
    <Row
      title="Songs on this device"
      sub={songs
        ? `${songs} ${songs === 1 ? 'song' : 'songs'} from ${sh.rooms.length === 1 ? sh.rooms[0]!.name : `${sh.rooms.length} bands`}`
        : 'None yet. Start or join a band from the navigation on Home.'}
      wide
    >
      {#if signedIn}<Button busy={asking} busyWord="Looking" disabled={app.account.busy || !app.online} onclick={() => void get()}>Get my shared songs</Button>{/if}
    </Row>
    {#if owned.length}
      <Row title="Open invite links" sub="Who has one can join until it runs out, or until you revoke it">
        {#snippet children(ids)}<PartButton part="bands/links" describedby={ids.title} disabled={!app.online}>Show</PartButton>{/snippet}
      </Row>
    {/if}
  </Group>
  <Group title="Privacy">
    <p>
      Shared songs, their takes and edit history are kept on the sync server (Advanced), in the EU, until the song’s owner deletes it. Your name and
      colour are shown to bandmates. Leaving a shared song takes you out of its band and all the band’s songs; when the owner removes a song, it goes
      for everyone with its takes and history. Your own songs aren’t shared with anyone; with cloud backup on, copies are kept in your account (Settings
      → Backup).
    </p>
  </Group>
{/if}

<style>
  .name {
    width: 230px;
    height: 36px;
    padding: 0 11px;
  }
  .swatches {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .swatch {
    position: relative;
    width: 26px;
    height: 26px;
    border: 2px solid transparent;
    border-radius: 50%;
    background: var(--swatch);
    cursor: pointer;
  }
  .swatch.on {
    border-color: var(--page);
    box-shadow: 0 0 0 2px var(--ink);
  }
  .swatch:has(input:focus-visible) {
    outline: 2.5px solid var(--ink);
    outline-offset: 4px;
  }
  .swatch input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  @media (pointer: coarse) {
    .swatches {
      gap: 0;
    }
    /* 44 to touch around the same circle. */
    .swatch {
      min-height: 0;
      margin: 9px;
    }
    .swatch input {
      inset: -11px;
      width: 44px;
      height: 44px;
    }
  }
  @media (max-width: 699px) {
    .name {
      width: 100%;
    }
    /* Two lines of four. */
    .swatches {
      max-width: 190px;
    }
  }
</style>
