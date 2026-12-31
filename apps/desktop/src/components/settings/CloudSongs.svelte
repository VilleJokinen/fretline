<!-- Settings → Backup → Backed-up songs: what the account has copies of, what is kept out, and what was deleted. -->
<script lang="ts">
  import { tick } from 'svelte';
  import { DELETED_KEEP_DAYS, type BackupRow, type CloudBackup } from '../../account/backup.svelte.ts';
  import { escapeCancels } from '../../platform/escape.ts';
  import Button from '../../ui/Button.svelte';
  import { date, size, songs } from './cloud.ts';
  import Group from './Group.svelte';

  let { cloud }: { cloud: CloudBackup } = $props();

  const FIRST = 20;
  let confirming = $state<string | null>(null);
  let showAll = $state(false);
  let showAllDeleted = $state(false);

  const rows = $derived(cloud.rows);
  const backed = $derived(rows?.backed ?? []);
  const running = $derived(cloud.on && cloud.available);
  const goneAfter = (deleted: number) => date(deleted + DELETED_KEEP_DAYS * 24 * 3600_000);

  /** Move the focus into a question that replaced the button that was pressed. */
  const focus = (el: HTMLElement) => el.focus();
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

{#snippet song(title: string, artist: string | null, sub: string)}
  <span class="text">
    <span>{title}{#if artist}<span class="dim">{` · ${artist}`}</span>{/if}</span>
    <span class="dim small">{sub}</span>
  </span>
{/snippet}
{#snippet restore(r: BackupRow)}
  <Button onclick={() => void cloud.restoreOne(r.id)} disabled={cloud.busy} aria-label="Restore {r.title}">Restore</Button>
{/snippet}

{#if cloud.error}<p class="warn" role="alert">{cloud.error}</p>{/if}
{#if cloud.notice}<p class="ok" role="status">{cloud.notice}</p>{/if}
{#if backed.length}
  <ul aria-label="Backed-up songs">
    {#each showAll ? backed : backed.slice(0, FIRST) as r (r.id)}
      <li
        use:escapeCancels={(): boolean | void => {
          if (confirming !== r.id) return false;
          void keep(document.activeElement?.closest('li') ?? null);
        }}
      >
        {#if confirming === r.id}
          <span class="text" role="group" aria-label="Delete {r.title}" tabindex="-1" use:focus>
            <span>Delete “{r.title}” from the backup?</span>
            <span class="dim small">
              {r.here
                ? `The song stays on this device${running ? ', and is not backed up from here again unless you ask' : ''}.`
                : 'It is not on this device.'}
              You can restore the copy for {DELETED_KEEP_DAYS} days. Another device that has the song and backup on backs it up again.
            </span>
          </span>
          <Button kind="danger" onclick={() => remove(r.id)}>Delete</Button>
          <Button data-moves kind="plain" onclick={(e) => void keep(e.currentTarget.closest('li'))}>Cancel</Button>
        {:else}
          {@render song(r.title, r.artist, `${size(r.bytes)} · backed up ${date(r.updated)} · ${r.here ? 'on this device' : 'not on this device'}`)}
          {@render restore(r)}
          <Button kind="danger" onclick={() => (confirming = r.id)} disabled={cloud.busy} aria-label="Delete {r.title} from the backup">Delete</Button>
        {/if}
      </li>
    {/each}
  </ul>
  {#if backed.length > FIRST && !showAll}
    <div class="acts"><Button onclick={() => (showAll = true)}>Show all {songs(backed.length)}</Button></div>
  {/if}
{:else}
  <p>No songs in the backup.</p>
{/if}

{#if rows?.out.length}
  <Group title="Kept out of the backup">
    <ul aria-label="Kept out of the backup">
      {#each rows.out as o (o.id)}
        <li>
          {@render song(o.title, null, `On this device only${o.deleted ? ` · the deleted copy is removed after ${goneAfter(o.deleted)}` : ''}`)}
          {#if running}
            <Button onclick={() => void cloud.includeAgain(o.id)} disabled={cloud.busy} aria-label="Back up again: {o.title}">Back up again</Button>
          {/if}
        </li>
      {/each}
    </ul>
  </Group>
{/if}

{#if rows?.deleted.length}
  <details>
    <summary>Deleted copies ({rows.deleted.length})</summary>
    <p>The server removes these {DELETED_KEEP_DAYS} days after they were deleted. Until then they count towards the space used.</p>
    <ul aria-label="Deleted copies">
      {#each showAllDeleted ? rows.deleted : rows.deleted.slice(0, FIRST) as r (r.id)}
        <li>
          {@render song(r.title, r.artist, `${size(r.bytes)} · deleted ${date(r.deleted!)} · removed after ${goneAfter(r.deleted!)}`)}
          {@render restore(r)}
        </li>
      {/each}
    </ul>
    {#if rows.deleted.length > FIRST && !showAllDeleted}
      <div class="acts"><Button onclick={() => (showAllDeleted = true)}>Show all {songs(rows.deleted.length)}</Button></div>
    {/if}
  </details>
{/if}

<style>
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 52px;
    padding: 6px 0;
    border-bottom: 1px solid var(--line);
  }
  .text {
    display: grid;
    flex: 1;
    min-width: 0;
    margin-right: 8px;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }
  .text:focus {
    outline: none;
  }
  .dim {
    color: var(--dim);
  }
  .small {
    font-size: 13.5px;
  }
  details {
    margin-top: 14px;
  }
  summary {
    width: fit-content;
    cursor: pointer;
  }
  @media (max-width: 699px) {
    li {
      flex-wrap: wrap;
    }
    .text {
      flex-basis: 100%;
    }
  }
</style>
