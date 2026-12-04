"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BrowserQRCodeReader, type IScannerControls } from "@zxing/browser";
import {

  Flashlight,
  QrCode,
  SwitchCamera,
  Image as ImageIcon,
  CameraOff,
} from "lucide-react";
import { DEMO_PERSONA_RECIPIENTS } from "@/lib/mock-data";
import { parseUpiQrPayload } from "@/lib/upi-qr";
import { usePayment } from "@/hooks/usePayment";
import type { DemoRecipient } from "@/types/transaction";

export function QRScanner() {
  const { navigateTo, selectRecipient, apiMode } = usePayment();
  const isMockMode = apiMode === "mock";

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanHandledRef = useRef(false);

  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [activeDeviceIndex, setActiveDeviceIndex] = useState(0);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);

  const stopCamera = useCallback(() => {
    try {
      controlsRef.current?.stop();
    } catch {
      // Ignore stop errors
    }
    controlsRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  const handleDecodedText = useCallback(
    (rawText: string) => {
      if (scanHandledRef.current) return;
      try {
        const parsed = parseUpiQrPayload(rawText);
        scanHandledRef.current = true;
        stopCamera();

        const known = DEMO_PERSONA_RECIPIENTS.find(
          (r) => r.vpa.toLowerCase() === parsed.vpa
        );
        const initials = parsed.displayName
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((w) => w[0]?.toUpperCase() || "")
          .join("") || "QR";

        const recipient: DemoRecipient = known ?? {
          id: `qr-${parsed.vpa}`,
          displayName: parsed.displayName,
          bankingName: `${parsed.displayName} (Unverified QR)`,
          vpa: parsed.vpa,
          phone: "Unverified",
          initials,
          avatarColor: "#0B57D0",
          category: "merchant",
        };

        selectRecipient(recipient, "AMOUNT");
      } catch (err) {
        setScanError(
          err instanceof Error ? err.message : "Invalid UPI QR code."
        );
      }
    },
    [selectRecipient, stopCamera]
  );

  useEffect(() => {
    if (typeof window === "undefined" || typeof navigator === "undefined") {
      return;
    }

    let cancelled = false;
    scanHandledRef.current = false;

    const startScanner = async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (!cancelled) {
          setCameraError(
            "Camera access is not supported in this browser. Use gallery upload instead."
          );
        }
        return;
      }
      try {
        setCameraError(null);
        const allDevices = await navigator.mediaDevices.enumerateDevices();
        const videoDevices = allDevices.filter((d) => d.kind === "videoinput");
        if (!cancelled) {
          setDevices(videoDevices);
        }

        const selectedDevice = videoDevices[activeDeviceIndex];

        const constraints: MediaStreamConstraints = {
          audio: false,
          video: {
            width: { ideal: 1280 },
            height: { ideal: 720 },
            ...(activeDeviceIndex !== 0 && selectedDevice?.deviceId
              ? { deviceId: { exact: selectedDevice.deviceId } }
              : { facingMode: { ideal: "environment" } }),
          },
        };

        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack && typeof videoTrack.getCapabilities === "function") {
          const caps = videoTrack.getCapabilities() as MediaTrackCapabilities & {
            torch?: boolean;
          };
          setTorchSupported(Boolean(caps.torch));
        }

        const videoEl = videoRef.current;
        if (!videoEl) return;
        videoEl.srcObject = stream;
        await videoEl.play().catch(() => { });

        const reader = new BrowserQRCodeReader();
        const controls = await reader.decodeFromStream(
          stream,
          videoEl,
          (result) => {
            if (result && !cancelled) {
              handleDecodedText(result.getText());
            }
          }
        );
        if (cancelled) {
          controls.stop();
        } else {
          controlsRef.current = controls;
        }
      } catch (err) {
        if (cancelled) return;
        const name = err instanceof Error ? err.name : "";
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          setCameraError("Camera permission denied. Enable camera access or upload a QR image.");
        } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
          setCameraError("No camera found on this device. Upload a QR image instead.");
        } else if (name === "NotReadableError" || name === "TrackStartError") {
          setCameraError("Camera is already in use by another app.");
        } else {
          setCameraError("Unable to start camera preview. Upload a QR image instead.");
        }
      }
    };

    void startScanner();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [activeDeviceIndex, handleDecodedText, stopCamera]);

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !torchSupported) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleSwitchCamera = () => {
    if (devices.length < 2) return;
    stopCamera();
    setActiveDeviceIndex((idx) => (idx + 1) % devices.length);
  };

  const handleGalleryUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setScanError(null);
    const objectUrl = URL.createObjectURL(file);
    try {
      const reader = new BrowserQRCodeReader();
      const result = await reader.decodeFromImageUrl(objectUrl);
      handleDecodedText(result.getText());
    } catch {
      setScanError("No valid UPI QR code detected in the selected image.");
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  };

  return (
    <div className="flex-1 flex flex-col justify-between bg-[#111315] text-white relative min-h-0">
      {/* Top Camera Controls */}
      <div className="px-4 py-3 flex items-center justify-between z-10 shrink-0">
        <button
          type="button"
          onClick={() => {
            stopCamera();
            navigateTo("HOME", "home");
          }}
          className="p-1 text-white cursor-pointer"
          aria-label="Close scanner"
        >
          <X className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={handleToggleTorch}
            disabled={!torchSupported}
            className={`p-1 ${!torchSupported
                ? "text-white/30 cursor-not-allowed"
                : torchOn
                  ? "text-[#F9AB00] cursor-pointer"
                  : "text-white cursor-pointer"
              }`}
            aria-label="Toggle torch"
          >
            <Flashlight className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              navigateTo("MY_QR");
            }}
            className="p-1 text-white cursor-pointer"
            aria-label="Show my QR"
          >
            <QrCode className="w-5 h-5" />
          </button>
          {devices.length > 1 && (
            <button
              type="button"
              onClick={handleSwitchCamera}
              className="p-1 text-white cursor-pointer"
              aria-label="Switch camera"
            >
              <SwitchCamera className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {/* Scanner Frame */}
      <div className="flex-1 flex flex-col items-center justify-center px-6 relative">
        <div className="relative w-60 h-60 rounded-2xl bg-[#1E2228] overflow-hidden flex flex-col items-center justify-center text-center">
          {/* Four colored corners */}
          <span className="absolute top-0 left-0 w-9 h-9 border-t-4 border-l-4 border-[#EA4335] rounded-tl-2xl z-10 pointer-events-none" />
          <span className="absolute top-0 right-0 w-9 h-9 border-t-4 border-r-4 border-[#F9AB00] rounded-tr-2xl z-10 pointer-events-none" />
          <span className="absolute bottom-0 left-0 w-9 h-9 border-b-4 border-l-4 border-[#0B57D0] rounded-bl-2xl z-10 pointer-events-none" />
          <span className="absolute bottom-0 right-0 w-9 h-9 border-b-4 border-r-4 border-[#188038] rounded-br-2xl z-10 pointer-events-none" />

          {cameraError ? (
            <div className="space-y-2 p-4">
              <CameraOff className="w-8 h-8 text-[#F9AB00] mx-auto" />
              <div className="text-[13px] font-medium">Camera unavailable</div>
              <p className="text-[11px] text-white/70">{cameraError}</p>
              <button
                type="button"
                onClick={() => setActiveDeviceIndex((idx) => idx)}
                className="mt-1 px-3 py-1.5 rounded-full bg-[#0B57D0] text-white text-[11px] font-medium hover:bg-[#0948B3] cursor-pointer"
              >
                Enable Camera
              </button>
            </div>
          ) : (
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="w-full h-full object-cover"
            />
          )}
        </div>

        {scanError && (
          <p className="mt-3 text-[11px] text-[#F28B82] text-center max-w-[260px]">
            {scanError}
          </p>
        )}

        {/* Upload from gallery */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/jpg"
          onChange={handleGalleryUpload}
          className="hidden"
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="mt-5 px-4 py-2 rounded-full bg-[#E8EAED] text-[#202124] text-[12px] font-medium inline-flex items-center gap-2 cursor-pointer"
        >
          <ImageIcon className="w-4 h-4" />
          Upload from gallery
        </button>

        {isMockMode && (
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {DEMO_PERSONA_RECIPIENTS.slice(0, 2).map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => {
                  stopCamera();
                  selectRecipient(r, "AMOUNT");
                }}
                className="px-3 py-1 rounded-full bg-white/10 text-[11px] text-white/85 hover:bg-white/20 cursor-pointer"
              >
                Demo: {r.displayName}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Bottom disclaimer */}
      <div className="px-5 pb-5 text-center shrink-0">
        <p className="text-[11px] text-white/60">
          Scan a UPI QR code • Simulation mode only
        </p>
      </div>
    </div>
  );
}
