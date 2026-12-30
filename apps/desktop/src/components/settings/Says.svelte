<!-- What the account's server answered: what went wrong, or what was done. -->
<script lang="ts">
  import type { Account } from '../../account/account.svelte.ts';

  let { account }: { account: Account } = $props();
</script>

{#if account.error}<p class="warn" role="alert">{account.error}</p>{/if}
{#if account.notice}<p class="ok" role="status">{account.notice}</p>{/if}
