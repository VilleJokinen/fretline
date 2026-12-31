<!-- Settings from inside a song: the same as its page, in a window over the song. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import Window from '../../ui/Window.svelte';
  import Settings from './Settings.svelte';

  let { app }: { app: App } = $props();
  const close = () => (app.settingsWindow = false);
</script>

<!-- What it shows goes when it closes, and with it the click and the open input. -->
<Window title="Settings" look="bare" class="settings-window" open={app.settingsWindow} width={980} onclose={close}>
  {#if app.settingsWindow}<Settings {app} onclose={close} />{/if}
</Window>

<style>
  :global(dialog.window.settings-window) {
    height: min(700px, calc(100dvh - 24px));
  }
  /* Small screens: the window is the screen. */
  @media (max-width: 699px), (max-height: 500px) {
    :global(dialog.window.settings-window) {
      width: 100vw;
      height: 100dvh;
      max-height: 100dvh;
      margin: 0;
      border-radius: 0;
    }
  }
</style>
