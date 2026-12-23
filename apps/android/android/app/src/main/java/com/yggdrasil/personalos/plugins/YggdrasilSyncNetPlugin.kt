package com.yggdrasil.personalos.plugins

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.yggdrasil.personalos.net.LanMtlsTransport
import com.yggdrasil.personalos.security.DeviceIdentityManager
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

@CapacitorPlugin(name = "YggdrasilSyncNet")
class YggdrasilSyncNetPlugin : Plugin() {

    companion object {
        private const val MDNS_SERVICE_TYPE = "_yggdrasil-sync._tcp."
    }

    @PluginMethod
    fun ensureIdentity(call: PluginCall) {
        val deviceId = call.getString("deviceId")
        if (deviceId.isNullOrBlank()) {
            call.reject("deviceId is required", "ANDROID_IDENTITY_ARGS_INVALID")
            return
        }
        try {
            val identity = DeviceIdentityManager.loadOrCreateKeystoreIdentity(deviceId)
            val ret = JSObject()
            ret.put("deviceId", identity.deviceId)
            ret.put("certPem", identity.certPem)
            ret.put("certFingerprintSha256", identity.certFingerprintSha256)
            call.resolve(ret)
        } catch (_: Exception) {
            call.reject("Failed to provision Android Keystore identity", "ANDROID_IDENTITY_FAILED")
        }
    }

    @PluginMethod
    fun getLocalLanIp(call: PluginCall) {
        val ip = LanMtlsTransport.detectPrivateLanIpv4()
        val ret = JSObject()
        ret.put("host", ip ?: JSObject.NULL)
        call.resolve(ret)
    }

    @PluginMethod
    fun discoverMdnsPeers(call: PluginCall) {
        val timeoutMs = (call.getInt("timeoutMs") ?: 1500).coerceIn(300, 5000).toLong()
        val nsdManager = context.getSystemService(Context.NSD_SERVICE) as? NsdManager
        if (nsdManager == null) {
            call.resolve(JSObject().put("peers", JSArray()))
            return
        }

        val discovered = JSArray()
        val latch = CountDownLatch(1)

        val listener = object : NsdManager.DiscoveryListener {
            override fun onStartDiscoveryFailed(serviceType: String?, errorCode: Int) {
                latch.countDown()
            }

            override fun onStopDiscoveryFailed(serviceType: String?, errorCode: Int) {}
            override fun onDiscoveryStarted(serviceType: String?) {}
            override fun onDiscoveryStopped(serviceType: String?) {}
            override fun onServiceLost(serviceInfo: NsdServiceInfo?) {}

            override fun onServiceFound(serviceInfo: NsdServiceInfo) {
                @Suppress("DEPRECATION")
                nsdManager.resolveService(serviceInfo, object : NsdManager.ResolveListener {
                    override fun onResolveFailed(info: NsdServiceInfo?, errorCode: Int) {}
                    override fun onServiceResolved(resolved: NsdServiceInfo) {
                        val hostAddr = resolved.host ?: return
                        if (!LanMtlsTransport.isPrivateLanAddress(hostAddr, allowLoopback = false)) {
                            return
                        }
                        val peerObj = JSObject()
                        peerObj.put("deviceName", resolved.serviceName)
                        peerObj.put("host", hostAddr.hostAddress)
                        peerObj.put("port", resolved.port)
                        peerObj.put("discoveredVia", "mdns")
                        synchronized(discovered) {
                            discovered.put(peerObj)
                        }
                    }
                })
            }
        }

        try {
            nsdManager.discoverServices(MDNS_SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, listener)
            latch.await(timeoutMs, TimeUnit.MILLISECONDS)
        } catch (_: Exception) {
            // Return any peers found prior to timeout/interruption
        } finally {
            runCatching { nsdManager.stopServiceDiscovery(listener) }
        }

        call.resolve(JSObject().put("peers", discovered))
    }
}
