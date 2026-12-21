package com.sanyuan388800.qiangzhong;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Random;
import java.util.Set;

public class MonitorService extends Service {
    private static final String MONITOR_CHANNEL = "qiangzhong_monitor";
    private static final String REMINDER_CHANNEL = "qiangzhong_reminders";
    private static final int ONGOING_ID = 1000;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private boolean running = false;
    private long lastTickAt = 0;
    private final Random random = new Random();

    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            if (!running) return;
            try {
                tick();
            } catch (Exception error) {
                try {
                    JSONObject state = readState();
                    state.put("error", String.valueOf(error.getMessage()));
                    prefs().edit().putString("monitor_state", state.toString()).apply();
                } catch (Exception ignored) {
                    // Keep the service alive even if state serialization fails.
                }
            }
            handler.postDelayed(this, 1000);
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        createChannels();
        startAsForeground();
        lastTickAt = System.currentTimeMillis();
        running = true;
        handler.post(ticker);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        startAsForeground();
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        handler.removeCallbacks(ticker);
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private SharedPreferences prefs() {
        return getSharedPreferences("qiangzhong", MODE_PRIVATE);
    }

    private void createChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        NotificationChannel monitor = new NotificationChannel(
                MONITOR_CHANNEL, "墙钟记录服务", NotificationManager.IMPORTANCE_LOW);
        monitor.setDescription("保持墙钟在后台统计你选择的手机 App 使用时间");
        manager.createNotificationChannel(monitor);
        NotificationChannel reminders = new NotificationChannel(
                REMINDER_CHANNEL, "墙钟轻/强提醒", NotificationManager.IMPORTANCE_HIGH);
        reminders.setDescription("手机使用时间达到轻/强提醒阈值时提醒");
        manager.createNotificationChannel(reminders);
    }

    private PendingIntent mainIntent() {
        Intent intent = new Intent(this, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getActivity(this, 0, intent, flags);
    }

    private Notification ongoingNotification() {
        Notification.Builder builder;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            builder = new Notification.Builder(this, MONITOR_CHANNEL);
        } else {
            builder = new Notification.Builder(this);
        }
        return builder
                .setSmallIcon(android.R.drawable.ic_menu_recent_history)
                .setContentTitle("墙钟正在记录")
                .setContentText("只统计你在手机墙钟里勾选的 App")
                .setOngoing(true)
                .setContentIntent(mainIntent())
                .build();
    }

    private void startAsForeground() {
        Notification notification = ongoingNotification();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(ONGOING_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        } else {
            startForeground(ONGOING_ID, notification);
        }
    }

    private JSONObject readState() {
        try {
            return new JSONObject(prefs().getString("monitor_state", "{}"));
        } catch (Exception ignored) {
            return new JSONObject();
        }
    }

    private long readAccumulated(JSONObject state) {
        long value = state.optLong("accumulatedMs", 0);
        return Math.max(0, value);
    }

    private static int parseClock(String value, int fallback) {
        try {
            String[] parts = value.split(":");
            int hours = Integer.parseInt(parts[0]);
            int minutes = Integer.parseInt(parts[1]);
            if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return fallback;
            return hours * 60 + minutes;
        } catch (Exception ignored) {
            return fallback;
        }
    }

    private static double minutesOfDay(Date date) {
        java.util.Calendar c = java.util.Calendar.getInstance();
        c.setTime(date);
        return c.get(java.util.Calendar.HOUR_OF_DAY) * 60.0
                + c.get(java.util.Calendar.MINUTE)
                + c.get(java.util.Calendar.SECOND) / 60.0;
    }

    private static boolean withinWindow(double now, int start, int end) {
        if (start == end) return false;
        if (start < end) return now >= start && now < end;
        return now >= start || now < end;
    }

    private static boolean pastWindowEnd(double now, int start, int end) {
        if (start < end) return now >= end;
        return now >= end && now < start;
    }

    private String foregroundPackage() {
        try {
            UsageStatsManager stats = (UsageStatsManager) getSystemService(Context.USAGE_STATS_SERVICE);
            if (stats == null) return null;
            long now = System.currentTimeMillis();
            UsageEvents events = stats.queryEvents(now - 10000, now);
            if (events == null) return null;
            UsageEvents.Event event = new UsageEvents.Event();
            String latest = null;
            long latestAt = 0;
            while (events.hasNextEvent()) {
                events.getNextEvent(event);
                int type = event.getEventType();
                if (type == UsageEvents.Event.ACTIVITY_RESUMED) {
                    if (event.getTimeStamp() >= latestAt) {
                        latestAt = event.getTimeStamp();
                        latest = event.getPackageName();
                    }
                }
            }
            return latest;
        } catch (Exception ignored) {
            return null;
        }
    }

    private String appLabel(String packageName) {
        if (packageName == null) return null;
        try {
            return String.valueOf(getPackageManager().getApplicationLabel(
                    getPackageManager().getApplicationInfo(packageName, 0)));
        } catch (Exception ignored) {
            return packageName;
        }
    }

    private String pickTip(JSONObject config, boolean strong) {
        try {
            JSONArray library = config.optJSONArray(strong ? "strongTips" : "lightTips");
            List<String> clauses = new ArrayList<>();
            if (library != null) {
                for (int i = 0; i < library.length(); i++) {
                    String line = library.optString(i, "");
                    for (String clause : line.split("[，,]")) {
                        String trimmed = clause.trim();
                        if (!trimmed.isEmpty()) clauses.add(trimmed);
                    }
                }
            }
            if (!clauses.isEmpty()) return clauses.get(random.nextInt(clauses.size()));
        } catch (Exception ignored) {
            // Use default tip below.
        }
        return strong ? "已经很久了，先休息一下吧。" : "该休息一下啦。";
    }

    private void showReminder(JSONObject config, boolean strong) {
        String title = strong ? "休息提醒" : "轻轻提醒";
        String tip = pickTip(config, strong);
        Notification.Builder builder;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            builder = new Notification.Builder(this, REMINDER_CHANNEL);
        } else {
            builder = new Notification.Builder(this);
        }
        Notification notification = builder
                .setSmallIcon(android.R.drawable.ic_menu_info_details)
                .setContentTitle(title)
                .setContentText(tip)
                .setStyle(new Notification.BigTextStyle().bigText(tip))
                .setAutoCancel(true)
                .setContentIntent(mainIntent())
                .build();
        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        manager.notify(strong ? 2002 : 2001, notification);
    }

    private long findDue(long accumulatedMs, long lastTriggeredAtMs, long promptMs, long strongAtMs) {
        if (promptMs <= 0 || strongAtMs <= 0 || strongAtMs < promptMs) return -1;
        long dueAt = -1;
        long lightCount = (long) Math.ceil((double) strongAtMs / promptMs) - 1;
        for (long k = 1; k <= lightCount; k++) {
            long at = k * promptMs;
            if (at > lastTriggeredAtMs && at <= accumulatedMs && at > dueAt) dueAt = at;
        }
        if (strongAtMs > lastTriggeredAtMs && strongAtMs <= accumulatedMs && strongAtMs > dueAt) {
            dueAt = strongAtMs;
        }
        for (long at = strongAtMs + promptMs; at <= accumulatedMs; at += promptMs) {
            if (at > lastTriggeredAtMs && at > dueAt) dueAt = at;
        }
        return dueAt;
    }

    private void tick() throws Exception {
        SharedPreferences prefs = prefs();
        String configJson = prefs.getString("monitor_config", "");
        JSONObject state = readState();
        long nowMs = System.currentTimeMillis();
        Date nowDate = new Date(nowMs);
        String today = new SimpleDateFormat("yyyy-MM-dd", Locale.getDefault()).format(nowDate);
        if (!today.equals(state.optString("dateKey", ""))) {
            state = new JSONObject();
            state.put("dateKey", today);
            state.put("accumulatedMs", 0);
            state.put("lastTriggeredAtMs", 0);
            state.put("invalidated", false);
        }
        if (configJson.isEmpty()) {
            state.put("error", "尚未同步管理员设置");
            prefs.edit().putString("monitor_state", state.toString()).apply();
            return;
        }
        JSONObject config = new JSONObject(configJson);
        int startMin = parseClock(config.optString("windowStart", "14:00"), 14 * 60);
        int endMin = parseClock(config.optString("windowEnd", "18:00"), 18 * 60);
        double nowMin = minutesOfDay(nowDate);
        boolean within = withinWindow(nowMin, startMin, endMin);
        long promptMs = Math.max(60000L, Math.round(config.optDouble("promptIntervalMinutes", 30) * 60000));
        long strongAtMs = Math.max(promptMs, Math.round(config.optDouble("popupThresholdMinutes", 120) * 60000));
        long accumulated = readAccumulated(state);
        long lastTriggered = state.optLong("lastTriggeredAtMs", 0);
        boolean invalidated = state.optBoolean("invalidated", false);
        if (within && invalidated) invalidated = false;
        boolean activeWindow = false;
        String packageName = null;
        if (within) {
            PowerManager power = (PowerManager) getSystemService(Context.POWER_SERVICE);
            boolean screenOn = power == null || power.isInteractive();
            packageName = foregroundPackage();
            Set<String> selected = prefs.getStringSet("selected_apps", new HashSet<>());
            activeWindow = screenOn && packageName != null && selected.contains(packageName);
            long elapsed = Math.max(0, Math.min(nowMs - lastTickAt, 3000));
            lastTickAt = nowMs;
            if (activeWindow) {
                accumulated += elapsed;
                long due = findDue(accumulated, lastTriggered, promptMs, strongAtMs);
                if (due >= 0) {
                    boolean strong = due >= strongAtMs;
                    lastTriggered = due;
                    showReminder(config, strong);
                }
            }
        } else {
            lastTickAt = nowMs;
            if (pastWindowEnd(nowMin, startMin, endMin) && !invalidated && accumulated > 0 && accumulated < strongAtMs) {
                accumulated = 0;
                lastTriggered = 0;
                invalidated = true;
            }
        }
        state.put("accumulatedMs", accumulated);
        state.put("lastTriggeredAtMs", lastTriggered);
        state.put("invalidated", invalidated);
        state.put("withinWindow", within);
        state.put("counting", within && activeWindow);
        state.put("activePackage", activeWindow ? packageName : null);
        state.put("activeApp", activeWindow ? appLabel(packageName) : null);
        state.put("updatedAt", new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).format(nowDate));
        state.put("error", "");
        prefs.edit().putString("monitor_state", state.toString()).apply();
    }
}
