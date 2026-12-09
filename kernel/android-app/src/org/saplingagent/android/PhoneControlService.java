package org.saplingagent.android;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Path;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.view.Display;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Phone control for the Agent: reads the active window's accessibility tree, performs taps,
 * swipes, typing and system keys, takes screenshots and opens apps or links. The user turns it
 * on in Android Accessibility settings; the app's local bridge forwards the Agent's requests.
 */
public final class PhoneControlService extends AccessibilityService {
    private static final int MAX_TEXT = 200;
    private static final int MAX_DEPTH = 64;
    private static volatile PhoneControlService active;
    private final List<AccessibilityNodeInfo> nodes = new ArrayList<>();

    static PhoneControlService active() { return active; }

    @Override protected void onServiceConnected() { active = this; }
    @Override public void onAccessibilityEvent(AccessibilityEvent event) { }
    @Override public void onInterrupt() { }

    @Override public boolean onUnbind(Intent intent) {
        if (active == this) active = null;
        return super.onUnbind(intent);
    }

    @Override public void onDestroy() {
        if (active == this) active = null;
        super.onDestroy();
    }

    /** Lists visible, meaningful nodes of the active window; indexes are valid until the next read. */
    synchronized JSONObject screen(int limit) throws JSONException {
        nodes.clear();
        JSONObject result = new JSONObject();
        JSONArray list = new JSONArray();
        AccessibilityNodeInfo root = getRootInActiveWindow();
        result.put("package", root == null || root.getPackageName() == null ? JSONObject.NULL : root.getPackageName().toString());
        if (root != null) walk(root, 0, list, limit);
        DisplayMetrics metrics = getResources().getDisplayMetrics();
        result.put("width", metrics.widthPixels).put("height", metrics.heightPixels);
        result.put("nodes", list).put("truncated", list.length() >= limit);
        return result;
    }

    private void walk(AccessibilityNodeInfo node, int depth, JSONArray list, int limit) throws JSONException {
        if (node == null || depth > MAX_DEPTH || list.length() >= limit) return;
        if (node.isVisibleToUser()) {
            String text = clip(node.getText());
            String description = clip(node.getContentDescription());
            boolean meaningful = text != null || description != null || node.isClickable()
                || node.isEditable() || node.isScrollable() || node.isCheckable();
            if (meaningful) {
                Rect bounds = new Rect();
                node.getBoundsInScreen(bounds);
                JSONObject entry = new JSONObject().put("i", nodes.size());
                CharSequence type = node.getClassName();
                if (type != null) {
                    String name = type.toString();
                    entry.put("type", name.substring(name.lastIndexOf('.') + 1));
                }
                if (text != null) entry.put("text", text);
                if (description != null) entry.put("desc", description);
                if (node.getViewIdResourceName() != null) entry.put("id", node.getViewIdResourceName());
                entry.put("bounds", new JSONArray().put(bounds.left).put(bounds.top).put(bounds.right).put(bounds.bottom));
                if (node.isClickable()) entry.put("click", true);
                if (node.isEditable()) entry.put("edit", true);
                if (node.isScrollable()) entry.put("scroll", true);
                if (node.isCheckable()) entry.put("checked", node.isChecked());
                if (node.isFocused()) entry.put("focused", true);
                nodes.add(node);
                list.put(entry);
            }
        }
        for (int index = 0; index < node.getChildCount(); index++) walk(node.getChild(index), depth + 1, list, limit);
    }

    private static String clip(CharSequence value) {
        if (value == null) return null;
        String text = value.toString().trim();
        if (text.isEmpty()) return null;
        return text.length() > MAX_TEXT ? text.substring(0, MAX_TEXT) + "…" : text;
    }

    synchronized AccessibilityNodeInfo node(int index) {
        if (index < 0 || index >= nodes.size()) throw new IllegalArgumentException("Unknown node " + index + "; read the screen again.");
        return nodes.get(index);
    }

    /** Clicks the node (or its nearest clickable parent); falls back to tapping its centre. */
    boolean click(int index, boolean longPress) throws InterruptedException {
        AccessibilityNodeInfo target = node(index);
        int action = longPress ? AccessibilityNodeInfo.ACTION_LONG_CLICK : AccessibilityNodeInfo.ACTION_CLICK;
        for (AccessibilityNodeInfo current = target; current != null; current = current.getParent()) {
            if ((longPress ? current.isLongClickable() : current.isClickable()) && current.performAction(action)) return true;
        }
        Rect bounds = new Rect();
        target.getBoundsInScreen(bounds);
        return gesture(bounds.exactCenterX(), bounds.exactCenterY(), bounds.exactCenterX(), bounds.exactCenterY(), longPress ? 600 : 60);
    }

    boolean gesture(float x1, float y1, float x2, float y2, long duration) throws InterruptedException {
        Path path = new Path();
        path.moveTo(x1, y1);
        if (x1 != x2 || y1 != y2) path.lineTo(x2, y2);
        GestureDescription gesture = new GestureDescription.Builder()
            .addStroke(new GestureDescription.StrokeDescription(path, 0, Math.max(1, duration))).build();
        CountDownLatch done = new CountDownLatch(1);
        AtomicBoolean completed = new AtomicBoolean();
        boolean sent = dispatchGesture(gesture, new GestureResultCallback() {
            @Override public void onCompleted(GestureDescription description) { completed.set(true); done.countDown(); }
            @Override public void onCancelled(GestureDescription description) { done.countDown(); }
        }, null);
        if (!sent) return false;
        done.await(duration + 5_000, TimeUnit.MILLISECONDS);
        return completed.get();
    }

    /** Replaces the text of the given or focused input field; optionally presses the IME action. */
    boolean type(Integer index, String text, boolean enter) {
        AccessibilityNodeInfo target = index != null ? node(index) : findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        if (target == null) throw new IllegalStateException("No input field is focused; tap one first or pass its node.");
        Bundle arguments = new Bundle();
        arguments.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
        boolean typed = target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, arguments);
        if (typed && enter && Build.VERSION.SDK_INT >= 30) {
            target.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.getId());
        }
        return typed;
    }

    boolean key(String name) {
        int action;
        switch (name) {
            case "back": action = GLOBAL_ACTION_BACK; break;
            case "home": action = GLOBAL_ACTION_HOME; break;
            case "recents": action = GLOBAL_ACTION_RECENTS; break;
            case "notifications": action = GLOBAL_ACTION_NOTIFICATIONS; break;
            case "quick_settings": action = GLOBAL_ACTION_QUICK_SETTINGS; break;
            default: throw new IllegalArgumentException("Unknown key " + name);
        }
        return performGlobalAction(action);
    }

    boolean scroll(int index, boolean forward) {
        AccessibilityNodeInfo target = node(index);
        int action = forward ? AccessibilityNodeInfo.ACTION_SCROLL_FORWARD : AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD;
        for (AccessibilityNodeInfo current = target; current != null; current = current.getParent()) {
            if (current.isScrollable() && current.performAction(action)) return true;
        }
        return false;
    }

    /** JPEG of the display scaled to at most 720 px wide; needs Android 11 or later. */
    String screenshot() throws InterruptedException {
        if (Build.VERSION.SDK_INT < 30) throw new IllegalStateException("Screenshots need Android 11 or later.");
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<String> image = new AtomicReference<>();
        AtomicReference<String> failure = new AtomicReference<>("Screenshot timed out.");
        takeScreenshot(Display.DEFAULT_DISPLAY, getMainExecutor(), new TakeScreenshotCallback() {
            @Override public void onSuccess(ScreenshotResult result) {
                try {
                    Bitmap hardware = Bitmap.wrapHardwareBuffer(result.getHardwareBuffer(), result.getColorSpace());
                    result.getHardwareBuffer().close();
                    if (hardware == null) { failure.set("Screenshot could not be read."); return; }
                    Bitmap bitmap = hardware.copy(Bitmap.Config.ARGB_8888, false);
                    hardware.recycle();
                    int width = Math.min(720, bitmap.getWidth());
                    Bitmap scaled = Bitmap.createScaledBitmap(bitmap, width,
                        Math.round(bitmap.getHeight() * (width / (float) bitmap.getWidth())), true);
                    ByteArrayOutputStream jpeg = new ByteArrayOutputStream();
                    scaled.compress(Bitmap.CompressFormat.JPEG, 70, jpeg);
                    image.set(Base64.encodeToString(jpeg.toByteArray(), Base64.NO_WRAP));
                } finally {
                    done.countDown();
                }
            }
            @Override public void onFailure(int code) {
                failure.set("Screenshot failed (code " + code + "); Android allows about one per second.");
                done.countDown();
            }
        });
        done.await(10, TimeUnit.SECONDS);
        if (image.get() == null) throw new IllegalStateException(failure.get());
        return image.get();
    }

    void open(String packageName, String url) {
        Intent intent;
        if (url != null) {
            intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            if (packageName != null) intent.setPackage(packageName);
        } else {
            intent = getPackageManager().getLaunchIntentForPackage(packageName);
            if (intent == null) throw new IllegalArgumentException("No launchable app " + packageName);
        }
        startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    JSONArray apps() throws JSONException {
        PackageManager manager = getPackageManager();
        Intent launcher = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        JSONArray list = new JSONArray();
        for (ResolveInfo info : manager.queryIntentActivities(launcher, 0)) {
            list.put(new JSONObject().put("package", info.activityInfo.packageName)
                .put("label", String.valueOf(info.loadLabel(manager))));
        }
        return list;
    }
}
