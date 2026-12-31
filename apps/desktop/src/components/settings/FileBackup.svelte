<!--
  Settings → Backup in the browser version (docs/32-browser-version.md): where the songs are kept, whether the browser has
  promised to keep them, and backing the library up to one file and back.
-->
<script lang="ts">
  import type { CloudBackup } from '../../account/backup.svelte.ts';
  import { BACKUP_EXT, isStandalone, lastBackupLabel, safariMayPurge } from '../../library/backup.ts';
  import type { BackupSession } from '../../library/backupSession.svelte.ts';
  import { PRODUCT_NAME } from '../../product.ts';
  import Button from '../../ui/Button.svelte';
  import Group from './Group.svelte';
  import Row from './Row.svelte';

  let { backup, cloud }: { backup: BackupSession; cloud: CloudBackup } = $props();
  let picker: HTMLInputElement;
  let asked = $state(false);

  $effect(() => {
    void backup.refreshStorage();
  });

  const st = $derived(backup.storage);
  const safari = safariMayPurge(navigator.userAgent, isStandalone());
  const own = $derived(backup.ownSongs.length);
  const size = (bytes: number) =>
    bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.max(0.1, bytes / 1024 ** 2).toFixed(bytes < 10 * 1024 ** 2 ? 1 : 0)} MB`;
  const used = $derived(st?.usage === undefined ? '' : ` Using ${size(st.usage)}${st.quota ? ` of ${size(st.quota)}` : ''}, most of it recordings.`);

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

<Group title="Backup file">
  {#if cloud.keeping}
    <p>
      Cloud backup keeps copies of your own songs in your account. Recordings are not included: they are kept in this browser only, and clearing its
      browsing data (cookies and site data) deletes them. A backup file can hold them too.
    </p>
  {:else}
    <p>
      <strong>Your songs are kept in this browser only.</strong> Clearing its browsing data (cookies and site data) deletes them, and so does removing the
      site's data in the browser's settings. Back up to a file now and then, and keep it somewhere safe.
    </p>
  {/if}
  {#if safari}
    <p data-testid="safari-purge">
      <strong>Safari:</strong> Safari deletes a website's stored data when you use Safari for 7 days without opening that site. To keep your songs, add
      {PRODUCT_NAME} to the Dock (File → Add to Dock, macOS Sonoma or later) and open it from there, or back up often.
    </p>
  {/if}
  <Row
    title="{own === 1 ? '1 song' : `${own} songs`} of your own"
    sub="Last backup: {lastBackupLabel(backup.state.lastBackupAt)}{backup.state.lastBackupAt && backup.state.changedSince ? ', changed since' : ''}"
    wide
  >
    <Button
      busy={backup.busy === 'backup'}
      busyWord="Backing up {backup.progress}"
      disabled={backup.busy === 'restore' || own === 0}
      onclick={() => void backup.backupAll()}>Back up all songs</Button
    >
  </Row>
  <Row
    title="Include recorded takes and backing tracks"
    sub="Makes the file much bigger"
    checked={backup.withAudio}
    onchange={(on) => (backup.withAudio = on)}
  />
  <Row title="Restore" sub="Adds the songs of a {BACKUP_EXT} file that aren’t here already. Nothing is overwritten." wide>
    <Button busy={backup.busy === 'restore'} busyWord="Restoring {backup.progress}" disabled={backup.busy === 'backup'} onclick={() => picker.click()}
      >Restore from backup</Button
    >
    <!-- No accept filter: Safari can grey out files whose extension it doesn't know. The file is checked when read. -->
    <input bind:this={picker} type="file" hidden onchange={restore} aria-label="Backup file to restore" />
  </Row>
  {#if !st}
    <p>Checking the browser’s storage</p>
  {:else if !st.supported}
    <p>This browser doesn't say how it stores site data. Back up regularly.</p>
  {:else}
    <Row
      title="Keep songs when space runs low"
      sub="{st.persisted
        ? `On: the browser won't clear ${PRODUCT_NAME}'s data by itself. Clearing browsing data still deletes it.`
        : asked
          ? 'The browser said no for now. Browsers often allow it once a site is bookmarked, installed as an app or used regularly.'
          : `Off: when the disk is nearly full, the browser may clear ${PRODUCT_NAME}'s data without asking.`}{used}"
      wide
    >
      {#if !st.persisted}<Button onclick={keep}>Ask the browser</Button>{/if}
    </Row>
  {/if}
</Group>
