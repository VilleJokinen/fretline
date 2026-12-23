<script lang="ts">
  // Settings → Backup, browser build only (docs/32-browser-version.md): where the songs are kept, whether
  // the browser has promised to keep them, and backing the library up to one file and back.
  import { lastBackupLabel, BACKUP_EXT, isStandalone, safariMayPurge } from '../library/backup.ts';
  import type { BackupSession } from '../library/backupSession.svelte.ts';
  import type { CloudBackup } from '../account/backup.svelte.ts';
  import { PRODUCT_NAME } from '../product.ts';

  let { backup, cloud }: { backup: BackupSession; cloud: CloudBackup } = $props();
  let picker = $state<HTMLInputElement>();
  let asked = $state(false);

  $effect(() => {
    void backup.refreshStorage();
  });

  const st = $derived(backup.storage);
  const safari = safariMayPurge(navigator.userAgent, isStandalone());
  const own = $derived(backup.ownSongs.length);
  const size = (bytes: number) =>
    bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.max(0.1, bytes / 1024 ** 2).toFixed(bytes < 10 * 1024 ** 2 ? 1 : 0)} MB`;

  async function keep() {
    asked = true;
    await backup.keep();
  }

  function restore(e: Event & { currentTarget: HTMLInputElement }) {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (file) void backup.restore(file);
  }
</script>

{#if cloud.keeping}
  <p class="sub">
    Cloud backup keeps copies of your own songs in your account. Recordings are not included: they are kept in this browser only, and
    clearing its browsing data (cookies and site data) deletes them. A backup file can hold them too.
  </p>
{:else}
  <p class="warn-box">
    <strong>Your songs are kept in this browser only.</strong> Clearing its browsing data (cookies and site data) deletes them, and so does
    removing the site's data in the browser's settings. Back up to a file now and then, and keep it somewhere safe.
  </p>
{/if}

{#if safari}
  <p class="warn-box" data-testid="safari-purge">
    <strong>Safari:</strong> Safari deletes a website's stored data when you use Safari for 7 days without opening that site. To keep your
    songs, add {PRODUCT_NAME} to the Dock (File → Add to Dock, macOS Sonoma or later) and open it from there, or back up often.
  </p>
{/if}

<h4>Backup</h4>
<div class="card">
  <div class="head">
    <span class="lbl strong">{own === 1 ? '1 song' : `${own} songs`} of your own</span>
    <span class="sub">Last backup: {lastBackupLabel(backup.state.lastBackupAt)}{backup.state.lastBackupAt && backup.state.changedSince ? ', changed since' : ''}</span>
  </div>
  <label class="check">
    <input type="checkbox" bind:checked={backup.withAudio} />
    Include recorded takes and backing tracks (makes the file much bigger)
  </label>
  <div class="actions">
    <button class="primary" onclick={() => void backup.backupAll()} disabled={backup.busy !== null || own === 0}>
      {backup.busy === 'backup' ? `Backing up… ${backup.progress}` : 'Back up all songs'}
    </button>
    <button onclick={() => picker?.click()} disabled={backup.busy !== null}>
      {backup.busy === 'restore' ? `Restoring… ${backup.progress}` : 'Restore from backup…'}
    </button>
    <!-- No accept filter: Safari can grey out files whose extension it doesn't know. The file is checked when read. -->
    <input bind:this={picker} type="file" hidden onchange={restore} aria-label="Backup file to restore" />
  </div>
  <p class="sub">
    The backup is one {BACKUP_EXT} file in your downloads. Restoring adds the songs it holds that aren't already in the library; nothing is
    overwritten. A single song can also be shared as a .fretline file from the library.
  </p>
</div>

<h4>Storage</h4>
{#if !st}
  <p class="sub">Checking…</p>
{:else if !st.supported}
  <p class="sub">This browser doesn't say how it stores site data. Back up regularly.</p>
{:else}
  <div class="row">
    <span class="text">
      <span class="lbl">Keep songs when space runs low</span>
      {#if st.persisted}
        <span class="ok">● On: the browser won't clear {PRODUCT_NAME}'s data by itself. Clearing browsing data still deletes it.</span>
      {:else if asked}
        <span class="sub">The browser said no for now. Browsers decide this themselves, often allowing it once a site is bookmarked, installed as an app or used regularly. Back up to be safe.</span>
      {:else}
        <span class="sub">Off: when the disk is nearly full, the browser may clear {PRODUCT_NAME}'s data without asking.</span>
      {/if}
    </span>
    {#if !st.persisted}
      <button onclick={keep}>Ask the browser</button>
    {/if}
  </div>
  {#if st.usage !== undefined}
    <p class="sub">
      Using {size(st.usage)}{st.quota ? ` of the ${size(st.quota)} this browser allows the site` : ''}. Takes and backing tracks take most of it.
    </p>
  {/if}
{/if}

<style>
  h4 {
    margin: 14px 0 0;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--text-dim);
  }
  p {
    margin: 0;
  }
  .warn-box {
    font-size: 13px;
    padding: 10px 12px;
    border-radius: 8px;
    border: 1px solid var(--border);
    border-left: 3px solid var(--danger);
    background: var(--surface2);
  }
  .card {
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 10px 12px;
    background: var(--surface2);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 4px 12px;
  }
  .strong {
    font-weight: 600;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 16px;
    align-items: center;
    padding: 8px 0;
  }
  .text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .sub {
    font-size: 12px;
    color: var(--text-dim);
  }
  .ok {
    font-size: 12px;
    color: var(--good);
  }
  .primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-text);
    font-weight: 600;
  }
  .primary:hover:not(:disabled) {
    background: color-mix(in srgb, var(--accent) 85%, white);
  }
</style>
