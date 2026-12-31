import { strToU8, zipSync } from "fflate";

export async function screenArchive(files, manifest) {
  const entries = {};
  for await (const file of files) entries[file.name] = new Uint8Array(await file.blob.arrayBuffer());
  entries["screen-layout.json"] = strToU8(JSON.stringify(manifest, null, 2));
  return new Blob([zipSync(entries, { level: 0 })], { type: "application/zip" });
}
