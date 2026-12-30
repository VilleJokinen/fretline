<!-- "For another app": Guitar Pro, MIDI and the rest. What a format is for and what it can't hold is said before it is saved. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { exportOptions, type ExportKind, type ExportOption } from '../../library/exportSong.ts';
  import type { SongEntry } from '../../library/library.ts';
  import Button from '../../ui/Button.svelte';
  import { dismiss } from '../../ui/dismiss.ts';
  import CaretDown from '../../ui/icons/CaretDown.svelte';
  import Check from '../../ui/icons/Check.svelte';
  import Export from '../../ui/icons/Export.svelte';
  import Menu from '../../ui/Menu.svelte';
  import MenuItem from '../../ui/MenuItem.svelte';
  import Card from './Card.svelte';

  let { app, entry, kind = $bindable(), main }: { app: App; entry: SongEntry; kind: ExportKind | null; main: boolean } = $props();
  const options = $derived(exportOptions(entry));
  // The first two have a button each: the tab itself, and MIDI.
  const first = $derived(options.slice(0, 2));
  const more = $derived(options.slice(2));
  const chosen = $derived(options.find((o) => o.kind === kind));
  const fromMore = $derived(more.find((o) => o.kind === kind));

  /** A song that was imported as .gp is saved as that file. */
  const label = (o: ExportOption) => (o.kind === 'original' && o.ext === '.gp' ? 'Guitar Pro' : o.label);
  const saveWords = (o: ExportOption) => (label(o) === 'Original file' ? 'Save the original file' : `Save as ${label(o)}`);

  /** In a small window what is said about the format, and its button, can lie below the edge. */
  let about = $state<HTMLElement>();
  $effect(() => {
    if (chosen) about?.scrollIntoView({ block: 'nearest' });
  });

  let button = $state<HTMLElement>();
  let menu = $state<HTMLDivElement>();
  let open = $state(false);
  let place = $state('');

  /** Over the window, in the browser's top layer: inside the window its edge would cut it off, outside it nothing can be pressed. */
  $effect(() => {
    if (!open || !menu || !button) return;
    const b = button.getBoundingClientRect();
    menu.showPopover();
    const top = b.bottom + 6 + menu.offsetHeight > window.innerHeight ? b.top - 6 - menu.offsetHeight : b.bottom + 6;
    place = `left: ${Math.max(4, Math.min(b.left, window.innerWidth - menu.offsetWidth - 4))}px; top: ${Math.max(4, top)}px`;
    menu.querySelector<HTMLElement>('[aria-checked="true"], button')?.focus();
    return dismiss(menu, () => button, shut);
  });
  function shut(back: boolean) {
    open = false;
    if (back) button?.focus();
  }
  function onkeydown(e: KeyboardEvent) {
    const rows = [...menu!.querySelectorAll<HTMLElement>('button')];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[e.key];
    if (e.key === 'Tab') shut(true);
    if (to === undefined) return;
    e.preventDefault();
    rows.at(to % rows.length)?.focus();
  }
</script>

{#snippet actions()}
  {#each first as o (o.kind)}
    <Button on={kind === o.kind} icon={kind === o.kind ? Check : undefined} onclick={() => (kind = o.kind)}>{label(o)}</Button>
  {/each}
  {#if more.length}
    <Button aria-haspopup="menu" aria-expanded={open} icon={fromMore ? Check : undefined} onclick={() => (open = !open)} {@attach (el: HTMLElement) => void (button = el)}
      ><span class="word">{fromMore?.label ?? 'More formats'}<CaretDown size={11} /></span></Button
    >
  {/if}
  {#if chosen}
    <div class="about" role="status" bind:this={about}>
      <p>{chosen.about}{chosen.loses ? ` ${chosen.loses}` : ''}</p>
      <Button kind={main ? 'main' : 'quiet'} busy={app.exportBusy} busyWord="Saving" onclick={() => void app.exportSong(chosen.kind)}>{saveWords(chosen)}</Button>
    </div>
  {/if}
{/snippet}

<Card icon={Export} title="For another app" {actions}>
  <p>Without recordings. For sound, export the mix in Tracks{app.proGating ? ' (part of Pro)' : ''}.</p>
</Card>

{#if open}
  <Menu label="More formats" popover="manual" data-layer="" class="formats" style={place} bind:ref={menu} {onkeydown}>
    {#each more as o (o.kind)}
      <MenuItem checked={kind === o.kind} as="one" onclick={() => ((kind = o.kind), shut(true))}>
        {o.label}
        {#snippet end()}{o.ext}{/snippet}
      </MenuItem>
    {/each}
  </Menu>
{/if}

<style>
  .word {
    display: inline-flex;
    align-items: center;
    gap: 7px;
  }
  .about {
    display: grid;
    flex: 1 0 100%;
    justify-items: start;
    gap: 10px;
    margin-top: 6px;
  }
  .about p {
    margin: 0;
    color: var(--dim);
    font-size: 13.5px;
  }
  :global(.formats) {
    position: fixed;
    inset: auto;
    margin: 0;
    border: 0;
    color: var(--ink);
  }
</style>
