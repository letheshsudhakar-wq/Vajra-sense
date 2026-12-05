
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  BrowserQRCodeReader,
  type IScannerControls,
} from "@zxing/browser";

import {
  Flashlight,
  QrCode,
  SwitchCamera,
  Image as ImageIcon,
  CameraOff,
  ArrowLeft,
} from "lucide-react";

import { DEMO_PERSONA_RECIPIENTS } from "@/lib/mock-data";
import { parseUpiQrPayload } from "@/lib/upi-qr";
import { usePayment } from "@/hooks/usePayment";
import type { DemoRecipient } from "@/types/transaction";

export function QRScanner() {
  const { navigateTo, selectRecipient } = usePayment();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fallbackTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const scanHandledRef = useRef(false);

  const logDev = useCallback((event: string) => {
    if (process.env.NODE_ENV === "development") {
      console.info(`[VajraSense QR] ${event}`);
    }
  }, []);

  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [activeDeviceId, setActiveDeviceId] = useState("");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isScanningImage, setIsScanningImage] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  // Stop camera and release resources
  const stopCamera = useCallback(() => {
    if (fallbackTimerRef.current) {
      clearInterval(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
    try {
      controlsRef.current?.stop();
    } catch {
      // Ignore cleanup errors
    }

    controlsRef.current = null;

    if (streamRef.current) {
      streamRef.current
        .getTracks()
        .forEach((track) => track.stop());

      streamRef.current = null;
    }

    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }

    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  // Process successfully decoded QR text
  const handleDecodedText = useCallback(
    (rawText: string) => {
      if (scanHandledRef.current) return;

      try {
        const parsed = parseUpiQrPayload(rawText.trim());

        const known = DEMO_PERSONA_RECIPIENTS.find(
          (recipient) =>
            recipient.vpa.toLowerCase() ===
            parsed.vpa.toLowerCase()
        );

        const initials =
          parsed.displayName
            .split(/\s+/)
            .filter(Boolean)
            .slice(0, 2)
            .map((word) => word[0]?.toUpperCase() || "")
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

        scanHandledRef.current = true;

        setScanError(null);

        stopCamera();

        console.info("UPI_QR_PARSED");

        selectRecipient(recipient, "AMOUNT");
      } catch (error) {
        setScanError(
          error instanceof Error
            ? error.message
            : "Invalid UPI QR code."
        );

        console.warn("UPI_QR_PARSE_FAILED");
      }
    },
    [selectRecipient, stopCamera]
  );

  // Keep the latest callback without restarting the camera
  const decodedHandlerRef = useRef(handleDecodedText);

  useEffect(() => {
    decodedHandlerRef.current = handleDecodedText;
  }, [handleDecodedText]);

  // Initialize camera and QR scanner
  useEffect(() => {
    let cancelled = false;
    let localStream: MediaStream | null = null;
    let localControls: IScannerControls | null = null;

    scanHandledRef.current = false;

    const startScanner = async () => {
      setIsLoading(true);
      setCameraError(null);
      setScanError(null);

      if (
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        setCameraError(
          "Camera access is unavailable. Try uploading a QR image."
        );

        setIsLoading(false);
        return;
      }

      try {
        const constraints: MediaStreamConstraints = {
          audio: false,

          video: {
            width: { ideal: 1280 },
            height: { ideal: 720 },

            ...(activeDeviceId
              ? {
                deviceId: {
                  exact: activeDeviceId,
                },
              }
              : {
                facingMode: {
                  ideal: "environment",
                },
              }),
          },
        };

        const stream =
          await navigator.mediaDevices.getUserMedia(
            constraints
          );

        localStream = stream;

        if (cancelled || scanHandledRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        streamRef.current = stream;

        const videoEl = videoRef.current;

        if (!videoEl) {
          throw new Error("Camera preview is unavailable.");
        }

        videoEl.autoplay = true;
        videoEl.muted = true;
        videoEl.playsInline = true;

        // Detect flashlight support independently
        const videoTrack = stream.getVideoTracks()[0];

        if (
          videoTrack &&
          typeof videoTrack.getCapabilities === "function"
        ) {
          try {
            const capabilities =
              videoTrack.getCapabilities() as
              MediaTrackCapabilities & {
                torch?: boolean;
              };

            setTorchSupported(
              Boolean(capabilities.torch)
            );
          } catch {
            setTorchSupported(false);
          }
        }

        // Enumerate cameras after permission is granted
        try {
          const allDevices =
            await navigator.mediaDevices.enumerateDevices();

          if (!cancelled) {
            setDevices(
              allDevices.filter(
                (device) => device.kind === "videoinput"
              )
            );
          }
        } catch {
          // Camera enumeration is optional
        }

        if (cancelled || scanHandledRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        // Create QR reader
        const reader = new BrowserQRCodeReader(undefined, {
          delayBetweenScanAttempts: 100,
          delayBetweenScanSuccess: 500,
        });

        // Start continuous QR scanning
        const controls = await reader.decodeFromStream(
          stream,
          videoEl,

          (result, error, scannerControls) => {
            if (
              cancelled ||
              scanHandledRef.current
            ) {
              return;
            }

            if (result) {
              console.info("QR_DETECTED");

              controlsRef.current = scannerControls;

              decodedHandlerRef.current(
                result.getText()
              );

              return;
            }

            if (
              error &&
              error.name !== "NotFoundException" &&
              error.name !== "ChecksumException" &&
              error.name !== "FormatException"
            ) {
              console.debug(
                "QR_SCANNER:",
                error.name
              );
            }
          }
        );

        localControls = controls;

        if (
          cancelled ||
          scanHandledRef.current
        ) {
          controls.stop();

          stream.getTracks().forEach(
            (track) => track.stop()
          );

          return;
        }

        controlsRef.current = controls;

        setIsLoading(false);

        console.info("QR_SCANNER_STARTED");
      } catch (error) {
        if (cancelled || scanHandledRef.current) return;

        stopCamera();

        console.error(
          "CAMERA_INITIALIZATION_FAILED",
          error
        );

        if (
          error instanceof Error &&
          error.name === "NotAllowedError"
        ) {
          setCameraError(
            "Camera permission denied. Allow camera access in your browser."
          );
        } else if (
          error instanceof Error &&
          error.name === "NotFoundError"
        ) {
          setCameraError(
            "No camera found. Upload a QR image instead."
          );
        } else if (
          error instanceof Error &&
          error.name === "NotReadableError"
        ) {
          setCameraError(
            "Camera is being used by another application."
          );
        } else {
          setCameraError(
            "Unable to start camera. Try again or upload a QR image."
          );
        }

        setIsLoading(false);
      }
    };

    void startScanner();

    // Cleanup when leaving scanner or switching camera
    return () => {
      cancelled = true;

      try {
        localControls?.stop();
      } catch {
        // Ignore cleanup errors
      }

      localStream?.getTracks().forEach(
        (track) => track.stop()
      );

      if (streamRef.current === localStream) {
        streamRef.current = null;
        controlsRef.current = null;

        if (videoRef.current) {
          videoRef.current.srcObject = null;
        }
      }
    };
  }, [activeDeviceId, retryCount, stopCamera]);

  // Switch between available cameras
  const switchCamera = () => {
    if (devices.length < 2) {
      setScanError("Only one camera is available.");
      return;
    }

    const currentDeviceId =
      streamRef.current
        ?.getVideoTracks()[0]
        ?.getSettings().deviceId || activeDeviceId;

    const currentIndex = devices.findIndex(
      (device) =>
        device.deviceId === currentDeviceId
    );

    const nextIndex =
      (currentIndex + 1) % devices.length;

    const nextDeviceId =
      devices[nextIndex].deviceId;

    stopCamera();

    setActiveDeviceId(nextDeviceId);
  };

  // Toggle flashlight
  const toggleTorch = async () => {
    const track =
      streamRef.current?.getVideoTracks()[0];

    if (!track || !torchSupported) {
      setScanError(
        "Flashlight is not supported on this device."
      );

      return;
    }

    try {
      const nextTorchState = !torchOn;

      await track.applyConstraints({
        advanced: [
          {
            torch: nextTorchState,
          } as MediaTrackConstraintSet,
        ],
      });

      setTorchOn(nextTorchState);
      setScanError(null);
    } catch {
      setScanError("Unable to control flashlight.");
    }
  };

  // Scan QR code from gallery
  const handleImageUpload = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];

    if (!file) return;

    setScanError(null);
    setIsScanningImage(true);

    const imageUrl = URL.createObjectURL(file);

    try {
      const reader = new BrowserQRCodeReader();

      const result =
        await reader.decodeFromImageUrl(imageUrl);

      if (result) {
        console.info("GALLERY_QR_DETECTED");

        handleDecodedText(result.getText());
      }
    } catch {
      setScanError(
        "No readable QR code found. Upload a clear QR image."
      );
    } finally {
      URL.revokeObjectURL(imageUrl);

      setIsScanningImage(false);

      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  // Retry camera initialization
  const retryCamera = () => {
    stopCamera();

    setCameraError(null);
    setScanError(null);
    setIsLoading(true);

    setRetryCount((previous) => previous + 1);
  };

  return (
    <div className="relative flex min-h-[100dvh] flex-col bg-black text-white">

      {/* Header */}
      <div className="relative z-20 flex items-center justify-between px-5 py-5">

        <button
          type="button"
          aria-label="Go back"
          onClick={() => {
            stopCamera();
            navigateTo("HOME");
          }}
          className="rounded-full bg-white/10 p-3"
        >
          <ArrowLeft size={22} />
        </button>

        <h1 className="text-lg font-semibold">
          Scan any UPI QR
        </h1>

        <div className="w-12" />

      </div>

      {/* Camera preview */}
      <div className="relative flex min-h-[400px] flex-1 items-center justify-center overflow-hidden">

        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className="absolute inset-0 h-full w-full object-cover"
        />

        {/* Scanner frame */}
        {!cameraError && !isLoading && (
          <div className="pointer-events-none relative z-10 h-64 w-64 rounded-3xl border-2 border-white/20 shadow-[0_0_0_9999px_rgba(0,0,0,0.5)]">

            <div className="absolute -left-1 -top-1 h-12 w-12 rounded-tl-3xl border-l-4 border-t-4 border-blue-500" />

            <div className="absolute -right-1 -top-1 h-12 w-12 rounded-tr-3xl border-r-4 border-t-4 border-blue-500" />

            <div className="absolute -bottom-1 -left-1 h-12 w-12 rounded-bl-3xl border-b-4 border-l-4 border-blue-500" />

            <div className="absolute -bottom-1 -right-1 h-12 w-12 rounded-br-3xl border-b-4 border-r-4 border-blue-500" />

            <div className="absolute left-3 right-3 top-1/2 h-0.5 bg-blue-500 shadow-[0_0_12px_#3b82f6]" />

          </div>
        )}

        {/* Loading */}
        {isLoading && !cameraError && (
          <div className="relative z-20 flex flex-col items-center gap-4">

            <div className="h-10 w-10 animate-spin rounded-full border-4 border-white/20 border-t-blue-500" />

            <p className="text-sm text-white/80">
              Starting camera...
            </p>

          </div>
        )}

        {/* Camera error */}
        {cameraError && (
          <div className="relative z-20 mx-6 flex flex-col items-center gap-4 text-center">

            <CameraOff
              size={48}
              className="text-white/60"
            />

            <p className="max-w-xs text-sm text-white/80">
              {cameraError}
            </p>

            <button
              type="button"
              onClick={retryCamera}
              className="rounded-full bg-blue-600 px-6 py-3 font-medium"
            >
              Retry camera
            </button>

          </div>
        )}

      </div>

      {/* Instructions and controls */}
      <div className="relative z-20 space-y-5 bg-black px-5 pb-10 pt-5">

        <div className="flex items-center justify-center gap-2 text-sm text-white/70">

          <QrCode size={18} />

          <span>
            Position the UPI QR inside the frame
          </span>

        </div>

        {scanError && (
          <div
            role="alert"
            className="rounded-xl bg-red-500/15 px-4 py-3 text-center text-sm text-red-300"
          >
            {scanError}
          </div>
        )}

        {isScanningImage && (
          <p className="text-center text-sm text-blue-400">
            Scanning uploaded image...
          </p>
        )}

        <div className="flex items-center justify-center gap-8">

          {/* Flashlight */}
          <button
            type="button"
            onClick={toggleTorch}
            disabled={!torchSupported || isLoading}
            className="flex flex-col items-center gap-2 disabled:opacity-40"
          >

            <div
              className={`rounded-full p-4 ${torchOn
                  ? "bg-blue-600"
                  : "bg-white/10"
                }`}
            >
              <Flashlight size={24} />
            </div>

            <span className="text-xs">
              Flashlight
            </span>

          </button>

          {/* Gallery */}
          <button
            type="button"
            disabled={isScanningImage}
            onClick={() =>
              fileInputRef.current?.click()
            }
            className="flex flex-col items-center gap-2 disabled:opacity-40"
          >

            <div className="rounded-full bg-white/10 p-4">
              <ImageIcon size={24} />
            </div>

            <span className="text-xs">
              Gallery
            </span>

          </button>

          {/* Switch camera */}
          <button
            type="button"
            onClick={switchCamera}
            disabled={
              devices.length < 2 || isLoading
            }
            className="flex flex-col items-center gap-2 disabled:opacity-40"
          >

            <div className="rounded-full bg-white/10 p-4">
              <SwitchCamera size={24} />
            </div>

            <span className="text-xs">
              Switch
            </span>

          </button>

        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleImageUpload}
          className="hidden"
        />

        <p className="text-center text-xs text-white/40">
          Secured by VajraSense
        </p>

      </div>

    </div>
  );
}
