package com.opnnlu.aifaops;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;

/** Cómo se ven y suenan los avisos. */
final class Avisos {
    static final String TAREAS = "tareas_v2", SERVICIO = "servicio_v2";
    private static final long[] VIBRA = {0, 180, 90, 180};

    static NotificationManager gestor(Context c) { return (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE); }
    static Uri tono(Context c) { return Uri.parse("android.resource://" + c.getPackageName() + "/" + R.raw.aviso_aifa); }

    static void canales(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager n = gestor(c);
        // Importancia alta: se asoma en pantalla. El tono va en el canal.
        NotificationChannel t = new NotificationChannel(TAREAS, "Avisos de tareas", NotificationManager.IMPORTANCE_HIGH);
        t.setDescription("Tareas nuevas, por validar, validadas y regresadas");
        t.setSound(tono(c), new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
        t.enableVibration(true);
        t.setVibrationPattern(VIBRA);
        t.enableLights(true);
        t.setLightColor(0xFF4F46E5);
        t.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        n.createNotificationChannel(t);
        NotificationChannel s = new NotificationChannel(SERVICIO, "Conexión de avisos", NotificationManager.IMPORTANCE_LOW);
        s.setDescription("Mantiene la app lista para recibir avisos, sin sonido.");
        s.setShowBadge(false);
        n.createNotificationChannel(s);
        n.deleteNotificationChannel("servicio");
        // Android no deja cambiar el tono de un canal ya creado: tono nuevo, canal nuevo.
        n.deleteNotificationChannel("tareas_v1");
    }

    static boolean permitidos(Context c) { return gestor(c).areNotificationsEnabled(); }

    @SuppressWarnings("deprecation")
    private static Notification.Builder base(Context c, String canal) {
        return (Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, canal) : new Notification.Builder(c))
                .setSmallIcon(R.drawable.ic_aviso).setColor(0xFF1E3A8A);
    }
    static PendingIntent abrir(Context c, String tarea, int codigo) {
        Intent i = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (tarea != null && !tarea.isEmpty()) i.putExtra("tarea", tarea).setData(Uri.parse("aifaops:tarea/" + Uri.encode(tarea)));
        return PendingIntent.getActivity(c, codigo, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static Notification servicio(Context c) {
        return base(c, SERVICIO).setContentTitle("AIFA Ops").setContentText(ultima(c))
                .setOngoing(true).setShowWhen(false).setOnlyAlertOnce(true).setContentIntent(abrir(c, null, 1))
                .addAction(new Notification.Action.Builder(null, "Diagnóstico", PendingIntent.getActivity(c, 3,
                        new Intent(c, MainActivity.class).setAction("diagnostico").putExtra("diagnostico", true).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP),
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)).build()).build();
    }
    private static String ultima(Context c) {
        long r = new Guardado(c).revisado();
        return r == 0 ? "Lista para recibir avisos" : "Avisos revisados a las " + android.text.format.DateFormat.getTimeFormat(c).format(new java.util.Date(r));
    }
    static void actualizarServicio(Context c) { try { gestor(c).notify(1, servicio(c)); } catch (Exception e) { /* nada */ } }

    @SuppressWarnings("deprecation")
    static void mostrar(Context c, int id, String tipo, String tarea, String titulo, String cuerpo) {
        canales(c);   // puede sonar una alarma sin que el servicio haya arrancado: sin canal, Android no lo muestra
        PendingIntent ir = abrir(c, tarea, id);
        Notification.Builder b = base(c, TAREAS).setContentTitle(titulo).setContentText(cuerpo)
                .setStyle(new Notification.BigTextStyle().bigText(cuerpo))
                .setLargeIcon(BitmapFactory.decodeResource(c.getResources(), R.mipmap.ic_app))
                .setContentIntent(ir).setAutoCancel(true).setShowWhen(true).setCategory(Notification.CATEGORY_MESSAGE)
                .setVisibility(Notification.VISIBILITY_PRIVATE);
        if (Build.VERSION.SDK_INT < 26) b.setPriority(Notification.PRIORITY_HIGH).setSound(tono(c)).setVibrate(VIBRA);
        if (tarea != null && !tarea.isEmpty())
            b.addAction(new Notification.Action.Builder(null, "entrega".equals(tipo) ? "Revisar y validar" : "Abrir la tarea", ir).build());
        gestor(c).notify("aviso", id, b.build());
        encender(c);
    }
    /** Con el teléfono bloqueado, prende la pantalla unos segundos para que el aviso se vea. */
    @SuppressWarnings("deprecation")
    private static void encender(Context c) {
        try {
            PowerManager p = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
            if (!p.isInteractive() && permitidos(c))
                p.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP, "aifaops:pantalla").acquire(6000);
        } catch (Exception e) { /* el aviso ya sonó */ }
    }
}
