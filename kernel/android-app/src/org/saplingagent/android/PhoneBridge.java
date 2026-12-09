package org.saplingagent.android;

import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Loopback HTTP bridge from the project's MCP tools to {@link PhoneControlService}.
 * Accepts only {@code POST /phone/<action>} with the app's client secret as a Bearer token.
 */
final class PhoneBridge {
    private static final String TAG = "SaplingagentPhone";
    private static final int MAX_BODY = 64 * 1024;
    /** Reading one request (line, headers, body) must finish within this time. */
    private static final long REQUEST_READ_MS = 3_000;
    /** Concurrent requests; a slow or idle client holds a slot for at most REQUEST_READ_MS. */
    private static final int WORKERS = 4;
    private final Context context;
    private final byte[] secret;
    private final ExecutorService connections = Executors.newFixedThreadPool(WORKERS);
    private ServerSocket server;

    PhoneBridge(Context context, String secret) {
        this.context = context.getApplicationContext();
        this.secret = ("Bearer " + secret).getBytes(StandardCharsets.UTF_8);
    }

    /** Starts listening on an OS-assigned loopback port and returns it. */
    int start() throws IOException {
        server = new ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"));
        Thread accept = new Thread(() -> {
            while (!server.isClosed()) {
                try {
                    Socket socket = server.accept();
                    // The read deadline starts at accept, so queued idle connections expire too.
                    long deadline = System.nanoTime() + REQUEST_READ_MS * 1_000_000L;
                    connections.execute(() -> serve(socket, deadline));
                } catch (IOException closed) {
                    return;
                }
            }
        }, "phone-bridge");
        accept.setDaemon(true);
        accept.start();
        return server.getLocalPort();
    }

    void stop() {
        try { if (server != null) server.close(); } catch (IOException ignored) { }
        connections.shutdownNow();
    }

    private void serve(Socket socket, long deadline) {
        try (Socket connection = socket) {
            checkDeadline(deadline);
            connection.setSoTimeout((int) REQUEST_READ_MS);
            InputStream input = new BufferedInputStream(connection.getInputStream());
            String requestLine = line(input, deadline);
            String authorization = null;
            int length = 0;
            for (String header = line(input, deadline); header != null && !header.isEmpty(); header = line(input, deadline)) {
                int colon = header.indexOf(':');
                if (colon < 0) continue;
                String name = header.substring(0, colon).trim().toLowerCase(Locale.ROOT);
                String value = header.substring(colon + 1).trim();
                if (name.equals("authorization")) authorization = value;
                if (name.equals("content-length")) length = Integer.parseInt(value);
            }
            String[] parts = requestLine == null ? new String[0] : requestLine.split(" ");
            if (parts.length < 2 || !parts[0].equals("POST") || !parts[1].startsWith("/phone/")) {
                reply(connection, 404, error("NOT_FOUND", "Use POST /phone/<action>."));
                return;
            }
            if (authorization == null || !MessageDigest.isEqual(secret, authorization.getBytes(StandardCharsets.UTF_8))) {
                reply(connection, 401, error("APP_CLIENT_REQUIRED", "Phone control accepts only this app's project."));
                return;
            }
            if (length < 0 || length > MAX_BODY) {
                reply(connection, 413, error("BODY_TOO_LARGE", "Request body is too large."));
                return;
            }
            byte[] body = new byte[length];
            for (int read = 0; read < length; ) {
                int count = input.read(body, read, length - read);
                if (count < 0) throw new IOException("Request body ended early.");
                read += count;
                checkDeadline(deadline);
            }
            JSONObject arguments = length == 0 ? new JSONObject() : new JSONObject(new String(body, StandardCharsets.UTF_8));
            String action = parts[1].substring("/phone/".length());
            try {
                reply(connection, 200, handle(action, arguments));
            } catch (IllegalArgumentException | IllegalStateException | JSONException failure) {
                reply(connection, 400, error("PHONE_ACTION_FAILED", String.valueOf(failure.getMessage())));
            } catch (DisabledException disabled) {
                reply(connection, 409, error("PHONE_CONTROL_DISABLED",
                    "Turn on \"Saplingagent phone control\" in Android Settings → Accessibility, then retry. phone_open_settings opens that screen."));
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
            } catch (RuntimeException failure) {
                Log.w(TAG, "Phone action failed: " + action, failure);
                reply(connection, 500, error("PHONE_ACTION_FAILED", failure.getClass().getSimpleName() + ": " + failure.getMessage()));
            }
        } catch (IOException | JSONException | NumberFormatException failure) {
            Log.w(TAG, "Phone bridge request failed: " + failure.getMessage());
        }
    }

    private static final class DisabledException extends Exception { }

    private PhoneControlService control() throws DisabledException {
        PhoneControlService service = PhoneControlService.active();
        if (service == null) throw new DisabledException();
        return service;
    }

    private JSONObject handle(String action, JSONObject in) throws JSONException, DisabledException, InterruptedException {
        switch (action) {
            case "status":
                return new JSONObject().put("enabled", PhoneControlService.active() != null)
                    .put("screenshots", Build.VERSION.SDK_INT >= 30).put("sdk", Build.VERSION.SDK_INT);
            case "open_settings":
                context.startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                return new JSONObject().put("opened", true);
            case "screen": {
                JSONObject screen = control().screen(Math.max(1, Math.min(600, in.optInt("limit", 250))));
                if (in.optBoolean("image", false)) screen.put("image", control().screenshot());
                return screen;
            }
            case "screenshot":
                return new JSONObject().put("image", control().screenshot());
            case "tap": {
                PhoneControlService service = control();
                boolean longPress = in.optBoolean("long", false);
                boolean done = in.has("node") ? service.click(in.getInt("node"), longPress)
                    : service.gesture((float) in.getDouble("x"), (float) in.getDouble("y"),
                        (float) in.getDouble("x"), (float) in.getDouble("y"), longPress ? 600 : 60);
                return new JSONObject().put("done", done);
            }
            case "swipe":
                return new JSONObject().put("done", control().gesture((float) in.getDouble("x1"), (float) in.getDouble("y1"),
                    (float) in.getDouble("x2"), (float) in.getDouble("y2"), Math.max(50, Math.min(5_000, in.optLong("ms", 300)))));
            case "scroll":
                return new JSONObject().put("done", control().scroll(in.getInt("node"), !"backward".equals(in.optString("direction"))));
            case "type":
                return new JSONObject().put("done", control().type(in.has("node") ? in.getInt("node") : null,
                    in.getString("text"), in.optBoolean("enter", false)));
            case "key":
                return new JSONObject().put("done", control().key(in.getString("key")));
            case "open":
                control().open(in.has("package") ? in.getString("package") : null, in.has("url") ? in.getString("url") : null);
                return new JSONObject().put("opened", true);
            case "apps":
                return new JSONObject().put("apps", control().apps());
            default:
                throw new IllegalArgumentException("Unknown phone action " + action);
        }
    }

    private static JSONObject error(String code, String message) {
        try {
            return new JSONObject().put("error", new JSONObject().put("code", code).put("message", message));
        } catch (JSONException impossible) {
            return new JSONObject();
        }
    }

    private static void reply(Socket connection, int status, JSONObject body) throws IOException {
        byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
        OutputStream output = connection.getOutputStream();
        output.write(("HTTP/1.1 " + status + " " + reason(status) + "\r\nContent-Type: application/json\r\nContent-Length: " + bytes.length
            + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
        output.write(bytes);
        output.flush();
    }

    private static String reason(int status) {
        switch (status) {
            case 200: return "OK";
            case 400: return "Bad Request";
            case 401: return "Unauthorized";
            case 404: return "Not Found";
            case 409: return "Conflict";
            case 413: return "Payload Too Large";
            default: return "Internal Server Error";
        }
    }

    private static void checkDeadline(long deadline) throws IOException {
        if (System.nanoTime() - deadline > 0) throw new java.net.SocketTimeoutException("Request read took too long.");
    }

    private static String line(InputStream input, long deadline) throws IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        int value;
        while ((value = input.read()) >= 0 && value != '\n') {
            if (value != '\r') buffer.write(value);
            if (buffer.size() > 8192) throw new IOException("Header line too long.");
            checkDeadline(deadline);
        }
        return value < 0 && buffer.size() == 0 ? null : buffer.toString("UTF-8");
    }
}
