<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { rankPalette, type PaletteItem } from '../palette/palette.ts';
  import { sectionLabel } from '../player/timeline.ts';
  import { ACTION_LABELS, ACTIONS, bindingLabel, DEFAULT_SHORTCUTS, type Action } from '../shortcuts/shortcuts.ts';
  import { EDIT_PALETTE } from '../editor/help.ts';
  import { EDIT_PASSTHROUGH } from '../app.svelte.ts';

  let { app }: { app: App } = $props();
  let dialog: HTMLDialogElement;
  let input: HTMLInputElement | undefined = $state();
  let query = $state('');
  let active = $state(0);

  $effect(() => {
    if (app.paletteOpen && !dialog.open) {
      query = '';
      active = 0;
      dialog.showModal();
      input?.focus();
    }
    if (!app.paletteOpen && dialog.open) dialog.close();
  });

  const key = (a: Action) => bindingLabel(app.settings.shortcuts[a] ?? DEFAULT_SHORTCUTS[a]);

  const items = $derived.by((): PaletteItem[] => {
    if (!app.paletteOpen) return [];
    const out: PaletteItem[] = [];
    const tl = app.score ? app.timeline : null;
    if (app.editing)
      EDIT_PALETTE.forEach((r, i) => {
        if (r.run.kind === 'dialog' && r.run.dialog === 'harmonize' && !app.settings.display.harmonize) return;
        if (r.run.kind === 'dialog' && r.run.dialog === 'note' && app.current?.source !== 'shared') return;
        out.push({ kind: 'edit', id: i, label: r.label, hint: r.keys || undefined });
      });
    tl?.sections.forEach((s, i) => out.push({ kind: 'section', id: i, label: `Loop ${sectionLabel(tl, i)}`, hint: `bar ${s.firstBar + 1}` }));
    for (const a of ACTIONS) {
      const label = ACTION_LABELS[a];
      // In Edit mode most player keys type into the editor instead, so don't show them there.
      if (label && a !== 'palette') out.push({ kind: 'action', id: a, label, hint: !app.editing || EDIT_PASSTHROUGH.has(a) ? key(a) : undefined });
    }
    out.push({ kind: 'help', id: 'feedback', label: 'Send feedback…' }, { kind: 'help', id: 'report', label: 'Report a problem…' });
    for (const e of app.listed) if (e.id !== app.current?.id) out.push({ kind: 'song', id: e.id, label: `Open ${e.title}`, hint: e.artist });
    return out;
  });
  const results = $derived(rankPalette(query, items));

  function choose(item: PaletteItem | undefined) {
    if (!item) return;
    // Close now, not on the next effect run, so a quick Ctrl+K after Enter reopens instead of closing.
    dialog.close();
    app.paletteOpen = false;
    if (item.kind === 'action') app.run(item.id as Action);
    else if (item.kind === 'edit') app.runEditRow(EDIT_PALETTE[item.id]!.run);
    else if (item.kind === 'help') app.openHelp(item.id === 'feedback' ? 'feedback' : null);
    else if (item.kind === 'section') app.loopSection(item.id, true); // "Loop <section>": an explicit loop command
    else {
      const entry = app.listed.find((e) => e.id === item.id);
      if (entry) void app.open(entry);
    }
  }

  function onKey(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = results.length;
      if (n) active = (active + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
      document.getElementById(`palette-${active}`)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(results[active]);
    } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyK') {
      e.preventDefault();
      app.paletteOpen = false;
    }
  }

  const kindLabel = { edit: 'Edit', action: 'Action', help: 'Help', song: 'Song', section: 'Section' } as const;
</script>

<!-- The close event is queued; if the palette was reopened before it fired, ignore it. -->
<dialog
  bind:this={dialog}
  onclose={() => {
    if (!dialog.open) app.paletteOpen = false;
  }} onkeydown={onKey} aria-label="Command palette">
  <input
    bind:this={input}
    bind:value={query}
    oninput={() => (active = 0)}
    type="text"
    placeholder="Type a command, section or song"
    role="combobox"
    aria-expanded="true"
    aria-controls="palette-list"
    aria-activedescendant={results.length ? `palette-${active}` : undefined}
    aria-autocomplete="list"
    spellcheck="false"
  />
  <ul id="palette-list" role="listbox" aria-label="Results">
    {#each results as r, i (`${r.kind}:${r.id}`)}
      <!-- svelte-ignore a11y_click_events_have_key_events (keys are handled on the input) -->
      <li
        id="palette-{i}"
        role="option"
        aria-selected={i === active}
        class:active={i === active}
        onclick={() => choose(r)}
        onmousemove={() => (active = i)}
      >
        <span class="kind">{kindLabel[r.kind]}</span>
        <span class="label">{r.label}</span>
        {#if r.hint}<span class="hint">{#if r.kind === 'action' || r.kind === 'edit'}<kbd>{r.hint}</kbd>{:else}{r.hint}{/if}</span>{/if}
      </li>
    {:else}
      <li class="empty">No matches.</li>
    {/each}
  </ul>
</dialog>

<style>
  dialog {
    width: min(560px, 92vw);
    margin-top: 12vh;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--surface);
    color: var(--text);
    overflow: hidden;
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.45);
  }
  input {
    width: 100%;
    padding: 12px 14px;
    border: none;
    border-bottom: 1px solid var(--border);
    border-radius: 0;
    background: var(--surface);
    font-size: 15px;
    outline: none;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 4px;
    max-height: 50vh;
    overflow-y: auto;
  }
  li {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 7px 10px;
    border-radius: 6px;
    cursor: pointer;
  }
  li.active {
    background: var(--surface2);
    box-shadow: inset 2px 0 0 var(--accent);
  }
  .kind {
    flex: none;
    width: 56px;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-dim);
  }
  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .hint {
    flex: none;
    font-size: 12px;
    color: var(--text-dim);
  }
  kbd {
    padding: 1px 6px;
    border: 1px solid var(--control-border);
    border-radius: 4px;
    font-family: var(--mono);
    font-size: 12px;
  }
  .empty {
    color: var(--text-dim);
    cursor: default;
  }
  @media (pointer: coarse) {
    li {
      min-height: 44px;
    }
    kbd {
      display: none;
    }
  }
  @media (max-width: 599px), (max-height: 500px) {
    dialog {
      margin-top: 8px;
    }
    ul {
      max-height: calc(100dvh - 120px);
    }
    .kind {
      display: none;
    }
  }
</style>
