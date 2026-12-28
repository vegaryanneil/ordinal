import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Me, MyClub, PublicUser, SiteRole } from "./shared/api";
import { canCreateTournaments } from "./shared/permissions";

// Site-wide state: who is signed in, and the toast messages. Tournament data
// lives in StoreProvider (store.tsx), one per tournament page.

export async function api<T>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
  const res = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = (await res.json().catch(() => ({ ok: false, error: "The server sent an unexpected response." }))) as T;
  return { status: res.status, data };
}

export type PerformResult = { ok: true; message?: string } | { ok: false; error: string; accountExists?: boolean };

export interface Toast {
  id: number;
  text: string;
  /** Full path (already includes /t/<tid> when it points into a tournament). */
  href?: string;
  /** On its way out (sliding away). */
  leaving?: boolean;
}

export interface SignupInput {
  email: string;
  name: string;
  password: string;
  claimCode?: string;
  tournamentId?: string;
  /** Ticked "I agree to the Terms and Privacy Policy". */
  acceptTerms?: boolean;
  /** Where they play. */
  city: string;
  /** Two-letter code. */
  state: string;
  /** "" = prefer not to say. */
  gender?: "male" | "female" | "";
  /** Optional mobile number. */
  phone?: string;
  /** Ticked "Text me court calls and tournament updates". */
  textAlerts?: boolean;
  /** Applying to be a Tournament Director at the same time. */
  application?: { club?: string; clubName: string; about: string };
}

interface Session {
  /** undefined while the first check is in flight. */
  user: PublicUser | null | undefined;
  /** Site-wide role: owner, director (may create tournaments) or null. */
  siteRole: SiteRole;
  /** Runs events somewhere (see Me.runsEvents): shows the director guide. */
  runsEvents: boolean;
  /** Clubs the signed-in user belongs to. */
  clubs: MyClub[];
  /** Site owners: Tournament Director applications waiting for an answer. */
  pendingApplications: number;
  /** Site owners: profile photos to approve or that were reported. */
  photosWaiting: number;
  /** May create tournaments: a Tournament Director of a club (or an account with the old site-wide role). */
  canCreate: boolean;
  /** How the site sends email (null = off). */
  mail: Me["mail"];
  /** Can this site send texts? */
  texts: boolean;
  login: (email: string, password: string) => Promise<PerformResult>;
  signup: (input: SignupInput) => Promise<PerformResult>;
  logout: () => Promise<void>;
  /** Browsing without an account (remembered in this browser until they sign in). */
  guest: boolean;
  continueAsGuest: () => Promise<PerformResult>;
  refreshUser: () => Promise<void>;
  toasts: Toast[];
  notify: (text: string, href?: string) => void;
  dismissToast: (id: number) => void;
}

const Ctx = createContext<Session | null>(null);

/** How long a message takes to slide away (matches .toast.leaving in styles.css). */
const TOAST_LEAVE_MS = 200;


export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null | undefined>(undefined);
  const [siteRole, setSiteRole] = useState<SiteRole>(null);
  const [runsEvents, setRunsEvents] = useState(false);
  const [mail, setMail] = useState<Me["mail"]>(null);
  const [texts, setTexts] = useState(false);
  const [pendingApplications, setPendingApplications] = useState(0);
  const [photosWaiting, setPhotosWaiting] = useState(0);
  const [clubs, setClubs] = useState<MyClub[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);
  // Guest mode is a server session too (a cookie), so the server knows to let guests read.
  const [guest, setGuest] = useState(false);

  // Mark it as leaving first, so it can slide away before it's removed.
  const dismissToast = useCallback((id: number) => {
    setToasts((t) => t.map((x) => (x.id === id ? { ...x, leaving: true } : x)));
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), TOAST_LEAVE_MS);
  }, []);

  const notify = useCallback((text: string, href?: string) => {
    const id = ++toastId.current;
    setToasts((t) => [...t, { id, text, href }].slice(-3)); // newest 3; older ones are on the Following page anyway
    // Long messages stay up longer so slower readers can finish them (8s, up to 15s).
    setTimeout(() => dismissToast(id), Math.min(15_000, 8000 + text.length * 50));
  }, [dismissToast]);

  const refreshUser = useCallback(async () => {
    try {
      const { data } = await api<Me>("GET", "/api/me");
      setUser(data && "user" in data ? data.user : null);
      setGuest(!!data?.guest);
      setSiteRole(data?.siteRole ?? null);
      setRunsEvents(!!data?.runsEvents);
      setMail(data?.mail ?? null);
      setTexts(!!data?.texts);
      setPendingApplications(data?.pendingApplications ?? 0);
      setPhotosWaiting(data?.photosWaiting ?? 0);
      setClubs(data?.clubs ?? []);
    } catch {
      setUser(null);
      setGuest(false);
      setSiteRole(null);
      setRunsEvents(false);
      setClubs([]);
    }
  }, []);

  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  const login = useCallback(
    async (email: string, password: string): Promise<PerformResult> => {
      const { data } = await api<{ ok: boolean; error?: string }>("POST", "/api/auth/login", { email, password });
      if (!data.ok) return { ok: false, error: data.error ?? "Sign-in failed." };
      await refreshUser();
      return { ok: true };
    },
    [refreshUser],
  );

  const signup = useCallback(
    async (input: SignupInput): Promise<PerformResult> => {
      const { data } = await api<{ ok: boolean; error?: string; accountExists?: boolean; claimError?: string | null }>("POST", "/api/auth/signup", input);
      if (!data.ok) return { ok: false, error: data.error ?? "Sign-up failed.", accountExists: data.accountExists };
      await refreshUser();
      return { ok: true, message: data.claimError ?? undefined };
    },
    [refreshUser],
  );

  const continueAsGuest = useCallback(async (): Promise<PerformResult> => {
    const { data } = await api<{ ok: boolean; error?: string }>("POST", "/api/auth/guest", {});
    if (!data.ok) return { ok: false, error: data.error ?? "Couldn't continue as a guest." };
    await refreshUser();
    return { ok: true };
  }, [refreshUser]);

  const logout = useCallback(async () => {
    await api("POST", "/api/auth/logout", {});
    setUser(null);
    setGuest(false);
    setSiteRole(null);
    setPendingApplications(0);
    setClubs([]);
  }, []);

  const canCreate = canCreateTournaments(siteRole) || clubs.some((c) => c.roles.includes("director"));
  return <Ctx.Provider value={{ user, siteRole, pendingApplications, photosWaiting, runsEvents, clubs, canCreate, mail, texts, login, signup, logout, guest, continueAsGuest, refreshUser, toasts, notify, dismissToast }}>{children}</Ctx.Provider>;
}

export function useSession(): Session {
  const s = useContext(Ctx);
  if (!s) throw new Error("useSession outside SessionProvider");
  return s;
}
