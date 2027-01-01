package app.lernova.mobile;

import android.view.Window;
import android.view.WindowManager.LayoutParams;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * What the page asks of the screen (M11.4, D124 rule 11): `secret` keeps it out of screenshots,
 * recordings, mirroring and the list of recent apps; `awake` keeps it on.
 */
@CapacitorPlugin(name = "PhoneScreen")
public class PhoneScreenPlugin extends Plugin {

    @PluginMethod
    public void set(PluginCall call) {
        boolean secret = Boolean.TRUE.equals(call.getBoolean("secret", false));
        boolean awake = Boolean.TRUE.equals(call.getBoolean("awake", false));
        getActivity().runOnUiThread(() -> {
            flag(LayoutParams.FLAG_SECURE, secret);
            flag(LayoutParams.FLAG_KEEP_SCREEN_ON, awake);
            call.resolve();
        });
    }

    /** What the phone does now, for the walk (apps/mobile/walk). */
    @PluginMethod
    public void state(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            int flags = getActivity().getWindow().getAttributes().flags;
            call.resolve(new JSObject().put("awake", (flags & LayoutParams.FLAG_KEEP_SCREEN_ON) != 0));
        });
    }

    private void flag(int flag, boolean on) {
        Window window = getActivity().getWindow();
        if (on) window.addFlags(flag);
        else window.clearFlags(flag);
    }
}
