package com.yggdrasil.personalos

import android.os.Bundle
import com.getcapacitor.BridgeActivity
import com.yggdrasil.personalos.plugins.YggdrasilSqlitePlugin
import com.yggdrasil.personalos.plugins.YggdrasilSyncNetPlugin

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(YggdrasilSqlitePlugin::class.java)
        registerPlugin(YggdrasilSyncNetPlugin::class.java)
        super.onCreate(savedInstanceState)
    }
}
