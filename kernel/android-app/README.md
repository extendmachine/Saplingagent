# Saplingagent Android launcher

The standalone ARM64 APK hosts Debian 12, Node.js and the project in its own
Android app storage. The Termux launcher is also available for an existing
Termux project. Both display the local gateway in Android WebView.

## Standalone APK

Build a locally signed APK from a committed source revision with an ARM64
Linux Docker runner, `bsdtar`, Node, JDK 17+, Android SDK 35 and Build-Tools 36.0.0.

```bash
bash kernel/android-app/build-standalone.sh HEAD
adb install -r dist/Saplingagent-Android-Standalone.apk
```

The build prepares the project inside the ARM64 Debian container at the same
path the app uses in PRoot (`/opt/saplingagent/Saplingagent`): `standalone/start.sh
<project> prepare` installs the pinned Grok Build CLI and runs
`ensure-dependencies` (locked npm dependencies of every service plus the AI
tools). Download caches, temporary/lock state and `local-secrets/` are removed
before packing, and recorded tool mtimes are rounded to whole seconds so the
phone's readiness check matches after extraction. The APK is about 430 MB
(1.0.4: 428 MB) and needs roughly 1.5 GB of free app storage once unpacked.

Open **Saplingagent (Local)**. A fresh install unpacks the project and Linux
runtime and starts without downloading dependencies or the Grok CLI, so the
first launch works offline. An app updated over an older install keeps its
already unpacked project and runtime, which then install what they are
missing as before. Use Settings → Configure AI
to connect an account. The APK carries no user account or history. It can be
installed alongside the Termux launcher and starts a separate app-private
project. Reinstall with the same signing key to keep that project. Uninstalling
the app deletes its Android app storage. Model usage needs internet access.

The Android foreground service owns the Linux process and keeps running when
the WebView is backgrounded. Device battery policy can still suspend or stop
the service. Opening the app reconnects to the existing gateway or starts the
saved project. Logs are app-private under `files/logs/android-runtime/`.
The packaged PRoot executables and Debian image are documented in
[runtime sources](standalone/REFERENCES.md).

### App-only access, AI wake lock and version code

- The APK keeps a random secret in its private storage and passes it to the
  project as `SAPLING_CLIENT_SECRET`. The WebView presents it as a cookie, so the
  local project refuses requests from every other app on the phone, even ones
  that forge browser headers. AI settings and kernel maintenance pages open
  inside the app for the same reason. A project extracted by an older APK keeps
  its original kernel code and does not enforce this check (one kernel per
  install); install the new APK on a fresh app to get it.
- While any AI run is active, the foreground service holds a partial wake lock
  and releases it only after the project reports that all runs finished
  (renewed every 5 seconds, at most 10 minutes past the last confirmation).
  The chat shows a reminder to keep the screen on, because OEM battery policies
  can still pause the app.
- Vendor freezers (for example ColorOS "Hans") freeze the app a few seconds
  after the screen turns off despite the foreground service: they drop its
  wake locks and network, which stalls first-launch `npm ci` and AI runs. On the
  first launch the standalone app asks once to ignore battery optimization
  (`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`) and offers the app's settings page
  for vendor "Allow background activity" switches. If you skipped it, open the
  system app settings → Battery yourself.
- `versionCode` is derived from `kernel/manifest.json`
  (`MAJOR*1000000 + MINOR*10000 + PATCH*100 + launcher_revision`; 1.0.3 →
  1000300). Raise `launcher_revision` in `build.sh` for a launcher-only rebuild.
- Settings → Configure AI opens the AI setup page automatically and returns
  to the chat when you finish. Sign-in links (Codex/ChatGPT) open the system
  browser. Grok Build has no in-app sign-in: import its account file. These page
  changes are part of the project kernel, so an app extracted by an older APK
  needs a fresh install to get them.
- Android 13+ shows the service notification only after the user allows
  notifications. The APK does not request this permission yet.

### Phone control (standalone only)

The standalone APK has an accessibility service, "Saplingagent phone control",
that lets the project's AI operate other apps (for example a browser) when you
ask it to. Turn it on in Android Settings → Accessibility → Saplingagent phone
control. Sideloaded apps on Android 13+ may first need App info → ⋮ → "Allow
restricted settings". It can read everything on screen, including typed
passwords; turn it off when you do not use it.

- The foreground service runs a loopback HTTP bridge on an OS-assigned port,
  writes the port to `files/.android-runtime/phone-bridge` and binds that file
  into PRoot at `/run/saplingagent-phone-bridge`. Requests are
  `POST /phone/<action>` with `Authorization: Bearer <app client secret>`;
  anything else returns 401 `APP_CLIENT_REQUIRED` or 404.
- The port file is emptied before the bridge starts, when it fails to start and
  when the service stops, so the MCP tools never send the secret to a port the
  app no longer owns; an empty file makes them report `PHONE_UNAVAILABLE`.
- Each request (line, headers and body) must arrive within 3 seconds of being
  accepted; four requests are served at a time, so idle local connections cannot
  hold phone control for long.
- Actions: `status`, `open_settings`, `screen` (accessibility tree of the active
  window, optional screenshot), `screenshot` (Android 11+), `tap`, `swipe`,
  `scroll`, `type`, `key`, `open` (app package or URL), `apps`. When the service
  is off, actions other than `status`/`open_settings` return 409
  `PHONE_CONTROL_DISABLED`.
- The project's MCP server registers matching `phone_*` tools only when the
  bridge file exists, so desktop and Termux catalogs are unchanged (see
  `backend/mcp-runtime/CONTRACT.md`).
- The MCP tools are project (application) code: an app extracted by an older APK
  needs a fresh install, or the AI can copy the new MCP files into its project.

## Termux launcher build and signing

Use a JDK 17 or later, Android SDK Platform 35, Build-Tools 36.0.0 and Node.
From the project root, pass the exact name of the installed project folder.

```bash
bash kernel/android-app/build.sh Saplingagent-Android-1.0.3-80c52b89
```

The default output is `dist/Saplingagent-Android.apk`. An optional second
argument changes the output path. Set `SAPLING_ANDROID_JDK` and
`SAPLING_ANDROID_SDK` when the toolchains are outside their standard locations.
The generated private signing key and password file stay in
`local-secrets/android/`. Keep the key for later updates to this app.

## Phone setup

Install and configure the phone project using the
[Android guide](../../docs/android-install.html). The launcher can connect to
the running project as soon as you open it. For one-tap startup from a stopped
project, set `allow-external-apps = true` in `~/.termux/termux.properties` in
Termux, run `termux-reload-settings`, and grant the Saplingagent app the Termux
command permission when prompted. Termux grants this permission per app.

When the launcher starts the backend, it asks Termux to hold its service wake
lock. The wake lock is shared by Termux sessions, so a launcher attempt does
not release it when the attempt ends. You can release it from Termux when
finished. The launcher only issues the startup command for the configured
project folder. The app checks the project identity in the existing
loopback runtime status, then connects to its local gateway. Account credentials
stay in the installed project. See the
[Termux command documentation](https://github.com/termux/termux-app/wiki/RUN_COMMAND-Intent)
and [Android signing documentation](https://developer.android.com/studio/publish/app-signing).

On devices that pause Termux when the launcher is foreground, allow Termux to
run in the background in the phone's app battery settings. The Saplingagent
app uses the existing project gateway at the default port 5173 or a nearby
port selected by that gateway.

The launcher keeps the chat page open during short loopback timeouts. A
longer delay shows a reconnection message and preserves the page. A cold
launch asks Termux to start only after two checks confirm that the project
has no listener. An already opened app offers an explicit restart when the
backend has stopped.
