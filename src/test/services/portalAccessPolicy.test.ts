import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, vi as spy } from 'vitest';
import { evaluatePortalAccess, withPortalAccess } from '@/server/services/portalAccessPolicy';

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
  it('denies board access for every operation even with a matching configuration', () => {
    for (const host of ['uk.indeed.com','www.linkedin.com','www.glassdoor.co.uk']) {
      const url = 'https://' + host + '/jobs/42';
      for (const operation of [...evidence.operations,'discovery']) {
        const ctx = { ...base, url, grant: { ...evidence, url } };
        expect(evaluatePortalAccess(ctx, operation, now)).toMatchObject({decision:'deny',reason:'human_only'});
      }
    }
  });
  it.skipIf(!process.env.AI_APPLY_WORKER_TEST_ROOT)('shares code and fixtures with the worker build', () => {
    const worker = process.env.AI_APPLY_WORKER_TEST_ROOT!;
    for (const [a,b] of [[fixturePath,'test/fixtures/portal-access-v1.json'],['src/server/services/portalAccessPolicy.ts','src/applications/portal-access-policy.ts']]) {
      const normalized = (p:string) => readFileSync(p,'utf8').replaceAll('\r\n','\n');
      expect(normalized(a)).toBe(normalized(join(worker,b)));
    }
  });
});
