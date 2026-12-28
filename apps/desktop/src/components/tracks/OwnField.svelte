<!--
  A field for the selected take or audio file. What is typed is written to the one it was typed for (`of`), also when another
  one is selected by then: with Enter, or when the field is left. Esc leaves it as it was.
-->
<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';
  import { focusScore, nameField } from '../../platform/focus.ts';

  let {
    of,
    value,
    write,
    begin = false,
    onstep,
    onend,
    ...rest
  }: Omit<HTMLInputAttributes, 'value'> & {
    /** The id of what it belongs to. */
    of: string;
    /** What is there now. */
    value: string;
    /** A text that can't be used is left out: the field then shows what is there. */
    write: (id: string, text: string) => void;
    /** The typing starts at once, as when something is renamed. */
    begin?: boolean;
    /** ↑ and ↓ count. */
    onstep?: (by: 1 | -1, e: KeyboardEvent) => void;
    /** The field was left: with Enter or Esc, or (`away`) for something else. Without it the keys go back to the player. */
    onend?: (away: boolean) => void;
  } = $props();

  let node: HTMLInputElement;
  let typed = $state<string | null>(null);
  let from: { id: string; value: string } | null = null;

  function type(text: string) {
    from ??= { id: of, value };
    typed = text;
  }
  function done(keep: boolean) {
    const text = typed?.trim();
    const was = from;
    typed = from = null;
    if (keep && was && text !== undefined && text !== was.value) write(was.id, text);
  }
  function onkeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === 'Enter' || e.key === 'Escape') {
      e.preventDefault();
      // Esc would close the panel.
      e.stopPropagation();
      done(e.key === 'Enter');
      if (onend) onend(false);
      else focusScore();
    } else if (onstep && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      done(true);
      onstep(e.key === 'ArrowUp' ? 1 : -1, e);
    }
  }
  // Any press elsewhere ends it, also one that moves no focus.
  function away(e: PointerEvent) {
    if (e.target !== node && document.activeElement === node) node.blur();
  }
</script>

<svelte:window onpointerdowncapture={away} />

<input
  {...rest}
  type="text"
  autocomplete="off"
  data-writes-on-leave
  bind:this={node}
  value={typed ?? value}
  oninput={(e) => type(e.currentTarget.value)}
  onkeydowncapture={onkeydown}
  onblur={() => {
    done(true);
    onend?.(true);
  }}
  {@attach (el) => (begin ? nameField(el).destroy : undefined)}
/>

<style>
  input {
    width: 100%;
    min-width: 0;
    height: 36px;
    padding: 0 11px;
    text-overflow: ellipsis;
  }
</style>
