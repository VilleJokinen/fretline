<!-- Settings → Help: Report a problem (docs/30). Nothing is sent from here: the user reads the report,
     edits it if they like, and copies or mails it themselves. -->
<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { PACK } from '../player/soundfonts.ts';
  import { SUPPORT_EMAIL, SUPPORT_EMAIL_IS_PLACEHOLDER } from '../support/address.ts';
  import { APP_VERSION, collectReport, diagnosticsBackend, errorText, mailtoLink } from '../support/diagnostics.ts';
  import { inputReportLines } from '../support/inputReport.ts';
  import { registerSecret } from '../support/scrub.ts';

  let { app }: { app: App } = $props();

  const desktop = diagnosticsBackend();
  let description = $state('');
  let report = $state('');
  let busy = $state(false);
  let status = $state<{ text: string; bad?: boolean } | null>(null);
  const showPlaceholderNote = SUPPORT_EMAIL_IS_PLACEHOLDER && import.meta.env.DEV;

  async function prepare() {
    busy = true;
    status = null;
    try {
      registerSecret(app.account.email);
      const recording = app.rec ? inputReportLines(await app.rec.reportInfo()) : undefined;
      report = await collectReport(
        {
          latencyOffsetMs: app.settings.audio.latencyOffsetMs,
          inputChannel: String(app.settings.recording.channel),
          input: app.rec?.input ?? null,
          inputError: app.rec?.inputError ?? null,
          recording,
          soundPack: app.soundFontFiles.some((f) => f.name === PACK.file),
          signedIn: app.account.status === 'signedIn',
        },
        description,
      );
    } catch (e) {
      status = { text: `Couldn't build the report: ${errorText(e).split('\n')[0]}`, bad: true };
    } finally {
      busy = false;
    }
  }

  async function copy(): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(report);
      status = { text: 'Copied the report.' };
      return true;
    } catch {
      status = { text: "Couldn't copy. Select the report and press Ctrl+C.", bad: true };
      return false;
    }
  }

  async function email() {
    await copy();
    const url = mailtoLink(SUPPORT_EMAIL, report, description);
    try {
      if (desktop) await desktop.openMail(url);
      else location.href = url;
      status = { text: `Opened a mail to ${SUPPORT_EMAIL}. The report is also on your clipboard.` };
    } catch (e) {
      status = { text: `Couldn't open a mail program (${errorText(e).split('\n')[0]}). Paste the copied report into a mail to ${SUPPORT_EMAIL}.`, bad: true };
    }
  }

  async function revealLogs() {
    try {
      await desktop?.revealLogs();
    } catch (e) {
      status = { text: `Couldn't open the logs folder: ${errorText(e).split('\n')[0]}`, bad: true };
    }
  }
</script>

<h4>Report a problem</h4>
<p class="sub">
  Describe what happened, then press <strong>Prepare report</strong>. The report adds the app version, your system and audio setup, and recent
  errors, and your recording inputs with their formats and recent problems. Emails, sign-in tokens, your user name in file paths and names in Bluetooth device names are removed; songs and recordings are never included. Nothing is sent until
  you send it, and you can change anything in it first.
</p>
<label class="field">
  <span class="lbl">What happened?</span>
  <textarea bind:value={description} rows="3" placeholder="What you did, what you expected, what happened instead."></textarea>
</label>
<div class="actions">
  <button class="primary" onclick={prepare} disabled={busy}>{busy ? 'Preparing…' : report ? 'Prepare again' : 'Prepare report'}</button>
</div>

{#if report}
  <label class="field">
    <span class="lbl">The report: check it, and remove anything you'd rather not send</span>
    <textarea class="report" bind:value={report} rows="14" spellcheck="false"></textarea>
  </label>
  <div class="actions">
    <button onclick={copy}>Copy</button>
    <button onclick={email}>Email support</button>
  </div>
{/if}
{#if status}<p class={status.bad ? 'warn' : 'ok'} role="status">{status.text}</p>{/if}
{#if showPlaceholderNote}
  <p class="warn">Dev build: the support address is still the placeholder {SUPPORT_EMAIL} (src/support/address.ts).</p>
{/if}

<h4>Logs</h4>
{#if desktop}
  <div class="row">
    <span class="sub">Fretline keeps a log of errors and crashes on this computer, in the <code>logs</code> folder of its library folder.</span>
    <button onclick={revealLogs}>Open logs folder</button>
  </div>
{:else}
  <p class="sub">Errors are kept in this browser only, for this report.</p>
{/if}
<p class="sub">Fretline {APP_VERSION}</p>

<style>
  h4 {
    margin: 14px 0 0;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--text-dim);
  }
  h4:first-child {
    margin-top: 0;
  }
  .sub {
    margin: 0;
    font-size: 12px;
    color: var(--text-dim);
  }
  .warn {
    margin: 0;
    font-size: 12px;
    color: var(--danger);
  }
  .ok {
    margin: 0;
    font-size: 12px;
    color: var(--good);
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .lbl {
    font-size: 13px;
  }
  textarea {
    width: 100%;
    box-sizing: border-box;
    resize: vertical;
    padding: 7px 9px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    color: var(--text);
    font: inherit;
  }
  textarea.report {
    font-family: var(--mono);
    font-size: 11px;
    white-space: pre;
    overflow-wrap: normal;
  }
  .actions {
    display: flex;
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
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 16px;
    align-items: center;
    padding: 8px 0;
  }
  code {
    font-family: var(--mono);
    font-size: 11px;
  }
</style>
