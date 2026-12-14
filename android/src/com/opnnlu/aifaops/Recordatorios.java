package com.opnnlu.aifaops;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashSet;
import java.util.Set;

/**
 * Recordatorios del Calendario agendados en el reloj del propio teléfono.
 *
 * Preguntar cada dos minutos no basta con el teléfono bloqueado: el sistema duerme a la
 * app y el aviso salía hasta desbloquearlo. Como la hora de cada recordatorio se sabe de
 * antemano, la base manda los de las próximas 48 horas y aquí se agenda una alarma para
 * cada uno: a la hora, el teléfono despierta y lo muestra aunque no tenga red. Si la tarea
 * cambia o se cancela, la siguiente revisión quita o mueve su alarma. Cada recordatorio
 * tiene una clave (tarea@momento) para no mostrarse dos veces si también llega por la red.
 */
final class Recordatorios {
    static final String SONAR = "com.opnnlu.aifaops.RECORDAR";
    /** Más tarde que esto ya no sirve avisar (el teléfono estuvo apagado, por ejemplo). */
    private static final long TARDE = 15 * 60_000L;

    private Recordatorios() {}

    private static PendingIntent alarma(Context c, String clave, String titulo, String cuerpo, long cuando, int banderas) {
        Intent i = new Intent(c, Despertador.class).setAction(SONAR).setData(Uri.parse("aifaops:recordatorio/" + Uri.encode(clave)));
        if (titulo != null) i.putExtra("clave", clave).putExtra("titulo", titulo).putExtra("cuerpo", cuerpo).putExtra("cuando", cuando);
        return PendingIntent.getBroadcast(c, 9, i, banderas | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Agenda los que vienen y quita los que ya no están (tarea movida, hecha o cancelada). */
    static synchronized void agendar(Context c, Guardado g, JSONArray proximos) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        Set<String> nuevos = new HashSet<>();
        StringBuilder lista = new StringBuilder();
        for (int i = 0; proximos != null && i < proximos.length() && i < 60; i++) {
            JSONObject x = proximos.optJSONObject(i);
            if (x == null) continue;
            String clave = x.optString("clave", "");
            long cuando = x.optLong("cuando", 0);
            if (clave.isEmpty() || cuando <= 0 || !nuevos.add(clave)) continue;
            lista.append(clave).append('\n');
            PendingIntent p = alarma(c, clave, x.optString("titulo", "AIFA Ops"), x.optString("cuerpo", ""), cuando, PendingIntent.FLAG_UPDATE_CURRENT);
            try {
                boolean exactas = Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms();
                // Huawei y Honor sólo respetan la alarma de reloj despertador con el teléfono bloqueado.
                if (exactas && AvisosService.despertador()) am.setAlarmClock(new AlarmManager.AlarmClockInfo(cuando, Avisos.abrir(c, null, 2)), p);
                else if (exactas) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, cuando, p);
                else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, cuando, p);
            } catch (Exception e) { /* sin alarma: llegará por la red */ }
        }
        for (String vieja : g.agendados().split("\n")) {
            if (vieja.isEmpty() || nuevos.contains(vieja)) continue;
            PendingIntent p = alarma(c, vieja, null, null, 0, PendingIntent.FLAG_NO_CREATE);
            if (p != null) { am.cancel(p); p.cancel(); }
        }
        g.agendados(lista.toString());
    }

    /** Sonó la alarma de un recordatorio. */
    static void sonar(Context c, Intent i) {
        Guardado g = new Guardado(c);
        String clave = i.getStringExtra("clave");
        long cuando = i.getLongExtra("cuando", 0);
        if (!g.activo() || clave == null) return;
        long tarde = System.currentTimeMillis() - cuando;
        g.anotar("recordatorio · " + (AvisosService.encendida(c) ? "encendido" : "bloqueado") + " · " + (tarde / 1000) + " s después");
        if (tarde > TARDE || !g.nuevoClave(clave)) return;
        mostrar(c, clave, i.getStringExtra("titulo"), i.getStringExtra("cuerpo"));
    }

    static void mostrar(Context c, String clave, String titulo, String cuerpo) {
        int id = 1_500_000_000 + Math.floorMod(clave.hashCode(), 100_000_000);
        Avisos.mostrar(c, id, "calendario", "", titulo == null ? "AIFA Ops" : titulo, cuerpo == null ? "" : cuerpo);
    }
}
