<script lang="ts" module>
  /** After the first paint, once the page has a quiet moment (Safari can't say when that is). */
  const quiet = new Promise<void>((done) => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => done(), { timeout: 1000 });
    else setTimeout(done, 200);
  });
</script>

<script lang="ts" generics="P extends Record<string, any>">
  // A component loaded the first time it is needed (docs/perf-baseline.md): dialogs and panels most
  // sessions never open stay out of the startup bundle. `when` turns it on; with `keep` it stays
  // mounted after that (dialogs, so they close themselves), otherwise it mounts only while `when` holds.
  // With `soon` it is fetched right after the first paint, so that opening it shows it at once.
  // `undo` takes back what turned it on: when it can't be loaded, so that the same button tries again.
  import { untrack, type Component } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import { loadable } from '../platform/chunks.ts';

  let {
    when,
    keep = false,
    soon = false,
    later = false,
    waits = keep,
    menu = false,
    shown = $bindable(false),
    load,
    undo,
    props,
    app = (props as { app?: App }).app,
  }: {
    when: boolean;
    keep?: boolean;
    soon?: boolean;
    /** As `soon`, and also when it is wanted from the start: the first paint doesn't wait for it, and nothing says so if it fails. */
    later?: boolean;
    /** While it is on its way the player's keys wait for it (app.handleKey), and Escape gives up. */
    waits?: boolean;
    /** A click elsewhere gives up too, as it closes the menu once it is there. */
    menu?: boolean;
    /** Whether it is on the screen. */
    shown?: boolean;
    load: () => Promise<{ default: Component<P> }>;
    undo?: () => void;
    props: P;
    /** Who says that it failed, for one that isn't given the app itself. */
    app?: App;
  } = $props();

  let Loaded = $state.raw<Component<P> | null>(null);
  let started = false;
  function open() {
    if (started || Loaded) return;
    started = true;
    loadable(load).then(
      (m) => (Loaded = m.default),
      (e: unknown) => {
        started = false;
        // Given up while it was on its way.
        if (!when) return;
        console.error('failed to load a component', e);
        undo?.();
        // The same button fetches it once the connection is back (platform/chunks.ts). If the browser version was updated
        // since this page opened, the file is gone and only a reload helps (edits are kept: `stashUnsaved`).
        const why = navigator.onLine
          ? 'Couldn’t open that. Check your connection and try again, or reload the page.'
          : 'You’re offline, and this browser doesn’t have that part yet. Connect to the internet, then try again.';
        app?.notify(why, { label: 'Reload', run: () => location.reload() });
      },
    );
  }
  $effect(() => {
    if (when && !later) untrack(open);
  });
  $effect(() => {
    shown = !!Loaded && (keep || when);
  });
  function onTheWay() {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !undo) return;
      e.preventDefault();
      e.stopPropagation();
      undo();
    };
    const onDown = () => menu && undo?.();
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onDown, true);
    };
  }
  $effect(() => {
    if (!soon && !later) return;
    // One that fails here is tried again, and reported, when it is opened.
    void quiet
      .then(() => loadable(load))
      .then(
        (m) => (Loaded ??= m.default),
        () => later && window.addEventListener('online', () => void loadable(load).then((m) => (Loaded ??= m.default)), { once: true }),
      );
  });
</script>

{#if Loaded && (keep || when)}
  <Loaded {...props} />
{:else if when && waits}
  <span hidden data-on-the-way {@attach onTheWay}></span>
{/if}
