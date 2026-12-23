package co.deltaoil.despachos;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.TreeSet;

/**
 * Actualización única de Delta Oil Operativa (canal de Despachos).
 * Baja el APK oficial del Release de GitHub en segundo plano y revisa que sea el mismo
 * paquete, firmado con la misma llave que la app instalada y con versión mayor.
 * Instala con PackageInstaller: en Android 12+ pide USER_ACTION_NOT_REQUIRED (sin toque
 * solo si Android lo autoriza en ese equipo). Si Android pide confirmar (STATUS_PENDING_USER_ACTION) queda el
 * diálogo normal de Android. El permiso de fuente solo se pide cuando el usuario toca.
 */
@CapacitorPlugin(name = "Actualizador")
public class ActualizadorPlugin extends Plugin {

    /** Solo se descargan APK de los Releases de este repositorio. */
    static final String ORIGEN = "https://github.com/RicardoPl-deltaoil/app-conductores/releases/download/";
    static final String NOMBRE = "despachos-delta-oil.apk";
    static final long MAXIMO = 200L * 1024 * 1024;

    private volatile boolean bajando = false;
    private volatile String listo = null;

    private File carpeta() {
        File d = new File(getContext().getCacheDir(), "actualizacion");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    private File archivo() { return new File(carpeta(), "operativa.apk"); }

    @SuppressWarnings("deprecation")
    private static long codigo(PackageInfo pi) {
        return Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode;
    }

    private static String hex(byte[] b) {
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format("%02x", x));
        return s.toString();
    }

    private static String sha256(byte[] b) throws Exception {
        return hex(MessageDigest.getInstance("SHA-256").digest(b));
    }

    /** Huellas SHA-256 de los certificados de firma, ordenadas. */
    @SuppressWarnings("deprecation")
    private static TreeSet<String> firmas(PackageInfo pi) throws Exception {
        Signature[] f = null;
        if (Build.VERSION.SDK_INT >= 28 && pi.signingInfo != null) {
            SigningInfo si = pi.signingInfo;
            f = si.hasMultipleSigners() ? si.getApkContentsSigners() : si.getSigningCertificateHistory();
        }
        if ((f == null || f.length == 0) && pi.signatures != null) f = pi.signatures;
        TreeSet<String> r = new TreeSet<>();
        if (f != null) for (Signature s : f) r.add(sha256(s.toByteArray()));
        return r;
    }

    @SuppressWarnings("deprecation")
    private static int banderas() {
        return Build.VERSION.SDK_INT >= 28
            ? PackageManager.GET_SIGNING_CERTIFICATES | PackageManager.GET_SIGNATURES
            : PackageManager.GET_SIGNATURES;
    }

    private PackageInfo instalada() throws Exception {
        Context c = getContext();
        return c.getPackageManager().getPackageInfo(c.getPackageName(), banderas());
    }

    private boolean puedeInstalar() {
        return Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls();
    }

    private static String sha256Archivo(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
        }
        return hex(md.digest());
    }

    /** Devuelve null si el APK sirve; si no, el motivo. */
    private String validar(File f, String version, String sha) {
        try {
            if (!f.exists() || f.length() == 0) return "No hay archivo";
            if (sha != null && !sha.isEmpty() && !sha.equalsIgnoreCase(sha256Archivo(f))) return "El archivo no coincide (sha256)";
            PackageManager pm = getContext().getPackageManager();
            PackageInfo nueva = pm.getPackageArchiveInfo(f.getAbsolutePath(), banderas());
            if (nueva == null) return "El archivo no es un APK válido";
            PackageInfo actual = instalada();
            if (!actual.packageName.equals(nueva.packageName)) return "El paquete no es el de esta app";
            if (codigo(nueva) <= codigo(actual)) return "La versión no es más nueva que la instalada";
            if (version != null && !version.equals(nueva.versionName)) return "La versión del archivo no es la anunciada";
            TreeSet<String> fa = firmas(actual), fn = firmas(nueva);
            if (fa.isEmpty() || fn.isEmpty()) return "No se pudo leer la firma";
            if (!fa.equals(fn)) return "La firma no es la de la app instalada";
            return null;
        } catch (Exception e) {
            return "No se pudo revisar: " + e.getMessage();
        }
    }

    @PluginMethod
    public void info(PluginCall call) {
        try {
            PackageInfo pi = instalada();
            JSObject r = new JSObject();
            r.put("paquete", pi.packageName);
            r.put("versionName", pi.versionName);
            r.put("versionCode", codigo(pi));
            r.put("firma", String.join(",", firmas(pi)));
            r.put("puedeInstalar", puedeInstalar());
            r.put("sdk", Build.VERSION.SDK_INT);
            r.put("bajando", bajando);
            r.put("listo", listo);
            call.resolve(r);
        } catch (Exception e) {
            call.reject("No se pudo leer la app instalada: " + e.getMessage());
        }
    }

    /** descargar({url, version, sha256?}) baja y valida en segundo plano. */
    @PluginMethod
    public void descargar(PluginCall call) {
        final String url = call.getString("url", "");
        final String version = call.getString("version", "");
        final String sha = call.getString("sha256", "");
        if (!url.equals(ORIGEN + "v" + version + "/" + NOMBRE)) {
            call.reject("Dirección no permitida");
            return;
        }
        synchronized (this) {
            if (bajando) { call.reject("Ya se está descargando"); return; }
            bajando = true;
        }
        new Thread(() -> {
            File destino = archivo();
            File parcial = new File(carpeta(), "operativa.apk.parcial");
            try {
                if (version.equals(listo) && validar(destino, version, sha) == null) {
                    JSObject r = new JSObject();
                    r.put("version", version);
                    r.put("yaEstaba", true);
                    call.resolve(r);
                    return;
                }
                listo = null;
                String motivoViejo = validar(destino, version, sha);
                if (motivoViejo == null) {
                    listo = version;
                    JSObject r = new JSObject();
                    r.put("version", version);
                    r.put("yaEstaba", true);
                    call.resolve(r);
                    return;
                }
                destino.delete();
                parcial.delete();
                HttpURLConnection con = (HttpURLConnection) new URL(url).openConnection();
                con.setInstanceFollowRedirects(true);
                con.setConnectTimeout(15000);
                con.setReadTimeout(30000);
                con.setRequestProperty("Accept", "application/octet-stream");
                int st = con.getResponseCode();
                if (st != 200) throw new Exception("Respuesta " + st);
                if (!"https".equals(con.getURL().getProtocol())) throw new Exception("Redirección no segura");
                long total = con.getContentLengthLong();
                if (total > MAXIMO) throw new Exception("Archivo demasiado grande");
                long bajado = 0, aviso = 0;
                try (InputStream in = con.getInputStream(); OutputStream out = new FileOutputStream(parcial)) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        bajado += n;
                        if (bajado > MAXIMO) throw new Exception("Archivo demasiado grande");
                        if (bajado - aviso > 512 * 1024) {
                            aviso = bajado;
                            JSObject p = new JSObject();
                            p.put("bajado", bajado);
                            p.put("total", total);
                            notifyListeners("progreso", p);
                        }
                    }
                } finally {
                    con.disconnect();
                }
                if (total > 0 && bajado != total) throw new Exception("Descarga incompleta");
                if (!parcial.renameTo(destino)) throw new Exception("No se pudo guardar");
                String motivo = validar(destino, version, sha);
                if (motivo != null) {
                    destino.delete();
                    throw new Exception(motivo);
                }
                listo = version;
                JSObject r = new JSObject();
                r.put("version", version);
                r.put("bytes", bajado);
                call.resolve(r);
            } catch (Exception e) {
                parcial.delete();
                call.reject(e.getMessage() == null ? "Error de descarga" : e.getMessage());
            } finally {
                bajando = false;
            }
        }, "actualizador").start();
    }

    static final String ACCION = "co.deltaoil.despachos.ACTUALIZADOR_RESULTADO";
    private volatile Intent confirmacion = null;
    private volatile String confirmacionVersion = null;
    private volatile boolean instalando = false;
    private volatile long instalandoDesde = 0;
    private BroadcastReceiver receptor;

    @Override
    public void load() {
        receptor = new BroadcastReceiver() {
            @Override
            @SuppressWarnings("deprecation")
            public void onReceive(Context c, Intent in) {
                int st = in.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
                String msg = in.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
                boolean usuario = in.getBooleanExtra("usuario", false);
                String version = in.getStringExtra("version");
                instalando = false;
                JSObject r = new JSObject();
                r.put("version", version);
                if (st == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                    confirmacion = (Intent) in.getParcelableExtra(Intent.EXTRA_INTENT);
                    confirmacionVersion = version;
                    r.put("estado", "confirmar");
                    if (usuario && confirmacion != null) abrirConfirmacion(version);
                } else if (st == PackageInstaller.STATUS_SUCCESS) {
                    r.put("estado", "instalada");
                } else {
                    r.put("estado", st == PackageInstaller.STATUS_FAILURE_ABORTED ? "cancelada" : "fallo");
                    r.put("codigo", st);
                }
                if (msg != null) r.put("mensaje", msg);
                notifyListeners("instalacion", r);
            }
        };
        ContextCompat.registerReceiver(getContext(), receptor, new IntentFilter(ACCION), ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    @Override
    protected void handleOnDestroy() {
        try { if (receptor != null) getContext().unregisterReceiver(receptor); } catch (Exception ignored) { }
    }

    /** Abre el diálogo que Android pidió, solo si es de esta misma versión. */
    private boolean abrirConfirmacion(String version) {
        Intent i = confirmacion;
        if (i == null || version == null || !version.equals(confirmacionVersion)) return false;
        confirmacion = null;
        confirmacionVersion = null;
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        return true;
    }

    /** Instalador normal de Android (alternativa cuando no hay sesión sin toque). */
    private void instaladorNormal(File f) {
        Context c = getContext();
        Uri u = FileProvider.getUriForFile(c, c.getPackageName() + ".fileprovider", f);
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setDataAndType(u, "application/vnd.android.package-archive");
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        c.startActivity(i);
    }

    /** Sesión de PackageInstaller; en Android 12+ pide no requerir acción del usuario. */
    private void sesion(File f, boolean usuario, String version) throws Exception {
        Context c = getContext();
        PackageInstaller pi = c.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams sp = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        sp.setAppPackageName(c.getPackageName());
        sp.setSize(f.length());
        if (Build.VERSION.SDK_INT >= 31) sp.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        int id = pi.createSession(sp);
        PackageInstaller.Session s = pi.openSession(id);
        try {
            try (InputStream in = new FileInputStream(f); OutputStream out = s.openWrite("operativa", 0, f.length())) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                s.fsync(out);
            }
            Intent res = new Intent(ACCION).setPackage(c.getPackageName()).putExtra("usuario", usuario).putExtra("version", version);
            int fl = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            PendingIntent pend = PendingIntent.getBroadcast(c, id, res, fl);
            s.commit(pend.getIntentSender());
        } catch (Exception e) {
            s.abandon();
            throw e;
        } finally {
            s.close();
        }
    }

    /**
     * instalar({version, sha256?, modo}) revisa otra vez el APK.
     * modo "auto": solo si ya hay permiso de esta fuente y Android 12+; si Android pide
     * confirmar, avisa con el evento "instalacion" {estado:"confirmar"} sin abrir nada.
     * modo "usuario" (el usuario tocó Instalar): pide el permiso si falta y, si Android
     * pide confirmar, abre su diálogo normal.
     */
    @PluginMethod
    public void instalar(PluginCall call) {
        final String version = call.getString("version", "");
        final String sha = call.getString("sha256", "");
        final boolean usuario = !"auto".equals(call.getString("modo", "usuario"));
        final File f = archivo();
        String motivo = validar(f, version, sha);
        if (motivo != null) {
            listo = null;
            call.reject(motivo);
            return;
        }
        Context c = getContext();
        JSObject r = new JSObject();
        if (!puedeInstalar()) {
            if (!usuario) { r.put("necesitaPermiso", true); call.resolve(r); return; }
            try {
                Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + c.getPackageName()));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                c.startActivity(i);
                r.put("permiso", true);
                call.resolve(r);
            } catch (Exception e) {
                call.reject("No se pudo abrir el permiso: " + e.getMessage());
            }
            return;
        }
        if (!usuario && Build.VERSION.SDK_INT < 31) { r.put("necesitaUsuario", true); call.resolve(r); return; }
        if (usuario && abrirConfirmacion(version)) { r.put("abierto", true); call.resolve(r); return; }
        synchronized (this) {
            // Una sola sesión a la vez; si Android no respondió en 2 min se permite otra.
            if (instalando && System.currentTimeMillis() - instalandoDesde < 120000) { call.reject("Ya hay una instalación en curso"); return; }
            instalando = true;
            instalandoDesde = System.currentTimeMillis();
        }
        confirmacion = null;
        confirmacionVersion = null;
        new Thread(() -> {
            try {
                sesion(f, usuario, version);
                JSObject ok = new JSObject();
                ok.put("sesion", true);
                call.resolve(ok);
            } catch (Exception e) {
                instalando = false;
                if (!usuario) { call.reject("Sesión falló: " + e.getMessage()); return; }
                try {
                    instaladorNormal(f);
                    JSObject ok = new JSObject();
                    ok.put("abierto", true);
                    ok.put("normal", true);
                    call.resolve(ok);
                } catch (Exception e2) {
                    call.reject("No se pudo abrir el instalador: " + e2.getMessage());
                }
            }
        }, "instalador").start();
    }

    /** permiso(): solo cuando el usuario toca; abre el ajuste "Instalar apps de esta fuente". */
    @PluginMethod
    public void permiso(PluginCall call) {
        JSObject r = new JSObject();
        if (puedeInstalar()) { r.put("puedeInstalar", true); call.resolve(r); return; }
        try {
            Context c = getContext();
            Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + c.getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            c.startActivity(i);
            r.put("puedeInstalar", false);
            r.put("abierto", true);
            call.resolve(r);
        } catch (Exception e) {
            call.reject("No se pudo abrir el permiso: " + e.getMessage());
        }
    }

    /** confirmar({version}): abre el diálogo que Android pidió o, si no hay, el instalador normal. */
    @PluginMethod
    public void confirmar(PluginCall call) {
        try {
            if (!abrirConfirmacion(call.getString("version", ""))) instaladorNormal(archivo());
            call.resolve();
        } catch (Exception e) {
            call.reject("No se pudo abrir el instalador: " + e.getMessage());
        }
    }

    /** Borra el APK descargado (después de actualizar o si ya no sirve). */
    @PluginMethod
    public void limpiar(PluginCall call) {
        if (!bajando) {
            File[] l = carpeta().listFiles();
            if (l != null) for (File f : l) f.delete();
            listo = null;
        }
        call.resolve();
    }
}
