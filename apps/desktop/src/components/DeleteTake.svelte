<!-- Delete for one take. A take shared with the band goes for everyone with no Undo, so it asks first,
     as leaving a band does in the library; a take of one's own deletes at once, with Undo. -->
<script lang="ts">
  import { tick } from 'svelte';
  import type { IconComponent } from '../ui/Icon.svelte';

  let {
    name,
    label,
    everyone,
    disabled,
    onDelete,
    text = 'Delete take',
    icon: Icon,
    class: cls = 'ghost danger',
  }: { name: string; label?: string; everyone: boolean; disabled: boolean; onDelete: () => void; text?: string; icon?: IconComponent; class?: string } = $props();

  let asking = $state(false);
  let button = $state<HTMLButtonElement>();
  let no = $state<HTMLButtonElement>();

  /** The focus goes to the answer that keeps the take. */
  async function ask() {
    asking = true;
    await tick();
    no?.focus();
  }

  async function back() {
    asking = false;
    await tick();
    button?.focus();
  }

  // Escape backs out of the question, not out of the window around it.
  function onkeydown(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    void back();
  }
</script>

{#if asking}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions: Escape, from the buttons inside. -->
  <span class="ask" role="group" aria-label="Delete {name} for everyone?" {onkeydown}>
    <span class="question">Delete for everyone?</span>
    <button class={cls} {disabled} onclick={() => ((asking = false), onDelete())} aria-label="Yes, delete {name} for everyone">Yes</button>
    <button bind:this={no} class={cls.replace('danger', '')} onclick={() => void back()} aria-label="No, keep {name}">No</button>
  </span>
{:else}
  <button bind:this={button} class={cls} {disabled} onclick={() => (everyone ? void ask() : onDelete())} aria-label={label}>{#if Icon}<Icon size={17} />{/if}{text}</button>
{/if}

<style>
  .ask {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .question {
    font-size: 13px;
  }
</style>
