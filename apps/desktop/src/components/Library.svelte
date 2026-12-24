<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import BackupNotice from './BackupNotice.svelte';
  import { parseQuery, practicedLabel, type SongEntry } from '../library/library.ts';
  import { LIBRARY_SORTS, type LibrarySort } from '../settings/settings.ts';
  import Lazy from './Lazy.svelte';
  import { tagsDialog } from './onDemand.ts';
  import { contextMenu } from '../menus/trigger.ts';
  import { libraryBackgroundMenu, songRowMenu, SORT_LABELS, type LibraryMenuHost } from '../menus/library.ts';
  import { bandName } from '../shared/shared.svelte.ts';
  import { ago } from '../shared/activity.ts';
  import { escapeCloses, focusAfterDialog } from '../platform/focus.ts';
  import CaretDown from '../ui/icons/CaretDown.svelte';
  import Copy from '../ui/icons/Copy.svelte';
  import DotsThreeVertical from '../ui/icons/DotsThreeVertical.svelte';
  import LinkSimple from '../ui/icons/LinkSimple.svelte';
  import Note from '../ui/icons/Note.svelte';
  import PencilSimple from '../ui/icons/PencilSimple.svelte';
  import Plus from '../ui/icons/Plus.svelte';
  import ShareNetwork from '../ui/icons/ShareNetwork.svelte';
  import SignOut from '../ui/icons/SignOut.svelte';
  import Trash from '../ui/icons/Trash.svelte';
  import UsersThree from '../ui/icons/UsersThree.svelte';
  import X from '../ui/icons/X.svelte';

  let { app }: { app: App } = $props();


  /** Song whose tags are being edited. */
  let tagging = $state<SongEntry | null>(null);

  /** Song being renamed inline, and the draft title. */
  let editing = $state<string | null>(null);
  let draft = $state('');

  function startRename(e: SongEntry) {
    editing = e.id;
    draft = e.title;
  }
  function finishRename(e: SongEntry, save: boolean) {
    if (editing !== e.id) return;
    editing = null;
    if (save) void app.renameSong(e, draft);
  }
  const focusSelect = (el: HTMLInputElement) => {
    el.focus();
    el.select();
  };

  // Right-click menus (docs/23): the same commands the row buttons and the palette run.
  // Built when a menu opens, so it reflects the settings at that moment.
  function openBackupSettings() {
    app.settingsPage = 'backup';
    app.settingsOpen = true;
  }
  function openAccountSettings() {
    app.settingsPage = 'account';
    app.settingsOpen = true;
  }
  const buildHost = (): LibraryMenuHost => ({
    open: (e) => app.open(e),
    startRename,
    removeSong: (e) => app.removeSong(e),
    openShare: app.library.saveBundle ? (e) => app.openShare(e) : undefined,
    openExport: app.library.saveExport ? (e) => app.openExport(e) : undefined,
    makeShared: (e) => makeShared(e),
    showHistory:
      app.library.history && app.library.readRevision
        ? async (e) => {
            await app.open(e);
            if (app.current?.id === e.id) await app.openHistory();
          }
        : undefined,
    copyDemo: app.settings.display.tabEditor
      ? async (e) => {
          await app.open(e);
          if (app.current?.id === e.id && app.songData) await app.copyExampleToEdit(e.title, app.songData);
        }
      : undefined,
    editTags: app.library.saveSong ? (e) => (tagging = e) : undefined,
    reveal: app.library.reveal ? (e) => app.library.reveal!(e.id) : undefined,
    invite: (e) => app.shared.invite(e.id),
    copyShared: (e) => app.shared.copy(e.id),
    askLeave: (e) => (leaving = e.id),
    pickFile: () => app.pickFile(),
    backup: app.backup ? openBackupSettings : undefined,
    newSong: app.settings.display.tabEditor ? () => app.run('newSong') : undefined,
    get sort() {
      return app.settings.library.sort;
    },
    setSort: (s) => app.setLibrarySort(s),
    get showExamples() {
      return app.settings.library.showExamples;
    },
    setShowExamples: (on) => app.updateSettings((st) => (st.library.showExamples = on)),
  });
  const rowMenu = (e: SongEntry) => ({ state: app.contextMenu, label: e.title, items: () => songRowMenu(buildHost(), e) });
  const listMenu = $derived({ state: app.contextMenu, label: 'Library', items: () => libraryBackgroundMenu(buildHost()) });

  /** The row's ⋮ button: the right-click menu, for touch, the keyboard and anyone who doesn't right-click. */
  function openRowMenu(e: SongEntry, el: HTMLElement) {
    const r = el.getBoundingClientRect();
    app.contextMenu.open({ x: r.left, y: r.bottom, label: e.title, items: songRowMenu(buildHost(), e), opener: el });
  }

  // Your own songs first, then the bundled demos under a heading of their own.
  const own = $derived(app.filtered.filter((e) => e.source !== 'shared' && e.source !== 'builtin'));
  const demos = $derived(app.filtered.filter((e) => e.source === 'builtin'));
  const personal = $derived([...own, ...demos]);
  const sharedRows = $derived(app.filtered.filter((e) => e.source === 'shared'));
  /** Shared songs by band (room), the band you own first. A heading only when there's more than one band. */
  const bandGroups = $derived.by(() => {
    const groups = new Map<string, { room: string; name: string; members: number; rows: SongEntry[] }>();
    for (const e of sharedRows) {
      const rec = app.shared.byId(e.id);
      const room = rec?.room ?? e.id;
      let g = groups.get(room);
      if (!g) groups.set(room, (g = { room, name: rec ? bandName(rec) : 'A band', members: rec?.band?.members ?? 0, rows: [] }));
      g.rows.push(e);
    }
    return [...groups.values()].sort((a, b) => Number(b.name === 'Your band') - Number(a.name === 'Your band'));
  });
  /** Shared row asking "Leave?" before it does. */
  let leaving = $state<string | null>(null);
  const dotLabel = { online: 'Online', connecting: 'Connecting', offline: 'Offline', gone: 'No longer shared' } as const;

  function makeShared(e: SongEntry) {
    app.shared.start(e);
  }

  // Built-in songs are test fixtures and demos shipped with the app, whatever their meta.author says.
  const sourceLabel = (e: SongEntry) =>
    e.source === 'builtin' ? 'Demo' : e.author === 'claude' ? (e.edited ? 'Claude · edited' : 'Claude') : e.author === 'import' ? 'Imported' : 'You';
  const sourceTitle = (e: SongEntry) =>
    e.source === 'builtin'
      ? 'Built-in demo (practice stats are not kept)'
      : e.author === 'claude'
        ? e.edited
          ? 'Written by Claude, edited by you'
          : 'Written by Claude'
        : e.author === 'import'
          ? 'Imported file'
          : 'Written by you';

  // Tags live in a dropdown: a long tag list must not push the songs off screen.
  const activeTags = $derived(parseQuery(app.query).tags);
  let tagsOpen = $state(false);
  let tagFind = $state('');
  let tagsBox = $state<HTMLElement>();
  // Tags checked when the dropdown opened come first, so they can be unchecked without scrolling.
  // The order holds while it is open: moving a row would take focus off its checkbox.
  let pinned = $state<string[]>([]);
  const shownTags = $derived(
    app.tags
      .filter((t) => t.tag.toLowerCase().includes(tagFind.trim().toLowerCase()))
      .sort((a, b) => Number(pinned.includes(b.tag.toLowerCase())) - Number(pinned.includes(a.tag.toLowerCase()))),
  );
  function toggleTags() {
    tagsOpen = !tagsOpen;
    if (tagsOpen) pinned = [...activeTags];
  }
  function clearTags() {
    for (const t of app.tags) if (activeTags.includes(t.tag.toLowerCase())) app.toggleTag(t.tag);
  }
  function onWindowDown(e: PointerEvent) {
    if (tagsOpen && tagsBox && !tagsBox.contains(e.target as Node)) tagsOpen = false;
  }

  /**
   * A tooltip whose text is made when the pointer first enters: the first date formatted in a page
   * builds the locale's formatter (~15 ms, far more on a slow CPU), which would otherwise land on
   * startup or on pressing Play (that updates the row's last practiced).
   */
  function hoverTitle(text: () => string) {
    return (el: HTMLElement) => {
      const set = () => (el.title = text());
      el.addEventListener('pointerenter', set);
      return () => el.removeEventListener('pointerenter', set);
    };
  }
</script>

<svelte:window onpointerdown={onWindowDown} />

{#snippet more(e: SongEntry)}
  <button class="ghost row-more" title="More actions" aria-label="More actions for {e.title}" aria-haspopup="menu" onclick={(ev) => openRowMenu(e, ev.currentTarget)}><DotsThreeVertical size={18} /></button>
{/snippet}

<aside class="library" aria-label="Library">
  <div class="head">
    <input type="search" placeholder="Search songs" bind:value={app.query} aria-label="Search songs" />
    <button onclick={() => app.pickFile()} title="Import a file (Ctrl+O)">Import</button>
    {#if app.settings.display.tabEditor}
      <button class="new" onclick={() => app.run('newSong')} title="New song (Ctrl+N)" aria-label="New song"><Plus size={13} /></button>
    {/if}
  </div>
  <div class="tools">
    <label>
      <span class="sr">Sort</span>
      <select
        value={app.settings.library.sort}
        onchange={(ev) => app.setLibrarySort(ev.currentTarget.value as LibrarySort)}
        title={app.query && parseQuery(app.query).text ? 'Search results are ordered by match' : 'Sort'}
      >
        {#each LIBRARY_SORTS as s (s)}
          <option value={s}>{SORT_LABELS[s]}</option>
        {/each}
      </select>
    </label>
    {#if app.tags.length}
      <div class="tags-box" bind:this={tagsBox} use:escapeCloses={{ open: () => tagsOpen, close: () => (tagsOpen = false) }}>
        <button class="tags-button" class:on={activeTags.length > 0} aria-expanded={tagsOpen} aria-haspopup="true" onclick={toggleTags}>
          Tags{activeTags.length ? ` · ${activeTags.length}` : ''}
          <CaretDown size={11} />
        </button>
        {#if tagsOpen}
          <div class="tags-pop float" data-layer role="group" aria-label="Filter by tag">
            {#if app.tags.length > 8}
              <input type="search" placeholder="Find a tag" aria-label="Find a tag" bind:value={tagFind} />
            {/if}
            <div class="tag-list">
              {#each shownTags as t (t.tag.toLowerCase())}
                {@const on = activeTags.includes(t.tag.toLowerCase())}
                <label class="tag-row" class:on>
                  <input type="checkbox" checked={on} onchange={() => app.toggleTag(t.tag)} />
                  <span class="tag-name">{t.tag}</span>
                  <span class="count">{t.count}</span>
                </label>
              {:else}
                <p class="none">No tag matches.</p>
              {/each}
            </div>
            <div class="tags-foot">
              <span>Songs match every checked tag</span>
              {#if activeTags.length}<button class="ghost" onclick={clearTags}>Clear</button>{/if}
            </div>
          </div>
        {/if}
      </div>
    {/if}
  </div>
  {#if activeTags.length}
    <div class="chips" role="group" aria-label="Active tag filters">
      {#each app.tags.filter((t) => activeTags.includes(t.tag.toLowerCase())) as t (t.tag.toLowerCase())}
        <button class="chip" onclick={() => app.toggleTag(t.tag)} aria-label="Remove tag filter {t.tag}">#{t.tag} <X size={10} /></button>
      {/each}
    </div>
  {/if}
  <BackupNotice backup={app.backup} cloud={app.cloudBackup} openSettings={openBackupSettings} openAccount={openAccountSettings} />
  <ul use:contextMenu={listMenu}>
    <li class="group">
      <span id="shared-head">Shared songs</span>
      <button class="ghost" onclick={() => (app.shared.joinOpen = true)} title="Join a shared song with an invite link">Join…</button>
    </li>
    {#each bandGroups as g (g.room)}
    {#if bandGroups.length > 1}
      <li class="band-head" aria-label="{g.name}{g.members > 1 ? `, ${g.members} people` : ''}">
        {g.name}{#if g.members > 1}<span class="dim"> · {g.members} people</span>{/if}
      </li>
    {/if}
    {#each g.rows as e (e.id)}
      {@const open = app.current?.id === e.id}
      {@const rec = app.shared.byId(e.id)}
      {@const fresh = !open && !!rec && app.shared.isNew(rec)}
      {@const changed = !open && !!rec && app.shared.isChanged(rec)}
      <li class:active={open} use:contextMenu={rowMenu(e)}>
        <button class="row" onclick={() => app.open(e)} aria-current={open ? 'true' : undefined}>
          <span class="text">
            <span class="title"
              >{#if fresh}<span class="badge" title="Added to the band, not opened here yet">new</span>{:else if changed}<span
                  class="changed-dot"
                  role="img"
                  aria-label="Changed"
                  title="Changed since you last opened it"
                ></span>{/if}{e.title}</span
            >
            <span class="meta"
              >{#if changed && rec?.changedBy && rec.changedAt}{rec.changedBy} changed it · {ago(rec.changedAt)}{:else}{e.artist ?? 'Shared'}{/if}</span
            >
          </span>
          {#if open && app.shared.state}
            {@const myId = app.shared.myId}
            {@const shown = app.shared.members.filter((m) => m.id === myId || app.shared.online.includes(m.id))}
            {@const hidden = app.shared.members.length - shown.length}
            <span class="members" aria-label="{app.shared.online.length} online{hidden ? `, ${hidden} more offline` : ''}">
              {#each shown as m (m.id)}
                <span class="av" style:background={m.color} title={m.name}>{(m.name || '?').slice(0, 1).toUpperCase()}</span>
              {/each}
              {#if hidden > 0}
                <span class="av more" title="{hidden} offline">+{hidden}</span>
              {/if}
            </span>
            <span class="conn {app.shared.state}" role="img" aria-label={dotLabel[app.shared.state]} title={dotLabel[app.shared.state]}></span>
          {/if}
        </button>
        <span class="actions">
          {#if leaving === e.id}
            {@const size = app.shared.roomSize(e.id)}
            <span class="ask"
              >{#if rec?.role === 'owner'}Delete for everyone?{:else if size > 1}Leave the band ({size} songs)?{:else}Leave?{/if}</span
            >
            <button class="ghost" onclick={() => ((leaving = null), void app.shared.leave(e.id))}>Yes</button>
            <button class="ghost" onclick={() => (leaving = null)}>No</button>
          {:else}
            {#if open && app.shared.state}
              <button class="ghost" title="Notes on bars" aria-label="Notes for {e.title}" onclick={() => app.shared.showNotes()}
                ><Note size={15} />{app.shared.openNotes.length ? app.shared.openNotes.length : ''}</button
              >
            {/if}
            <button class="ghost quick" title="Invite link" aria-label="Share link for {e.title}" onclick={() => void app.shared.invite(e.id)}><LinkSimple size={15} /></button>
            <button class="ghost quick" title="Make a copy in your library" aria-label="Make a copy of {e.title}" onclick={() => void app.shared.copy(e.id)}><Copy size={15} /></button>
            <button class="ghost quick" title={rec?.role === 'owner' ? 'Delete this shared song for everyone' : 'Leave this shared song'} aria-label="Leave {e.title}" onclick={() => (leaving = e.id)}>{#if rec?.role === 'owner'}<Trash size={15} />{:else}<SignOut size={15} />{/if}</button>
          {/if}
        </span>
        {@render more(e)}
      </li>
    {/each}
    {:else}
      {#if !app.query}
        {@const pick = own.find((x) => x.id === app.current?.id && x.format === 'json') ?? own.find((x) => x.format === 'json')}
        <li class="empty start band-start">
          <span>Write and practise songs with your band: everyone edits the same tab live and hears each other's takes.</span>
          <span class="start-actions">
            {#if pick}<button class="ghost" onclick={() => app.shared.start(pick)} title="Share “{pick.title}” with your band">Share a song…</button>{/if}
            <button class="ghost" onclick={() => (app.shared.joinOpen = true)}>Join with a link…</button>
          </span>
        </li>
      {/if}
    {/each}
    <li class="group"><span>Your songs</span></li>
    {#if !own.length && !app.query}
      <li class="empty start">
        <span>Nothing here yet. Try a demo, or bring your own tabs: Guitar Pro, MusicXML or alphaTex.</span>
        <span class="start-actions">
          <button class="primary" onclick={() => void app.openStarterDemo()}>Open a demo song</button>
          <button onclick={() => app.pickFile()}>Import a file</button>
        </span>
        <span class="small-hint">Or drop files anywhere on the window.</span>
      </li>
    {/if}
    {#each personal as e (e.id)}
      {#if e.id === demos[0]?.id}
        <li class="group">
          <span>Demo songs</span>
          <button class="ghost" onclick={() => (app.updateSettings((s) => (s.library.showExamples = false)), focusAfterDialog())} title="Hide the demo songs (Settings → Library brings them back)"
            >Hide</button
          >
        </li>
      {/if}
      <li class:active={app.current?.id === e.id} use:contextMenu={rowMenu(e)}>
        {#if editing === e.id}
          <form class="rename" onsubmit={(ev) => (ev.preventDefault(), finishRename(e, true))}>
            <input
              use:focusSelect
              bind:value={draft}
              maxlength="120"
              aria-label="New title for {e.title}"
              onkeydown={(ev) => ev.key === 'Escape' && (ev.stopPropagation(), finishRename(e, false))}
              onblur={() => finishRename(e, true)}
            />
          </form>
        {:else}
        <button class="row" ondblclick={() => e.source === 'imported' && startRename(e)} onclick={() => app.open(e)} aria-current={app.current?.id === e.id ? 'true' : undefined}>
          <span class="text">
            <span class="title"
              >{#if app.isNew(e)}<span class="new" title="New from Claude, not opened yet">new</span>{/if}{#if e.source === 'shared' && app.drafts.get(e.id)}<span
                  class="new"
                  title="Claude’s draft waits for your review">draft</span
                >{/if}{e.title}</span
            >
            <span class="meta"
              ><span title={sourceTitle(e)}>{sourceLabel(e)}</span>{e.artist && e.source !== 'builtin' && e.artist.toLowerCase() !== sourceLabel(e).toLowerCase() ? ` · ${e.artist}` : ''}{#if app.lastPracticed[e.id]}{@const at = app.lastPracticed[e.id]!}<span {@attach hoverTitle(() => `Last practiced ${new Date(at).toLocaleString()}`)}>{` · ${practicedLabel(at)}`}</span
                >{/if}</span
            >
          </span>
          {#if e.difficulty}
            <span class="dots" title="Difficulty {e.difficulty}/5" role="img" aria-label="Difficulty {e.difficulty} of 5"
              >{#each { length: 5 }, i (i)}<i class:full={i < e.difficulty}></i>{/each}</span
            >
          {/if}
        </button>
        {#if e.source === 'imported'}
          <span class="actions">
            <button class="ghost quick" title="Rename (or double-click the song)" aria-label="Rename {e.title}" onclick={() => startRename(e)}><PencilSimple size={15} /></button>
            {#if app.library.saveBundle}<button class="ghost quick" title="Share as one .fretline file, with its takes" aria-label="Share {e.title}" onclick={() => void app.openShare(e)}><ShareNetwork size={15} /></button>{/if}
            {#if e.format === 'json'}<button class="ghost quick" title="Make shared: edit it together online" aria-label="Make {e.title} shared" onclick={() => void makeShared(e)}><UsersThree size={15} /></button>{/if}
            <button class="ghost quick" title="Remove from library" aria-label="Remove {e.title} from library" onclick={() => app.removeSong(e)}><Trash size={15} /></button>
          </span>
        {/if}
        {@render more(e)}
        {/if}
      </li>
    {:else}
      {#if app.query}
        <li class="empty">No matches.</li>
      {:else if !app.settings.library.showExamples}
        <li class="empty">
          <button class="link" onclick={() => app.updateSettings((s) => (s.library.showExamples = true))}>Show the demo songs</button>
        </li>
      {/if}
    {/each}
  </ul>
  {#if app.daily}
    {@const d = app.daily}
    <div class="goal" title="Daily goal: {d.goalMinutes} min (Settings → Practice)">
      <span>{d.todayMinutes} / {d.goalMinutes} min today</span>
      <span class="streak" class:met={d.metToday}>{d.streak ? `${d.streak}-day streak` : 'No streak yet'}</span>
      <div class="meter"><div class="fill" style:width="{Math.min(100, (d.todayMinutes / d.goalMinutes) * 100)}%"></div></div>
    </div>
  {/if}
</aside>
<Lazy when={!!tagging} keep soon load={tagsDialog} props={{ app, entry: tagging, onClose: () => (tagging = null) }} />

<style>
  .library {
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--frame);
  }
  .head {
    display: flex;
    gap: 6px;
    padding: 10px 10px 6px;
  }
  .goal {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 4px 8px;
    padding: 10px 12px;
    border-top: 1px solid var(--line);
    font-size: 12px;
    color: var(--dim);
    font-variant-numeric: tabular-nums;
  }
  .streak.met {
    color: var(--ink);
    font-weight: 600;
  }
  .goal .meter {
    flex-basis: 100%;
    height: 4px;
    border-radius: 2px;
    background: var(--key2);
    overflow: hidden;
  }
  .goal .fill {
    height: 100%;
    background: var(--ink);
  }
  input {
    flex: 1;
    min-width: 0;
  }
  ul {
    list-style: none;
    margin: 0;
    border-top: 1px solid var(--line);
    padding: 4px;
    overflow: auto;
    flex: 1;
  }
  li {
    position: relative;
    display: flex;
    border-radius: 9px;
    /* Large libraries: skip layout and paint of rows outside the viewport. */
    content-visibility: auto;
    contain-intrinsic-size: auto 52px;
  }
  li.active {
    background: var(--key);
  }
  .row {
    flex: 1;
    display: flex;
    gap: 10px;
    align-items: center;
    text-align: left;
    background: none;
    border: none;
    padding: 8px;
    min-width: 0;
  }
  .row:hover {
    background: var(--key);
  }
  .text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .title,
  .meta {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .meta {
    font-size: 12px;
    color: var(--dim);
  }
  .dots {
    margin-left: auto;
    flex: none;
    display: flex;
    gap: 2px;
  }
  .dots i {
    width: 4px;
    height: 4px;
    border: 1px solid var(--dim);
    border-radius: 50%;
  }
  .dots .full {
    background: var(--dim);
  }
  .row-more {
    flex: none;
    width: 24px;
    padding: 0;
    color: var(--dim);
  }
  .actions {
    position: absolute;
    right: 26px;
    top: 50%;
    transform: translateY(-50%);
    display: flex;
    gap: 2px;
    opacity: 0;
    background: var(--key);
    border-radius: 9px;
  }
  /* These appear under the pointer. Narrow, so that a click in the middle of the row still opens the song. */
  @media (hover: hover) {
    .actions button {
      width: 22px;
      padding: 5px 0;
      text-align: center;
    }
  }
  li:hover .actions,
  .actions:focus-within {
    opacity: 1;
  }
  .rename {
    flex: 1;
    display: flex;
    padding: 6px;
  }
  .rename input {
    flex: 1;
    min-width: 0;
  }
  .tools {
    display: flex;
    gap: 6px;
    padding: 0 10px 10px;
  }
  .tools label {
    flex: 1;
    display: flex;
  }
  .tools select {
    flex: 1;
    min-width: 0;
  }
  .tags-box {
    position: relative;
  }
  .tags-button {
    display: flex;
    align-items: center;
    gap: 4px;
    height: 100%;
  }
  .tags-pop {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    z-index: 20;
    width: 240px;
    padding: 8px;
  }
  .tags-pop input[type='search'] {
    width: 100%;
    margin-bottom: 6px;
  }
  .tag-list {
    max-height: 280px;
    overflow: auto;
  }
  .tag-row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 5px 6px;
    border-radius: 5px;
    font-size: 13px;
    cursor: pointer;
  }
  .tag-row:hover,
  .tag-row.on {
    --dim: var(--ink);
    background: var(--key2);
  }
  .tag-row input {
    flex: none;
    margin: 0;
  }
  .tag-name {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .count,
  .none,
  .tags-foot {
    font-size: 12px;
    color: var(--dim);
  }
  .none {
    margin: 6px;
  }
  .tags-foot {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    margin-top: 4px;
    padding: 6px 6px 0;
    border-top: 1px solid var(--line);
  }
  .tags-foot button {
    padding: 2px 6px;
    font-size: 12px;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 0 10px 10px;
  }
  .chip {
    padding: 1px 10px;
    border-radius: 12px;
    font-size: 12px;
    background: var(--key2);
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
  .link {
    display: block;
    margin-top: 6px;
    padding: 0;
    background: none;
    border: none;
    color: var(--ink);
    text-decoration: underline;
  }
  .group {
    justify-content: space-between;
    align-items: center;
    margin-top: 8px;
    padding: 6px 8px 2px;
    font-size: 12px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--dim);
  }
  .group button {
    padding: 1px 8px;
    font-size: 12px;
    text-transform: none;
    letter-spacing: 0;
  }
  .small {
    padding: 4px 8px;
    font-size: 12px;
  }
  .ask {
    align-self: center;
    padding: 0 4px;
    font-size: 12px;
  }
  .members {
    display: flex;
    flex: none;
    margin-left: auto;
  }
  .av {
    width: 18px;
    height: 18px;
    margin-left: -4px;
    border-radius: 50%;
    border: 1px solid var(--frame);
    font-size: 12px;
    line-height: 16px;
    text-align: center;
    color: var(--on-paint);
  }
  .av.more {
    width: auto;
    min-width: 18px;
    padding: 0 4px;
    box-sizing: border-box;
    background: var(--key2);
    color: var(--ink);
  }
  .conn {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--field);
  }
  .conn.online {
    background: var(--ink);
  }
  .conn.connecting {
    background: var(--dim);
  }
  .empty,
  .hint {
    padding: 16px 8px;
    color: var(--dim);
  }
  .start {
    flex-direction: column;
    gap: 10px;
    padding: 10px 8px 14px;
    font-size: 13px;
  }
  .start-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .small-hint {
    font-size: 12px;
  }
  /* No dropping files with a finger. */
  @media (pointer: coarse) {
    .small-hint {
      display: none;
    }
  }
  /* No hover on touch: ⋮ has every action, so the title keeps the room. What isn't in its menu stays. */
  @media (hover: none) {
    .actions {
      position: static;
      transform: none;
      align-self: center;
      opacity: 1;
      background: none;
    }
    .actions .quick {
      display: none;
    }
    .row-more {
      width: 44px;
      min-height: 44px;
    }
  }
  .band-head {
    padding: 6px 8px 0;
    font-size: 12px;
    font-weight: 600;
    color: var(--ink);
  }
  .band-head .dim {
    font-weight: 400;
    color: var(--dim);
  }
  .badge {
    display: inline-block;
    margin-right: 6px;
    padding: 0 5px;
    border-radius: 6px;
    background: var(--ink);
    color: var(--on-ink);
    font-size: 12px;
    font-weight: 600;
    line-height: 15px;
    vertical-align: 1px;
    text-transform: uppercase;
  }
  .changed-dot {
    display: inline-block;
    width: 7px;
    height: 7px;
    margin-right: 6px;
    border-radius: 50%;
    background: var(--ink);
    vertical-align: 1px;
  }
  /* The editor has no phone layout. */
  :global(.app.phone) .new {
    display: none;
  }
</style>
