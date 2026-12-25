package fr.local.pronotemobile;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import android.webkit.JavascriptInterface;

import androidx.core.content.FileProvider;

import java.io.File;
import java.io.FileOutputStream;

/**
 * Ouvre une fiche PDF enregistrée hors-ligne (stockée dans IndexedDB côté web)
 * dans la visionneuse PDF du téléphone, via FileProvider.
 */
public class OfflinePdfBridge {
    private final Context context;

    public OfflinePdfBridge(Context context) {
        this.context = context;
    }

    @JavascriptInterface
    public void openPdf(String base64, String filename) {
        try {
            if (base64 == null || base64.isEmpty()) return;
            String safe = filename == null ? "fiche.pdf" : filename;
            safe = safe.replaceAll("[\\\\/:*?\"<>|\\r\\n]", "-").trim();
            if (safe.isEmpty()) safe = "fiche.pdf";
            if (!safe.toLowerCase().endsWith(".pdf")) safe += ".pdf";

            File dir = new File(context.getCacheDir(), "offline-fiches");
            if (!dir.exists() && !dir.mkdirs()) return;

            // Nettoyage des anciennes fiches mises en cache (plus de 24 h).
            File[] old = dir.listFiles();
            if (old != null) {
                long limit = System.currentTimeMillis() - 24L * 60L * 60L * 1000L;
                for (File f : old) {
                    if (f.lastModified() < limit) {
                        //noinspection ResultOfMethodCallIgnored
                        f.delete();
                    }
                }
            }

            File out = new File(dir, safe);
            byte[] data = Base64.decode(base64, Base64.DEFAULT);
            FileOutputStream fos = new FileOutputStream(out, false);
            try {
                fos.write(data);
                fos.flush();
            } finally {
                try { fos.close(); } catch (Exception ignored) {}
            }

            Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", out);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/pdf");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
        } catch (Exception ignored) {
            // Aucune visionneuse PDF disponible ou erreur d'écriture : on ignore.
        }
    }
}
