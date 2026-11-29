import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export function persistStartupSecret(label: string, file: string, secret: string) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, secret, { encoding: "utf8", mode: 0o600, flag: "wx" });
  console.warn(`${label} was generated and saved to ${file}. Keep this file private.`);
}
