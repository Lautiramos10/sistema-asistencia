"use client";
import { useEffect, useRef } from "react";
import jsQR from "jsqr";

/** Muestra la cámara y avisa con el texto del primer QR que lee. */
export function Scanner({ onText, onFail }: { onText: (text: string) => void; onFail: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const handlers = useRef({ onText, onFail });
  useEffect(() => { handlers.current = { onText, onFail }; });

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer = 0;
    let stopped = false;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });

    const read = () => {
      const v = video.current;
      if (stopped || !v || !context) return;
      if (v.readyState >= v.HAVE_CURRENT_DATA && v.videoWidth) {
        const scale = Math.min(1, 800 / Math.max(v.videoWidth, v.videoHeight));
        canvas.width = Math.round(v.videoWidth * scale);
        canvas.height = Math.round(v.videoHeight * scale);
        context.drawImage(v, 0, 0, canvas.width, canvas.height);
        const image = context.getImageData(0, 0, canvas.width, canvas.height);
        const found = jsQR(image.data, image.width, image.height, { inversionAttempts: "dontInvert" });
        if (found?.data) { stopped = true; handlers.current.onText(found.data); return; }
      }
      timer = window.setTimeout(read, 120);
    };

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
        });
        if (stopped || !video.current) return stream.getTracks().forEach((t) => t.stop());
        video.current.srcObject = stream;
        await video.current.play();
        read();
      } catch { if (!stopped) handlers.current.onFail(); }
    })();

    return () => { stopped = true; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, []);

  return (
    <div className="relative aspect-[3/4] w-full overflow-hidden rounded-xl bg-spruce-deep">
      <video ref={video} playsInline muted className="h-full w-full object-cover" />
      <div aria-hidden className="absolute inset-[16%_12%] rounded-2xl border-[5px] border-aspen" />
    </div>
  );
}
