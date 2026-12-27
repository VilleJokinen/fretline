<!-- The pop-up of the loop, the speed or the trainer, over its button in the dock (docs/38-design.md#menus-and-pop-ups). -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import LoopPop from './LoopPop.svelte';
  import SpeedPop from './SpeedPop.svelte';
  import TrainerPop from './TrainerPop.svelte';

  let { app }: { app: App } = $props();
  const pop = $derived(app.dockPop);
  const onclose = () => (app.dockPop = null);
</script>

{#if pop && app.score}
  {#if pop.kind === 'loop'}<LoopPop {app} opener={pop.opener} {onclose} />
  {:else if pop.kind === 'speed'}<SpeedPop {app} opener={pop.opener} {onclose} />
  {:else}<TrainerPop {app} opener={pop.opener} {onclose} />{/if}
{/if}
