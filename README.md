# Service Timer

A simple stage countdown timer for church services, built to replace Ontime for RCCG City of God For All Nations, Stirling.

- Puts a huge countdown on the stage screen by itself, on the second monitor, full screen.
- Follows the service plan by the clock, so it starts at 9:45 with nobody touching it, and a late start never needs mental arithmetic.
- Turns the whole stage screen red with TIME UP and counts the overrun.
- Lets you add, reorder or change items while the timer keeps running.
- Ships as a Windows .exe (installer and portable), with an Apple Silicon Mac build for testing.

## Status

Milestone 5 adds installable Windows builds, a macOS Apple Silicon build and release publishing.

## Install on Windows

Download the latest `ServiceTimer-Setup-<version>.exe` from the GitHub Releases page.

The installer is unsigned, so Windows SmartScreen may show a warning:

1. Select **More info**.
2. Select **Run anyway**.

The installer is per-user and does not need an administrator account. It installs in a few seconds, adds Start menu and desktop shortcuts, and opens Service Timer. Plans and settings are kept if Service Timer is uninstalled and installed again.

The first time phone control or linked apps is switched on, Windows may ask whether Service Timer can use the network. Choose **Allow** on private networks.

### Portable build

Download `ServiceTimer-<version>-portable.exe` if no installation is wanted. It can run from a USB drive or any folder. Portable builds cannot install updates automatically. Open Settings and use the link to GitHub Releases to install the latest Setup .exe.

## Install on Mac

The Mac build is for Apple Silicon and is ad-hoc signed. Download the latest `.dmg` or `.zip` from GitHub Releases.

1. Open the `.dmg`, then drag **Service Timer** into Applications.
2. Open **Service Timer**. macOS says it can't check the app for malicious software.
3. Open **System Settings**, then **Privacy & Security**, scroll down and select **Open Anyway** next to Service Timer, then confirm.

Alternatively, remove the downloaded-app quarantine attribute:

```sh
xattr -cr "/Applications/Service Timer.app"
```

Unsigned Mac builds do not support OTA updates. Reinstall the newer `.dmg` or `.zip` by hand.

## Apps on each computer

One installation offers more than one app: **Timer**, **Stream** and **Monitor** (Hallel may join later). Each computer chooses in **Settings > Apps**:

- **Timer** is on, and **Stream** and **Monitor** are off, unless changed, so a timer laptop never shows streaming controls.
- A computer with the Timer switched off never shows the stage screen, never starts a service by itself, and has no Timer menu or timer settings. Use this on the vMix computer.
- **Open with** sets what opens at launch: Timer, Stream, Monitor, or **Ask each time** ("What are you doing today?").
- With more than one app on, switch between them at the top left.

## Stream console (vMix)

The **Stream** app (switch it on in Settings > Apps) is a simpler front for vMix, for volunteers who find vMix confusing. vMix still does the work underneath.

- **Preview, then Take.** Click an input's card to load it into Preview (green), check it, then press **Take** (or **Fade**) to send it live (red).
- **Live as real video** from vMix's own **vMix Video** webcam (vMix's External output), on every vMix edition including HD. It shows exactly what's going out, graphics on top included. The console switches External on when it needs it, and falls back to still pictures if the webcam isn't there.
- **Preview as real video** on vMix 4K, Pro or MAX: in vMix, click the cog beside **External**, set **Output 2** to **Preview**, then choose **vMix Video External 2** under **Video** on the Stream screen. On HD, Preview is a still refreshed about once a second.
- **Input cards** with a picture of each input, grouped into Cameras, Worship and Word, Slides, and Videos and music. Card pictures are stills refreshed every few seconds.
- **Preview and Live fill the window**, side by side like vMix's own.
- **Slides, videos and music** have their own buttons, on each card and under Preview and Live: previous and next slide, play, pause, start again and the time left. The list button on a video or music card opens its **player**, with every track, repeat, volume and sound on or off. It works while something else is live, so music can play behind the camera.
- **Sound** shows the level going out, with **Mute**, and **Inputs** for each input's volume and sound (the microphone too, even if it's Hidden). A red bar says when all sound is off.
- The pencil beside an On top title changes its **words**, such as this week's sermon and speaker.
- **On top of the picture** has its own list (logo, giving details, sermon title, lyrics over camera). Tap to show, tap again to take off. Cameras and full-screen slides can't be put on top from here.
- **Clear everything on top** and **Back to camera** (clears overlays, lifts fade to black and cuts to the camera) are always in the same place.
- If a camera or full-screen input ends up on an overlay in vMix (the usual cause of a black or stuck stream), a red bar says so with a **Fix it** button. It takes off only that input; the logo stays up.
- **Reconnect feed** on NDI inputs selects the NDI source again, for when the EasyWorship feed hangs.
- **Go live** and **Record**, with a check before starting or stopping the stream. If the stream stops by itself, or doesn't start, a red bar says so.
- If vMix stops answering, the console keeps its last picture, says it has lost touch and carries on when vMix is back.

Setting up, once:

1. In vMix, open **Settings > Web Controller** and tick **Enable** (port 8088).
2. In Service Timer, switch on **Stream** in **Settings > Apps**, open it and press **Connect** (the address is `http://127.0.0.1:8088` when vMix is on the same laptop).
3. Press **Arrange inputs**: give each input a plain name, a group (or Hidden), an overlay channel for On top items, and the NDI source name for NDI feeds. Items on the same channel replace each other.
4. To open vMix without thinking about it, go to **Settings > Stream**, switch on **Open vMix automatically** and choose your preset (for example Sunday Services.vmix). vMix opens with the Stream screen unless it's already running. Set **Settings > Apps > Open with** to **Stream** so it all happens when Service Timer starts.

Where the stream goes, its key and its quality stay in vMix (the cog beside **Stream**); vMix doesn't let other apps change them. Input pictures and opening vMix need vMix on the same computer.

The timer's single-key shortcuts are switched off on the Stream screen, so Space and the arrows can't change the timer by surprise.

## Monitor (NDI feeds)

The **Monitor** app (switch it on in Settings > Apps) watches the NDI feeds going between EasyWorship, vMix and other computers. It works on Mac and Windows, on any computer on the same network, and doesn't need vMix or EasyWorship on that computer.

- **First time:** it lists the feeds it finds. Name them, switch on the ones to watch and press **Start watching**. If the computer asks about using the local network, choose **Allow**.
- **Every feed on one screen**, with where it comes from and goes to. Three across from five feeds up, and more than nine scroll.
- **A red bar names any feed that stops**, on Stream as well if you want, with an optional chime. The Timer never shows or sounds these warnings. It goes away when the feed comes back. A picture that only sits still, like lyrics, is never treated as stopped, and nor is a feed that hasn't started yet that day.
- Warnings only show on computers that have Monitor switched on.
- **Click a feed** to see it large at full quality, with its sound level, missed frames and when it last stopped. **Listen on this computer** plays its sound, and is off each time.
- **Reconnect in vMix** makes vMix select the feed again. On another computer, first enter the address vMix shows under Settings, Web Controller. Feeds going into EasyWorship have to be chosen again in EasyWorship.
- **Full screen** shows one feed, or all of them, on any screen except the stage timer's. Esc closes it.
- Full-quality NDI is heavy, so use a network cable where you can. The screen with every feed uses NDI's small pictures.

NDI® is a registered trademark of Vizrt NDI AB. See [ndi.video](https://ndi.video/). The NDI library is included under its own licence, found in the app's resources folder under `ndi-licence`.

## Linked apps

Other apps on the same network, such as Hallel, can follow the running order and the time left. They can't change anything.

1. In **Settings > Linked apps**, switch on **Let other apps follow the timer** and press **Link an app**.
2. In the other app, enter the address and the six-digit code. The code works once, for 10 minutes.

A linked app reconnects by itself after a restart. Up to eight can be linked, and **Remove** unlinks one. Switching off disconnects them all but keeps the list.

### For people writing an app

Link once, sending the app's name and the computer's name:

```
POST /api/link/pair
X-Service-Timer: 1
Content-Type: application/json

{ "code": "123456", "app": "My app", "name": "Church PC" }
```

The answer is `{ "key": "<64 hex characters>", "timerId": "…", "protocol": 1 }`. Keep the key safe, as it is never shown again. `timerId` stays the same for this installation. Errors are 400 (a name is missing), 401 (the code is wrong, used or out of date), 409 (eight apps are already linked) and 429 (five wrong codes in a minute).

Then follow with `GET /api/link/events` and `Authorization: Bearer <key>`. It answers with server-sent events, each holding the whole state:

```json
{
  "protocol": 1,
  "timerId": "…",
  "now": 1798412400000,
  "run": { "planId": "…", "planName": "Sunday service", "date": "2026-12-27" },
  "status": "running",
  "paused": false,
  "live": true,
  "timeLeftMs": 58200,
  "currentId": "…",
  "nextId": "…",
  "items": [
    { "id": "…", "title": "Choir ministration", "minutes": 10, "status": "current", "skipped": false },
    { "id": "…", "title": "Sermon", "minutes": 45, "status": "upcoming", "skipped": false }
  ]
}
```

- `status` is `idle`, `waiting`, `running`, `paused`, `overrun` or `finished`. A pause during an overrun is `overrun` with `paused: true`.
- `now` is the timer laptop's clock. Count down from `timeLeftMs` yourself between messages while `live` is true and `paused` is false.
- `timeLeftMs` goes below zero in an overrun, holds still while paused, and is 0 when `live` is false.
- `currentId` and `nextId` are null when the service isn't live. `nextId` passes over skipped items, and is null when nothing is left.
- `items` is today's running order. Each `status` is `done`, `current` or `upcoming`. Ids stay the same when an item is moved, renamed or given more time.
- A message comes straight after connecting, after every change, and at least every 5 seconds. If nothing comes for longer than that, connect again.
- `event: unlinked` means the app was removed: forget the key. If the connection just closes, or the answer is 404, linked apps is off or Service Timer has closed: try again later. A 401 means the key no longer works.
- Ignore fields you don't know. `protocol` goes up only for a change that would break an app.

## Service reports

Every service the timer runs is recorded on the laptop: when it started (and how late), when each item really started and finished, time added or taken off, pauses, skipped items, running order changes and messages. Reports say whether something was done on the laptop, a phone or automatically, never who.

When a service ends, the laptop offers its report (also under **Reports** in the header and **File > Service Reports**):

- Each item's planned and actual time, and how far over or under it ran.
- **Copy for WhatsApp**: a short summary to paste into the leaders' group.
- **Save PDF** or **Print**: a one-page sheet.
- **Save CSV**: one row per item, for a spreadsheet.

Switch the Reports window from **Each service** to **Month**, **Quarter** or **Year** for a summary of many services: how many started and finished on time (no more than 2 minutes late, no more than 5 minutes over), charts of each service's finish and start, each item's planned against average actual time, and for a quarter or year the average by month. Use the arrows to move between periods and the menu to pick one plan. The same Copy for WhatsApp, Save PDF, Print and Save CSV buttons work here; the CSV has every item of every service in the period.

Runs shorter than five minutes count as tests and are hidden unless **Show test runs** is on, and are left out of monthly, quarterly and yearly reports. Reports are kept in the `reports` folder of the app's data folder and are never deleted automatically.

## Menu bar

On Windows the menu bar is at the top of the window; on a Mac it is at the top of the screen.

- **File**: Plans, Paste Running Order, Import Plan or CSV, Back Up All Plans, Settings.
- **Timer**: Start, Pause or Resume, Next and Previous item, add or take off a minute, message to the stage, Blackout, Restart item, Stop.
- **View**: which screen shows the timer, Which Screen Is Which, theme, text size, full screen.
- **Help**: the walkthrough, keyboard shortcuts, phone control, this guide, report a problem, updates, About.

Single-key shortcuts (Space, arrows, B, M) are shown in the menu but only work when you are not typing in a box.

## Use at Sunday setup

1. Connect the stage display and set Windows display mode to **Extend** with **Win+P**.
2. Open Service Timer. The control window stays on the primary display and the stage countdown opens on the stage display.
   To run the timer without showing it anywhere, choose **No screen** in **Settings > Stage display** or **View > Show the Timer On**. It stays off until you choose a screen again, and the header says **Stage screen off**.
3. Check the Sunday plan and start time in the Plans editor.
4. Keep the timer on **Idle** until the service is ready to begin. It may wait for the configured start time or start automatically.
5. Use **Next** to advance items. Use pause and time adjustment controls only when necessary.
6. Keep the laptop plugged in and allow it to stay awake throughout the service.

## Updating

Installed Windows builds look for new releases on GitHub when the app opens, after each service, and every six hours. They also look while waiting for a service that is more than an hour away. They never look or install during a service. Updates download in the background.

When an update is downloaded and no service is running, the control window says so, with **Restart now** (about 10 seconds) and **Later**. If you choose Later, the update installs quietly the next time Service Timer is closed while no service is running.

In Settings, Updates:

- **Check now** looks straight away (also **Help > Check for Updates**).
- **Restart to update** installs a downloaded update.
- **Automatic updates** turns the background checks on or off.

If a check fails (for example, a release that is still uploading), it tries again after 30 minutes. Service Timer keeps running the installed version and shows the error in Settings.

## Laptop checklist

- [ ] Windows display mode set to Extend (Win+P)
- [ ] Power plan: never sleep when plugged in, screen off never
- [ ] Windows Update active hours cover Sunday morning
- [ ] Notifications set to Do Not Disturb, or Focus assist on
- [ ] Service Timer set to open when Windows starts
- [ ] Laptop clock set to sync automatically
- [ ] Stage display connected and recognised
- [ ] Laptop plugged into mains power
- [ ] Test plan and start time checked

## Making a release

Releases are run by [Release Please](https://github.com/googleapis/release-please), from the Conventional Commits merged into `main`:

- `fix: ...` commits make a patch release (0.1.1 to 0.1.2); `feat: ...` commits make a minor release (0.1.1 to 0.2.0).
- After each merge, Release Please opens or updates a pull request called **chore: release x.y.z**, with the new version and the `CHANGELOG.md` entries.
- Merge that pull request when you want to ship. It tags `vx.y.z` and publishes the GitHub Release, and the Release workflow attaches the Windows installer and portable `.exe` and the Mac `.dmg` about 10 minutes later. Installed Windows copies update themselves from it.

Every push to `main` also builds the installers as downloadable workflow artifacts. Don't change the version in `package.json` by hand.

The logo lives in `build/icon.svg` (and `build/tray-template.svg` for the Mac menu bar). After changing either, run `npm run icons` on a Mac to regenerate every icon size.

## Docs

- [SPEC.md](SPEC.md): product and build spec, requirements and acceptance tests
- [design/](design/): UI mockup screens
- [AGENTS.md](AGENTS.md): rules for coding agents working in this repo

The operator guide, install steps (including the Windows SmartScreen and Mac first-open steps) and the laptop checklist will be added here in milestone 5.
