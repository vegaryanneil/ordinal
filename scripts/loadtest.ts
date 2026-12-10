// Load test: many tournaments running at once across the country.
//
//   npx tsx scripts/loadtest.ts [--live 60] [--history 400] [--spectators 3000]
//                               [--browsers 300] [--scores 30] [--seconds 60]
//
// Builds a throwaway database (in the OS temp folder) with `history` finished
// tournaments and `live` ones part-way through, starts the real server in a
// child process (so the numbers aren't skewed by the load generator), then:
//   - spectators: phones watching a live tournament over the WebSocket
//   - browsers:   people clicking around (tournament list, a tournament, its
//                 registration, Find events, leagues) with a short think time
//   - directors:  entering scores at `scores` per second in total, spread over
//                 the live tournaments
// and reports latency per endpoint, how long score updates take to reach
// spectators, event-loop delay and memory on the server.
//
// Never point this at the live site: it's meant to find limits.

import { fork, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { gunzipSync } from "node:zlib";
import { join } from "node:path";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { WebSocket } from "ws";

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((a) => a.startsWith("--"))
    .map((a, i, all) => [a.slice(2), Number(process.argv[process.argv.indexOf(a) + 1])]),
) as Record<string, number>;
const CFG = {
  live: args.live || 60,
  history: args.history ?? 400,
  spectators: args.spectators || 3000,
  browsers: args.browsers || 300,
  scores: args.scores || 30,
  seconds: args.seconds || 60,
  courts: 8,
};
const PW = "load-test-password-1";

// ---------------------------------------------------------------------------
// Child: seed the database and run the real server.

async function runSeed(dbPath: string) {
  const { openDb } = await import("../server/db");
  const { createApp } = await import("../server/app");
  const { createUser } = await import("../server/auth");
  const { addDirector, createTournament } = await import("../server/tournaments");
  const { addEvent, addPlayers, emptyTournament, mulberry32 } = await import("../src/engine/tournament");
  const { dispatch } = await import("../src/engine/scheduler");
  const { submitScore } = await import("../src/engine/actions");
  const { Resolver } = await import("../src/engine/resolve");
  const { randomScore } = await import("../src/engine/scoring");
  const { todayIso } = await import("../src/shared/dates");

  const db = openDb(dbPath);
  const RULES = { gamesToWin: 1, pointsToWin: 11, winBy: 2 };
  const DAY = 86_400_000;
  const now = Date.now();
  let playerNo = 0;

  /** A tournament with 4 brackets of 16 doubles teams (128 players), played until `until`. */
  const build = (id: string, startIn: number, until: number, seed: number) => {
    const day = todayIso(new Date(now + startIn * DAY));
    let s = emptyTournament({ id, name: `Load ${id}`, venue: "Rec Center", dates: day, startDate: day, endDate: day, courts: CFG.courts });
    const formats = ["pools_se", "de", "pools_de", "se"] as const;
    for (let e = 0; e < 4; e++) {
      const players = Array.from({ length: 32 }, () => ({ id: `p${++playerNo}`, name: `Player ${playerNo}` }));
      s = addPlayers(s, players);
      const teams = Array.from({ length: 16 }, (_, t) => [players[t * 2].id, players[t * 2 + 1].id]);
      s = addEvent(s, { id: `${id}-e${e}`, name: `Bracket ${e + 1}`, startsAt: "9:00", format: formats[e], rules: RULES, pools: 4, advancePerPool: 2 }, teams);
    }
    const rand = mulberry32(seed);
    let t = now + startIn * DAY;
    for (let step = 0; step < 400 && t < until; step++) {
      s = dispatch(s, t).state;
      const onCourt = Object.keys(s.assignments);
      t += 20 * 60_000;
      if (!onCourt.length) continue;
      if (t >= until) break;
      const r = new Resolver(s);
      for (const m of onCourt) {
        const out = submitScore(s, m, randomScore(r.view(m).def.rules, rand), { role: "director", name: "Load" }, t - 5 * 60_000);
        if (out.ok) s = out.state;
      }
    }
    return s;
  };

  const t0 = performance.now();
  for (let i = 0; i < CFG.history; i++) createTournament(db, build(`h${i}`, -30 - (i % 300), Infinity, i));
  const live: string[] = [];
  for (let i = 0; i < CFG.live; i++) {
    // Started a couple of hours ago: some brackets done, matches on court now.
    const s = build(`l${i}`, 0, now - 60_000, 10_000 + i);
    createTournament(db, { ...s, startDate: todayIso(new Date(now)), endDate: todayIso(new Date(now)) });
    live.push(s.id);
  }
  for (let i = 0; i < CFG.live; i++) {
    const u = await createUser(db, `td${i}@load.test`, `Director ${i}`, PW);
    addDirector(db, live[i], u.id, "director");
  }
  const seedMs = performance.now() - t0;
  const size = db.prepare("SELECT SUM(length(state_json)) AS b, MAX(length(state_json)) AS m FROM tournaments").get() as { b: number; m: number };
  db.close();
  process.send!({ type: "seeded", live, seedMs, stateMb: size.b / 1e6, biggestKb: size.m / 1e3 });
}

/** Child: the real server on the seeded database, in a fresh process (as it would be after a restart). */
async function runServer(dbPath: string) {
  const { openDb } = await import("../server/db");
  const { createApp } = await import("../server/app");
  const db = openDb(dbPath);

  const { app, hub, runTick } = createApp(db, {
    limits: { loginsPerIp: 1e9, guestsPerIp: 1e9, socketsPerIp: 1e9, signupsPerIp: 1e9 },
  });
  const server = createServer(app);
  hub.attach(server);
  setInterval(() => void runTick(), 15_000);

  // Server-side health, sampled every second.
  const lag = monitorEventLoopDelay({ resolution: 10 });
  lag.enable();
  let cpuBefore = process.cpuUsage();
  let wallBefore = performance.now();
  setInterval(() => {
    const cpu = process.cpuUsage(cpuBefore);
    const wall = performance.now() - wallBefore;
    process.send!({
      type: "health",
      lagP99: lag.percentile(99) / 1e6,
      lagMax: lag.max / 1e6,
      rssMb: process.memoryUsage().rss / 1e6,
      heapMb: process.memoryUsage().heapUsed / 1e6,
      externalMb: process.memoryUsage().external / 1e6,
      cpu: (cpu.user + cpu.system) / 1000 / wall,
    });
    lag.reset();
    cpuBefore = process.cpuUsage();
    wallBefore = performance.now();
  }, 1000).unref();

  process.on("message", (m: { type?: string }) => {
    if (m?.type !== "gc") return;
    (globalThis as { gc?: () => void }).gc?.();
    const mem = process.memoryUsage();
    process.send!({ type: "retained", heapMb: mem.heapUsed / 1e6, heapTotalMb: mem.heapTotal / 1e6, rssMb: mem.rss / 1e6 });
  });
  server.listen(0, () =>
    process.send!({
      type: "ready",
      port: (server.address() as AddressInfo).port,
      bootRssMb: process.memoryUsage().rss / 1e6,
    }),
  );
}

// ---------------------------------------------------------------------------
// Parent: generate load and report.

class Stats {
  private samples = new Map<string, number[]>();
  errors = new Map<string, number>();
  add(name: string, ms: number) {
    let a = this.samples.get(name);
    if (!a) this.samples.set(name, (a = []));
    a.push(ms);
  }
  fail(name: string) {
    this.errors.set(name, (this.errors.get(name) ?? 0) + 1);
  }
  table(seconds: number) {
    const pct = (a: number[], p: number) => a[Math.min(a.length - 1, Math.floor((a.length * p) / 100))];
    const rows = [...this.samples].map(([name, a]) => {
      a.sort((x, y) => x - y);
      return { name, n: a.length, rps: +(a.length / seconds).toFixed(1), p50: +pct(a, 50).toFixed(1), p95: +pct(a, 95).toFixed(1), p99: +pct(a, 99).toFixed(1), max: +a[a.length - 1].toFixed(1), errors: this.errors.get(name) ?? 0 };
    });
    for (const [name, n] of this.errors) if (!this.samples.has(name)) rows.push({ name, n: 0, rps: 0, p50: 0, p95: 0, p99: 0, max: 0, errors: n });
    return rows.sort((a, b) => a.name.localeCompare(b.name));
  }
}

async function main() {
  const dir = mkdtempSync(join(tmpdir(), "ordinal-load-"));
  console.log(`Config: ${JSON.stringify(CFG)}`);
  console.log("Seeding and starting the server…");
  // LOADTEST_PROF=<dir> writes a CPU profile of the server there.
  const prof = process.env.LOADTEST_PROF ? ["--cpu-prof", `--cpu-prof-dir=${process.env.LOADTEST_PROF}`] : [];
  // The live server is a 512 MB machine: give the server the heap it gets there (NODE_OPTIONS in fly.toml; LOADTEST_HEAP=0 for no cap).
  const heap = Number(process.env.LOADTEST_HEAP ?? 256);
  const script = new URL(import.meta.url).pathname;
  const dbPath = join(dir, "load.db");
  const seeder = fork(script, ["seed", dbPath, ...process.argv.slice(2)], { execArgv: ["--import", "tsx"], stdio: ["ignore", "inherit", "inherit", "ipc"] });
  const seeded = await new Promise<{ live: string[]; seedMs: number; stateMb: number; biggestKb: number }>((resolve, reject) => {
    seeder.on("message", (m: any) => m.type === "seeded" && resolve(m));
    seeder.on("exit", (code) => code && reject(new Error(`seeding failed (${code})`)));
  });
  const child: ChildProcess = fork(script, ["server", dbPath, ...process.argv.slice(2)], {
    execArgv: ["--import", "tsx", "--expose-gc", ...prof, ...(heap ? [`--max-old-space-size=${heap}`, "--max-semi-space-size=16"] : [])],
    stdio: ["ignore", "inherit", "inherit", "ipc"],
  });
  const health: { lagP99: number; lagMax: number; rssMb: number; heapMb: number; externalMb: number; cpu: number }[] = [];
  const t0 = performance.now();
  const started = await new Promise<{ port: number; bootRssMb: number }>((resolve, reject) => {
    child.on("message", (m: any) => {
      if (m.type === "ready") resolve(m);
      if (m.type === "health") health.push(m);
    });
    child.on("exit", (code) => {
      reject(new Error(`server exited (${code})`));
      if (code) console.log(`\n!! The server process exited with code ${code} (out of memory?)`);
    });
  });
  const ready = { ...seeded, ...started, startMs: performance.now() - t0 };
  const base = `http://127.0.0.1:${ready.port}`;
  console.log(
    `Seeded ${CFG.history} finished + ${CFG.live} live tournaments in ${(ready.seedMs / 1000).toFixed(1)} s · ${ready.stateMb.toFixed(1)} MB of tournament state (biggest ${ready.biggestKb.toFixed(0)} KB) · server started in ${(ready.startMs / 1000).toFixed(1)} s`,
  );

  const stats = new Stats();
  const timed = async (name: string, path: string, init: RequestInit = {}) => {
    const t = performance.now();
    try {
      const res = await fetch(base + path, init);
      const body = await res.text();
      stats.add(name, performance.now() - t);
      if (!res.ok) {
        const key = `${name} → ${res.status}`;
        if (!stats.errors.has(key)) console.log(`First ${key}: ${body.slice(0, 160)}`);
        stats.fail(key);
      }
      return { status: res.status, body, res };
    } catch {
      stats.fail(name);
      return { status: 0, body: "", res: null };
    }
  };
  const post = (cookie: string, body: unknown = {}) => ({ method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(body) });
  /** The cookies a response set (skipping ones it cleared), ready to send back. */
  const cookieOf = (res: Response | null) =>
    (res?.headers.getSetCookie() ?? [])
      .map((c) => c.split(";")[0])
      .filter((c) => !c.endsWith("="))
      .join("; ");

  // Guest sessions for spectators and browsers (a few hundred, shared like a venue's phones would not be: one each is worst case).
  const guests: string[] = [];
  for (let i = 0; i < Math.max(CFG.browsers, 200); i++) guests.push(cookieOf((await timed("POST /api/auth/guest", "/api/auth/guest", post(""))).res));
  const directors: string[] = [];
  for (let i = 0; i < CFG.live; i++) directors.push(cookieOf((await timed("POST /api/auth/login", "/api/auth/login", post("", { email: `td${i}@load.test`, password: PW }))).res));

  // Spectators.
  const sentAt = new Map<string, number>(); // tournament -> when its latest score was sent (until a spectator sees the change)
  let wsMessages = 0;
  let wsBytes = 0;
  let wsFailed = 0;
  const sockets: WebSocket[] = [];
  await Promise.all(
    Array.from({ length: CFG.spectators }, (_, i) => {
      const tid = ready.live[i % ready.live.length];
      return new Promise<void>((resolve) => {
        const ws = new WebSocket(`${base.replace("http", "ws")}/api/ws?tournament=${tid}&z=1`, { headers: { cookie: guests[i % guests.length] } });
        ws.on("open", () => resolve());
        ws.on("error", () => (wsFailed++, resolve()));
        ws.on("close", () => resolve());
        ws.on("message", (data: Buffer) => {
          wsMessages++;
          wsBytes += data.length;
          const text = data[0] === 0x1f && data[1] === 0x8b ? gunzipSync(data).toString() : data.toString();
          const m = JSON.parse(text) as { tournamentId: string; version: number };
          const at = sentAt.get(m.tournamentId);
          if (at !== undefined) {
            stats.add("WS score → first spectator", performance.now() - at);
            sentAt.delete(m.tournamentId);
          }
        });
        sockets.push(ws);
      });
    }),
  );
  console.log(`${CFG.spectators - wsFailed} spectators connected (${wsFailed} failed). Running for ${CFG.seconds} s…`);

  const until = performance.now() + CFG.seconds * 1000;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const pick = <T>(a: T[]) => a[Math.floor(Math.random() * a.length)];

  // Browsers: a page view every 1–3 s each.
  const browse = async (i: number) => {
    const cookie = guests[i % guests.length];
    const h = { headers: { cookie } };
    while (performance.now() < until) {
      const r = Math.random();
      const tid = Math.random() < 0.8 ? pick(ready.live) : `h${Math.floor(Math.random() * Math.max(1, CFG.history))}`;
      if (r < 0.2) await timed("GET /api/tournaments", "/api/tournaments", h);
      else if (r < 0.55) await timed("GET /api/tournaments/:tid", `/api/tournaments/${tid}`, h);
      else if (r < 0.7) await timed("GET /api/me", `/api/me?tournament=${tid}`, h);
      else if (r < 0.8) await timed("GET registration", `/api/tournaments/${tid}/registration`, h);
      else if (r < 0.9) await timed("GET /api/discover", "/api/discover", h);
      else await timed("GET /api/leagues", "/api/leagues", h);
      await sleep(1000 + Math.random() * 2000);
    }
  };

  // Directors: score the matches on court, at CFG.scores per second overall.
  const perTournamentGap = (ready.live.length / CFG.scores) * 1000;
  const direct = async (i: number) => {
    const tid = ready.live[i];
    const cookie = directors[i];
    await sleep(Math.random() * perTournamentGap);
    while (performance.now() < until) {
      const start = performance.now();
      const got = await timed("GET /api/tournaments/:tid (director)", `/api/tournaments/${tid}`, { headers: { cookie } });
      if (got.status === 200) {
        const { state } = JSON.parse(got.body) as { state: { assignments: Record<string, unknown>; version?: number } };
        const onCourt = Object.keys(state.assignments);
        if (onCourt.length) {
          const matchId = pick(onCourt);
          const a = Math.random() < 0.5;
          sentAt.set(tid, performance.now());
          await timed("POST action submitScore", `/api/tournaments/${tid}/actions`, post(cookie, { type: "submitScore", matchId, games: [a ? [11, 6] : [7, 11]] }));
        }
      }
      await sleep(Math.max(0, perTournamentGap - (performance.now() - start)));
    }
  };

  await Promise.all([...Array.from({ length: CFG.browsers }, (_, i) => browse(i)), ...Array.from({ length: ready.live.length }, (_, i) => direct(i))]);
  const retained = await new Promise<{ heapMb: number; heapTotalMb: number; rssMb: number }>((resolve) => {
    child.on("message", (m: any) => m.type === "retained" && resolve(m));
    child.send({ type: "gc" });
  });
  for (const ws of sockets) ws.close();
  await sleep(1500);
  if (child.exitCode === null) {
    child.kill("SIGINT");
    await new Promise((r) => child.once("exit", r));
  }
  if (process.env.LOADTEST_KEEP_DB) console.log(`Database kept at ${dbPath}`);
  else rmSync(dir, { recursive: true, force: true });

  console.log("\nLatency (ms)");
  console.table(stats.table(CFG.seconds));
  const worst = (k: "lagP99" | "lagMax" | "rssMb" | "heapMb" | "externalMb" | "cpu") => Math.max(...health.map((h) => h[k]));
  const avg = (k: "cpu") => health.reduce((s, h) => s + h[k], 0) / health.length;
  console.log(
    `Server: event-loop delay p99 worst ${worst("lagP99").toFixed(0)} ms, max ${worst("lagMax").toFixed(0)} ms · memory peak ${worst("rssMb").toFixed(0)} MB (heap ${worst("heapMb").toFixed(0)} MB, buffers ${worst("externalMb").toFixed(0)} MB) · CPU avg ${(avg("cpu") * 100).toFixed(0)}%, peak ${(worst("cpu") * 100).toFixed(0)}%`,
  );
  console.log(`Memory still in use after a full garbage collection, with everyone connected: heap ${retained.heapMb.toFixed(0)} MB (of ${retained.heapTotalMb.toFixed(0)} MB reserved), process ${retained.rssMb.toFixed(0)} MB (${ready.bootRssMb.toFixed(0)} MB just after start-up)`);
  console.log(`Live updates: ${wsMessages} messages, ${(wsBytes / 1e6).toFixed(0)} MB sent to spectators (${(wsBytes / 1e6 / CFG.seconds).toFixed(1)} MB/s)`);
}

if (process.argv[2] === "seed") void runSeed(process.argv[3]);
else if (process.argv[2] === "server") {
  process.on("SIGINT", () => process.exit(0)); // exit cleanly so a CPU profile gets written
  void runServer(process.argv[3]);
}
else void main();
