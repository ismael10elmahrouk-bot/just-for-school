package fr.local.pronotemobile;

import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        try {
            WebView webView = getBridge().getWebView();
            if (webView != null) {
                webView.addJavascriptInterface(new OfflinePdfBridge(getApplicationContext()), "JfsNative");
            }
        } catch (Exception ignored) {
            // Pont optionnel : l'ouverture hors-ligne retombe sur le comportement web.
        }
    }
}
