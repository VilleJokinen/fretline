> **Draft, to be reviewed by a lawyer before use.** Not in force. Placeholders in `{{…}}` are filled in before publishing.

# {{PRODUCT_NAME}} Privacy Policy

Last updated: {{EFFECTIVE_DATE}}

This policy explains what personal data {{PRODUCT_NAME}} handles, why, where it is kept, for how long, and the rights you have under the EU General Data Protection Regulation (GDPR). It covers the app (Windows and browser versions), accounts, and the hosted band service, Bands.

## 1. Who is responsible

The controller of your personal data is:

Ville Jokinen, sole trader (business ID {{BUSINESS_ID}})
{{POSTAL_ADDRESS}}, Finland
Email: {{SUPPORT_EMAIL}}

We have not appointed a data protection officer; the law does not require one for a business of this size. Write to the address above about anything in this policy.

## 2. The short version

- **The app works without an account and without sending us anything.** Your songs, recordings and practice statistics stay on your device unless you share songs with a band, or sign in with Pro or Bands, which backs up your own songs unless you turn that off.
- **An account holds your email address** and little else: what you have bought, where you are signed in, and which band rooms you belong to.
- **Shared songs** are stored on our server (in the EU) so your band can edit them together. Your bandmates see your display name, your changes, notes and recordings; never your email address.
- **Cloud backup.** While you are signed in with Pro or Bands, the app backs up the songs in your own library to our server (in the EU), so you get them back on a new device. This is on from the start; you can turn it off, and see and delete the copies, in Settings → Account. Your recordings are not part of it.
- **Payments are handled by Polar**, which sees your payment details. We never do.
- **Crash reports are never sent automatically.** You see the whole report and send it yourself, if you want to.
- You can **download** your account data and **delete** your account from inside the app.

## 3. What stays on your device

The following are stored only on your computer (desktop app) or in your browser (browser version). We do not receive them, except where the list says so:

- your songs, tabs, notes and lyrics in your own library, unless you share a song, or are signed in with Pro or Bands and have not turned the cloud backup off: then it (section 4) sends us a copy of your own songs;
- your recordings (takes) and backing tracks, unless you add a recording to a shared song. The cloud backup does not include them;
- practice statistics (what you practised, when and for how long);
- settings. Your display name and colour are sent to us only when you share a song or join a band's room;
- the app's logs and crash log, which are scrubbed of personal data such as email addresses, user names in file paths and secret tokens as they are written.

When you are signed in, the app also stores on your device a sign-in token (in Windows Credential Manager on the desktop, or in the browser's local storage) and a signed certificate of what your account owns, which contains your account id and email address, so that Pro keeps working offline.

## 4. What we handle, why, and on what legal basis

| What                       | Details                                                                                                                                                                                                               | Why                                                                                | Legal basis (GDPR art. 6(1))                                                       |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| **Account**                | Email address, account id, when the account was created, whether it owns Pro, when its Bands period ends                                                                                                              | To give you an account and the features you bought                                 | (b) contract                                                                       |
| **Sign-in codes**          | Your email address with a one-time code (stored only as a hash), its purpose (sign-in or delete) and expiry                                                                                                           | To sign you in and to confirm account deletion                                     | (b) contract                                                                       |
| **Sign-in sessions**       | A hash of each device's sign-in token, a label such as "Windows app" or "Browser (Firefox)", when it was created and last used (to the day)                                                                           | To keep you signed in, and to let you see and end sessions                         | (b) contract                                                                       |
| **Abuse protection**       | Counters of recent sign-in requests, keyed by a hash of your email address and a keyed hash of your IP address; the IP address itself is not stored                                                                   | To stop mail flooding, code guessing and abuse                                     | (f) legitimate interest in keeping the Service secure                              |
| **Purchases**              | Polar's order or subscription id, the product (Pro or Bands), its status and period end                                                                                                                               | To turn on what you bought, handle renewals and refunds, and keep business records | (b) contract; (c) legal obligation for accounting records                          |
| **Band rooms: membership** | For each room: its id, owner account, creation time and storage used; for each member: account, member id, display name, colour, role and when they joined; hashed device keys; hashed invite links and who made them | To run shared rooms and let you get your shared songs back on a new device         | (b) contract                                                                       |
| **Band rooms: content**    | Songs and their edit history (who changed what, and when; edits you made through Claude are labelled as such), notes on bars (author and time), recordings (audio, name, who recorded it, when)                  | To store and synchronise your band's shared songs                                  | (b) contract                                                                       |
| **Cloud backup of your own songs** | For each song in your own library (not the examples, not shared songs): the song file itself, title, artist, file name, format, size, a checksum, and when it was backed up or deleted. Recordings are not sent. Runs automatically while you are signed in with Pro or Bands (and for 7 days after Bands ends): when the app starts, when you sign in, and shortly after your library changes. The app tells you once that it is on. You can turn it off in Settings → Account, separately on each device: that device then sends no songs and passes on no deletions | To give you your songs back on a new device or after your browser's storage was cleared | (b) contract: it is part of Pro and Bands |
| **Live presence**          | While a shared song is open, where each member's cursor is                                                                                                                                                            | To show bandmates who is editing where                                             | (b) contract; not stored                                                           |
| **Emails to support**      | Whatever you send us, including problem reports and feedback you choose to send, and a reply address if you give one                                                                                                                                                    | To answer you and fix problems                                                     | (b) contract, or (f) legitimate interest in supporting users and improving the app |
| **Usage totals** | Weekly totals over all band rooms: how many bands and rooms were active, how many songs two or more members edited, how many recordings were shared. Worked out from the room data above when we ask for them; the result has no names, email addresses or song titles and is not split by person or room (while there are very few bands, a total can still reflect one band's activity) | To see whether the Service is used and works | (f) legitimate interest in running and improving the Service |
| **Content reports**        | The report and our correspondence about it                                                                                                                                                                            | To handle reports of infringing or illegal content                                 | (c) legal obligation (Digital Services Act); (f) legitimate interest               |

When you join a room, the other members' display names and contributions are visible to you, and yours to them. That is the purpose of a band room. Display names are whatever each person chooses; they do not have to be real names.

We do not use your data for advertising, we do not sell it, we do not build profiles, and we make no automated decisions with legal or similarly significant effect about you. The app contains no analytics or tracking and sends us no usage data; the usage totals above are worked out on our server.

## 5. Problem reports and feedback

The app keeps a short local log to help with problems. In Settings → Help → Report a problem it builds a plain-text report (app version, operating system, audio setup, recent errors). You can read and edit the whole report, then copy it or open an email to us with it. **Nothing is sent unless you send it yourself.** Audio device names can contain a person's name; you can remove it before sending. Once you send a report it is an email to support (section 4).

**Send feedback**, in the same place, works the same way: the app shows the whole text (what you typed, a reply address if you give one, and the app's version and build), and you copy it or email it yourself.

## 6. Processors and other recipients

We use these service providers. Those marked "processor" handle personal data only on our instructions, under a data processing agreement.

| Who                                                                      | What for                                                                                                                                                                                                                        | Data                                                                                                                                                                                                                                                                                 | Where                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Cloudflare, Inc.** (processor)                                         | Hosting the Service: the server code, the account database (Cloudflare D1), band rooms (Durable Objects), and recordings, cloud backups of songs and server backups (R2)                                                                                                    | Everything in section 4 except support email; IP addresses of requests pass through Cloudflare's network                                                                                                                                                                             | The account database, rooms, recordings and backups are created in Cloudflare's **EU jurisdiction**, so they are stored and processed in the EU. Requests travel through Cloudflare's global network, so traffic may be handled outside the EU in transit. Cloudflare is a US company; see section 7. |
| **Resend** (Plus Five Five, Inc.) (processor)                            | Sending sign-in and confirmation codes by email                                                                                                                                                                                 | Your email address and the content of the code email                                                                                                                                                                                                                                 | {{RESEND_REGION}}; US company, see section 7                                                                                                                                                                                                                                                 |
| **Polar Software, Inc.** (independent controller, as merchant of record) | Selling Pro and Bands: checkout, payment, receipts, VAT, refunds                                                                                                                                                                | What you give Polar at checkout (such as name, email, billing country and address, payment details) is handled by Polar under [its privacy policy](https://polar.sh/legal/privacy). Polar tells us the order id, product, status and the email or account id linked to the purchase. | US company; see Polar's policy                                                                                                                                                                                                                                                               |
| **{{SUPPORT_MAIL_PROVIDER}}** (processor)                                | Our support mailbox                                                                                                                                                                                                             | Emails you send us                                                                                                                                                                                                                                                                   | {{SUPPORT_MAIL_REGION}}                                                                                                                                                                                                                                                                      |
| **GitHub, Inc.** (independent controller)                                | The desktop app checks for updates at startup (you can turn this off in Settings) and downloads updates and optional components (extra sounds, the transcription model, the Claude connector) from GitHub. {{WEB_HOSTING_NOTE}} | Your IP address and standard request data, as with any download. We do not receive this data.                                                                                                                                                                                        | US company, under [GitHub's privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement)                                                                                                                                                     |

**Claude.** If you connect the app to Claude Desktop, the connection runs on your own computer. What you share with Claude goes to Anthropic under your own agreement with Anthropic, not through us.

We may also disclose data when the law requires it, for example to an authority with a valid order.

## 7. Transfers outside the EU

Our main data stores are in the EU. Some providers are US companies and may access or process data from outside the EU and EEA (for example Cloudflare for network traffic and support, Resend for sending email). Where this happens, the transfer relies on the provider's certification under the **EU–US Data Privacy Framework** (an adequacy decision of the European Commission) and/or the **Standard Contractual Clauses** approved by the Commission, in the provider's data processing agreement. {{VERIFY_TRANSFER_MECHANISMS}} You can ask us for a copy of the relevant safeguards.

## 8. How long we keep data

| Data                               | Kept                                                                                                                                                                                                                                                        |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Account                            | Until you delete it. {{INACTIVE_ACCOUNT_POLICY}}                                                                                                                                                                                                            |
| Sign-in codes                      | 10 minutes of validity; deleted on use and removed by a daily clean-up                                                                                                                                                                                      |
| Sessions                           | Until you sign out, or after 180 days without use; at most 20 per account (the oldest is removed)                                                                                                                                                           |
| Abuse-protection counters          | About 2 days                                                                                                                                                                                                                                                |
| Purchase records                   | For as long as needed for accounting and tax law, {{ACCOUNTING_RETENTION}}. When you delete your account, the record is kept without any link to you (only Polar's order and customer ids remain).                                                                       |
| Band rooms and their content       | As long as the room exists. Edits older than 90 days are removed from a song's history, except its latest 2,000. The owner can delete a room at any time, which deletes its songs, history, notes and recordings. A room whose Bands subscription has ended becomes read-only and is not deleted for that reason. {{READ_ONLY_RETENTION_POLICY}} |
| Cloud backup of your own songs | As long as you have an account, also after Pro or Bands ends or you turn the backup off, unless you delete them. Settings → Account lists every copy, including copies of songs no longer on your device, and lets you restore or delete each one, or delete them all; this works without an active plan. The server keeps a deleted copy for 30 days, during which you can restore it, and a daily clean-up then removes it. If another device of yours still has the song and has the backup on, it can back the song up again. When you delete a song in the app while the backup is on, the app deletes its copy the next time it backs up. It does not do so for songs you delete while the backup is off, nor, as a safeguard against cleared storage, when all your songs, or more than three songs and over half of those backed up, disappear at once: those copies stay until you delete them in the list |
| Your membership in a room          | Until you leave, are removed, or delete your account                                                                                                                                                                                                        |
| Support emails, problem reports and feedback | {{SUPPORT_RETENTION}}                                                                                                                                                                                                                                       |
| Usage totals | The server does not store them: they are worked out from room data each time. We may keep a note of the totals |
| Server backups | Data you delete can remain in our backups for up to 35 days. We keep a nightly copy of the account database (accounts, sign-in sessions, purchases and room memberships) and copies of each band room (members, songs, history, notes and the list of recordings, made daily or weekly) for 35 days. The account database, which also holds the list of songs in your cloud backup, can be restored to any point in the last 30 days (Cloudflare D1 Time Travel), and rooms have a similar 30-day recovery window. Recordings and the song files in the cloud backup are not copied: once removed, they are gone |

## 9. Your rights

Under the GDPR you have the right to:

- **access** your data and get a copy (art. 15);
- **rectification** of inaccurate data (art. 16);
- **erasure** (art. 17);
- **restriction** of processing (art. 18);
- **data portability** (art. 20);
- **object** to processing based on legitimate interests (art. 21);
- **withdraw consent** at any time, where we rely on consent.

Much of this is built into the app:

- **Download my data** (Settings → Account) gives you a JSON file of your account data, sessions and purchases, and the songs in your cloud backup. If the backup is large (over about 40 MB), some songs are only listed: get those with Restore in Settings → Account, or ask us. {{EXPORT_ROOMS_NOTE}} Your shared songs are already on your device in full, and you can make a personal copy of any of them.
- **Delete account** (Settings → Account) deletes your account, sessions, pending codes and whole cloud backup at once, takes you out of every room, and passes rooms you own to another member (or deletes them if you are the only member). Purchase records are kept without a link to you, and copies remain in our server backups for up to 35 days, as section 8 says. Songs on your device stay there.
- **Leave** a room at any time. **Change your display name** in Settings; rooms you are in pick up the change.
- **Change of email address**: write to us.

For anything else, write to {{SUPPORT_EMAIL}}. We answer within one month (art. 12(3)). We may need to confirm the request comes from you, usually by a code sent to your account's email address.

Contributions you made to a band's room, such as edits to a shared song, notes and recordings, are part of that band's shared work and stay in the room when you leave or delete your account, without your account attached. If you want something you added removed, ask the room's owner, or write to us and we will weigh your request against the other members' interests as the GDPR requires.

## 10. Security

- Sign-in uses one-time codes; there are no passwords to leak. Codes expire after 10 minutes and 5 wrong tries.
- Sign-in tokens, codes, device keys and invite links are stored on the server only as cryptographic hashes.
- All connections use HTTPS. Tokens are never put in web addresses, so they do not end up in logs.
- The server does not log request contents, tokens, codes or full email addresses.
- Data is stored in the EU, with access limited to the operator's Cloudflare account, which is protected with multi-factor authentication. {{VERIFY_MFA}}
- Shared songs are not end-to-end encrypted: the server needs to read edits to keep songs consistent, so the operator could technically read them. The usage totals (section 4) count edits and recordings without reading what is in them. We do not look at rooms' content except as section 5 of the [Terms of Service](terms.md) describes.
- Songs in the cloud backup are not end-to-end encrypted either, so the operator could technically read them. Our support tools show only how many songs an account has backed up and their size, except when we make a data export for the account.

## 11. Data breaches

If a personal data breach happens, we will assess it at once and contain it. We notify the Finnish Data Protection Ombudsman without undue delay and, where feasible, within 72 hours of becoming aware of it, unless the breach is unlikely to put people's rights and freedoms at risk (GDPR art. 33). If it is likely to put them at high risk, we also tell the people affected without undue delay, saying what happened, what it means for them, and what we are doing (art. 34). We email the address of each affected account. People without an account we can only reach with a public notice, for example in the app's release notes. We keep a record of every breach, including ones that need no notification.

## 12. Children

Accounts are for people aged {{MIN_AGE}} and over. The app without an account collects nothing, so it can be used by anyone. If you believe a child under {{MIN_AGE}} has created an account, contact us and we will delete it.

## 13. Complaints

If you think we handle your data unlawfully, please contact us first. You also have the right to complain to a supervisory authority, in particular in the EU country where you live or work. In Finland this is the **Office of the Data Protection Ombudsman** (Tietosuojavaltuutetun toimisto), [tietosuoja.fi/en](https://tietosuoja.fi/en), PL 800, 00531 Helsinki.

## 14. Changes to this policy

We update this policy when the app or the Service changes. The date at the top shows the latest version. We tell account holders about significant changes by email before they take effect, and everyone else with a public notice, for example in the app's release notes.
