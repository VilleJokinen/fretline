<script lang="ts">
  // Settings → Account → Cloud backup: the switch (for this device), what to do with the copies when
  // turning it off, and the list of backed-up songs, which works without a plan and with the backup off.
  import { tick } from 'svelte';
  import { DELETED_KEEP_DAYS, type BackupRow, type CloudBackup } from '../account/backup.svelte.ts';
  import { escapeCancels } from '../platform/escape.ts';

  // `open`: Settings is showing. The dialog stays mounted when it is closed.
  let { cloud, open }: { cloud: CloudBackup; open: boolean } = $props();

  const FIRST = 20;
  let step = $state<'none' | 'ask' | 'delete'>('none');
  let confirming = $state<string | null>(null);
  let showAll = $state(false);
  let showAllDeleted = $state(false);
  let toggle = $state<HTMLInputElement>();

  $effect(() => {
    if (open) void cloud.refreshRows();
    else {
      step = 'none';
      confirming = null;
    }
  });

  const rows = $derived(cloud.rows);
  const backed = $derived(rows?.backed ?? []);
  const running = $derived(cloud.on && cloud.available);
  const songs = (n: number) => `${n} ${n === 1 ? 'song' : 'songs'}`;
  const copies = $derived(backed.length ? (backed.length === 1 ? 'the 1 copy' : `all ${backed.length} copies`) : 'the copies');
  const size = (n: number) =>
    n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`;
  const date = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const goneAfter = (deleted: number) => date(deleted + DELETED_KEEP_DAYS * 24 * 3600_000);

  /** Move the focus into a question that replaced the button that was pressed. */
  const focus = (el: HTMLElement) => el.focus();

  function flip(e: Event & { currentTarget: HTMLInputElement }) {
    const on = e.currentTarget.checked;
    // The switch moves when the choice is made, not when the question opens.
    e.currentTarget.checked = cloud.on;
    if (on) void cloud.turnOn();
    else if (rows && !backed.length) void cloud.turnOff(false);
    else step = 'ask';
  }

  function off(deleteCopies: boolean) {
    step = 'none';
    toggle?.focus();
    void cloud.turnOff(deleteCopies);
  }

  function dismiss() {
    step = 'none';
    toggle?.focus();
  }

  async function keep(row: HTMLElement | null) {
    confirming = null;
    await tick();
    row?.querySelector<HTMLElement>('[aria-label^="Delete "]')?.focus();
  }

  function remove(id: string) {
    confirming = null;
    void cloud.deleteOne(id);
  }
</script>

{#snippet song(r: BackupRow, sub: string)}
  <span class="text">
    <span class="lbl">{r.title}{#if r.artist}<span class="dim">{` · ${r.artist}`}</span>{/if}</span>
    <span class="sub">{sub}</span>
  </span>
{/snippet}

<h4>Cloud backup</h4>
{#if cloud.available}
  <label class="row">
    <span class="text">
      <span class="lbl">Back up my songs</span>
      <span class="sub">
        Keeps copies of your own songs in your account, so a new computer or a cleared browser gets them back. Examples, shared songs and
        recordings are not included. This switch is for this device only.
      </span>
    </span>
    <input
      bind:this={toggle}
      type="checkbox"
      role="switch"
      class="switch"
      checked={cloud.on}
      onchange={flip}
      disabled={cloud.busy && !cloud.on}
    />
  </label>
{:else if rows && (backed.length || rows.deleted.length)}
  <p class="sub">
    Backing up needs Bands, so nothing new is backed up now. The copies you have stay until you delete them, and can still be restored.
  </p>
{:else}
  <p class="sub">With Bands, your own songs are backed up to the server, so a new computer or a cleared browser gets them back.</p>
{/if}
{#if cloud.proOnly}
  <p class="sub">
    Cloud backup is not part of Pro: storing copies costs money every month, and Pro is paid once. You can still save your songs to files of
    your own.
  </p>
{/if}

{#if step === 'ask'}
  <div class="card" role="group" aria-label="Turn off cloud backup" tabindex="-1" use:focus use:escapeCancels={dismiss}>
    <p>
      <strong>Turn off cloud backup on this device?</strong> Songs you add, change or delete here won't reach the backup any more. What about the
      copies already on the server?
    </p>
    <div class="actions">
      <button class="primary" onclick={() => off(false)}>Turn off, keep copies</button>
      <button onclick={() => (step = 'delete')}>Turn off and delete copies…</button>
      <button onclick={() => (step = 'none')}>Cancel</button>
    </div>
  </div>
{:else if step === 'delete'}
  <div class="card" role="group" aria-label="Delete all copies" tabindex="-1" use:focus use:escapeCancels={dismiss}>
    <p>
      <strong>Delete {copies} from the backup?</strong> That includes copies from your other devices. Songs on this device stay, and the backup
      is off here from now on.
    </p>
    <p class="sub">
      The server keeps deleted copies for {DELETED_KEEP_DAYS} days, so you can still restore them here, and then removes them. Another device with
      backup on backs its songs up again: turn it off there first.
    </p>
    <div class="actions">
      <button class="danger" onclick={() => off(true)}>Delete {copies}</button>
      <button onclick={() => (step = 'none')}>Cancel</button>
    </div>
  </div>
{/if}

{#if cloud.available || cloud.lastBackup || backed.length}
  <p class="sub">
    {cloud.lastBackup
      ? `Last backup from this device: ${new Date(cloud.lastBackup).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`
      : 'Not backed up from this device yet'}{cloud.quota ? ` · ${size(cloud.used)} of ${size(cloud.quota)} used` : ''}
  </p>
  <div class="actions">
    {#if running}
      <button onclick={() => void cloud.backupNow()} disabled={cloud.busy}>Back up now</button>
    {/if}
    <button onclick={() => void cloud.restore()} disabled={cloud.busy || !backed.length}>Restore all</button>
    {#if !running && backed.length && step === 'none'}
      <button onclick={() => (step = 'delete')} disabled={cloud.busy}>Delete all copies…</button>
    {/if}
  </div>
{/if}
{#if running && cloud.waitUntil}
  <p class="sub" role="status">
    The server limits how fast songs are uploaded. The rest is backed up after
    {new Date(cloud.waitUntil).toLocaleTimeString(undefined, { timeStyle: 'short' })}.
  </p>
{/if}
{#if cloud.error}<p class="warn" role="alert">{cloud.error}</p>{/if}
{#if cloud.notice}<p class="ok" role="status">{cloud.notice}</p>{/if}

{#if !rows && !cloud.busy && cloud.available}
  <p class="sub">
    The list of backed-up songs could not be loaded. <button class="link" onclick={() => void cloud.refreshRows()}>Try again</button>
  </p>
{/if}
{#if rows && (cloud.available || backed.length)}
  <h5 id="backed-up-songs">Backed-up songs{backed.length ? ` (${backed.length})` : ''}</h5>
  {#if backed.length}
    <ul aria-labelledby="backed-up-songs">
      {#each showAll ? backed : backed.slice(0, FIRST) as r (r.id)}
        <li
          class="row"
          use:escapeCancels={(): boolean | void => {
            if (confirming !== r.id) return false;
            void keep(document.activeElement?.closest('li') ?? null);
          }}
        >
          {#if confirming === r.id}
            <span class="text" role="group" aria-label="Delete {r.title}" tabindex="-1" use:focus>
              <span class="lbl">Delete “{r.title}” from the backup?</span>
              <span class="sub">
                {r.here
                  ? `The song stays on this device${running ? ', and is not backed up from here again unless you ask' : ''}.`
                  : 'It is not on this device.'}
                You can restore the copy for {DELETED_KEEP_DAYS} days. Another device that has the song and backup on backs it up again.
              </span>
            </span>
            <span class="actions">
              <button class="danger" onclick={() => remove(r.id)}>Delete</button>
              <button onclick={() => (confirming = null)}>Cancel</button>
            </span>
          {:else}
            {@render song(r, `${size(r.bytes)} · backed up ${date(r.updated)} · ${r.here ? 'on this device' : 'not on this device'}`)}
            <span class="actions">
              <button onclick={() => void cloud.restoreOne(r.id)} disabled={cloud.busy} aria-label="Restore {r.title}">Restore</button>
              <button onclick={() => (confirming = r.id)} disabled={cloud.busy} aria-label="Delete {r.title} from the backup">Delete</button>
            </span>
          {/if}
        </li>
      {/each}
    </ul>
    {#if backed.length > FIRST && !showAll}
      <div><button onclick={() => (showAll = true)}>Show all {songs(backed.length)}</button></div>
    {/if}
  {:else}
    <p class="sub">No songs in the backup.</p>
  {/if}
{/if}

{#if rows?.out.length}
  <h5 id="kept-out-songs">Kept out of the backup</h5>
  <ul aria-labelledby="kept-out-songs">
    {#each rows.out as o (o.id)}
      <li class="row">
        <span class="text">
          <span class="lbl">{o.title}</span>
          <span class="sub">On this device only{o.deleted ? ` · the deleted copy is removed after ${goneAfter(o.deleted)}` : ''}</span>
        </span>
        {#if running}
          <span class="actions">
            <button onclick={() => void cloud.includeAgain(o.id)} disabled={cloud.busy} aria-label="Back up again: {o.title}">Back up again</button>
          </span>
        {/if}
      </li>
    {/each}
  </ul>
{/if}

{#if rows?.deleted.length}
  <details>
    <summary>Deleted copies ({rows.deleted.length})</summary>
    <p class="sub">The server removes these {DELETED_KEEP_DAYS} days after they were deleted. Until then they count towards the space used.</p>
    <ul aria-label="Deleted copies">
      {#each showAllDeleted ? rows.deleted : rows.deleted.slice(0, FIRST) as r (r.id)}
        <li class="row">
          {@render song(r, `${size(r.bytes)} · deleted ${date(r.deleted!)} · removed after ${goneAfter(r.deleted!)}`)}
          <span class="actions">
            <button onclick={() => void cloud.restoreOne(r.id)} disabled={cloud.busy} aria-label="Restore {r.title}">Restore</button>
          </span>
        </li>
      {/each}
    </ul>
    {#if rows.deleted.length > FIRST && !showAllDeleted}
      <div><button onclick={() => (showAllDeleted = true)}>Show all {songs(rows.deleted.length)}</button></div>
    {/if}
  </details>
{/if}

<style>
  h4,
  h5 {
    margin: 14px 0 0;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--text-dim);
  }
  h5 {
    margin-top: 8px;
    font-size: 12px;
    letter-spacing: 0;
    text-transform: none;
  }
  p {
    margin: 0;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 16px;
    align-items: center;
    padding: 8px 0;
    border-bottom: 1px solid var(--border);
  }
  .text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .lbl {
    overflow-wrap: anywhere;
  }
  .text:focus,
  .card:focus {
    outline: none;
  }
  .sub {
    font-size: 12px;
    color: var(--text-dim);
  }
  .dim {
    color: var(--text-dim);
  }
  .warn {
    font-size: 12px;
    color: var(--danger);
  }
  .ok {
    font-size: 12px;
    color: var(--good);
  }
  .card {
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 10px 12px;
    background: var(--surface2);
    display: flex;
    flex-direction: column;
    gap: 8px;
    font-size: 13px;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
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
  .danger {
    color: var(--danger);
    border-color: var(--danger);
  }
  .link {
    padding: 0;
    border: none;
    background: none;
    color: var(--accent);
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }
  summary {
    cursor: pointer;
    font-size: 12px;
    color: var(--text-dim);
  }
  .switch {
    appearance: none;
    position: relative;
    width: 34px;
    height: 20px;
    margin: 0;
    border-radius: 10px;
    border: 1px solid var(--control-border);
    background: var(--surface2);
    cursor: pointer;
  }
  .switch::after {
    content: '';
    position: absolute;
    top: 3px;
    left: 3px;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--text-dim);
    transition: left 0.12s;
  }
  .switch:checked {
    background: var(--accent);
    border-color: var(--accent);
  }
  .switch:checked::after {
    left: 17px;
    background: var(--accent-text);
  }
  @media (max-width: 699px) {
    li.row {
      grid-template-columns: minmax(0, 1fr);
      gap: 6px;
    }
  }
</style>
