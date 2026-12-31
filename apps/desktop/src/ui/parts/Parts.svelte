<!-- Every part with its states (parts.html). Development only. The upper half follows docs/design/mockups/parts.html. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { applyThemeCss, PART_COLORS } from '../../theme/theme.ts';
  import type { Theme } from '../../settings/settings.ts';
  import Avatar from '../Avatar.svelte';
  import { partVar } from '../../theme/partColor.ts';
  import Chip from '../Chip.svelte';
  import Button from '../Button.svelte';
  import ChoiceBar from '../ChoiceBar.svelte';
  import Field from '../Field.svelte';
  import type { IconComponent } from '../Icon.svelte';
  import IconButton from '../IconButton.svelte';
  import Menu from '../Menu.svelte';
  import MenuItem from '../MenuItem.svelte';
  import MiniMap from '../MiniMap.svelte';
  import Named from '../Named.svelte';
  import Notice from '../Notice.svelte';
  import NoticeLine from '../NoticeLine.svelte';
  import NumberField from '../NumberField.svelte';
  import Panel from '../Panel.svelte';
  import Popup from '../Popup.svelte';
  import Select from '../Select.svelte';
  import Sheet from '../Sheet.svelte';
  import SheetRow from '../SheetRow.svelte';
  import Slider from '../Slider.svelte';
  import Switch from '../Switch.svelte';
  import Tag from '../Tag.svelte';
  import Tile from '../Tile.svelte';
  import Toast from '../Toast.svelte';
  import Tooltip from '../Tooltip.svelte';
  import Window from '../Window.svelte';
  import CaretRight from '../icons/CaretRight.svelte';
  import DownloadSimple from '../icons/DownloadSimple.svelte';
  import Faders from '../icons/Faders.svelte';
  import Guitar from '../icons/Guitar.svelte';
  import HandTap from '../icons/HandTap.svelte';
  import MagnifyingGlass from '../icons/MagnifyingGlass.svelte';
  import TrendUp from '../icons/TrendUp.svelte';
  import Metronome from '../icons/Metronome.svelte';
  import RecordDot from '../icons/Record.svelte';
  import Repeat from '../icons/Repeat.svelte';
  import ShareNetwork from '../icons/ShareNetwork.svelte';
  import Trash from '../icons/Trash.svelte';
  import Warning from '../icons/Warning.svelte';

  let { start }: { start: Theme } = $props();

  // svelte-ignore state_referenced_locally
  let theme = $state<Theme>(start);
  const paint = $derived(PART_COLORS[theme]);
  const PAINT = $derived([
    ['Intro, outro', paint.sand],
    ['Verse', paint.blue],
    ['Pre-chorus', paint.violet],
    ['Chorus', paint.coral],
    ['Bridge', paint.green],
    ['Solo', paint.yellow],
    ['Riff, break', paint.pink],
  ]);
  const SONG = $derived([
    { name: 'Intro', bars: 2, color: paint.sand },
    { name: 'Verse 1', bars: 4, color: paint.blue },
    { name: 'Chorus 1', bars: 4, color: paint.coral },
    { name: 'Verse 2', bars: 4, color: paint.blue },
    { name: 'Bridge', bars: 4, color: paint.green },
    { name: 'Solo', bars: 4, color: paint.yellow },
    { name: 'Chorus 2', bars: 4, color: paint.coral },
  ]);
  const TYPE = [
    [34, '34 song'],
    [26, '26 page'],
    [21, '0:21 time'],
    [17, '17 heading'],
    [15, '15 row title'],
    [14, '14 everything else'],
    [13.5, '13.5 explanations'],
    [12.5, '12.5 captions'],
  ] as const;
  /** `hov` and `foc` paint what a pointer and the Tab key do, so that all states can be seen at once. */
  const STATES = ['', 'hov', 'foc', 'off'];

  const FILES = import.meta.glob<{ default: IconComponent }>('../icons/*.svelte', { eager: true });
  const ALL = Object.entries(FILES).map(([file, m]) => ({ name: file.replace(/.*\/|\.svelte$/g, ''), Icon: m.default }));

  let view = $state('page');
  let kind = $state('guitar');
  let speed = $state(120);
  let on = $state(true);
  let volume = $state(62);
  let pan = $state(0);
  let sound = $state('drive');
  let name = $state('Verse 1');
  let saving = $state(false);
  let open = $state(false);
  let sheet = $state(false);
  let checked = $state(true);
  let radio = $state('a');

  // The menu takes the focus when it opens: not on a page that shows everything at once.
  onMount(() => (document.activeElement as HTMLElement | null)?.blur());
</script>

<main>
  <section>
    <h4>Paint: one colour per kind of section, never for anything else</h4>
    <div class="paint">
      {#each PAINT as [label, color] (label)}<div style:background={color}>{label}</div>{/each}
    </div>
    <div class="paint plain">
      <div style:background="var(--frame)">Frame</div>
      <div style:background="var(--page)" class="edge">Page</div>
      <div style:background="var(--key)">Key</div>
      <div style:background="var(--key2)">Key, on</div>
      <div style:background="var(--ink)" style:color="var(--on-ink)">Ink</div>
      <div style:background="var(--record)" style:color="var(--on-ink)">Record</div>
    </div>
  </section>
  <section>
    <h4>Type: Schibsted Grotesk</h4>
    <div class="type">
      {#each TYPE as [size, text] (size)}<span class:small={size < 14} class:bold={size > 14} style:font-size="{size}px">{text}</span>{/each}
    </div>
    <p class="note">Bold for names and values, medium for the rest. Never below 12.5.</p>
  </section>

  <section>
    <h4>Buttons: rest, hover, keyboard focus, off</h4>
    <div class="r">
      <span class="lab">Main, one a view</span>
      {#each STATES as s (s)}<span class={s}><Button kind="main" disabled={s === 'off'}>Record guitar</Button></span>{/each}
    </div>
    <div class="r">
      <span class="lab">Quiet</span>
      {#each STATES as s (s)}<span class={s}><Button icon={DownloadSimple} disabled={s === 'off'}>Import</Button></span>{/each}
    </div>
    <div class="r">
      <span class="lab">Plain</span>
      {#each STATES as s (s)}<span class={s}><Button kind="plain" disabled={s === 'off'}>Not now</Button></span>{/each}
    </div>
    <div class="r">
      <span class="lab">Icon only</span>
      {#each STATES as s (s)}<span class={s}><IconButton kind="quiet" icon={MagnifyingGlass} label="Search" keys="Ctrl+K" disabled={s === 'off'} /></span>{/each}
      <span class="gap"></span>
      {#each STATES as s (s)}<span class={s}><IconButton icon={MagnifyingGlass} label="Search" disabled={s === 'off'} /></span>{/each}
    </div>
    <div class="r">
      <span class="lab">Danger</span>
      {#each STATES as s (s)}<span class={s}><Button kind="danger" icon={Trash} disabled={s === 'off'}>Delete take</Button></span>{/each}
    </div>
  </section>
  <section>
    <h4>Tiles: a word under every icon</h4>
    <div class="r dock">
      <Tile icon={HandTap} on tip="Count-in">Count-in</Tile>
      <Tile icon={Metronome} tip="Click">Click</Tile>
      <span class="hov"><Tile icon={Metronome} tip="Click">Click</Tile></span>
      <span class="foc"><Tile icon={Faders} tip="Mix">Mix</Tile></span>
      <Tile icon={RecordDot} record tip="Record">Record</Tile>
      <Tile icon={Faders} disabled tip="Mix">Mix</Tile>
      <span class="lab end">on, rest, hover, focus, record, off</span>
    </div>
    <h4 class="next">Chips: what it is and what it is doing</h4>
    <div class="r dock">
      <Chip icon={Repeat} name="Verse 1" on paint={partVar('blue')}>Looping bars 3–6</Chip>
      <Chip icon={Repeat} name="Verse 1 to Solo" on paint="ink">Looping bars 3–22</Chip>
      <Chip icon={Repeat} name="Loop">Click a part above</Chip>
      <Chip icon={TrendUp} name="Trainer" on>+5 % each 3 passes</Chip>
      <Chip icon={TrendUp} name="Trainer" disabled>Off</Chip>
    </div>
    <h4 class="next">Sizes, on, working (press it)</h4>
    <div class="r">
      <Button size="small">Small</Button><Button>Normal</Button><Button size="large">Large</Button>
      <Button on icon={Faders}>On</Button>
      <Button
        kind="main"
        busy={saving}
        busyWord="Saving"
        onclick={() => {
          saving = true;
          setTimeout(() => (saving = false), 2000);
        }}>Save</Button
      >
      <Button busy busyWord="Exporting 40 %">Export</Button>
      <Button kind="plain" icon={Repeat} size="small">Small</Button>
    </div>
  </section>

  <section>
    <h4>Choices and values</h4>
    <div class="r">
      <ChoiceBar
        label="View"
        bind:value={view}
        options={[
          { value: 'page', label: 'Page' },
          { value: 'strip', label: 'Strip' },
          { value: 'highway', label: 'Highway' },
        ]}
      />
      <Switch bind:checked={on} aria-label="On" /><Switch aria-label="Off" /><Switch disabled aria-label="Can’t be used" /><Switch disabled checked aria-label="On, can’t be pressed" />
    </div>
    <div class="r">
      <Named label="Instrument"
        >{#snippet children(id)}<ChoiceBar
            labelledby={id}
            bind:value={kind}
            options={[
              { value: 'guitar', label: 'Guitar' },
              { value: 'bass', label: 'Bass' },
            ]}
          />{/snippet}</Named
      >
      <Named label="Speed"><NumberField label="Speed" value={speed} unit="BPM" steps width={150} min={20} max={400} onchange={(n) => (speed = n)} /></Named>
    </div>
    <div class="r">
      <span style:width="190px"
        ><Select
          aria-label="Sound"
          bind:value={sound}
          options={[
            { value: 'drive', label: 'Overdriven guitar' },
            { value: 'clean', label: 'Clean guitar' },
          ]}
        /></span
      >
      <span class="foc" style:width="125px"><Field aria-label="Name" bind:value={name} /></span>
      <span style:width="170px"><Field aria-label="Text" placeholder="Text above the beat" /></span>
    </div>
    <div class="r" style:width="345px"><span class="wide"><Slider label="Volume" bind:value={volume} normal={62} /></span></div>
    <div class="r" style:width="345px">
      <span class="wide"
        ><Slider label="Pan" bind:value={pan} min={-1} max={1} step={0.05} normal={0} mid text={(v) => (Math.abs(v) < 0.03 ? 'C' : `${v < 0 ? 'L' : 'R'}${Math.round(Math.abs(v) * 100)}`)} /></span
      >
    </div>
    <div class="r">
      <label class="check"><input type="checkbox" bind:checked /> Checkbox</label>
      <label class="check"><input type="checkbox" /> Off</label>
      <label class="check"><input type="radio" name="r" value="a" bind:group={radio} /> One</label>
      <label class="check"><input type="radio" name="r" value="b" bind:group={radio} /> Other</label>
    </div>
    <div class="r top">
      <span style:width="190px"><Field label="Title" value="Harbour Lights" hint="As it stands in the list" /></span>
      <span style:width="190px"><Field label="E-mail" type="email" value="mika@" error="That is not a whole address." /></span>
    </div>
  </section>
  <section>
    <h4>Messages</h4>
    <div class="r"><Toast action="Undo">Removed “Low Ceiling”</Toast></div>
    <div class="r"><Toast failed={Warning} action="Choose another folder">The take could not be saved. The disk is full.</Toast></div>
    <div class="r">
      <span class="wide">
        <NoticeLine title="Claude suggests a change" icon={Warning}>
          4 bars in the chorus
          {#snippet actions()}<Button kind="plain" size="small">Discard</Button><Button kind="main" size="small">Look at it</Button>{/snippet}
        </NoticeLine>
      </span>
    </div>
    <div class="r">
      <span class="wide">
        <Notice title="No takes yet">
          Press Record and play along. The take lands on this track.
          {#snippet actions()}<Button kind="main" record icon={RecordDot}>Record</Button>{/snippet}
        </Notice>
      </span>
    </div>
    <div class="r">
      <span style:width="236px">
        <NoticeLine title="Songs are saved in this browser only" icon={Warning}>
          Clearing its browsing data deletes them.
          {#snippet actions()}<Button kind="plain" size="small">Got it</Button><Button size="small">Back up</Button>{/snippet}
        </NoticeLine>
      </span>
    </div>
  </section>

  <section>
    <h4>Song parts and people</h4>
    <div class="r">
      <Tag color={paint.coral}>Chorus 1</Tag><Tag color={paint.blue}>Verse 2</Tag>
      <Avatar name="Ville" color={paint.violet} /><Avatar name="Mika" color={paint.pink} /><Avatar name="Joni" color={paint.green} size={20} />
      <span class="wide"><MiniMap parts={SONG} /></span>
      <span style:width="90px"><MiniMap parts={SONG.map(({ name, bars }) => ({ name, bars }))} /></span>
    </div>
    <h4 class="next">Menu and pop-up</h4>
    <div class="r top">
      <Menu label="Song">
        <div class="heading">Bar 8, <Tag color="var({partVar('blue')})">Chorus 1</Tag></div>
        <MenuItem icon={Guitar}>Tracks and tuning</MenuItem>
        <MenuItem icon={ShareNetwork} keys="Ctrl+Shift+E">Export</MenuItem>
        <MenuItem icon={DownloadSimple} blocked="no tab on this track">Write it as tab</MenuItem>
        <hr />
        <MenuItem checked>Show the demo songs</MenuItem>
        <MenuItem as="switch" checked>Fretboard</MenuItem>
        <MenuItem>Sort by{#snippet end()}<CaretRight size={12} />{/snippet}</MenuItem>
        <MenuItem icon={Trash} danger>Remove from library</MenuItem>
      </Menu>
      <Popup title="Loop" onclose={() => {}}>
        <div class="r"><Button size="small">Whole Verse 1</Button><Button size="small" kind="plain">Clear loop</Button></div>
        <div class="r"><span class="wide"><Switch checked>Count in before each pass</Switch></span></div>
      </Popup>
      <Tooltip text="Count-in" keys="C"><Button>Tooltip</Button></Tooltip>
    </div>
  </section>
  <section>
    <h4>Side panel and window</h4>
    <div class="r dock">
      <Panel title="Mix" keys="M" onclose={() => {}}><Slider label="Volume" value={80} /></Panel>
      <Button onclick={() => (open = true)}>Open a window</Button>
      <Button onclick={() => (sheet = true)}>Open a sheet</Button>
      <ChoiceBar
        label="Theme"
        bind:value={theme}
        onchange={applyThemeCss}
        options={[
          { value: 'dark', label: 'Dark' },
          { value: 'light', label: 'Light' },
        ]}
      />
    </div>
  </section>

  <section class="icons">
    <h4>Icons: regular, on; the drawings of drums and bass are our own</h4>
    {#each ALL as { name, Icon } (name)}<span><Icon size={21} /><Icon size={21} on />{name}</span>{/each}
  </section>
</main>

{#if sheet}
  <Sheet onclose={() => (sheet = false)} role="dialog" aria-label="Sheet">
    <SheetRow icon={Guitar} end="E standard">You play Guitar</SheetRow>
    <SheetRow icon={ShareNetwork}>Share</SheetRow>
    <SheetRow icon={DownloadSimple} end="on a bigger screen" faint>Edit</SheetRow>
  </Sheet>
{/if}

<Window title="New song" {open} onclose={() => (open = false)}>
  <Field label="Title" placeholder="Untitled" />
  {#snippet buttons()}<Button kind="plain" onclick={() => (open = false)}>Cancel</Button><Button kind="main" onclick={() => (open = false)}
      >Create</Button
    >{/snippet}
</Window>

<style>
  :global(html, body) {
    height: auto;
    overflow: visible;
  }
  main {
    display: grid;
    grid-template-columns: 1fr 1fr;
    align-content: start;
    gap: 28px 48px;
    width: 1440px;
    padding: 30px 36px;
  }
  h4 {
    margin: 0 0 12px;
    font-size: 15px;
    font-weight: 700;
  }
  .next {
    margin-top: 24px;
  }
  .paint {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    gap: 6px;
  }
  .paint div {
    height: 66px;
    padding: 9px 10px;
    border-radius: 9px;
    color: var(--on-paint);
    font-size: 13.5px;
    font-weight: 700;
  }
  .paint.plain {
    grid-template-columns: repeat(6, 1fr);
    margin-top: 6px;
  }
  .plain div {
    height: 50px;
    color: var(--ink);
    font-size: 13px;
    font-weight: 600;
  }
  .edge {
    box-shadow: inset 0 0 0 1.5px var(--line);
  }
  .type {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 26px;
    line-height: 1.25;
  }
  .type .bold {
    font-weight: 700;
  }
  .type .small,
  .note,
  .lab {
    color: var(--dim);
  }
  .note {
    margin: 10px 0 0;
    font-size: 13.5px;
  }
  .r {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }
  .r + .r {
    margin-top: 14px;
  }
  .top {
    align-items: flex-start;
  }
  .lab {
    width: 92px;
    font-size: 13px;
  }
  .end {
    width: auto;
    margin-left: auto;
  }
  .gap {
    width: 20px;
  }
  .wide {
    flex: 1;
    min-width: 0;
  }
  .dock {
    gap: 4px;
    padding: 10px;
    border-radius: 14px;
    background: var(--frame);
  }
  .check {
    display: flex;
    align-items: center;
    gap: 3px;
  }
  .hov :global(button) {
    background: var(--key2);
  }
  .hov :global(.primary) {
    background: var(--ink-hover);
  }
  .hov :global(.ghost),
  .hov :global(.danger) {
    background: var(--key);
  }
  .foc :global(:is(button, input)) {
    outline: 2.5px solid var(--ink);
    outline-offset: 2px;
  }
  .foc :global(input) {
    outline-offset: 0;
  }
  .icons {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 10px;
    font-size: 12.5px;
    color: var(--dim);
  }
  .icons h4 {
    grid-column: 1 / -1;
    margin: 0;
    color: var(--ink);
  }
  .icons span {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .icons span :global(svg) {
    color: var(--ink);
  }
</style>
