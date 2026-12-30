<!-- Settings → Shortcuts: the list behind F1, with its keys to change. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import ShortcutList from '../ShortcutList.svelte';

  let { app }: { app: App } = $props();
</script>

<ShortcutList {app} change />
