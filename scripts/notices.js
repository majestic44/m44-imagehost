import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const notices = new Map();
for (const [path, entry] of Object.entries(lock.packages)) {
  if (!path || entry.dev) continue;
  let files;
  try {
    files = readdirSync(path).filter((name) => /^(licen[cs]e|copying|notice|third[-_ ]party)/i.test(name));
  } catch (error) {
    if (entry.optional && error.code === "ENOENT") continue;
    throw error;
  }
  const license = files.map((name) => {
    try { return readFileSync(join(path, name), "utf8"); }
    catch (error) { if (error.code === "EISDIR") return ""; throw error; }
  }).filter(Boolean).join("\n");
  const name = path.split("node_modules/").at(-1);
  notices.set(`${name} ${entry.version}`, { name, version: entry.version, license: entry.license || "", text: license });
}
const entries = [...notices.values()];
writeFileSync("dist/software-notices.txt", "Third-party software notices\n\n" + entries.map(({ name, version, license, text }) =>
  `${name} ${version}\n${license}\n${text}`).join("\n\n"));
writeFileSync("dist/software-notices.json", JSON.stringify(entries));

