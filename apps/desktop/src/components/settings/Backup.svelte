<!-- Settings → Backup: copies in the account, and in the browser version a file of your own. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import WifiSlash from '../../ui/icons/WifiSlash.svelte';
  import Notice from '../../ui/Notice.svelte';
  import CloudBackup from './CloudBackup.svelte';
  import CloudSongs from './CloudSongs.svelte';
  import FileBackup from './FileBackup.svelte';
  import { view } from './view.svelte.ts';

  let { app }: { app: App } = $props();
</script>

{#if view.part === 'backup/songs'}
  <CloudSongs cloud={app.cloudBackup} />
{:else}
  {#if !app.online}
    <Notice title="You’re offline" icon={WifiSlash}>
      The cloud backup goes on when you’re back.{app.backup ? ' A backup file can be made and restored now.' : ''}
    </Notice>
  {/if}
  <CloudBackup {app} />
  {#if app.backup}<FileBackup backup={app.backup} cloud={app.cloudBackup} />{/if}
{/if}
