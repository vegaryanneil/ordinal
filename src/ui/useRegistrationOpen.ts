import { useEffect, useState } from "react";
import { api } from "../session";
import type { RegistrationOverview } from "../shared/api";

/** Whether players can sign up for a tournament now; null until known. Only asks while `wanted`. */
export function useRegistrationOpen(tid: string, wanted: boolean): boolean | null {
  const [open, setOpen] = useState<boolean | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    api<RegistrationOverview & { ok?: boolean }>("GET", `/api/tournaments/${encodeURIComponent(tid)}/registration`).then(
      ({ data }) => live && data.settings && setOpen(data.settings.open),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [tid, wanted]);
  return open;
}
