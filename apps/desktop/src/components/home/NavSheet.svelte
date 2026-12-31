<!-- The navigation on a phone: what is beside the page elsewhere, in a sheet. Step 12 gives the phone its own. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { helpMenu } from '../../menus/help.ts';
  import Window from '../../ui/Window.svelte';
  import SideNav from './SideNav.svelte';

  let { app, open, onClose }: { app: App; open: boolean; onClose: () => void } = $props();
</script>

<Window title="Go to" look="sheet" {open} onclose={onClose}><SideNav {app} onpick={onClose} help={helpMenu(app)} /></Window>
