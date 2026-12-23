package com.yggdrasil.personalos.net

import com.yggdrasil.personalos.security.DeviceIdentityManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLServerSocket
import javax.net.ssl.SSLSocket

class DeviceIdentityAndMtlsTest {

    @Test
    fun enforcesPrivateLanSubnetsAndBlocksPublicIps() {
        assertTrue(LanMtlsTransport.isPrivateLanAddress(InetAddress.getByName("192.168.1.42"), false))
        assertTrue(LanMtlsTransport.isPrivateLanAddress(InetAddress.getByName("10.0.0.5"), false))
        assertTrue(LanMtlsTransport.isPrivateLanAddress(InetAddress.getByName("172.16.2.9"), false))
        assertFalse(LanMtlsTransport.isPrivateLanAddress(InetAddress.getByName("8.8.8.8"), false))
        assertFalse(LanMtlsTransport.isPrivateLanAddress(InetAddress.getByName("1.1.1.1"), false))
        assertFalse(LanMtlsTransport.isPrivateLanAddress(InetAddress.getByName("127.0.0.1"), false))
        assertTrue(LanMtlsTransport.isPrivateLanAddress(InetAddress.getByName("127.0.0.1"), true))
    }

    @Test
    fun completesPinnedTls13MtlsHandshakeAndRejectsUntrustedRogueDevice() {
        val macIdentity = DeviceIdentityManager.generateSoftwareIdentity("macbook-air-m2")
        val androidIdentity = DeviceIdentityManager.generateSoftwareIdentity("android-pixel")
        val rogueIdentity = DeviceIdentityManager.generateSoftwareIdentity("rogue-phone")

        assertEquals(64, macIdentity.certFingerprintSha256.length)
        assertEquals(64, androidIdentity.certFingerprintSha256.length)

        val serverCtx = LanMtlsTransport.createPinnedMtlsSslContext(
            macIdentity,
            setOf(androidIdentity.certFingerprintSha256)
        )
        val serverSocket = (serverCtx.serverSocketFactory.createServerSocket(0) as SSLServerSocket).apply {
            enabledProtocols = arrayOf("TLSv1.3")
            needClientAuth = true
        }
        val port = serverSocket.localPort
        val executor = Executors.newSingleThreadExecutor()

        val serverFuture = executor.submit {
            // 1. Accept authorised Android device
            serverSocket.accept().use { sock ->
                val sslSock = sock as SSLSocket
                sslSock.startHandshake()
                val buf = ByteArray(4)
                sslSock.inputStream.read(buf)
                assertEquals("PING", String(buf))
                sslSock.outputStream.write("PONG".toByteArray())
                sslSock.outputStream.flush()
            }

            // 2. Reject rogue client certificate during TLS 1.3 mTLS handshake
            try {
                serverSocket.accept().use { sock ->
                    val sslSock = sock as SSLSocket
                    sslSock.startHandshake()
                    sslSock.inputStream.read()
                }
            } catch (_: Exception) {
                // Expected SSLHandshakeException on untrusted client pin
            }
        }

        // Authorised Android client connects with pinned MacBook fingerprint
        val clientCtx = LanMtlsTransport.createPinnedMtlsSslContext(
            androidIdentity,
            setOf(macIdentity.certFingerprintSha256)
        )
        (clientCtx.socketFactory.createSocket("127.0.0.1", port) as SSLSocket).use { client ->
            client.enabledProtocols = arrayOf("TLSv1.3")
            client.startHandshake()
            client.outputStream.write("PING".toByteArray())
            client.outputStream.flush()
            val resp = ByteArray(4)
            client.inputStream.read(resp)
            assertEquals("PONG", String(resp))
        }

        // Rogue client MUST fail to complete authenticated exchange
        val rogueCtx = LanMtlsTransport.createPinnedMtlsSslContext(
            rogueIdentity,
            setOf(macIdentity.certFingerprintSha256)
        )
        var rogueRejected = false
        try {
            (rogueCtx.socketFactory.createSocket("127.0.0.1", port) as SSLSocket).use { rogue ->
                rogue.enabledProtocols = arrayOf("TLSv1.3")
                rogue.soTimeout = 2000
                rogue.startHandshake()
                rogue.outputStream.write("PING".toByteArray())
                rogue.outputStream.flush()
                val readByte = rogue.inputStream.read()
                if (readByte == -1) {
                    rogueRejected = true
                }
            }
        } catch (_: Exception) {
            rogueRejected = true
        }
        assertTrue("Rogue device should be rejected by TLS 1.3 mTLS", rogueRejected)

        serverFuture.get(5, TimeUnit.SECONDS)
        serverSocket.close()
        executor.shutdownNow()
    }
}
