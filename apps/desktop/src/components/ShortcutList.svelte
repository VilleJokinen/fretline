<!--
  Every key there is, grouped as the app's screens are, with a search (docs/07#keyboard-shortcuts-defaults). The window
  behind F1 shows it, and Settings → Shortcuts with `change`: there the player's keys are buttons that take a new one. The
  editor's keys are fixed.
-->
<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { EDIT_HELP } from '../editor/help.ts';
  import { ACTION_GROUPS, ACTION_LABELS, OLD_LABELS } from '../shortcuts/names.ts';
  import { bindingLabel, bindingOf, DEFAULT_SHORTCUTS, EDIT_PASSTHROUGH, type Action } from '../shortcuts/shortcuts.ts';
  import Button from '../ui/Button.svelte';
  import ChoiceBar from '../ui/ChoiceBar.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import ArrowCounterClockwise from '../ui/icons/ArrowCounterClockwise.svelte';
  import MagnifyingGlass from '../ui/icons/MagnifyingGlass.svelte';

  let { app, change = false, keys = $bindable('play') }: { app: App; change?: boolean; keys?: 'play' | 'edit' } = $props();

  interface Line {
    label: string;
    key: string;
    /** One that can be changed. */
    action?: Action;
    /** What it was called before. */
    also?: string;
  }
  const mine = $derived(app.settings.shortcuts);
  const line = (a: Action): Line => ({
    label: ACTION_LABELS[a] ?? a,
    key: bindingLabel(mine[a] ?? DEFAULT_SHORTCUTS[a]),
    action: a,
    also: OLD_LABELS[a],
  });
  const lists = $derived({
    play: ACTION_GROUPS.map((g) => ({
      name: g.name,
      lines: [
        ...g.actions.map(line),
        ...(g.name === 'Mix'
          ? [
              { label: 'Solo track 1 to 8', key: '1–8' },
              { label: 'Mute track 1 to 8', key: 'Shift+1–8' },
            ]
          : []),
      ],
    })),
    edit: [
      ...EDIT_HELP.map((g) => ({ name: g.name, lines: g.rows.filter((r) => r.keys).map((r): Line => ({ label: r.label, key: r.keys })) })),
      { name: 'Also in Edit', lines: [...EDIT_PASSTHROUGH].filter((a) => ACTION_LABELS[a]).map((a): Line => ({ ...line(a), action: undefined })) },
    ],
  });

  let query = $state('');
  const q = $derived(query.trim().toLowerCase());
  const has = (l: Line) => `${l.label} ${l.also ?? ''}`.toLowerCase().includes(q) || l.key.toLowerCase().includes(q);
  // A search goes through both lists.
  const shown = $derived(
    q
      ? [...lists.play, ...lists.edit.slice(0, -1).map((g) => ({ ...g, name: `Edit: ${g.name}` }))]
          .map((g) => ({ ...g, lines: g.lines.filter(has) }))
          .filter((g) => g.lines.length)
      : lists[keys],
  );

  let capturing = $state<Action | null>(null);
  function set(action: Action, binding: string | null) {
    app.updateSettings((s) => {
      if (binding === null || binding === DEFAULT_SHORTCUTS[action]) delete s.shortcuts[action];
      else s.shortcuts[action] = binding;
    });
    capturing = null;
  }
  function capture(e: KeyboardEvent, action: Action) {
    if (capturing !== action || ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    // Tab goes on to the next one: without it the keyboard would be caught here.
    if (e.key === 'Tab') return void (capturing = null);
    set(action, e.code === 'Escape' ? null : bindingOf(e));
  }
</script>

<div class="top">
  <label class="find">
    <MagnifyingGlass size={17} />
    <input type="search" placeholder="Search by name or key" aria-label="Search shortcuts" bind:value={query} />
  </label>
  {#if !q}<ChoiceBar label="Keys of" bind:value={keys} options={[{ value: 'play', label: 'Play and Tracks' }, { value: 'edit', label: 'Edit' }]} />{/if}
  {#if change}
    <Button disabled={!Object.keys(mine).length} onclick={() => ((capturing = null), app.updateSettings((s) => (s.shortcuts = {})))}>Reset all</Button>
  {/if}
</div>
{#if change}
  <p class="how">
    {keys === 'edit' && !q ? 'The keys for writing are the same for everyone.' : 'Press a key to change it, then the new one. Esc puts the original back.'}
  </p>
{/if}
<div class="groups">
  {#each shown as g (g.name)}
    <section aria-label={g.name}>
      <strong aria-hidden="true">{g.name}</strong>
      <dl>
        {#each g.lines as l (l.label)}
          {@const a = l.action}
          <div>
            <dt>{l.label}</dt>
            <dd>
              {#if change && a}
                {#if mine[a]}<IconButton size="small" icon={ArrowCounterClockwise} label="Reset {l.label}" onclick={() => set(a, null)} />{/if}
                <button
                  class="key"
                  class:capturing={capturing === a}
                  onclick={() => (capturing = a)}
                  onblur={() => capturing === a && (capturing = null)}
                  onkeydown={(e) => capture(e, a)}
                  aria-label={capturing === a ? `${l.label}: press a key` : `${l.label}: ${l.key}`}>{capturing === a ? 'Press a key' : l.key}</button
                >
              {:else}<kbd>{l.key}</kbd>{/if}
            </dd>
          </div>
        {/each}
      </dl>
    </section>
  {:else}
    <p class="how" role="status">No shortcut matches “{query}”.</p>
  {/each}
</div>

<style>
  .top {
    position: sticky;
    top: 0;
    z-index: 1;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 6px 0;
    background: var(--page);
  }
  .find {
    position: relative;
    flex: 1 1 200px;
  }
  .find :global(.icon) {
    position: absolute;
    top: calc(50% - 8.5px);
    left: 11px;
    color: var(--dim);
  }
  input {
    width: 100%;
    height: 36px;
    padding: 0 11px 0 36px;
  }
  .how {
    margin: 4px 0;
    color: var(--dim);
    font-size: 13.5px;
  }
  .groups {
    columns: 2;
    column-gap: 32px;
  }
  section {
    break-inside: avoid;
    padding-top: 14px;
  }
  strong {
    display: block;
    margin-bottom: 2px;
    font-weight: 700;
  }
  dl {
    margin: 0;
  }
  dl div {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    min-height: 34px;
    border-bottom: 1px solid var(--line);
    line-height: 1.3;
  }
  dl div:last-child {
    border-bottom: 0;
  }
  dt {
    flex: 1 1 8em;
    min-width: 0;
  }
  dd {
    display: flex;
    flex: 0 1 auto;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px;
    margin: 0;
  }
  .key {
    min-width: 44px;
    height: 26px;
    padding: 0 8px;
    border-radius: 6px;
    font-size: 12.5px;
  }
  .key.capturing,
  .key.capturing:hover {
    background: var(--ink);
    color: var(--on-ink);
  }
  @media (pointer: coarse) {
    dl div {
      min-height: 50px;
    }
    .key {
      height: 44px;
    }
  }
  @media (max-width: 699px) {
    .groups {
      columns: 1;
    }
  }
</style>
