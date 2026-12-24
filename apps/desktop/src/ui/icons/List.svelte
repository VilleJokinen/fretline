<!-- Written by scripts/icons.ts. Change the list there. -->
<script lang="ts">
  import Icon, { type IconProps } from '../Icon.svelte';

  let { size }: IconProps = $props();
</script>

<Icon
  {size}
  d="M224,128a8,8,0,0,1-8,8H40a8,8,0,0,1,0-16H216A8,8,0,0,1,224,128ZM40,72H216a8,8,0,0,0,0-16H40a8,8,0,0,0,0,16ZM216,184H40a8,8,0,0,0,0,16H216a8,8,0,0,0,0-16Z"
/>
