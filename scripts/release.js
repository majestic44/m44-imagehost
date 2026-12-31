import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { posix, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { zipSync } from "fflate";
import { defaults } from "../src/branding/identity.js";
import { pages } from "../src/branding/pages.js";

const root = resolve(import.meta.dirname, "..");
const output = process.argv[2] ? resolve(process.argv[2]) : resolve(root, "releases");
const { version } = JSON.parse(await readFile(resolve(root,"package.json"),"utf8"));
const prefix = "M44-ImageHost-v" + version;
const timestamp = new Date(2024,0,1,0,0,0);
const checksum = [];

execFileSync(process.execPath,[resolve(root,"node_modules/vite/bin/vite.js"),"build"],{cwd:root,stdio:"inherit"});
execFileSync(process.execPath,[resolve(root,"scripts/notices.js")],{cwd:root,stdio:"inherit"});

async function selectedFiles(paths) {
  const result = [];
  for (const path of paths) {
    const filename = resolve(root,path);
    try {
      const files = await readdir(filename,{withFileTypes:true});
      const names = files.filter((entry) => entry.isDirectory() || entry.isFile()).map((entry) => entry.name).sort();
      result.push(...await selectedFiles(names.map((entry) => posix.join(path,entry))));
    } catch (error) {
      if (error.code !== "ENOTDIR") throw error;
      result.push(path);
    }
  }
  return result;
}

async function collect(entries, map = (name) => name) {
  const files = {};
  for (const path of await selectedFiles(entries)) files[map(path)] = await readFile(resolve(root,path));
  return files;
}

async function archive(directory, name, files) {
  await mkdir(resolve(output,directory),{recursive:true});
  const entries = Object.entries(files).sort(([left],[right]) => left < right ? -1 : left === right ? 0 : 1);
  const zip = zipSync(Object.fromEntries(entries.map(([path,bytes]) => [path,[bytes,{mtime:timestamp}]])),{level:6});
  await writeFile(resolve(output,directory,name),zip);
  checksum.push(`${createHash("sha256").update(zip).digest("hex")}  ${directory}/${name}`);
}

const docs = await collect(["LICENSE","README.md","CHANGELOG.md","docs"]);
const frontend = await collect(["dist"],(path) => "public/"+path.slice(5));
const shared = await collect([
  "shared-hosting/public/.htaccess","shared-hosting/public/index.php",
  ...["accounts.php","core.php","discord.php","library.php","media.php","recover.php","schema.sql","workspaces.php"].map((path) => "shared-hosting/private/"+path),
],(path) => path.slice("shared-hosting/".length));
await archive("docker",prefix+"-Docker.zip",{
  ...docs,
  ...await collect(["Dockerfile","compose.yaml","compose.cloudflare.yaml","compose.discord.yaml",".env.example",".dockerignore","package.json","package-lock.json",
    "index.html","vite.config.js","server","src","public","deploy","scripts/notices.js","scripts/prune-development.js"]),
  "software-notices.txt": frontend["public/software-notices.txt"],
});
await archive("shared-hosting",prefix+"-Shared-Hosting.zip",{
  ...docs,...frontend,...shared,
  "START-HERE.html":await readFile(resolve(root,"shared-hosting/START-HERE.html")),
  "private/branding-defaults.json":Buffer.from(JSON.stringify(defaults)),
  "private/pages.json":Buffer.from(JSON.stringify(pages)),
});
await archive("demo",prefix+"-Demo-Assets.zip",{
  ...await collect(["LICENSE","public/demo-assets","docs/demo.md"],(path) => path.replace(/^public\//,"")),
  "software-notices.txt":frontend["public/software-notices.txt"],
});
await mkdir(resolve(output,"checksums"),{recursive:true});
await writeFile(resolve(output,"checksums",prefix+"-SHA256SUMS.txt"),checksum.join("\n")+"\n");
console.log(checksum.join("\n"));
