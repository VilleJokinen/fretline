<!--
  A list of things to do or pick from; its rows are MenuItems. It closes with a pick, Esc, Tab or a click outside. It lies
  where the screen puts it: give it a `style`, or put it in a box that has `position: relative`.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import { dismiss } from './dismiss.ts';

  let {
    label,
    opener,
    onclose,
    children,
    class: cls,
    ...rest
  }: HTMLAttributes<HTMLDivElement> & {
    label: string;
    /** The button that opened it: the focus goes back there. */
    opener?: HTMLElement;
    onclose: () => void;
    children: Snippet;
  } = $props();

  function close(back: boolean) {
    onclose();
    if (back) opener?.focus();
  }
  function open(node: HTMLElement) {
    rows(node)[0]?.focus({ preventScroll: true });
    return dismiss(node, () => opener, close);
  }
  const picked = (e: Event) => (e.target as Element).closest('[role="menuitem"]:not([aria-disabled])');
  const rows = (node: HTMLElement) => [...node.querySelectorAll<HTMLElement>('[role^="menuitem"]')];

  function onkeydown(e: KeyboardEvent & { currentTarget: HTMLElement }) {
    if (e.key === 'Tab') return close(true);
    const all = rows(e.currentTarget);
    const at = all.indexOf(document.activeElement as HTMLElement);
    const letter = e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey;
    const to =
      e.key === 'ArrowDown'
        ? all[(at + 1) % all.length]
        : e.key === 'ArrowUp'
          ? all.at(at <= 0 ? -1 : at - 1)
          : e.key === 'Home'
            ? all[0]
            : e.key === 'End'
              ? all.at(-1)
              : letter
                ? [...all.slice(at + 1), ...all].find((r) => r.textContent.trim().toLowerCase().startsWith(e.key.toLowerCase()))
                : undefined;
    if (!to) return;
    e.preventDefault();
    to.focus();
  }
</script>

<!-- The focus goes back before a pick runs: a window it opens gives it back there when it closes. -->
<div
  {...rest}
  class={['float', 'menu', cls]}
  role="menu"
  tabindex="-1"
  aria-label={label}
  data-layer
  data-own-keys
  {onkeydown}
  onclickcapture={(e) => picked(e) && opener?.focus()}
  onclick={(e) => picked(e) && onclose()}
  {@attach open}
>
  {@render children()}
</div>

<style>
  .menu {
    z-index: 60;
    min-width: 236px;
    max-height: calc(100vh - 16px);
    overflow-y: auto;
    padding: 6px;
    outline: none;
  }
  @media (prefers-reduced-motion: no-preference) {
    .menu {
      animation: appear 120ms ease-out;
    }
  }
  @keyframes appear {
    from {
      opacity: 0;
    }
  }
</style>
