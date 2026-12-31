<!-- Settings → About and updates → Report a problem (docs/30). Nothing is sent from here: the user reads the report,
     edits it if they like, and copies or mails it themselves. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { PACK } from '../../player/soundfonts.ts';
  import { SUPPORT_EMAIL } from '../../support/address.ts';
  import { APP_VERSION, collectReport, diagnosticsBackend, errorText, mailtoLink } from '../../support/diagnostics.ts';
  import { inputReportLines } from '../../support/inputReport.ts';
  import { registerSecret } from '../../support/scrub.ts';
  import { copyText, mailText, type SendStatus } from '../../support/send.ts';
  import { PRODUCT_NAME } from '../../product.ts';
  import Button from '../../ui/Button.svelte';
  import Row from './Row.svelte';
  import { view } from './view.svelte.ts';

  let { app }: { app: App } = $props();

  const desktop = diagnosticsBackend();
  const draft = view.report;
  let busy = $state(false);
  let status = $state<SendStatus | null>(null);

  async function prepare() {
    busy = true;
    status = null;
    try {
      registerSecret(app.account.email);
      const recording = app.rec ? inputReportLines(await app.rec.reportInfo()) : undefined;
      draft.text = await collectReport(
        {
          latencyOffsetMs: app.settings.audio.latencyOffsetMs,
          inputChannel: String(app.settings.recording.channel),
          input: app.rec?.input ?? null,
          inputError: app.rec?.inputError ?? null,
          recording,
          soundPack: app.soundFontFiles.some((f) => f.name === PACK.file),
          signedIn: app.account.status === 'signedIn',
        },
        draft.happened,
      );
    } catch (e) {
      status = { text: `Couldn't build the report: ${errorText(e).split('\n')[0]}`, bad: true };
    } finally {
      busy = false;
    }
  }

  async function copy() {
    status = await copyText(draft.text, 'report');
  }

  async function email() {
    if (SUPPORT_EMAIL) status = await mailText(draft.text, 'report', mailtoLink(SUPPORT_EMAIL, draft.text, draft.happened));
  }

  async function revealLogs() {
    try {
      await desktop?.revealLogs();
    } catch (e) {
      status = { text: `Couldn't open the logs folder: ${errorText(e).split('\n')[0]}`, bad: true };
    }
  }
</script>

<p>
  Describe what happened, then press <strong>Prepare report</strong>. The report adds the app version, your system and audio setup, recent errors, and
  your recording inputs with their formats and recent problems. Emails, sign-in tokens, your user name in file paths and names in Bluetooth device names
  are removed; songs and recordings are never included. Nothing is sent until you send it, and you can change anything in it first.
</p>
<label class="field">
  <span class="lbl">What happened?</span>
  <textarea bind:value={draft.happened} rows="3" placeholder="What you did, what you expected, what happened instead."></textarea>
</label>
<div class="acts">
  <Button kind={draft.text ? 'quiet' : 'main'} onclick={prepare} {busy} busyWord="Preparing">{draft.text ? 'Prepare again' : 'Prepare report'}</Button>
</div>

{#if draft.text}
  <label class="field">
    <span class="lbl">The report: check it, and remove anything you'd rather not send</span>
    <textarea class="mono report" bind:value={draft.text} rows="11" spellcheck="false"></textarea>
  </label>
  <div class="acts">
    <Button kind="main" onclick={copy}>Copy</Button>
    {#if SUPPORT_EMAIL}<Button onclick={email}>Email support</Button>{/if}
  </div>
  {#if !SUPPORT_EMAIL}
    <p>Support by email isn't set up yet. Press Copy, and send the report to the person who gave you {PRODUCT_NAME}.</p>
  {/if}
{/if}
{#if status}<p class={status.bad ? 'warn' : 'ok'} role="status">{status.text}</p>{/if}

{#if desktop}
  <Row title="Logs" sub="{PRODUCT_NAME} keeps a log of errors and crashes on this computer, in the logs folder of its library folder." wide>
    <Button onclick={revealLogs}>Open logs folder</Button>
  </Row>
{:else}
  <p>Errors are kept in this browser only, for this report.</p>
{/if}
<p>{PRODUCT_NAME} {APP_VERSION}</p>

<style>
  .field {
    display: grid;
    gap: 5px;
    margin: 12px 0;
  }
  .lbl {
    font-weight: 600;
  }
  textarea {
    width: 100%;
    padding: 8px 11px;
    resize: vertical;
  }
  .mono {
    font-family: var(--mono);
    font-size: 12.5px;
  }
  .report {
    white-space: pre;
    overflow-wrap: normal;
  }
</style>
