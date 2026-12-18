// SPDX-License-Identifier: GPL-3.0-or-later
// Calculadora de Fertilización · © 2026 Juan Manuel Vázquez
package io.github.jmvgap.fertilizacion;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.view.WindowManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.webkit.WebViewAssetLoader;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Map;

/**
 * Calculadora de Fertilización.
 *
 * La app web va dentro del paquete (assets) y se sirve con WebViewAssetLoader
 * bajo https://appassets.androidplatform.net/, así funciona sin conexión.
 *
 * Un WebView no imprime con window.print(), no descarga archivos con
 * a[download] ni abre el selector de archivos por sí solo: para eso está el
 * puente "AndroidApp" (imprimir a PDF, guardar y compartir el CSV) y onShowFileChooser
 * (importar CSV, lotes y resultados del laboratorio).
 *
 * La pestaña Muestreo usa además la ubicación (con permiso del sistema, solo
 * con la app abierta), la vibración y mantiene la pantalla encendida en el
 * trabajo a campo (pantallaEncendida).
 *
 * Como en el pasturómetro, con targetSdk 36 el "atrás" se maneja con
 * OnBackPressedDispatcher y los insets del edge-to-edge se aplican como padding.
 */
public class MainActivity extends ComponentActivity {

    private static final String HOST = "appassets.androidplatform.net";

    private WebView webView;
    private WebViewAssetLoader assetLoader;
    private ValueCallback<Uri[]> callbackArchivo;
    private String contenidoPendiente;
    private String origenUbicacion;
    private GeolocationPermissions.Callback callbackUbicacion;

    // Importar CSV: selector de archivos del sistema.
    private final ActivityResultLauncher<String> elegirArchivo =
            registerForActivityResult(new ActivityResultContracts.GetContent(), uri -> {
                if (callbackArchivo != null) {
                    callbackArchivo.onReceiveValue(uri != null ? new Uri[]{uri} : null);
                    callbackArchivo = null;
                }
            });

    // Exportar (CSV, KML, GeoJSON, respaldo): el usuario elige dónde guardarlo.
    // Se arma el pedido a mano para usar el tipo de cada archivo.
    private final ActivityResultLauncher<Intent> crearArchivo =
            registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), (ActivityResult r) -> {
                Uri uri = r.getResultCode() == Activity.RESULT_OK && r.getData() != null ? r.getData().getData() : null;
                if (uri != null && contenidoPendiente != null) {
                    try (OutputStream os = getContentResolver().openOutputStream(uri)) {
                        os.write(contenidoPendiente.getBytes(StandardCharsets.UTF_8));
                        aviso("Archivo guardado");
                    } catch (Exception e) {
                        aviso("No se pudo guardar el archivo");
                    }
                }
                contenidoPendiente = null;
            });

    // Permiso de ubicación: se responde a la página con lo que decidió el usuario.
    private final ActivityResultLauncher<String[]> pedirUbicacion =
            registerForActivityResult(new ActivityResultContracts.RequestMultiplePermissions(), (Map<String, Boolean> r) -> {
                boolean ok = Boolean.TRUE.equals(r.get(Manifest.permission.ACCESS_FINE_LOCATION))
                        || Boolean.TRUE.equals(r.get(Manifest.permission.ACCESS_COARSE_LOCATION));
                responderUbicacion(ok);
            });

    private void responderUbicacion(boolean ok) {
        if (callbackUbicacion != null) {
            callbackUbicacion.invoke(origenUbicacion, ok, false);
            callbackUbicacion = null;
            origenUbicacion = null;
        }
    }

    /** Funciones que la página llama como window.AndroidApp.xxx(). */
    private class Puente {
        @JavascriptInterface
        public void imprimir(String titulo) {
            runOnUiThread(() -> {
                String t = (titulo == null || titulo.isEmpty()) ? "Informe" : titulo;
                PrintManager pm = (PrintManager) getSystemService(PRINT_SERVICE);
                PrintAttributes atributos = new PrintAttributes.Builder()
                        .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                        .build();
                pm.print(t, webView.createPrintDocumentAdapter(t), atributos);
            });
        }

        @JavascriptInterface
        public void guardarArchivo(String nombre, String contenido, String mime) {
            runOnUiThread(() -> {
                contenidoPendiente = contenido;
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType(mime == null || mime.isEmpty() ? "text/csv" : mime);
                i.putExtra(Intent.EXTRA_TITLE, nombre);
                try {
                    crearArchivo.launch(i);
                } catch (ActivityNotFoundException e) {
                    contenidoPendiente = null;
                    aviso("No se pudo guardar el archivo");
                }
            });
        }

        /** Pantalla encendida mientras se usa la pestaña Campo del muestreo. */
        @JavascriptInterface
        public void pantallaEncendida(boolean si) {
            runOnUiThread(() -> {
                if (si) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }

        /** Escribe el archivo en la caché y abre el menú de compartir del sistema. */
        @JavascriptInterface
        public void compartirArchivo(String nombre, String contenido, String mime) {
            runOnUiThread(() -> {
                try {
                    File carpeta = new File(getCacheDir(), "compartidos");
                    carpeta.mkdirs();
                    File archivo = new File(carpeta, nombre);
                    try (OutputStream os = new FileOutputStream(archivo)) {
                        os.write(contenido.getBytes(StandardCharsets.UTF_8));
                    }
                    Uri uri = FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".archivos", archivo);
                    Intent envio = new Intent(Intent.ACTION_SEND)
                            .setType(mime)
                            .putExtra(Intent.EXTRA_STREAM, uri)
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    envio.setClipData(ClipData.newRawUri(nombre, uri));
                    startActivity(Intent.createChooser(envio, "Compartir ensayo"));
                } catch (Exception e) {
                    aviso("No se pudo compartir el archivo");
                }
            });
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        assetLoader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        webView = new WebView(this);
        webView.setBackgroundColor(0xFFF6F8F5);
        setContentView(webView);

        // Edge-to-edge (obligatorio desde API 35): que nada quede bajo las barras.
        ViewCompat.setOnApplyWindowInsetsListener(webView, (v, windowInsets) -> {
            Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars()
                            | WindowInsetsCompat.Type.displayCutout()
                            | WindowInsetsCompat.Type.ime());
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsetsCompat.CONSUMED;
        });

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);   // localStorage: ensayos, lote, precios y muestreos
        s.setGeolocationEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);

        webView.addJavascriptInterface(new Puente(), "AndroidApp");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return assetLoader.shouldInterceptRequest(request.getUrl());
            }

            // Los links externos (por ejemplo, el código en GitHub) se abren
            // en el navegador, no dentro de la app.
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if (HOST.equals(u.getHost())) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (ActivityNotFoundException e) {
                    aviso("No hay una aplicación para abrir el enlace");
                }
                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                // Solo la propia app puede pedir la ubicación.
                if (origin == null || !origin.contains(HOST)) {
                    callback.invoke(origin, false, false);
                    return;
                }
                if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.ACCESS_FINE_LOCATION)
                        == PackageManager.PERMISSION_GRANTED
                        || ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.ACCESS_COARSE_LOCATION)
                        == PackageManager.PERMISSION_GRANTED) {
                    callback.invoke(origin, true, false);
                    return;
                }
                responderUbicacion(false);
                origenUbicacion = origin;
                callbackUbicacion = callback;
                pedirUbicacion.launch(new String[]{
                        Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION});
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (callbackArchivo != null) callbackArchivo.onReceiveValue(null);
                callbackArchivo = callback;
                try {
                    elegirArchivo.launch("*/*");
                } catch (ActivityNotFoundException e) {
                    callbackArchivo = null;
                    return false;
                }
                return true;
            }
        });

        // "Atrás": primero le pregunta a la página (vuelve de Informe, Ayuda
        // o Acerca de); si la página no lo usa, se cierra la app.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                webView.evaluateJavascript("window.atrasApp ? window.atrasApp() : false", valor -> {
                    if (!"true".equals(valor)) {
                        setEnabled(false);
                        getOnBackPressedDispatcher().onBackPressed();
                        setEnabled(true);
                    }
                });
            }
        });

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl("https://" + HOST + "/assets/index.html");
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) webView.saveState(outState);
    }

    private void aviso(String texto) {
        Toast.makeText(this, texto, Toast.LENGTH_SHORT).show();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
