<!-- Written by scripts/icons.ts. Change the list there. -->
<script lang="ts">
  import Icon, { type IconProps } from '../Icon.svelte';

  let { size }: IconProps = $props();
</script>

<Icon
  {size}
  d="M228,128a12,12,0,0,1-12,12H140v76a12,12,0,0,1-24,0V140H40a12,12,0,0,1,0-24h76V40a12,12,0,0,1,24,0v76h76A12,12,0,0,1,228,128Z"
/>
