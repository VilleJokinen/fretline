<script lang="ts">
  // Above the library list, browser build only (docs/32-browser-version.md): the warning that songs
  // live in this browser, until dismissed or backed up, and the occasional backup reminder.
  import type { BackupSession } from '../library/backupSession.svelte.ts';

  let { backup, openSettings }: { backup: BackupSession; openSettings: () => void } = $props();
</script>

{#if backup.notice}
  <div class="notice" role="status" data-testid="backup-notice">
    {#if backup.notice === 'warn'}
      <p><strong>Songs are saved in this browser only.</strong> Clearing its browsing data deletes them. Back up now and then.</p>
    {:else}
      <p><strong>Back up your songs?</strong> Some have changed since the last backup, and they are kept only in this browser.</p>
    {/if}
    <div class="actions">
      <button onclick={() => void backup.backupAll()} disabled={backup.busy !== null}>
        {backup.busy === 'backup' ? 'Backing up…' : 'Back up'}
      </button>
      <button class="link" onclick={openSettings}>More</button>
      <button class="link" onclick={() => backup.dismiss()}>{backup.notice === 'warn' ? 'Got it' : 'Later'}</button>
    </div>
  </div>
{/if}

<style>
  .notice {
    margin: 0 10px 8px;
    padding: 8px 10px;
    border-radius: 8px;
    border: 1px solid var(--border);
    border-left: 3px solid var(--danger);
    background: var(--surface2);
    font-size: 12px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  p {
    margin: 0;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
  }
  .link {
    background: none;
    border: 0;
    padding: 2px 4px;
    color: var(--text);
    text-decoration: underline;
  }
</style>
