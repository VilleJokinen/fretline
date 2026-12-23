<script lang="ts">
  import { writtenBars, writtenIndexesOf, type NoteInfo } from '@fretline/song-core';
  import type { App } from '../app.svelte.ts';

  let { app }: { app: App } = $props();
  let dialog: HTMLDialogElement;
  let input: HTMLTextAreaElement | undefined = $state();

  const sh = $derived(app.shared);
  const song = $derived(app.songData);
  const barCount = $derived(song ? writtenBars(song).length : 0);
  const me = $derived(app.shared.myId);
  const owner = $derived(sh.members.find((m) => m.id === me)?.role === 'owner');
  const online = $derived(sh.state === 'online');

  let bar = $state(1);
  let track = $state('');
  let text = $state('');
  let editing = $state<string | null>(null);
  let draft = $state('');
  let showResolved = $state(false);

  /** Where a new note goes: the focused bar (a marker click), the caret, or the play position. */
  function defaults() {
    const s = app.songData;
    const focus = sh.notesFocus && s ? writtenIndexesOf(s, sh.notesFocus)[0] : undefined;
    const play = app.timeline?.bars[app.bar]?.masterBarIndex;
    bar = (focus ?? (app.editing ? app.editCaret?.bar : undefined) ?? play ?? 0) + 1;
    track = focus === undefined && app.editing ? (app.editCaret?.trackId ?? '') : '';
    text = '';
    editing = null;
  }

  $effect(() => {
    if (sh.notesOpen && !dialog.open) {
      defaults();
      dialog.showModal();
      // Note on this bar…: straight to typing.
      if (sh.notesCompose) queueMicrotask(() => input?.focus());
      sh.notesCompose = false;
    }
    if (!sh.notesOpen && dialog.open) dialog.close();
  });

  function close() {
    sh.notesOpen = false;
    sh.notesFocus = null;
  }

  /** First written bar showing the note's bar (0-based), or -1 when the bar was deleted. */
  const where = (n: NoteInfo) => (song ? (writtenIndexesOf(song, n.bar)[0] ?? -1) : -1);
  const trackName = (id: string | undefined) => (id ? (song?.tracks.find((t) => t.id === id)?.name ?? 'a removed track') : '');
  const byBar = (a: NoteInfo, b: NoteInfo) => where(a) - where(b) || a.at - b.at;
  const open = $derived(sh.notes.filter((n) => !n.resolved).sort(byBar));
  const resolved = $derived(sh.notes.filter((n) => n.resolved).sort(byBar));

  // Made on first use: creating a date formatter costs tens of ms, and the dialog is mounted at startup.
  let fmt: Intl.DateTimeFormat | undefined;
  function when(t: number): string {
    const min = Math.round((Date.now() - t) / 60_000);
    if (min < 1) return 'just now';
    if (min < 60) return `${min} min ago`;
    return (fmt ??= new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })).format(t);
  }

  function add(e: SubmitEvent) {
    e.preventDefault();
    const b = Math.round(bar);
    if (!text.trim() || b < 1 || b > barCount) return;
    if (!sh.addNote(b - 1, track || null, text)) return;
    text = '';
    // Add note is disabled again: be ready for the next one.
    input?.focus();
  }

  function goTo(n: NoteInfo) {
    const i = where(n);
    if (i < 0) return;
    app.goToWrittenBar(i, n.track);
    close();
  }

  function saveEdit(n: NoteInfo) {
    if (draft.trim() && draft.trim() !== n.text && !sh.editNote(n.id, draft)) return;
    editing = null;
  }
</script>

{#snippet item(n: NoteInfo)}
  {@const w = sh.who(n.by)}
  {@const i = where(n)}
  <li class:focus={sh.notesFocus === n.bar} class:done={!!n.resolved}>
    <div class="head">
      <span class="dot" style:background={w.color}></span>
      <span class="name">{w.name}{n.agent === 'claude' ? ' · Claude' : ''}</span>
      <span class="at">{i < 0 ? 'Deleted bar' : `Bar ${i + 1}`}{n.track ? ` · ${trackName(n.track)}` : ''}</span>
      <span class="when">{when(n.edited ?? n.at)}{n.edited ? ' (edited)' : ''}</span>
    </div>
    {#if editing === n.id}
      <textarea bind:value={draft} rows="3" maxlength="2000" aria-label="Note text"></textarea>
      <div class="row">
        <button onclick={() => saveEdit(n)} disabled={!online || !draft.trim()}>Save</button>
        <button onclick={() => (editing = null)}>Cancel</button>
      </div>
    {:else}
      <p class="text">{n.text}</p>
      {#if n.resolved}<p class="sub">Resolved by {sh.who(n.resolved.by).name}</p>{/if}
      <div class="row">
        <button onclick={() => goTo(n)} disabled={i < 0}>Go to</button>
        <button onclick={() => sh.resolveNote(n.id, !n.resolved)} disabled={!online}>{n.resolved ? 'Reopen' : 'Resolve'}</button>
        {#if n.by === me}
          <button onclick={() => ((editing = n.id), (draft = n.text))} disabled={!online}>Edit</button>
        {/if}
        {#if n.by === me || owner}
          <button class="danger" onclick={() => sh.deleteNote(n.id)} disabled={!online} aria-label="Delete note from {w.name}">Delete</button>
        {/if}
      </div>
    {/if}
  </li>
{/snippet}

<dialog bind:this={dialog} aria-labelledby="notes-title" oncancel={close}>
  <h2 id="notes-title">Notes: {app.current?.title}</h2>
  <p class="sub">Notes pinned to bars, for everyone in this shared song. Resolve a note when it’s done.</p>
  <form onsubmit={add}>
    <div class="row">
      <label>Bar <input type="number" min="1" max={barCount} bind:value={bar} /></label>
      <label
        >Track
        <select bind:value={track}>
          <option value="">Whole bar</option>
          {#each song?.tracks ?? [] as t (t.id)}<option value={t.id}>{t.name}</option>{/each}
        </select>
      </label>
    </div>
    <textarea bind:this={input} bind:value={text} rows="2" maxlength="2000" placeholder="Write a note…" aria-label="New note"></textarea>
    <div class="row end">
      {#if !online}<span class="sub">Notes need a connection.</span>{/if}
      <button type="submit" class="primary" disabled={!online || !text.trim()}>Add note</button>
    </div>
  </form>
  <ul aria-label="Open notes">
    {#each open as n (n.id)}
      {@render item(n)}
    {:else}
      <li class="sub empty">
        {#if sh.notes.length}No open notes.{:else}No notes yet. Pin one to a bar for the band: “try palm muting here”, “new lyrics from bar 9”.
          {#if !app.smallScreen}In Edit mode you can also right-click a bar and pick <b>Note on this bar…</b>{/if}{/if}
      </li>
    {/each}
  </ul>
  {#if resolved.length}
    <button class="link" onclick={() => (showResolved = !showResolved)} aria-expanded={showResolved}
      >{showResolved ? 'Hide' : 'Show'} resolved ({resolved.length})</button
    >
    {#if showResolved}
      <ul aria-label="Resolved notes">
        {#each resolved as n (n.id)}
          {@render item(n)}
        {/each}
      </ul>
    {/if}
  {/if}
  <div class="actions">
    <button onclick={close}>Close</button>
  </div>
</dialog>

<style>
  dialog {
    width: min(520px, 94vw);
    max-height: min(680px, 90vh);
    padding: 20px 24px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--surface);
    color: var(--text);
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.5);
  }
  h2 {
    margin: 0 0 4px;
    font-size: 17px;
  }
  .sub {
    margin: 0;
    color: var(--text-dim);
    font-size: 13px;
  }
  form {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-top: 14px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .row.end {
    justify-content: flex-end;
  }
  label {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
  }
  input[type='number'] {
    width: 5em;
  }
  textarea {
    width: 100%;
    box-sizing: border-box;
    resize: vertical;
    font: inherit;
  }
  ul {
    list-style: none;
    margin: 12px 0 0;
    padding: 0;
  }
  li {
    padding: 8px 6px;
    border-top: 1px solid var(--border);
    border-radius: 4px;
  }
  li.focus {
    background: var(--bar-tint, rgb(255 255 255 / 0.05));
  }
  li.done .text {
    color: var(--text-dim);
  }
  li.empty {
    border-top: none;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
  }
  .dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    flex: none;
  }
  .name {
    font-weight: 600;
  }
  .at,
  .when {
    color: var(--text-dim);
  }
  .when {
    margin-left: auto;
  }
  .text {
    margin: 4px 0 6px 18px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  li .row {
    margin-left: 18px;
  }
  li .sub {
    margin: 0 0 6px 18px;
  }
  .danger {
    color: var(--danger, #e05555);
  }
  .link {
    margin-top: 10px;
    padding: 0;
    border: none;
    background: none;
    color: var(--accent);
    cursor: pointer;
  }
  .actions {
    margin-top: 14px;
    display: flex;
    justify-content: flex-end;
  }
</style>
