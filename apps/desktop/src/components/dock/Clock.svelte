<!-- A time that changes while you watch: digits of one width, but the colon has its own, or it gets a gap on both sides. -->
<script lang="ts">
  let { text }: { text: string } = $props();
</script>

<span class="clock">{#each text.split(':') as part, i (i)}{#if i}<span class="colon">:</span>{/if}{part}{/each}</span>

<style>
  .clock {
    font-variant-numeric: tabular-nums;
  }
  .colon {
    font-variant-numeric: normal;
  }
</style>
