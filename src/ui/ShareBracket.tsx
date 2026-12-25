import { useStore } from "../store";
import type { Id } from "../engine/types";
import { useTid } from "../nav";

/**
 * Sends one bracket's link: the phone's share sheet where there is one, otherwise copied.
 * The link is always the plain bracket page, so friends land on the round being played.
 */
export function ShareBracketButton({ eventId, compact }: { eventId: Id; compact?: boolean }) {
  const { state, notify } = useStore();
  const tid = useTid() ?? state.id;
  const name = state.events.find((e) => e.id === eventId)?.name ?? "bracket";

  const share = async () => {
    const url = `${window.location.origin}/t/${encodeURIComponent(tid)}/events/${encodeURIComponent(eventId)}`;
    if (navigator.share) {
      try {
        return await navigator.share({ title: `${name} · ${state.name}`, url });
      } catch (e) {
        if ((e as Error).name === "AbortError") return; // they closed the share sheet
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      notify(`Link copied for ${name}. Paste it to a friend.`);
    } catch {
      notify(`Copy this link to share: ${url}`);
    }
  };

  return (
    <button
      type="button"
      className={compact ? "btn small ghost share-icon" : "btn small share-btn"}
      // Starts with the visible words, so voice control works (WCAG 2.5.3).
      aria-label={`Share bracket: ${name}`}
      title="Send this bracket to a friend"
      onClick={share}
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false">
        <path d="M8 10V1.75M4.75 4.75 8 1.5l3.25 3.25M3.5 7.5h-1v7h11v-7h-1" />
      </svg>
      {!compact && "Share bracket"}
    </button>
  );
}
