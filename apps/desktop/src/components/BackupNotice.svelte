<script lang="ts">
  // At the top of a page, above the songs. Browser build only (docs/32-browser-version.md): the warning that songs
  // live in this browser, until dismissed or backed up, and the occasional backup reminder. In both
  // builds: once per account, that the cloud backup is on and where to turn it off.
  import type { CloudBackup } from '../account/backup.svelte.ts';
  import type { BackupSession } from '../library/backupSession.svelte.ts';
  import Notice from '../ui/Notice.svelte';

  let {
    phone,
    backup,
    cloud,
    openSettings,
    openAccount,
  }: { phone: boolean; backup: BackupSession | null; cloud: CloudBackup; openSettings: () => void; openAccount: () => void } = $props();
</script>

{#if cloud.untold}
  <div class="at">
    <Notice stacked={phone} data-testid="cloud-backup-notice">
      <strong>Cloud backup is on.</strong> Copies of your own songs are kept in your account, so you can get them back on another device.
      You can turn it off in Settings → Account.
      {#snippet actions()}
        <button onclick={() => cloud.dismissTold()}>Got it</button>
        <button
          class="link"
          onclick={() => {
            cloud.dismissTold();
            openAccount();
          }}>Backup settings</button
        >
      {/snippet}
    </Notice>
  </div>
{:else if backup?.notice && !cloud.keeping}
  <div class="at">
    <Notice stacked={phone} data-testid="backup-notice">
      {#if backup.notice === 'warn'}
        <strong>Songs are saved in this browser only.</strong> Clearing its browsing data deletes them. Back up now and then.
      {:else}
        <strong>Back up your songs?</strong> Some have changed since the last backup, and they are kept only in this browser.
      {/if}
      {#snippet actions()}
        <button onclick={() => void backup.backupAll()} disabled={backup.busy !== null}>
          {backup.busy === 'backup' ? 'Backing up…' : 'Back up'}
        </button>
        <button class="link" onclick={openSettings}>More</button>
        <button class="link" onclick={() => backup.dismiss()}>{backup.notice === 'warn' ? 'Got it' : 'Later'}</button>
      {/snippet}
    </Notice>
  </div>
{/if}

<style>
  .at {
    margin-bottom: 16px;
  }
  .link {
    padding: 2px 4px;
  }
</style>
