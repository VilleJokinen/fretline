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
    <span class="question"><strong>Delete {name} for everyone?</strong> The recording goes from the whole band’s song, and can’t be brought back.</span>
    <button bind:this={no} class="ghost" onclick={() => void back()} aria-label="Cancel, keep {name}">Cancel</button>
    <button class={cls} {disabled} onclick={() => ((asking = false), onDelete())} aria-label="Delete {name} for everyone">Delete</button>
  </span>
{:else}
  <button bind:this={button} class={cls} {disabled} onclick={() => (everyone ? void ask() : onDelete())} aria-label={label}>{#if Icon}<Icon size={17} />{/if}{text}</button>
{/if}

<style>
  .ask {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
  }
  .question {
    flex: 1 1 100%;
    color: var(--dim);
    font-size: 13.5px;
    line-height: 1.4;
  }
  .question strong {
    color: var(--ink);
    font-weight: 600;
  }
</style>
