<!--
  A field of the details. What is typed goes to the beat, bar or part it was typed for, whatever the caret and the song do
  meanwhile, once: with Enter, which gives the keys back to the tab, or when the field is left. Esc leaves it as it was.
-->
<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';
  import type { App } from '../../app.svelte.ts';
  import type { EditPlace } from '../../editor/place.ts';
  import { decimal } from '../../editor/place.ts';
  import { focusScore, nameField } from '../../platform/focus.ts';

  let {
    app,
    value,
    write,
    place,
    begin = false,
    numeric = false,
    within,
    onend,
    ...rest
  }: Omit<HTMLInputAttributes, 'value' | 'place'> & {
    app: App;
    /** What is there now. */
    value: string;
    /** The text for a place. A text that can't be used says why itself; the field then shows what is there. */
    write: (text: string, place: EditPlace) => void;
    /** Where it belongs, if that was settled before the typing: a field that opened for one place. */
    place?: EditPlace;
    /** The typing starts at once, as when something is renamed. */
    begin?: boolean;
    /** ↑ and ↓ count. */
    numeric?: boolean;
    /** Leaving it for something in here keeps what is typed and writes nothing: one of the ready ones may be next. */
    within?: string;
    /** The field was left: with Enter or Esc, or (`away`) for something else. */
    onend?: (away: boolean) => void;
  } = $props();

  let node: HTMLInputElement;
  let typed = $state<string | null>(null);
  let from: { place: EditPlace; value: string } | null = null;

  /** Something else was chosen: what is typed goes. */
  export function drop() {
    typed = from = null;
  }

  function type(text: string) {
    const at = place ?? app.editPlace();
    if (!from && at) from = { place: at, value };
    typed = text;
  }
  function done(keep: boolean) {
    const text = typed?.trim();
    const was = from;
    typed = from = null;
    if (keep && was && text !== undefined && text !== was.value) write(text, was.place);
  }
  function onkeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === 'Enter' || e.key === 'Escape') {
      e.preventDefault();
      // Esc would close the panel or the pop-up this field is in.
      e.stopPropagation();
      done(e.key === 'Enter');
      onend?.(false);
      focusScore();
    } else if (numeric && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      const n = decimal(typed ?? value);
      if (!Number.isNaN(n)) type(String(n + (e.key === 'ArrowUp' ? 1 : -1)));
    }
  }
  const stays = (to: EventTarget | null) => !!within && !!(to as Element | null)?.closest?.(within);
  // Any press elsewhere ends it, also one that moves no focus: on the tab, on a button of the details.
  function away(e: PointerEvent) {
    if (e.target !== node && document.activeElement === node && !stays(e.target)) node.blur();
  }
</script>

<svelte:window onpointerdowncapture={away} />

<input
  {...rest}
  type="text"
  autocomplete="off"
  data-writes-on-leave
  data-typing={(typed !== null && typed.trim() !== value) || undefined}
  bind:this={node}
  value={typed ?? value}
  oninput={(e) => type(e.currentTarget.value)}
  onkeydowncapture={onkeydown}
  onblur={(e) => {
    if (stays(e.relatedTarget)) return;
    done(true);
    onend?.(true);
  }}
  {@attach (el) => (begin ? nameField(el).destroy : undefined)}
/>

<style>
  input {
    width: 100%;
    min-width: 0;
    height: 32px;
    padding: 0 11px;
    text-overflow: ellipsis;
  }
</style>
