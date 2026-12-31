<!--
  Edit's details (docs/design/08-edit.md): what the caret is on, from the part of the song down to the note. The layout is the
  same wherever the caret goes; what doesn't apply there is dim, and the heading says why.
-->
<script lang="ts">
  import type { Bend, BeatProps } from '@fretline/song-core';
  import type { App } from '../../app.svelte.ts';
  import { editRow } from '../../editor/help.ts';
  import type { EditCommand } from '../../editor/keys.ts';
  import { decimal, type EditPlace } from '../../editor/place.ts';
  import { menuButton } from '../../menus/contextMenu.svelte.ts';
  import { partColors, partVar } from '../../theme/partColor.ts';
  import Button from '../../ui/Button.svelte';
  import IconButton from '../../ui/IconButton.svelte';
  import ArrowLeft from '../../ui/icons/ArrowLeft.svelte';
  import ArrowRight from '../../ui/icons/ArrowRight.svelte';
  import CaretDown from '../../ui/icons/CaretDown.svelte';
  import DotsThree from '../../ui/icons/DotsThree.svelte';
  import Plus from '../../ui/icons/Plus.svelte';
  import Popup from '../../ui/Popup.svelte';
  import Tooltip from '../../ui/Tooltip.svelte';
  import BendGrid from './BendGrid.svelte';
  import PlaceField from './PlaceField.svelte';

  let { app }: { app: App } = $props();
  const id = $props.id();

  const info = $derived(app.editInfo);
  /** Why nothing can be changed: the band's plan, no connection, only listening. */
  const why = $derived(app.current?.source === 'shared' && !app.shared.editable ? (app.shared.blocker ?? 'Not connected.') : null);
  const off = $derived(!!why);

  const range = $derived(app.editSelection);
  const manyBars = $derived(!!range && range.from.bar !== range.to.bar);
  const many = $derived(manyBars || (!!range && range.from.beat !== range.to.beat));

  // ── The part ──
  const names = $derived.by(() => {
    const song = app.editSong;
    if (!song) return '';
    const name = new Map(song.sections.map((s) => [s.id, s.name]));
    return (song.arrangement ?? [...name.keys()]).map((s) => name.get(s) ?? '').join('\n');
  });
  const colors = $derived(partColors(names.split('\n')));
  const color = $derived(partVar(info && colors[info.entry - 1]));
  const plays = $derived(info ? info.sectionPlays * info.sectionRepeat : 1);

  // ── The note ──
  const fretted = $derived(!!info && !info.drums && !info.keys);
  const canBend = $derived(fretted && info!.fret !== null && info!.fret !== 'x');
  const canPick = $derived(fretted && !info!.rest);
  const noteWhy = $derived.by(() => {
    if (!info) return '';
    if (info.drums) return 'not for drums';
    if (info.keys) return 'not for keys';
    if (info.rest) return 'a rest';
    if (info.fret === null) return 'no note on this string';
    if (info.fret === 'x') return 'a dead note can’t bend';
    return many ? 'only at the caret' : '';
  });
  const bendIs = $derived(!canBend || !info ? undefined : !info.bend ? 'none' : info.bend.type === 'half' || info.bend.type === 'full' ? info.bend.type : 'more');

  const run = (cmd: EditCommand) => app.runEdit(cmd);
  const set = (props: BeatProps) => run({ kind: 'beatProps', props });
  const bend = (b: Bend | null) => run({ kind: 'setBend', bend: b });
  // A press leaves the keys to the tab.
  const keep = (e: MouseEvent) => e.preventDefault();

  // ── What a button opens. It is for the place it was opened at. ──
  type Pop = 'bend' | 'repeat' | 'time' | 'marker';
  let pop = $state<Pop | null>(null);
  let opener = $state.raw<HTMLElement>();
  let popPlace = $state.raw<EditPlace>();
  let renaming = $state.raw<EditPlace | null>(null);
  let barMenu = $state<HTMLButtonElement>();
  let otherTime = $state<PlaceField>();

  function open(which: Pop, button: HTMLElement) {
    const place = app.editPlace();
    if (pop === which || !place) return close();
    opener = button;
    popPlace = place;
    pop = which;
  }
  const close = () => void (pop = null);
  function choose(cmd: EditCommand, scope: 'part' | 'bar' | 'beat') {
    // Instead of the time being typed, not after it.
    otherTime?.drop();
    // Keys that were in it go on at its button; after a click they are the tab's.
    if (document.activeElement?.closest('.pop')) opener?.focus();
    close();
    if (popPlace) app.runEditAt(cmd, popPlace, scope);
  }
  // Without a right to edit, or out of Edit, nothing stays open.
  $effect(() => {
    if (off || !info) pop = renaming = null;
  });

  /** Whether the bar has a tempo of its own. */
  const tempoFrom = $derived(
    !info ? '' : info.tempoChange !== undefined ? 'tempo set here' : info.tempoFrom ? `tempo from bar ${info.tempoFrom}` : 'the song’s tempo',
  );
  function writeTempo(text: string, place: EditPlace) {
    app.runEditAt({ kind: 'barTempo', bpm: text === '' ? null : decimal(text) }, place, 'bar');
  }

  const TIMES = ['2/4', '3/4', '4/4', '5/4', '6/4', '7/4', '3/8', '5/8', '6/8', '7/8', '9/8', '12/8'];
  const time = $derived(info?.timeSignature.join('/') ?? '');
  function writeTime(text: string, place: EditPlace) {
    const m = /^(\d+)\s*\/\s*(\d+)$/.exec(text);
    if (m) app.runEditAt({ kind: 'timeSignature', ts: [Number(m[1]), Number(m[2])] }, place, 'bar');
    else if (text) app.notify('Write the time like 11/8.');
  }

  const before = editRow({ kind: 'insertBar', where: 'before' });
  const after = editRow({ kind: 'insertBar', where: 'after' });
</script>

{#snippet key(label: string, on: boolean, disabled: boolean, run: (e: MouseEvent & { currentTarget: HTMLButtonElement }) => void, name?: string, sign = false)}
  <button type="button" class={['key', { on }]} aria-pressed={on} aria-label={name} {disabled} onmousedown={keep} onclick={run}
    >{#if sign}<span class="sign" aria-hidden="true">{label}</span>{:else}{label}{/if}</button
  >
{/snippet}

{#if info}
  <section class="song-part" style:background="var({color})" aria-label="Part">
    <div class="name">
      {#if renaming}
        <PlaceField
          {app}
          begin
          place={renaming}
          value={info.section}
          maxlength={40}
          aria-label="Name of the part"
          write={(name, place) => name && app.runEditAt({ kind: 'renameSection', name }, place, 'part')}
          onend={() => (renaming = null)}
        />
      {:else}
        <b title={info.part}>{info.part}</b>
      {/if}
      <span>{info.entry} of {info.entries}</span>
    </div>
    <p>{why ?? (plays > 1 ? `Plays ${plays} times, edits change every time` : 'Plays once')}</p>
    <div class="row">
      <Button size="small" disabled={off} onmousedown={keep} onclick={() => (renaming = app.editPlace())}>Rename</Button>
      <Button size="small" disabled={off} aria-haspopup="dialog" aria-expanded={pop === 'repeat'} onmousedown={keep} onclick={(e) => open('repeat', e.currentTarget)}
        >Repeat {info.sectionRepeat}×</Button
      >
      <span class="gap"></span>
      <span class="move" role="group" aria-label="Move the part">
        <IconButton
          kind="quiet"
          size="small"
          icon={ArrowLeft}
          label="Move the part earlier"
          disabled={off || info.entry === 1}
          onmousedown={keep}
          onclick={() => run({ kind: 'moveSection', dir: -1 })}
        />
        <IconButton
          kind="quiet"
          size="small"
          icon={ArrowRight}
          label="Move the part later"
          disabled={off || info.entry === info.entries}
          onmousedown={keep}
          onclick={() => run({ kind: 'moveSection', dir: 1 })}
        />
      </span>
      <IconButton
        kind="quiet"
        size="small"
        icon={DotsThree}
        label="More for the part"
        disabled={off}
        onmousedown={keep}
        {@attach menuButton(app.contextMenu, 'The part', (m) => m.editPartMenu({ run: (r) => app.runEditRow(r), plays: info.sectionPlays, parts: info.entries }))}
      />
    </div>
  </section>

  <section aria-labelledby="{id}-note">
    <div class="head"><h3 id="{id}-note">Note</h3><span>{noteWhy}</span></div>
    <div class="line" role="group" aria-labelledby="{id}-bend">
      <span class="label" id="{id}-bend">Bend</span>
      <span class="keys">
        {@render key('None', bendIs === 'none', off || !canBend, () => bend(null))}
        {@render key('½', bendIs === 'half', off || !canBend, () => bend({ type: 'half' }), 'Half step')}
        {@render key('Full', bendIs === 'full', off || !canBend, () => bend({ type: 'full' }), 'Full, whole step')}
        <button
          type="button"
          class={['key', { on: bendIs === 'more' }]}
          aria-label={bendIs === 'more' ? 'More bends, one of them is on' : 'More bends'}
          aria-haspopup="dialog"
          aria-expanded={pop === 'bend'}
          disabled={off || !canBend}
          onmousedown={keep}
          onclick={(e) => open('bend', e.currentTarget)}>More<CaretDown size={10} /></button
        >
      </span>
    </div>
    <div class="line" role="group" aria-labelledby="{id}-pick">
      <span class="label" id="{id}-pick">Pick</span>
      <span class="keys">
        {@render key('Any', fretted && !info.pick, off || !fretted || (info.rest && !info.pick), () => set({ pick: undefined }), 'Any direction')}
        {@render key('\uE610', canPick && info.pick === 'down', off || !canPick, () => set({ pick: 'down' }), 'Downstroke', true)}
        {@render key('\uE612', canPick && info.pick === 'up', off || !canPick, () => set({ pick: 'up' }), 'Upstroke', true)}
      </span>
    </div>
    <div class="line" role="group" aria-labelledby="{id}-tremolo">
      <span class="label" id="{id}-tremolo">Tremolo</span>
      <span class="keys">
        {@render key('Off', fretted && !info.tremolo, off || !fretted || (info.rest && !info.tremolo), () => set({ tremolo: undefined }))}
        {#each [8, 16, 32] as const as t (t)}{@render key(`1/${t}`, canPick && info.tremolo === t, off || !canPick, () => set({ tremolo: t }))}{/each}
      </span>
    </div>
  </section>

  <section aria-labelledby="{id}-beat">
    <div class="head">
      <h3 id="{id}-beat">Beat</h3>
      <span title={info.alike ? `The same pattern is in ${info.alike} bars` : undefined}>{many ? 'only at the caret' : info.alike ? 'edits change this bar only' : ''}</span>
    </div>
    <div class="line">
      <label for="{id}-chord">Chord</label>
      <PlaceField
        {app}
        id="{id}-chord"
        maxlength={24}
        placeholder="Em7"
        disabled={off}
        value={info.chord ?? ''}
        write={(chord, place) => app.runEditAt({ kind: 'beatProps', props: { chord: chord || undefined } }, place, 'beat')}
      />
    </div>
    <div class="line">
      <span class="label" id="{id}-loud">Loudness</span>
      <button
        type="button"
        class="choice"
        id="{id}-loud-now"
        aria-labelledby="{id}-loud {id}-loud-now"
        disabled={off}
        onmousedown={keep}
        {@attach menuButton(app.contextMenu, 'Loudness', (m) => m.loudnessMenu(info.dynamic, (dynamic) => set({ dynamic })))}
        ><span>{info.dynamic ?? 'Same as before'}</span><CaretDown size={12} /></button
      >
    </div>
    <div class="line">
      <label for="{id}-text">Text</label>
      <PlaceField
        {app}
        id="{id}-text"
        maxlength={200}
        placeholder="Text above the beat"
        disabled={off}
        value={info.text ?? ''}
        write={(text, place) => app.runEditAt({ kind: 'beatProps', props: { text: text || undefined } }, place, 'beat')}
      />
    </div>
  </section>

  <section aria-labelledby="{id}-bar">
    <div class="head"><h3 id="{id}-bar">Bar {info.bar}</h3><span>{manyBars ? 'only the caret’s bar' : tempoFrom}</span></div>
    <div class="line">
      <label for="{id}-tempo">Tempo</label>
      <span class="tempo">
        <PlaceField {app} id="{id}-tempo" numeric inputmode="numeric" maxlength={6} placeholder="As before" disabled={off} value={String(info.tempo)} write={writeTempo} />
      </span>
      <span class="label short" id="{id}-time">Time</span>
      <button
        type="button"
        class="choice time"
        id="{id}-time-now"
        aria-labelledby="{id}-time {id}-time-now"
        aria-haspopup="dialog"
        aria-expanded={pop === 'time'}
        disabled={off}
        onmousedown={keep}
        onclick={(e) => open('time', e.currentTarget)}><span>{time}</span><CaretDown size={12} /></button
      >
    </div>
    <div class="line">
      <Tooltip text={before.label} keys={before.keys}>
        <Button size="small" icon={Plus} disabled={off} onmousedown={keep} onclick={() => run({ kind: 'insertBar', where: 'before' })}>Bar before</Button>
      </Tooltip>
      <Tooltip text={after.label} keys={after.keys}>
        <Button size="small" icon={Plus} disabled={off} onmousedown={keep} onclick={() => run({ kind: 'insertBar', where: 'after' })}>Bar after</Button>
      </Tooltip>
      <IconButton
        kind="quiet"
        size="small"
        icon={DotsThree}
        label="More for the bar"
        bind:ref={barMenu}
        disabled={off}
        onmousedown={keep}
        {@attach menuButton(app.contextMenu, 'The bar', (m) =>
          m.editBarMore({ run: (r) => app.runEditRow(r), bars: info.sectionBars, marker: () => barMenu && open('marker', barMenu) }),
        )}
      />
    </div>
  </section>

  {#if pop}
    {#if pop === 'bend'}
      <Popup title="Bend" {opener} onclose={close}>
        <BendGrid current={info.bend} onpick={(b) => choose({ kind: 'setBend', bend: b }, 'beat')} />
      </Popup>
    {:else if pop === 'repeat'}
      <Popup title="Times it plays in a row" {opener} width={236} onclose={close}>
        <div class="grid four">
          {#each { length: 16 }, i (i)}{@render key(`${i + 1}×`, info.sectionRepeat === i + 1, false, () => choose({ kind: 'sectionRepeat', times: i + 1 }, 'part'))}{/each}
        </div>
      </Popup>
    {:else if pop === 'time'}
      <Popup title="Time" {opener} width={284} onclose={close}>
        <div class="grid">
          {#each TIMES as t (t)}{@render key(t, t === time, false, () => {
              const [n, d] = t.split('/').map(Number);
              choose({ kind: 'timeSignature', ts: [n!, d!] }, 'bar');
            })}{/each}
        </div>
        <div class="line">
          <label for="{id}-other">Another</label>
          <PlaceField bind:this={otherTime} within=".pop" {app} id="{id}-other" place={popPlace} maxlength={5} placeholder="11/8" value={TIMES.includes(time) ? '' : time} write={writeTime} onend={(away) => away || close()} />
        </div>
        <p class="hint">Until the next bar with a time of its own. Beats that no longer fit are cut.</p>
      </Popup>
    {:else}
      <Popup title="Marker text" {opener} width={284} onclose={close}>
        <PlaceField
          {app}
          begin
          place={popPlace}
          maxlength={120}
          placeholder="Text above the bar"
          aria-label="Marker text"
          value={info.marker ?? ''}
          write={(text, place) => app.runEditAt({ kind: 'barMarker', text: text || null }, place, 'bar')}
          onend={close}
        />
      </Popup>
    {/if}
  {/if}
{/if}

<style>
  section {
    padding: 14px 0;
    border-top: 1px solid var(--line);
  }
  .song-part {
    padding: 12px 14px 8px;
    border: 0;
    border-radius: 10px;
    color: var(--on-paint);
  }
  .song-part + section {
    border-top: 0;
  }
  .name {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 25px;
  }
  .name b {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 17px;
    font-weight: 700;
  }
  .name span {
    flex: none;
    font-size: 13px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .name :global(input) {
    height: 28px;
    margin: 0 0 0 -10px;
    padding: 0 9px;
  }
  p {
    margin: 2px 0 0;
    font-size: 12.5px;
  }
  .row {
    display: flex;
    gap: 4px;
    margin: 8px -6px 0;
  }
  .move {
    display: flex;
    gap: 4px;
  }
  .gap {
    flex: 1;
  }
  .song-part :global(button) {
    background: color-mix(in oklab, var(--on-paint) 13%, transparent);
    color: var(--on-paint);
  }
  .song-part :global(button:hover:not(:disabled)),
  .song-part :global(button[aria-expanded='true']) {
    background: color-mix(in oklab, var(--on-paint) 24%, transparent);
  }
  .song-part :global(button:focus-visible) {
    outline-color: var(--on-paint);
    outline-offset: 1px;
  }
  .head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    height: 20px;
    margin-bottom: 9px;
  }
  h3 {
    margin: 0;
    font-size: 14px;
    font-weight: 700;
    white-space: nowrap;
  }
  .head span {
    overflow: hidden;
    color: var(--dim);
    font-size: 12.5px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .line {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 34px;
  }
  .line + .line {
    margin-top: 7px;
  }
  label,
  .label {
    flex: 0 1 74px;
    color: var(--dim);
    font-size: 13.5px;
  }
  .line > :global(input) {
    flex: 1 1 0;
  }
  .short {
    flex: none;
    margin-left: 6px;
  }
  @media (pointer: coarse) {
    .keys {
      --key-wide: 44px;
    }
  }
  .keys {
    display: flex;
    flex: none;
    gap: 4px;
  }
  .key {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    min-width: var(--key-wide, 34px);
    height: 32px;
    padding: 0 8px;
    white-space: nowrap;
  }
  .key :global(.icon) {
    color: var(--dim);
  }
  .sign {
    font: 20px/10px Bravura;
  }
  .choice {
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: space-between;
    min-width: 0;
    height: 32px;
    padding: 0 9px 0 11px;
    border-color: var(--field);
    background: var(--frame);
    font-weight: 500;
  }
  .choice :global(.icon) {
    color: var(--dim);
  }
  .tempo {
    flex: none;
    width: 78px;
  }
  .time {
    /* To the end of the fields above. */
    flex: 1 1 70px;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 4px;
  }
  .grid.four {
    grid-template-columns: repeat(4, 1fr);
  }
  .grid + .line {
    margin-top: 10px;
  }
  .hint {
    margin-top: 8px;
    color: var(--dim);
  }
</style>
