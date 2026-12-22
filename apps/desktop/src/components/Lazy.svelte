<script lang="ts" generics="P extends Record<string, any>">
  // A component loaded the first time it is needed (docs/perf-baseline.md): dialogs and panels most
  // sessions never open stay out of the startup bundle. `when` turns it on; with `keep` it stays
  // mounted after that (dialogs, so they close themselves), otherwise it mounts only while `when` holds.
  import type { Component } from 'svelte';

  let {
    when,
    keep = false,
    load,
    props,
  }: { when: boolean; keep?: boolean; load: () => Promise<{ default: Component<P> }>; props: P } = $props();

  let Loaded = $state.raw<Component<P> | null>(null);
  let started = false;
  $effect(() => {
    if (!when || started) return;
    started = true;
    load().then(
      (m) => (Loaded = m.default),
      (e: unknown) => {
        started = false;
        console.error('failed to load a component', e);
      },
    );
  });
</script>

{#if Loaded && (keep || when)}
  <Loaded {...props} />
{/if}
