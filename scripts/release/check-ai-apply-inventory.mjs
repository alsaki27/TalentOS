// Offline inventory only. This program has no connection or SQL execution path.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const files = new URL("../../sql/neon_fixes/", import.meta.url);
const manifest = new URL("ai-apply-202-216.sha256", import.meta.url);
const first=202, last=216;
export function audit(entries, names, read) {
  if (entries.length !== last-first+1) throw Error("Incomplete release inventory");
  const lines = [];
  for (let i=0; i<entries.length; i++) {
    const [hash, name, ...rest]=entries[i].split("  ");
    const id=first+i;
    if (rest.length || !/^[0-9a-f]{64}$/.test(hash) || !/^\d{3}_ai_apply_[a-z0-9_]+\.sql$/.test(name) ||
        !name.startsWith(id+"_")) throw Error("Unexpected entry at "+id);
    const matches=names.filter(n=>/^\d+[_-].*\.sql$/i.test(n) && Number.parseInt(n,10)===id);
    if (matches.length!==1 || matches[0]!==name) throw Error("Missing or conflicting migration "+id);
    const bytes=read(name).replaceAll("\r\n","\n");
    if (createHash("sha256").update(bytes,"utf8").digest("hex")!==hash) throw Error("Content changed for "+name);
    lines.push(name);
  }
  return lines;
}

export function verifyInventory() {
  const entries=readFileSync(manifest,"utf8").trimEnd().split(/\r?\n/);
  const directory=readdirSync(files,{withFileTypes:true});
  return audit(entries,directory.map(entry=>entry.name),name=>{
    if (!directory.find(entry=>entry.name===name)?.isFile()) throw Error("Expected a regular SQL file");
    return readFileSync(new URL(name,files),"utf8");
  });
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  if (process.argv.length!==2) throw Error("Inventory takes no arguments");
  console.log(verifyInventory().join("\n"));
  console.log("Checked 15 local files. No database, deployment or rollout checks performed.");
}
