import type { DivisionFormat } from "./api";

/** Confirmed teams a division needs before its bracket can be drawn. The server checks the same. */
export const teamsToDraw = (f: Pick<DivisionFormat, "format" | "pools">) => (f.format === "pools_se" || f.format === "pools_de" ? (f.pools ?? 2) * 2 : 2);
