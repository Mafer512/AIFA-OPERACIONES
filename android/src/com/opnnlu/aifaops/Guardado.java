package com.opnnlu.aifaops;

import android.content.Context;
import android.content.SharedPreferences;

/** Lo que el teléfono recuerda: su llave, de dónde pide los avisos y cuáles ya mostró. */
final class Guardado {
    private final SharedPreferences p;

    Guardado(Context c) { p = c.getSharedPreferences("avisos", Context.MODE_PRIVATE); }

    boolean activo() { return !llave().isEmpty() && !url().isEmpty(); }
    String llave() { return p.getString("llave", ""); }
    String url() { return p.getString("url", ""); }
    String clave() { return p.getString("clave", ""); }
    /** El último aviso visto; -1 = recién activado. */
    long desde() { return p.getLong("desde", -1); }
    long revisado() { return p.getLong("revisado", 0); }

    void activar(String llave, String url, String clave) {
        SharedPreferences.Editor e = p.edit().putString("url", url).putString("clave", clave);
        if (!llave.equals(llave())) e.putString("llave", llave).putLong("desde", -1).putString("vistos", "");
        e.apply();
    }
    void quitar() { p.edit().clear().apply(); }
    void revisado(long ultimo) {
        SharedPreferences.Editor e = p.edit().putLong("revisado", System.currentTimeMillis());
        if (ultimo > desde()) e.putLong("desde", ultimo);
        e.apply();
    }
    /** true sólo la primera vez que aparece ese aviso. */
    synchronized boolean nuevo(long id) {
        String v = p.getString("vistos", "");
        if (("," + v + ",").contains("," + id + ",")) return false;
        String[] l = v.isEmpty() ? new String[0] : v.split(",");
        StringBuilder s = new StringBuilder().append(id);
        for (int i = 0; i < l.length && i < 59; i++) s.append(',').append(l[i]);
        p.edit().putString("vistos", s.toString()).commit();
        return true;
    }
}
