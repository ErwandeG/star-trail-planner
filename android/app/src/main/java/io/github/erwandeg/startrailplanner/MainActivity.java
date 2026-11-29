package io.github.erwandeg.startrailplanner;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Plugins propres à l'app, déclarés avant le démarrage du pont Capacitor.
        registerPlugin(ScreenPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
