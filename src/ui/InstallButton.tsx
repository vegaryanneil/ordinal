import { useEffect, useState } from "react";

// "Add to home screen": installs Ordinal like an app.
// - Chrome, Edge and Android browsers offer their own install prompt; we keep it and show it on click.
// - iPhone and iPad have no prompt, so the button shows the two Safari steps instead.
// - Hidden once Ordinal is already installed, and in browsers that can't install it.

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

let saved: InstallPrompt | null = null;
const listeners = new Set<() => void>();
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // keep it for our button instead of the browser's own banner
    saved = e as InstallPrompt;
    listeners.forEach((l) => l());
  });
  window.addEventListener("appinstalled", () => {
    saved = null;
    listeners.forEach((l) => l());
  });
}

const installed = () =>
  typeof window !== "undefined" &&
  (window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true);

const isApple = () =>
  typeof navigator !== "undefined" &&
  (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)); // iPadOS says it's a Mac

export function InstallButton({ className = "btn lp-cta" }: { className?: string }) {
  const [, rerender] = useState(0);
  const [showSteps, setShowSteps] = useState(false);
  useEffect(() => {
    const l = () => rerender((n) => n + 1);
    listeners.add(l);
    // Chrome only offers to install sites with a service worker; ours just shows alerts and caches nothing.
    if ("serviceWorker" in navigator) navigator.serviceWorker.getRegistration("/").then((r) => r ?? navigator.serviceWorker.register("/sw.js", { scope: "/" })).catch(() => {});
    return () => void listeners.delete(l);
  }, []);

  if (installed()) return null;
  const apple = isApple();
  if (!saved && !apple) return null;

  const onClick = async () => {
    if (saved) {
      const p = saved;
      await p.prompt();
      await p.userChoice.catch(() => null);
      saved = null; // a prompt can only be shown once
      rerender((n) => n + 1);
    } else {
      setShowSteps((v) => !v);
    }
  };

  return (
    <div className="install">
      <button type="button" className={className} onClick={onClick} aria-expanded={apple && !saved ? showSteps : undefined} aria-controls={apple ? "install-steps" : undefined}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
          <path d="M12 8v6M9 11h6" />
        </svg>
        Add to home screen
      </button>
      {apple && !saved && showSteps && (
        <ol id="install-steps" className="install-steps">
          <li>
            Tap the <strong>Share</strong> button{" "}
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-label="(a square with an arrow pointing up)">
              <path d="M12 3v12M8 7l4-4 4 4M6 11H5v10h14V11h-1" />
            </svg>{" "}
            in Safari.
          </li>
          <li>
            Choose <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.
          </li>
        </ol>
      )}
    </div>
  );
}
