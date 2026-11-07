// Build the command `cavitas` (the app's own client) and put it where Tauri's bundler takes sidecars from, named for
// this machine's target.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const rust = resolve(import.meta.dirname, "../../rust");
const triple = execFileSync("rustc", ["-vV"], { encoding: "utf8" }).match(/^host: (.+)$/m)[1];
execFileSync("cargo", ["build", "--release", "-p", "cavitas-agent", "--bin", "cavitas"], { cwd: rust, stdio: "inherit" });
const exe = process.platform === "win32" ? ".exe" : "";
mkdirSync(resolve(rust, "cavitas-desktop/binaries"), { recursive: true });
copyFileSync(resolve(rust, `target/release/cavitas${exe}`), resolve(rust, `cavitas-desktop/binaries/cavitas-${triple}${exe}`));
