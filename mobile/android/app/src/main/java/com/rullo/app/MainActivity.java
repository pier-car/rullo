package com.rullo.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(RulloNativePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
