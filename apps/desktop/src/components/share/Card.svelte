<!-- One way to share: what it is, what it does, and its buttons. `aside` stands beside the name. -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { IconComponent } from '../../ui/Icon.svelte';

  let { icon: Icon, title, aside, actions, children }: { icon: IconComponent; title: string; aside?: Snippet; actions?: Snippet; children: Snippet } = $props();
  const id = $props.id();
</script>

<section class="way" aria-labelledby={id}>
  <Icon size={26} />
  <h3 {id}>{title}</h3>
  <div class="aside">{@render aside?.()}</div>
  <div class="text">{@render children()}</div>
  {#if actions}<div class="acts">{@render actions()}</div>{/if}
</section>

<style>
  .way {
    display: grid;
    grid-template-columns: 30px minmax(0, 1fr) auto;
    align-items: center;
    gap: 2px 14px;
    margin-top: 10px;
    padding: 16px;
    border-radius: 14px;
    background: var(--key);
  }
  .way:first-child {
    margin-top: 0;
  }
  h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }
  .aside {
    display: flex;
    align-items: center;
  }
  .text,
  .acts {
    grid-column: 2 / -1;
  }
  .text {
    color: var(--dim);
    font-size: 13.5px;
    line-height: 1.4;
  }
  .text > :global(p) {
    margin: 0;
  }
  .text > :global(p + p) {
    margin-top: 6px;
  }
  .text > :global(.err) {
    margin-top: 6px;
    color: var(--danger);
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 10px;
  }
  /* A quiet button would not show on its own shade. */
  .way :global(button.part:not(.primary, .ghost, .danger)) {
    background: var(--key2);
  }
  @media (max-width: 420px) {
    .way {
      column-gap: 10px;
      padding: 14px 12px;
    }
  }
</style>
