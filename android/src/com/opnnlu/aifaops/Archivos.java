package com.opnnlu.aifaops;

import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

/** Guarda en Descargas lo que la plataforma exporta (PDF, Excel, imágenes). */
final class Archivos {
    static String limpio(String n) {
        String s = n == null ? "" : n.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        while (s.startsWith(".")) s = s.substring(1);
        if (s.length() > 120) s = s.substring(s.length() - 120);
        return s.isEmpty() ? "archivo" : s;
    }
    /** Devuelve dónde quedó, para poder abrirlo (null en Android viejo). */
    @SuppressWarnings("deprecation")
    static Uri guardar(Context c, String nombre, String mime, byte[] datos) throws Exception {
        String n = limpio(nombre);
        if (Build.VERSION.SDK_INT >= 29) {
            ContentValues v = new ContentValues();
            v.put(MediaStore.Downloads.DISPLAY_NAME, n);
            v.put(MediaStore.Downloads.MIME_TYPE, mime);
            Uri u = c.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            if (u == null) throw new Exception("sin espacio");
            try (OutputStream s = c.getContentResolver().openOutputStream(u)) { s.write(datos); }
            return u;
        }
        File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        dir.mkdirs();
        File f = new File(dir, n);
        for (int i = 1; f.exists(); i++) {
            int p = n.lastIndexOf('.');
            f = new File(dir, p > 0 ? n.substring(0, p) + " (" + i + ")" + n.substring(p) : n + " (" + i + ")");
        }
        try (FileOutputStream s = new FileOutputStream(f)) { s.write(datos); }
        return null;
    }
    static void abrir(Context c, Uri u, String mime) {
        if (u == null) return;
        try {
            c.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(u, mime)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (Exception e) { /* no hay con qué abrirlo: ya quedó en Descargas */ }
    }
}
