<!-- Settings → Look: the theme, the tab and the fretboard, and what there is to see besides. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import type { Settings } from '../../settings/settings.ts';
  import { partVar, type PartColor } from '../../theme/partColor.ts';
  import { THEMES } from '../../theme/theme.ts';
  import Select from '../../ui/Select.svelte';
  import Group from './Group.svelte';
  import Row from './Row.svelte';

  let { app }: { app: App } = $props();
  const display = $derived(app.settings.display);
  const set = (to: Partial<Settings['display']>) => app.updateSettings((s) => void Object.assign(s.display, to));

  const dark = THEMES.dark.page;
  const light = THEMES.light.page;
  const LOOKS: { value: Settings['theme']; label: string; back: string }[] = [
    { value: 'dark', label: 'Dark', back: dark },
    { value: 'light', label: 'Light', back: light },
    { value: 'system', label: 'Same as system', back: `linear-gradient(105deg, ${dark} 50%, ${light} 50%)` },
  ];
  /** The blocks of a song under each. */
  const BLOCKS: [PartColor, number][] = [
    ['sand', 2],
    ['blue', 4],
    ['coral', 4],
    ['yellow', 3],
  ];
</script>

<div class="themes" role="group" aria-label="Theme">
  {#each LOOKS as l (l.value)}
    <button class="theme" aria-pressed={app.settings.theme === l.value} onclick={() => app.setTheme(l.value)}>
      <span class="picture" style:background={l.back} aria-hidden="true"
        >{#each BLOCKS as [color, wide] (color)}<i style:background="var({partVar(color)})" style:flex={wide}></i>{/each}</span
      >{l.label}
    </button>
  {/each}
</div>

<Group title="The tab">
  <Row title="Open songs as" wide>
    {#snippet children(ids)}
      <Select
        aria-labelledby={ids.title}
        value={display.defaultView}
        options={[
          { value: 'page', label: 'Page' },
          { value: 'horizontal', label: 'Strip' },
          { value: 'highway', label: 'Highway' },
        ]}
        onchange={(defaultView) => set({ defaultView })}
      />
    {/snippet}
  </Row>
  <Row
    title="Colour the fret numbers by string"
    sub="Six colours that stay apart for colour-blind eyes too"
    checked={display.tabStringColors}
    onchange={(tabStringColors) => set({ tabStringColors })}
  />
  <Row title="Fretboard under the tab" checked={display.fretboard} onchange={(fretboard) => set({ fretboard })} />
  <Row
    title="Draw the fretboard as you look down on it"
    sub="Lowest string at the top"
    checked={display.fretboardFlip}
    onchange={(fretboardFlip) => set({ fretboardFlip })}
  />
</Group>
<Group title="Comfort">
  <Row
    title="Less motion"
    sub="Panels appear at once instead of sliding in, and the tab turns pages instead of scrolling"
    checked={display.reducedMotion}
    onchange={(reducedMotion) => set({ reducedMotion })}
  />
  <Row title="Show the demo songs" checked={app.settings.library.showExamples} onchange={(on) => app.updateSettings((s) => (s.library.showExamples = on))} />
  <Row
    title="Show tips"
    sub="How to loop a part and slow it down, until you have done it once"
    checked={display.practiceHint}
    onchange={(practiceHint) => set({ practiceHint })}
  />
</Group>

<style>
  .themes {
    display: grid;
    /* Three beside each other, and fewer when the text is much larger. */
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 6em), 1fr));
    gap: 10px;
    margin-top: 4px;
  }
  .theme {
    padding: 10px 12px;
    border: 2.5px solid transparent;
    border-radius: 12px;
    text-align: left;
  }
  .theme[aria-pressed='true'] {
    border-color: var(--ink);
  }
  .picture {
    display: flex;
    align-items: flex-end;
    gap: 3px;
    height: 74px;
    margin-bottom: 9px;
    padding: 9px;
    border-radius: 7px;
  }
  i {
    height: 13px;
    border-radius: 3px;
  }
  @media (max-width: 699px) {
    .theme {
      padding: 6px;
    }
    .picture {
      height: 52px;
    }
  }
</style>
