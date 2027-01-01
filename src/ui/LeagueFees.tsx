import { CountUp } from "./CountUp";
import { PersonLink } from "./PlayerLink";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "../nav";
import { api, useSession } from "../session";
import type { LeagueDetail, LeagueFeeStatus } from "../shared/league";
import { HelpTip } from "./HelpTip";
import { formatMoney, SERVICE_FEE_CENTS } from "../shared/api";

// League fees on screen: the player's "pay" card, the organizer's totals, and
// each player's status on the roster. Rules live in server/leagueFees.ts.

type Res<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const refundRule = (l: LeagueDetail) =>
  l.fee.refundOnLeave ? "Leave before the first session starts and you get it all back." : "The season has started, so refunds are up to the organizer.";

/** The signed-in player's own fee. */
export function MyLeagueFee({ l, base, reload }: { l: LeagueDetail; base: string; reload: () => Promise<unknown> }) {
  const { notify } = useSession();
  const [params, setParams] = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [tries, setTries] = useState(0);
  const paidOrder = params.get("paid");
  const canceled = params.get("canceled");

  useEffect(() => {
    if (!canceled) return;
    notify("Payment canceled. Nothing was charged.");
    setParams({}, { replace: true });
  }, [canceled]);
  // Back from checkout. The payment is confirmed separately and can land a moment later, so check a few times.
  useEffect(() => {
    if (!paidOrder) return;
    if (l.fee.mine === "paid") {
      notify("Payment received. Thanks!");
      setParams({}, { replace: true });
      return;
    }
    if (tries >= 20) return;
    const t = setTimeout(() => reload().finally(() => setTries((n) => n + 1)), 1500);
    return () => clearTimeout(t);
  }, [paidOrder, l.fee.mine, tries]);

  if (l.fee.mine !== "due") return null;
  if (paidOrder)
    return (
      <p className="card note" role="status">
        {tries < 20 ? "Confirming your payment…" : "Your payment is taking a while to confirm. You don't need to pay again; check back in a few minutes."}
      </p>
    );
  const amount = formatMoney(l.feeCents);
  const service = l.fee.serviceFeeCents;
  return (
    <div className="card league-fee">
      <div>
        <strong>Season fee: {amount}</strong>
        <p className="muted small">
          {l.fee.online === "ready" ? `Pay online${service ? ` (adds a ${formatMoney(service)} service fee)` : ""}, or pay the organizer yourself. ` : `Online payments aren't ready for this league, so pay the organizer. `}
          {refundRule(l)}
        </p>
      </div>
      {l.fee.online === "ready" && (
        <button
          type="button"
          className="btn primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const { data } = await api<Res<{ url: string }>>("POST", `${base}/checkout`, {});
            if (data.ok) return window.location.assign(data.url);
            setBusy(false);
            notify(data.error);
            await reload();
          }}
        >
          {busy ? "Opening checkout…" : `Pay ${formatMoney(l.feeCents + service)} now`}
        </button>
      )}
    </div>
  );
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Organizer: what's come in, and who still owes. */
export function LeagueFeeTotals({ l, act }: { l: LeagueDetail; act: FeeAction }) {
  const f = l.fees;
  if (!f || (l.feeCents === 0 && f.collectedCents === 0 && f.refundedCents === 0)) return null;
  const all = Object.values(f.players);
  const n = (s: LeagueFeeStatus) => all.filter((p) => p.status === s).length;
  return (
    <div className="card league-fee-totals">
      <div className="row gap league-fee-head">
        <strong>Season fee: {l.feeCents ? `${formatMoney(l.feeCents)} per player` : "free"}</strong>
        <HelpTip label="About league fees" title="League fees">
          <ul>
            <li>Players join first, then pay online or pay you. Tap &ldquo;Mark paid&rdquo; when you take the money yourself.</li>
            <li>Unpaid players can still be checked in. That&apos;s your call.</li>
            <li className="hang-quote">&ldquo;Waive&rdquo; lets a player in free.</li>
            <li>Leaving before the first session starts refunds the fee. After that, you decide.</li>
            <li>Players who pay online also pay Ordinal&apos;s {formatMoney(SERVICE_FEE_CENTS)} service fee, once per season. Stripe&apos;s card fee comes out of the club&apos;s share.</li>
            <li>For money you took yourself, a refund only updates the record. Hand the money back in person.</li>
          </ul>
        </HelpTip>
      </div>
      <p className="small">
        <CountUp value={f.collectedCents} format={formatMoney} step={100} ms={1000} /> collected · {n("paid")} paid · {n("due")} unpaid
        {n("waived") > 0 && ` · ${n("waived")} waived`}
        {f.refundedCents > 0 && ` · ${formatMoney(f.refundedCents)} refunded`}
      </p>
      {f.ordinalFeesCents > 0 && <p className="muted small">Players also paid {formatMoney(f.ordinalFeesCents)} in Ordinal service fees. That&apos;s on top of what you collected.</p>}
      {l.feeCents > 0 && l.fee.online === "setup" && (
        <p className="note warn small">
          Players can&apos;t pay online until {l.fee.club} sets up payouts. A club admin can do it on the <Link to="/clubs">club page</Link>. Until then, players pay you.
        </p>
      )}
      {l.feeCents > 0 && l.fee.online === "noClub" && <p className="muted small">Online payments only work for leagues run by a club, so players pay you.</p>}
      {l.feeCents > 0 && l.fee.online === "off" && <p className="muted small">Online payments aren&apos;t turned on for this site, so players pay you.</p>}
      {f.departed.length > 0 && (
        <>
          <p className="small league-fee-left">
            <strong>{count(f.departed.length, "player")} left without a refund</strong>
          </p>
          <ul className="league-fee-departed">
            {f.departed.map((d) => (
              <li key={d.userId}>
                <span className="small">
                  <PersonLink person={d}>{d.name}</PersonLink> · {formatMoney(d.paidCents)}
                </span>
                <button type="button" className="btn small ghost" onClick={() => confirmRefund(d.name, d.paidCents, d.method) && act(d.userId, "refund")}>
                  Refund
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

export type FeeAction = (userId: string, action: "markPaid" | "waive" | "unwaive" | "refund") => Promise<unknown>;

const confirmRefund = (name: string, cents: number, method: "card" | "organizer" | null) =>
  confirm(
    method === "card"
      ? `Refund ${formatMoney(cents)}, plus any Ordinal service fee, to ${name}'s card?`
      : `Record a ${formatMoney(cents)} refund to ${name}? They paid you directly, so hand the money back yourself.`,
  );

/** One player's fee on the organizer's roster. */
export function PlayerFee({ l, userId, name, act }: { l: LeagueDetail; userId: string; name: string; act: FeeAction }) {
  const [busy, setBusy] = useState(false);
  const p = l.fees?.players[userId];
  if (!p) return null;
  const button = (label: string, action: Parameters<FeeAction>[1], ok: () => boolean = () => true) => (
    <button
      type="button"
      className="btn small ghost"
      aria-label={`${label}: ${name}`}
      disabled={busy}
      onClick={async () => {
        if (!ok()) return;
        setBusy(true);
        await act(userId, action);
        setBusy(false);
      }}
    >
      {label}
    </button>
  );
  return (
    <div className="league-player-fee">
      {p.status === "paid" ? (
        <span className="pill pill-ready">
          ✓ Paid {formatMoney(p.paidCents)}
          {p.method === "card" ? " online" : " to you"}
        </span>
      ) : p.status === "waived" ? (
        <span className="pill">Fee waived</span>
      ) : (
        <span className="pill pill-unpaid">Unpaid</span>
      )}
      {p.status === "due" && button("Mark paid", "markPaid", () => confirm(`Mark ${name} as paid? Use this when you took the ${formatMoney(l.feeCents)} yourself.`))}
      {p.status === "due" && button("Waive", "waive")}
      {p.status === "waived" && button("Charge the fee", "unwaive")}
      {p.status === "paid" && button("Refund", "refund", () => confirmRefund(name, p.paidCents, p.method))}
    </div>
  );
}
