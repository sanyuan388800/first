package com.sanyuan388800.qiangzhong;

import android.Manifest;
import android.app.Activity;
import android.app.AppOpsManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Process;
import android.provider.Settings;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

public class MainActivity extends Activity {
    private static final int NOTIFICATION_REQUEST = 1001;
    private WebView webView;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.rgb(244, 243, 240));
        webView = new WebView(this);
        webView.setBackgroundColor(Color.rgb(244, 243, 240));
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowFileAccessFromFileURLs(true);
        settings.setAllowUniversalAccessFromFileURLs(true);
        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient());
        webView.addJavascriptInterface(new Bridge(), "AndroidBridge");
        setContentView(webView);
        webView.loadUrl("file:///android_asset/www/index.html");
    }

    @Override
    public void onBackPressed() {
        super.onBackPressed();
    }

    private SharedPreferences prefs() {
        return getSharedPreferences("qiangzhong", MODE_PRIVATE);
    }

    private boolean hasUsageAccess() {
        AppOpsManager appOps = (AppOpsManager) getSystemService(Context.APP_OPS_SERVICE);
        int mode;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            mode = appOps.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), getPackageName());
        } else {
            mode = appOps.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), getPackageName());
        }
        return mode == AppOpsManager.MODE_ALLOWED;
    }

    private boolean hasNotificationPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true;
        return checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    private final class Bridge {
        @JavascriptInterface
        public String getInfo() {
            try {
                JSONObject info = new JSONObject();
                info.put("deviceName", Build.MANUFACTURER + " " + Build.MODEL);
                info.put("androidVersion", Build.VERSION.RELEASE);
                info.put("hasUsageAccess", hasUsageAccess());
                info.put("hasNotificationPermission", hasNotificationPermission());
                return info.toString();
            } catch (Exception error) {
                return "{}";
            }
        }

        @JavascriptInterface
        public boolean hasUsageAccess() {
            return MainActivity.this.hasUsageAccess();
        }

        @JavascriptInterface
        public boolean hasNotificationPermission() {
            return MainActivity.this.hasNotificationPermission();
        }

        @JavascriptInterface
        public void openUsageAccessSettings() {
            runOnUiThread(() -> startActivity(new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)));
        }

        @JavascriptInterface
        public void requestNotificationPermission() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !hasNotificationPermission()) {
                    requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATION_REQUEST);
                }
            });
        }

        @JavascriptInterface
        public String getInstalledApps() {
            List<JSONObject> rows = new ArrayList<>();
            PackageManager pm = getPackageManager();
            Intent intent = new Intent(Intent.ACTION_MAIN);
            intent.addCategory(Intent.CATEGORY_LAUNCHER);
            List<ResolveInfo> resolved = pm.queryIntentActivities(intent, 0);
            Set<String> seen = new HashSet<>();
            for (ResolveInfo info : resolved) {
                if (info.activityInfo == null) continue;
                String packageName = info.activityInfo.packageName;
                if (getPackageName().equals(packageName) || !seen.add(packageName)) continue;
                try {
                    JSONObject row = new JSONObject();
                    row.put("packageName", packageName);
                    row.put("label", String.valueOf(info.loadLabel(pm)));
                    rows.add(row);
                } catch (Exception ignored) {
                    // Skip apps whose metadata cannot be read.
                }
            }
            Collections.sort(rows, Comparator.comparing(row -> row.optString("label", "")));
            return new JSONArray(rows).toString();
        }

        @JavascriptInterface
        public String getSelectedApps() {
            return new JSONArray(new ArrayList<>(prefs().getStringSet("selected_apps", new HashSet<>()))).toString();
        }

        @JavascriptInterface
        public void setSelectedApps(String json) {
            Set<String> selected = new HashSet<>();
            try {
                JSONArray rows = new JSONArray(json);
                for (int i = 0; i < rows.length(); i++) {
                    String value = rows.optString(i, "").trim();
                    if (!value.isEmpty()) selected.add(value);
                }
            } catch (Exception ignored) {
                return;
            }
            prefs().edit().putStringSet("selected_apps", selected).apply();
        }

        @JavascriptInterface
        public void startMonitoring(String configJson) {
            prefs().edit().putString("monitor_config", configJson).apply();
            Intent intent = new Intent(MainActivity.this, MonitorService.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(intent);
            else startService(intent);
        }

        @JavascriptInterface
        public void stopMonitoring() {
            stopService(new Intent(MainActivity.this, MonitorService.class));
        }

        @JavascriptInterface
        public String getState() {
            return prefs().getString("monitor_state", "{}");
        }

        @JavascriptInterface
        public String getDeviceName() {
            return Build.MANUFACTURER + " " + Build.MODEL;
        }
    }
}
