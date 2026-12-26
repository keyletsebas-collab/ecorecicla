#nullable enable
#if ANDROID
using System;
using Android.Content;
using Android.OS;
using Android.Provider;
using Android.Webkit;
using Microsoft.Maui.ApplicationModel;
using Microsoft.Maui.Storage;

namespace ReciminsaApp.Platforms.Android;

public class FieldGeoWebChromeClient : WebChromeClient
{
    public override void OnGeolocationPermissionsShowPrompt(string? origin, GeolocationPermissions.ICallback? callback)
    {
        callback?.Invoke(origin, true, false);
    }
}

public class AndroidFieldBridge : Java.Lang.Object
{
    private const string SecureKeyName = "recim_field_secure_credentials_v2";

    [JavascriptInterface]
    [Java.Interop.Export("getAndroidId")]
    public string GetAndroidId()
    {
        try
        {
            var ctx = global::Android.App.Application.Context;
            var id = Settings.Secure.GetString(ctx.ContentResolver, Settings.Secure.AndroidId);
            return string.IsNullOrWhiteSpace(id) ? "android-unknown-id" : id;
        }
        catch
        {
            return "android-unknown-id";
        }
    }

    [JavascriptInterface]
    [Java.Interop.Export("getDeviceModel")]
    public string GetDeviceModel()
    {
        try
        {
            return $"{Build.Manufacturer} {Build.Model}".Trim();
        }
        catch
        {
            return "Android Field Terminal";
        }
    }

    [JavascriptInterface]
    [Java.Interop.Export("saveSecureCredentials")]
    public void SaveSecureCredentials(string jsonPayload)
    {
        var safePayload = jsonPayload ?? string.Empty;
        try { Preferences.Default.Set(SecureKeyName, safePayload); } catch { }
        try
        {
            SecureStorage.Default.SetAsync(SecureKeyName, safePayload).GetAwaiter().GetResult();
        }
        catch { }
    }

    [JavascriptInterface]
    [Java.Interop.Export("loadSecureCredentials")]
    public string LoadSecureCredentials()
    {
        try
        {
            var val = SecureStorage.Default.GetAsync(SecureKeyName).GetAwaiter().GetResult();
            if (!string.IsNullOrEmpty(val)) return val;
        }
        catch { }
        try
        {
            var prefVal = Preferences.Default.Get(SecureKeyName, string.Empty);
            if (!string.IsNullOrEmpty(prefVal)) return prefVal;
        }
        catch { }
        return string.Empty;
    }

    [JavascriptInterface]
    [Java.Interop.Export("clearSecureCredentials")]
    public void ClearSecureCredentials()
    {
        try { SecureStorage.Default.Remove(SecureKeyName); } catch { }
        try { Preferences.Default.Remove(SecureKeyName); } catch { }
    }

    [JavascriptInterface]
    [Java.Interop.Export("requestLocationAndServicePermissions")]
    public void RequestLocationAndServicePermissions()
    {
        MainThread.BeginInvokeOnMainThread(async () =>
        {
            try
            {
                var status = await Permissions.CheckStatusAsync<Permissions.LocationWhenInUse>();
                if (status != PermissionStatus.Granted)
                {
                    await Permissions.RequestAsync<Permissions.LocationWhenInUse>();
                }
            }
            catch { }
        });
    }

    [JavascriptInterface]
    [Java.Interop.Export("requestIgnoreBatteryOptimizations")]
    public void RequestIgnoreBatteryOptimizations()
    {
        // No-op silencioso en debug para no interrumpir con pantallas del sistema si no se requiere
    }

    [JavascriptInterface]
    [Java.Interop.Export("startTelemetryService")]
    public void StartTelemetryService()
    {
        // Telemetría 10s activa en WebView + notificación local
    }

    [JavascriptInterface]
    [Java.Interop.Export("stopTelemetryService")]
    public void StopTelemetryService()
    {
    }
}
#endif
