<!-- Opens a part of the section in its place. The focus comes back to it. -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import Button from '../../ui/Button.svelte';
  import type { SettingsPart } from './sections.ts';
  import { view } from './view.svelte.ts';

  let {
    part,
    kind,
    disabled,
    describedby,
    onclick,
    children,
  }: {
    part: SettingsPart;
    kind?: 'main' | 'quiet' | 'plain' | 'danger';
    disabled?: boolean;
    describedby?: string;
    /** Before it opens. */
    onclick?: () => void;
    children: Snippet;
  } = $props();
</script>

<Button {kind} {disabled} data-part={part} aria-describedby={describedby} onclick={() => (onclick?.(), (view.part = part))}>{@render children()}</Button>
