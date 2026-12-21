# Portal registry comparison

The offline prototype evaluates a fixed ordered sample of up to 1,000 ticket references. Use the same immutable input list across pages, start at offset zero, take at most 32 per page and stop when the next offset is null. Re-read the grant and current profile, route, proof and playbook for each ticket. The worker compares a single proposed scope with its fresh equivalent. The comparator accepts only the named preparation families. Generic, public and board work cannot acquire permission.

Results are positional. Static match describes the server's configured preparation policy, including posting restrictions. It does not demonstrate that a particular PC has the origin configured or that a ticket is eligible or ready. Static server configuration currently permits 64 sites and the ordinary worker list permits 32. A result outside the static policy needs independent review. It confers no authority. Denial, disagreement, an older client and unavailable evidence stay separate. There is no automatic fallback to a cached scope.

Build the paired worker locally. Point `AI_APPLY_WORKER_TEST_ROOT` at that checkout and use only a disposable loopback database with `AI_APPLY_TICKET_TEST_DB`. Run `node node_modules/vitest/vitest.mjs run src/test/services/aiApplyRoutingLocalDb.test.ts -t AP16 --hookTimeout=90000`. Check that the integration test ran. It covers 70 distinct synthetic origins on four pages, a revoked permission, inactive version, sibling prefix, stale worker comparison and missing registry. It checks that no job was inserted.

Production routing, API validators and polling stay unchanged. Production performance, worker capacity, employer approval and any change in routing authority remain separate release decisions.
