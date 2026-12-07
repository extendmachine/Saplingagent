package org.saplingagent.android;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.View;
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
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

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
    private WebView web;
    private LinearLayout connectionScreen;
    private TextView status;
    private Button start;
    private ValueCallback<Uri[]> picker;
    private boolean visible;
    private boolean probing;
    private boolean autoStart;
    private boolean pageFailed;
    private long waitingSince;
    private int loadedPort;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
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
        web.setWebViewClient(new ProjectWebClient());
        web.setWebChromeClient(new FileChooser());
        frame.addView(web, new FrameLayout.LayoutParams(-1, -1));
        connectionScreen = makeConnectionScreen();
        frame.addView(connectionScreen, new FrameLayout.LayoutParams(-1, -1));
        setContentView(frame);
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
        title.setText(R.string.app_name);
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
        start.setBackgroundTintList(ColorStateList.valueOf(Color.rgb(216, 241, 152)));
        start.setOnClickListener(view -> startProject(true));
        screen.addView(start, new LinearLayout.LayoutParams(-2, -2));
        Button termux = new Button(this);
        termux.setText(R.string.open_termux);
        termux.setOnClickListener(view -> openTermux());
        screen.addView(termux, new LinearLayout.LayoutParams(-2, -2));
        return screen;
    }

    @Override protected void onResume() {
        super.onResume();
        visible = true;
        autoStart = waitingSince == 0;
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
            RuntimeAddress found = findRuntime(expected, previous);
            handler.post(() -> {
                probing = false;
                if (!visible) return;
                updateRuntime(found);
                handler.postDelayed(poll, waitingSince != 0 ? 1_200 : 4_000);
            });
        });
    }

    private void updateRuntime(RuntimeAddress found) {
        if (found != null && found.ready) {
            waitingSince = 0;
            autoStart = false;
            getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            connectionScreen.setVisibility(View.GONE);
            if (loadedPort != found.port || pageFailed) {
                loadedPort = found.port;
                pageFailed = false;
                web.loadUrl("http://127.0.0.1:" + loadedPort + "/");
            }
            return;
        }
        pageFailed = true;
        connectionScreen.setVisibility(View.VISIBLE);
        if (waitingSince != 0 && SystemClock.elapsedRealtime() - waitingSince >= START_TIMEOUT_MS) {
            waitingSince = 0;
            autoStart = false;
            start.setEnabled(true);
            status.setText(R.string.unavailable);
            getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        } else if (waitingSince == 0 && found != null) {
            status.setText(R.string.connecting);
        } else if (waitingSince == 0 && autoStart) {
            autoStart = false;
            startProject(false);
        }
    }

    private static RuntimeAddress findRuntime(String folder, int previous) {
        RuntimeAddress current = previous == 0 ? null : probe(folder, previous);
        if (current != null) return current;
        for (int port = FIRST_PORT; port < FIRST_PORT + PORT_COUNT; port++) {
            if (port == previous) continue;
            RuntimeAddress found = probe(folder, port);
            if (found != null) return found;
        }
        return null;
    }

    private static RuntimeAddress probe(String folder, int port) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(
                "http://127.0.0.1:" + port + "/api/runtime/status").openConnection(java.net.Proxy.NO_PROXY);
            connection.setConnectTimeout(300);
            connection.setReadTimeout(450);
            connection.setInstanceFollowRedirects(false);
            if (connection.getResponseCode() != 200) return null;
            try (InputStream stream = connection.getInputStream()) {
                ByteArrayOutputStream body = new ByteArrayOutputStream();
                byte[] buffer = new byte[4096];
                int size;
                while ((size = stream.read(buffer)) != -1) {
                    if (body.size() + size > 131_072) return null;
                    body.write(buffer, 0, size);
                }
                JSONObject reply = new JSONObject(new String(body.toByteArray(), StandardCharsets.UTF_8));
                if (!folder.equals(reply.optString("projectFolderName"))
                    || reply.optString("instanceId").isEmpty()) return null;
                return new RuntimeAddress(port, "ready".equals(reply.optString("phase")));
            }
        } catch (IOException | org.json.JSONException ignored) {
            return null;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private void startProject(boolean interactive) {
        if (waitingSince != 0) return;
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
            "if termux-wake-lock; then trap termux-wake-unlock EXIT; fi; bash \"$1\" android start",
            "saplingagent", project + "/Saplingagent.sh",
        });
        try {
            if (startService(intent) == null) {
                status.setText(R.string.termux_error);
                return;
            }
            waitingSince = SystemClock.elapsedRealtime();
            status.setText(R.string.starting);
            start.setEnabled(false);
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
            Uri address = request.getUrl();
            if (!request.isForMainFrame()) return false;
            if ("http".equals(address.getScheme()) && "127.0.0.1".equals(address.getHost())
                && address.getPort() == loadedPort) return false;
            if ("https".equals(address.getScheme()) || "http".equals(address.getScheme())) {
                try { startActivity(new Intent(Intent.ACTION_VIEW, address)); }
                catch (ActivityNotFoundException ignored) { }
            }
            return true;
        }

        @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame() && visible) {
                pageFailed = true;
                status.setText(R.string.connecting);
                connectionScreen.setVisibility(View.VISIBLE);
            }
        }
    }

    private final class FileChooser extends WebChromeClient {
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
        final boolean ready;
        RuntimeAddress(int port, boolean ready) { this.port = port; this.ready = ready; }
    }
}
