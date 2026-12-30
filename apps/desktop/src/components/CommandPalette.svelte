<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import type { MenuIcon } from '../menus/menu.ts';
  import { openFrom } from '../menus/contextMenu.svelte.ts';
  import { MENU_ICONS } from '../menus/icons.ts';
  import { ACTION_ICONS, groupOf, partWords, rankPalette, type PaletteItem } from '../palette/palette.ts';
  import { sectionLabel } from '../player/timeline.ts';
  import { ACTION_LABELS, OLD_LABELS, OLD_WORDS } from '../shortcuts/names.ts';
import { ACTIONS, keyLabel } from '../shortcuts/shortcuts.ts';
  import { EDIT_PALETTE } from '../editor/help.ts';
  import { PAGE_ACTIONS } from '../app.svelte.ts';
  import { partVar } from '../theme/partColor.ts';
  import MagnifyingGlass from '../ui/icons/MagnifyingGlass.svelte';
  import MiniMap from '../ui/MiniMap.svelte';
  import Tag from '../ui/Tag.svelte';
  import Window from '../ui/Window.svelte';
  import { shapeOf } from './home/shape.ts';
  import { SECTIONS, type SettingsLink } from './settings/sections.ts';

  let { app }: { app: App } = $props();
  let win: Window;
  let input: HTMLInputElement | undefined = $state();
  let query = $state('');
  let active = $state(0);

  $effect(() => {
    if (!app.paletteOpen) return;
    query = app.typedAhead;
    app.typedAhead = '';
    active = 0;
    input?.focus();
  });

  const items = $derived.by((): PaletteItem[] => {
    if (!app.paletteOpen) return [];
    const out: PaletteItem[] = [];
    // On a page there is no song to play or to edit, only songs to go to.
    const inSong = app.place === 'song';
    const editing = app.editing && inSong;
    const tl = app.score && inSong ? app.timeline : null;
    tl?.sections.forEach((s, i) => {
      out.push({ kind: 'section', id: i, label: sectionLabel(tl, i), color: `var(${partVar(app.partColors[i])})`, also: partWords(sectionLabel(tl, i), s.firstBar) });
    });
    for (const e of app.listed) if (!inSong || e.id !== app.current?.id) out.push({ kind: 'song', id: e.id, label: e.title, hint: e.artist, also: 'open' });
    if (editing)
      EDIT_PALETTE.forEach((r, i) => {
        if (r.run.kind === 'dialog' && r.run.dialog === 'harmonize' && !app.settings.display.harmonize) return;
        if (r.run.kind === 'dialog' && r.run.dialog === 'note' && app.current?.source !== 'shared') return;
        out.push({ kind: 'edit', id: i, label: r.label.replace(/…$/, ''), hint: r.keys || undefined });
      });
    for (const a of ACTIONS) {
      if (a === 'palette' || (!inSong && !PAGE_ACTIONS.has(a))) continue;
      // "Click: a tick on every beat": the name, and words to find it by.
      const [name, about = ''] = (ACTION_LABELS[a] ?? '').split(': ');
      const hint = keyLabel(app, a) || undefined;
      // Its own line is only there with the fretboard open.
      const flip = a === 'fretboard' && !app.settings.display.fretboard ? OLD_WORDS['Lowest string at the top'] : '';
      if (name) out.push({ kind: 'action', id: a, label: name, also: `${OLD_LABELS[a] ?? ''} ${about} ${flip}`, hint });
    }
    const more = (when: unknown, icon: MenuIcon, label: string, run: () => void, also: string | undefined = OLD_WORDS[label as keyof typeof OLD_WORDS]) =>
      void (when && out.push({ kind: 'do', id: label, icon, label, run, also }));
    const settings = (page: SettingsLink) => () => app.openSettings(page);
    more(true, 'tempo', 'Change the click volume', settings('sound'));
    more(app.updater, 'backup', 'Check for updates', () => void app.checkForUpdates(true));
    more(inSong && app.settings.display.fretboard, 'fretboard', 'Lowest string at the top', () => app.updateSettings((s) => (s.display.fretboardFlip = !s.display.fretboardFlip)));
    const own = inSong && app.canEditSongs && !app.smallScreen && app.current?.format === 'json' && app.current.source !== 'builtin';
    more(own, 'guitar', 'Change tracks and tuning', () => void app.openSongWindow('tracks'));
    more(inSong && app.current, 'share', 'Share', share);
    if (inSong && app.rec && !app.smallScreen) {
      const rec = app.rec;
      more(true, 'offset', 'Line up with the tab', () => withTake((track, id) => void rec.autoAlign(track, id)));
      // Off until it is turned on in Settings, so that is where it leads then.
      more(true, 'tab', 'Write it as tab', rec.transcribeEnabled ? () => withTake((track, id) => void rec.transcribe(track, id)) : settings('advanced'));
      more(app.backing?.available, 'waveform', 'Import audio', () => app.importAudio());
      more(true, 'waveform', 'Recording input', () => app.openRecording('input'));
      more(true, 'guitar', 'Tuner', () => app.openRecording('tune'));
      more(true, 'tempo', 'Test timing', () => app.openRecording('timing'));
      more(true, 'export', 'Export the mix', () => app.openRecording('export'));
    }
    more(own, 'info', 'Change the song info', () => void app.openSongWindow('info'), 'title artist tempo');
    more(true, 'settings', 'Settings', () => (app.settingsOpen = true), 'preferences options');
    for (const s of SECTIONS) more(true, 'settings', `Settings: ${s.name}`, settings(s.id), s.also);
    more(true, 'note', 'Send feedback', () => app.openHelp('feedback'));
    more(true, 'info', 'Report a problem', () => app.openHelp(null), 'bug');
    return out;
  });
  /** The ways to share, from the button in the top bar (⋮ on a phone). */
  function share() {
    const from = document.querySelector<HTMLElement>('.topbar .share, .topbar .more');
    if (from) openFrom(app.contextMenu, from, 'Share', (m) => (app.current ? m.shareMenu(m.libraryMenuHost(app, () => {}), app.current) : []));
  }
  /** With the take that plays: of the part you play if it has one, else of the first track that has. Tracks shows what comes of it. */
  function withTake(run: (track: number, take: string) => void) {
    const has = app.mixer.filter((t) => app.rec?.activeOf(t.index));
    const track = (has.find((t) => t.mine) ?? has[0])?.index;
    const take = track === undefined ? undefined : app.rec?.activeOf(track);
    if (track === undefined || !take) {
      app.setMode('tracks');
      return app.notify('Record a take first.');
    }
    app.showTake(track, take.id);
    run(track, take.id);
  }
  const results = $derived(rankPalette(query, items));
  const iconOf = (r: PaletteItem) =>
    MENU_ICONS[r.kind === 'section' ? 'loop' : r.kind === 'song' ? 'notes' : r.kind === 'edit' ? 'edit' : r.kind === 'do' ? r.icon : (ACTION_ICONS[r.id] ?? 'star')];

  function choose(item: PaletteItem | undefined) {
    if (!item) return;
    // Close now, not on the next effect run, so a quick Ctrl+K after Enter reopens instead of closing.
    win.close();
    app.paletteOpen = false;
    if (item.kind === 'action') app.run(item.id);
    else if (item.kind === 'edit') app.runEditRow(EDIT_PALETTE[item.id]!.run);
    else if (item.kind === 'do') item.run();
    else if (item.kind === 'section') app.loopSection(item.id, true); // "Loop <section>": an explicit loop command
    else {
      const entry = app.listed.find((e) => e.id === item.id);
      if (entry) void app.openSong(entry);
    }
  }

  function onKey(e: KeyboardEvent) {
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
</script>

<Window bind:this={win} title="Command palette" look="bare" class="palette" open={app.paletteOpen} width={680} onclose={() => (app.paletteOpen = false)} onkeydown={onKey}>
  <div class="query">
    <MagnifyingGlass size={22} />
    <input
      bind:this={input}
      bind:value={query}
      oninput={() => (active = 0)}
      type="text"
      placeholder="Search songs, parts and things to do"
      role="combobox"
      aria-label="Search"
      aria-expanded="true"
      aria-controls="palette-list"
      aria-activedescendant={results.length ? `palette-${active}` : undefined}
      aria-autocomplete="list"
      spellcheck="false"
    />
    <span class="esc">Esc closes</span>
  </div>
  <ul id="palette-list" role="listbox" aria-label="Results">
    {#each results as r, i (`${r.kind}:${r.id}`)}
      {@const Icon = iconOf(r)}
      {@const summary = r.kind === 'song' ? app.summaries.of(r.id) : undefined}
      {#if !i || groupOf(results[i - 1]!) !== groupOf(r)}<li class="group" role="presentation">{groupOf(r)}</li>{/if}
      <!-- svelte-ignore a11y_click_events_have_key_events (keys are handled on the input) -->
      <li
        id="palette-{i}"
        role="option"
        aria-selected={i === active}
        class:active={i === active}
        onclick={() => choose(r)}
        onmousemove={() => (active = i)}
      >
        <Icon size={18} />
        {#if r.kind === 'section'}<span class="label">Loop <Tag color={r.color}>{r.label}</Tag></span>
        {:else}<span class="label">{r.label}{#if r.kind === 'song' && r.hint}<span class="artist">{r.hint}</span>{/if}</span>{/if}
        {#if summary}<span class="map" aria-hidden="true"><MiniMap parts={shapeOf(summary)} /></span>
        {:else if r.kind !== 'song' && r.hint}<span class="hint">{r.hint.replace(/\+(?=.)/g, ' ')}</span>
        {:else if i === active}<span class="hint" aria-hidden="true">Enter</span>{/if}
      </li>
    {:else}
      <li class="empty">Nothing found</li>
    {/each}
  </ul>
</Window>

<style>
  :global(dialog.window.palette) {
    margin-top: min(92px, 10vh);
    padding: 8px;
    border-radius: 16px;
    background: var(--raise);
  }
  .query {
    display: flex;
    flex: none;
    align-items: center;
    gap: 13px;
    height: 56px;
    padding: 0 14px;
    color: var(--dim);
  }
  input {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0;
    border: 0;
    background: none;
    color: var(--ink);
    font-size: 17px;
    outline: none;
  }
  .esc {
    font-size: 12.5px;
    white-space: nowrap;
  }
  ul {
    min-height: 0;
    max-height: min(60vh, 560px);
    margin: 0;
    padding: 0;
    overflow-y: auto;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    gap: 11px;
    height: 46px;
    padding: 0 10px;
    border-radius: 8px;
    font-weight: 500;
    cursor: pointer;
  }
  li > :global(svg) {
    flex: none;
    color: var(--dim);
  }
  li.active {
    background: var(--ink);
    color: var(--on-ink);
  }
  li.active > :global(svg) {
    color: inherit;
  }
  li.group,
  li.empty {
    color: var(--dim);
    cursor: default;
  }
  li.group {
    height: auto;
    padding: 7px 10px 5px;
    font-size: 12.5px;
    font-weight: 600;
  }
  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .label :global(.tag) {
    margin-left: 7px;
  }
  .artist {
    margin-left: 11px;
    color: var(--dim);
  }
  .map {
    width: 190px;
  }
  .map :global(.map) {
    height: 12px;
  }
  .hint {
    flex: none;
    color: var(--dim);
    font-size: 12.5px;
  }
  .active .artist,
  .active .hint {
    color: color-mix(in oklab, var(--on-ink) 75%, var(--ink));
  }
  @media (pointer: coarse) {
    .hint,
    .esc {
      display: none;
    }
  }
  @media (max-width: 599px), (max-height: 500px) {
    :global(dialog.window.palette) {
      margin-top: 8px;
    }
    ul {
      max-height: calc(100dvh - 90px);
    }
    .map {
      width: 80px;
    }
  }
</style>
