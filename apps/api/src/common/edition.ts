export const EDITION = process.env.NAGADB_EDITION === "community" ? "community" : "cloud";
export const isCommunity = EDITION === "community";
