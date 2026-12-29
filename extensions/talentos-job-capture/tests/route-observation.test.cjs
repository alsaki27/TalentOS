const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.resolve(__dirname, '../route-observation.js'), 'utf8');
const context = vm.createContext({ URL, Date });
vm.runInContext(source, context);

test('accepts only safe HTTPS URLs and strips fragments', () => {
  assert.equal(vm.runInContext(`safeRouteHttpsUrl('https://jobs.lever.co/acme/123#apply').href`, context), 'https://jobs.lever.co/acme/123');
  for (const value of ['http://jobs.lever.co/a', 'https://user:secret@jobs.lever.co/a', 'https://127.0.0.1/a', 'https://foo.local/a']) {
    assert.equal(vm.runInContext(`safeRouteHttpsUrl(${JSON.stringify(value)})`, context), null);
  }
});

test('blocks stale posting selections and only matches the exact full posting', () => {
  assert.equal(vm.runInContext(`isExactRouteSelection('https://www.linkedin.com/jobs/view/123456789/','https://www.linkedin.com/jobs/view/123456789/')`, context), true);
  assert.equal(vm.runInContext(`isExactRouteSelection('https://www.linkedin.com/jobs/view/123456789/','https://www.linkedin.com/jobs/view/987654321/')`, context), false);
  assert.equal(vm.runInContext(`isExactRouteSelection('https://www.linkedin.com/jobs/view/123456789/','https://www.linkedin.com/jobs/search/?currentJobId=123456789')`, context), false);
});

test('only permits temporary route inspection for recognized ATS hosts', () => {
  assert.equal(vm.runInContext(`isRecognizedAtsDestination('https://jobs.lever.co/acme/123')`, context), true);
  assert.equal(vm.runInContext(`isRecognizedAtsDestination('https://employer.example.test/apply')`, context), false);
  assert.equal(vm.runInContext(`isRecognizedAtsDestination('https://127.0.0.1/apply')`, context), false);
});

test('unwraps one LinkedIn safety destination only', () => {
  const good = vm.runInContext(`unwrapLinkedInSafetyRedirect('https://www.linkedin.com/safety/go?url=https%3A%2F%2Fjobs.lever.co%2Facme%2F123')`, context);
  assert.equal(good, 'https://jobs.lever.co/acme/123');
  assert.equal(vm.runInContext(`unwrapLinkedInSafetyRedirect('https://www.linkedin.com/safety/go?url=https%3A%2F%2Fjobs.lever.co%2Fa&url=https%3A%2F%2Fjobs.ashbyhq.com%2Fb')`, context), null);
  assert.equal(vm.runInContext(`unwrapLinkedInSafetyRedirect('https://www.linkedin.com/safety/go?url=http%3A%2F%2F127.0.0.1')`, context), null);
  // The shape LinkedIn really sends, with its checksum and tracking fields.
  assert.equal(vm.runInContext(`unwrapLinkedInSafetyRedirect('https://www.linkedin.com/safety/go/?url=https%3A%2F%2Facme%2Ewd1%2Emyworkdayjobs%2Ecom%2Fen%2Fjob%2FR1&urlhash=AbC1&mt=xyz&isSdui=true')`, context), 'https://acme.wd1.myworkdayjobs.com/en/job/R1');
});

test('keeps external and direct-site hints unresolved and excludes destinations for other modes', () => {
  const external = vm.runInContext(`makeRouteObservation({postingUrl:'https://www.linkedin.com/jobs/view/123456789/',routeKind:'external',destinationUrl:'https://jobs.lever.co/acme/123',observationMethod:'unique_job_bound_apply_control'})`, context);
  assert.equal(external.routeKind, 'external');
  assert.equal(external.destinationStatus, 'unresolved');
  assert.equal(external.destinationUrl, 'https://jobs.lever.co/acme/123');
  const native = vm.runInContext(`makeRouteObservation({postingUrl:'https://www.linkedin.com/jobs/view/123456789/',routeKind:'board_native',destinationUrl:'https://jobs.lever.co/a',observationMethod:'unique_job_bound_native_control'})`, context);
  assert.equal(native.destinationStatus, 'unresolved');
  assert.equal(native.destinationUrl, null);
});
