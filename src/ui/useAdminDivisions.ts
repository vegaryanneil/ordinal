import { useCallback, useEffect, useState } from "react";
import { api } from "../session";
import type { AdminDivision, RegistrationAdmin } from "../shared/api";
import { useStore } from "../store";

/** Every division with its teams, for directors. Null until loaded; stays fresh as brackets are drawn. */
export function useAdminDivisions() {
  const { tid, state, can } = useStore();
  const base = `/api/tournaments/${encodeURIComponent(tid)}/registration`;
  const desk = can("registration.desk");
  const [divisions, setDivisions] = useState<AdminDivision[] | null>(null);
  const [failed, setFailed] = useState(false);
  const reload = useCallback(async () => {
    if (!desk) return setDivisions([]);
    try {
      const { data } = await api<{ ok: boolean } & Partial<RegistrationAdmin>>("GET", `${base}/admin`);
      if (data.divisions) setDivisions(data.divisions);
      setFailed(!data.divisions);
    } catch {
      setFailed(true); // offline: drawn brackets still show
    }
  }, [base, desk]);
  useEffect(() => {
    reload();
  }, [reload, state.events.length]);
  return { divisions, failed, reload, base };
}
