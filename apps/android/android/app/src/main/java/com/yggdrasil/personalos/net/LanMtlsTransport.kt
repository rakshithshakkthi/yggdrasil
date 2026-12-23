package com.yggdrasil.personalos.net

import com.yggdrasil.personalos.security.AndroidDeviceIdentity
import com.yggdrasil.personalos.security.DeviceIdentityManager
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.security.KeyStore
import java.security.SecureRandom
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManager
import javax.net.ssl.X509TrustManager

object LanMtlsTransport {

    fun isPrivateLanAddress(address: InetAddress, allowLoopback: Boolean = false): Boolean {
        if (allowLoopback && address.isLoopbackAddress) {
            return true
        }
        return when (address) {
            is Inet4Address -> address.isSiteLocalAddress || address.isLinkLocalAddress
            is Inet6Address -> {
                val firstByte = address.address[0].toInt() and 0xFF
                address.isLinkLocalAddress || (firstByte and 0xFE) == 0xFC
            }
            else -> false
        }
    }

    fun detectPrivateLanIpv4(): String? {
        val interfaces = runCatching { NetworkInterface.getNetworkInterfaces() }.getOrNull()
            ?: return null
        while (interfaces.hasMoreElements()) {
            val iface = interfaces.nextElement()
            if (!iface.isUp || iface.isLoopback) continue
            val addrs = iface.inetAddresses
            while (addrs.hasMoreElements()) {
                val addr = addrs.nextElement()
                if (addr is Inet4Address && isPrivateLanAddress(addr, allowLoopback = false)) {
                    return addr.hostAddress
                }
            }
        }
        return null
    }

    /**
     * Builds a TLS 1.3 Mutual TLS SSLContext using this device's ECDSA P-256 identity
     * and a strict SHA-256 DER fingerprint pinning TrustManager on both client and server sides.
     */
    fun createPinnedMtlsSslContext(
        identity: AndroidDeviceIdentity,
        allowedPeerFingerprints: Set<String>
    ): SSLContext {
        val normalizedPins = allowedPeerFingerprints.map { it.trim().lowercase() }.toSet()

        val inMemoryKeyStore = KeyStore.getInstance(KeyStore.getDefaultType()).apply {
            load(null, null)
            setKeyEntry(
                "self",
                identity.privateKey,
                CharArray(0),
                arrayOf(identity.certificate)
            )
        }
        val kmf = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm()).apply {
            init(inMemoryKeyStore, CharArray(0))
        }

        val pinnedTrustManager = object : X509TrustManager {
            private fun verifyPinned(chain: Array<out X509Certificate>?) {
                if (chain.isNullOrEmpty()) {
                    throw CertificateException("PEER_CERT_MISSING")
                }
                val actualFp = DeviceIdentityManager.sha256Hex(chain[0].encoded)
                if (!normalizedPins.contains(actualFp)) {
                    throw CertificateException("PEER_CERT_PIN_MISMATCH")
                }
            }

            override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {
                verifyPinned(chain)
            }

            override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
                verifyPinned(chain)
            }

            override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
        }

        return SSLContext.getInstance("TLSv1.3").apply {
            init(kmf.keyManagers, arrayOf<TrustManager>(pinnedTrustManager), SecureRandom())
        }
    }
}
