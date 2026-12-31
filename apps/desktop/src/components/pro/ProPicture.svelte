<!-- What a Pro feature looks like at work, drawn in the theme's colours: a small piece of the screen it belongs to. -->
<script lang="ts">
  import type { ProFeature } from '../../account/pro.ts';
  import { partVar, type PartColor } from '../../theme/partColor.ts';
  import Bass from '../../ui/icons/Bass.svelte';
  import Drums from '../../ui/icons/Drums.svelte';
  import Faders from '../../ui/icons/Faders.svelte';
  import Guitar from '../../ui/icons/Guitar.svelte';

  let { feature }: { feature: ProFeature } = $props();

  const W = 760;
  const PARTS = [
    ['Verse 1', 'blue', 150],
    ['Chorus 1', 'coral', 149],
    ['Verse 2', 'blue', 150],
    ['Bridge', 'green', 149],
    ['Solo', 'yellow', 160],
  ] as const satisfies [string, PartColor, number][];
  /** A part's colour, as its block has it everywhere. */
  const paint = (color: PartColor) => `fill: var(${partVar(color)})`;
  const blocks = PARTS.map(([name, color, w], i) => ({ name, color, w, x: 26 + PARTS.slice(0, i).reduce((x, p) => x + p[2] + 4, 0) }));

  /** A wave as bars: loud and quiet as playing is, the same every time. */
  function wave(x: number, to: number, mid: number, loud: number, seed: number): string {
    let d = '';
    for (let i = 0; x + i * 5 < to; i++) {
      const phrase = 0.35 + 0.65 * Math.abs(Math.sin((i + seed) / 11) * Math.cos((i + seed) / 29));
      const h = Math.max(2, loud * phrase * (0.55 + 0.45 * Math.abs(Math.sin((i + seed) * 2.4))));
      d += `M${x + i * 5} ${(mid - h).toFixed(1)}V${(mid + h).toFixed(1)}`;
    }
    return d;
  }
  /** Tracks are told apart by icon and name: colour is for the parts of a song. */
  const LANES = [
    ['Guitar', Guitar, 20, 3],
    ['Bass', Bass, 13, 40],
    ['Drums', Drums, 19, 71],
    ['Mix', Faders, 23, 17],
  ] as const;
  const STRINGS = [0, 1, 2, 3, 4, 5];
  /** String (0 is the top one) and fret, one on each beat. */
  const RIFF = [[4, 3], [3, 5], [2, 5], [3, 5], [1, 6], [2, 5], [3, 5], [4, 7], [3, 7], [2, 7], [1, 8]] as const; // prettier-ignore
  /** The clean speed of each part, of the full one. */
  const SPEEDS = [0.96, 0.7, 1, 0.55, 0.38];
</script>

{#snippet map(strong?: string)}
  {#each blocks as b (b.x)}
    <rect style={paint(b.color)} class:pale={strong && strong !== b.name} x={b.x} y="26" width={b.w} height="26" rx="7" />
    <text class="name" class:on-pale={strong && strong !== b.name} x={b.x + 10} y="44">{b.name}</text>
  {/each}
{/snippet}
{#snippet tab(top: number, from: number, onTake = false)}
  {#each STRINGS as s (s)}<path class="string" d="M{from} {top + s * 15}H{W}" />{/each}
  {#each RIFF as [s, fret], i (i)}
    {@const x = from + 34 + i * 62}
    <rect class="behind" class:on-take={onTake} x={x - 8} y={top + s * 15 - 8} width="16" height="16" />
    <text class="fret" {x} y={top + s * 15 + 5.5}>{fret}</text>
  {/each}
{/snippet}

<svg viewBox="0 0 {W} 236" preserveAspectRatio="xMinYMin slice" aria-hidden="true" data-picture={feature}>
  {#if feature === 'recording'}
    {@render map()}
    <rect class="take on" x="25" y="63" width="562" height="72" rx="10" />
    <path class="wave" d={wave(32, 582, 99, 30, 0)} />
    <rect class="take" x="26" y="148" width="760" height="62" rx="10" />
    <path class="wave quiet" d={wave(32, W, 179, 19, 47)} />
    <path class="head-edge" d="M361.5 20V218" /><path class="head" d="M361.5 20V218" />
  {:else if feature === 'wavExport'}
    {#each LANES as [name, Icon, loud, seed], i (name)}
      {@const y = 18 + i * 51 + (name === 'Mix' ? 4 : 0)}
      <rect class="take" class:on={name === 'Mix'} x="26" {y} width="786" height="45" rx="9" />
      <g class="icon-at" transform="translate(40 {y + 13})"><Icon size={19} /></g>
      <text class="lane" x="69" y={y + 28}>{name}</text>
      <path class="wave" class:quiet={name !== 'Mix'} d={wave(136, 640, y + 22.5, loud * 0.85, seed)} />
      <text class="ext" x="664" y={y + 28}>.wav</text>
    {/each}
  {:else if feature === 'transcription'}
    <rect class="take on" x="26" y="24" width="786" height="64" rx="10" />
    <path class="wave" d={wave(34, W, 56, 25, 8)} />
    {#each RIFF as _, i (i)}<path class="link" d="M{60 + i * 62} 94V112" />{/each}
    {@render tab(128, 26)}
  {:else if feature === 'stats'}
    {#each [0, 0.5, 1] as v (v)}<path class="string" d="M26 {190 - v * 136}H{W}" /><text class="ext" x="26" y={184 - v * 136}>{v * 100} %</text>{/each}
    {#each blocks as b, i (b.x)}
      <rect style={paint(b.color)} x={86 + i * 130} y={190 - SPEEDS[i]! * 136} width="104" height={SPEEDS[i]! * 136} rx="7" />
      <text class="lane" x={86 + i * 130} y="214">{b.name}</text>
    {/each}
  {:else}
    {@render map('Bridge')}
    <path class="link" d="M561 60V78" />
    <rect class="take on" x="26" y="86" width="786" height="124" rx="10" />
    <rect style={paint('green')} x="26" y="86" width="6" height="124" rx="3" />
    {@render tab(111, 44, true)}
  {/if}
</svg>

<style>
  svg {
    display: block;
    width: 100%;
    height: 100%;
    font-family: inherit;
  }
  .pale {
    opacity: 0.3;
  }
  .name {
    fill: var(--on-paint);
    font-size: 13px;
    font-weight: 700;
  }
  .on-pale {
    fill: var(--ink);
  }
  .take {
    fill: var(--key);
  }
  .take.on {
    fill: var(--key2);
    stroke: var(--ink);
    stroke-width: 2.5;
  }
  .wave {
    stroke: var(--ink);
    stroke-width: 3;
  }
  .quiet {
    stroke: var(--dim);
  }
  .head {
    stroke: var(--ink);
    stroke-width: 3;
  }
  .head-edge {
    stroke: var(--frame);
    stroke-width: 7;
  }
  .string {
    stroke: var(--faint);
    stroke-width: 1;
  }
  .link {
    stroke: var(--dim);
    stroke-width: 2;
  }
  .behind {
    fill: var(--frame);
  }
  .behind.on-take {
    fill: var(--key2);
  }
  .fret {
    fill: var(--ink);
    font-size: 16px;
    font-weight: 700;
    text-anchor: middle;
  }
  .lane {
    fill: var(--ink);
    font-size: 14px;
    font-weight: 600;
  }
  .icon-at {
    color: var(--ink);
  }
  .ext {
    fill: var(--dim);
    font-size: 12.5px;
    font-weight: 500;
  }
</style>
