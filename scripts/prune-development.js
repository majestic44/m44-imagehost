import { readFileSync, rmSync } from "node:fs";
import { resolve, sep } from "node:path";

const modules = resolve("node_modules") + sep;
const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));

for (const [path, dependency] of Object.entries(lock.packages)) {
  if (!dependency.dev) continue;
  const target = resolve(path);
  if (!target.startsWith(modules)) {
    throw new Error(`Dependency path is outside node_modules: ${path}`);
  }
  rmSync(target, { recursive: true, force: true });
}
