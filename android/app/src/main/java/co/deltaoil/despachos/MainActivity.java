package co.deltaoil.despachos;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.os.Build;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Android exige una notificación mientras se usa la ubicación en segundo plano.
        // Se crea su canal con importancia mínima (sin sonido ni ícono en la barra de estado)
        // antes de que el plugin lo cree con importancia normal.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) {
                NotificationChannel channel = new NotificationChannel(
                        "com.equimaps.capacitor_background_geolocation",
                        getString(R.string.capacitor_background_geolocation_notification_channel_name),
                        NotificationManager.IMPORTANCE_MIN);
                channel.setShowBadge(false);
                channel.enableLights(false);
                channel.enableVibration(false);
                channel.setSound(null, null);
                manager.createNotificationChannel(channel);
            }
        }
        registerPlugin(ActualizadorPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
