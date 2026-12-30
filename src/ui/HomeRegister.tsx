import { useEffect, useState } from "react";
import { Link } from "../nav";
import { api } from "../session";
import type { MyRegistration } from "../shared/api";

/** On a tournament's home page while sign-up is open: a way in, or your place if you have one. */
export function HomeRegister({ tid, signedIn }: { tid: string; signedIn: boolean }) {
  const [entered, setEntered] = useState<string[] | null>(signedIn ? null : []);
  useEffect(() => {
    if (!signedIn) return setEntered([]);
    let live = true;
    api<MyRegistration & { ok?: boolean }>("GET", `/api/tournaments/${encodeURIComponent(tid)}/registration/mine`).then(
      ({ data }) => live && setEntered((data.entries ?? []).filter((e) => e.state !== "withdrawn").map((e) => e.division)),
      () => live && setEntered([]),
    );
    return () => {
      live = false;
    };
  }, [tid, signedIn]);
  if (!entered) return null;
  return (
    <div className="card home-register">
      <div>
        <h2>{entered.length ? "You're signed up" : "Registration is open"}</h2>
        <p className="muted">{entered.length ? `${entered.join(", ")}.` : "Pick your divisions and save your spot."}</p>
      </div>
      <Link to="/register" className={`btn ${entered.length ? "" : "primary"}`}>
        {entered.length ? "See your registration" : "Register now"}
      </Link>
    </div>
  );
}
