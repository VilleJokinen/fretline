<!-- What a tool puts in the tab, drawn as the tab has it: a note, "5 7" under a slur, a piece of the drum kit on its line. -->
<script lang="ts">
  let { of }: { of: string } = $props();

  /** In the font the score is written with (SMuFL). */
  const SIGNS: Record<string, string> = {
    '1': '\uE1D2',
    '2': '\uE1D3',
    '4': '\uE1D5',
    '8': '\uE1D7',
    '16': '\uE1D9',
    '32': '\uE1DB',
    dot: '\uE1E7',
    triplet: '\uE883',
    rest: '\uE4E5',
  };
  const TEXT: Record<string, string> = { pm: 'P.M.', g: '(5)', nh: '<12>' };
  /** Where a piece of the kit is written: how far from the top line, in half spaces. A cymbal has a cross for a head. */
  const KIT: Record<string, [at: number, cymbal?: boolean]> = {
    crash: [-2, true],
    hhClosed: [-1, true],
    hhOpen: [-1, true],
    ride: [0, true],
    tomHigh: [1],
    tomMid: [2],
    snare: [3],
    tomLow: [4],
    tomFloor: [5],
    kick: [7],
  };
</script>

{#snippet fret(x: number, y: number, n: string)}
  <text {x} {y} fill="currentColor" stroke="none" font-size="13.5" font-weight="700" text-anchor="middle">{n}</text>
{/snippet}

{#if SIGNS[of]}
  <span class="sign" class:rest={of === 'rest'} aria-hidden="true">{SIGNS[of]}</span>
{:else if TEXT[of]}
  <b class="text" aria-hidden="true">{TEXT[of]}</b>
{:else}
  <svg width="34" height="20" viewBox="0 0 34 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    {#if KIT[of]}
      {@const [at, cymbal] = KIT[of]}
      {@const y = 4 + at * 2}
      <path class="lines" stroke-width="1" d="M3 4h28M3 8h28M3 12h28M3 16h28M3 20h28" />
      {#if cymbal}
        <path d="m13.5 {y - 3} 7 6m0-6-7 6" />
        {#if of === 'hhOpen'}<circle cx="26" cy={y - 1} r="2.2" stroke-width="1.5" />{/if}
      {:else}
        <ellipse cx="17" cy={y} rx="4.4" ry="3" transform="rotate(-18 17 {y})" fill="currentColor" stroke="none" />
      {/if}
    {:else if of === 'note'}
      <ellipse cx="14" cy="16" rx="4.6" ry="3.2" transform="rotate(-18 14 16)" fill="currentColor" stroke="none" />
      <path d="M18 15V2" />
    {:else if of === 'tie'}
      <path d="M7 12c5 5 15 5 20 0" />
    {:else if of === 'bend'}
      {@render fret(9, 17, '7')}<path d="M16 13c6 0 9-3 9-9m-3.5 3L25 3l3.5 4" />
    {:else if of === 'h'}
      {@render fret(8, 18, '5')}{@render fret(26, 18, '7')}<path d="M9 5c4-4 12-4 16 0" />
    {:else if of === 'sl'}
      {@render fret(6, 15, '5')}{@render fret(28, 15, '7')}<path d="M13 15 21 5" />
    {:else if of === 'v'}
      <path d="M3 11c2-4 4-4 6 0s4 4 6 0 4-4 6 0 4 4 6 0 3-3 4-2" />
    {:else if of === 'lr'}
      {@render fret(6, 15, '5')}<path d="M14 10h4m4 0h4m4-4v8" />
    {:else if of === 'ac'}
      <path d="m11 4 13 6-13 6" />
    {/if}
  </svg>
{/if}

<style>
  @font-face {
    font-family: Bravura;
    src: url('/font/Bravura.woff2') format('woff2');
  }
  .sign {
    height: 20px;
    color: var(--ink);
    font: 25px/20px Bravura;
    transform: translateY(8px) scale(0.86);
  }
  .rest {
    font-size: 21px;
  }
  .text {
    height: 20px;
    color: var(--ink);
    font-size: 14px;
    line-height: 20px;
  }
  svg {
    overflow: visible;
    color: var(--ink);
  }
  .lines {
    opacity: 0.4;
  }
</style>
