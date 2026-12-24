<!-- A song's shape in a list: its parts as blocks, as long as they are in bars. A part without a colour is grey. -->
<script lang="ts">
  let { parts }: { parts: readonly { name: string; bars: number; color?: string }[] } = $props();
</script>

<span class="map" role="img" aria-label={parts.map((p) => p.name).join(', ')}>
  {#each parts as p, i (i)}<span style:flex-grow={p.bars} style:background={p.color}></span>{/each}
</span>

<style>
  .map {
    display: flex;
    gap: 2px;
    height: 16px;
    min-width: 0;
  }
  .map > span {
    flex: 1 1 0;
    min-width: 2px;
    border-radius: 3px;
    background: var(--key2);
  }
</style>
