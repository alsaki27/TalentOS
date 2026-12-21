import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { audit, verifyInventory } from "./check-ai-apply-inventory.mjs";

const names=Array.from({length:15},(_,i)=>(i+202)+"_ai_apply_example.sql");
const sql="SELECT 1;\n";
const digest=createHash("sha256").update(sql).digest("hex");
const entries=names.map(n=>digest+"  "+n);

test("the release manifest checks the actual 202 through 216 SQL files",()=>{
  assert.deepEqual(verifyInventory().map(n=>Number.parseInt(n,10)),names.map(n=>Number.parseInt(n,10)));
});

test("does not silently replace, skip or reorder files",()=>{
  for (const candidate of [entries.slice(0,-1),[...entries].reverse(),[entries[1],...entries.slice(1)],
      [digest+"  ../"+names[0],...entries.slice(1)]]) {
    assert.throws(()=>audit(candidate,names,()=>sql));
  }
  for(const candidate of [names.slice(1),[...names,"203_other.sql"],[...names,"0203-other.SQL"]])
    assert.throws(()=>audit(entries,candidate,()=>sql));
});

test("ignores checkout line endings and detects changed statements",()=>{
  assert.deepEqual(audit(entries,names,()=>sql.replace("\n","\r\n")),names);
  assert.throws(()=>audit(entries,names,()=>"SELECT 2;\n"),/Content changed/);
});
