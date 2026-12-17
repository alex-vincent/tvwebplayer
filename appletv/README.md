# TVWebplayer for Apple TV

Live TV with the guide and catch-up, sports, radio, movies, series and search, made for the Apple TV remote. It's a
separate app from the website, but shares its code for providers, media servers, the library and watch
history (`../src`).

## Getting it on TestFlight

You need a paid Apple Developer account. Builds are made on GitHub's Macs, so you don't need one.

**1. Register the app's id.** At [developer.apple.com → Identifiers](https://developer.apple.com/account/resources/identifiers/list)
press **+**, choose **App IDs → App**, and enter:
- Description: `TVWebplayer Apple TV`
- Bundle ID (Explicit): `com.tvwebplayer.appletv`

Leave the capabilities as they are, but under **App Services** turn on **ShazamKit**, which names the songs on the radio. (Without it
the app asks Shazam the way the website does.) If that id is taken, choose another and add it in step 4.

**2. Create the app.** At [App Store Connect → Apps](https://appstoreconnect.apple.com/apps) press **+ → New App**: platform **tvOS**,
any free name (names are unique across the App Store), the bundle id from step 1, and any SKU, such as `tvwebplayer`.

**3. Make a key for uploads.** At [App Store Connect → Users and Access → Integrations → App Store Connect API](https://appstoreconnect.apple.com/access/integrations/api)
press **+** to generate a **Team key** with **Admin** access (signing needs Admin). Download the `.p8` file: Apple only offers it once.
Note its **Key ID** and the **Issuer ID** above the list.

**4. Give GitHub the settings.** In the repository, **Settings → Secrets and variables → Actions**:

| Where | Name | Value |
|---|---|---|
| Secrets | `APPSTORE_KEY_ID` | the Key ID |
| Secrets | `APPSTORE_ISSUER_ID` | the Issuer ID |
| Secrets | `APPSTORE_KEY` | everything in the `.p8` file, opened in Notepad |
| Secrets | `TMDB_API_KEY` | a [TMDB](https://www.themoviedb.org/settings/api) API key or read access token, for descriptions, logos and cast |
| Variables | `APPLE_TEAM_ID` | from [developer.apple.com → Membership details](https://developer.apple.com/account#MembershipDetailsCard) |
| Variables | `APPLETV_BUNDLE_ID` | only if you chose another id in step 1 |

**5. Send a build.** Push a tag that starts with `appletv-`, a new one each time:

```powershell
git tag appletv-1; git push origin appletv-1
```

Once this is on `main`, **Actions → Apple TV → Run workflow** does the same. Apple takes up to half an hour to process a build.

**6. Install it.** In App Store Connect → your app → **TestFlight**, add an **internal group** with yourself in it. Then install
**TestFlight** from the App Store on the Apple TV, signed in with the same Apple account. Internal testers need no review from Apple.

A TestFlight build stops working after 90 days; send another before then.

## Working on it

```powershell
cd appletv; npm install
node tests/mock-server.mjs C:\path\to\test-videos   # a made-up provider on port 5299; any login works
npm run web                                         # the screens in a desktop browser, with pretend video
```

For TMDB's details, put `TMDB_API_KEY=…` in `appletv/.env.local` (not committed). It's built into the app, which asks TMDB
directly; anyone with the app could dig it out. Without a key the app asks through the website.

In the browser, the arrow keys are the remote, Enter is its middle and Esc is Back.

- `app/screens`: the pages. `app/ui`: focus, buttons, cards. `app/data`: the library, guide and rows.
- `app/shims`: Apple TV versions of the website's browser-only modules, swapped in by `metro.config.js`.
- `modules/plexify-tv`: the native part. [AetherEngine](https://github.com/superuser404notfound/AetherEngine) plays everything
  (`app/AetherPlayback.swift`), radio included, with HDR and Dolby passed to the TV and broadcast TV deinterlaced. Don't add VLC
  beside it: each brings its own FFmpeg, and they clash.
- `plugins/aether-engine.js` adds AetherEngine to the generated Xcode project, and pins its version. It needs Xcode 27 and tvOS 17.4.
- tvOS may empty the app's storage. Logins, favorites and watch history are kept where it can't; channels and guides load again.

Commits with `[simulator]` in the message build the app on a Mac and go through it with the remote in an Apple TV simulator
(`tests/remote`); screenshots are in the run's artifacts. Mac minutes are limited on a private repository.
