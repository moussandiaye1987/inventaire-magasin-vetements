"use client";
import { useEffect, useRef, useState } from "react";
import type { IScannerControls } from "@zxing/browser";

type Props = { onCode: (code: string) => void; onClose: () => void };

/** Scan par la caméra du téléphone (HTTPS obligatoire). En cas de refus, la recherche manuelle reste disponible. */
export default function BarcodeScanner({ onCode, onClose }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const lastRef = useRef<{ code: string; at: number }>({ code: "", at: 0 });
  const onCodeRef = useRef(onCode);
  const [error, setError] = useState<string | null>(null);
  onCodeRef.current = onCode;

  useEffect(() => {
    let controls: IScannerControls | undefined;
    let cancelled = false;

    async function start() {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setError("La caméra n'est disponible que sur une adresse sécurisée (https). Utilisez la recherche ci-dessous.");
        return;
      }
      try {
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        const reader = new BrowserMultiFormatReader();
        controls = await reader.decodeFromConstraints(
          { video: { facingMode: { ideal: "environment" } }, audio: false },
          videoRef.current!,
          (result) => {
            if (!result) return;
            const code = result.getText().trim();
            const now = Date.now();
            if (code === lastRef.current.code && now - lastRef.current.at < 2500) return;
            lastRef.current = { code, at: now };
            navigator.vibrate?.(80);
            onCodeRef.current(code);
          },
        );
        if (cancelled) controls.stop();
      } catch (e) {
        const name = (e as { name?: string })?.name;
        setError(
          name === "NotAllowedError" || name === "SecurityError"
            ? "Accès à la caméra refusé. Vous pouvez l'autoriser dans les réglages du navigateur, ou utiliser la recherche ci-dessous."
            : name === "NotFoundError" || name === "OverconstrainedError"
              ? "Aucune caméra trouvée sur cet appareil. Utilisez la recherche ci-dessous."
              : "Impossible de démarrer la caméra. Utilisez la recherche ci-dessous.",
        );
      }
    }
    start();
    return () => {
      cancelled = true;
      controls?.stop();
    };
  }, []);

  return (
    <div className="scanner stack">
      {error ? <p className="alert warn">{error}</p> : <video ref={videoRef} muted playsInline />}
      <button type="button" className="secondary" onClick={onClose}>Fermer la caméra</button>
    </div>
  );
}
