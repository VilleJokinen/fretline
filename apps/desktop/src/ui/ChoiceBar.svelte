<!-- One of 2 to 4 words in one trough: Play, Edit, Tracks; Dark, Light, Same as system. Longer lists are a Select. -->
<script lang="ts" generics="T extends string | number">
  let {
    options,
    value = $bindable(),
    label,
    labelledby,
    onchange,
  }: {
    options: readonly { value: T; label: string; disabled?: boolean; title?: string }[];
    value: T;
    /** What is chosen here. Not shown: use `labelledby` when the words are on the screen. */
    label?: string;
    labelledby?: string;
    onchange?: (value: T) => void;
  } = $props();
</script>

<div class="segmented bar" role="group" aria-label={label} aria-labelledby={labelledby}>
  {#each options as o (o.value)}
    <button
      type="button"
      class:on={o.value === value}
      aria-pressed={o.value === value}
      disabled={o.disabled}
      title={o.title}
      onclick={() => {
        value = o.value;
        onchange?.(o.value);
      }}>{o.label}</button
    >
  {/each}
</div>

<style>
  .bar {
    display: inline-flex;
    flex-wrap: wrap;
    max-width: 100%;
  }
  button {
    height: 30px;
    padding: 0 12px;
    white-space: nowrap;
  }
</style>
