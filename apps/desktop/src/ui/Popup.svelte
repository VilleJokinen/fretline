<!--
  Two or three settings of the button it hangs from. It closes with Esc or a click outside. It lies where the screen puts
  it: give it a `style`, or put it in a box that has `position: relative`.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import { dismiss } from './dismiss.ts';

  let {
    title,
    opener,
    onclose,
    children,
    class: cls,
    ...rest
  }: Omit<HTMLAttributes<HTMLDivElement>, 'title'> & {
    title: string;
    /** The button it hangs from: the focus goes back there. */
    opener?: HTMLElement;
    onclose: () => void;
    children: Snippet;
  } = $props();

  const id = $props.id();
  const open = (node: HTMLElement) =>
    dismiss(
      node,
      () => opener,
      (back) => {
        onclose();
        if (back) opener?.focus();
      },
    );
</script>

<div {...rest} class={['float', 'pop', cls]} role="group" aria-labelledby={id} data-layer {@attach open}>
  <h3 {id}>{title}</h3>
  {@render children()}
</div>

<style>
  .pop {
    z-index: 25;
    padding: 16px;
  }
  h3 {
    margin: 0 0 10px;
    font-size: 15px;
    font-weight: 600;
  }
  @media (prefers-reduced-motion: no-preference) {
    .pop {
      animation: appear 120ms ease-out;
    }
  }
  @keyframes appear {
    from {
      opacity: 0;
    }
  }
</style>
