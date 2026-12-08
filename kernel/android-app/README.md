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

Open **Saplingagent (Local)**. The first launch unpacks the project and
Linux runtime, downloads the locked project dependencies and installs the
pinned Grok Build CLI from the official service. Use Settings → Configure AI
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
