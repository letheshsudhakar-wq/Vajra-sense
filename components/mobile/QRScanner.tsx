"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Html5Qrcode, Html5QrcodeSupportedFormats } from "html5-qrcode";
import {
  X,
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

const READER_ELEMENT_ID = "vajrasense-qr-reader";

export function QRScanner() {
  const { navigateTo, selectRecipient, apiMode } = usePayment();
  const isMockMode = apiMode === "mock";

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scanHandledRef = useRef(false);

  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [devices, setDevices] = useState<Array<{ id: string; label: string }>>([]);
  const [activeDeviceId, setActiveDeviceId] = useState<string>();
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  const stopCamera = useCallback(async (scanner = scannerRef.current) => {
    const isCurrentScanner = scanner === scannerRef.current;
    if (isCurrentScanner) scannerRef.current = null;
    if (scanner) {
      try {
        if (scanner.isScanning) {
          await scanner.stop();
        }
      } catch {
        // Ignore stop errors
      }
      try {
        scanner.clear();
      } catch {
        // Ignore clear errors
      }
    }
    if (isCurrentScanner) {
      setTorchOn(false);
      setTorchSupported(false);
    }
  }, []);

  const handleDecodedText = useCallback(
    (rawText: string) => {
      if (scanHandledRef.current) return;
      try {
        const parsed = parseUpiQrPayload(rawText);
        scanHandledRef.current = true;
        void stopCamera();

        const known = DEMO_PERSONA_RECIPIENTS.find(
          (r) => r.vpa.toLowerCase() === parsed.vpa
        );
        const initials =
          parsed.displayName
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
        const scanner = new Html5Qrcode(READER_ELEMENT_ID, {
          formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
          useBarCodeDetectorIfSupported: true,
          verbose: false,
        });
        scannerRef.current = scanner;

        const start = (cameraConfig: string | MediaTrackConstraints) => scanner.start(
          cameraConfig,
          {
            fps: 15,
            qrbox: (viewfinderWidth, viewfinderHeight) => {
              const size = Math.floor(Math.min(viewfinderWidth, viewfinderHeight) * 0.8);
              return { width: size, height: size };
            },
            aspectRatio: 1,
          },
          (decodedText) => {
            if (!cancelled) {
              handleDecodedText(decodedText);
            }
          },
          () => {
            // Ignore per-frame decode misses
          }
        );

        try {
          await start(activeDeviceId ?? { facingMode: { exact: "environment" } });
        } catch (err) {
          if (cancelled) return;
          // html5-qrcode wraps getUserMedia errors in a string.
          if (activeDeviceId || !/Overconstrained|ConstraintNotSatisfied|NotFound|DevicesNotFound/i.test(String(err))) {
            throw err;
          }
          await start({ facingMode: "environment" });
        }

        if (cancelled) {
          await stopCamera(scanner);
          return;
        }

        try {
          const caps = scanner.getRunningTrackCapabilities() as MediaTrackCapabilities & {
            torch?: boolean;
          };
          setTorchSupported(Boolean(caps?.torch));
        } catch {
          setTorchSupported(false);
        }

        const cameras = await navigator.mediaDevices.enumerateDevices().catch(() => []);
        if (!cancelled) {
          setDevices(cameras
            .filter((device) => device.kind === "videoinput" && device.deviceId)
            .map((device) => ({ id: device.deviceId, label: device.label })));
        }
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (/Permission|NotAllowed/i.test(msg)) {
          setCameraError("Camera permission denied. Enable camera access or upload a QR image.");
        } else if (/NotFound|DevicesNotFound/i.test(msg)) {
          setCameraError("No camera found on this device. Upload a QR image instead.");
        } else if (/NotReadable|TrackStart/i.test(msg)) {
          setCameraError("Camera is already in use by another app.");
        } else {
          setCameraError("Unable to start camera preview. Upload a QR image instead.");
        }
      }
    };

    void startScanner();

    return () => {
      cancelled = true;
      void stopCamera();
    };
  }, [activeDeviceId, handleDecodedText, retryToken, stopCamera]);

  const handleToggleTorch = async () => {
    const scanner = scannerRef.current;
    if (!scanner || !torchSupported) return;
    const next = !torchOn;
    try {
      await scanner.applyVideoConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleSwitchCamera = () => {
    const scanner = scannerRef.current;
    if (devices.length < 2 || !scanner?.isScanning) return;
    const currentId = scanner.getRunningTrackSettings().deviceId ?? activeDeviceId;
    const currentIndex = devices.findIndex((device) => device.id === currentId);
    void stopCamera().then(() => {
      setActiveDeviceId(devices[(currentIndex + 1) % devices.length].id);
    });
  };

  const handleGalleryUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setScanError(null);
    const fileScanner = new Html5Qrcode(READER_ELEMENT_ID, {
      formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
      verbose: false,
    });
    try {
      const decodedText = await fileScanner.scanFile(file, false);
      handleDecodedText(decodedText);
    } catch {
      setScanError("No valid UPI QR code detected in the selected image.");
    } finally {
      try {
        fileScanner.clear();
      } catch {
        // Ignore clear errors
      }
    }
  };

  return (
    <div className="flex-1 flex flex-col justify-between bg-[#111315] text-white relative min-h-0">
      {/* Top Camera Controls */}
      <div className="px-4 py-3 flex items-center justify-between z-10 shrink-0">
        <button
          type="button"
          onClick={() => {
            void stopCamera();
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
            className={`p-1 ${
              !torchSupported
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
              void stopCamera();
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
            <div className="space-y-2 p-4 z-10">
              <CameraOff className="w-8 h-8 text-[#F9AB00] mx-auto" />
              <div className="text-[13px] font-medium">Camera unavailable</div>
              <p className="text-[11px] text-white/70">{cameraError}</p>
              <button
                type="button"
                onClick={() => setRetryToken((t) => t + 1)}
                className="mt-1 px-3 py-1.5 rounded-full bg-[#0B57D0] text-white text-[11px] font-medium hover:bg-[#0948B3] cursor-pointer"
              >
                Enable Camera
              </button>
            </div>
          ) : (
            <div id={READER_ELEMENT_ID} className="w-full h-full" />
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
                  void stopCamera();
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
