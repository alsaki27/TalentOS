import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, vi as spy } from 'vitest';
import { publicPostingOrigin } from '@/lib/publicPosting';
import { scopedBoardPath, evaluatePortalAccess, withPortalAccess } from '@/server/services/portalAccessPolicy';

const fixturePath = 'src/test/fixtures/portal-access-v1.json';
const { base, evidence, now, cases } = JSON.parse(readFileSync(fixturePath, 'utf8'));

describe('operation-level portal access v1', () => {
  for (const [name, operation, changes, override, decision] of cases) {
    it(name, async () => {
      const context = { ...base, ...changes, grant: override === null ? null : { ...evidence, ...override } };
      const result = evaluatePortalAccess(context, operation, now);
      expect(result.decision).toBe(decision);
      const effect = spy.fn(() => 'called');
      await withPortalAccess(() => context, operation, effect, () => now);
      expect(effect).toHaveBeenCalledTimes(decision === 'allow' ? 1 : 0);
    });
  }
  it('reads authority again and never executes stale or denied work', async () => {
    let valid = true;
    const read = () => ({ ...base, paused: !valid, grant: evidence });
    const effect = spy.fn(() => true);
    await withPortalAccess(read, 'facts', effect, () => now);
    valid = false;
    for (const op of evidence.operations) await withPortalAccess(read, op, effect, () => now);
    expect(effect).toHaveBeenCalledTimes(1);
    await withPortalAccess(() => { throw new Error('offline'); }, 'request', effect);
    expect(effect).toHaveBeenCalledTimes(1);
  });
  it('rejects regional Indeed links as public employer URLs and requires a single original job ID',()=>{
    const url='https://au.indeed.com/viewjob?jk=aabbccddeeff0011';
    for(const host of ['www.indeed.de','apply.indeedapply.com','ca.indeed.com','www.indeed.co.uk','uk.indeed.com']) {
      expect(publicPostingOrigin('https://'+host+'/jobs/12345')).toBeNull();
    }
    const classify=(source:string)=>scopedBoardPath(source,'indeed:aabbccddeeff0011','external',true,'https://jobs.ashbyhq.com/team/opening');
    expect(classify(url)).toBe('employer');
    expect(classify(url+'&jk=aabbccddeeff0011')).toBe('review');
    expect(classify(url+'&%6ak=aabbccddeeff0011')).toBe('review');
    expect(classify('https://www.indeed.com/jobs/123456')).toBe('review');
    expect(classify('https://www.indeed.com.attacker.org/viewjob?jk=aabbccddeeff0011')).toBe('review');
    expect(scopedBoardPath(url,'indeed:aabbccddeeff0011','external',true,'https://apply.indeed.com/job/456')).toBe('review');
  });

  it('denies board access for every operation even with a matching configuration', () => {
    for (const host of ['uk.indeed.com','www.linkedin.com','www.glassdoor.co.uk']) {
      const url = 'https://' + host + '/jobs/42';
      for (const operation of [...evidence.operations,'discovery']) {
        const ctx = { ...base, url, grant: { ...evidence, url } };
        expect(evaluatePortalAccess(ctx, operation, now)).toMatchObject({decision:'deny',reason:'human_only'});
      }
    }
  });
  it('keeps the three board families human-only across regions including a simulated full grant',async()=>{
    const calls=spy.fn();
    const operations=['request','discovery','claim','navigate','redirect','frame','facts','resume','capture',
      'prepare','upload','account','proof','submit'];
    for(const [host,region] of [['www.linkedin.com','US'],['ca.linkedin.com','CA'],['www.indeed.co.uk','GB'],
      ['apply.indeed.com','US'],['au.indeed.com','AU'],['glassdoor.co.in','IN'],['www.glassdoor.de','DE']]) {
      const url='https://'+host+'/jobs/12345';
      for(const op of operations) {
        const ctx={...base,region,url,grant:{...evidence,operations,region,url}};
        expect(evaluatePortalAccess(ctx,op,now)).toMatchObject({decision:'deny',reason:'human_only'});
        await withPortalAccess(()=>ctx,op,calls,()=>now);
      }
    }
    expect(calls).not.toHaveBeenCalled();
  });

  it.skipIf(!process.env.AI_APPLY_WORKER_TEST_ROOT)('shares code and fixtures with the worker build', () => {
    const worker = process.env.AI_APPLY_WORKER_TEST_ROOT!;
    for (const [a,b] of [[fixturePath,'test/fixtures/portal-access-v1.json'],['src/server/services/portalAccessPolicy.ts','src/applications/portal-access-policy.ts']]) {
      const normalized = (p:string) => readFileSync(p,'utf8').replaceAll('\r\n','\n');
      expect(normalized(a)).toBe(normalized(join(worker,b)));
    }
  });
});
