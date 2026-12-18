# TVWebplayer for Apple TV and Android TV

Live TV with the guide and catch-up, sports, radio, movies, series and search, made for a TV remote. It's a
separate app from the website, but shares its code for providers, media servers, the library and watch
history (`../src`). The same app runs on Apple TV and on Android TV and Google TV: see [Android TV](#android-tv) below.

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

## Android TV

The same screens and the same JavaScript as on the Apple TV, with an Android version of the native part
(`modules/plexify-tv/android`). It runs on Android TV and Google TV 7 or later: Google TV Streamer, Chromecast with Google TV,
NVIDIA Shield, and TVs from Sony, TCL, Hisense, Philips and others. Fire TV sticks take the same APK.

### Making a signing key, once

Android only installs an update signed with the same key as the app already on the TV, so make one key and keep it safe.
With Java installed (Android Studio has it), in PowerShell:

```powershell
keytool -genkeypair -v -keystore tvwebplayer.jks -alias tvwebplayer -keyalg RSA -keysize 4096 -validity 36500
[Convert]::ToBase64String([IO.File]::ReadAllBytes("tvwebplayer.jks")) | Set-Clipboard
```

Then in the repository, **Settings → Secrets and variables → Actions → Secrets**:

| Name | Value |
|---|---|
| `ANDROIDTV_KEYSTORE_BASE64` | what the second command copied |
| `ANDROIDTV_KEYSTORE_PASSWORD` | the password you gave keytool |
| `ANDROIDTV_KEY_ALIAS` | `tvwebplayer` (only needed if you chose another) |
| `ANDROIDTV_KEY_PASSWORD` | only if you gave the key a password of its own |

### Making a release

Push a tag that starts with `androidtv-`, a new one each time:

```powershell
git tag androidtv-1; git push origin androidtv-1
```

Once this is on `main`, **Actions → Android TV → Run workflow** does the same. In about 20 minutes a GitHub release appears
with the APKs: `TVWebplayer-….apk` works on every TV; the `-64bit` and `-32bit` ones are smaller. The `.aab` is for the
Google Play Console, if you publish it there.

Each release also replaces the files on the **androidtv-latest** release, so these links always give the newest APK:

- `https://iptvpro.vercel.app/apk`, short enough to type on a TV remote
- `https://github.com/alex-vincent/tvwebplayer/releases/download/androidtv-latest/TVWebplayer.apk` (every TV)
- the same with `TVWebplayer-64bit.apk` or `TVWebplayer-32bit.apk`

### Installing it on a TV

- **Downloader** (free, in the TV's app store): turn on **Settings → Device Preferences → Security & restrictions →
  Unknown sources** for Downloader, then open `iptvpro.vercel.app/apk` in it.
- **From a computer**: turn on **Developer options** (Settings → Device Preferences → About → press **Build** 7 times) and
  **Network debugging**, then `adb connect <TV's address>` and `adb install -r TVWebplayer.apk`.

An update installs over the app as it is, keeping logins, favorites and history.

### How it differs from the Apple TV app

- Videos play with the TV's own decoders (Media3), which pass HDR, Dolby Vision and Dolby sound through to the TV. What
  the TV can't decode (MPEG-2 on some TVs, MP2 and DTS sound) plays with VLC instead, without asking.
- There's no ShazamKit: songs on the radio are found the way the website finds them, with the signature made natively
  (`SongSignature.kt`, checked against the website's to the byte by `SongSignatureTest`).
- Remotes' Channel Up and Down change channel, as Page Up and Down do on the website. Play, Pause, Rewind and
  Fast-forward do what they say.
- The app is laid out for a screen 1920 points wide, as on the Apple TV, whatever the TV (`TvScale.kt`).

To build it yourself you need Node 22, Java 21 and the Android SDK:

```powershell
cd appletv; npm install
$env:EXPO_TV=1; npx expo prebuild --platform android
cd android; ./gradlew assembleRelease     # app/build/outputs/apk/release
./gradlew :plexify-tv:testReleaseUnitTest  # guide reader and song signatures
```

After changing `src/utils/shazam.js`, run `node tests/android/signature-fixture.mjs` so the test checks against the new one.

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
