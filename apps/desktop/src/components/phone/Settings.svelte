<!-- Settings on a phone: the desktop's sections, with Help beside the heading. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { menuButton } from '../../menus/contextMenu.svelte.ts';
  import Button from '../../ui/Button.svelte';
  import Question from '../../ui/icons/Question.svelte';
  import Lazy from '../Lazy.svelte';
  import { notices, settingsPage } from '../onDemand.ts';
  import PageTop from './PageTop.svelte';

  let { app }: { app: App } = $props();
</script>

<PageTop title="Settings"><Button kind="plain" icon={Question} {@attach menuButton(app.contextMenu, 'Help', (m) => m.helpMenu(app))}>Help</Button></PageTop>
<Lazy when later load={notices} props={{ app }} />
<div class="sections"><Lazy when undo={() => (app.settingsOpen = false)} load={settingsPage} props={{ app }} /></div>

<style>
  /* The strip of sections stays at the top while the rest scrolls, on what is behind it. */
  .sections :global(.settings.page > nav) {
    margin: 0 -16px;
    padding: 0 16px 8px;
    background: var(--frame);
  }
</style>
