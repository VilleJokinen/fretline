# 29 — Band rooms on accounts (D3 design)

Status: built (2026-12-21) with the recommended answer to every choice in section 9. Builds on [docs/28](28-accounts.md) (accounts) and [docs/22](22-shared-projects.md) (shared songs). Server: `apps/sync/src/accounts/rooms.ts` (index, gate, account hooks), `room.ts` and `room-api.ts`; app: `apps/desktop/src/shared/`. Tests: `apps/sync/test/rooms-accounts.test.ts`, `apps/desktop/test/shared-accounts.test.ts`.

## In one paragraph

A shared song lives in a **room** on the sync server. Today anyone with the server's address (or the shared `CREATE_TOKEN`) can make one, and a member is a device key. After D3, on a server with accounts turned on, **making a room needs Bands**, **joining needs a free account** (still through an invite link), and every member is tied to an account, so a bandmate who signs in on a new computer gets their shared songs back without a new invite. The owner can remove members and hand the room to someone else. Device keys stay as the room's own login for each device, so live editing, takes, notes and Claude's edits work exactly as now. Rooms are never deleted because a subscription lapsed, and every member can always open, play and copy every song they have.

## What stays the same

- **Device keys.** Each device still holds a room key (32 random bytes, stored hashed). The WebSocket `hello`, takes and every room call keep using it. The account is how a device _gets_ a key, not a replacement for it.
- **The live protocol.** No change to ops, batches, snapshots, presence, notes or takes.
- **Claude's edits (MCP).** The MCP server edits the local app's copy of the open shared song; the app sends the ops with its device key, stamped as "Claude (yours)" ([docs/22](22-shared-projects.md#claude-as-a-collaborator-mcp)). Nothing in that path touches the account, so it keeps working, offline sign-out included. Two consequences, both intended: signing out of the account on a device does not stop that device's rooms (or Claude) from working; **Sign out everywhere** and **Delete account** do, because they revoke the account's device keys in every room.
- **Self-hosted servers without accounts.** A server with no `ACCOUNTS` database (or no signing key) behaves exactly as today, `CREATE_TOKEN` included. Nothing in D3 is required to run your own server.

## 1. Who is a member

- A member row gains an `account` column. Members who joined before D3 have none until they link (section 4).
- **The member id does not change.** It stays the profile id of the device that joined (or made the room). On a new device the server returns that same member, and the app uses the member id from the room's answer, not its own profile id, for "you" in that room (carets, notes, takes, history). `SharedSong` gains a `me` field; old records without it fall back to the profile id, which is what they joined with.
- One account is one member per room. Joining a room you are already in (another device, a second invite) adds a device to your existing member.
- Bandmates see each other's names and colours, never email addresses.

## 2. Making a room

`POST /api/rooms` needs `Authorization: Bearer <session>`, and the account must have Bands (`bands_until` in the future, plus 7 days' grace for a late renewal). The Worker:

1. checks the session in D1 and the Bands entitlement;
2. **removes any `X-Account` header the client sent** and sets its own, so only the Worker can vouch for an account;
3. forwards to the new room, which records the account on the owner;
4. writes the D1 index: `rooms (id, owner, created)` and `room_members (room, account, member, role)`.

Without Bands the answer is `402 "Sharing songs needs Bands."` and the app explains what Bands is. Making a song shared is the only thing that needs Bands; everything else in the app works without it. `CREATE_TOKEN` is ignored when accounts are on, and its Settings field is hidden.

## 3. Invites and joining

- **Same invite links as today**: everything in the URL fragment (`#s=…&r=…&i=…`), so the token only reaches the sync server. They can be pasted into the app or opened in the browser build.
- **Multi-use, expiring.** Default 7 days and 10 uses, at most 30 days and 50 uses (unchanged). A band shares one link in its group chat; that is why they are multi-use. At most 20 open invites per room.
- **Role per link**: editor (default) or viewer. Owners and editors invite; viewers don't (unchanged).
- **New: the owner sees open invites and revokes them** (Members dialog: "2 open links, expires 28 Dec · Revoke").
- **Joining needs a signed-in account.** `POST /api/rooms/:room/join` takes the invite in the body and the session in `Authorization`. A signed-out user who opens a link sees "Sign in to join (free)" with the email-code form inline, then joins. Joining never needs Bands.

## 4. Existing rooms and songs (made with device keys only)

There is no hosted server yet, so the only rooms that exist are on Ville's test deploys and self-hosted servers. Still, they must not break and nobody may lose a song:

- **Nothing is migrated in the database.** Old rooms keep their members and device keys, and every device that has a key keeps working.
- **Linking.** When a signed-in app opens a room whose member has no account, it links it in the background: `POST /api/rooms/:room/link` with the device key and the session. The member gets the account; if it is the owner, the room gets an owner account in D1. No user action, no dialog.
- **Grace period.** An old room whose owner has no linked account keeps working fully for **90 days** after the server turns accounts on. After that it becomes **read-only** (open, play, practise, copy, download takes; no edits) until its owner signs in with Bands, which links and unlocks it at once. It is never deleted automatically.

## 5. New device

After signing in, the app asks `GET /api/account/rooms` (from the D1 index), then for each room `POST /api/rooms/:room/device` with the session. The room finds the member with that account and issues a new device key; the app adds the room's songs to the Shared songs group, exactly as a join does. This runs automatically after sign-in, and on demand from Settings → Account → "Get my shared songs".

A member who was removed is no longer in the index and gets nothing. A room that has been deleted is dropped from the index.

## 6. Removing members, leaving, transfer

- **Remove** (owner): as today, the member's device keys stop working and their connections close. Also removed from the D1 index. The room's open invites stop working too, since the person removed has seen the link; a new link lets them back in.
- **Leave** (any member but the owner): as today; the owner deletes the room or transfers it first.
- **Transfer** (owner): `POST /api/rooms/:room/owner { key, member }`. The target must be a member with a linked account. Roles swap (the old owner becomes an editor), and `rooms.owner` changes in D1. From then on the room's Bands check (section 7) looks at the new owner.
- **Owner deletes their account**: ownership passes automatically to the longest-standing member with an account (editors before viewers). The invite links they made stop working. If there is nobody else, the room is deleted with the account; the delete dialog says so first and offers to transfer.

### What a removed member keeps

The app never deletes a song from someone's device because the server said so. When a member is removed (the room answers "unknown device key" for its key):

- The app turns its **last copy** of each of the room's songs into a **personal song** in the library ("Riff idea (from The Band)") and removes the shared entry, with a notice. Personal songs are complete: playable, editable, with the takes this device had downloaded.
- Takes the member recorded stay in the room for the band (they are the band's recording). Their own copies on their device stay too.
- Notes they wrote stay in the room, under their name.

The same happens when a room is deleted by its owner.

## 7. When Bands lapses

The room's state follows its owner's Bands (`bands_until` plus 7 days' grace):

| State         | Who                                                                | What works                                                                                                                                                                                                               |
| ------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Active        | Owner has Bands                                                    | Everything                                                                                                                                                                                                               |
| **Read-only** | Owner's Bands lapsed, or an old room's grace ended without a claim | Every member can open, play, practise, **make a copy**, download takes and read notes and history. No edits, no new takes or notes, no new invites, no new members. Remove member, leave, transfer and delete still work |
| Active again  | Owner renews, or the room is transferred to a member with Bands    | Everything, at once                                                                                                                                                                                                      |

- Nothing is deleted while a room is read-only. Deleting very old read-only rooms (say after 12 months, with warning mails) is not built: D4 caps cost with the band's recordings quota instead (apps/sync README, "Quotas").
- **How the room knows.** The Worker reads the owner's entitlement from D1 on every call and passes `X-Room-Writable: 0|1` to the room, after removing any such header from the client, like `X-Account`. A WebSocket gets the state when it connects; a lapse takes effect at the next reconnect. The server answers a write in a read-only room with a `reject` whose reason the app shows ("This band's subscription has ended. You can still play and copy its songs.").
- Free members are never asked to pay. The banner tells them the owner's subscription ended, and the owner sees "Renew Bands to edit again".

## 8. Rate limits

On top of docs/28's mail limits, counted in D1's `rate` table:

| What                                 | Limit                                     | Why                                                                                             |
| ------------------------------------ | ----------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Rooms made                           | 10 a day per account                      | Stops a script from filling storage under one Bands account (real quotas are D4)                |
| Rooms owned                          | 100 per account                           | Same                                                                                            |
| Invites made                         | 30 a day per room (and 20 open, as now)   | Stops invite spam from one room                                                                 |
| Joins                                | 20 an hour per account, 30 an hour per IP | Invite tokens are 32 random bytes, so guessing is hopeless; this limits abuse with leaked links |
| Failed joins (bad or used-up invite) | 30 an hour per IP                         | Same                                                                                            |
| New-device keys                      | 50 a day per account                      | A sign-in fetches one key per room                                                              |

Over a limit: `429` with a plain message. Rooms keep their existing limits (32 members, 200 songs, message rates).

## 9. Choices for Ville

1. **Old rooms**: work fully for 90 days after accounts go live, then read-only until the owner claims with Bands (recommended); or keep working forever without a claim. With no hosted server yet, this mainly decides what self-hosters and test rooms see.
2. **Invites**: keep multi-use links with expiry, and add a revoke list (recommended); or single-use links per bandmate.
3. **Transfer target**: any member with an account, and the room goes read-only until the new owner has Bands (recommended, so a band can hand over while the new owner subscribes); or only to a member who already has Bands.
4. **Removed member**: the app makes personal copies automatically (recommended); or asks first.
5. **Owner deletes their account**: ownership passes to the longest-standing member automatically (recommended); or the room becomes read-only with no owner until a member claims it.
6. **Grace after Bands ends**: 7 days (recommended), matching Polar's payment retries; or none.

## 10. Build plan

**Server (`apps/sync`)**

- `room.ts`: `account` on members, `link`, `deviceFor(account)`, `transfer`, invite list and revoke, writes refused when not writable.
- `worker.ts`: session and Bands checks on create, join, link and device; strip and set `X-Account` and `X-Room-Writable`; keep the D1 index in step after each successful call; legacy mode (no accounts) unchanged.
- `accounts/rooms.ts`: the D1 index (`rooms`, `room_members`), `GET /api/account/rooms`, room state from the owner's entitlement, rate limits.
- Sign out everywhere and Delete account revoke the account's device keys in each of its rooms; delete passes ownership (section 6).
- Tests on bun:sqlite as now: create without Bands, join without a session, new device, link, transfer, remove, lapse to read-only and back, old room grace, rate limits, header spoofing.

**App**

- Make shared: signed-out or no-Bands states explain what is needed instead of failing.
- Join: sign-in inline when signed out.
- Members dialog: members with roles, open invites with revoke, remove, "Make owner".
- After sign-in: fetch shared songs for this account.
- Read-only banner and `reject` reasons; personal copies when removed or the room is gone.
- `SharedSong.me` for "you" in a room.

**Docs**: the sync README API table, docs/22's security and privacy notes, and docs/28 section 6 (which this replaces).

**As built, where it differs from the plan above**

- Start a band (Make shared): a dialog explains sharing first, then shows each need in order (a name the band sees, signing in with the email-code form inside the dialog, Bands with its price), and only then makes the room. The Bands step shows when the server answers 402, or when this build can check the account's certificate and it has no Bands; a certificate it can't check (dev server, newer key) blocks nothing. "I have Bands, check again" fetches the certificate (Restore purchase).
- Join: signed out, the Join dialog has the email-code sign-in form inside it (no trip to Settings). Invite links also carry the sender's name (`n`) and the song's title (`t`) in the fragment, so the dialog says "Ville invited you to “Song”"; the server never sees them, and links without them still work. A bandmate with no name set is asked for one there.
- States in words: a banner over the open shared song says when it is offline or reconnecting (with Try now; it reconnects at once when the browser reports the network back), read-only (Renew Bands for the owner, Make a copy for all), listen-only, shut out on this device (Sign in), or the band's recordings are full (a take upload answered 507).
- Invite dialog: Copy link, a ready-made message for the group chat, Email it (mailto) and the system share sheet where the browser has one.
- Listing open invites is `POST /api/rooms/:room/invites/list` (the device key goes in the body, like the members list).
- After signing in (and from "Get my shared songs" in Settings → Account) the app ties this device's existing rooms to the account and gets a key for each of the account's rooms it doesn't have yet.
- When the server shuts a device out, a signed-in app first asks for a new key (so signing out everywhere doesn't cost anyone their songs); only when the account is no longer a member does the last copy become a personal song, titled "… (from shared)". A signed-out app whose key was revoked keeps the song and asks the user to sign in.
- MCP edits need no change: they go through the app's open shared song as before, stamped with this device's member id.
