"use client";

import { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";

export function PwaRegister() {
  const [isOffline, setIsOffline] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    const syncTimer = setTimeout(() => {
      setIsOffline(!navigator.onLine);
    }, 0);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    if (
      process.env.NODE_ENV === "production" &&
      "serviceWorker" in navigator
    ) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    return () => {
      clearTimeout(syncTimer);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  if (!isOffline) return null;

  return (
    <div
      role="status"
      className="fixed top-0 inset-x-0 z-50 bg-[#09090B] text-white text-xs py-2 px-4 flex items-center justify-center gap-2 border-b border-[#27272A]"
    >
      <WifiOff className="w-3.5 h-3.5 text-[#F59E0B]" />
      <span>
        You are offline. Risk assessment and simulated payments require an active connection.
      </span>
    </div>
  );
}
