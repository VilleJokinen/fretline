<!-- Every bend the format has, in one grid (docs/20 item 9). Arrows move in it, Enter picks. -->
<script lang="ts" module>
  import type { Bend, BendPreset } from '@fretline/song-core';

  const AMOUNTS: { a: BendPreset; label: string; name: string }[] = [
    { a: 'quarter', label: '¼', name: 'quarter tone' },
    { a: 'half', label: '½', name: 'half step' },
    { a: 'full', label: 'Full', name: 'whole step' },
    { a: '1.5', label: '1½', name: 'step and a half' },
    { a: '2', label: '2', name: 'two steps' },
  ];
  const KINDS = [
    { kind: 'bend', label: 'Bend', make: (a: BendPreset): Bend => ({ type: a }) },
    { kind: 'bendRelease', label: 'Bend & release', make: (a: BendPreset): Bend => ({ type: 'bendRelease', amount: a }) },
    { kind: 'prebend', label: 'Pre-bend', make: (a: BendPreset): Bend => ({ type: 'prebend', amount: a }) },
  ] as const;

  const same = (a: Bend | null, b: Bend | null) => JSON.stringify(a) === JSON.stringify(b);
</script>

<script lang="ts">
  let { current, onpick }: { current: Bend | null; onpick: (bend: Bend | null) => void } = $props();

  let root: HTMLDivElement;

  // Rows are the bend kinds plus "None", columns the amounts.
  function onKey(e: KeyboardEvent) {
    const cells = [...root.querySelectorAll<HTMLButtonElement>('button[data-r]')];
    const at = cells.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    const r = Number(cells[at]!.dataset.r);
    const c = Number(cells[at]!.dataset.c);
    const step: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    const d = step[e.key];
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const rows = KINDS.length + 1;
    const nr = (r + d[0] + rows) % rows;
    const cols = nr === KINDS.length ? 1 : AMOUNTS.length;
    const nc = Math.max(0, Math.min(cols - 1, nr === r ? (c + d[1] + cols) % cols : c));
    cells.find((b) => Number(b.dataset.r) === nr && Number(b.dataset.c) === nc)?.focus();
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions (arrow keys move between the buttons) -->
<div bind:this={root} onkeydown={onKey}>
  <table>
    <tbody>
      {#each KINDS as k, r (k.kind)}
        <tr>
          <th scope="row">{k.label}</th>
          {#each AMOUNTS as am, c (am.a)}
            {@const bend = k.make(am.a)}
            <td>
              <button
                class:on={same(bend, current)}
                aria-pressed={same(bend, current)}
                aria-label="{k.label}, {am.name}"
                data-r={r}
                data-c={c}
                onclick={() => onpick(bend)}>{am.label}</button
              >
            </td>
          {/each}
        </tr>
      {/each}
    </tbody>
  </table>
  <div class="foot">
    <button class:on={!current} data-r={KINDS.length} data-c="0" onclick={() => onpick(null)}>No bend</button>
    <span class="hint">B steps through ½, full, release, pre-bend</span>
  </div>
</div>

<style>
  div {
    white-space: nowrap;
  }
  table {
    border-collapse: separate;
    border-spacing: 2px;
  }
  th {
    padding-right: 8px;
    text-align: left;
    font-weight: 400;
    color: var(--dim);
  }
  td button {
    min-width: 34px;
    padding: 2px 6px;
  }
  .foot {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-top: 4px;
    padding: 0 2px;
  }
  .hint {
    color: var(--dim);
    font-size: 12px;
  }
</style>
