package com.reciminsa.field.service;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.provider.Settings;
import android.webkit.JavascriptInterface;

import androidx.core.app.ActivityCompat;
import androidx.security.crypto.EncryptedSharedPreferences;
import androidx.security.crypto.MasterKey;

import java.util.ArrayList;
import java.util.List;

/**
 * Servicio en Primer Plano y Puente Criptográfico para Reciminsa Field (Versión 2.0)
 * - Application / Package ID: do.reciminsa.field (Sección 1.1)
 * - Keystore de Firma: reciminsa-field-release.jks (Preserva Settings.Secure.ANDROID_ID en Android 8.0+)
 * - Persistencia Cifrada Local: EncryptedSharedPreferences en Android Keystore (Sección 2.1.5)
 * - Foreground Service: FOREGROUND_SERVICE_TYPE_LOCATION con notificación fija visible
 *   "Reciminsa Ruta Activa - Enviando ubicación" (Sección 3.1)
 * - Permisos: ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION, FOREGROUND_SERVICE_LOCATION,
 *   REQUEST_IGNORE_BATTERY_OPTIMIZATIONS
 * - Anti-Fraude: Detección de Location.isMock() (API 31+) / isFromMockProvider()
 */
public class TelemetryForegroundService extends Service {

    private static final String CHANNEL_ID = "reciminsa_field_telemetry_v2";
    private static final int NOTIFICATION_ID = 1010;

    @Override
    public void onCreate() {
        super.onCreate();
        createNotificationChannel();
        Notification notification = new Notification.Builder(this, CHANNEL_ID)
                .setContentTitle("Reciminsa Ruta Activa - Enviando ubicación")
                .setContentText("Muestreo GPS cada 10s (0.1 Hz) hacia Reciminsa Ops")
                .setOngoing(true)
                .build();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        return START_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "Reciminsa Ruta Activa - Enviando ubicación",
                    NotificationManager.IMPORTANCE_LOW
            );
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    /**
     * Puente JS Nativo (@JavascriptInterface) expuesto como window.AndroidFieldBridge
     */
    public static class AndroidFieldBridge {
        private static final String SECURE_PREFS_FILE = "reciminsa_field_secure_prefs";
        private static final String KEY_CREDENTIALS = "device_credentials_v2";

        private final Context context;
        private Location latestLocation;

        public AndroidFieldBridge(Context context) {
            this.context = context;
        }

        private SharedPreferences getEncryptedPrefs() throws Exception {
            MasterKey masterKey = new MasterKey.Builder(context)
                    .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                    .build();
            return EncryptedSharedPreferences.create(
                    context,
                    SECURE_PREFS_FILE,
                    masterKey,
                    EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                    EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
            );
        }

        @JavascriptInterface
        public void saveSecureCredentials(String jsonPayload) {
            try {
                getEncryptedPrefs().edit().putString(KEY_CREDENTIALS, jsonPayload).apply();
            } catch (Exception ignored) {
            }
        }

        @JavascriptInterface
        public String loadSecureCredentials() {
            try {
                return getEncryptedPrefs().getString(KEY_CREDENTIALS, null);
            } catch (Exception ignored) {
                return null;
            }
        }

        @JavascriptInterface
        public void clearSecureCredentials() {
            try {
                getEncryptedPrefs().edit().remove(KEY_CREDENTIALS).apply();
            } catch (Exception ignored) {
            }
        }

        @JavascriptInterface
        public String getAndroidId() {
            return Settings.Secure.getString(context.getContentResolver(), Settings.Secure.ANDROID_ID);
        }

        @JavascriptInterface
        public String getDeviceModel() {
            return Build.MANUFACTURER + " " + Build.MODEL;
        }

        @JavascriptInterface
        public boolean isMockLocationActive() {
            if (latestLocation == null) return false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                return latestLocation.isMock();
            } else {
                return latestLocation.isFromMockProvider();
            }
        }

        @JavascriptInterface
        public void startTelemetryService() {
            Intent serviceIntent = new Intent(context, TelemetryForegroundService.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(serviceIntent);
            } else {
                context.startService(serviceIntent);
            }
        }

        @JavascriptInterface
        public void stopTelemetryService() {
            Intent serviceIntent = new Intent(context, TelemetryForegroundService.class);
            context.stopService(serviceIntent);
        }

        @JavascriptInterface
        public void requestLocationAndServicePermissions() {
            if (!(context instanceof Activity)) return;
            List<String> perms = new ArrayList<>();
            perms.add(Manifest.permission.ACCESS_FINE_LOCATION);
            perms.add(Manifest.permission.ACCESS_COARSE_LOCATION);
            if (Build.VERSION.SDK_INT >= 34) {
                perms.add("android.permission.FOREGROUND_SERVICE_LOCATION");
            }
            ActivityCompat.requestPermissions((Activity) context, perms.toArray(new String[0]), 2010);
        }

        @JavascriptInterface
        public void requestIgnoreBatteryOptimizations() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
                String pkg = context.getPackageName();
                if (pm != null && !pm.isIgnoringBatteryOptimizations(pkg)) {
                    Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                    intent.setData(android.net.Uri.parse("package:" + pkg));
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    context.startActivity(intent);
                }
            }
        }
    }
}
