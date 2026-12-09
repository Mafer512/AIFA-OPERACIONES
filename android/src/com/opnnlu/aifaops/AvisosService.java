package com.opnnlu.aifaops;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Pregunta por los avisos nuevos directo a la base, sin servicios de Google.
 * Cada minuto con la pantalla encendida y cada dos con ella apagada; si falla la
 * conexión espera cada vez más (hasta 5 min), y al volver la red pregunta enseguida.
 */
public class AvisosService extends Service {
    private static final String TAG = "AifaAvisos";
    private static final long ENCENDIDA = 60_000, APAGADA = 120_000, MAXIMO = 300_000;
    private HandlerThread hilo;
    private Handler h;
    private PowerManager.WakeLock despierto;
    private ConnectivityManager.NetworkCallback red;
    private int fallas;
    private final Runnable ciclo = this::revisar;

    static void iniciar(Context c) {
        if (!new Guardado(c).activo()) return;
        vigilar(c);
        try {
            Intent i = new Intent(c, AvisosService.class);
            if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i);
        } catch (Exception e) { Log.w(TAG, "No se pudo iniciar ahora: " + e.getMessage()); }
    }
    static void detener(Context c) {
        alarma(c).cancel(despertar(c));
        c.stopService(new Intent(c, AvisosService.class));
    }
    private static AlarmManager alarma(Context c) { return (AlarmManager) c.getSystemService(ALARM_SERVICE); }
    private static PendingIntent despertar(Context c) {
        return PendingIntent.getBroadcast(c, 7, new Intent(c, Despertador.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
    /** Si el sistema cierra el servicio, cada 15 min se vuelve a levantar. */
    private static void vigilar(Context c) {
        alarma(c).setInexactRepeating(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + AlarmManager.INTERVAL_FIFTEEN_MINUTES,
                AlarmManager.INTERVAL_FIFTEEN_MINUTES, despertar(c));
    }

    @Override public void onCreate() {
        super.onCreate();
        Avisos.canales(this);
        if (Build.VERSION.SDK_INT >= 34) startForeground(1, Avisos.servicio(this), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(1, Avisos.servicio(this));
        despierto = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "aifaops:avisos");
        despierto.setReferenceCounted(false);
        hilo = new HandlerThread("avisos");
        hilo.start();
        h = new Handler(hilo.getLooper());
        red = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network n) { fallas = 0; programar(1500); }
        };
        try { ((ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE)).registerDefaultNetworkCallback(red); } catch (Exception e) { red = null; }
    }
    @Override public int onStartCommand(Intent i, int banderas, int id) {
        if (!new Guardado(this).activo()) { stopSelf(); return START_NOT_STICKY; }
        despierto.acquire();
        programar(0);
        return START_STICKY;
    }
    @Override public void onDestroy() {
        if (h != null) h.removeCallbacksAndMessages(null);
        if (hilo != null) hilo.quitSafely();
        if (red != null) try { ((ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE)).unregisterNetworkCallback(red); } catch (Exception e) { /* nada */ }
        if (despierto != null && despierto.isHeld()) despierto.release();
        super.onDestroy();
    }
    @Override public IBinder onBind(Intent i) { return null; }

    /** Siempre una sola espera a la vez: nunca se juntan varias consultas. */
    private void programar(long ms) { h.removeCallbacks(ciclo); h.postDelayed(ciclo, ms); }

    private void revisar() {
        Guardado g = new Guardado(this);
        if (!g.activo()) { stopSelf(); return; }
        try {
            if (!consultar(this, g)) { Log.w(TAG, "La llave ya no sirve"); g.quitar(); detener(this); return; }
            fallas = 0;
        } catch (Exception e) {
            fallas = Math.min(fallas + 1, 6);
            Log.w(TAG, "Sin respuesta (" + fallas + "): " + e);
        }
        boolean pantalla = ((PowerManager) getSystemService(POWER_SERVICE)).isInteractive();
        long normal = pantalla ? ENCENDIDA : APAGADA;
        programar(fallas == 0 ? normal : Math.min(normal * fallas, MAXIMO));
    }

    /** false = este teléfono ya no está registrado. Lanza un error si no hubo respuesta. */
    static synchronized boolean consultar(Context c, Guardado g) throws Exception {
        JSONObject cuerpo = new JSONObject().put("p_llave", g.llave());
        if (g.desde() >= 0) cuerpo.put("p_desde", g.desde());
        HttpURLConnection x = (HttpURLConnection) new URL(g.url() + "/rest/v1/rpc/app_avisos").openConnection();
        try {
            x.setConnectTimeout(15000);
            x.setReadTimeout(20000);
            x.setRequestMethod("POST");
            x.setDoOutput(true);
            x.setRequestProperty("Content-Type", "application/json");
            x.setRequestProperty("apikey", g.clave());
            x.setRequestProperty("Authorization", "Bearer " + g.clave());
            x.getOutputStream().write(cuerpo.toString().getBytes("UTF-8"));
            int codigo = x.getResponseCode();
            if (codigo != 200) throw new Exception("HTTP " + codigo);
            JSONObject r = new JSONObject(leer(x.getInputStream()));
            if (!r.optBoolean("ok")) return false;
            JSONArray l = r.optJSONArray("avisos");
            for (int i = 0; l != null && i < l.length(); i++) {
                JSONObject a = l.getJSONObject(i);
                long id = a.getLong("id");
                if (g.nuevo(id)) Avisos.mostrar(c, (int) (id % 1_000_000_000L) + 10, a.optString("tipo"), a.isNull("tarea") ? "" : a.optString("tarea"),
                        a.optString("titulo", "AIFA Ops"), a.isNull("cuerpo") ? "" : a.optString("cuerpo"));
            }
            g.revisado(r.optLong("ultimo", 0));
            return true;
        } finally { x.disconnect(); }
    }
    static String leer(InputStream e) throws Exception {
        ByteArrayOutputStream s = new ByteArrayOutputStream();
        byte[] b = new byte[8192];
        for (int n; (n = e.read(b)) > 0 && s.size() < 2_000_000; ) s.write(b, 0, n);
        return s.toString("UTF-8");
    }
}
