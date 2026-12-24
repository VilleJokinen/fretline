# 35 — The pilot: guide for bands, and reading the counts

Part 1 is for the bands who try shared songs first: send it to them as it is. Part 2 is for whoever runs the sync server.

## Part 1: guide for pilot bands

Thanks for trying this. You write and practise songs together: everyone in the band edits the same tab at the same time, and hears each other's recorded takes. You need one person to start the band; everyone else joins from a link.

### 1. Install it, or open it in the browser

- **Windows 10 or 11:** run the installer you were sent. Windows may warn about a new app: choose **More info → Run anyway**.
- **Mac, Linux, or nothing to install:** open the browser version from the link you were sent, in a recent Chrome, Edge, Firefox or Safari. It is the same app with [a few limits](32-browser-version.md#what-the-browser-version-cant-do).

Look around with a demo song first: **Space** plays; click a section name (Intro, Verse…) and press **Loop** to repeat it, and **−** slows it down. This needs no account.

### 2. Start the band (one person)

1. Sign in once: Settings → Account, type your email and the code you get by mail. Then tell the person running the pilot which address you used. They turn on Bands for it; without that the app asks you to buy it.
2. Open a song of your own: **Import** a Guitar Pro, MusicXML or alphaTex file, or press **+** for a new one. A demo or an imported file has to be copied first, because **Make shared** only shows on songs you can edit: for a demo, right-click → **Make a copy to edit**; for an imported file, press **E** and pick a track, which makes the copy.
3. Right-click the song → **Make shared**. Type your name and press **Share and get invite link**. If it still says you need Bands, press **I have Bands, check again**.

### 3. Invite the others

Press **Copy a message for the group chat** and paste it to your band. Each bandmate opens the link in a browser, types a name, signs in with their email and presses **Join**. In the Windows app they press **Join with a link…** (or **Join…**) in the library and paste it. An invite link works for 7 days and 10 people; make a new one any time. Only send it to people you want in the band.

To add another song later, use **Make shared** on it and choose your band.

### 4. Write together

Press **Ctrl+2** (Edit), pick a track, click where the note goes and type the fret. Bandmates see it as you type. The **Band** button at the top shows who is here and what changed lately, and right-clicking a bar lets you leave a note on it. **Ctrl+Z** undoes your own changes, not your bandmates'. A phone plays the song and takes notes (**⋮ → Notes from the band**); editing needs a tablet or a computer.

### 5. Record and share a take

1. In the shared song press **R** (Tracks), then **●** on the track you want to record.
2. Open **Input…**, pick your interface and channel, and play: the meter should move. In the browser, allow the microphone when it asks.
3. Press **Shift+R**, wait for the count-in and play. Press it again to stop.

The take is shared with the band by itself: **every take you record in a shared song goes to your bandmates**. Delete the ones you don't want them to have. To try things out in private, record in your own copy (right-click → **Make a copy in my library**).

If something is wrong with the sound, see [recording troubleshooting](help/recording-troubleshooting.md).

### 6. Tell us how it went

- **An idea, or something that annoyed you:** Settings → Help → **Send feedback**, or **Ctrl+K** and type "feedback". You see exactly what is sent.
- **Something broke:** Settings → Help → **Report a problem**. It adds the app version, your audio setup and recent errors. No songs or recordings.

Both make a text that you copy or mail yourself. If there is no mail button, support by email isn't set up yet: press the copy button and send the text to the person who invited you to the pilot.

### What isn't finished

- **Keep your own copy of anything you care about** (right-click → **Make a copy in my library**). The server is new, and this is its first real use.
- Shared songs need a connection. You can keep editing through a short drop; the edits are sent when you are back.
- The desktop app is for Windows only. Mac and Linux use the browser version.
- In the browser, your own songs live in that browser's storage. Make a backup now and then (Settings → Backup).
- Transcribing a take to tab is experimental: check the result by ear.
- If the app says it needs an update to edit a song, update it (or reload the browser version). The whole band should use the same version.

### What we can see

The person running the server reads weekly totals: how many bands were active, how many songs two or more people edited, and how many takes were shared. They are sums over all bands, with no names, emails or song titles. The app itself sends no usage data. With only a few bands in the pilot, a total can still say something about yours: if one band is active, "1" is you.

### Questions we'd like to ask

Answer any of them, in Send feedback or in person:

1. What did you use it for this week?
2. Walk us through starting or joining the band. Where did you stop or wonder what to do?
3. When two of you edited at the same time, what happened?
4. How did recording and hearing each other's takes go?
5. What did you do outside the app that you expected to do in it?
6. What was confusing, slow or broken?
7. If you stopped using it, what was the reason?
8. What would you change first?

## Part 2: reading the counts

For the person who runs the sync server. Setup of the server and `ADMIN_TOKEN`: [apps/sync/README.md](../apps/sync/README.md#admin-support-tools).

```sh
cd apps/sync
export FRETLINE_ADMIN_TOKEN=…            # from the password manager
bun scripts/admin.ts https://<server> counts      # the last 8 weeks; "counts 4" for four
```

```
Week from   Bands  Rooms  Songs edited together  Takes shared
2027-01-18  3      4      5                      11  (so far)
2027-01-11  2      2      3                      6
```

| Column                | What it counts                                                                                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Week from             | The Monday the week starts on, 00:00 UTC. The top row is the current week, so far                                                                             |
| Bands                 | Owners with at least one active room. A band is everything one person shares ([docs/29](29-band-rooms.md))                                                    |
| Rooms                 | Rooms where someone made an edit or shared a take. Opening or playing a song doesn't count                                                                    |
| Songs edited together | Songs that two or more members edited in that week, not necessarily at the same moment. Edits through the Claude connection count as the person who made them |
| Takes shared          | Takes recorded into shared songs in that week that are still there                                                                                            |

**How it works.** Nothing extra is collected or stored. When you run the command, each room works out its own numbers from the edit log and take list it keeps anyway, the server adds them up, and only the totals leave it (`apps/sync/src/counts.ts`). So:

- Something deleted later (a take, a song, a room, the smoke test's rooms) disappears from past weeks too. **Copy the numbers down once a week** if you want to compare over time.
- The command shows only weeks the edit history still covers in full (`HISTORY_DAYS`, 90 by default: 12 weeks).
- Your own test bands count like any other.
- One call counts the 500 newest rooms and says so when there are more.

**What the counts can't tell you.** They say nothing about who joined and never edited, how often people play or practise, or why a band stopped. Ask (the questions above).

**What broke.** The server's log has one line per request with no ids or names. In the Cloudflare dashboard, Workers Logs, filter on `status` 500 and up ([What to watch](../apps/sync/README.md#what-to-watch-in-the-dashboard)). Errors inside the app never reach the server: they come only through Report a problem.

**Before the pilot**

1. Deploy the server and pass the smoke test ([runbook](../apps/sync/README.md#runbook)). It checks the counts too.
2. Set the support address ([docs/30](30-crash-reports.md#setting-the-support-address)), or tell the bands where to send copied feedback.
3. Turn on Bands for each band's starter, after they have signed in once: `bun scripts/admin.ts https://<server> grant <email> bands 90` (days).
4. Give the bands the privacy policy. [`legal/privacy.md`](../legal/privacy.md) is still a draft with open placeholders.
