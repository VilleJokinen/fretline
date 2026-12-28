<!-- The open shared song's band (docs/22): who is here and where, the notes on its bars, and what changed lately. -->
<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import { writtenBars, writtenIndexesOf, type NoteInfo } from '@fretline/song-core';
  import type { App } from '../app.svelte.ts';
  import { atStart } from '../practice/furthest.ts';
  import { agoInWords, placeOf } from '../shared/activity.ts';
  import { partVar } from '../theme/partColor.ts';
  import Avatar from '../ui/Avatar.svelte';
  import Button from '../ui/Button.svelte';
  import NumberField from '../ui/NumberField.svelte';
  import Plus from '../ui/icons/Plus.svelte';
  import Select from '../ui/Select.svelte';
  import Tag from '../ui/Tag.svelte';

  let { app }: { app: App } = $props();
  const sh = $derived(app.shared);
  const song = $derived(app.songData);
  const online = $derived(sh.state === 'online');
  const me = $derived(sh.myId);
  const owner = $derived(sh.members.find((m) => m.id === me)?.role === 'owner');

  // What changed, now and every 15 s, and "5 minutes ago" kept fresh.
  let now = $state(Date.now());
  $effect(() => {
    void sh.loadActivity();
    const t = setInterval(() => {
      now = Date.now();
      void sh.loadActivity();
    }, 15_000);
    return () => clearInterval(t);
  });

  // ── Who is here ──────────────────────────────────────────────────────

  /** Yourself, then who is here, then the others. */
  const people = $derived.by(() => {
    const rank = (id: string) => (id === me ? 0 : sh.online.includes(id) ? 1 : 2);
    return [...sh.members].sort((a, b) => rank(a.id) - rank(b.id));
  });
  /** The written bar you are at: the caret's in Edit, else the one that plays. */
  const myBar = $derived((app.editing ? app.editCaret?.bar : undefined) ?? app.timeline?.bars[app.bar]?.masterBarIndex ?? 0);
  function doing(id: string): string {
    if (id === me) {
      const at = song ? placeOf(song, myBar) : '';
      return app.editing ? `Editing ${at}` : atStart(at);
    }
    const where = sh.whereIs(id);
    if (sh.online.includes(id)) return where ? `Editing ${where}` : 'Here now';
    const did = [
      ...sh.sessions.filter((s) => s.user === id).map((s) => s.end),
      ...(sh.takes ?? []).filter((t) => t.by === id).map((t) => t.at),
      ...sh.notes.flatMap((n) => [n.by === id ? (n.edited ?? n.at) : 0, n.resolved?.by === id ? n.resolved.at : 0]),
    ];
    const last = Math.max(0, ...did);
    return last ? atStart(agoInWords(last, now)) : 'Away';
  }

  function goTo(bar: number, track?: string) {
    noteAt = null;
    app.goToWrittenBar(bar, track);
    // There the panel lies over the tab.
    if (app.smallScreen) app.closePanel();
  }

  // ── Notes ────────────────────────────────────────────────────────────

  /** First written bar showing the note's bar (0-based), or -1 when the bar was deleted. */
  const where = (n: NoteInfo) => (song ? (writtenIndexesOf(song, n.bar)[0] ?? -1) : -1);
  const byBar = (a: NoteInfo, b: NoteInfo) => where(a) - where(b) || a.at - b.at;
  const open = $derived(sh.notes.filter((n) => !n.resolved).sort(byBar));
  const done = $derived(sh.notes.filter((n) => n.resolved).sort(byBar));
  const trackName = (id: string) => song?.tracks.find((t) => t.id === id)?.name ?? 'a removed track';
  const colorAt = (bar: number) => {
    const at = app.timeline?.bars.find((b) => b.masterBarIndex === bar);
    return `var(${partVar(at && app.partColors[at.sectionIndex])})`;
  };
  let showDone = $state(false);

  let list = $state<HTMLElement>();
  let adder = $state<HTMLElement>();
  const toAdder = () => adder?.querySelector('button')?.focus();
  /** A new note goes on the bar whose notes were opened, until you go to another bar. */
  let noteAt = $state.raw<{ bar: number; from: number } | null>(null);
  const newBar = $derived((noteAt?.bar ?? myBar) + 1);
  $effect(() => {
    if (noteAt && noteAt.from !== myBar) noteAt = null;
  });
  // Opened for the notes of a bar: there.
  $effect(() => {
    const bar = sh.notesFocus?.bar;
    untrack(() => {
      const at = bar && song ? writtenIndexesOf(song, bar)[0] : undefined;
      noteAt = at === undefined ? null : { bar: at, from: myBar };
    });
    if (!bar) return;
    if (untrack(() => sh.notes.some((n) => n.bar === bar && n.resolved) && !open.some((n) => n.bar === bar))) showDone = true;
    void tick().then(() => {
      const note = list?.querySelector<HTMLElement>('.note.focus');
      note?.scrollIntoView({ block: 'nearest' });
      note?.focus({ preventScroll: true });
    });
  });

  /** What did it goes away with the note: the keys stay in the panel. */
  function change(id: string, act: () => boolean) {
    if (act()) void untilGone(id);
  }
  async function untilGone(id: string) {
    const had = document.activeElement;
    for (let i = 0; i < 20 && had?.isConnected; i++) await new Promise((r) => setTimeout(r, 50));
    if (!had?.isConnected && document.activeElement === document.body) toAdder();
    if (sh.noteEdit?.id === id) sh.noteEdit = null;
  }
  async function startEdit(n: NoteInfo) {
    sh.noteEdit = { id: n.id, text: n.text };
    await tick();
    list?.querySelector<HTMLElement>('[data-edit]')?.focus();
  }
  function stopEdit() {
    sh.noteEdit = null;
    void tick().then(toAdder);
  }
  function saveEdit(n: NoteInfo) {
    const text = sh.noteEdit?.text.trim();
    if (text && text !== n.text && !sh.editNote(n.id, text)) return;
    stopEdit();
  }

  // A new one.
  const barCount = $derived(song ? writtenBars(song).length : 0);
  const draft = $derived(sh.noteDraft && sh.noteDraft.song === app.current?.id ? sh.noteDraft : null);
  // An empty one isn't kept.
  onDestroy(() => {
    if (!sh.noteDraft?.text.trim()) sh.noteDraft = null;
  });
  let input = $state<HTMLTextAreaElement>();
  function write() {
    if (!app.current) return;
    sh.noteDraft = { song: app.current.id, bar: newBar, track: app.editing ? (app.editCaret?.trackId ?? '') : '', text: draft?.text ?? '' };
    void tick().then(() => input?.focus());
  }
  function stopWriting() {
    sh.noteDraft = null;
    void tick().then(toAdder);
  }
  $effect(() => {
    if (!sh.notesCompose) return;
    sh.notesCompose = false;
    untrack(write);
  });
  function add(e: SubmitEvent) {
    e.preventDefault();
    if (draft?.text.trim() && sh.addNote(draft.bar - 1, draft.track || null, draft.text)) stopWriting();
  }
  /** Esc leaves the field, not the panel. */
  const leaves = (stop: () => void) => (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    e.stopPropagation();
    stop();
  };
</script>

{#snippet item(n: NoteInfo)}
  {@const w = sh.who(n.by)}
  {@const i = where(n)}
  <li class="note" class:focus={sh.notesFocus?.bar === n.bar} class:done={!!n.resolved} tabindex="-1">
    <div class="head">
      <Avatar name={sh.avatarName(n.by)} color={w.color} size={22} said />
      <span class="who"><b>{w.name}{n.agent === 'claude' ? ', with Claude' : ''}</b> {agoInWords(n.edited ?? n.at, now)}{n.edited ? ', edited' : ''}{n.track ? `, on ${trackName(n.track)}` : ''}</span>
      <Tag color={colorAt(i)}>{i < 0 || !song ? 'Deleted bar' : atStart(placeOf(song, i))}</Tag>
    </div>
    {#if sh.noteEdit?.id === n.id}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div onkeydown={leaves(stopEdit)}>
        <textarea data-edit bind:value={sh.noteEdit.text} rows="3" maxlength="2000" aria-label="Note text"></textarea>
        <div class="buttons">
          <Button size="small" onclick={() => saveEdit(n)} disabled={!online || !sh.noteEdit.text.trim()}>Save</Button>
          <Button kind="plain" size="small" onclick={stopEdit}>Cancel</Button>
        </div>
      </div>
    {:else}
      <p class="text">{n.text}</p>
      {#if n.resolved}<p class="by">Done: {sh.who(n.resolved.by).name}</p>{/if}
      <div class="buttons">
        <Button size="small" onclick={() => change(n.id, () => sh.resolveNote(n.id, !n.resolved))} disabled={!online}>{n.resolved ? 'Reopen' : 'Done'}</Button>
        <Button kind="plain" size="small" onclick={() => goTo(i, n.track)} disabled={i < 0}>Go there</Button>
        {#if n.by === me}
          <Button kind="plain" size="small" onclick={() => void startEdit(n)} disabled={!online}>Edit</Button>
        {/if}
        {#if n.by === me || owner}
          <Button kind="danger" size="small" onclick={() => change(n.id, () => sh.deleteNote(n.id))} disabled={!online} aria-label="Delete note from {w.name}">Delete</Button>
        {/if}
      </div>
    {/if}
  </li>
{/snippet}

{#if sh.state === 'gone'}
  <p class="state">{sh.why ?? 'This song isn’t shared any more.'}</p>
{:else if !online}
  <p class="state">{sh.state === 'connecting' ? 'Connecting to the band.' : 'No connection. What the band does shows here once it is back.'}</p>
{:else if sh.readOnly}
  <p class="state">{sh.blocker}</p>
{/if}

<ul class="people" aria-label="Who is here">
  {#each people as m (m.id)}
    {@const at = m.id === me ? null : sh.barOf(m.id)}
    <li>
      <Avatar name={sh.avatarName(m.id)} color={m.color} size={32} said />
      <span class="who"><span>{m.id === me ? 'You' : m.name || 'Bandmate'}</span><small>{doing(m.id)}</small></span>
      {#if at !== null}<Button size="small" aria-label="Go there, to {m.name || 'Bandmate'}" onclick={() => goTo(at)}>Go there</Button>{/if}
    </li>
  {/each}
</ul>
{#if online && sh.members.length <= 1}
  <p class="hint">Nobody else has joined yet. Send your bandmates an invite link.</p>
{/if}

<div class="head section" bind:this={adder}>
  <h3>Notes</h3>
  <Button size="small" icon={Plus} disabled={!online} onclick={write}>Add at bar {newBar}</Button>
</div>
<div bind:this={list}>
  {#if draft}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <form class="note" onsubmit={add} onkeydown={leaves(stopWriting)}>
      <div class="at">
        <span aria-hidden="true">Bar</span><NumberField label="Bar" value={draft.bar} min={1} max={barCount} width={56} onchange={(v) => (draft.bar = v)} />
        <Select aria-label="Track" bind:value={draft.track}>
          <option value="">Whole bar</option>
          {#each song?.tracks ?? [] as t (t.id)}<option value={t.id}>{t.name}</option>{/each}
        </Select>
      </div>
      <textarea bind:this={input} bind:value={draft.text} rows="3" maxlength="2000" placeholder="Try palm muting here" aria-label="New note"></textarea>
      <div class="buttons">
        <Button kind="main" size="small" type="submit" disabled={!online || !draft.text.trim()}>Add note</Button>
        <Button kind="plain" size="small" onclick={stopWriting}>Cancel</Button>
      </div>
    </form>
  {/if}
  <ul aria-label="Open notes">
    {#each open as n (n.id)}
      {@render item(n)}
    {:else}
      {#if !draft}<li class="hint">{done.length ? 'Every note is done.' : 'Pin a note to a bar, and the band sees it there.'}</li>{/if}
    {/each}
  </ul>
  {#if done.length}
    <Button class="fold" kind="plain" size="small" aria-expanded={showDone} onclick={() => (showDone = !showDone)}>{done.length} done</Button>
    {#if showDone}
      <ul aria-label="Done notes">
        {#each done as n (n.id)}
          {@render item(n)}
        {/each}
      </ul>
    {/if}
  {/if}
</div>

<div class="head section">
  <h3>Changes</h3>
  <Button kind="plain" size="small" onclick={() => void app.openHistory()}>History</Button>
</div>
<ul class="changes" aria-label="Changes">
  {#each sh.activity.slice(0, 8) as a (a.key)}
    <li><b>{a.who.name}</b> {a.what}, {agoInWords(a.at, now)}</li>
  {:else}
    <li>What the band changes, records and notes shows here.</li>
  {/each}
</ul>

<style>
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  h3 {
    flex: 1;
    margin: 0;
    font-size: 15px;
  }
  .state {
    margin: 0 0 10px;
    padding: 10px 13px;
    border-radius: 11px;
    background: var(--key);
    font-size: 13.5px;
  }
  .people li {
    display: flex;
    align-items: center;
    gap: 11px;
    padding: 7px 0;
  }
  .people .who {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  small {
    display: block;
    color: var(--dim);
    font-size: 13px;
  }
  .hint {
    margin: 4px 0 0;
    color: var(--dim);
    font-size: 13.5px;
  }
  .section {
    display: flex;
    align-items: center;
    margin: 20px 0 6px;
  }
  .note {
    margin-top: 8px;
    padding: 12px 13px;
    border-radius: 11px;
    background: var(--key);
  }
  .note:focus:not(:focus-visible) {
    outline: none;
  }
  /* The notes of the bar that was pressed on the tab. */
  .note.focus {
    box-shadow: inset 3px 0 var(--ink);
  }
  .note .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 8px;
    margin-bottom: 6px;
    color: var(--dim);
    font-size: 13px;
  }
  .note .who {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .note .head > :global(.avatar) {
    font-size: 12px;
  }
  .note .head > :global(.tag) {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  b {
    color: var(--ink);
    font-weight: 700;
  }
  .text {
    margin: 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .done .text {
    color: var(--dim);
  }
  .by {
    margin: 4px 0 0;
    color: var(--dim);
    font-size: 13px;
  }
  .buttons {
    display: flex;
    gap: 6px;
    margin-top: 10px;
  }
  .buttons > :global(button:not(.ghost, .primary, .danger)) {
    background: var(--key2);
  }
  textarea {
    display: block;
    width: 100%;
    resize: vertical;
  }
  .at {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
    font-size: 13px;
  }
  .at > :global(.field) {
    flex: 1;
  }
  div > :global(.fold) {
    margin: 10px 0 0 -10px;
  }
  .changes {
    color: var(--dim);
    font-size: 13.5px;
    line-height: 1.7;
    overflow-wrap: anywhere;
  }
</style>
