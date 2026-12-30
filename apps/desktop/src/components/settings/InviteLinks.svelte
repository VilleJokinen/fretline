<!-- Settings → Bands → Open invite links: of each band the user owns, with Revoke. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import type { OpenInvite } from '../../shared/client.ts';
  import type { Band } from '../../shared/shared.svelte.ts';
  import Button from '../../ui/Button.svelte';
  import Group from './Group.svelte';
  import Row from './Row.svelte';

  let { app }: { app: App } = $props();
  const owned = $derived(app.shared.rooms.filter((b) => b.own));
  let links = $state.raw<Record<string, OpenInvite[] | string>>({});
  const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

  async function ask(b: Band, revoke?: string) {
    let got: OpenInvite[] | string;
    try {
      got = await app.shared.linksOf(b.base, revoke);
    } catch (e) {
      got = e instanceof Error ? e.message : String(e);
    }
    links = { ...links, [b.room]: got };
  }
  $effect(() => {
    for (const b of owned) if (!(b.room in links)) void ask(b);
  });
</script>

{#each owned as b (b.room)}
  {@const open = links[b.room]}
  <Group title={b.name}>
    {#if open === undefined}
      <p>Asking the server</p>
    {:else if typeof open === 'string'}
      <p class="warn" role="alert">{open}</p>
      <div class="acts"><Button onclick={() => void ask(b)}>Try again</Button></div>
    {:else}
      {#each open as l (l.id)}
        <Row title={l.role === 'viewer' ? 'Listen-only link' : 'Link'} sub="{l.uses} {l.uses === 1 ? 'use' : 'uses'} left · until {day(l.expires)}">
          <Button kind="danger" onclick={() => void ask(b, l.id)}>Revoke</Button>
        </Row>
      {:else}
        <p>No open links. A new one is on the band’s page, under Invite.</p>
      {/each}
    {/if}
  </Group>
{:else}
  <p>You don’t own a band. Its owner has the links.</p>
{/each}
