package com.opnnlu.aifaops;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Al prender el teléfono, al actualizar la app y cada 15 min: que el servicio siga vivo.
 * Y la alarma de cada revisión, que pregunta aquí mismo aunque el sistema haya cerrado el servicio.
 */
public class Despertador extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) {
        // Un recordatorio del Calendario agendado: suena aquí mismo, sin preguntar a la red.
        if (Recordatorios.SONAR.equals(i.getAction())) { Recordatorios.sonar(c, i); return; }
        PendingResult p = goAsync();
        AvisosService.revisar(c, AvisosService.REVISAR.equals(i.getAction()) ? "alarma" : i.getAction() == null ? "vigilante" : "arranque", p::finish);
        AvisosService.iniciar(c);
    }
}
