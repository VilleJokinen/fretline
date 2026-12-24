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
  import { untrack, type Component } from 'svelte';
  import type { App } from '../app.svelte.ts';

  let {
    when,
    keep = false,
    soon = false,
    load,
    props,
  }: { when: boolean; keep?: boolean; soon?: boolean; load: () => Promise<{ default: Component<P> }>; props: P } = $props();

  let Loaded = $state.raw<Component<P> | null>(null);
  let started = false;
  function open() {
    if (started || Loaded) return;
    started = true;
    load().then(
      (m) => (Loaded = m.default),
      (e: unknown) => {
        started = false;
        console.error('failed to load a component', e);
        // Offline, or the browser version was updated since this page opened: a button that does nothing helps nobody.
        // Browsers remember a failed import, so only a reload gets it (edits are kept: `stashUnsaved`).
        const why = navigator.onLine
          ? 'Couldn’t open that. Check your connection, then reload the page.'
          : 'You’re offline, and this browser doesn’t have that window yet. Connect to the internet, then reload the page.';
        (props as { app?: App }).app?.notify(why, { label: 'Reload', run: () => location.reload() });
      },
    );
  }
  $effect(() => {
    if (when) untrack(open);
  });
  $effect(() => {
    if (!soon) return;
    // One that fails here is tried again, and reported, when it is opened.
    void quiet.then(load).then(
      (m) => (Loaded ??= m.default),
      () => {},
    );
  });
</script>

{#if Loaded && (keep || when)}
  <Loaded {...props} />
{/if}
