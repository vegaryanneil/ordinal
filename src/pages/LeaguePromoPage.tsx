import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "../nav";
import { api, useSession } from "../session";
import type { LeagueDetail } from "../shared/league";
import { leagueFileUrl } from "../shared/media";
import { useTitle } from "../title";
import { EmptyState } from "../ui/components";
import { Loading } from "../ui/Loading";
import { PromoEditor } from "../ui/PromoEditor";

// /leagues/:id/promo — the league's flyer and sponsors, for its organizers.

export function LeaguePromoPage() {
  const { id = "" } = useParams();
  const { user, notify } = useSession();
  const [l, setL] = useState<LeagueDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const base = `/api/leagues/${encodeURIComponent(id)}`;
  const load = useCallback(
    () =>
      api<{ ok: true; league: LeagueDetail } | { ok: false; error: string }>("GET", base).then(({ data }) => {
        if (data.ok) setL(data.league);
        else setError(data.error);
      }),
    [base],
  );
  useEffect(() => {
    void load();
  }, [load, user?.id]);
  useTitle(l && `Flyer and sponsors · ${l.name}`);

  if (error) return <EmptyState>{error}</EmptyState>;
  if (!l) return <Loading />;
  if (!l.canManage) return <EmptyState>Only this league&apos;s organizers can change its flyer and sponsors.</EmptyState>;
  return (
    <section className="promo">
      <div className="page-head">
        <h1>Flyer and sponsors</h1>
        <Link to={`/leagues/${encodeURIComponent(id)}`} className="small">
          ‹ {l.name}
        </Link>
      </div>
      <p className="muted">Players see these on the league&apos;s page and its invite page.</p>
      <PromoEditor base={base} name={l.name} notify={notify} url={leagueFileUrl} reload={load} flyer={l.flyer} sponsors={l.sponsors} />
    </section>
  );
}
