// Minimal ambient declaration — the project has no Node types; bundlers
// statically replace the `process.env.NODE_ENV` token in browser builds.
declare const process: { env?: { NODE_ENV?: string } } | undefined;

/** False only in builds that say `NODE_ENV=production`. */
export function isDevelopment(): boolean {
  return !(typeof process !== "undefined" && process.env?.NODE_ENV === "production");
}
