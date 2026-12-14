package com.opnnlu.aifaops;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Pregunta por los avisos nuevos directo a la base, sin servicios de Google.
 * Cada minuto con la pantalla encendida y cada dos con ella apagada; si falla la
 * conexión espera más (hasta 3 min). Al encender o desbloquear la pantalla, o al
 * volver la red, pregunta enseguida.
 *
 * Con la pantalla apagada lo despierta una alarma del sistema y suelta el procesador en
 * segundos. NO se debe mantener despierto: Huawei cierra a la fuerza las apps que lo
 * hacen más de una hora (dontkillmyapp.com/huawei). En Huawei y Honor la alarma es la del
 * reloj despertador: la otra la retrasan con el teléfono bloqueado.
 */
public class AvisosService extends Service {
    private static final String TAG = "AifaAvisos";
    static final String REVISAR = "com.opnnlu.aifaops.REVISAR";
    private static final long ENCENDIDA = 60_000, APAGADA = 120_000, MAXIMO = 180_000;
    private static final ExecutorService UNO = Executors.newSingleThreadExecutor();
    private static volatile int fallas;
    private static volatile long ultimoIntento;
    private static volatile boolean enFila;
    /** Veces seguidas que la base dijo que no conoce la llave. Una sola no basta para soltarla. */
    private static volatile int rechazos;
    private final Handler h = new Handler(Looper.getMainLooper());
    private final Runnable ciclo = () -> revisar(this, "reloj", null);
    private ConnectivityManager.NetworkCallback red;
    private BroadcastReceiver pantalla;
    private static volatile AvisosService vivo;

    static void iniciar(Context c) {
        if (!new Guardado(c).activo()) return;
        vigilar(c);
        if (vivo != null) { revisar(c, "app", null); return; }
        try {
            Intent i = new Intent(c, AvisosService.class);
            if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i);
        } catch (Exception e) { Log.w(TAG, "No se pudo iniciar ahora: " + e.getMessage()); }
    }
    static void detener(Context c) {
        alarma(c).cancel(despertar(c, 7, null));
        alarma(c).cancel(despertar(c, 8, REVISAR));
        c.stopService(new Intent(c, AvisosService.class));
    }
    private static AlarmManager alarma(Context c) { return (AlarmManager) c.getSystemService(ALARM_SERVICE); }
    private static PendingIntent despertar(Context c, int codigo, String accion) {
        return PendingIntent.getBroadcast(c, codigo, new Intent(c, Despertador.class).setAction(accion), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
    /** Si el sistema cierra el servicio, cada 15 min se vuelve a levantar. */
    private static void vigilar(Context c) {
        alarma(c).setInexactRepeating(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + AlarmManager.INTERVAL_FIFTEEN_MINUTES,
                AlarmManager.INTERVAL_FIFTEEN_MINUTES, despertar(c, 7, null));
    }
    /** La siguiente revisión: la alarma despierta al teléfono aunque esté bloqueado. */
    private static void programar(Context c, long ms) {
        AvisosService s = vivo;
        if (s != null) { s.h.removeCallbacks(s.ciclo); s.h.postDelayed(s.ciclo, ms); }
        long cuando = SystemClock.elapsedRealtime() + ms + (encendida(c) ? 20_000 : 0);
        PendingIntent p = despertar(c, 8, REVISAR);
        try {
            if (despertador() && !encendida(c) && (Build.VERSION.SDK_INT < 31 || alarma(c).canScheduleExactAlarms()))
                alarma(c).setAlarmClock(new AlarmManager.AlarmClockInfo(System.currentTimeMillis() + ms, Avisos.abrir(c, null, 2)), p);
            else if (Build.VERSION.SDK_INT >= 31 && !alarma(c).canScheduleExactAlarms()) alarma(c).setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, cuando, p);
            else alarma(c).setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, cuando, p);
        } catch (Exception e) { Log.w(TAG, "Sin alarma: " + e.getMessage()); }
    }
    /** Marcas que retrasan las alarmas normales con el teléfono bloqueado. */
    static boolean despertador() {
        String m = (Build.MANUFACTURER + " " + Build.BRAND).toLowerCase(java.util.Locale.ROOT);
        return m.contains("huawei") || m.contains("honor");
    }
    private static PowerManager energia(Context c) { return (PowerManager) c.getSystemService(POWER_SERVICE); }
    static boolean encendida(Context c) { return energia(c).isInteractive(); }

    @Override public void onCreate() {
        super.onCreate();
        Avisos.canales(this);
        if (Build.VERSION.SDK_INT >= 34) startForeground(1, Avisos.servicio(this), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(1, Avisos.servicio(this));
        vivo = this;
        red = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network n) { fallas = 0; h.postDelayed(ciclo, 1500); }
        };
        try { ((ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE)).registerDefaultNetworkCallback(red); } catch (Exception e) { red = null; }
        pantalla = new BroadcastReceiver() {
            @Override public void onReceive(Context c, Intent i) {
                fallas = 0;
                // Aunque se haya revisado hace un instante: desde ya, con la alarma para teléfono bloqueado.
                if (Intent.ACTION_SCREEN_OFF.equals(i.getAction())) programar(c, APAGADA);
                revisar(c, Intent.ACTION_SCREEN_OFF.equals(i.getAction()) ? "se apagó" : Intent.ACTION_USER_PRESENT.equals(i.getAction()) ? "desbloqueo" : "se encendió", null);
            }
        };
        IntentFilter f = new IntentFilter(Intent.ACTION_SCREEN_ON);
        f.addAction(Intent.ACTION_USER_PRESENT);
        f.addAction(Intent.ACTION_SCREEN_OFF);   // pasa de inmediato al ritmo por alarma
        registerReceiver(pantalla, f);
    }
    @Override public int onStartCommand(Intent i, int banderas, int id) {
        if (!new Guardado(this).activo()) { stopSelf(); return START_NOT_STICKY; }
        revisar(this, "inicio", null);
        return START_STICKY;
    }
    @Override public void onDestroy() {
        if (vivo == this) vivo = null;
        h.removeCallbacksAndMessages(null);
        if (red != null) try { ((ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE)).unregisterNetworkCallback(red); } catch (Exception e) { /* nada */ }
        if (pantalla != null) try { unregisterReceiver(pantalla); } catch (Exception e) { /* nada */ }
        super.onDestroy();
    }
    @Override public IBinder onBind(Intent i) { return null; }

    /**
     * Una revisión a la vez y nunca pegadas (5 s entre una y otra), venga de la alarma,
     * de la pantalla, de la red o del reloj. alTerminar siempre se llama.
     */
    static synchronized void revisar(Context c0, String motivo, Runnable alTerminar) {
        Context c = c0.getApplicationContext();
        Guardado g = new Guardado(c);
        long falta = ultimoIntento + 5000 - SystemClock.elapsedRealtime();
        if (!g.activo() || enFila || (ultimoIntento > 0 && falta > 0)) { if (alTerminar != null) alTerminar.run(); return; }
        enFila = true;
        PowerManager.WakeLock w = energia(c).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "aifaops:revision");
        w.acquire(50_000);
        WifiManager.WifiLock wifi = null;
        try {
            wifi = ((WifiManager) c.getSystemService(WIFI_SERVICE)).createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "aifaops:revision");
            wifi.acquire();
        } catch (Exception e) { /* sin wifi */ }
        final WifiManager.WifiLock wf = wifi;
        UNO.execute(() -> {
            try {
                long empezo = SystemClock.elapsedRealtime();
                ultimoIntento = empezo;
                boolean sigue = true;
                String como = "ok";
                try {
                    sigue = consultar(c, g);
                    fallas = 0;
                } catch (Exception e) {
                    fallas = Math.min(fallas + 1, 6);
                    como = "FALLA " + e.getClass().getSimpleName();
                    Log.w(TAG, "Sin respuesta (" + fallas + "): " + e);
                }
                g.anotar(motivo + (encendida(c) ? " · encendido" : " · bloqueado") + " · " + como + " en " + (SystemClock.elapsedRealtime() - empezo) / 1000.0 + " s");
                if (fallas == 0 && vivo != null) Avisos.actualizarServicio(c);
                if (!sigue && ++rechazos >= 3) { Log.w(TAG, "La llave ya no sirve"); rechazos = 0; g.rechazada(); detener(c); return; }
                if (sigue) rechazos = 0;
                long normal = encendida(c) ? ENCENDIDA : APAGADA;
                // Recién desbloqueado la red tarda en volver: se insiste a los 3, 6, 9 y 12 segundos.
                if (fallas > 0 && fallas <= 4 && encendida(c)) { ultimoIntento = 0; programar(c, 3000L * fallas); }
                else programar(c, fallas == 0 ? normal : Math.min(Math.max(normal, 30_000L * fallas), MAXIMO));
            } finally {
                enFila = false;
                if (wf != null && wf.isHeld()) wf.release();
                if (alTerminar != null) alTerminar.run();
                if (w.isHeld()) w.release();
            }
        });
    }

    /** false = este teléfono ya no está registrado. Lanza un error si no hubo respuesta. */
    static synchronized boolean consultar(Context c, Guardado g) throws Exception {
        JSONObject cuerpo = new JSONObject().put("p_llave", g.llave());
        if (g.desde() >= 0) cuerpo.put("p_desde", g.desde());
        HttpURLConnection x = (HttpURLConnection) new URL(g.url() + "/rest/v1/rpc/app_avisos").openConnection();
        try {
            boolean viendo = encendida(c);   // a la vista se prefiere insistir pronto que esperar
            x.setConnectTimeout(viendo ? 6000 : 15000);
            x.setReadTimeout(viendo ? 8000 : 20000);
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
                String clave = a.optString("clave", "");
                if (!clave.isEmpty()) {
                    // Recordatorio del Calendario: quizá ya sonó con la alarma del teléfono.
                    if (g.nuevoClave(clave)) Recordatorios.mostrar(c, clave, a.optString("titulo", "AIFA Ops"), a.isNull("cuerpo") ? "" : a.optString("cuerpo"));
                } else if (g.nuevo(id)) Avisos.mostrar(c, (int) (id % 1_000_000_000L) + 10, a.optString("tipo"), a.isNull("tarea") ? "" : a.optString("tarea"),
                        a.optString("titulo", "AIFA Ops"), a.isNull("cuerpo") ? "" : a.optString("cuerpo"));
            }
            if (r.has("proximos")) Recordatorios.agendar(c, g, r.optJSONArray("proximos"));
            g.revisado(r.optLong("ultimo", 0));
            return true;
        } finally { x.disconnect(); }
    }
    static String leer(InputStream e) throws Exception { return new String(bytes(e, 2_000_000), "UTF-8"); }
    static byte[] bytes(InputStream e, int maximo) throws Exception {
        ByteArrayOutputStream s = new ByteArrayOutputStream();
        byte[] b = new byte[16384];
        for (int n; (n = e.read(b)) > 0; ) {
            if (s.size() + n > maximo) throw new Exception("muy grande");
            s.write(b, 0, n);
        }
        return s.toByteArray();
    }
}
