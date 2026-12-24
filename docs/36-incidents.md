# 36 — Incidents and personal data breaches

What to do when something goes wrong with the sync server (`apps/sync`) or the data on it. Written for one person, under stress. Commands live in the [server README](../apps/sync/README.md); this page says which ones, in which order.

**This is not legal advice.** The breach part follows the GDPR and the Finnish Data Protection Ombudsman's instructions as read on 2026-12-22. When a decision is unclear, ask the Ombudsman's office or a lawyer, but don't let that use up the 72 hours.

This page is public. Never write real incidents, names, addresses or account ids here: the filled-in templates and the breach log are kept privately (`<private folder>`).

## First, whatever it is

1. **Write down the time and what you saw.** The 72 hours of a data breach count from when you know of it, and the logs are kept for at most 7 days.
2. **Pick the case below.** Two at once: the one that leaks or destroys data goes first.
3. **Stop the damage before looking for the cause.** Rolling back takes seconds. If data is leaking and you don't know how, [take the server offline](../apps/sync/README.md#taking-the-server-offline-on-purpose). Being offline is safe: everyone's songs keep working on their own devices.
4. **Don't delete anything**: no logs, no database, no Worker. Export first.
5. **Ask one question every time: did personal data leak, change or vanish?** If yes or maybe, also follow [Personal data breach](#personal-data-breach).
6. Tell users when it affects them, with the [templates](#templates). Short and true beats complete.

| What you see                                                        | Go to                                         |
| ------------------------------------------------------------------- | --------------------------------------------- |
| Uptime alert, shared songs offline for everyone                     | [Server down](#server-down)                   |
| Errors started right after a deploy                                 | [Bad deploy](#bad-deploy)                     |
| Songs, takes or accounts missing                                    | [Data loss](#data-loss)                       |
| A key or token ended up somewhere it shouldn't                      | [Leaked secret](#leaked-secret)               |
| "Someone is in my account"                                          | [Account takeover](#account-takeover)         |
| Data visible to the wrong person, or a stranger mails you your data | [Personal data breach](#personal-data-breach) |
| A mail with the subject "Content report"                            | [Content report](#content-report)             |
| "I paid but don't have Pro"                                         | [Payment webhook](#payment-webhook-failing)   |
| Errors 1027 or 429, a cost alert, "recordings are full"             | [Hosting limits](#hosting-limits)             |

### Prepare now

- [ ] Uptime monitor on `/api/health`, mailing you ([Health](../apps/sync/README.md#health)).
- [ ] All tokens in a password manager, with its recovery kit on paper. Two-factor sign-in with saved recovery codes on: Cloudflare, GitHub, the domain registrar, Resend, Polar, the mailbox.
- [ ] A place users can read when the server is down (`<status page>`), not hosted on the same Cloudflare account.
- [ ] A private breach log ([row template](#breach-log-row)) and a private copy of these templates.
- [ ] The [restore drill](../apps/sync/README.md#restore-runbook) done once, and the [backup check](../apps/sync/README.md#checking-backups) in the calendar every month.
- [ ] The Ombudsman's [notification form](https://turvaviesti.om.fi/ilmoitus-tietoturvaloukkauksesta) opened once, to see what it asks.

## Server down

**Notice:** the uptime monitor, `503` or nothing from `/api/health`, users saying shared songs are offline.

**First 15 minutes**

1. `curl.exe -i https://<server>/api/health`. `"db":"fail"`: the accounts database. No answer: the Worker or Cloudflare.
2. Look at [cloudflarestatus.com](https://www.cloudflarestatus.com). If it is theirs, post the [status message](#status-message) and wait: don't deploy, don't move data.
3. Did you deploy or change a secret today? → [Bad deploy](#bad-deploy).
4. Error page 1027, or errors that began at a steady time of day? → [Hosting limits](#hosting-limits).
5. Dashboard → Worker → [Logs](../apps/sync/README.md#what-to-watch-in-the-dashboard), status 500 and up.

**Fix**

- Accounts and rooms answer 503 but health is fine: a secret is missing. `bun run setup production` names it.
- Only sign-in fails: check [resend-status.com](https://resend-status.com) and Resend → Logs; then [Hosting limits](#hosting-limits), sign-in mail.
- The domain doesn't resolve: check the registrar (expired?) and the DNS. The `workers.dev` address still works if it is enabled.
- Database damaged: [Data loss](#data-loss).

**Check:** `/api/health` says `"db":"ok"`, then the [smoke test](../apps/sync/README.md#run-it-locally).

**Tell users:** over 30 minutes, or if anyone asks. Say that songs still play and edit on their own device, and that edits to shared songs are sent when it is back. A long outage that keeps people from their data is itself a breach to log, and rarely one to notify.

## Bad deploy

**Notice:** errors jump in Metrics, the smoke test fails, the app can't join or edit after a deploy.

**First 15 minutes**

1. [Roll back the code](../apps/sync/README.md#rollback). Don't debug in production.
2. Run the smoke test.
3. Did the bad version write wrong data, delete anything, or show data to the wrong people? Look in the logs from the time of the deploy. → [Data loss](#data-loss), [Personal data breach](#personal-data-breach).

**Fix:** repeat it on staging, fix, smoke test there, deploy. Migrations are never rolled back; add a new one. If you rolled back past a secret rotation, [put the new secret again](../apps/sync/README.md#rotating-secrets). If the live protocol changed, apps already updated may not talk to the old server: then fixing forward is faster.

**Check:** smoke test, and an hour of Metrics with errors near zero.

**Tell users:** only if they lost something or were locked out for over 30 minutes.

## Data loss

**Notice:** a user misses a song, a room is empty, the number of objects in R2 drops, the nightly backup is missing.

**First 15 minutes**

1. Write down **when it was last right**. Recovery windows: rooms 30 days; accounts 30 days (7 on Workers Free); snapshots and dumps 35 days.
2. Stop whatever is deleting: roll back, or take the server offline.
3. **Copy the present state before restoring anything**: `room-backup.ts export` for a room, `d1 export` for the accounts ([Checking backups](../apps/sync/README.md#checking-backups)).
4. Ask the user not to clear or reinstall the app: the copy on their device may be the best one.

**Fix:** the [Restore runbook](../apps/sync/README.md#restore-runbook), smallest step first.

| Lost                             | Use                                                                                                                           |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Edits or songs in one room       | Step 1, rewind the room                                                                                                       |
| A deleted room                   | Step 2, restore its snapshot                                                                                                  |
| Accounts or purchases            | Step 3. It undoes everything since, purchases too: redeliver those in Polar, and delete again the accounts deleted in between |
| Everything                       | Step 4                                                                                                                        |
| A take's audio or a cloud backup | No copy on the server. Ask whoever recorded it: the original is usually still in their app                                    |

**Check:** open the room and compare with what the user expects; smoke test; `upkeep` for a fresh snapshot.

**Tell users:** everyone who lost something, even after a full restore, with the time range that is gone. Lost personal data is a data breach also when nobody else saw it.

## Leaked secret

**Notice:** GitHub or a provider mails you, you pasted it somewhere, a laptop is lost, or there is use you can't explain (admin lines in the logs, mail you didn't send).

**First 15 minutes**

1. **Replace it now**, before finding out how it leaked: [Rotating secrets](../apps/sync/README.md#rotating-secrets). Deleting the commit or message is not enough.
2. More than one could be out (a lost laptop, the password manager): start with the Cloudflare login, then in the order of the table.
3. Save the logs since the leak: they are kept for at most 7 days ([Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/)).
4. Work out what it could reach, from the table.

| Secret                                                                      | Whoever has it can                                                                                                                       | Replace                                                                                                                                                                                                              | Then look for                                                                                                                                                             |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cloudflare login or API token                                               | Everything: read, change and delete all data and every secret                                                                            | Change the password, end other sessions, delete API tokens (My Profile → API Tokens), then rotate all four secrets below                                                                                             | Audit log: new tokens, members, deploys. **Treat as a breach of all data**                                                                                                |
| `ADMIN_TOKEN`                                                               | Read any account and room whose email or id they know, grant or remove plans, sign out or delete accounts, remove songs, restore rooms   | README                                                                                                                                                                                                               | Log lines `admin …` you didn't cause, requests to `/admin/`. **Treat as a breach** unless the logs show no use                                                            |
| `RESEND_API_KEY`                                                            | Send mail in our name, use up the daily mail                                                                                             | README. Delete the old key at once: a short stop in sign-in mail is fine                                                                                                                                             | Resend → Logs: mail you didn't send. If any went out, warn its recipients about phishing                                                                                  |
| `POLAR_WEBHOOK_SECRET`                                                      | Forge purchases: give or take away Pro and Bands. No personal data to read                                                               | README                                                                                                                                                                                                               | Purchases on the server that Polar doesn't know: `lookup` the accounts and compare. `revoke` ends all of an account's purchases of that plan, so `grant` a real one again |
| `ENTITLEMENT_KEY`                                                           | Make certificates that unlock Pro in the app, offline. No access to accounts, rooms or data: the server checks its own database          | README, the leaked-key path. It needs an app release                                                                                                                                                                 | Nothing on the server                                                                                                                                                     |
| `TAURI_SIGNING_PRIVATE_KEY` (and its password)                              | Sign a false app update. It reaches users only through the release files, so the GitHub login or the download bucket has to be taken too | Make a new pair ([12](12-dev-setup.md#updates)). Ship **one** release with the new public key in `tauri.conf.json`, signed with the old key: installed apps only accept that. Later ones are signed with the new key | Release files you didn't build                                                                                                                                            |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` (release mirror, GitHub Actions) | Replace downloads in that bucket, if one is set up                                                                                       | Cloudflare → R2 → Manage API Tokens: delete, make a new one for that bucket only, update the GitHub secrets                                                                                                          | Compare the files with `SHA256SUMS` of the GitHub release                                                                                                                 |
| GitHub login or token                                                       | Change the code and the releases, use the Actions secrets                                                                                | Change the password, end sessions, revoke tokens and keys, then replace the Actions secrets                                                                                                                          | Security log, new deploy keys, workflow changes, release files                                                                                                            |
| Polar login or token                                                        | See customers and orders, refund, change the webhook                                                                                     | Change the password, revoke tokens, rotate the webhook secret                                                                                                                                                        | Polar has the payment data: tell them the same day                                                                                                                        |
| Mailbox or domain registrar login                                           | Read support mail, take over sign-in to the other services                                                                               | First of all, before the others                                                                                                                                                                                      | Forwarding rules, DNS changes                                                                                                                                             |
| One user's sign-in or room key                                              | That account or room                                                                                                                     | [Account takeover](#account-takeover)                                                                                                                                                                                |                                                                                                                                                                           |

**Check:** the old value no longer works (the old `ADMIN_TOKEN` gets 404), the new one does, smoke test passes. Note how it leaked and close that way.

**Tell users:** if data was read or could have been, as for a [breach](#personal-data-breach). For a leaked signing key with a false update out: at once, everywhere, with "don't update until we say so".

## Account takeover

**Notice:** a user reports a device or edits they don't recognise, a sign-in code they didn't ask for, or purchases gone. A code alone is no takeover: someone typed their address, and the code is useless without the mailbox.

**First 15 minutes**

1. Answer from the support mailbox. **Don't act on the mail alone:** whoever writes may be the attacker. Ask for something only the owner knows (the date or order number of a Polar receipt). Never send account data to a new address without that.
2. Sign-in needs their mailbox, so **the mailbox is probably taken too**. They secure it first: new password, two-factor, forwarding rules.
3. They press **Settings → Account → Sign out everywhere**. If they can't sign in, `signout` does the same for them: [Signing an account out for someone](../apps/sync/README.md#signing-an-account-out-for-someone).

**Fix**

- `lookup` shows devices, purchases and rooms ([support tools](../apps/sync/README.md#admin-support-tools)).
- Songs damaged: rewind the room (tell the band first: it undoes everyone's edits since).
- Room keys of others may be stolen too: [sign everyone out of the room](../apps/sync/README.md#signing-everyone-out-of-a-room) (`signout-room`), after the account is signed out.
- The mailbox is lost for good: change the address, in the notes of the same README section, once you are sure who is asking.

**Check:** `lookup` lists only devices the user knows.

**Tell users:** the owner, and bandmates if their recordings, notes or names were seen. A stranger in one account is a personal data breach: log it and judge it. Several accounts in a short time means the fault is probably ours: treat it as [a breach](#personal-data-breach) of everyone.

## Personal data breach

Any security failure that leads to personal data being **lost, destroyed, changed, or seen by someone who shouldn't**, by accident or on purpose ([GDPR art. 4(12)](https://eur-lex.europa.eu/eli/reg/2016/679/oj)). Mailing an export to the wrong person counts.

### The clock

- It starts when you are **reasonably certain** that personal data was compromised, not when you know everything. A short check first is allowed; putting it off is not ([EDPB Guidelines 9/2022](https://www.edpb.europa.eu/our-work-tools/our-documents/guidelines/guidelines-92022-personal-data-breach-notification-under_en), paragraphs 31–34).
- Notify the Ombudsman **without undue delay, at most 72 hours** later where feasible. Count straight through weekends and holidays.
- Not everything known yet? Send a preliminary notice in time and complete it later. After 72 hours, still send it, with the reason for the delay ([art. 33](https://eur-lex.europa.eu/eli/reg/2016/679/oj)).

### First 15 minutes

1. Write down now: the time, how you found out, what you know. This is the first [log row](#breach-log-row).
2. Stop it: roll back, rotate, or [go offline](../apps/sync/README.md#taking-the-server-offline-on-purpose).
3. Save evidence: the logs of the period, exports, screenshots. The Ombudsman expects log data to be kept with the documentation.
4. Set an alarm for 48 hours after the start: the notice leaves by then, finished or not.

### Judge the risk

For the **people**, not for us. Look at: what kind of breach, how sensitive the data is, how easily someone is identified from it, how bad the consequences are, how many people, and whether children are among them. That it was long ago doesn't lower the risk.

What the server holds:

| Data                                                      | If a stranger gets it                                                     |
| --------------------------------------------------------- | ------------------------------------------------------------------------- |
| Email addresses, and that they use the app                | Phishing, spam. An address often is a name                                |
| Songs, notes, names of bandmates, recordings (voices too) | Private work and talk made public; embarrassment, stolen unreleased music |
| Purchases (product, status, Polar id)                     | Low by itself; makes phishing convincing                                  |
| Session tokens, room keys, sign-in codes                  | Stored only as hashes, so a copy of the database doesn't open accounts    |
| Passwords, card numbers, addresses, IP addresses          | We don't have them                                                        |

| Risk     | Examples (starting points, not rulings)                                                                                                | Ombudsman     | The people                      | Log     |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ------------------------------- | ------- |
| Unlikely | An encrypted copy lost with its key safe; server down for hours, nothing lost; a secret leaked and the logs show it was never used     | No            | No                              | **Yes** |
| Some     | A list of email addresses got out; one export sent to the wrong person; a room's content seen by an outsider; recordings lost for good | **Yes, 72 h** | Not required; often still right | **Yes** |
| High     | Private recordings or notes made public with names; accounts taken over; a list of addresses already used for phishing                 | **Yes, 72 h** | **Yes, without undue delay**    | **Yes** |

The law's default is to notify: you may skip it only when a risk is **unlikely**, and you have to be able to show why. In doubt, notify. Write the reasoning in the log either way.

### Notify the Ombudsman

- Form: [turvaviesti.om.fi/ilmoitus-tietoturvaloukkauksesta](https://turvaviesti.om.fi/ilmoitus-tietoturvaloukkauksesta), from the Ombudsman's [data breach notification page](https://tietosuoja.fi/en/organisations/personal-data-breaches/data-breach-notification). Choose complete, preliminary or complementary. Save the PDF copy it offers.
- Form down? Call or write to the registry: [contact information](https://tietosuoja.fi/en/about-us/contact-information). Don't put personal data in ordinary email; use the secure mail linked there. Note the attempts and times.
- Have ready the [notice text](#notice-to-the-ombudsman). It must contain (art. 33(3)): what happened, with the kinds and rough numbers of people and records; a contact; the likely consequences; what you did and will do.
- Don't send the leaked data itself.

### Tell the people

Needed when the risk to them is high ([art. 34](https://eur-lex.europa.eu/eli/reg/2016/679/oj)), and the Ombudsman can order it. In plain language: what happened, a contact, likely consequences, what we did, **what they should do**. Send it as its own message, not inside a newsletter.

The law has exceptions: the data was unreadable (encrypted), later measures removed the high risk, or reaching everyone would be out of proportion (then publish it instead). The Ombudsman's guidance is stricter about the second: tell people when the risk was high even if you have since removed it. Do that.

How: the addresses are in the accounts database (`SELECT email FROM accounts`, limited to those affected). One message per person, never everyone in To or Cc. Resend's free plan stops at [100 a day](https://resend.com/docs/knowledge-base/account-quotas-and-limits), sign-in codes included: upgrade first, or nobody can sign in that day. The app has no message to all users, so for people without an account use the status page and the release notes.

### Others to tell

- **A supplier's breach** (Cloudflare, Resend, the mail host): they tell us, but notifying is still our job, and our 72 hours start when we are told. Polar is responsible for its own customer data; ours at Polar's side still goes in the log.
- **A crime** (break-in, blackmail): report to the police, [poliisi.fi](https://poliisi.fi/en). Don't pay and don't negotiate alone.
- **Users outside the EU** may have other rules and shorter times: ask a lawyer.

### Afterwards

- [ ] The complementary notice, with what was missing.
- [ ] The log row finished: facts, effects, measures, and why you did or didn't notify. **Every** breach goes in the log (art. 33(5)).
- [ ] The cause fixed, with a test, and noted in the [security review](security-review.md) once it is fixed.
- [ ] The [post-incident note](#post-incident-note) within a week.

## Content report

Someone says a song or recording infringes their copyright or is illegal. What we promise is in the [terms](../legal/terms.md), section 6. EU rules for hosting services apply to small businesses too: a way to report, an answer, and reasons to the person whose content is removed ([Digital Services Act](https://eur-lex.europa.eu/eli/reg/2022/2065/oj), articles 16 and 17). In Finland [Traficom](https://traficom.fi/en/data-economy-and-data-intermediation/hosting-services) supervises them.

**Notice:** a mail to the support address, or a letter from a lawyer or authority.

**First 15 minutes**

1. Confirm that you got it. Promise a date, not a result.
2. **Threat to someone's life or safety, or child abuse material:** stop reading, don't copy or forward it, call the police (112 if urgent). Article 18 requires reporting threats to life or safety.
3. Check that it says who, which work, where in the service, and that they state it in good faith. Ask for what is missing.
4. Rooms are private. Look only at what the report names, and write down that you looked and why.

**Fix**

- Clearly right: ask the room's owner to remove it with a short deadline, or [take the song out](../apps/sync/README.md#taking-one-song-out-of-a-room) yourself (`remove-song`: it takes the recordings' audio too).
- Unclear (a cover, an arrangement, a dispute inside a band): don't guess. Ask both sides, then a lawyer.
- Clearly unfounded: say no, and why.
- Again and again from the same account: the terms allow closing it. There is no suspend switch: `revoke` stops Bands, `delete` is final, so export first and get advice.

**Check:** `room` no longer lists the song, and its folder is gone from R2. Backups expire within 35 days. Don't restore the room from before that without removing it again.

**Tell users:** the person who added it: what was removed, why, on what ground (law or terms), that no automated decision was made, and how to object (answer the mail, or a court). The reporter: what you decided and how to object. Never give one side's contact details to the other without their consent or a legal reason.

## Payment webhook failing

**Notice:** "I paid but don't have Pro", a mail from Polar that the endpoint was disabled, deliveries other than `202`, `polar webhook` errors in the logs.

**First 15 minutes**

1. Help the person who paid: check the receipt in Polar, then `grant` by hand ([support tools](../apps/sync/README.md#admin-support-tools)).
2. Polar → Webhooks → delivery log. `403`: wrong secret, or a clock off by over 5 minutes. `503`: no secret set. `500`: our error, see the logs. No deliveries: the endpoint is disabled, or [status.polar.sh](https://status.polar.sh).

**Fix:** `403` or `503`: put the secret again ([Rotating secrets](../apps/sync/README.md#rotating-secrets)). `500`: [Bad deploy](#bad-deploy). Then enable the endpoint and press Redeliver on everything that failed, in any order: step 6 of [Setting it up in Polar](../apps/sync/README.md#setting-it-up-in-polar-ville-once). **Don't `revoke` your own grant afterwards:** it ends every purchase of that plan on the account, the real one too. So grant Bands for a few days only (`grant … bands 14`) and let it run out. After a Pro grant, a later refund in Polar needs a `revoke` by hand.

**Check:** a redelivered event shows `202`, and `lookup` shows the purchase from Polar.

**Tell users:** those who paid and waited. Nobody else noticed: Bands keeps working 7 days past its end, and Pro certificates work offline.

## Hosting limits

**Notice:** a [cost alert](../apps/sync/README.md#cost-alerts), error 1027, D1 or Durable Object errors that stop at 00:00 UTC, "Too many" when signing in, "recordings are full".

**First 15 minutes**

1. See which one: Cloudflare → the account's Usage page, and Resend → Usage.
2. Ordinary growth or one caller? Metrics by route: a sudden jump on one route is probably abuse or a loop in our own app.

| Limit                                                                                                                                                               | What users see                                                                                                                                                                                                                                                                                                    | Fix                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workers Free, [100,000 requests a day](https://developers.cloudflare.com/workers/platform/limits/) (error 1027); Durable Objects and D1 have their own daily limits | Shared songs and sign-in stop until 00:00 UTC                                                                                                                                                                                                                                                                     | Switch to Workers Paid: at once, and nothing moves                                                                                                    |
| Cost alert on Workers Paid                                                                                                                                          | Nothing, it keeps running                                                                                                                                                                                                                                                                                         | Find the product. Growth: raise the alerts. A loop: roll back. Attack: a Cloudflare rate limiting rule on the route. Don't set a blocking spend limit |
| Sign-in mail: `MAIL_PER_DAY` and Resend's own daily quota                                                                                                           | First new addresses (two thirds of the day): everyone at the code step reads "Sign-in emails are nearly used up for today", and only people with an account or a purchase are mailed. Then everyone: "The server can’t send more codes today". People already signed in notice nothing. Starts again at 00:00 UTC | [Sign-in mail runs out](#sign-in-mail-runs-out)                                                                                                       |
| A band's recordings, `TAKES_QUOTA_GB`                                                                                                                               | The app says the band's recordings are full                                                                                                                                                                                                                                                                       | Works as intended. More for one band: [Quotas](../apps/sync/README.md#quotas-d4)                                                                      |
| R2 storage                                                                                                                                                          | Nothing                                                                                                                                                                                                                                                                                                           | It only costs money. Check that the backups bucket's 35-day rule exists                                                                               |

### Sign-in mail runs out

1. Resend → Logs: who was mailed today? Real people, or many addresses nobody knows? A new user who says no code came, while the app showed the notice, was not mailed: that is intended.
2. Real people: upgrade Resend, raise `MAIL_PER_DAY` in `wrangler.jsonc`, deploy. Both are needed.
3. Strangers: don't raise it, the extra would go to them too. Cloudflare → Security → a rate limiting rule on `/api/auth/start`, or block the networks in Cloudflare's traffic view. Warn that those mails look like they come from us: check Resend for bounces and complaints, which hurt the sending domain.
4. Someone real can't get in meanwhile: after 00:00 UTC they can. If it can't wait, raise `MAIL_PER_DAY` for the day within Resend's own quota.

**Check:** the Usage page, and the smoke test (it signs in twice, so it needs mail).

**Tell users:** if sign-in or sharing was down for over 30 minutes.

## Templates

Plain text, ready to paste. Replace everything in `<…>` (or `[…]` in the log row). Say only what you know; write "we don't know yet" where you don't. Users get theirs in their own language where you can.

### Status message

```text
<Shared songs and sign-in> are down since <time, time zone>. Your songs are safe on your own device: you can open, play, edit and export them. Changes to shared songs are sent when the service is back. We are working on it. Next update by <time>.
```

Before sending "your songs are safe", be sure it is true. Afterwards:

```text
Fixed at <time>. <Shared songs and sign-in> were down for <duration> because <cause in one sentence>. <Nothing was lost. / Edits between <time> and <time> were lost.> If something still looks wrong, write to <support address>.
```

### Notice to the Ombudsman

The form asks for these; the text is quicker to write here first.

```text
Type: <preliminary / complete / complementary to <reference>>
Controller: <name, business ID, address>. Contact: <name, email, phone>. No data protection officer.
Happened: <start> – <end or ongoing>. We became aware: <date, time>, <how>.
What happened: <two or three sentences>. Kind: <seen by outsiders / changed / lost>.
People: about <number> <users / band members>, in <countries>; children: <yes / no / not known, minimum age <age>>.
Data: <email addresses, display names, shared songs, recordings, purchase status>; about <number> records. No passwords or payment details: we don't have them.
Likely consequences: <phishing, private recordings made public, …>. Severity, and why: <…>.
Done: <stopped at <time> by …>. Will do: <…>.
People told: <yes, on <date>, how / they will be, on <date> / no, because …>.
Over 72 hours because: <only if late>.
Still being found out: <…>; we will complete this by <date>.
```

### Message to users

```text
Subject: Your data in <Product>: what happened and what to do

Hi,

On <date> <what happened, one plain sentence>. This affects you: <which of their data>.

What it can mean for you: <for example: you may get false emails that look like ours>.

What we did: <stopped it on <date>, …>. We have <told / will tell> the Finnish Data Protection Ombudsman.

What you should do: <for example: be careful with mails that seem to come from us. We never ask for a sign-in code by mail. In the app, choose Settings → Account → Sign out everywhere>.

We are sorry. Questions: <support address>, <name>. You can also contact the Data Protection Ombudsman, tietosuoja.fi.
```

### Breach log row

One row per breach, notified or not. Private, kept with its evidence.

| No.       | Became aware | Happened    | What happened and why | People and data (kinds, numbers) | Effects | Risk and reasoning                  | Stopped and fixed | Ombudsman (when, reference, or why not) | People told (when, how, or why not) | Closed |
| --------- | ------------ | ----------- | --------------------- | -------------------------------- | ------- | ----------------------------------- | ----------------- | --------------------------------------- | ----------------------------------- | ------ |
| [2027-01] | [date, time] | [from – to] | […]                   | […]                              | […]     | [unlikely / some / high, because …] | […]               | […]                                     | […]                                 | [date] |

### Post-incident note

```text
<Date>: <title>. Down or exposed from <time> to <time>; noticed <time>, by <monitor / user / me>.
What happened: <…>. Who was affected: <…>. Cause: <…>.
What helped: <…>. What was slow or unclear: <… and fix this page>.
So it doesn't happen again: <task, by date>, <task, by date>.
```

## Sources

Read 2026-12-22: the Ombudsman's pages on [personal data breaches](https://tietosuoja.fi/en/personal-data-breaches) and [data breach notification](https://tietosuoja.fi/en/organisations/personal-data-breaches/data-breach-notification); GDPR articles [33](https://gdpr-info.eu/art-33-gdpr/) and [34](https://gdpr-info.eu/art-34-gdpr/) (the official text is in [EUR-Lex](https://eur-lex.europa.eu/eli/reg/2016/679/oj)); EDPB Guidelines 9/2022, version 2.0. The Ombudsman's instructions can change: check them when you use this.
