package com.opnnlu.aifaops;

import android.os.Build;
import android.util.Base64;
import android.webkit.JavascriptInterface;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.security.SecureRandom;

/**
 * Lo que la plataforma le puede pedir a la app. Cada llamada trae una contraseña que sólo
 * se le entrega a nuestra página: lo incrustado de otros sitios (mapas, videos) no puede usarla.
 */
final class Puente {
    private static final int MAXIMO = 120_000_000;
    private final MainActivity a;
    private final String pase;
    private ByteArrayOutputStream archivo;

    Puente(MainActivity a) {
        this.a = a;
        byte[] b = new byte[24];
        new SecureRandom().nextBytes(b);
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format("%02x", x));
        pase = s.toString();
    }
    private boolean ok(String p) { return pase.equals(p); }

    @JavascriptInterface public String estado(String p) throws Exception {
        if (!ok(p)) return "{}";
        Guardado g = new Guardado(a);
        return new JSONObject().put("version", a.version()).put("activo", g.activo()).put("deseado", g.deseado()).put("permiso", Avisos.permitidos(a))
                .put("bateria", a.sinLimiteDeBateria()).put("llave", g.llave()).put("revisado", g.revisado()).put("pausaMinutos", g.pausaMinutos()).put("pausaFin", g.pausaFin())
                .put("telefono", Build.MANUFACTURER + " " + Build.MODEL).put("ajusteArranque", a.ajusteDeArranque() != null).toString();
    }
    @JavascriptInterface public void pedirPermiso(String p) { if (ok(p)) a.runOnUiThread(a::pedirPermisoDeAvisos); }
    @JavascriptInterface public boolean activar(String p, String llave, String url, String clave) {
        if (!ok(p) || llave == null || !llave.matches("[0-9a-f]{64}") || url == null || !url.startsWith(Config.BASE_DATOS) || clave == null) return false;
        new Guardado(a).activar(llave, url, clave);
        AvisosService.iniciar(a);
        return true;
    }
    @JavascriptInterface public void quitar(String p) { if (ok(p)) { new Guardado(a).olvidar(); AvisosService.detener(a); } }
    @JavascriptInterface public void probar(String p) {
        if (!ok(p)) return;
        Avisos.canales(a);
        Avisos.mostrar(a, 5, "prueba", "", "🔔 Prueba de AIFA Ops", "Así te llegarán los avisos de tus tareas, aunque la app esté cerrada.");
        AvisosService.iniciar(a);
    }
    /** cual: avisos | bateria | arranque */
    @JavascriptInterface public void ajustes(String p, String cual) { if (ok(p)) a.runOnUiThread(() -> a.abrirAjustes(cual)); }
    @JavascriptInterface public void imprimir(String p) { if (ok(p)) a.runOnUiThread(a::imprimir); }

    /** Un enlace de descarga que la persona tocó. */
    @JavascriptInterface public void pedir(String p, String url) { if (ok(p)) a.pedir(url); }
    @JavascriptInterface public void abrirPdf(String p, String url) {
        if (ok(p) && url != null && url.startsWith("https://")) a.runOnUiThread(() -> a.descargar(url, null, "application/pdf"));
    }

    // Los archivos que arma la página llegan en partes.
    @JavascriptInterface public void archivoInicio(String p) { if (ok(p)) archivo = new ByteArrayOutputStream(); }
    @JavascriptInterface public void archivoParte(String p, String b64) {
        if (!ok(p) || archivo == null) return;
        byte[] b = Base64.decode(b64, Base64.DEFAULT);
        if (archivo.size() + b.length > MAXIMO) { archivo = null; return; }
        archivo.write(b, 0, b.length);
    }
    @JavascriptInterface public void archivoFin(String p, String nombre, String mime) {
        if (!ok(p)) return;
        byte[] b = archivo == null ? null : archivo.toByteArray();
        archivo = null;
        a.guardarArchivo(nombre, mime == null || mime.isEmpty() ? "application/octet-stream" : mime, b);
    }

    /** Se inyecta sólo en la página principal y sólo si es la nuestra. */
    String codigo() {
        return "(function(){if(window.AifaApp)return;var P='" + pase + "',N=window.AifaPuente;if(!N)return;" +
            "window.AifaApp={estado:function(){try{return JSON.parse(N.estado(P))}catch(e){return{}}},pedirPermiso:function(){N.pedirPermiso(P)}," +
            "activar:function(l,u,c){return N.activar(P,l,u,c)},quitar:function(){N.quitar(P)},probar:function(){N.probar(P)},ajustes:function(q){N.ajustes(P,q)}," +
            "abrir:function(u){if(/^(blob|data):/.test(u))bajar(u,'documento.pdf');else N.abrirPdf(P,u)}," +
            // Un PDF que la página quiso mostrar en un recuadro: se deja un botón en su lugar.
            "enMarco:function(u){[].forEach.call(document.querySelectorAll('iframe,embed,object'),function(f){if((f.src||f.data)!==u)return;try{var d=f.contentDocument;if(!d||!d.body)return;" +
            "d.body.innerHTML='';d.body.style.cssText='margin:0;min-height:90vh;display:grid;place-items:center;font-family:sans-serif;background:#f8fafc';var b=d.createElement('button');b.textContent='Abrir PDF';" +
            "b.style.cssText='background:#4f46e5;color:#fff;font:700 16px sans-serif;padding:15px 26px;border:0;border-radius:12px';b.onclick=function(){window.AifaApp.abrir(u)};d.body.appendChild(b)}catch(e){}})}};" +
            "window.print=function(){N.imprimir(P)};" +
            // Descargas armadas en la página (blob: y data:): se guardan en Descargas con su nombre.
            "function bajar(h,n){fetch(h).then(function(r){return r.blob()}).then(function(b){N.archivoInicio(P);var T=393216,i=0;" +
            "(function sig(){if(i>=b.size){N.archivoFin(P,n||'archivo',b.type);return}var f=new FileReader();f.onload=function(){N.archivoParte(P,String(f.result).split(',')[1]||'');i+=T;sig()};" +
            "f.readAsDataURL(b.slice(i,i+T))})()}).catch(function(){N.archivoInicio('');N.archivoFin(P,'','')})}" +
            "function esNuestra(a){return a&&a.tagName==='A'&&a.hasAttribute('download')&&/^(blob|data):/.test(a.href)}" +
            "function deRed(a){return a&&a.tagName==='A'&&/^https?:/.test(a.href)}" +
            "var c=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(esNuestra(this))bajar(this.href,this.download);else{if(deRed(this))N.pedir(P,this.href);c.call(this)}};" +
            "var d=EventTarget.prototype.dispatchEvent;EventTarget.prototype.dispatchEvent=function(e){if(e&&e.type==='click'&&esNuestra(this)&&!this.isConnected){bajar(this.href,this.download);return true}if(e&&e.type==='click'&&deRed(this))N.pedir(P,this.href);return d.call(this,e)};" +
            "document.addEventListener('click',function(e){var a=e.target&&e.target.closest&&e.target.closest('a[href]');if(esNuestra(a)){e.preventDefault();bajar(a.href,a.download)}else if(deRed(a))N.pedir(P,a.href)},true);" +
            "try{window.dispatchEvent(new Event('aifa:app'))}catch(e){}})();";
    }
}
