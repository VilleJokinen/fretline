<!--
  Settings → Backup → Cloud backup: the switch (for this device), what to do with the copies when turning it off, and the way
  to the list of them (CloudSongs.svelte). The copies there are can be restored and deleted without a plan and with the
  backup off.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import { DELETED_KEEP_DAYS } from '../../account/backup.svelte.ts';
  import type { App } from '../../app.svelte.ts';
  import { escapeCancels } from '../../platform/escape.ts';
  import Button from '../../ui/Button.svelte';
  import Switch from '../../ui/Switch.svelte';
  import { size, songs } from './cloud.ts';
  import Group from './Group.svelte';
  import PartButton from './PartButton.svelte';
  import Row from './Row.svelte';
  import { view } from './view.svelte.ts';

  /** `asking`: a question is open here, and the rest of the section can wait. */
  let { app, asking = $bindable(false) }: { app: App; asking?: boolean } = $props();
  const cloud = $derived(app.cloudBackup);
  const signedIn = $derived(app.account.status === 'signedIn');

  let step = $state<'none' | 'ask' | 'delete'>('none');
  $effect.pre(() => void (asking = step !== 'none'));
  let line = $state<HTMLElement>();
  const toggle = () => line?.querySelector('input')?.focus();

  $effect(() => void cloud.refreshRows());

  const rows = $derived(cloud.rows);
  const backed = $derived(rows?.backed ?? []);
  const running = $derived(cloud.on && cloud.available);
  const others = $derived((rows?.deleted.length ?? 0) + (rows?.out.length ?? 0));
  const copies = $derived(backed.length ? (backed.length === 1 ? 'the 1 copy' : `all ${backed.length} copies`) : 'the copies');

  /** Move the focus into a question that replaced the button that was pressed. */
  const focus = (el: HTMLElement) => el.focus();

  function flip(on: boolean) {
    if (on) void cloud.turnOn();
    else if (rows && !backed.length) void cloud.turnOff(false);
    else step = 'ask';
  }
  function off(deleteCopies: boolean) {
    step = 'none';
    toggle();
    void cloud.turnOff(deleteCopies);
  }
  async function dismiss() {
    step = 'none';
    await tick();
    // Without a plan there is no switch: back to the button that asked.
    if (line) toggle();
    else document.querySelector<HTMLElement>('[data-delete-all]')?.focus();
  }
</script>

<Group title="Cloud backup">
  {#if cloud.available}
    <div class="switch line" bind:this={line}>
      <!-- The switch moves when the choice is made, not when the question opens. -->
      <Switch bind:checked={() => cloud.on, flip} disabled={cloud.busy && !cloud.on} aria-label="Back up my songs" aria-describedby="cloud-what">
        Back up my songs
        <small id="cloud-what">
          Copies of your own songs in your account, so a new computer or a cleared browser gets them back. Not the demos, shared songs or recordings.
          For this device only.
        </small>
      </Switch>
    </div>
  {:else}
    {#if (rows && (backed.length || rows.deleted.length)) || (signedIn && app.account.bandsUntil !== null)}
      <p>Backing up needs Bands, so nothing new is backed up now. The copies you have stay until you delete them, and can still be restored.</p>
    {:else}
      <p>With Bands, your own songs are backed up to the server, so a new computer or a cleared browser gets them back.</p>
    {/if}
    {#if cloud.proOnly}
      <p>
        Cloud backup is not part of Pro: storing copies costs money every month, and Pro is paid once. You can still save your songs to files of your
        own.
      </p>
    {/if}
    {#if signedIn || app.account.hasServer}
      <div class="acts"><Button onclick={() => view.go('account')}>{signedIn ? 'See Bands' : 'Sign in'}</Button></div>
    {/if}
  {/if}

  {#if step === 'ask'}
    <div class="ask" role="group" aria-label="Turn off cloud backup" tabindex="-1" use:focus use:escapeCancels={() => void dismiss()}>
      <p>
        <strong>Turn off cloud backup on this device?</strong> Songs you add, change or delete here won't reach the backup any more. What about the copies
        already on the server?
      </p>
      <div class="acts">
        <Button kind="main" onclick={() => off(false)}>Turn off, keep copies</Button>
        <Button kind="danger" onclick={() => (step = 'delete')}>Turn off and delete copies</Button>
        <Button data-moves kind="plain" onclick={() => void dismiss()}>Cancel</Button>
      </div>
    </div>
  {:else if step === 'delete'}
    <div class="ask" role="group" aria-label="Delete all copies" tabindex="-1" use:focus use:escapeCancels={() => void dismiss()}>
      <p>
        <strong>Delete {copies} from the backup?</strong> That includes copies from your other devices. Songs on this device stay, and the backup is off here
        from now on.
      </p>
      <p>
        The server keeps deleted copies for {DELETED_KEEP_DAYS} days, so you can still restore them here, and then removes them. Another device with backup
        on backs its songs up again: turn it off there first.
      </p>
      <div class="acts">
        <Button kind="danger" onclick={() => off(true)}>Delete {copies}</Button>
        <Button data-moves kind="plain" onclick={() => void dismiss()}>Cancel</Button>
      </div>
    </div>
  {/if}

  {#if step === 'none' && (cloud.available || cloud.lastBackup || backed.length || others)}
    <Row
      title={backed.length ? `${songs(backed.length)} backed up` : 'Backed-up songs'}
      sub="{cloud.lastBackup
        ? `Last backup from this device: ${new Date(cloud.lastBackup).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`
        : 'Not backed up from this device yet'}{cloud.quota ? ` · ${size(cloud.used)} of ${size(cloud.quota)} used` : ''}"
      wide
    >
      {#if running}
        <Button onclick={() => void cloud.backupNow()} disabled={cloud.busy}>Back up now</Button>
      {:else if backed.length}
        <Button kind="danger" data-delete-all onclick={() => (step = 'delete')} disabled={cloud.busy}>Delete all copies</Button>
      {/if}
      <Button onclick={() => void cloud.restore()} disabled={cloud.busy || !backed.length}>Restore all</Button>
      {#if rows && (backed.length || others)}<PartButton part="backup/songs">Show the list</PartButton>{/if}
    </Row>
  {/if}
  {#if running && cloud.waitUntil}
    <p role="status">
      The server limits how fast songs are uploaded. The rest is backed up after
      {new Date(cloud.waitUntil).toLocaleTimeString(undefined, { timeStyle: 'short' })}.
    </p>
  {/if}
  {#if cloud.error}<p class="warn" role="alert">{cloud.error}</p>{/if}
  {#if cloud.notice}<p class="ok" role="status">{cloud.notice}</p>{/if}
  {#if !rows && !cloud.busy && cloud.available}
    <p>The list of backed-up songs could not be loaded. <button class="link" onclick={() => void cloud.refreshRows()}>Try again</button></p>
  {/if}
</Group>

<style>
  .switch {
    padding: 7px 0;
    border-bottom: 1px solid var(--line);
    line-height: 1.35;
  }
  small {
    display: block;
    color: var(--dim);
    font-size: 13.5px;
  }
  .ask {
    margin: 10px 0;
    padding: 6px 16px;
    border-radius: 12px;
    background: var(--key);
  }
  .ask:focus {
    outline: none;
  }
  .ask p {
    color: var(--ink);
  }
</style>
