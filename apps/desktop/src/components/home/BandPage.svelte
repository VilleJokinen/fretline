<!--
  A band (docs/07#a-band): its songs with who changed them last, who is in it, the invite link, and what there is to manage.
  Only what this device knows: the last change to a song, not where people are. What is wrong is said by Notices.
-->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import type { SongEntry } from '../../library/library.ts';
  import { agoInWords } from '../../shared/activity.ts';
  import { ShareError } from '../../shared/client.ts';
  import type { Band } from '../../shared/shared.svelte.ts';
  import Avatar from '../../ui/Avatar.svelte';
  import Button from '../../ui/Button.svelte';
  import LinkSimple from '../../ui/icons/LinkSimple.svelte';
  import PencilSimple from '../../ui/icons/PencilSimple.svelte';
  import SignOut from '../../ui/icons/SignOut.svelte';
  import UsersThree from '../../ui/icons/UsersThree.svelte';
  import BandWindow from './BandWindow.svelte';
  import { everyMinute } from './minute.svelte.ts';
  import SongList from './SongList.svelte';

  type Asked = 'add' | 'rename' | 'leave' | null;
  /** `asked`: the window that is open; the page's head opens one, too. */
  let { app, band, asked, onask }: { app: App; band: Band; asked: Asked; onask: (what: Asked) => void } = $props();

  const sh = $derived(app.shared);
  const time = everyMinute();

  // What changed while the app was away, also in the song that is open. Once a visit, not with every change.
  const shown = $derived(band.room);
  $effect(() => {
    const room = shown;
    const t = setTimeout(() => void sh.checkChanges(true, room));
    return () => clearTimeout(t);
  });

  let byName = $state(false);
  const changes = $derived(new Map(sh.changes(band.room).map((c) => [c.id, c])));
  const songs = $derived.by(() => {
    const ids = new Set(sh.list.filter((x) => x.room === band.room).map((x) => x.id));
    const of = app.entries.filter((e) => ids.has(e.id));
    const named = of.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true }));
    if (byName) return named;
    // A song that has just come counts as the latest although nobody changed it since.
    const at = (e: SongEntry) => {
      const x = sh.byId(e.id);
      return changes.get(e.id)?.at ?? (x && sh.isNew(x) ? x.addedAt : 0);
    };
    return named.sort((a, b) => at(b) - at(a));
  });
  function about(e: SongEntry): string {
    const x = sh.byId(e.id);
    const c = changes.get(e.id);
    const what = c ? `${c.who} changed it ${agoInWords(c.at, time.now)}` : x?.latest === 0 ? 'Not changed since it was added' : '';
    if (x && sh.isNew(x)) return what || 'Not opened here yet';
    return what || (e.artist ?? '');
  }

  const people = $derived(sh.peopleIn(band));
  const last = $derived(sh.changes(band.room));
  function doing(id: string, role: string): string {
    if (role === 'owner') return 'Owner';
    const c = last.find((x) => x.by === id);
    if (c) return `Changed ${c.title} ${agoInWords(c.at, time.now)}`;
    return role === 'viewer' ? 'Listens and plays' : 'Can edit';
  }

  const mayInvite = $derived(band.role !== 'viewer');
  let copying = $state(false);
  async function copyLink() {
    if (copying) return;
    copying = true;
    try {
      const link = sh.linkTo(band.room);
      // Safari lets a page write to the clipboard only as part of the click itself: it gets the promise.
      if (typeof ClipboardItem === 'function' && navigator.clipboard.write)
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': link.then((t) => new Blob([t], { type: 'text/plain' })) })]);
      else await navigator.clipboard.writeText(await link);
      app.notify('Invite link copied. It works for a week, for up to 10 people.');
    } catch {
      // What the server said, or a clipboard that is closed: the window shows the link to copy by hand.
      const link = await sh.linkTo(band.room).catch((e: unknown) => {
        app.notify(e instanceof ShareError ? e.message : String(e));
        return null;
      });
      if (link) {
        sh.manage(band.base.id);
        sh.link = link;
      }
    } finally {
      copying = false;
    }
  }
</script>

<div class="columns">
  <section aria-labelledby="band-songs">
    <div class="head">
      <h2 id="band-songs">Songs</h2>
      <div class="filters" role="group" aria-label="Order">
        <button class="ghost" class:on={!byName} aria-pressed={!byName} onclick={() => (byName = false)}>Last changed</button>
        <button class="ghost" class:on={byName} aria-pressed={byName} onclick={() => (byName = true)}>Name</button>
      </div>
    </div>
    <SongList {app} entries={songs} label="Songs of {band.name}" {about} />
  </section>
  <aside>
    <section aria-labelledby="band-people">
      <h2 id="band-people">Members</h2>
      {#if people.length}
        <ul>
          {#each people as m (m.id)}
            <li>
              <Avatar name={m.name || 'Bandmate'} color={m.color} size={34} said />
              <span class="who"><span>{m.you ? 'You' : m.name || 'Bandmate'}</span><small>{doing(m.id, m.role)}</small></span>
            </li>
          {/each}
        </ul>
      {:else}
        <p>Who is in it shows here once the band’s server answers.</p>
      {/if}
    </section>
    {#if mayInvite}
      <section aria-labelledby="band-invite">
        <h2 id="band-invite">Invite</h2>
        <p>Anyone with the link can join from a browser. Nothing to install.</p>
        <Button class="copy" icon={LinkSimple} busy={copying} busyWord="Making a link" disabled={!app.online} onclick={() => void copyLink()}>Copy invite link</Button>
      </section>
    {/if}
    <section class="manage" aria-labelledby="band-manage">
      <h2 id="band-manage">Manage</h2>
      <Button kind="plain" icon={PencilSimple} onclick={() => onask('rename')}>Rename the band</Button>
      <Button kind="plain" icon={UsersThree} onclick={() => sh.manage(band.base.id)}>Members and links</Button>
      <Button kind="danger" icon={SignOut} onclick={() => onask('leave')}>{band.own ? 'Leave or delete the band' : 'Leave the band'}</Button>
      {#if app.account.status === 'signedOut'}
        <p>
          You’re signed out. This device keeps the band, but another one can’t get it without signing in.
          <button class="link" onclick={() => ((app.settingsPage = 'account'), (app.settingsOpen = true))}>Sign in</button>
        </p>
      {/if}
    </section>
  </aside>
</div>
<BandWindow {app} {band} {asked} onclose={() => onask(null)} />

<style>
  .columns {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 316px;
    gap: 34px;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 6px;
    margin-bottom: 8px;
  }
  h2 {
    margin: 0;
    font-size: 17px;
    font-weight: 700;
    line-height: 32px;
  }
  .head h2 {
    flex: 1;
  }
  .filters {
    display: flex;
    gap: 6px;
  }
  .filters button {
    height: 32px;
    padding: 0 10px;
    border-radius: 8px;
    font-size: 13.5px;
    white-space: nowrap;
  }
  .filters .on {
    font-weight: 600;
  }
  aside {
    display: grid;
    align-content: start;
    gap: 20px;
  }
  aside h2 {
    margin-bottom: 8px;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    gap: 11px;
    padding: 8px 0;
  }
  .who {
    display: grid;
    min-width: 0;
    font-weight: 500;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }
  small {
    color: var(--dim);
    font-size: 13px;
  }
  p {
    margin: 0 0 12px;
    color: var(--dim);
    font-size: 13.5px;
  }
  aside :global(.copy) {
    justify-content: flex-start;
    width: 100%;
  }
  .manage {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
  }
  .manage > :global(button) {
    margin-left: -13px;
  }
  .manage p {
    margin: 12px 0 0;
  }
  .manage .link {
    padding: 0;
    border: 0;
    font-size: inherit;
  }
  @media (max-width: 1279px) {
    .columns {
      grid-template-columns: minmax(0, 1fr);
      gap: 24px;
    }
    aside {
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr));
      gap: 20px 34px;
    }
  }
</style>
