import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import type { AuthorisedDeviceRecord } from '@yggdrasil/database';
import { createAppError, createUuidV7, type AppError } from '@yggdrasil/shared';
import {
  PairingTokenHexSchema,
  PairingWindowController,
  Sha256HexSchema,
  deriveShortAuthenticationCode,
  encodePairingQrUri,
  formatFingerprintBlocks,
  isPrivateLanHost,
  parsePairingQrUri,
  type PairingSessionOffer
} from '@yggdrasil/sync';
import { UuidSchema, type DevicePlatform } from '@yggdrasil/validation';
import { Badge } from '../components/Badge.js';
import { Button } from '../components/Button.js';
import { ErrorBanner } from '../components/ErrorBoundary.js';
import {
  SegmentedControl,
  SelectInput,
  TextArea,
  TextInput
} from '../components/FormControls.js';
import { HoldToConfirmButton } from '../components/HoldToConfirmButton.js';
import {
  AlertTriangle,
  Check,
  Copy,
  Edit3,
  QrCode,
  Radio,
  ShieldCheck,
  WifiOff
} from '../components/Icons.js';
import { ResponsiveModal } from '../components/ResponsiveModal.js';
import { SurfaceCard } from '../components/SurfaceCard.js';
import { useDatabaseRuntime } from '../context/DatabaseContext.js';

function FieldLabel({
  htmlFor,
  children
}: {
  readonly htmlFor: string;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <label
      htmlFor={htmlFor}
      className="block mb-1.5 text-[11px] font-semibold uppercase tracking-[0.10em] text-[var(--ink-parchment)]"
    >
      {children}
    </label>
  );
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatPlatformLabel(platform: DevicePlatform): string {
  return platform === 'macos' ? 'macOS (MacBook)' : 'Android Smartphone';
}

function formatIsoShort(iso: string | null): string {
  if (!iso) return 'Never';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

async function decodeQrImageFileOffline(file: File): Promise<string | null> {
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read QR image file.'));
      el.src = bitmapUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const decoded = jsQR(imageData.data, imageData.width, imageData.height);
    return decoded?.data ?? null;
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

export function DevicePairingAndSyncPanel(): React.JSX.Element {
  const { runtime, revision, notifyLocalChange } = useDatabaseRuntime();

  const [devices, setDevices] = useState<readonly AuthorisedDeviceRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [panelError, setPanelError] = useState<AppError | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Rename local device
  const [editingSelfName, setEditingSelfName] = useState<boolean>(false);
  const [selfNameDraft, setSelfNameDraft] = useState<string>('');

  // Initiate Pairing Modal
  const pairingControllerRef = useRef<PairingWindowController>(new PairingWindowController());
  const [initiateOpen, setInitiateOpen] = useState<boolean>(false);
  const [offerHostInput, setOfferHostInput] = useState<string>('192.168.1.10');
  const [offerPortInput, setOfferPortInput] = useState<string>('48443');
  const [activeOffer, setActiveOffer] = useState<PairingSessionOffer | null>(null);
  const [offerQrDataUrl, setOfferQrDataUrl] = useState<string | null>(null);
  const [offerRemainingSec, setOfferRemainingSec] = useState<number>(0);
  const [offerError, setOfferError] = useState<string | null>(null);
  const [copiedUri, setCopiedUri] = useState<boolean>(false);

  // Join / Pair Device Modal
  const [joinOpen, setJoinOpen] = useState<boolean>(false);
  const [joinMode, setJoinMode] = useState<'qr' | 'manual'>('qr');
  const [qrUriInput, setQrUriInput] = useState<string>('');
  const [parsedOffer, setParsedOffer] = useState<PairingSessionOffer | null>(null);
  const [manualName, setManualName] = useState<string>('');
  const [manualPlatform, setManualPlatform] = useState<DevicePlatform>('android');
  const [manualIp, setManualIp] = useState<string>('');
  const [manualPort, setManualPort] = useState<string>('48443');
  const [manualDeviceId, setManualDeviceId] = useState<string>('');
  const [manualFingerprint, setManualFingerprint] = useState<string>('');
  const [manualToken, setManualToken] = useState<string>('');
  const [sasCode, setSasCode] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [submittingJoin, setSubmittingJoin] = useState<boolean>(false);

  const loadDevices = useCallback(async () => {
    if (!runtime) return;
    setLoading(true);
    const res = await runtime.devices.listDevices();
    if (!res.ok) {
      setPanelError(res.error);
      setLoading(false);
      return;
    }
    setDevices(res.value);
    setPanelError(null);
    setLoading(false);
  }, [runtime]);

  useEffect(() => {
    void loadDevices();
  }, [loadDevices, revision]);

  const selfDevice = useMemo(() => devices.find((d) => d.isSelf) ?? null, [devices]);
  const activePeer = useMemo(
    () => devices.find((d) => !d.isSelf && d.status === 'authorised') ?? null,
    [devices]
  );
  const revokedPeers = useMemo(
    () => devices.filter((d) => !d.isSelf && d.status === 'revoked'),
    [devices]
  );
  const authorisedCount = (selfDevice ? 1 : 0) + (activePeer ? 1 : 0);

  // Countdown tick while pairing window is open
  useEffect(() => {
    if (!initiateOpen || !activeOffer) return;
    const tick = (): void => {
      const nowSec = Math.floor(Date.now() / 1000);
      const remaining = activeOffer.expiresAtEpochSec - nowSec;
      if (remaining <= 0) {
        pairingControllerRef.current.closeWindow();
        setActiveOffer(null);
        setOfferQrDataUrl(null);
        setOfferRemainingSec(0);
        setOfferError('Pairing window expired after 5 minutes. Generate a fresh code to retry.');
      } else {
        setOfferRemainingSec(remaining);
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [initiateOpen, activeOffer]);

  // Compute live Short Authentication String (SAS) when join fields are valid
  useEffect(() => {
    if (!joinOpen || !selfDevice) {
      setSasCode(null);
      return;
    }
    let cancelled = false;
    const peerFp =
      joinMode === 'qr'
        ? parsedOffer?.initiatorFingerprintSha256 ?? ''
        : manualFingerprint.trim().toLowerCase();
    const tok =
      joinMode === 'qr'
        ? parsedOffer?.tokenHex ?? ''
        : manualToken.trim().toLowerCase();

    if (!Sha256HexSchema.safeParse(peerFp).success || !PairingTokenHexSchema.safeParse(tok).success) {
      setSasCode(null);
      return;
    }

    void deriveShortAuthenticationCode(selfDevice.certFingerprintSha256, peerFp, tok).then(
      (code) => {
        if (!cancelled) setSasCode(code);
      }
    );

    return () => {
      cancelled = true;
    };
  }, [joinOpen, joinMode, parsedOffer, manualFingerprint, manualToken, selfDevice]);

  const handleSaveSelfName = async (): Promise<void> => {
    if (!runtime || !selfDevice) return;
    const trimmed = selfNameDraft.trim();
    if (!trimmed) {
      setPanelError(
        createAppError('VALIDATION_ERROR', 'Device name cannot be empty.', 'DEVICE_NAME_EMPTY')
      );
      return;
    }
    const res = await runtime.devices.bindLocalCertificateIdentity(
      selfDevice.certPem,
      selfDevice.certFingerprintSha256,
      trimmed
    );
    if (!res.ok) {
      setPanelError(res.error);
      return;
    }
    setEditingSelfName(false);
    setStatusMessage(`Local device renamed to "${trimmed}".`);
    notifyLocalChange();
  };

  const handleGeneratePairingOffer = async (): Promise<void> => {
    if (!selfDevice) return;
    setOfferError(null);
    setCopiedUri(false);

    const host = offerHostInput.trim();
    if (!isPrivateLanHost(host)) {
      setOfferError(
        'Pairing host must be a private local network address (10.x.x.x, 172.16-31.x.x, 192.168.x.x, or .local). Public IP addresses are blocked.'
      );
      return;
    }

    const port = Number(offerPortInput);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      setOfferError('TCP port must be an integer between 1024 and 65535.');
      return;
    }

    const offer = pairingControllerRef.current.openWindow({
      host,
      port,
      initiatorDeviceId: selfDevice.id,
      initiatorDeviceName: selfDevice.deviceName,
      initiatorPlatform: selfDevice.platform,
      initiatorFingerprintSha256: selfDevice.certFingerprintSha256
    });
    const uri = encodePairingQrUri(offer);

    try {
      const dataUrl = await QRCode.toDataURL(uri, {
        errorCorrectionLevel: 'M',
        margin: 2,
        width: 240,
        color: {
          dark: '#EDE7DB',
          light: '#0A0A0D'
        }
      });
      setActiveOffer(offer);
      setOfferQrDataUrl(dataUrl);
      setOfferRemainingSec(offer.expiresAtEpochSec - Math.floor(Date.now() / 1000));
    } catch {
      setOfferError('Failed to render local QR code.');
    }
  };

  const handleCloseInitiateModal = (): void => {
    pairingControllerRef.current.closeWindow();
    setActiveOffer(null);
    setOfferQrDataUrl(null);
    setOfferError(null);
    setInitiateOpen(false);
  };

  const handleCopyPairingUri = async (): Promise<void> => {
    if (!activeOffer) return;
    const uri = encodePairingQrUri(activeOffer);
    try {
      await navigator.clipboard.writeText(uri);
      setCopiedUri(true);
    } catch {
      setOfferError('Clipboard access was unavailable; select and copy the URI manually.');
    }
  };

  const handleParseQrUri = (raw: string): void => {
    setQrUriInput(raw);
    setJoinError(null);
    if (!raw.trim()) {
      setParsedOffer(null);
      return;
    }
    const parsed = parsePairingQrUri(raw);
    if (!parsed.ok) {
      setParsedOffer(null);
      setJoinError(parsed.error.userMessage);
      return;
    }
    setParsedOffer(parsed.value);
  };

  const handleQrImageUpload = async (
    event: React.ChangeEvent<HTMLInputElement>
  ): Promise<void> => {
    const file = event.target.files?.[0];
    if (!file) return;
    setJoinError(null);
    try {
      const decoded = await decodeQrImageFileOffline(file);
      if (!decoded) {
        setJoinError('No valid QR code was detected in the selected image.');
        return;
      }
      handleParseQrUri(decoded);
    } catch {
      setJoinError('Unable to decode QR image locally.');
    }
  };

  const handleConfirmJoinPairing = async (): Promise<void> => {
    if (!runtime || !selfDevice) return;
    setJoinError(null);
    setSubmittingJoin(true);

    try {
      if (joinMode === 'qr') {
        const parsed = parsePairingQrUri(qrUriInput);
        if (!parsed.ok) {
          setJoinError(parsed.error.userMessage);
          return;
        }
        const offer = parsed.value;
        const authRes = await runtime.devices.authorizePeerDevice({
          deviceId: offer.initiatorDeviceId,
          deviceName: offer.initiatorDeviceName,
          platform: offer.initiatorPlatform,
          certPem: `-----BEGIN YGGDRASIL PINNED FINGERPRINT-----\n${offer.initiatorFingerprintSha256}\n-----END YGGDRASIL PINNED FINGERPRINT-----`,
          certFingerprintSha256: offer.initiatorFingerprintSha256,
          lastKnownIp: offer.host,
          lastKnownPort: offer.port
        });
        if (!authRes.ok) {
          setJoinError(authRes.error.userMessage);
          return;
        }
        setStatusMessage(
          `Authorised paired device "${authRes.value.deviceName}" (${offer.host}:${offer.port}).`
        );
        setJoinOpen(false);
        setQrUriInput('');
        setParsedOffer(null);
        notifyLocalChange();
        return;
      }

      // Manual LAN IP Fallback Mode
      const ip = manualIp.trim();
      if (!isPrivateLanHost(ip)) {
        setJoinError(
          'Host address must be a private local network IP (10.x.x.x, 172.16-31.x.x, 192.168.x.x, or .local). Public internet addresses are rejected.'
        );
        return;
      }

      const port = Number(manualPort);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) {
        setJoinError('Port must be an integer between 1024 and 65535.');
        return;
      }

      const fpRes = Sha256HexSchema.safeParse(manualFingerprint);
      if (!fpRes.success) {
        setJoinError(fpRes.error.issues[0]?.message ?? 'Invalid SHA-256 fingerprint.');
        return;
      }

      const tokRes = PairingTokenHexSchema.safeParse(manualToken);
      if (!tokRes.success) {
        setJoinError(tokRes.error.issues[0]?.message ?? 'Invalid one-time pairing token.');
        return;
      }

      const resolvedDeviceId = manualDeviceId.trim() || createUuidV7();
      const idRes = UuidSchema.safeParse(resolvedDeviceId);
      if (!idRes.success) {
        setJoinError('Peer Device ID must be a valid UUID (or leave blank to assign one).');
        return;
      }

      const name = manualName.trim() || 'Paired Peer';
      const authRes = await runtime.devices.authorizePeerDevice({
        deviceId: idRes.data,
        deviceName: name,
        platform: manualPlatform,
        certPem: `-----BEGIN YGGDRASIL PINNED FINGERPRINT-----\n${fpRes.data}\n-----END YGGDRASIL PINNED FINGERPRINT-----`,
        certFingerprintSha256: fpRes.data,
        lastKnownIp: ip,
        lastKnownPort: port
      });
      if (!authRes.ok) {
        setJoinError(authRes.error.userMessage);
        return;
      }

      setStatusMessage(`Authorised paired device "${authRes.value.deviceName}" via Manual LAN IP (${ip}:${port}).`);
      setJoinOpen(false);
      setManualName('');
      setManualIp('');
      setManualDeviceId('');
      setManualFingerprint('');
      setManualToken('');
      notifyLocalChange();
    } finally {
      setSubmittingJoin(false);
    }
  };

  const handleRevokePeer = async (peer: AuthorisedDeviceRecord): Promise<void> => {
    if (!runtime) return;
    const res = await runtime.devices.revokePeerDevice(peer.id);
    if (!res.ok) {
      setPanelError(res.error);
      return;
    }
    setStatusMessage(
      `Device "${peer.deviceName}" was revoked. Future synchronisation requests from its certificate will be rejected.`
    );
    notifyLocalChange();
  };

  return (
    <SurfaceCard
      variant="alchemical"
      romanIndex="IV"
      eyebrow="Two-Device Cryptographic Trust"
      title="Device Identity, Pairing & Revocation"
      subtitle="Strict two-device local-network allowlist (one MacBook and one Android smartphone). Zero cloud relay."
      headerAction={
        <Badge tone={activePeer ? 'verdigris' : 'gold'} mono>
          {authorisedCount} / 2 Authorised
        </Badge>
      }
    >
      {panelError && (
        <div className="mb-4">
          <ErrorBanner error={panelError} onRetry={() => void loadDevices()} />
        </div>
      )}

      {statusMessage && (
        <div
          role="status"
          className="mb-4 rounded-[var(--radius-sm)] border border-[#3D5C51] bg-[rgba(110,152,135,0.12)] px-3.5 py-2.5 flex items-center justify-between gap-3"
        >
          <p className="text-[13px] text-[var(--ink-ivory)]">{statusMessage}</p>
          <Button size="sm" variant="ghost" onClick={() => setStatusMessage(null)}>
            Dismiss
          </Button>
        </div>
      )}

      {loading ? (
        <p className="text-[13.5px] text-[var(--ink-pewter)]">Loading local device identity...</p>
      ) : (
        <div className="space-y-5">
          {/* Local Self Identity */}
          {selfDevice && (
            <div className="rounded-[var(--radius-md)] bg-[var(--surface-void)] border border-[var(--border-hairline)] p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge tone="gold" mono>
                      This Device
                    </Badge>
                    <Badge tone="neutral">{formatPlatformLabel(selfDevice.platform)}</Badge>
                  </div>
                  {editingSelfName ? (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <TextInput
                        aria-label="Local device name"
                        value={selfNameDraft}
                        onChange={(e) => setSelfNameDraft(e.target.value)}
                        className="max-w-[260px]"
                      />
                      <Button size="sm" variant="primary" onClick={() => void handleSaveSelfName()}>
                        Save Name
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setEditingSelfName(false)}
                      >
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    <div className="mt-2 flex items-center gap-2">
                      <h4 className="text-[16px] font-medium text-[var(--ink-ivory)]">
                        {selfDevice.deviceName}
                      </h4>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setSelfNameDraft(selfDevice.deviceName);
                          setEditingSelfName(true);
                        }}
                        leftIcon={<Edit3 size={13} />}
                      >
                        Rename
                      </Button>
                    </div>
                  )}
                </div>
                <div className="text-right">
                  <p className="text-[11px] uppercase tracking-[0.08em] text-[var(--ink-pewter)]">
                    Device UUID
                  </p>
                  <p className="font-mono-telemetry text-[11.5px] text-[var(--ink-parchment)] break-all">
                    {selfDevice.id}
                  </p>
                </div>
              </div>

              <div className="pt-2.5 border-t border-[var(--border-hairline)]">
                <p className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[var(--gold-antique)]">
                  X.509 Certificate SHA-256 Fingerprint
                </p>
                <p
                  data-testid="self-cert-fingerprint"
                  className="mt-1 font-mono-telemetry text-[11.5px] text-[var(--ink-ivory)] break-all leading-relaxed"
                >
                  {formatFingerprintBlocks(selfDevice.certFingerprintSha256)}
                </p>
              </div>
            </div>
          )}

          {/* Paired Peer Slot */}
          {activePeer ? (
            <div
              data-testid="authorised-peer-card"
              className="rounded-[var(--radius-md)] bg-[var(--surface-graphite)] border border-[var(--border-alchemical)] p-4 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge tone="verdigris">Authorised Peer</Badge>
                    <Badge tone="neutral">{formatPlatformLabel(activePeer.platform)}</Badge>
                  </div>
                  <h4 className="mt-2 text-[16px] font-medium text-[var(--ink-ivory)]">
                    {activePeer.deviceName}
                  </h4>
                  <p className="mt-0.5 font-mono-telemetry text-[11.5px] text-[var(--ink-pewter)] break-all">
                    ID: {activePeer.id}
                  </p>
                </div>
                <ShieldCheck size={20} className="text-[#8FB8A7] shrink-0" />
              </div>

              <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[12.5px]">
                <div className="rounded-[var(--radius-sm)] bg-[var(--surface-void)] border border-[var(--border-hairline)] p-2.5">
                  <dt className="text-[11px] uppercase tracking-[0.08em] text-[var(--ink-pewter)]">
                    Last Known LAN Endpoint
                  </dt>
                  <dd className="mt-1 font-mono-telemetry text-[var(--gold-champagne)]">
                    {activePeer.lastKnownIp && activePeer.lastKnownPort
                      ? `${activePeer.lastKnownIp}:${activePeer.lastKnownPort}`
                      : 'Discover via mDNS'}
                  </dd>
                </div>
                <div className="rounded-[var(--radius-sm)] bg-[var(--surface-void)] border border-[var(--border-hairline)] p-2.5">
                  <dt className="text-[11px] uppercase tracking-[0.08em] text-[var(--ink-pewter)]">
                    Paired At
                  </dt>
                  <dd className="mt-1 font-mono-telemetry text-[var(--ink-ivory)]">
                    {formatIsoShort(activePeer.pairedAt)}
                  </dd>
                </div>
                <div className="rounded-[var(--radius-sm)] bg-[var(--surface-void)] border border-[var(--border-hairline)] p-2.5">
                  <dt className="text-[11px] uppercase tracking-[0.08em] text-[var(--ink-pewter)]">
                    Last Successful Sync
                  </dt>
                  <dd className="mt-1 font-mono-telemetry text-[var(--ink-parchment)]">
                    {activePeer.lastSyncAt ? formatIsoShort(activePeer.lastSyncAt) : 'Pending M5 sync'}
                  </dd>
                </div>
              </dl>

              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[var(--ink-pewter)]">
                  Pinned Peer Certificate SHA-256
                </p>
                <p className="mt-1 font-mono-telemetry text-[11px] text-[var(--ink-parchment)] break-all">
                  {formatFingerprintBlocks(activePeer.certFingerprintSha256)}
                </p>
              </div>

              {/* Mandatory Part 5.3 Honest Revocation Limitation Notice */}
              <div className="rounded-[var(--radius-sm)] border border-[rgba(176,120,66,0.4)] bg-[rgba(176,120,66,0.08)] p-3 flex items-start gap-2.5">
                <AlertTriangle size={16} className="mt-0.5 shrink-0 text-[var(--gold-champagne)]" />
                <p className="text-[12.5px] text-[var(--ink-parchment)] leading-relaxed">
                  Revoking this device immediately rejects all future local-network synchronisation
                  attempts from its certificate. Because Yggdrasil has no cloud relay, revocation
                  cannot reach or remotely erase a disconnected or lost device.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <p className="text-[12px] text-[var(--ink-pewter)]">
                  Two-device ceiling reached (2 / 2). Revoke this peer to pair a replacement device.
                </p>
                <HoldToConfirmButton
                  label="Hold to Revoke Device"
                  onConfirm={() => void handleRevokePeer(activePeer)}
                />
              </div>
            </div>
          ) : (
            <div className="rounded-[var(--radius-md)] bg-[var(--surface-graphite)] border border-[var(--border-hairline)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <WifiOff size={18} className="mt-0.5 shrink-0 text-[var(--gold-muted)]" />
                <div>
                  <h4 className="text-[14.5px] font-medium text-[var(--ink-ivory)]">
                    No Paired Companion Device
                  </h4>
                  <p className="mt-1 text-[13px] text-[var(--ink-parchment)] leading-relaxed">
                    Pair your second authorised device over your private local Wi-Fi network using a
                    5-minute expiring QR code or manual LAN IP fallback.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <Button
                  variant="primary"
                  onClick={() => {
                    setOfferError(null);
                    setActiveOffer(null);
                    setOfferQrDataUrl(null);
                    setInitiateOpen(true);
                  }}
                  leftIcon={<QrCode size={15} />}
                >
                  Show Pairing QR
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setJoinError(null);
                    setParsedOffer(null);
                    setJoinOpen(true);
                  }}
                  leftIcon={<Radio size={15} />}
                >
                  Pair with Device
                </Button>
              </div>
            </div>
          )}

          {/* Revoked Devices Audit Trail */}
          {revokedPeers.length > 0 && (
            <div className="pt-2 border-t border-[var(--border-hairline)] space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[var(--ink-pewter)]">
                Revoked Devices ({revokedPeers.length})
              </p>
              <div className="space-y-2">
                {revokedPeers.map((revoked) => (
                  <div
                    key={revoked.id}
                    className="rounded-[var(--radius-sm)] bg-[var(--surface-void)] border border-[var(--border-hairline)] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12.5px]"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Badge tone="cinnabar">Revoked</Badge>
                      <span className="text-[var(--ink-parchment)] truncate">
                        {revoked.deviceName}
                      </span>
                    </div>
                    <span className="font-mono-telemetry text-[11px] text-[var(--ink-pewter)]">
                      Revoked {formatIsoShort(revoked.revokedAt)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal 1: Initiate Pairing & Offline QR Display */}
      <ResponsiveModal
        isOpen={initiateOpen}
        eyebrow="One-Time Pairing Window (300s TTL)"
        title="Initiate Local Device Pairing"
        onClose={handleCloseInitiateModal}
        footer={
          <div className="flex items-center justify-end gap-2.5">
            <Button variant="ghost" onClick={handleCloseInitiateModal}>
              Close Window
            </Button>
            {!activeOffer && (
              <Button variant="primary" onClick={() => void handleGeneratePairingOffer()}>
                Generate One-Time QR
              </Button>
            )}
          </div>
        }
      >
        <div className="space-y-4">
          {offerError && (
            <div
              role="alert"
              className="rounded-[var(--radius-sm)] border border-[#7D3A3A] bg-[rgba(176,74,74,0.12)] px-3.5 py-2.5 text-[13px] text-[var(--ink-ivory)]"
            >
              {offerError}
            </div>
          )}

          {!activeOffer ? (
            <div className="space-y-4">
              <p className="text-[13.5px] text-[var(--ink-parchment)] leading-relaxed">
                Confirm this device&apos;s private LAN IP address and local listener port. The
                generated 256-bit pairing token is single-use, expires in 5 minutes, and is never
                written to source code or cloud servers.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <FieldLabel htmlFor="offer-lan-ip">Local LAN IP Address</FieldLabel>
                  <TextInput
                    id="offer-lan-ip"
                    value={offerHostInput}
                    onChange={(e) => setOfferHostInput(e.target.value)}
                    placeholder="192.168.1.10"
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="offer-lan-port">TCP Port</FieldLabel>
                  <TextInput
                    id="offer-lan-port"
                    type="number"
                    value={offerPortInput}
                    onChange={(e) => setOfferPortInput(e.target.value)}
                    placeholder="48443"
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <Badge tone="gold" mono>
                  Expires in {formatCountdown(offerRemainingSec)}
                </Badge>
                <span className="font-mono-telemetry text-[11.5px] text-[var(--ink-pewter)]">
                  {activeOffer.host}:{activeOffer.port}
                </span>
              </div>

              {offerQrDataUrl && (
                <div className="flex justify-center py-2">
                  <div className="p-3 rounded-[var(--radius-md)] bg-[#0A0A0D] border border-[var(--border-alchemical)]">
                    <img
                      src={offerQrDataUrl}
                      alt="Offline Yggdrasil one-time pairing QR code"
                      data-testid="pairing-qr-image"
                      width={220}
                      height={220}
                      className="block rounded-[var(--radius-xs)]"
                    />
                  </div>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <FieldLabel htmlFor="pairing-uri-readonly">Pairing URI (Copyable)</FieldLabel>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void handleCopyPairingUri()}
                    leftIcon={copiedUri ? <Check size={13} /> : <Copy size={13} />}
                  >
                    {copiedUri ? 'Copied' : 'Copy URI'}
                  </Button>
                </div>
                <TextArea
                  id="pairing-uri-readonly"
                  readOnly
                  rows={3}
                  value={encodePairingQrUri(activeOffer)}
                  className="font-mono-telemetry text-[11px]"
                />
              </div>

              <div className="rounded-[var(--radius-sm)] bg-[var(--surface-void)] border border-[var(--border-hairline)] p-3 space-y-1.5 text-[11.5px] font-mono-telemetry">
                <p className="text-[var(--ink-pewter)]">
                  One-Time Token (256-bit):{' '}
                  <span className="text-[var(--gold-champagne)] break-all">
                    {activeOffer.tokenHex}
                  </span>
                </p>
              </div>
            </div>
          )}
        </div>
      </ResponsiveModal>

      {/* Modal 2: Join / Pair with Device (QR Payload or Manual IP Fallback) */}
      <ResponsiveModal
        isOpen={joinOpen}
        eyebrow="Verify & Pin Companion Certificate"
        title="Pair Companion Device"
        onClose={() => setJoinOpen(false)}
        footer={
          <div className="flex items-center justify-end gap-2.5">
            <Button variant="ghost" onClick={() => setJoinOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={submittingJoin}
              onClick={() => void handleConfirmJoinPairing()}
            >
              {submittingJoin ? 'Authorising...' : 'Verify & Authorise Device'}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <SegmentedControl<'qr' | 'manual'>
            ariaLabel="Pairing input mode"
            value={joinMode}
            options={[
              { value: 'qr', label: 'QR Code / URI' },
              { value: 'manual', label: 'Manual LAN IP' }
            ]}
            onChange={(next) => {
              setJoinMode(next);
              setJoinError(null);
            }}
          />

          {joinError && (
            <div
              role="alert"
              className="rounded-[var(--radius-sm)] border border-[#7D3A3A] bg-[rgba(176,74,74,0.12)] px-3.5 py-2.5 text-[13px] text-[var(--ink-ivory)]"
            >
              {joinError}
            </div>
          )}

          {joinMode === 'qr' ? (
            <div className="space-y-4">
              <div>
                <FieldLabel htmlFor="qr-uri-input">Paste Pairing URI</FieldLabel>
                <TextArea
                  id="qr-uri-input"
                  rows={3}
                  value={qrUriInput}
                  onChange={(e) => handleParseQrUri(e.target.value)}
                  placeholder="yggdrasil://pair?v=1&ip=192.168.1.10&port=48443&..."
                  className="font-mono-telemetry text-[11.5px]"
                />
              </div>

              <div>
                <FieldLabel htmlFor="qr-image-upload">Or Decode QR Image Locally</FieldLabel>
                <input
                  id="qr-image-upload"
                  type="file"
                  accept="image/*"
                  onChange={(e) => void handleQrImageUpload(e)}
                  className="block w-full text-[12.5px] text-[var(--ink-parchment)] file:mr-3 file:py-1.5 file:px-3 file:rounded-[var(--radius-sm)] file:border file:border-[var(--border-alchemical)] file:bg-[var(--surface-graphite)] file:text-[var(--ink-ivory)] file:cursor-pointer"
                />
              </div>

              {parsedOffer && (
                <div className="rounded-[var(--radius-sm)] bg-[var(--surface-void)] border border-[var(--border-alchemical)] p-3 space-y-2 text-[12.5px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[var(--ink-ivory)]">
                      {parsedOffer.initiatorDeviceName}
                    </span>
                    <Badge tone="gold" mono>
                      {parsedOffer.host}:{parsedOffer.port}
                    </Badge>
                  </div>
                  <p className="font-mono-telemetry text-[11px] text-[var(--ink-parchment)] break-all">
                    SHA-256: {formatFingerprintBlocks(parsedOffer.initiatorFingerprintSha256)}
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <FieldLabel htmlFor="manual-peer-name">Peer Device Name</FieldLabel>
                  <TextInput
                    id="manual-peer-name"
                    value={manualName}
                    onChange={(e) => setManualName(e.target.value)}
                    placeholder="Pixel Android Phone"
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="manual-peer-platform">Platform</FieldLabel>
                  <SelectInput
                    id="manual-peer-platform"
                    value={manualPlatform}
                    onChange={(e) => setManualPlatform(e.target.value as DevicePlatform)}
                  >
                    <option value="android">Android Smartphone</option>
                    <option value="macos">macOS (MacBook)</option>
                  </SelectInput>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <FieldLabel htmlFor="manual-lan-ip">Private LAN IP Address</FieldLabel>
                  <TextInput
                    id="manual-lan-ip"
                    value={manualIp}
                    onChange={(e) => setManualIp(e.target.value)}
                    placeholder="192.168.1.42"
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="manual-lan-port">TCP Port</FieldLabel>
                  <TextInput
                    id="manual-lan-port"
                    type="number"
                    value={manualPort}
                    onChange={(e) => setManualPort(e.target.value)}
                    placeholder="48443"
                  />
                </div>
              </div>

              <div>
                <FieldLabel htmlFor="manual-peer-fingerprint">
                  Peer Certificate SHA-256 Fingerprint (64 hex)
                </FieldLabel>
                <TextInput
                  id="manual-peer-fingerprint"
                  value={manualFingerprint}
                  onChange={(e) => setManualFingerprint(e.target.value)}
                  placeholder="64 hexadecimal characters"
                  className="font-mono-telemetry text-[12px]"
                />
              </div>

              <div>
                <FieldLabel htmlFor="manual-peer-token">
                  One-Time Pairing Token (64 hex)
                </FieldLabel>
                <TextInput
                  id="manual-peer-token"
                  value={manualToken}
                  onChange={(e) => setManualToken(e.target.value)}
                  placeholder="64 hexadecimal characters from host device"
                  className="font-mono-telemetry text-[12px]"
                />
              </div>

              <div>
                <FieldLabel htmlFor="manual-peer-id">
                  Peer Device UUID (optional)
                </FieldLabel>
                <TextInput
                  id="manual-peer-id"
                  value={manualDeviceId}
                  onChange={(e) => setManualDeviceId(e.target.value)}
                  placeholder="Leave blank to assign UUIDv7"
                  className="font-mono-telemetry text-[12px]"
                />
              </div>
            </div>
          )}

          {sasCode && (
            <div className="rounded-[var(--radius-sm)] border border-[#3D5C51] bg-[rgba(110,152,135,0.12)] px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[#8FB8A7]">
                  Short Authentication Code (SAS)
                </p>
                <p className="text-[12px] text-[var(--ink-parchment)]">
                  Verify this 6-character code matches on both devices before confirming.
                </p>
              </div>
              <span
                data-testid="pairing-sas-code"
                className="font-mono-telemetry text-[18px] font-semibold tracking-[0.14em] text-[var(--gold-champagne)] shrink-0"
              >
                {sasCode}
              </span>
            </div>
          )}
        </div>
      </ResponsiveModal>
    </SurfaceCard>
  );
}
