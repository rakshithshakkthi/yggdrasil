use rcgen::{CertificateParams, DistinguishedName, DnType, KeyPair, PKCS_ECDSA_P256_SHA256};
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::ring::default_provider;
use rustls::crypto::{verify_tls12_signature, verify_tls13_signature, WebPkiSupportedAlgorithms};
use rustls::pki_types::{CertificateDer, PrivateKeyDer, ServerName, UnixTime};
use rustls::server::danger::{ClientCertVerified, ClientCertVerifier};
use rustls::{ClientConfig, DigitallySignedStruct, DistinguishedName as RustlsDn, Error as TlsError, ServerConfig, SignatureScheme};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::io::Cursor;
use std::net::{IpAddr, UdpSocket};
use std::sync::Arc;
use std::time::{Duration, Instant};

pub const KEYCHAIN_SERVICE: &str = "com.yggdrasil.personalos";
pub const KEYCHAIN_ACCOUNT_KEY: &str = "device_identity_ecdsa_p256_key_pem";
pub const KEYCHAIN_ACCOUNT_CERT: &str = "device_identity_ecdsa_p256_cert_pem";
pub const MDNS_SERVICE_TYPE: &str = "_yggdrasil-sync._tcp.local.";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceIdentityPublic {
    pub device_id: String,
    pub cert_pem: String,
    pub cert_fingerprint_sha256: String,
}

#[derive(Debug, Clone)]
pub struct DeviceIdentityMaterial {
    pub device_id: String,
    pub cert_pem: String,
    pub private_key_pem: String,
    pub cert_fingerprint_sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredPeerInfo {
    pub device_id_hint: String,
    pub device_name: String,
    pub platform: String,
    pub host: String,
    pub port: u16,
    pub discovered_via: String,
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

pub fn is_private_lan_ip(ip: IpAddr, allow_loopback: bool) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            if allow_loopback && v4.is_loopback() {
                return true;
            }
            v4.is_private() || v4.is_link_local()
        }
        IpAddr::V6(v6) => {
            if allow_loopback && v6.is_loopback() {
                return true;
            }
            let seg0 = v6.segments()[0];
            // fe80::/10 link-local or fc00::/7 unique-local
            (seg0 & 0xffc0) == 0xfe80 || (seg0 & 0xfe00) == 0xfc00
        }
    }
}

pub fn generate_ecdsa_p256_identity(device_id: &str) -> Result<DeviceIdentityMaterial, String> {
    let key_pair = KeyPair::generate_for(&PKCS_ECDSA_P256_SHA256)
        .map_err(|_| "IDENTITY_KEYGEN_FAILED".to_string())?;
    let mut params = CertificateParams::new(vec!["localhost".to_string()])
        .map_err(|_| "IDENTITY_PARAMS_FAILED".to_string())?;
    let mut dn = DistinguishedName::new();
    dn.push(DnType::CommonName, format!("yggdrasil-device:{device_id}"));
    params.distinguished_name = dn;

    let cert = params
        .self_signed(&key_pair)
        .map_err(|_| "IDENTITY_SELFSIGN_FAILED".to_string())?;

    let cert_der = cert.der().as_ref();
    let cert_fingerprint_sha256 = sha256_hex(cert_der);
    let cert_pem = cert.pem();
    let private_key_pem = key_pair.serialize_pem();

    Ok(DeviceIdentityMaterial {
        device_id: device_id.to_string(),
        cert_pem,
        private_key_pem,
        cert_fingerprint_sha256,
    })
}

pub fn load_or_create_keychain_identity(device_id: &str) -> Result<DeviceIdentityMaterial, String> {
    let key_entry = keyring::Entry::new(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT_KEY)
        .map_err(|_| "KEYCHAIN_ENTRY_INIT_FAILED".to_string())?;
    let cert_entry = keyring::Entry::new(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT_CERT)
        .map_err(|_| "KEYCHAIN_ENTRY_INIT_FAILED".to_string())?;

    if let (Ok(private_key_pem), Ok(cert_pem)) = (key_entry.get_password(), cert_entry.get_password())
    {
        if let Ok(certs) = parse_certs_from_pem(&cert_pem) {
            if let Some(first) = certs.first() {
                return Ok(DeviceIdentityMaterial {
                    device_id: device_id.to_string(),
                    cert_pem,
                    private_key_pem,
                    cert_fingerprint_sha256: sha256_hex(first.as_ref()),
                });
            }
        }
    }

    let generated = generate_ecdsa_p256_identity(device_id)?;
    key_entry
        .set_password(&generated.private_key_pem)
        .map_err(|_| "KEYCHAIN_STORE_KEY_FAILED".to_string())?;
    cert_entry
        .set_password(&generated.cert_pem)
        .map_err(|_| "KEYCHAIN_STORE_CERT_FAILED".to_string())?;
    Ok(generated)
}

pub fn detect_private_lan_ipv4() -> Option<String> {
    // Non-transmitting UDP route probe against RFC1918 address to discover active local LAN interface
    let sock = UdpSocket::bind("0.0.0.0:0").ok()?;
    let _ = sock.connect("192.168.0.1:80");
    let local_ip = sock.local_addr().ok()?.ip();
    if is_private_lan_ip(local_ip, false) {
        Some(local_ip.to_string())
    } else {
        None
    }
}

pub fn discover_mdns_peers(timeout_ms: u64) -> Result<Vec<DiscoveredPeerInfo>, String> {
    let daemon = mdns_sd::ServiceDaemon::new().map_err(|_| "MDNS_DAEMON_INIT_FAILED".to_string())?;
    let receiver = daemon
        .browse(MDNS_SERVICE_TYPE)
        .map_err(|_| "MDNS_BROWSE_FAILED".to_string())?;

    let deadline = Instant::now() + Duration::from_millis(timeout_ms.clamp(250, 5000));
    let mut peers = Vec::new();
    let mut seen_hosts = HashSet::new();

    while Instant::now() < deadline {
        let remaining = deadline.saturating_duration_since(Instant::now());
        match receiver.recv_timeout(remaining.min(Duration::from_millis(120))) {
            Ok(mdns_sd::ServiceEvent::ServiceResolved(info)) => {
                if let Some(ip) = info
                    .get_addresses()
                    .iter()
                    .copied()
                    .find(|addr| is_private_lan_ip(*addr, false))
                {
                    let host = ip.to_string();
                    if seen_hosts.insert(format!("{host}:{}", info.get_port())) {
                        let props = info.get_properties();
                        peers.push(DiscoveredPeerInfo {
                            device_id_hint: props
                                .get_property_val_str("did")
                                .unwrap_or("unknown")
                                .to_string(),
                            device_name: info.get_fullname().to_string(),
                            platform: props
                                .get_property_val_str("plat")
                                .unwrap_or("android")
                                .to_string(),
                            host,
                            port: info.get_port(),
                            discovered_via: "mdns".to_string(),
                        });
                    }
                }
            }
            Ok(_) => {}
            Err(_) => break,
        }
    }

    let _ = daemon.shutdown();
    Ok(peers)
}

pub fn parse_certs_from_pem(cert_pem: &str) -> Result<Vec<CertificateDer<'static>>, String> {
    let mut reader = Cursor::new(cert_pem.as_bytes());
    let certs: Result<Vec<_>, _> = rustls_pemfile::certs(&mut reader).collect();
    certs.map_err(|_| "CERT_PEM_PARSE_FAILED".to_string())
}

pub fn parse_private_key_from_pem(key_pem: &str) -> Result<PrivateKeyDer<'static>, String> {
    let mut reader = Cursor::new(key_pem.as_bytes());
    rustls_pemfile::private_key(&mut reader)
        .map_err(|_| "KEY_PEM_PARSE_FAILED".to_string())?
        .ok_or_else(|| "KEY_PEM_EMPTY".to_string())
}

// ============================================================================
// TLS 1.3 Mutual TLS (mTLS) Pinned Certificate Verifiers
// ============================================================================

#[derive(Debug)]
struct PinnedFingerprintServerVerifier {
    allowed_fingerprints: HashSet<String>,
    supported: WebPkiSupportedAlgorithms,
}

impl ServerCertVerifier for PinnedFingerprintServerVerifier {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        _intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp_response: &[u8],
        _now: UnixTime,
    ) -> Result<ServerCertVerified, TlsError> {
        let actual_fp = sha256_hex(end_entity.as_ref());
        if self.allowed_fingerprints.contains(&actual_fp) {
            Ok(ServerCertVerified::assertion())
        } else {
            Err(TlsError::General("SERVER_CERT_PIN_MISMATCH".to_string()))
        }
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, TlsError> {
        verify_tls12_signature(message, cert, dss, &self.supported)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, TlsError> {
        verify_tls13_signature(message, cert, dss, &self.supported)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.supported.supported_schemes()
    }
}

#[derive(Debug)]
struct PinnedFingerprintClientVerifier {
    allowed_fingerprints: HashSet<String>,
    supported: WebPkiSupportedAlgorithms,
}

impl ClientCertVerifier for PinnedFingerprintClientVerifier {
    fn root_hint_subjects(&self) -> &[RustlsDn] {
        &[]
    }

    fn verify_client_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        _intermediates: &[CertificateDer<'_>],
        _now: UnixTime,
    ) -> Result<ClientCertVerified, TlsError> {
        let actual_fp = sha256_hex(end_entity.as_ref());
        if self.allowed_fingerprints.contains(&actual_fp) {
            Ok(ClientCertVerified::assertion())
        } else {
            Err(TlsError::General("CLIENT_CERT_PIN_MISMATCH".to_string()))
        }
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, TlsError> {
        verify_tls12_signature(message, cert, dss, &self.supported)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, TlsError> {
        verify_tls13_signature(message, cert, dss, &self.supported)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.supported.supported_schemes()
    }
}

pub fn build_pinned_mtls_server_config(
    identity: &DeviceIdentityMaterial,
    allowed_client_fingerprints: HashSet<String>,
) -> Result<Arc<ServerConfig>, String> {
    let provider = Arc::new(default_provider());
    let supported = provider.signature_verification_algorithms;
    let certs = parse_certs_from_pem(&identity.cert_pem)?;
    let key = parse_private_key_from_pem(&identity.private_key_pem)?;

    let verifier = Arc::new(PinnedFingerprintClientVerifier {
        allowed_fingerprints: allowed_client_fingerprints,
        supported,
    });

    let cfg = ServerConfig::builder_with_provider(provider)
        .with_protocol_versions(&[&rustls::version::TLS13])
        .map_err(|_| "TLS13_SERVER_PROTOCOL_FAILED".to_string())?
        .with_client_cert_verifier(verifier)
        .with_single_cert(certs, key)
        .map_err(|_| "TLS13_SERVER_CERT_CONFIG_FAILED".to_string())?;

    Ok(Arc::new(cfg))
}

pub fn build_pinned_mtls_client_config(
    identity: &DeviceIdentityMaterial,
    allowed_server_fingerprints: HashSet<String>,
) -> Result<Arc<ClientConfig>, String> {
    let provider = Arc::new(default_provider());
    let supported = provider.signature_verification_algorithms;
    let certs = parse_certs_from_pem(&identity.cert_pem)?;
    let key = parse_private_key_from_pem(&identity.private_key_pem)?;

    let verifier = Arc::new(PinnedFingerprintServerVerifier {
        allowed_fingerprints: allowed_server_fingerprints,
        supported,
    });

    let cfg = ClientConfig::builder_with_provider(provider)
        .with_protocol_versions(&[&rustls::version::TLS13])
        .map_err(|_| "TLS13_CLIENT_PROTOCOL_FAILED".to_string())?
        .dangerous()
        .with_custom_certificate_verifier(verifier)
        .with_client_auth_cert(certs, key)
        .map_err(|_| "TLS13_CLIENT_CERT_CONFIG_FAILED".to_string())?;

    Ok(Arc::new(cfg))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{Ipv4Addr, Ipv6Addr};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};
    use tokio_rustls::{TlsAcceptor, TlsConnector};

    #[test]
    fn validates_private_lan_subnets_and_blocks_public_ips() {
        assert!(is_private_lan_ip(IpAddr::V4(Ipv4Addr::new(192, 168, 1, 42)), false));
        assert!(is_private_lan_ip(IpAddr::V4(Ipv4Addr::new(10, 0, 0, 5)), false));
        assert!(is_private_lan_ip(IpAddr::V4(Ipv4Addr::new(172, 16, 4, 2)), false));
        assert!(is_private_lan_ip(IpAddr::V6("fe80::1".parse::<Ipv6Addr>().unwrap()), false));

        assert!(!is_private_lan_ip(IpAddr::V4(Ipv4Addr::new(8, 8, 8, 8)), false));
        assert!(!is_private_lan_ip(IpAddr::V4(Ipv4Addr::new(1, 1, 1, 1)), false));
        assert!(!is_private_lan_ip(IpAddr::V4(Ipv4Addr::new(127, 0, 0, 1)), false));
        assert!(is_private_lan_ip(IpAddr::V4(Ipv4Addr::new(127, 0, 0, 1)), true));
    }

    #[tokio::test]
    async fn completes_pinned_tls13_mtls_handshake_and_rejects_untrusted_mitm_peer() {
        let mac_id = generate_ecdsa_p256_identity("macbook-m2").expect("mac identity");
        let android_id = generate_ecdsa_p256_identity("android-pixel").expect("android identity");
        let rogue_id = generate_ecdsa_p256_identity("rogue-device").expect("rogue identity");

        let mut server_allowed = HashSet::new();
        server_allowed.insert(android_id.cert_fingerprint_sha256.clone());
        let server_cfg =
            build_pinned_mtls_server_config(&mac_id, server_allowed).expect("server cfg");
        let acceptor = TlsAcceptor::from(server_cfg);

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");

        let server_task = tokio::spawn(async move {
            // Connection 1: authorised Android peer succeeds
            let (stream1, _) = listener.accept().await.expect("accept 1");
            let mut tls1 = acceptor.accept(stream1).await.expect("mtls accept 1");
            let mut buf = [0u8; 4];
            tls1.read_exact(&mut buf).await.expect("read ping");
            assert_eq!(&buf, b"PING");
            tls1.write_all(b"PONG").await.expect("write pong");
            tls1.shutdown().await.expect("shutdown 1");

            // Connection 2: rogue untrusted client MUST be rejected by TLS 1.3 handshake!
            let (stream2, _) = listener.accept().await.expect("accept 2");
            let rejected = acceptor.accept(stream2).await;
            assert!(rejected.is_err());
        });

        // 1. Authorised Android client connects with pinned MacBook server fingerprint
        let mut client_allowed = HashSet::new();
        client_allowed.insert(mac_id.cert_fingerprint_sha256.clone());
        let client_cfg =
            build_pinned_mtls_client_config(&android_id, client_allowed).expect("client cfg");
        let connector = TlsConnector::from(client_cfg);
        let tcp = TcpStream::connect(addr).await.expect("connect 1");
        let server_name = ServerName::try_from("localhost").unwrap();
        let mut tls_client = connector
            .connect(server_name.clone(), tcp)
            .await
            .expect("mtls connect 1");
        tls_client.write_all(b"PING").await.expect("write ping");
        let mut resp = [0u8; 4];
        tls_client.read_exact(&mut resp).await.expect("read pong");
        assert_eq!(&resp, b"PONG");
        let _ = tls_client.shutdown().await;

        // 2. Rogue device with unknown client cert is rejected
        let mut rogue_allowed = HashSet::new();
        rogue_allowed.insert(mac_id.cert_fingerprint_sha256.clone());
        let rogue_cfg =
            build_pinned_mtls_client_config(&rogue_id, rogue_allowed).expect("rogue cfg");
        let rogue_connector = TlsConnector::from(rogue_cfg);
        let tcp2 = TcpStream::connect(addr).await.expect("connect 2");
        let rogue_stream = rogue_connector.connect(server_name, tcp2).await;
        if let Ok(mut s) = rogue_stream {
            // In TLS 1.3 post-handshake client auth alert arrives on first read/write
            let mut probe = [0u8; 4];
            assert!(s.read(&mut probe).await.is_err() || probe == [0u8; 4]);
        }

        server_task.await.expect("server task finished cleanly");
    }
}
