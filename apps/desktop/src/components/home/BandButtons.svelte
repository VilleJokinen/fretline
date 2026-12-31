<!-- What a band's page has at its top: add a song, and invite. Only for who may, and while the band's server can be asked. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import type { Band } from '../../shared/shared.svelte.ts';
  import Button from '../../ui/Button.svelte';
  import Plus from '../../ui/icons/Plus.svelte';
  import UserPlus from '../../ui/icons/UserPlus.svelte';

  let { app, band, onadd }: { app: App; band: Band; onadd: () => void } = $props();

  const closed = $derived(!app.online || (app.shared.conn?.shared.room === band.room && (app.shared.readOnly || app.shared.state === 'offline')));
</script>

{#if app.shared.mayInvite(band)}
  <Button size="large" icon={Plus} disabled={closed} onclick={onadd}>Add a song</Button>
  <Button kind="main" size="large" icon={UserPlus} disabled={closed} onclick={() => void app.shared.invite(band.base.id)}>Invite</Button>
{/if}
