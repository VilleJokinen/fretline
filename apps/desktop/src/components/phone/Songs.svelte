<!-- All songs on a phone: the desktop's list and filters, with the search under the heading. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import AllSongs, { search } from '../home/AllSongs.svelte';
  import Lazy from '../Lazy.svelte';
  import { notices } from '../onDemand.ts';
  import AddButton from './AddButton.svelte';
  import PageTop from './PageTop.svelte';

  let { app }: { app: App } = $props();
</script>

<PageTop title="All songs"><AddButton {app} /></PageTop>
<Lazy when later load={notices} props={{ app }} />
<!-- Fewer words than on a wide screen, so that they fit in much larger text too. -->
<div class="find" {@attach (node) => void (node.querySelector('input')!.placeholder = 'Song or #tag')}>{@render search(app)}</div>
<AllSongs {app} />

<style>
  .find {
    margin: 0 0 12px;
  }
</style>
