import { Link } from "../nav";
import { useStore } from "../store";
import { EmptyState } from "../ui/components";
import { PromoEditor } from "../ui/PromoEditor";

// /t/:tid/director/promo — the tournament's flyer and sponsors.

export function PromoPage() {
  const { tid, state, can, notify } = useStore();
  if (!can("tournament.edit")) return <EmptyState>Only this tournament&apos;s Tournament Directors can change its flyer and sponsors.</EmptyState>;
  return (
    <section className="promo">
      <div className="page-head">
        <h1>Flyer and sponsors</h1>
        <Link to="/director" className="small">
          ‹ Director
        </Link>
      </div>
      <p className="muted">Players see these on the tournament&apos;s home and registration pages.</p>
      <PromoEditor base={`/api/tournaments/${encodeURIComponent(tid)}`} name={state.name} notify={notify} flyer={state.flyer} sponsors={state.sponsors ?? []} />
    </section>
  );
}
