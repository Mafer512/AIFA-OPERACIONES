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
    /** La última vez que el teléfono durmió la app más de 10 min: cuántos minutos y cuándo terminó. */
    int pausaMinutos() { return p.getInt("pausa", 0); }
    long pausaFin() { return p.getLong("pausaFin", 0); }

    /**
     * La persona quiere avisos en este teléfono. Sobrevive a actualizaciones y a que la base
     * no reconozca la llave: sólo se apaga si ella misma los desactiva. Con esto la página
     * vuelve a registrar el teléfono sola, sin pedirle que los active otra vez.
     */
    boolean deseado() { return p.getBoolean("deseado", activo()); }

    void activar(String llave, String url, String clave) {
        SharedPreferences.Editor e = p.edit().putString("url", url).putString("clave", clave).putBoolean("deseado", true);
        if (!llave.equals(llave())) e.putString("llave", llave).putLong("desde", -1).putString("vistos", "").remove("revisado").remove("pausa").remove("pausaFin");
        e.apply();
    }
    /** Bitácora de las últimas revisiones, para saber qué hace cada teléfono con la app. */
    synchronized void anotar(String t) {
        String[] l = p.getString("bitacora", "").split("\n");
        StringBuilder s = new StringBuilder(new java.text.SimpleDateFormat("dd/MM HH:mm:ss", java.util.Locale.ROOT).format(new java.util.Date())).append("  ").append(t);
        for (int i = 0; i < l.length && i < 119; i++) if (!l[i].isEmpty()) s.append('\n').append(l[i]);
        p.edit().putString("bitacora", s.toString()).apply();
    }
    String bitacora() { return p.getString("bitacora", ""); }
    /** Ella desactivó los avisos: se olvida todo menos la bitácora. */
    void olvidar() {
        String b = bitacora();
        p.edit().clear().putString("bitacora", b).putBoolean("deseado", false).apply();
        anotar("avisos desactivados en este teléfono");
    }
    /** La base ya no reconoce la llave: se suelta, pero se sigue queriendo avisos (la página la renueva). */
    void rechazada() {
        p.edit().remove("llave").remove("desde").remove("vistos").remove("agendados").apply();
        anotar("la base no reconoció la llave: se renovará al abrir la app");
    }
    void revisado(long ultimo) {
        long ahora = System.currentTimeMillis(), hueco = revisado() > 0 ? ahora - revisado() : 0;
        SharedPreferences.Editor e = p.edit().putLong("revisado", ahora);
        if (hueco > 600_000) e.putInt("pausa", (int) Math.min(hueco / 60_000, 100_000)).putLong("pausaFin", ahora);
        if (ultimo > desde()) e.putLong("desde", ultimo);
        e.apply();
    }
    /** Lo mismo para los recordatorios del Calendario, por su clave (tarea@momento). */
    synchronized boolean nuevoClave(String clave) {
        String v = p.getString("vistosCal", "");
        if (("\n" + v + "\n").contains("\n" + clave + "\n")) return false;
        String[] l = v.isEmpty() ? new String[0] : v.split("\n");
        StringBuilder s = new StringBuilder(clave);
        for (int i = 0; i < l.length && i < 79; i++) s.append('\n').append(l[i]);
        p.edit().putString("vistosCal", s.toString()).commit();
        return true;
    }
    /** Los recordatorios agendados en el reloj del teléfono (una clave por renglón). */
    String agendados() { return p.getString("agendados", ""); }
    void agendados(String v) { p.edit().putString("agendados", v).apply(); }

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
