"use client";

import { useEffect, useState, useTransition } from "react";
import { BellOff, BellRing, CheckCircle2, Loader2, Share, Smartphone } from "lucide-react";
import { buttonClass, cn } from "@/components/ui";
import { useReadOnly } from "@/components/forms";
import { removePushSubscription, savePushSubscription, sendTestPush } from "@/app/ibu-bapa/_actions";

type State = "checking" | "unsupported" | "ios-install" | "denied" | "off" | "on";

function urlBase64ToUint8Array(base64: string) {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = window.atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; ++i) out[i] = raw.charCodeAt(i);
  return out;
}

const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;

async function currentSubscription() {
  const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  await navigator.serviceWorker.ready;
  return { reg, sub: await reg.pushManager.getSubscription() };
}

/**
 * "Notifikasi Telefon" switch for THIS phone/browser. Notifications still appear in the app
 * whether or not it is on. Hidden for the read-only observer.
 */
export function PushSettings({ publicKey, compact = false }: { publicKey: string; compact?: boolean }) {
  const readOnly = useReadOnly();
  const [state, setState] = useState<State>("checking");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, startBusy] = useTransition();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
      if (!supported) return setState(isIOS() && !isStandalone() ? "ios-install" : "unsupported");
      if (Notification.permission === "denied") return setState("denied");
      try {
        const { sub } = await currentSubscription();
        if (!cancelled) setState(sub ? "on" : "off");
      } catch {
        if (!cancelled) setState("unsupported");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (readOnly) return null;
  // On the dashboard, only nudge parents who have not turned it on yet.
  if (compact && (state === "on" || state === "checking" || state === "unsupported")) return null;

  function turnOn() {
    setMessage(null);
    startBusy(async () => {
      try {
        const permission = await Notification.requestPermission();
        if (permission !== "granted") {
          setState(permission === "denied" ? "denied" : "off");
          setMessage({ ok: false, text: "Kebenaran notifikasi tidak diberikan." });
          return;
        }
        const { reg, sub: existing } = await currentSubscription();
        const sub =
          existing ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) }));
        const res = await savePushSubscription(JSON.parse(JSON.stringify(sub)), navigator.userAgent);
        setMessage({ ok: res.status === "success", text: res.message ?? "" });
        if (res.status === "success") setState("on");
      } catch {
        setMessage({ ok: false, text: "Telefon ini tidak dapat menghidupkan notifikasi. Cuba buka dalam Chrome atau Safari terkini." });
      }
    });
  }

  function turnOff() {
    setMessage(null);
    startBusy(async () => {
      try {
        const { sub } = await currentSubscription();
        if (sub) {
          await removePushSubscription(sub.endpoint);
          await sub.unsubscribe();
        }
        setState("off");
        setMessage({ ok: true, text: "Notifikasi telefon dimatikan untuk peranti ini." });
      } catch {
        setMessage({ ok: false, text: "Tidak dapat mematikan notifikasi. Cuba lagi." });
      }
    });
  }

  function test() {
    setMessage(null);
    startBusy(async () => {
      const res = await sendTestPush();
      setMessage({ ok: res.status === "success", text: res.message ?? "" });
    });
  }

  const box = cn(
    "rounded-[var(--radius-card)] border p-4",
    state === "on" ? "border-success-ring bg-success-soft/50" : "border-gold-300 bg-gold-100/50",
  );

  return (
    <section aria-label="Notifikasi telefon" className={cn(box, compact && "mb-6")}>
      <div className="flex flex-wrap items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-surface text-navy-700">
          {state === "on" ? <BellRing className="size-5" /> : state === "denied" ? <BellOff className="size-5" /> : <Smartphone className="size-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-ink">Notifikasi Telefon</p>
          <p className="mt-0.5 text-sm leading-relaxed text-ink-soft">
            {state === "checking" && "Menyemak telefon ini…"}
            {state === "on" && "Hidup untuk peranti ini. Anda akan menerima peringatan kelas, pembatalan kelas dan mesej guru di skrin telefon."}
            {state === "off" && "Terima peringatan kelas hari ini, pembatalan kelas dan mesej daripada guru terus di skrin telefon anda."}
            {state === "denied" &&
              "Notifikasi disekat untuk laman ini. Buka tetapan pelayar (ikon 🔒 di sebelah alamat laman) → Notifikasi → Benarkan, kemudian muat semula halaman."}
            {state === "unsupported" && "Pelayar ini tidak menyokong notifikasi telefon. Cuba gunakan Chrome (Android) atau Safari (iPhone)."}
            {state === "ios-install" && (
              <>
                Untuk iPhone: tekan <Share className="inline size-4 align-text-bottom" aria-label="Kongsi" /> <strong>Kongsi</strong> di Safari →{" "}
                <strong>Add to Home Screen</strong>, kemudian buka Moons dari skrin utama dan hidupkan notifikasi di sini.
              </>
            )}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {state === "off" && (
              <button type="button" className={buttonClass("primary", "sm")} onClick={turnOn} disabled={busy}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : <BellRing className="size-4" />} Hidupkan notifikasi telefon
              </button>
            )}
            {state === "on" && !compact && (
              <>
                <button type="button" className={buttonClass("secondary", "sm")} onClick={test} disabled={busy}>
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />} Hantar notifikasi ujian
                </button>
                <button type="button" className={buttonClass("ghost", "sm")} onClick={turnOff} disabled={busy}>
                  Matikan
                </button>
              </>
            )}
          </div>
          {message && <p className={cn("mt-2 text-sm", message.ok ? "text-success-ink" : "text-rose-ink")}>{message.text}</p>}
        </div>
      </div>
    </section>
  );
}
