<!-- Who can edit a band's songs, its open invite links and what its recordings take. Only the owner can change who is in it. -->
<script lang="ts">
  import { tick, untrack } from 'svelte';
  import type { App } from '../../app.svelte.ts';
  import { escapeCancels } from '../../platform/escape.ts';
  import Avatar from '../../ui/Avatar.svelte';
  import Button from '../../ui/Button.svelte';
  import InviteLink from './InviteLink.svelte';
  import { counted } from './size.ts';

  let { app }: { app: App } = $props();
  const sh = $derived(app.shared);
  /** The focus goes to a question's "No" when it takes the place of the button that was pressed. */
  const focus = (el: HTMLElement) => void el.querySelector('button')?.focus();

  let asking = $state<{ id: string; what: 'remove' | 'owner' } | null>(null);
  let list = $state<HTMLElement>();
  /** "No": back to the button that asked. */
  async function no() {
    const was = asking;
    asking = null;
    await tick();
    list?.querySelector<HTMLElement>(`[data-asks="${was?.what} ${was?.id}"]`)?.focus();
  }
  let copied = $state('');
  function yes() {
    const now = asking;
    asking = null;
    if (now) void (now.what === 'remove' ? sh.removeMember(now.id) : sh.transfer(now.id));
  }
  const people = $derived(sh.targetPeople);
  const me = $derived(people.find((m) => m.id === sh.targetMe));
  const owner = $derived(me?.role === 'owner');
  const target = $derived(sh.about ?? sh.conn?.shared);
  const mayInvite = $derived(!!target && sh.mayInvite(target) && !(sh.readOnly && sh.targetOpen));
  const ROLES = { owner: 'Owner', editor: 'Can edit', viewer: 'Listens and plays' };
  const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

  $effect(() => {
    if (owner) untrack(() => void sh.loadInvites());
  });
  $effect(() => untrack(() => void sh.loadUsage()));
  const size = (n: number) => (n >= 1e9 ? `${Number((n / 1e9).toFixed(1))} GB` : `${Math.max(n > 0 ? 1 : 0, Math.round(n / 1e6))} MB`);
  const usage = $derived(sh.usage);
  const used = $derived(usage && usage.limit > 0 ? Math.min(1, usage.used / usage.limit) : 0);

  async function copy() {
    if (!sh.link) return;
    try {
      await navigator.clipboard.writeText(sh.link);
      copied = sh.link;
    } catch {
      app.notify('Couldn’t copy. Select the link and copy it by hand.');
    }
  }
</script>

{#if sh.readOnly && sh.targetOpen}
  <p>This band is read-only until its owner renews Bands. Everyone can still play and copy its songs.</p>
{/if}
{#if mayInvite}
  <div class="invite">
    {#if sh.link}
      <Button kind="main" onclick={() => void copy()}>{copied === sh.link ? 'Copied' : 'Copy link'}</Button>
      <InviteLink {app} link={sh.link} song={target?.title} />
    {:else}
      <Button busy={sh.busy} busyWord="Making a link" disabled={!app.online} onclick={() => target && void sh.newLink(target.id)}>New link</Button>
      <span class="dim">Lets up to 10 people in, for a week.</span>
    {/if}
  </div>
{/if}
{#if !app.online}<p class="err" role="alert">You’re offline. This is who was in the band the last time; changes need a connection.</p>{/if}
{#if sh.error}<p class="err" role="alert">{sh.error}</p>{/if}

{#if people.length}
  <h3>People</h3>
  <ul bind:this={list}>
    {#each people as m (m.id)}
      {@const away = sh.targetOpen && !sh.online.includes(m.id)}
      <li
        use:escapeCancels={() => {
          if (asking?.id !== m.id) return false;
          void no();
        }}
      >
        <span class:away><Avatar name={m.name || 'Bandmate'} color={m.color} said /></span>
        <span class="who">
          <span>{m.name || 'Bandmate'}{m.id === me?.id ? ' (you)' : ''}</span>
          <span class="dim">{ROLES[m.role]}</span>
        </span>
        {#if owner && m.id !== me?.id}
          {#if asking?.id === m.id}
            {@const what = asking.what}
            <span class="acts" {@attach focus}>
              <span class="ask">{what === 'remove' ? `Remove ${m.name}?` : `Make ${m.name} the owner?`}</span>
              <Button size="small" onclick={() => void no()}>No</Button>
              <Button size="small" kind="danger" onclick={yes}>Yes</Button>
            </span>
          {:else}
            <span class="acts">
              <Button size="small" kind="plain" data-asks="owner {m.id}" aria-label="Make {m.name} the owner" onclick={() => (asking = { id: m.id, what: 'owner' })}>Make owner</Button>
              <Button size="small" kind="danger" data-asks="remove {m.id}" aria-label="Remove {m.name}" onclick={() => (asking = { id: m.id, what: 'remove' })}>Remove</Button>
            </span>
          {/if}
        {/if}
      </li>
    {/each}
  </ul>
  {#if owner && people.length > 1}
    <p>
      Removing someone stops their access at once; their app keeps its last copy as a personal song. A new owner needs an account, and needs Bands for the band to keep
      editing.
    </p>
  {/if}
{/if}
{#if owner && sh.invites?.length}
  <h3>Open invite links</h3>
  <ul>
    {#each sh.invites as inv (inv.id)}
      <li>
        <span class="who">
          <span>{inv.role === 'viewer' ? 'Listen-only link' : 'Link'}</span>
          <span class="dim">{counted(inv.uses, 'use')} left · until {day(inv.expires)}</span>
        </span>
        <span class="acts"><Button size="small" kind="danger" onclick={() => void sh.revokeInvite(inv.id)}>Revoke</Button></span>
      </li>
    {/each}
  </ul>
{/if}
{#if usage}
  <div class="usage">
    <div class="line">
      <span>Recordings</span>
      <span class="dim">{size(usage.used)} of {size(usage.limit)}{usage.scope === 'band' ? ' for your band' : ''}</span>
    </div>
    <div class="bar" role="meter" aria-label="Recordings used" aria-valuemin="0" aria-valuemax={usage.limit} aria-valuenow={usage.used}>
      <span class:full={used >= 0.9} style:width="{used * 100}%"></span>
    </div>
    {#if used >= 0.9}
      <p>{used >= 1 ? 'Your band’s recordings are full.' : 'Your band is close to its limit for recordings.'} Delete old takes to make room for new ones.</p>
    {/if}
  </div>
{/if}

<style>
  .invite > :global(.part + .dim) {
    display: inline-block;
    margin: 6px 0 6px 10px;
  }
  p {
    margin: 8px 0 0;
    color: var(--dim);
    font-size: 13.5px;
  }
  p:first-child {
    margin: 0 0 12px;
  }
  .err {
    color: var(--danger);
  }
  .dim {
    color: var(--dim);
    font-size: 12.5px;
  }
  h3 {
    margin: 18px 0 4px;
    font-size: 15px;
    font-weight: 600;
  }
  h3:first-child {
    margin-top: 0;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 12px;
    min-height: 48px;
    padding: 4px 0;
  }
  li + li {
    border-top: 1px solid var(--line);
  }
  .away {
    opacity: 0.45;
  }
  .who {
    display: grid;
    flex: 1;
    min-width: 100px;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
  }
  .ask {
    margin-right: 4px;
    font-size: 13.5px;
  }
  .usage {
    margin-top: 18px;
  }
  .line {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    font-weight: 600;
  }
  .line .dim {
    font-weight: 500;
  }
  .bar {
    height: 6px;
    margin-top: 6px;
    overflow: hidden;
    border-radius: 3px;
    background: var(--key2);
  }
  .bar span {
    display: block;
    height: 100%;
    background: var(--ink);
  }
  .bar .full {
    background: var(--danger);
  }
</style>
