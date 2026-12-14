package com.opnnlu.aifaops;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Message;
import android.os.PowerManager;
import android.print.PrintManager;
import android.provider.Settings;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/** La plataforma a pantalla completa. Lo que se publica en el sitio se ve aquí sin actualizar la app. */
public class MainActivity extends Activity {
    /** La plataforma necesita un motor web de 2021 o más nuevo. */
    private static final int MOTOR_MINIMO = 90;
    private static final int ARCHIVOS = 1, PERMISO_WEB = 2, PERMISO_AVISOS = 3, PERMISO_LUGAR = 4;
    private FrameLayout raiz;
    private WebView web, ventana;
    private boolean ventanaConPagina;   // false = se abrió sólo para bajar algo o ir a otra app
    private Puente puente;
    private ValueCallback<Uri[]> eligiendo;
    private PermissionRequest pideWeb;
    private GeolocationPermissions.Callback pideLugar;
    private String origenLugar;
    private boolean fallo;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        Avisos.canales(this);
        raiz = new FrameLayout(this);
        raiz.setBackgroundColor(Color.parseColor("#0A1F44"));
        raiz.setFitsSystemWindows(true);
        setContentView(raiz);
        puente = new Puente(this);
        web = nueva();
        web.addJavascriptInterface(puente, "AifaPuente");
        raiz.addView(web, new FrameLayout.LayoutParams(-1, -1));
        int motor = motorWeb();
        if (motor > 0 && motor < MOTOR_MINIMO && !getPreferences(MODE_PRIVATE).getBoolean("sinMotor", false)) motorViejo(motor);
        else if (b == null || web.restoreState(b) == null) web.loadUrl(destino(getIntent()));
        AvisosService.iniciar(this);
        buscarVersion();
        if (getIntent().getBooleanExtra("diagnostico", false)) diagnostico();
    }
    @Override protected void onSaveInstanceState(Bundle b) { super.onSaveInstanceState(b); web.saveState(b); }
    @Override protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        setIntent(i);
        if (i.getBooleanExtra("diagnostico", false)) { diagnostico(); return; }
        String t = i.getStringExtra("tarea");
        if (t == null || t.isEmpty()) return;
        cerrarVentana();
        // Con la plataforma abierta, la tarea se abre sin recargar (igual que desde un aviso del navegador).
        web.evaluateJavascript("(function(){try{var s=navigator.serviceWorker;if(!window.seguimientoModule||!s)return false;" +
                "s.dispatchEvent(new MessageEvent('message',{data:{tipo:'aifa-abrir-tarea',url:" + JSONObject.quote(destino(i)) + ",tarea:" + JSONObject.quote(t) + "}}));return true}catch(e){return false}})()",
                r -> { if (!"true".equals(r)) web.loadUrl(destino(i)); });
    }
    private static boolean permisoPedido;
    @Override protected void onResume() {
        super.onResume();
        web.onResume();
        AvisosService.iniciar(this);
        // Si los quería y el teléfono le quitó el permiso (p. ej. al actualizar la app), se vuelve a pedir una vez.
        if (!permisoPedido && new Guardado(this).deseado() && !Avisos.permitidos(this)) { permisoPedido = true; pedirPermisoDeAvisos(); }
    }
    @Override protected void onPause() { super.onPause(); CookieManager.getInstance().flush(); }
    @Override protected void onDestroy() { cerrarVentana(); raiz.removeAllViews(); web.destroy(); super.onDestroy(); }
    @Override public void onConfigurationChanged(Configuration c) { super.onConfigurationChanged(c); }

    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() {
        if (ventana != null) { if (ventana.canGoBack()) ventana.goBack(); else cerrarVentana(); return; }
        // Primero se cierra lo que esté abierto en la página (como Esc); si no hay nada, la app pasa al fondo.
        web.evaluateJavascript("(function(){var q=['#seg-drawer.is-open','#seg-modal:not([hidden])','#seg-confirm:not([hidden])','.modal.show'];" +
                "if(!q.some(function(s){return document.querySelector(s)}))return false;" +
                "(document.activeElement||document.body).dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',keyCode:27,bubbles:true}));return true})()",
                r -> { if (!"true".equals(r)) { if (web.canGoBack()) web.goBack(); else moveTaskToBack(true); } });
    }

    private static String destino(Intent i) {
        String t = i == null ? null : i.getStringExtra("tarea");
        return t == null || t.isEmpty() ? Config.SITIO : Config.SITIO + "?seg_tarea=" + Uri.encode(t) + "#seguimiento";
    }
    private static boolean nuestra(Uri u) {
        Uri s = Uri.parse(Config.SITIO);
        return u != null && s.getScheme().equals(u.getScheme()) && u.getHost() != null && u.getPort() == s.getPort()
                && (u.getHost().equals(s.getHost()) || u.getHost().equals("www." + s.getHost()));
    }

    private WebView nueva() {
        WebView w = new WebView(this);
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setSupportMultipleWindows(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUserAgentString(s.getUserAgentString() + " AIFAOpsApp/" + version());
        CookieManager.getInstance().setAcceptThirdPartyCookies(w, true);
        w.setBackgroundColor(Color.WHITE);
        w.setWebViewClient(new Cliente());
        w.setWebChromeClient(new Navegador());
        w.setDownloadListener((url, ua, disp, mime, largo) -> {
            // Regla: sólo se descarga lo que la persona pidió (un enlace, un botón o una ventana que
            // abrió). Lo que la página carga sola en un recuadro no: ahí se pone «Abrir PDF».
            if (w == ventana || pedida(url)) { descargar(url, disp, mime); cerrarSiVacia(); }
            else web.evaluateJavascript("window.AifaApp&&AifaApp.enMarco(" + JSONObject.quote(url) + ")", null);
        });
        return w;
    }

    // Lo que la persona pidió bajar, por un minuto (hay enlaces que redirigen o tardan).
    private final java.util.Map<String, Long> pedidas = new java.util.concurrent.ConcurrentHashMap<>();
    void pedir(String url) { if (url != null) pedidas.put(url, System.currentTimeMillis()); }
    private boolean pedida(String url) {
        long limite = System.currentTimeMillis() - 60_000;
        pedidas.values().removeIf(t -> t < limite);
        return pedidas.containsKey(url);
    }

    private class Cliente extends WebViewClient {
        /** El motor de la app no muestra PDF dentro de la página (los descargaba solos al abrir): va un botón. */
        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            String ruta = r.getUrl().getPath(), acepta = r.getRequestHeaders().get("Accept");
            if (r.isForMainFrame() || ruta == null || !ruta.toLowerCase().endsWith(".pdf") || acepta == null || !acepta.contains("text/html")) return null;
            String h = "<meta charset=utf-8><meta name=viewport content='width=device-width'><body style='margin:0;min-height:90vh;display:grid;place-items:center;font-family:sans-serif;background:#f8fafc'>" +
                    "<a href='" + r.getUrl().toString().replace("&", "&amp;").replace("'", "%27").replace("<", "%3C") + "' target='_blank' style='background:#4f46e5;color:#fff;font-weight:700;padding:15px 26px;border-radius:12px;text-decoration:none'>Abrir PDF</a>";
            return new WebResourceResponse("text/html", "utf-8", new ByteArrayInputStream(h.getBytes(StandardCharsets.UTF_8)));
        }
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (v == web && r.isForMainFrame() && r.hasGesture()) pedir(u.toString());
            if (!r.isForMainFrame() || nuestra(u) || "about".equals(u.getScheme()) || "blob".equals(u.getScheme())) return false;
            afuera(u);
            if (v == ventana) cerrarSiVacia();
            return true;
        }
        @Override public void onPageStarted(WebView v, String url, android.graphics.Bitmap f) { if (v == web) { if (url != null && nuestra(Uri.parse(url))) fallo = false; preparar(url); } }
        @Override public void onPageCommitVisible(WebView v, String url) {
            if (v == web) preparar(url); else if (v == ventana && url != null && !url.startsWith("about:")) ventanaConPagina = true;
        }
        @Override public void onPageFinished(WebView v, String url) { if (v == web) preparar(url); }
        @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
            if (v == web && r.isForMainFrame()) sinConexion();
        }
    }
    private void preparar(String url) {
        if (!fallo && url != null && nuestra(Uri.parse(url))) web.evaluateJavascript(puente.codigo(), null);
    }
    private void sinConexion() {
        fallo = true;
        web.loadDataWithBaseURL(null, "<meta name=viewport content='width=device-width'><body style='margin:0;height:100vh;display:grid;place-items:center;background:#0a1f44;color:#fff;font-family:sans-serif;text-align:center'>" +
                "<div style='padding:28px'><h2 style='margin:0 0 8px'>Sin conexión</h2><p style='color:#cbd5e1;margin:0 0 22px'>No se pudo abrir AIFA Ops. Revisa tu internet.</p>" +
                "<a href='" + Config.SITIO + "' style='display:inline-block;background:#4f46e5;color:#fff;font-weight:700;padding:15px 30px;border-radius:12px;text-decoration:none'>Reintentar</a></div>", "text/html", "utf-8", null);
    }
    /** Versión del componente del teléfono que muestra páginas (0 = no se sabe). */
    int motorWeb() {
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("Chrome/([0-9]+)").matcher(web.getSettings().getUserAgentString());
        return m.find() ? Integer.parseInt(m.group(1)) : 0;
    }
    private String paqueteMotor() {
        if (Build.VERSION.SDK_INT >= 26 && WebView.getCurrentWebViewPackage() != null) return WebView.getCurrentWebViewPackage().packageName;
        return "com.google.android.webview";
    }
    /** Con un motor viejo la plataforma se queda cargando: mejor decir qué falta y llevar a actualizarlo. */
    private void motorViejo(int version) {
        // Ventana de Android, no página: la dibuja el teléfono aunque ese componente falle.
        new AlertDialog.Builder(this).setTitle("Falta actualizar un componente").setCancelable(false)
                .setMessage("AIFA Ops usa el WebView de tu teléfono para mostrarse, y el tuyo es muy viejo (versión " + version + "). " + (char) 10 + (char) 10 + "Actualízalo en la tienda de tu teléfono (en Huawei, AppGallery) y vuelve a abrir la app.")
                .setPositiveButton("Actualizar", (d, w) -> { abrirTienda(paqueteMotor()); finish(); })
                .setNegativeButton("Abrir de todos modos", (d, w) -> {
                    getPreferences(MODE_PRIVATE).edit().putBoolean("sinMotor", true).apply();
                    web.loadUrl(destino(getIntent()));
                }).show();
    }
    private void abrirTienda(String paquete) {
        for (String u : new String[]{"appmarket://details?id=" + paquete, "market://details?id=" + paquete, "https://play.google.com/store/apps/details?id=" + paquete}) {
            try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(u)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return; } catch (Exception e) { /* la siguiente */ }
        }
        aviso("Busca «WebView» en la tienda de tu teléfono y actualízalo.");
    }
    /** WhatsApp, correo, teléfono y otros sitios se abren en su app. */
    private void afuera(Uri u) {
        try {
            if ("intent".equals(u.getScheme())) {
                Intent i = Intent.parseUri(u.toString(), Intent.URI_INTENT_SCHEME);
                String otra = i.getStringExtra("browser_fallback_url");
                if (otra != null && otra.startsWith("https://")) u = Uri.parse(otra); else return;
            }
            String e = u.getScheme() == null ? "" : u.getScheme();
            if (e.equals("file") || e.equals("content") || e.equals("javascript")) return;
            startActivity(new Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (ActivityNotFoundException x) { aviso("No hay una app para abrir ese enlace."); }
        catch (Exception x) { /* enlace no válido */ }
    }

    private class Navegador extends WebChromeClient {
        @Override public boolean onCreateWindow(WebView v, boolean dialogo, boolean gesto, Message m) {
            cerrarVentana();
            ventanaConPagina = false;
            ventana = nueva();
            raiz.addView(ventana, new FrameLayout.LayoutParams(-1, -1));
            ((WebView.WebViewTransport) m.obj).setWebView(ventana);
            m.sendToTarget();
            return true;
        }
        @Override public void onCloseWindow(WebView v) { if (v == ventana) cerrarVentana(); }
        @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
            if (eligiendo != null) eligiendo.onReceiveValue(null);
            eligiendo = cb;
            Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
            List<String> tipos = new ArrayList<>();
            for (String t : p.getAcceptTypes()) for (String x : t.split(",")) {
                x = x.trim();
                String m = x.startsWith(".") ? android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(x.substring(1).toLowerCase()) : x;
                if (m != null && m.contains("/") && !tipos.contains(m)) tipos.add(m);
            }
            if (tipos.size() == 1) i.setType(tipos.get(0)); else if (tipos.size() > 1) i.putExtra(Intent.EXTRA_MIME_TYPES, tipos.toArray(new String[0]));
            i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
            try { startActivityForResult(Intent.createChooser(i, "Elegir archivo"), ARCHIVOS); }
            catch (Exception e) { eligiendo = null; return false; }
            return true;
        }
        @Override public void onPermissionRequest(PermissionRequest r) {
            runOnUiThread(() -> {
                boolean camara = false;
                for (String x : r.getResources()) camara |= PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(x);
                if (!nuestra(r.getOrigin()) || !camara) { r.deny(); return; }
                if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) r.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                else { pideWeb = r; requestPermissions(new String[]{Manifest.permission.CAMERA}, PERMISO_WEB); }
            });
        }
        @Override public void onGeolocationPermissionsShowPrompt(String origen, GeolocationPermissions.Callback cb) {
            if (!nuestra(Uri.parse(origen))) { cb.invoke(origen, false, false); return; }
            if (checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED) cb.invoke(origen, true, false);
            else {
                pideLugar = cb; origenLugar = origen;
                requestPermissions(new String[]{Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION}, PERMISO_LUGAR);
            }
        }
        // Video a pantalla completa.
        private View video; private CustomViewCallback alCerrar;
        @Override public void onShowCustomView(View v, CustomViewCallback cb) { video = v; alCerrar = cb; v.setBackgroundColor(Color.BLACK); raiz.addView(v, new FrameLayout.LayoutParams(-1, -1)); }
        @Override public void onHideCustomView() { if (video != null) raiz.removeView(video); video = null; if (alCerrar != null) alCerrar.onCustomViewHidden(); alCerrar = null; }
    }
    private void cerrarSiVacia() { if (ventana != null && !ventanaConPagina) cerrarVentana(); }
    private void cerrarVentana() {
        if (ventana == null) return;
        WebView w = ventana;
        ventana = null;
        ((ViewGroup) w.getParent()).removeView(w);
        w.post(w::destroy);
    }

    @Override protected void onActivityResult(int codigo, int r, Intent d) {
        if (codigo != ARCHIVOS || eligiendo == null) return;
        Uri[] l = null;
        if (r == RESULT_OK && d != null) {
            if (d.getClipData() != null) {
                l = new Uri[d.getClipData().getItemCount()];
                for (int i = 0; i < l.length; i++) l[i] = d.getClipData().getItemAt(i).getUri();
            } else if (d.getData() != null) l = new Uri[]{d.getData()};
        }
        eligiendo.onReceiveValue(l);
        eligiendo = null;
    }
    @Override public void onRequestPermissionsResult(int codigo, String[] p, int[] r) {
        boolean si = r.length > 0 && r[0] == PackageManager.PERMISSION_GRANTED;
        if (codigo == PERMISO_WEB && pideWeb != null) {
            if (si) pideWeb.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE}); else pideWeb.deny();
            pideWeb = null;
        } else if (codigo == PERMISO_LUGAR && pideLugar != null) { pideLugar.invoke(origenLugar, si, false); pideLugar = null; }
        else if (codigo == PERMISO_AVISOS) web.evaluateJavascript("window.dispatchEvent(new Event('aifa:app-permiso'))", null);
    }

    // --- Lo que usa el puente ----------------------------------------------------------
    String version() {
        try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception e) { return "0"; }
    }
    void pedirPermisoDeAvisos() {
        if (Avisos.permitidos(this)) { web.evaluateJavascript("window.dispatchEvent(new Event('aifa:app-permiso'))", null); return; }
        if (Build.VERSION.SDK_INT >= 33 && (shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS) || !getPreferences(MODE_PRIVATE).getBoolean("pedido", false))) {
            getPreferences(MODE_PRIVATE).edit().putBoolean("pedido", true).apply();
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, PERMISO_AVISOS);
        } else abrirAjustes("avisos");
    }
    boolean sinLimiteDeBateria() { return ((PowerManager) getSystemService(POWER_SERVICE)).isIgnoringBatteryOptimizations(getPackageName()); }

    /** Huawei, Honor, Xiaomi, Oppo y Vivo cierran las apps en segundo plano si no se les da este permiso. */
    Intent ajusteDeArranque() {
        String[][] l = {
            {"com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"},
            {"com.huawei.systemmanager", "com.huawei.systemmanager.appcontrol.activity.StartupAppControlActivity"},
            {"com.huawei.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity"},
            {"com.hihonor.systemmanager", "com.hihonor.systemmanager.startupmgr.ui.StartupNormalAppListActivity"},
            {"com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"},
            {"com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"},
            {"com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"}};
        for (String[] x : l) {
            Intent i = new Intent().setComponent(new ComponentName(x[0], x[1]));
            if (getPackageManager().resolveActivity(i, 0) != null) return i;
        }
        return null;
    }
    @SuppressWarnings("BatteryLife")
    void abrirAjustes(String cual) {
        Uri esta = Uri.parse("package:" + getPackageName());
        Intent i = null;
        if ("bateria".equals(cual)) i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, esta);
        else if ("arranque".equals(cual)) i = ajusteDeArranque();
        else if (Build.VERSION.SDK_INT >= 26) i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
        try { if (i != null) { startActivity(i); return; } } catch (Exception e) { /* se abre la ficha de la app */ }
        try { startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, esta)); } catch (Exception e) { aviso("Ábrelo en Ajustes → Aplicaciones → AIFA Ops."); }
    }
    /** Qué ha hecho el teléfono con la app: se abre desde el aviso fijo y se puede compartir. No lleva la llave ni datos de tareas. */
    private void diagnostico() {
        String emui = "";
        try { emui = (String) Class.forName("android.os.SystemProperties").getMethod("get", String.class).invoke(null, "ro.build.version.emui"); } catch (Throwable e) { /* no es Huawei */ }
        Guardado g = new Guardado(this);
        android.app.AlarmManager a = (android.app.AlarmManager) getSystemService(ALARM_SERVICE);
        String t = "AIFA Ops " + version() + "\n" + Build.MANUFACTURER + " " + Build.MODEL + " · Android " + Build.VERSION.RELEASE + (emui == null || emui.isEmpty() ? "" : " · " + emui) +
                "\nAvisos activados: " + (g.activo() ? "sí" : "no") + " · permitidos: " + (Avisos.permitidos(this) ? "sí" : "no") +
                "\nSin límite de batería: " + (sinLimiteDeBateria() ? "sí" : "NO") + " · alarmas exactas: " + (Build.VERSION.SDK_INT < 31 || a.canScheduleExactAlarms() ? "sí" : "NO") +
                "\nRecordatorios del Calendario agendados en el teléfono: " + (g.agendados().isEmpty() ? 0 : g.agendados().split("\n").length) +
                "\nMotor web: " + motorWeb() + "\n\nÚltimas revisiones:\n" + (g.bitacora().isEmpty() ? "ninguna" : g.bitacora());
        new AlertDialog.Builder(this).setTitle("Diagnóstico de avisos").setMessage(t)
                .setPositiveButton("Compartir", (d, w) -> startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, t), "Enviar diagnóstico")))
                .setNegativeButton("Cerrar", null).show();
    }
    void imprimir() {
        WebView w = ventana != null ? ventana : web;
        String n = Archivos.limpio(w.getTitle() == null ? "AIFA Ops" : w.getTitle());
        ((PrintManager) getSystemService(Context.PRINT_SERVICE)).print(n, w.createPrintDocumentAdapter(n), null);
    }
    void aviso(String t) { runOnUiThread(() -> Toast.makeText(this, t, Toast.LENGTH_LONG).show()); }

    private boolean puedeGuardar() {
        if (Build.VERSION.SDK_INT >= 29 || checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED) return true;
        runOnUiThread(() -> requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, 9));
        aviso("Permite guardar archivos y vuelve a intentarlo.");
        return false;
    }
    void guardarArchivo(String nombre, String mime, byte[] datos) {
        if (datos == null || datos.length == 0) { aviso("No se pudo descargar el archivo."); return; }
        if (!puedeGuardar()) return;
        try {
            Uri u = Archivos.guardar(this, nombre, mime, datos);
            aviso("Guardado en Descargas: " + Archivos.limpio(nombre));
            runOnUiThread(() -> Archivos.abrir(this, u, mime));
        } catch (Exception e) { aviso("No se pudo guardar el archivo."); }
    }
    void descargar(String url, String disposicion, String mime) {
        if (url.startsWith("blob:") || url.startsWith("data:")) {
            // Lo arma la página: lo baja con la función del puente.
            web.evaluateJavascript("window.AifaApp&&AifaApp.abrir(" + JSONObject.quote(url) + ")", null);
            return;
        }
        if (url.toLowerCase().contains(".apk")) { afuera(Uri.parse(url)); return; }
        if (!puedeGuardar()) return;
        if ("application/pdf".equals(mime)) { abrirPdf(url, Archivos.limpio(URLUtil.guessFileName(url, disposicion, mime))); return; }
        try {
            String n = Archivos.limpio(URLUtil.guessFileName(url, disposicion, mime));
            DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url)).setMimeType(mime).setTitle(n)
                    .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, n);
            String c = CookieManager.getInstance().getCookie(url);
            if (c != null) r.addRequestHeader("Cookie", c);
            ((DownloadManager) getSystemService(DOWNLOAD_SERVICE)).enqueue(r);
            aviso("Descargando " + n + "…");
        } catch (Exception e) { afuera(Uri.parse(url)); }
    }

    /** Baja el PDF y lo abre de una vez con el lector del teléfono. */
    private void abrirPdf(String url, String nombre) {
        aviso("Abriendo " + nombre + "…");
        String galleta = CookieManager.getInstance().getCookie(url);
        new Thread(() -> {
            try {
                HttpURLConnection x = (HttpURLConnection) new URL(url).openConnection();
                x.setConnectTimeout(15000);
                x.setReadTimeout(60000);
                if (galleta != null) x.setRequestProperty("Cookie", galleta);
                if (x.getResponseCode() != 200) throw new Exception("HTTP " + x.getResponseCode());
                byte[] b = AvisosService.bytes(x.getInputStream(), 120_000_000);
                guardarArchivo(nombre, "application/pdf", b);
            } catch (Exception e) { aviso("No se pudo abrir el PDF. Revisa tu internet."); }
        }).start();
    }

    /** Si hay una versión nueva de la app (cambia muy pocas veces), ofrece descargarla. */
    private void buscarVersion() {
        new Thread(() -> {
            try {
                HttpURLConnection x = (HttpURLConnection) new URL(Config.SITIO + "descargas/version.json?t=" + System.currentTimeMillis()).openConnection();
                x.setConnectTimeout(10000);
                x.setReadTimeout(10000);
                if (x.getResponseCode() != 200) return;
                JSONObject v = new JSONObject(AvisosService.leer(x.getInputStream()));
                if (v.optInt("codigo") <= getPackageManager().getPackageInfo(getPackageName(), 0).versionCode) return;
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    new AlertDialog.Builder(this).setTitle("Hay una versión nueva de la app").setMessage(v.optString("novedades", "Descárgala e instálala encima: no pierdes nada."))
                            .setPositiveButton("Descargar", (d, w) -> afuera(Uri.parse(Config.SITIO + "descargas/AIFA-Ops.apk"))).setNegativeButton("Después", null).show();
                });
            } catch (Exception e) { /* sin internet o sin archivo: no pasa nada */ }
        }).start();
    }
}
