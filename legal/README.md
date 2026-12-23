> **Draft, to be reviewed by a lawyer before use.** None of these documents is in force.

# Legal documents

Drafts of the documents needed before the first sale (plan item E5). The website (`apps/site`) renders these files. Each file starts with a draft banner; remove it only after the lawyer's review.

| File                       | What it is                                                                                                                                                                                                                 | Shown where                                                                 |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| [`eula.md`](eula.md)       | End-user licence agreement for the app: proprietary licence, personal use, what you may not do, decompiling for interoperability, your songs stay yours, third-party and GPL versions, warranty and law                    | Installer and first start; website                                          |
| [`terms.md`](terms.md)     | Terms of service for accounts and Bands (hosted band rooms): sign-in, rooms and members, acceptable use, your content, content reports, availability, payments and what happens when Bands ends, account deletion, changes | Sign-in screen and Bands checkout; website                                  |
| [`privacy.md`](privacy.md) | GDPR privacy policy (art. 13): what is kept locally and on the server, legal bases, processors, transfers, retention, rights, security, breaches                                                                           | App (Settings → Account and Sharing), website, linked from the sign-in mail |
| [`refunds.md`](refunds.md) | EU right of withdrawal and its waiver for Pro, the voluntary 14-day refund, Bands cancellation. Ends with **setup notes for the Polar checkout**, which must be deleted before publishing                                  | Product and checkout pages; website                                         |

## Placeholders

Fill these before publishing. A search for `{{` finds them all.

| Placeholder                                                                                                                                             | Meaning                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `{{PRODUCT_NAME}}`                                                                                                                                      | The final product name (not decided)                                                                                                        |
| `{{DOMAIN}}`                                                                                                                                            | The product website                                                                                                                         |
| `{{SUPPORT_EMAIL}}`                                                                                                                                     | Support and legal contact address (set in `support-address.ts`, docs/30)                                                                |
| `{{BUSINESS_ID}}`                                                                                                                                       | Y-tunnus of Ville's sole tradership                                                                                                         |
| `{{POSTAL_ADDRESS}}`                                                                                                                                    | Postal address for the controller and the withdrawal form. A business address or PO box may be preferable to a home address; ask the lawyer |
| `{{EFFECTIVE_DATE}}`                                                                                                                                    | Date the version takes effect                                                                                                               |
| `{{LAST_GPL_VERSION}}`                                                                                                                                  | Last version released under GPL-3.0 (0.13.0 today, or later if more GPL releases ship)                                                      |
| `{{MIN_AGE}}`                                                                                                                                           | Minimum age for an account (question 9)                                                                                                     |
| `{{SHUTDOWN_NOTICE_DAYS}}`                                                                                                                              | Notice before shutting the Service down (suggest 90)                                                                                        |
| `{{READ_ONLY_RETENTION_POLICY}}`                                                                                                                        | What happens to rooms that stay read-only for a long time (D4, question 11)                                                                 |
| `{{CHECK_POLAR_CANCEL_ON_DELETE}}`, `{{CHECK_POLAR_RENEWAL_REMINDER}}`                                                                                  | Sentences to finish once Polar's behaviour is checked                                                                                       |
| `{{RESEND_REGION}}`, `{{SUPPORT_MAIL_PROVIDER}}`, `{{SUPPORT_MAIL_REGION}}`, `{{WEB_HOSTING_NOTE}}`, `{{VERIFY_TRANSFER_MECHANISMS}}`, `{{VERIFY_MFA}}` | Facts about providers to confirm before publishing                                                                                          |
| `{{INACTIVE_ACCOUNT_POLICY}}`, `{{ACCOUNTING_RETENTION}}`, `{{SUPPORT_RETENTION}}`, `{{EXPORT_ROOMS_NOTE}}`                                             | Retention and export decisions (questions 12–14)                                                                                            |

## What the drafts are based on

The app's behaviour, as built:

- `docs/28-accounts.md` and `apps/sync/src/accounts/` (accounts, sessions, codes, rate limits, export, delete).
- `docs/29-band-rooms.md` and `apps/sync/src/room.ts`, `accounts/rooms.ts` on the `claude/rooms-accounts` branch (PR #207): rooms on accounts, 7-day Bands grace, read-only rooms, owner transfer, what removed members keep.
- `docs/30-crash-reports.md` on the crash-reports branch (PR #209): local, scrubbed logs and a report the user sends by hand.
- `docs/22-shared-projects.md` (shared songs, takes in R2, privacy notes), `docs/25-licensing.md` (licence position), `apps/sync/wrangler.jsonc` (EU jurisdiction for D1, Durable Objects and R2), the app's update and download code (`tauri.conf.json`, `soundfonts.rs`, `crnn.rs`, `mcp.rs`).

Law and guidance:

- Consumer Rights Directive 2011/83/EU, as amended by the Modernisation ("Omnibus") Directive (EU) 2019/2161: articles 6, 7(3), 8(7)–(8), 9, 14 and 16(a), (m); Annex I (model withdrawal form). [EUR-Lex 2011/83](https://eur-lex.europa.eu/eli/dir/2011/83/oj).
- European Commission, [Guidance on the interpretation and application of Directive 2011/83/EU](<https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:52021XC1229(04)>) (2021/C 525/01), sections on digital content and digital services.
- European Commission / Your Europe, [Guarantees and returns: cancelling a purchase](https://europa.eu/youreurope/citizens/consumers/shopping/returns/index_en.htm).
- Digital Content Directive (EU) 2019/770 (conformity, updates, remedies). [EUR-Lex 2019/770](https://eur-lex.europa.eu/eli/dir/2019/770/oj).
- Software Directive 2009/24/EC, articles 5 and 6 (back-up, observe/study/test, decompiling for interoperability); Finnish Copyright Act (Tekijänoikeuslaki 404/1961) sections 25 j and 25 k.
- Finnish Consumer Protection Act (Kuluttajansuojalaki 38/1978), chapters 5 a and 6.
- GDPR (EU) 2016/679, articles 6, 12–21, 28, 33, 34, 44–46; [EDPB guidance](https://www.edpb.europa.eu/our-work-tools/general-guidance/guidelines-recommendations-best-practices_en); Finnish Data Protection Act (Tietosuojalaki 1050/2018) section 5 (age 13 for information society services); [Office of the Data Protection Ombudsman](https://tietosuoja.fi/en).
- Digital Services Act (EU) 2022/2065, articles 11, 12, 14 and 16 (contact points, terms, notice and action).
- [Polar Buyer Terms](https://polar.sh/legal/checkout-buyer-terms), [Polar privacy policy](https://polar.sh/legal/privacy), [Polar: merchant of record](https://polar.sh/features/merchant-of-record).

These are drafts written from that guidance and the code, not legal advice.

## Mismatches between the privacy policy and the software

Found by reading the code. The policy describes the intended behaviour; each item is either a code change (owned by the sessions working on `apps/sync` and the app) or a policy edit.

1. **The policy doesn't say what the export has about rooms.** The export (`GET account/export`) includes them: for each room the user is in, its id, their role, name, colour and join date, how many edits they made, their notes, and the list of their takes; for rooms they own also the recordings' size. The recordings' audio and the edits themselves are not in it. Fill `{{EXPORT_ROOMS_NOTE}}` in `privacy.md` with that.
2. **Rate counters keep the email key unsalted and for about 2 days.** The email key is `sha256("email:" + email)` with no secret, so anyone with the table can test whether an address asked for a code. The IP key is salted with a value derived from the signing key. Counters are purged after 2 days (`win < now - 2 days`), while docs/28 §7 says 24 hours. The policy says "about 2 days". Suggest salting the email key like the IP key.
3. **IP salt fallback.** If `ENTITLEMENT_KEY` is not set, the IP salt is derived from the _public_ key, which is published (`GET /api/auth/key`), so IP hashes could be reversed by brute force. Accounts answer 503 without the key, so this is only reachable in odd configurations; worth a guard.
4. **Expired codes keep the email in clear for up to a day.** The `codes` table is keyed by the plain email; expired rows go only at the daily purge. Fine for the policy as written ("removed by a daily clean-up"), but a shorter purge or deleting on expiry would be cleaner.
5. **Contributions stay after deletion, under a member id.** When a member is removed or deletes their account, the edit log (`log.author`), notes (`by`) and takes (`by`) keep their member id, and the display name disappears with the member row. The policy says contributions stay with the band "without your account attached", which matches. Whether the history should be anonymised further on account deletion is question 6.
6. **Delete account does not cancel a Polar subscription.** Nothing in the delete path talks to Polar (E3 is not built). The terms tell users to cancel first. E3 should either cancel the subscription on deletion or the app's delete dialog should warn.
7. **Purchases are not built yet.** The `purchases` table exists but nothing writes it until the Polar webhook (E3). The policy describes the E3 design; check it against what E3 stores (for example, whether the Polar customer email is stored as well as the order id).
8. **Contacting GitHub was not in any privacy note.** docs/22 says "the server is contacted only for shared songs and nothing else is sent", but the desktop app checks GitHub for updates at startup (on by default, `settings.updates.checkAtStartup`) and downloads the sound pack, transcription model and MCP component from GitHub Releases, and the browser version is hosted on GitHub Pages. The policy now lists GitHub. If the repository goes private, these downloads and the update endpoint must move anyway (to Cloudflare, say), and the policy should then name that host instead.
9. **Cloudflare request logs.** The policy says the server does not log request contents or tokens. That holds for the code (`console.log` writes only fixed messages). It also needs Workers Logs / Logpush left off or configured to drop headers and bodies, which is a dashboard setting, not code (docs/28 §7).
10. **Cloud backup copies the app leaves behind.** Solved: Settings → Account lists every copy, with Restore and Delete, also without a plan. Two things are left. A deleted copy stays on the server for 30 days, still counts towards the space used, and has no "delete for good now" button. And another device that has the song and has the backup on can back it up again; the app says so when deleting.
11. **Display names are not "settings only".** The profile name and colour are copied to every room the user joins and stay there until changed or the member leaves. The policy says so; just note that renaming in Settings reaches a room only when the app sends `POST /me`, so check that it does this for every room, not only the open one.

## Open questions for the lawyer

**Seller and contract structure**

1. **Merchant of record.** Polar resells the licence and service. Is it right that the EULA and Terms are between the buyer and Ville, while the sale is between the buyer and Polar? Who carries the Digital Content Directive's conformity duties (Polar as trader, or Ville as supplier), and how should the documents say so?
2. **Polar's Buyer Terms.** Do they already contain withdrawal, waiver or refund wording that conflicts with ours or makes parts of `refunds.md` unnecessary? Does Polar's checkout collect the article 16(m) consent and acknowledgement, and does its receipt confirm it (article 8(7))? (See the setup notes at the end of `refunds.md`.)
3. **Accepting the EULA.** Is acceptance on install or first start enough (clickwrap in the installer), given that Pro is bought on Polar's checkout and unlocked by an account?

**Licensing**

4. **Proprietary future versions.** Is the move from GPL-3.0 to a proprietary licence sound, given that Ville is the only human author (docs/25)? How much protection does the proprietary licence give for code largely written with AI tools under Ville's direction (EU originality standard)?
5. **LGPL inside the MCP binary.** The `bun build --compile` MCP component embeds JavaScriptCore (LGPL). What does a proprietary release need to offer for relinking (docs/25)? Is the alphaTab attribution and SoundFont provenance acceptable for a commercial product?

**Bands and content**

6. **Contributions after account deletion.** Is keeping a former member's edits, notes and recordings in the band's room (under a pseudonymous member id) justified by the other members' interests, or must recordings of the person be deleted on request (art. 17)? Recordings may contain the person's voice.
7. **Roles under GDPR.** Is Ville the controller for room content, or is the band (the room owner) a controller and Ville a processor for it? The drafts treat Ville as controller, which is simpler for users.
8. **Copyright in shared transcriptions.** Bands mainly share transcriptions and arrangements of other artists' songs for private rehearsal. Is the takedown process in `terms.md` §6 enough under the DSA (hosting service, articles 14 and 16) and Finnish copyright law for a private, non-public service? Is a micro-enterprise exempt from the DSA's other duties (article 19)?

**Consumers and age**

9. **Minimum age.** 13 (Finnish digital consent age, Tietosuojalaki section 5) or 16 or 18 for accounts? Purchases by minors go through Polar; is anything else needed?
10. **Liability cap.** Is the cap in `terms.md` §11 (12 months' fees or €50) enforceable against consumers in Finland and the EU, or should it be removed for consumers?
11. **Read-only rooms forever.** Rooms are never deleted when Bands lapses. Can rooms be deleted after a long read-only period (say 12 months, with warnings) without breaking the promise, and how should the terms say it (`{{READ_ONLY_RETENTION_POLICY}}`)?

**Retention and records**

12. **Inactive accounts.** Should free accounts that have not signed in for, say, 3 years be deleted after a warning (storage limitation, art. 5(1)(e))? Pro accounts hold a purchase and probably should not be.
13. **Accounting records.** Since Polar is the seller, which records must Ville keep himself (payouts, Polar statements) and for how long under the Finnish Accounting Act (6 or 10 years)? Do they need the link to the account?
14. **Support mail.** How long may support emails and problem reports be kept?

**Processors and transfers**

15. **Transfer mechanisms.** Confirm that Cloudflare and Resend are certified under the EU–US Data Privacy Framework and that their DPAs (with SCCs) are accepted by self-serve customers. Is Resend's EU sending region available, and should it be used?
16. **Polar as independent controller.** Is it right to treat Polar as an independent controller rather than a processor, and what data may Ville receive from Polar's webhook?
17. **Records of processing.** Does a sole trader with this processing need a record of processing activities (art. 30(5) exemption), and is a DPIA needed for band recordings (likely not)?

**Business details**

18. **Address.** May the controller's address be a business address or PO box rather than a home address, for the privacy policy, the withdrawal form and the DSA contact?
19. **Renewal reminders.** Does Finnish or other EU law require a reminder before a yearly renewal, and does Polar send one? Is one needed for monthly renewals too?

**Monthly Bands** (wording to check in `terms.md` §8 and `refunds.md`)

- Is it enough that the voluntary refund covers the first payment and each yearly renewal, but no monthly renewal?
- Does the 14-day withdrawal period run only from the first purchase, also for a monthly subscription that renews twice within a few weeks of it, or when someone changes between monthly and yearly?
- Is "at the price shown to you" enough about price changes at renewal, or must the terms say how much notice a change gets?
- Must the terms say how long a monthly or yearly subscription can run and how it can be ended (Finnish rules on automatically renewing contracts)?

**Cloud backup**

20. **Backup on by default.** Signing in with Pro or Bands starts the cloud backup of the user's own songs. The app says so once, in a notice that blocks nothing and may appear after the first songs were sent, and a switch in Settings → Account turns it off on that device, with the choice to keep or delete the copies. Is contract (art. 6(1)(b)) the right basis when the user didn't ask for the backup separately, and are the notice and the switch enough for data protection by default (art. 25), or must the app ask before the first backup? Is a switch per device clear enough, or must there be one for the whole account?
21. **Backups after the plan ends, or after turning it off.** The copies are kept for as long as the account exists, also after Pro is refunded, Bands ends or the user turns the backup off and keeps them, so that people can still restore their songs. They can delete them at any time. Is that compatible with storage limitation (art. 5(1)(e)), or should they be deleted some time after the plan ends, with a warning? Is keeping deleted copies for 30 days fine when the user asked for deletion (art. 17)?
22. **Backup in the terms.** `terms.md` covers accounts and Bands but doesn't describe the cloud backup, which also comes with Pro. Should it, for example that it is a convenience and not a guarantee?
