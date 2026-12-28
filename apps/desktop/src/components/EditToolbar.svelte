<!--
  The editor's tools in one row over the card (docs/design/08-edit.md): lengths, Rest, then what fits the track, each drawn as
  the tab has it. What there is no room for is under More, with what is seldom needed. Their words, keys and tooltips come
  from the table of commands (editor/help.ts).
-->
<script lang="ts">
  import { innerWidth } from 'svelte/reactivity/window';
  import type { App } from '../app.svelte.ts';
  import { fitting, LENGTHS, nextLength, tool, toolsFor, type Tool } from '../editor/tools.ts';
  import { menuButton } from '../menus/contextMenu.svelte.ts';
  import ArrowClockwise from '../ui/icons/ArrowClockwise.svelte';
  import ArrowCounterClockwise from '../ui/icons/ArrowCounterClockwise.svelte';
  import DotsThree from '../ui/icons/DotsThree.svelte';
  import Tile from '../ui/Tile.svelte';
  import BendPicker from './BendPicker.svelte';
  import Glyph from './edit/Glyph.svelte';

  let { app }: { app: App } = $props();
  const info = $derived(app.editInfo);

  let width = $state(0);
  const next = $derived(nextLength(info, app.editPen, app.editInsert));
  const lengths = $derived(LENGTHS.map((d) => tool({ kind: 'duration', d }, String(d), next.d === d)));
  const tools = $derived(toolsFor(info));
  const fits = $derived(fitting(width || (innerWidth.current ?? 0), tools.fold.length));
  const folded = $derived([...tools.fold.slice(fits), ...tools.more]);
  const bendIsFolded = $derived(folded.some((t) => t.glyph === 'bend'));

  const undo = $derived(tool({ kind: 'undo' }, 'undo', false, !app.editCanUndo));
  const redo = $derived(tool({ kind: 'redo' }, 'redo', false, !app.editCanRedo));

  // One sentence: left live itself, a single changed number would be all that's said.
  const caret = $derived.by(() => {
    if (!info) return '';
    const at = `Bar ${info.bar}, beat ${info.beat} of ${info.beats}`;
    if (info.drums) return `${at}, ${info.drums.lane}${info.drums.hit ? ', hit' : ''}`;
    if (info.keys) return `${at}, ${info.keys.pitch}${info.keys.hit ? ', on' : ''}`;
    return `${at}, string ${info.string}, ${info.fret === null ? 'empty' : info.fret === 'x' ? 'dead note' : `fret ${info.fret}`}`;
  });

  // Buttons must not take focus: the editor's keys go through the window keydown handler.
  const keep = (e: MouseEvent) => e.preventDefault();
</script>

{#snippet tile(t: Tool, kind: string, name?: string)}
  <Tile
    class={kind}
    on={t.on}
    aria-pressed={t.on}
    tip={t.tip}
    keys={t.keys}
    aria-label={name}
    disabled={t.off}
    onmousedown={keep}
    onclick={() => app.runEdit(t.run)}
    {...t.glyph === 'bend' ? { 'data-bend-button': '', 'aria-pressed': t.on, 'aria-haspopup': 'dialog', 'aria-expanded': app.bendPickerOpen } : {}}
  >
    {#snippet glyph()}<Glyph of={t.glyph} />{/snippet}
    {t.word}
  </Tile>
{/snippet}

<div class="edit-toolbar" role="toolbar" aria-label="Tab editor" bind:clientWidth={width}>
  <div class="group" role="group" aria-label="Note length">
    {#each lengths.slice(0, -1) as t (t.word)}{@render tile(t, 'len', `${t.word}, ${t.tip}`)}{/each}
    {@render tile(tool({ kind: 'dot' }, 'dot', next.dots > 0), 'len', 'Dotted')}
    {@render tile(tool({ kind: 'triplet' }, 'triplet', !!info?.triplet), 'len')}
  </div>
  <div class="group rest" role="group" aria-label={info?.drums ? 'Drum kit' : info?.keys ? 'Notes' : 'Notes and techniques'}>
    {@render tile(tool({ kind: 'rest' }, 'rest', !!info?.rest), 'always')}
    {#each tools.fold.slice(0, fits) as t (t.word)}{@render tile(t, 'fold')}{/each}
    <Tile
      class="always"
      icon={DotsThree}
      tip="More tools"
      on={folded.some((t) => t.on) || next.d === 64}
      data-bend-button={bendIsFolded ? '' : undefined}
      onmousedown={keep}
      {@attach menuButton(app.contextMenu, 'More tools', (m) => m.editMoreMenu(m.moreHost(app, [lengths.at(-1)!], folded)))}>More</Tile
    >
  </div>
  <div class="group end" role="group" aria-label="Undo and redo">
    <Tile class="always" icon={ArrowCounterClockwise} tip={undo.tip} keys={undo.keys} disabled={undo.off} onmousedown={keep} onclick={() => app.runEdit(undo.run)}>{undo.word}</Tile>
    <Tile class="always" icon={ArrowClockwise} tip={redo.tip} keys={redo.keys} disabled={redo.off} onmousedown={keep} onclick={() => app.runEdit(redo.run)}>{redo.word}</Tile>
  </div>
  {#if app.bendPickerOpen && info}<BendPicker {app} current={info.bend} />{/if}
  <p class="sr-only" aria-live="polite" aria-atomic="true">{app.selectionLabel ? `${caret}. ${app.selectionLabel}` : caret}</p>
</div>

<style>
  .edit-toolbar {
    --tile-high: 56px;
    position: relative;
    z-index: 6;
    display: flex;
    align-items: flex-start;
    height: 66px;
    padding: 2px 12px 0 10px;
  }
  .group {
    display: flex;
    flex: none;
    gap: 1px;
  }
  .rest {
    flex: 1 1 0;
    min-width: 0;
    margin-left: 10px;
  }
  .end {
    margin-left: 10px;
  }
  .group :global(.tile) {
    gap: 3px;
  }
  /* As high as the notation, so that the words are on one line. */
  .group :global(.tile > .icon) {
    height: 20px;
  }
  .group :global(.len) {
    width: 44px;
  }
  .group :global(.always) {
    flex: 1 1 46px;
    width: auto;
    min-width: 46px;
    max-width: 68px;
  }
  .group :global(.fold) {
    flex: 1 1 64px;
    width: auto;
    /* The long words take a little from the short ones. */
    min-width: max-content;
    max-width: 73px;
  }
  .end :global(.always) {
    flex: none;
    width: clamp(46px, 5vw, 68px);
  }
</style>
