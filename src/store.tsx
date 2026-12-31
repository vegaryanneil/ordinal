import { useTournamentRatings } from "./ui/Ratings";
import type { PlayerAccounts, PlayerRatings } from "./shared/api";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Actor } from "./engine/actions";
import { followAlerts } from "./engine/alerts";
import { disablePush, enablePush, pushSupported, syncPush } from "./push";
import { Resolver } from "./engine/resolve";
import type { Id, TournamentState } from "./engine/types";
import { can, type Permission, type TournamentRole } from "./shared/permissions";
import { DEMO_TOURNAMENT_ID, type ActionResponse, type ClientAction, type Me, type StateMessage } from "./shared/api";
import { api, useSession, type PerformResult, type SignupInput, type Toast } from "./session";
import { tpath } from "./nav";

export { api };
export type { PerformResult, Toast };

// Client store. The server owns the tournament: the browser loads it, sends
// actions to /api/tournaments/:id/actions, and receives every change over a
// websocket. "Following" is a per-device convenience kept in localStorage.

// Follow lists are per tournament; alert settings are per device.
const followKey = (tid: string) => `courtside:following:${tid}`; // player ids
const followEventsKey = (tid: string) => `courtside:following-events:${tid}`; // bracket ids
const ALERTS_KEY = "courtside:alerts"; // "on" = browser notifications wanted
const SIGNUP_ALERTS_KEY = "courtside:signup-alerts"; // "on" = also alert on new sign-ups in followed brackets (opt-in, off by default)
const PUSH_KEY = "courtside:push"; // "on" = this device has a push subscription

export type Viewer = { role: "public" } | { role: "director" } | { role: "player"; playerId: Id };

/** Follows saved before there were several tournaments belong to the demo. */
function migrateOldFollows() {
  try {
    for (const [old, next] of [
      ["courtside:following", followKey(DEMO_TOURNAMENT_ID)],
      ["courtside:following-events", followEventsKey(DEMO_TOURNAMENT_ID)],
    ]) {
      const v = localStorage.getItem(old);
      if (v !== null) {
        if (localStorage.getItem(next) === null) localStorage.setItem(next, v);
        localStorage.removeItem(old);
      }
    }
  } catch {
    /* storage unavailable */
  }
}

function loadList(key: string): Id[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Tournaments this device follows a player or bracket in (follows live in this browser, per tournament). */
export function followedTournamentIds(): Set<Id> {
  migrateOldFollows();
  const out = new Set<Id>();
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const m = /^courtside:following(?:-events)?:(.+)$/.exec(localStorage.key(i) ?? "");
      if (m && loadList(localStorage.key(i)!).length > 0) out.add(m[1]);
    }
  } catch {
    /* storage unavailable */
  }
  return out;
}

function saveList(key: string, ids: Id[]) {
  try {
    localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    /* storage unavailable (private mode): following still works for this visit */
  }
}

export type AlertsState = "unsupported" | "off" | "on" | "blocked";

function alertsState(): AlertsState {
  if (typeof Notification === "undefined") return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  return Notification.permission === "granted" && localStorage.getItem(ALERTS_KEY) === "on" ? "on" : "off";
}

interface Store {
  /** This tournament's id (pages link with short paths; see nav.tsx). */
  tid: string;
  /** Made-up players: every page says so. */
  demo: boolean;
  /** Viewer's role here (owner, director, co_director, player or null). */
  role: TournamentRole;
  /** Whether the viewer's role allows this (the server checks again). */
  can: (perm: Permission) => boolean;
  /** Whether this person's role here is known yet; until then `can` says no to everything. */
  roleKnown: boolean;
  state: TournamentState;
  /** ORS for players in this tournament who have one, by player id. */
  ratings: Record<Id, PlayerRatings>;
  /** The accounts behind players' names; null until loaded. */
  accounts: PlayerAccounts | null;
  resolver: Resolver;
  now: number;
  connected: boolean;
  me: Me;
  viewer: Viewer;
  actor: Actor | null;
  perform: (action: ClientAction) => Promise<PerformResult>;
  login: (email: string, password: string) => Promise<PerformResult>;
  signup: (input: Omit<SignupInput, "tournamentId">) => Promise<PerformResult>;
  logout: () => Promise<void>;
  claim: (code: string) => Promise<PerformResult>;
  refreshMe: () => Promise<void>;
  /** Players followed on this device (no account needed). */
  following: Id[];
  toggleFollow: (playerId: Id) => void;
  /** Brackets followed on this device. */
  followingEvents: Id[];
  toggleFollowEvent: (eventId: Id) => void;
  /** Follow several at once (team follow, or a shared follow link). Returns how many were new. */
  followMany: (players: Id[], events: Id[], on?: boolean) => number;
  /** Browser notifications for followed players and brackets. */
  alerts: AlertsState;
  /** True when alerts also arrive with the site closed (push). False = only while the site is open. */
  pushActive: boolean;
  setAlerts: (on: boolean) => Promise<AlertsState>;
  /** Opt-in: also alert when new teams or players sign up for followed brackets. Off by default. */
  signupAlerts: boolean;
  setSignupAlerts: (on: boolean) => void;
  toasts: Toast[];
  dismissToast: (id: number) => void;
  notify: (text: string, href?: string) => void;
}

const Ctx = createContext<Store | null>(null);
const NOBODY: Me = { user: null, siteRole: null, role: null, roles: [], isDirector: false, playerId: null };

/** Unpacks a gzipped live update. */
async function gunzip(buf: ArrayBuffer): Promise<string> {
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
}

export function StoreProvider({ tid, children, fallback }: { tid: string; children: ReactNode; fallback: (status: "notFound" | "loading" | "error", message: string) => ReactNode }) {
  const session = useSession();
  const FOLLOW_KEY = followKey(tid);
  const FOLLOW_EVENTS_KEY = followEventsKey(tid);
  const [state, setState] = useState<TournamentState | null>(null);
  const version = useRef(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [demo, setDemo] = useState(false);
  const [connected, setConnected] = useState(false);
  const [me, setMe] = useState<Me>(NOBODY);
  const [roleKnown, setRoleKnown] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const { ratings, accounts } = useTournamentRatings(
    tid,
    state ? `${Object.values(state.results).filter((r) => r.status === "final").length}/${Object.keys(state.players).length}` : "",
  );
  const [following, setFollowing] = useState<Id[]>(() => (migrateOldFollows(), loadList(FOLLOW_KEY)));
  const [followingEvents, setFollowingEvents] = useState<Id[]>(() => loadList(FOLLOW_EVENTS_KEY));
  const [alerts, setAlertsState] = useState<AlertsState>(alertsState);
  const [pushActive, setPushActive] = useState(() => alertsState() === "on" && localStorage.getItem(PUSH_KEY) === "on");
  const [signupAlerts, setSignupAlertsState] = useState(() => {
    try {
      return localStorage.getItem(SIGNUP_ALERTS_KEY) === "on";
    } catch {
      return false;
    }
  });
  const setSignupAlerts = useCallback((on: boolean) => {
    setSignupAlertsState(on);
    try {
      if (on) localStorage.setItem(SIGNUP_ALERTS_KEY, "on");
      else localStorage.removeItem(SIGNUP_ALERTS_KEY);
    } catch {
      /* storage unavailable: applies for this visit */
    }
  }, []);

  const accept = useCallback((v: number, s: TournamentState) => {
    if (v < version.current) return; // ignore stale updates
    version.current = v;
    setState(s);
  }, []);

  const sessionNotify = session.notify;
  /** Toast with a link inside this tournament. */
  const notify = useCallback((text: string, href?: string) => sessionNotify(text, href ? tpath(tid, href) : undefined), [sessionNotify, tid]);

  // Follow alerts: an in-page toast, plus a system notification when the tab
  // is in the background and the viewer turned alerts on.
  const alertsRef = useRef(alerts);
  alertsRef.current = alerts;
  const pushRef = useRef(pushActive);
  pushRef.current = pushActive;
  const followAlert = useCallback(
    (text: string, href: string, tag: string) => {
      notify(text, href);
      // With push on, the service worker shows background notifications instead (no duplicates).
      if (alertsRef.current !== "on" || !document.hidden || pushRef.current) return;
      try {
        const n = new Notification("Ordinal", { body: text, tag });
        n.onclick = () => {
          window.focus();
          window.location.assign(tpath(tid, href));
        };
      } catch {
        /* some mobile browsers only allow notifications from a service worker */
      }
    },
    [notify, tid],
  );

  const refreshMe = useCallback(async () => {
    try {
      const { data } = await api<Me>("GET", `/api/me?tournament=${encodeURIComponent(tid)}`);
      setMe(data && "isDirector" in data ? data : NOBODY);
    } finally {
      setRoleKnown(true);
    }
  }, [tid]);

  // Signing in or out anywhere changes this viewer's role here.
  const sessionUserId = session.user?.id;
  const refreshUser = session.refreshUser;
  useEffect(() => {
    refreshMe();
  }, [refreshMe, sessionUserId]);

  // Initial load + live updates (reconnects with backoff, and re-fetches on reconnect)
  useEffect(() => {
    let ws: WebSocket | null = null;
    let stopped = false;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout>;

    const load = async () => {
      try {
        const { status, data } = await api<{ version: number; demo?: boolean; state: TournamentState }>("GET", `/api/tournaments/${encodeURIComponent(tid)}`);
        if (status === 404) {
          stopped = true;
          setNotFound(true);
          ws?.close();
          return;
        }
        if (status !== 200) throw new Error();
        setDemo(!!data.demo);
        accept(data.version, data.state);
        setLoadError(null);
      } catch {
        setLoadError("Can't reach the server. Is it running? (npm run dev)");
      }
    };
    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      // Updates come gzipped where the browser can unpack them (a fraction of the size on a venue's Wi-Fi).
      const zip = typeof DecompressionStream !== "undefined";
      ws = new WebSocket(`${proto}://${location.host}/api/ws?tournament=${encodeURIComponent(tid)}${zip ? "&z=1" : ""}`);
      ws.binaryType = "arraybuffer";
      ws.onopen = () => {
        retry = 0;
        setConnected(true);
        load(); // catch up on anything missed while disconnected
      };
      ws.onmessage = async (e) => {
        try {
          const text = typeof e.data === "string" ? e.data : await gunzip(e.data as ArrayBuffer);
          const msg = JSON.parse(text) as StateMessage;
          if (msg.type === "state" && msg.tournamentId === tid) accept(msg.version, msg.state);
        } catch {
          load(); // couldn't read it: fetch the state instead
        }
      };
      ws.onclose = () => {
        setConnected(false);
        if (stopped) return;
        timer = setTimeout(connect, Math.min(10_000, 500 * 2 ** retry++));
      };
    };
    load();
    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      ws?.close();
    };
  }, [accept, tid]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

  // Keep "following" in sync across tabs
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === FOLLOW_KEY) setFollowing(loadList(FOLLOW_KEY));
      if (e.key === FOLLOW_EVENTS_KEY) setFollowingEvents(loadList(FOLLOW_EVENTS_KEY));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [FOLLOW_KEY, FOLLOW_EVENTS_KEY]);

  // Alerts for me, the players I follow, and the brackets I follow (see engine/alerts.ts).
  const prevState = useRef<TournamentState | null>(null);
  useEffect(() => {
    if (!state) return;
    const before = prevState.current;
    prevState.current = state;
    if (!before) return; // first load: don't announce what already happened
    for (const a of followAlerts(before, state, { players: following, events: followingEvents, me: me.playerId }))
      followAlert(a.text, a.href, a.tag);
  }, [state, following, followingEvents, me.playerId, followAlert]);

  const resolver = useMemo(() => (state ? new Resolver(state) : null), [state]);

  const perform = useCallback(
    async (action: ClientAction): Promise<PerformResult> => {
      try {
        const { data } = await api<ActionResponse>("POST", `/api/tournaments/${encodeURIComponent(tid)}/actions`, action);
        if (!data.ok) return { ok: false, error: data.error };
        accept(data.version, data.state);
        return { ok: true, message: data.message };
      } catch {
        return { ok: false, error: "Couldn't reach the server. Check your connection and try again." };
      }
    },
    [accept, tid],
  );

  const sessionLogin = session.login;
  const sessionSignup = session.signup;
  const sessionLogout = session.logout;
  const login = useCallback((email: string, password: string) => sessionLogin(email, password), [sessionLogin]);
  const signup = useCallback(
    (input: Omit<SignupInput, "tournamentId">) => sessionSignup({ ...input, tournamentId: tid }),
    [sessionSignup, tid],
  );
  const logout = useCallback(async () => {
    await sessionLogout();
    setMe(NOBODY);
  }, [sessionLogout]);

  const claim = useCallback(
    async (code: string): Promise<PerformResult> => {
      const { data } = await api<{ ok: boolean; error?: string }>("POST", `/api/tournaments/${encodeURIComponent(tid)}/claim`, { code });
      if (!data.ok) return { ok: false, error: data.error ?? "Couldn't use that code." };
      await refreshMe();
      return { ok: true };
    },
    [refreshMe, tid],
  );

  const toggleFollow = useCallback((playerId: Id) => {
    setFollowing((f) => {
      const next = f.includes(playerId) ? f.filter((x) => x !== playerId) : [...f, playerId];
      saveList(FOLLOW_KEY, next);
      return next;
    });
  }, [FOLLOW_KEY]);

  const toggleFollowEvent = useCallback((eventId: Id) => {
    setFollowingEvents((f) => {
      const next = f.includes(eventId) ? f.filter((x) => x !== eventId) : [...f, eventId];
      saveList(FOLLOW_EVENTS_KEY, next);
      return next;
    });
  }, [FOLLOW_EVENTS_KEY]);

  const followMany = useCallback(
    (players: Id[], events: Id[], on = true) => {
      const update = (cur: Id[], ids: Id[]) => (on ? [...cur, ...ids.filter((x) => !cur.includes(x))] : cur.filter((x) => !ids.includes(x)));
      const added = players.filter((p) => !following.includes(p)).length + events.filter((e) => !followingEvents.includes(e)).length;
      const np = update(following, players);
      const ne = update(followingEvents, events);
      setFollowing(np);
      setFollowingEvents(ne);
      saveList(FOLLOW_KEY, np);
      saveList(FOLLOW_EVENTS_KEY, ne);
      return added;
    },
    [following, followingEvents, FOLLOW_KEY, FOLLOW_EVENTS_KEY],
  );

  const setAlerts = useCallback(
    async (on: boolean): Promise<AlertsState> => {
      if (typeof Notification === "undefined") return "unsupported";
      if (on && Notification.permission === "default") await Notification.requestPermission();
      let push = false;
      if (on && Notification.permission === "granted" && pushSupported()) {
        try {
          await enablePush(tid, following, followingEvents, signupAlerts);
          push = true;
        } catch (e) {
          // Still useful without push: alerts arrive while the site is open.
          console.warn("Push unavailable, using in-page alerts", e);
        }
      }
      if (!on) await disablePush().catch(() => {});
      try {
        if (on) localStorage.setItem(ALERTS_KEY, "on");
        else localStorage.removeItem(ALERTS_KEY);
        if (push) localStorage.setItem(PUSH_KEY, "on");
        else localStorage.removeItem(PUSH_KEY);
      } catch {
        /* ignore */
      }
      const next = alertsState();
      setAlertsState(next);
      setPushActive(push && next === "on");
      return next;
    },
    [following, followingEvents, tid, signupAlerts],
  );

  // Keep the server's copy of this device's follow list current, so pushes match what's followed here.
  useEffect(() => {
    if (!pushActive) return;
    const t = setTimeout(() => {
      syncPush(tid, following, followingEvents, signupAlerts).then(
        (ok) => !ok && setPushActive(false), // subscription was removed (e.g. browser settings)
        () => {},
      );
    }, 400);
    return () => clearTimeout(t);
  }, [pushActive, following, followingEvents, signupAlerts, me.user?.id, tid]);

  if (notFound) return <>{fallback("notFound", "Tournament not found.")}</>;
  if (!state || !resolver) return <>{fallback(loadError ? "error" : "loading", loadError ?? "Loading tournament…")}</>;

  const viewer: Viewer = me.isDirector ? { role: "director" } : me.playerId ? { role: "player", playerId: me.playerId } : { role: "public" };
  // Scorekeepers score any match, like a director, even if they also play here.
  const actor: Actor | null = can(me.roles, "scores.any")
    ? { role: "director", name: me.user?.name ?? "Director" }
    : me.playerId && state.players[me.playerId]
      ? { role: "player", playerId: me.playerId, name: state.players[me.playerId].name }
      : null;

  const value: Store = {
    tid,
    demo,
    role: me.role,
    can: (perm) => can(me.roles, perm),
    roleKnown,
    state,
    ratings,
    accounts,
    resolver,
    now,
    connected,
    me,
    viewer,
    actor,
    perform,
    login,
    signup,
    logout,
    claim,
    refreshMe: async () => {
      await Promise.all([refreshMe(), refreshUser()]);
    },
    following,
    toggleFollow,
    followingEvents,
    toggleFollowEvent,
    followMany,
    alerts,
    pushActive,
    setAlerts,
    signupAlerts,
    setSignupAlerts,
    toasts: session.toasts,
    dismissToast: session.dismissToast,
    notify,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error("useStore outside provider");
  return s;
}
