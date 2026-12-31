<!--
  Settings (docs/07#settings): its sections at the left and the chosen one beside them. The same on its page and in the
  window over a song; `onclose` is the window's.
-->
<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import type { App } from '../../app.svelte.ts';
  import { escapeCancels } from '../../platform/escape.ts';
  import { onNoControl } from '../../platform/focus.ts';
  import { keepFocus } from '../../platform/keepFocus.ts';
  import IconButton from '../../ui/IconButton.svelte';
  import CaretLeft from '../../ui/icons/CaretLeft.svelte';
  import X from '../../ui/icons/X.svelte';
  import About from './About.svelte';
  import Account from './Account.svelte';
  import Advanced from './Advanced.svelte';
  import Backup from './Backup.svelte';
  import Bands from './Bands.svelte';
  import Claude from './Claude.svelte';
  import Look from './Look.svelte';
  import Practice from './Practice.svelte';
  import Recording from './Recording.svelte';
  import { SECTIONS, type SettingsPart, type SettingsSection } from './sections.ts';
  import Shortcuts from './Shortcuts.svelte';
  import Sound from './Sound.svelte';
  import { view } from './view.svelte.ts';

  let { app, onclose }: { app: App; onclose?: () => void } = $props();
  // svelte-ignore state_referenced_locally
  const inWindow = !!onclose;
  view.level = inWindow ? 3 : 2;

  const PAGES = {
    look: Look,
    sound: Sound,
    practice: Practice,
    recording: Recording,
    shortcuts: Shortcuts,
    account: Account,
    bands: Bands,
    backup: Backup,
    claude: Claude,
    about: About,
    advanced: Advanced,
  };
  const PARTS: Record<SettingsPart, string> = {
    'recording/input': 'Input',
    'recording/timing': 'Test timing',
    'recording/picture': 'Line up sound and picture',
    'account/devices': 'Signed-in devices',
    'account/delete': 'Delete account',
    'bands/links': 'Open invite links',
    'backup/songs': 'Backed-up songs',
    'claude/other': 'Claude Code and other apps',
    'claude/manual': 'Set it up by hand',
    'about/licences': 'Licences',
    'about/report': 'Report a problem',
    'about/feedback': 'Send feedback',
    'advanced/server': 'Sync server',
  };

  const now = $derived(SECTIONS.find((s) => s.id === view.section)!);
  const Section = $derived(PAGES[view.section]);
  let nav: HTMLElement;
  let body: HTMLElement;

  // A link that leads to a certain section. Also while Settings is open already.
  $effect.pre(() => {
    if (!app.settingsPage) return;
    view.go(app.settingsPage);
    app.settingsPage = null;
  });
  function go(section: SettingsSection) {
    view.part = null;
    view.section = section;
  }

  // In the window the focus starts on the section that is open, unless a form of it has it.
  $effect(() => {
    if (inWindow) void tick().then(() => nav?.contains(document.activeElement) && focusNav());
  });
  const focusNav = () => nav.querySelector<HTMLElement>('[aria-current]')?.focus();
  $effect(() => {
    void view.section;
    // On a phone the sections are a strip that can be scrolled.
    void tick().then(() => nav?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' }));
    body.scrollTop = 0;
  });
  // The button that led somewhere went away with the rest, and the way back goes when it is used.
  let before = untrack(() => ({ section: view.section, part: view.part }));
  $effect(() => {
    const { section, part } = view;
    if (part === before.part && section === before.section) return;
    const was = before.part;
    before = { section, part };
    body.scrollTop = 0;
    void tick().then(() => {
      if (!onNoControl()) return;
      const to = part ? body.parentElement!.querySelector<HTMLElement>('.back') : body.querySelector<HTMLElement>(`[data-part="${was}"]`);
      if (to) to.focus();
      else focusNav();
    });
  });
  // The next time starts at the section, not in the middle of something. What was typed is kept (view.svelte.ts).
  onDestroy(() => (view.part = null));

  /** Esc goes back a step, as the button there does. In a search field with something in it, it empties that. */
  function escape(e: KeyboardEvent): boolean | void {
    const at = e.target;
    if (!view.part || (at instanceof HTMLInputElement && at.type === 'search' && at.value)) return false;
    view.back();
  }
  /** The window does this itself. */
  const keep = (el: HTMLElement) => (inWindow ? undefined : keepFocus(el));
</script>

<div class="settings" class:page={!inWindow} use:escapeCancels={escape} {@attach keep}>
  <nav aria-label="Settings sections" bind:this={nav}>
    {#if inWindow}<h2>Settings</h2>{/if}
    {#each SECTIONS as s, i (s.id)}
      {@const Icon = s.icon}
      {@const on = s.id === view.section}
      <button class="ghost" data-moves class:here={on} class:apart={i > 0 && SECTIONS[i - 1]!.group !== s.group} aria-current={on ? 'page' : undefined} onclick={() => go(s.id)}
        ><Icon size={19} {on} /><span>{s.name}</span></button
      >
    {/each}
  </nav>
  <div class="main">
    <header>
      {#if view.part}
        <IconButton class="back" data-moves icon={CaretLeft} label="Back to {now.name}" onclick={() => view.back()} />
        <!-- For a phone's Back. -->
        <button hidden data-layer="click" aria-label="Back" onclick={() => view.back()}></button>
      {/if}
      <strong class="name" role="heading" aria-level={view.level}>{view.part ? PARTS[view.part] : now.name}</strong>
      {#if inWindow}<IconButton icon={X} label="Close" data-moves onclick={onclose} />{/if}
    </header>
    <div class="body" data-section={view.section} data-part-open={view.part ?? undefined} bind:this={body}><Section {app} /></div>
  </div>
</div>

<style>
  .settings {
    display: grid;
    flex: 1;
    grid-template-columns: 226px minmax(0, 1fr);
    min-height: 0;
  }
  nav {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-height: 0;
    padding: 18px 10px;
    overflow-y: auto;
    background: var(--frame);
  }
  h2 {
    margin: 0;
    padding: 2px 12px 14px;
    font-size: 20px;
    font-weight: 700;
    letter-spacing: -0.01em;
    line-height: 1.4;
  }
  nav button {
    display: flex;
    flex: none;
    align-items: center;
    gap: 10px;
    min-height: 38px;
    padding: 0 11px;
    text-align: left;
  }
  @media (pointer: coarse) {
    nav button {
      min-height: 44px;
    }
  }
  nav button :global(.icon) {
    flex: none;
  }
  nav .here {
    background: var(--key);
    color: var(--ink);
    font-weight: 600;
  }
  nav .apart {
    margin-top: 16px;
  }
  .main {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }
  header {
    display: flex;
    flex: none;
    align-items: center;
    gap: 6px;
    min-height: 64px;
    padding: 22px 30px 6px;
  }
  header :global(.back) {
    margin-left: -10px;
  }
  .name {
    flex: 1;
    min-width: 0;
    margin: 0;
    font-size: 20px;
    font-weight: 700;
    letter-spacing: -0.01em;
    line-height: 1.3;
  }
  .body {
    flex: 1;
    min-height: 0;
    padding: 0 30px 20px;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .page {
    grid-template-columns: 212px minmax(0, 700px);
    gap: 40px;
  }
  /* The page scrolls, and the sections stay. */
  .page nav {
    position: sticky;
    top: 0;
    align-self: start;
    padding: 0;
    background: none;
  }
  .page header {
    min-height: 38px;
    padding: 0 0 4px;
  }
  .page .body {
    padding: 0;
    overflow: visible;
  }

  /* What the sections are made of, besides their lines. */
  .body :global(p) {
    margin: 8px 0;
    color: var(--dim);
    font-size: 13.5px;
  }
  .body :global(p strong) {
    color: var(--ink);
    font-weight: 600;
  }
  .body :global(p.warn) {
    color: var(--danger);
  }
  .body :global(p.ok) {
    color: var(--ink);
  }
  .body :global(.acts) {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin: 12px 0;
  }
  .body :global(code) {
    font-family: var(--mono);
    font-size: 12.5px;
    word-break: break-all;
  }
  .body :global(button.link) {
    height: auto;
    min-height: 0;
    padding: 0;
    font-size: inherit;
    font-weight: inherit;
  }

  @media (max-width: 899px) {
    .settings {
      grid-template-columns: 200px minmax(0, 1fr);
    }
    .page {
      gap: 24px;
    }
  }
  /* No room beside each other: the sections are a strip to scroll, over the chosen one. */
  @media (max-width: 699px) {
    .settings,
    .page {
      display: flex;
      flex-direction: column;
      gap: 0;
    }
    nav,
    .page nav {
      flex: none;
      flex-direction: row;
      align-self: auto;
      padding: 8px;
      overflow: auto hidden;
      background: var(--frame);
    }
    .page nav {
      z-index: 1;
      margin: 0 -14px;
      padding: 0 14px 8px;
      background: var(--page);
    }
    h2 {
      display: none;
    }
    nav button {
      gap: 8px;
      white-space: nowrap;
    }
    nav .apart {
      margin: 0 0 0 10px;
    }
    /* The strip clips a ring outside it. */
    nav button:focus-visible {
      outline-offset: -3px;
    }
    .main {
      flex: 1;
    }
    header,
    .settings:not(.page) header {
      min-height: 52px;
      padding: 8px 8px 2px 14px;
    }
    .page header {
      padding: 6px 0 2px;
    }
    .body {
      padding: 0 14px 20px;
    }
  }
</style>
