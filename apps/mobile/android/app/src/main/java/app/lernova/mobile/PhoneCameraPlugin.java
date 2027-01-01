package app.lernova.mobile;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Environment;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;

/** Beside the file field that opens the camera (M11.4). The field itself is Capacitor's. */
@CapacitorPlugin(name = "PhoneCamera")
public class PhoneCameraPlugin extends Plugin {

    /** Photos stay in the app's own folder after they were taken; none is needed at a new start. */
    @Override
    public void load() {
        File folder = getContext().getExternalFilesDir(Environment.DIRECTORY_PICTURES);
        File[] photos = folder == null ? null : folder.listFiles((in, name) -> name.startsWith("JPEG_"));
        if (photos == null) return;
        for (File photo : photos) photo.delete();
    }

    /** Whether the camera may be used: the field says nothing when it was refused. */
    @PluginMethod
    public void allowed(PluginCall call) {
        int state = getContext().checkSelfPermission(Manifest.permission.CAMERA);
        JSObject answer = new JSObject();
        answer.put("allowed", state == PackageManager.PERMISSION_GRANTED);
        call.resolve(answer);
    }
}
