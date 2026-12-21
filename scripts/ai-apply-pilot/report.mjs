import { assessTrial } from "./trials.mjs";
import { compare, pilotReport } from "./benefit.mjs";

import { reviewRelease } from './release.mjs';

import { rank } from './ranking.mjs';

try {
  const chunks=[];
  let size=0;
  for await (const chunk of process.stdin){
    size+=chunk.length;
    if(size>32*1024*1024)throw Error();
    chunks.push(chunk);
  }
  const input=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const mode=process.argv[2];
  if(process.argv.length!==3)throw Error();
  const result=mode==='rank'?rank(input):mode==='release'?reviewRelease(input):mode==='trial'?assessTrial(input):mode==='compare'?compare(input):
    mode==='pilot'?pilotReport(input.studies,input.ledgers):null;
  if(!result||result.stage==='invalid')throw Error();
  console.log(JSON.stringify(result,null,2));
}catch{
  console.error('Expected a valid coded trial, compare, release, rank or pilot report on standard input.');
  process.exitCode=1;
}
