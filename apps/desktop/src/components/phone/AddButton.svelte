<!-- The + of Home and All songs on a phone: what puts a song here. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { menuButton } from '../../menus/contextMenu.svelte.ts';
  import type { MenuItem } from '../../menus/menu.ts';
  import IconButton from '../../ui/IconButton.svelte';
  import Plus from '../../ui/icons/Plus.svelte';
  import { startOrJoin } from '../home/places.ts';

  let { app }: { app: App } = $props();

  const items = (): MenuItem[] => [
    { kind: 'action', icon: 'import', label: 'Import a file', run: () => app.pickFile() },
    ...startOrJoin(app).reverse(),
  ];
</script>

<IconButton icon={Plus} label="Add" {@attach menuButton(app.contextMenu, 'Add', items)} />
