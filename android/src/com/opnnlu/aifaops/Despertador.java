package com.opnnlu.aifaops;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Al prender el teléfono, al actualizar la app y cada 15 min: que el servicio siga vivo. */
public class Despertador extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) { AvisosService.iniciar(c); }
}
