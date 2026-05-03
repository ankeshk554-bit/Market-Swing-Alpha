import { useState, useCallback, useEffect } from "react";

/**
 * Lightweight hook that tracks Notification permission state and provides
 * a requestPermission function. Does NOT open any SSE connections —
 * use this in pages that need permission UI without duplicating the stream.
 */
export function useNotificationPermission() {
  const [permission, setPermission] = useState<NotificationPermission>(
    typeof Notification !== "undefined" ? Notification.permission : "default"
  );

  // Re-sync when the permission changes externally (e.g. user clicks
  // "Enable alerts" in the top bar while on this page)
  useEffect(() => {
    let id: ReturnType<typeof setInterval>;
    if (permission !== "granted" && permission !== "denied") {
      id = setInterval(() => {
        if (typeof Notification !== "undefined") {
          setPermission(Notification.permission);
        }
      }, 1000);
    }
    return () => clearInterval(id);
  }, [permission]);

  const request = useCallback(async () => {
    if (typeof Notification === "undefined") return;
    const perm = await Notification.requestPermission();
    setPermission(perm);
  }, []);

  return { permission, request };
}
