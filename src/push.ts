// Browser side of push notifications: registers the service worker, creates
// a push subscription, and keeps the server's copy of this device's follow
// list current. No account involved.


export const pushSupported = () =>
  typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && typeof Notification !== "undefined";

/** iPhone/iPad Safari only allows web push for sites added to the Home Screen. */
export const needsHomeScreen = () =>
  typeof navigator !== "undefined" &&
  /iPhone|iPad|iPod/.test(navigator.userAgent) &&
  !(window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone);

function keyBytes(base64url: string): Uint8Array {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function post(path: string, body: unknown) {
  const res = await fetch(path, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({ ok: false, error: "Unexpected response" }));
  if (!data.ok) throw new Error(data.error ?? "Request failed");
  return data;
}

async function registration() {
  return (await navigator.serviceWorker.getRegistration("/")) ?? navigator.serviceWorker.register("/sw.js", { scope: "/" });
}

/** Subscribes this device (permission must already be granted) and sends its follow list. */
export async function enablePush(tournamentId: string, players: string[], events: string[], signupAlerts = false): Promise<void> {
  const key = await fetch("/api/push/key").then((r) => r.json());
  if (!key.ok) throw new Error(key.error ?? "Push isn't available");
  const reg = await registration();
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  // A subscription made with a different server key can't receive our pushes.
  const current = sub?.options.applicationServerKey;
  if (sub && current && btoa(String.fromCharCode(...new Uint8Array(current))) !== btoa(String.fromCharCode(...keyBytes(key.publicKey)))) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key.publicKey) });
  await syncPush(tournamentId, players, events, signupAlerts, sub);
}

/** Updates the server's copy of this device's follow list. No-op if not subscribed. */
export async function syncPush(tournamentId: string, players: string[], events: string[], signupAlerts: boolean, sub?: PushSubscription | null) {
  sub ??= await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription();
  if (!sub) return false;
  await post("/api/push/subscribe", { subscription: sub.toJSON(), tournamentId, players, events, signupAlerts });
  return true;
}

export async function disablePush() {
  const sub = await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription();
  if (!sub) return;
  await post("/api/push/unsubscribe", { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe();
}
