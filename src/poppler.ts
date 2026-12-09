import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

export type PopplerTool = "pdftotext" | "pdfinfo" | "pdftoppm" | "pdffonts";

// winget's default Poppler folder, under the current user's local app data.
const DEFAULT_BIN = path.join(
  process.env.LOCALAPPDATA ?? "",
  "Microsoft\\WinGet\\Packages\\oschwartz10612.Poppler_Microsoft.Winget.Source_8wekyb3d8bbwe\\poppler-25.07.0\\Library\\bin",
);

// POPPLER_BIN, then the winget default folder, then the bare name (PATH).
export function popplerTool(name: PopplerTool): string {
  for (const dir of [process.env.POPPLER_BIN, DEFAULT_BIN]) {
    if (!dir) continue;
    const exe = path.join(dir, `${name}.exe`);
    if (existsSync(exe)) return exe;
  }
  return name;
}

export function runPoppler(name: PopplerTool, args: string[]): string {
  try {
    return execFileSync(popplerTool(name), args, { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { stderr?: string };
    if (err.code === "ENOENT") throw new Error(`Poppler tool "${name}" not found. Set POPPLER_BIN to the Poppler bin folder or add it to PATH.`);
    throw new Error(`${name} failed: ${err.stderr || err.message}`);
  }
}
