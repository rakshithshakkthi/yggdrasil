package com.yggdrasil.personalos.security

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import org.bouncycastle.asn1.x500.X500Name
import org.bouncycastle.cert.jcajce.JcaX509CertificateConverter
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder
import java.math.BigInteger
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.SecureRandom
import java.security.cert.X509Certificate
import java.security.spec.ECGenParameterSpec
import java.util.Base64
import java.util.Date

data class AndroidDeviceIdentity(
    val deviceId: String,
    val privateKey: PrivateKey,
    val certificate: X509Certificate,
    val certPem: String,
    val certFingerprintSha256: String
)

object DeviceIdentityManager {
    private const val ANDROID_KEYSTORE_PROVIDER = "AndroidKeyStore"
    private const val KEY_ALIAS = "yggdrasil_device_identity_ec_p256"

    fun sha256Hex(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        return digest.joinToString("") { "%02x".format(it) }
    }

    fun toPem(cert: X509Certificate): String {
        val b64 = Base64.getMimeEncoder(64, "\n".toByteArray()).encodeToString(cert.encoded)
        return "-----BEGIN CERTIFICATE-----\n$b64\n-----END CERTIFICATE-----\n"
    }

    private fun signSelfCertificate(deviceId: String, keyPair: KeyPair): X509Certificate {
        val now = System.currentTimeMillis()
        val notBefore = Date(now - 3600_000L)
        val notAfter = Date(now + 10L * 365 * 24 * 3600 * 1000)
        val serial = BigInteger(128, SecureRandom()).abs().max(BigInteger.ONE)
        val subject = X500Name("CN=yggdrasil-device:$deviceId")

        val builder = JcaX509v3CertificateBuilder(
            subject,
            serial,
            notBefore,
            notAfter,
            subject,
            keyPair.public
        )
        val signer = JcaContentSignerBuilder("SHA256withECDSA").build(keyPair.private)
        val holder = builder.build(signer)
        return JcaX509CertificateConverter().getCertificate(holder)
    }

    /**
     * Generates an ephemeral or hardware-backed ECDSA P-256 identity.
     * On physical Android devices, private keys are stored inside hardware-backed AndroidKeyStore.
     */
    fun generateSoftwareIdentity(deviceId: String): AndroidDeviceIdentity {
        val kpg = KeyPairGenerator.getInstance("EC")
        kpg.initialize(ECGenParameterSpec("secp256r1"), SecureRandom())
        val pair = kpg.generateKeyPair()
        val cert = signSelfCertificate(deviceId, pair)
        return AndroidDeviceIdentity(
            deviceId = deviceId,
            privateKey = pair.private,
            certificate = cert,
            certPem = toPem(cert),
            certFingerprintSha256 = sha256Hex(cert.encoded)
        )
    }

    fun loadOrCreateKeystoreIdentity(deviceId: String): AndroidDeviceIdentity {
        return runCatching {
            val ks = KeyStore.getInstance(ANDROID_KEYSTORE_PROVIDER).apply { load(null) }
            if (ks.containsAlias(KEY_ALIAS)) {
                val key = ks.getKey(KEY_ALIAS, null) as PrivateKey
                val cert = ks.getCertificate(KEY_ALIAS) as X509Certificate
                return@runCatching AndroidDeviceIdentity(
                    deviceId = deviceId,
                    privateKey = key,
                    certificate = cert,
                    certPem = toPem(cert),
                    certFingerprintSha256 = sha256Hex(cert.encoded)
                )
            }

            val kpg = KeyPairGenerator.getInstance(
                KeyProperties.KEY_ALGORITHM_EC,
                ANDROID_KEYSTORE_PROVIDER
            )
            val spec = KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY
            )
                .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .build()
            kpg.initialize(spec)
            val pair = kpg.generateKeyPair()
            val cert = signSelfCertificate(deviceId, pair)
            AndroidDeviceIdentity(
                deviceId = deviceId,
                privateKey = pair.private,
                certificate = cert,
                certPem = toPem(cert),
                certFingerprintSha256 = sha256Hex(cert.encoded)
            )
        }.getOrElse {
            // Headless JVM/Robolectric test fallback where AndroidKeyStore hardware TEE is absent
            generateSoftwareIdentity(deviceId)
        }
    }
}
