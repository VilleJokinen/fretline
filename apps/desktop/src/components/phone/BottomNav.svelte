<!-- The way between the places on a phone, along the bottom: the same as beside the page elsewhere (home/SideNav), with the bands on a page of their own. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { PLACES } from '../home/places.ts';

  let { app }: { app: App } = $props();

  const at = $derived(app.page === 'band' ? 'bands' : app.page);
  const ORDER = ['home', 'songs', 'bands', 'settings'] as const;
</script>

<nav aria-label="Main">
  <div class="ways">
  {#each ORDER as page (page)}
    {@const { name, icon: Icon, go } = PLACES[page]}
    {@const here = at === page}
    <!-- The one the user is on goes to the top of its page. -->
    <button
      class="ghost"
      class:here
      aria-current={here ? (app.page === page ? 'page' : 'true') : undefined}
      onclick={() => (app.page === page ? document.getElementById('page')?.scrollTo({ top: 0, behavior: app.reducedMotion ? 'instant' : 'smooth' }) : go(app))}
      ><Icon size={24} on={here} /><span>{page === 'songs' ? 'Songs' : name}</span></button
    >
  {/each}
  </div>
</nav>

<style>
  nav {
    flex: none;
    padding: 0 env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
    border-top: 1px solid var(--line);
    font-size: 12px;
    container-type: inline-size;
  }
  .ways {
    display: flex;
    flex-wrap: wrap;
  }
  button {
    display: flex;
    flex: 1 0 25%;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    min-width: min-content;
    min-height: 73px;
    padding: 0 0 8px;
    border: 0;
    border-radius: 12px;
    font-size: 12px;
    line-height: 1.3;
  }
  button:hover:not(:disabled) {
    background: none;
  }
  button.here {
    color: var(--ink);
    font-weight: 600;
  }
  button:focus-visible {
    outline-offset: -4px;
  }
  /* Much larger text: two and two, each word beside its icon. */
  @container (max-width: 15.5em) {
    button {
      flex: 1 0 50%;
      flex-direction: row;
      gap: 8px;
      min-height: 48px;
      padding: 0;
    }
  }
  /* The same lying down, where the page needs the height. */
  @media (max-height: 500px) and (min-width: 480px) {
    button {
      flex-direction: row;
      gap: 8px;
      min-height: 47px;
      padding: 0 6px;
    }
  }
</style>
