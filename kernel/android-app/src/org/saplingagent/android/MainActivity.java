package org.saplingagent.android;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.os.PowerManager;
import android.provider.Settings;
import android.os.SystemClock;
import android.system.ErrnoException;
import android.system.OsConstants;
import android.view.Gravity;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.io.File;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import static org.saplingagent.android.RuntimeRecovery.Action;
import static org.saplingagent.android.RuntimeRecovery.Health;

public final class MainActivity extends Activity {
    private static final String TERMUX = "com.termux";
    private static final String COMMAND = TERMUX + ".RUN_COMMAND";
    private static final String TERMUX_FILES = "/data/data/com.termux/files";
    private static final String PERMISSION = TERMUX + ".permission.RUN_COMMAND";
    private static final long START_TIMEOUT_MS = 90_000;
    private static final int FIRST_PORT = 5173;
    private static final int PORT_COUNT = 12;
    private static final int PICK_FILE = 1;
    private static final int ALLOW_START = 2;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService network = Executors.newSingleThreadExecutor();
    private final RuntimeRecovery recovery = new RuntimeRecovery();
    private WebView web;
    private LinearLayout connectionScreen;
    private TextView status;
    private TextView reconnecting;
    private Button start;
    private ValueCallback<Uri[]> picker;
    private boolean visible;
    private boolean probing;
    private boolean pageFailed;
    private long waitingSince;
    private int loadedPort;
    private String loadedInstance;
    private boolean standalone;
    // Standalone only: the app-private secret the local project requires on every request.
    private String clientCookie;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        standalone = getResources().getBoolean(R.bool.standalone);
        getWindow().setStatusBarColor(Color.rgb(247, 249, 245));
        getWindow().setNavigationBarColor(Color.rgb(247, 249, 245));
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);

        FrameLayout frame = new FrameLayout(this);
        web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        // Settings, AI setup and provider sign-in use target=_blank/window.open. Route each
        // through onCreateWindow: local pages load here, sign-in sites open the system browser.
        web.getSettings().setSupportMultipleWindows(true);
        web.getSettings().setJavaScriptCanOpenWindowsAutomatically(true);
        if (standalone) {
            try {
                clientCookie = "sapling_client=" + StandaloneRuntime.clientSecret(this);
                CookieManager cookies = CookieManager.getInstance();
                cookies.setAcceptCookie(true);
                // Host-only cookie: WebView sends it to every 127.0.0.1 port, including AI settings.
                cookies.setCookie("http://127.0.0.1", clientCookie + "; Path=/; HttpOnly; SameSite=Strict");
                cookies.flush();
            } catch (IOException failure) {
                clientCookie = null;
            }
            // Lets the page show Android-only guidance such as the keep-screen-on reminder.
            web.getSettings().setUserAgentString(web.getSettings().getUserAgentString() + " SaplingagentAndroid/1");
        }
        web.setWebViewClient(new ProjectWebClient());
        web.setWebChromeClient(new FileChooser());
        frame.addView(web, new FrameLayout.LayoutParams(-1, -1));
        reconnecting = new TextView(this);
        reconnecting.setText(R.string.reconnecting);
        reconnecting.setTextColor(Color.rgb(21, 62, 45));
        reconnecting.setBackgroundColor(Color.rgb(238, 246, 225));
        reconnecting.setPadding(dp(12), dp(8), dp(12), dp(8));
        reconnecting.setGravity(Gravity.CENTER);
        reconnecting.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        reconnecting.setVisibility(View.GONE);
        frame.addView(reconnecting, new FrameLayout.LayoutParams(-1, -2, Gravity.TOP));
        connectionScreen = makeConnectionScreen();
        frame.addView(connectionScreen, new FrameLayout.LayoutParams(-1, -1));
        setContentView(frame);
        if (standalone && state == null) askToRunInBackground();
    }

    /**
     * Phone vendors freeze apps shortly after the screen turns off even with a foreground service,
     * which also drops wake locks and network. Ask once per install to be exempt from battery
     * optimization, and point to the app's settings for vendor "background activity" switches.
     */
    private void askToRunInBackground() {
        PowerManager power = getSystemService(PowerManager.class);
        if (power == null || power.isIgnoringBatteryOptimizations(getPackageName())) return;
        android.content.SharedPreferences preferences = getSharedPreferences("android-app", MODE_PRIVATE);
        if (preferences.getBoolean("background-asked", false)) return;
        preferences.edit().putBoolean("background-asked", true).apply();
        Uri self = Uri.fromParts("package", getPackageName(), null);
        new AlertDialog.Builder(this)
            .setTitle(R.string.background_title)
            .setMessage(R.string.background_message)
            .setPositiveButton(R.string.background_allow, (dialog, which) ->
                openSettings(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, self)))
            .setNeutralButton(R.string.background_settings, (dialog, which) ->
                openSettings(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, self)))
            .setNegativeButton(R.string.background_later, null)
            .show();
    }

    private void openSettings(Intent intent) {
        try {
            startActivity(intent);
        } catch (ActivityNotFoundException | SecurityException failure) {
            try {
                startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.fromParts("package", getPackageName(), null)));
            } catch (ActivityNotFoundException ignored) {
                // No settings screen: the app still runs while it stays in the foreground.
            }
        }
    }

    private LinearLayout makeConnectionScreen() {
        LinearLayout screen = new LinearLayout(this);
        screen.setOrientation(LinearLayout.VERTICAL);
        screen.setGravity(Gravity.CENTER);
        screen.setPadding(dp(28), dp(24), dp(28), dp(24));
        screen.setBackgroundColor(Color.rgb(247, 249, 245));
        ImageView icon = new ImageView(this);
        icon.setImageResource(R.drawable.ic_sapling);
        screen.addView(icon, new LinearLayout.LayoutParams(dp(68), dp(68)));
        TextView title = new TextView(this);
        title.setText(standalone ? R.string.standalone_name : R.string.app_name);
        title.setTextSize(26);
        title.setTextColor(Color.rgb(21, 62, 45));
        title.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams space = new LinearLayout.LayoutParams(-1, -2);
        space.topMargin = dp(14);
        screen.addView(title, space);
        status = new TextView(this);
        status.setTextSize(16);
        status.setGravity(Gravity.CENTER);
        status.setText(R.string.connecting);
        screen.addView(status);
        start = new Button(this);
        start.setText(R.string.start);
        start.setEnabled(false);
        start.setBackgroundTintList(ColorStateList.valueOf(Color.rgb(216, 241, 152)));
        start.setOnClickListener(view -> startProject(true));
        screen.addView(start, new LinearLayout.LayoutParams(-2, -2));
        if (!standalone) {
            Button termux = new Button(this);
            termux.setText(R.string.open_termux);
            termux.setOnClickListener(view -> openTermux());
            screen.addView(termux, new LinearLayout.LayoutParams(-2, -2));
        }
        return screen;
    }

    @Override protected void onResume() {
        super.onResume();
        visible = true;
        recovery.resumed();
        web.onResume();
        handler.removeCallbacks(poll);
        handler.post(poll);
    }

    @Override protected void onPause() {
        visible = false;
        handler.removeCallbacks(poll);
        web.onPause();
        super.onPause();
    }

    @Override protected void onStop() {
        // The display may be turning off: let the service confirm AI work before the CPU sleeps.
        if (standalone) StandaloneService.checkBeforeSuspend();
        super.onStop();
    }

    @Override protected void onDestroy() {
        visible = false;
        handler.removeCallbacksAndMessages(null);
        network.shutdownNow();
        if (picker != null) picker.onReceiveValue(null);
        web.destroy();
        super.onDestroy();
    }

    private final Runnable poll = this::checkRuntime;

    private void checkRuntime() {
        if (!visible || probing) return;
        probing = true;
        String expected = getString(R.string.project_folder);
        int previous = loadedPort;
        network.execute(() -> {
            RuntimeAddress found = standalone ? findOwnedRuntime(expected) : findRuntime(expected, previous, null);
            handler.post(() -> {
                probing = false;
                if (!visible) return;
                updateRuntime(found);
                handler.postDelayed(poll, waitingSince != 0 ? 1_200 : 4_000);
            });
        });
    }

    private void updateRuntime(RuntimeAddress found) {
        boolean hasPage = loadedPort != 0 && !pageFailed;
        Action action = recovery.observe(found.health, hasPage);
        if (action == Action.SHOW_PAGE) {
            finishWaiting();
            reconnecting.setVisibility(View.GONE);
            connectionScreen.setVisibility(View.GONE);
            if (loadedPort != found.port || !found.instance.equals(loadedInstance) || pageFailed) {
                loadedPort = found.port;
                loadedInstance = found.instance;
                pageFailed = false;
                web.loadUrl("http://127.0.0.1:" + loadedPort + "/");
            }
            return;
        }
        if (action == Action.FAILED) {
            finishWaiting();
            showStatus(standalone ? R.string.local_failed : R.string.start_failed, standalone);
            return;
        }
        if (standalone && waitingSince != 0) {
            switch (StandaloneService.phase) {
                case PREPARING: showStatus(R.string.local_preparing, false); return;
                case RUNNING: showStatus(R.string.local_starting, false); return;
                case FAILED:
                case STOPPED:
                    finishWaiting();
                    showStatus(R.string.local_failed, true);
                    return;
                default: break;
            }
        }
        if (waitingSince != 0) {
            if (SystemClock.elapsedRealtime() - waitingSince < START_TIMEOUT_MS) return;
            finishWaiting();
            showStatus(R.string.unavailable, found.health == Health.ABSENT);
            return;
        }
        switch (action) {
            case KEEP_PAGE:
                break;
            case START:
                showStatus(R.string.connecting, true);
                startProject(false);
                break;
            case STOPPED:
                showStatus(R.string.stopped, true);
                break;
            case RECONNECTING:
            case CONNECTING:
                if (hasPage) {
                    connectionScreen.setVisibility(View.GONE);
                    reconnecting.setVisibility(View.VISIBLE);
                } else {
                    showStatus(action == Action.CONNECTING ? R.string.connecting : R.string.reconnecting, false);
                }
                break;
            default:
                break;
        }
    }

    private void finishWaiting() {
        waitingSince = 0;
        getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    private void showStatus(int message, boolean canStart) {
        reconnecting.setVisibility(View.GONE);
        connectionScreen.setVisibility(View.VISIBLE);
        status.setText(message);
        start.setEnabled(canStart);
    }

    private RuntimeAddress findOwnedRuntime(String folder) {
        File receipt = new File(getFilesDir(), folder + "/.runtime/runtime-address.json");
        try {
            if (!receipt.isFile() || receipt.length() > 16_384) return RuntimeAddress.absent();
            JSONObject address = new JSONObject(new String(Files.readAllBytes(receipt.toPath()), StandardCharsets.UTF_8));
            JSONObject ports = address.getJSONObject("ports");
            int port = ports.getInt("frontPort");
            if (port < 1024 || port > 65535) return RuntimeAddress.absent();
            RuntimeAddress found = probe(folder, port, clientCookie);
            if (found.isProject()) {
                return found.instance.equals(address.getString("instanceId")) ? found : RuntimeAddress.absent();
            }
            // A forced stop can leave a receipt behind. Only a running service
            // can own that gateway when the saved listener no longer answers.
            return StandaloneService.phase == StandaloneService.Phase.RUNNING ? found : RuntimeAddress.absent();
        } catch (IOException | org.json.JSONException failure) {
            return StandaloneService.phase == StandaloneService.Phase.RUNNING
                ? RuntimeAddress.uncertain() : RuntimeAddress.absent();
        }
    }

    private static RuntimeAddress findRuntime(String folder, int previous, String cookie) {
        RuntimeAddress current = previous == 0 ? RuntimeAddress.absent() : probe(folder, previous, cookie);
        if (current.isProject()) return current;
        boolean uncertain = current.health == Health.UNCERTAIN;
        for (int port = FIRST_PORT; port < FIRST_PORT + PORT_COUNT; port++) {
            if (port == previous) continue;
            RuntimeAddress found = probe(folder, port, cookie);
            if (found.isProject()) return found;
            uncertain |= found.health == Health.UNCERTAIN;
        }
        return uncertain ? RuntimeAddress.uncertain() : RuntimeAddress.absent();
    }

    private static RuntimeAddress probe(String folder, int port, String cookie) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(
                "http://127.0.0.1:" + port + "/api/runtime/status").openConnection(java.net.Proxy.NO_PROXY);
            connection.setConnectTimeout(500);
            connection.setReadTimeout(1_500);
            connection.setInstanceFollowRedirects(false);
            if (cookie != null) connection.setRequestProperty("Cookie", cookie);
            int responseCode = connection.getResponseCode();
            if (responseCode != 200) {
                return responseCode >= 500 ? RuntimeAddress.uncertain() : RuntimeAddress.absent();
            }
            try (InputStream stream = connection.getInputStream()) {
                ByteArrayOutputStream body = new ByteArrayOutputStream();
                byte[] buffer = new byte[4096];
                int size;
                while ((size = stream.read(buffer)) != -1) {
                    if (body.size() + size > 131_072) return RuntimeAddress.uncertain();
                    body.write(buffer, 0, size);
                }
                JSONObject reply = new JSONObject(new String(body.toByteArray(), StandardCharsets.UTF_8));
                if (!folder.equals(reply.optString("projectFolderName"))
                    || reply.optString("instanceId").isEmpty()) return RuntimeAddress.absent();
                String phase = reply.optString("phase");
                Health health = "ready".equals(phase) ? Health.READY
                    : "failed".equals(phase) ? Health.FAILED : Health.STARTING;
                return new RuntimeAddress(port, reply.optString("instanceId"), health);
            }
        } catch (IOException failure) {
            return refusedConnection(failure) ? RuntimeAddress.absent() : RuntimeAddress.uncertain();
        } catch (org.json.JSONException ignored) {
            return RuntimeAddress.uncertain();
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static boolean refusedConnection(IOException failure) {
        for (Throwable cause = failure; cause != null; cause = cause.getCause()) {
            if (cause instanceof ErrnoException && ((ErrnoException) cause).errno == OsConstants.ECONNREFUSED) {
                return true;
            }
            if (cause instanceof java.net.ConnectException && cause.getMessage() != null) {
                String detail = cause.getMessage().toLowerCase(Locale.ROOT);
                if (detail.contains("econnrefused") || detail.contains("connection refused")) return true;
            }
        }
        return false;
    }

    private void startProject(boolean interactive) {
        if (waitingSince != 0) return;
        if (standalone) {
            try {
                startForegroundService(new Intent(this, StandaloneService.class));
                waitingSince = SystemClock.elapsedRealtime();
                showStatus(R.string.local_starting, false);
            } catch (IllegalStateException | SecurityException failure) {
                showStatus(R.string.local_failed, true);
            }
            return;
        }
        if (getPackageManager().getLaunchIntentForPackage(TERMUX) == null) {
            status.setText(R.string.termux_missing);
            return;
        }
        if (checkSelfPermission(PERMISSION) != PackageManager.PERMISSION_GRANTED) {
            status.setText(R.string.permission_needed);
            if (interactive) requestPermissions(new String[] { PERMISSION }, ALLOW_START);
            return;
        }
        String project = TERMUX_FILES + "/home/" + getString(R.string.project_folder);
        Intent intent = new Intent(COMMAND).setClassName(TERMUX, TERMUX + ".app.RunCommandService");
        intent.putExtra(COMMAND + "_PATH", TERMUX_FILES + "/usr/bin/bash");
        intent.putExtra(COMMAND + "_WORKDIR", project);
        intent.putExtra(COMMAND + "_BACKGROUND", true);
        intent.putExtra(COMMAND + "_ARGUMENTS", new String[] {
            "-c",
            "termux-wake-lock || true; exec bash \"$1\" android start",
            "saplingagent", project + "/Saplingagent.sh",
        });
        try {
            if (startService(intent) == null) {
                status.setText(R.string.termux_error);
                return;
            }
            waitingSince = SystemClock.elapsedRealtime();
            showStatus(R.string.starting, false);
            getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        } catch (SecurityException | IllegalStateException failure) {
            status.setText(R.string.termux_error);
        }
    }

    private void openTermux() {
        Intent intent = getPackageManager().getLaunchIntentForPackage(TERMUX);
        if (intent == null) status.setText(R.string.termux_missing);
        else startActivity(intent);
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] result) {
        super.onRequestPermissionsResult(request, permissions, result);
        if (request == ALLOW_START && result.length > 0 && result[0] == PackageManager.PERMISSION_GRANTED) {
            startProject(false);
        }
    }

    @Override public void onBackPressed() {
        if (connectionScreen.getVisibility() == View.GONE && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == PICK_FILE && picker != null) {
            picker.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
            picker = null;
        }
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }

    private final class ProjectWebClient extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (!request.isForMainFrame()) return false;
            Uri address = request.getUrl();
            if (inApp(address)) return false;
            openOutside(address);
            return true;
        }

        @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame() && visible) {
                pageFailed = true;
                showStatus(R.string.reconnecting, false);
            }
        }
    }

    /**
     * Local project pages stay in this WebView. Standalone pages on other local ports
     * (AI settings, kernel maintenance) also stay: an external browser lacks the app cookie.
     */
    private boolean inApp(Uri address) {
        return "http".equals(address.getScheme()) && "127.0.0.1".equals(address.getHost())
            && (address.getPort() == loadedPort || standalone);
    }

    private void openOutside(Uri address) {
        if (!"https".equals(address.getScheme()) && !"http".equals(address.getScheme())) return;
        try { startActivity(new Intent(Intent.ACTION_VIEW, address)); }
        catch (ActivityNotFoundException ignored) { }
    }

    private final class FileChooser extends WebChromeClient {
        @Override public boolean onCreateWindow(WebView view, boolean dialog, boolean userGesture, Message result) {
            // A throwaway WebView receives the new window's first navigation; nothing renders in it.
            WebView popup = new WebView(MainActivity.this);
            popup.setWebViewClient(new WebViewClient() {
                @Override public boolean shouldOverrideUrlLoading(WebView ignored, WebResourceRequest request) {
                    Uri address = request.getUrl();
                    if (inApp(address)) web.loadUrl(address.toString());
                    else openOutside(address);
                    handler.post(popup::destroy);
                    return true;
                }
            });
            WebView.WebViewTransport transport = (WebView.WebViewTransport) result.obj;
            transport.setWebView(popup);
            result.sendToTarget();
            return true;
        }


        @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                                   FileChooserParams params) {
            if (picker != null) picker.onReceiveValue(null);
            picker = callback;
            try { startActivityForResult(params.createIntent(), PICK_FILE); }
            catch (ActivityNotFoundException failure) {
                picker.onReceiveValue(null);
                picker = null;
            }
            return true;
        }
    }

    private static final class RuntimeAddress {
        final int port;
        final String instance;
        final Health health;
        RuntimeAddress(int port, String instance, Health health) {
            this.port = port;
            this.instance = instance;
            this.health = health;
        }
        boolean isProject() { return port != 0; }
        static RuntimeAddress absent() { return new RuntimeAddress(0, "", Health.ABSENT); }
        static RuntimeAddress uncertain() { return new RuntimeAddress(0, "", Health.UNCERTAIN); }
    }
}
