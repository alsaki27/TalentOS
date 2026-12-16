// TalentOS Job Capture — content script
// MODE A (single job): JSON-LD → microdata → site adapter → generic brute force
// MODE B (search page): outermost-filtered card extraction + needsRecovery

if (window.__tosCapVersion !== chrome.runtime.getManifest().version) {
  window.__tosCapVersion = chrome.runtime.getManifest().version;
  window.__tosCapRunning = false;
  initTosCapture();
}

function initTosCapture() {
  const delay = (ms) => new Promise((r) => setTimeout(r, ms));
  // Detached recovery documents have no layout. Live DOM text must be visible;
  // textContent alone also reads hidden browser warnings and duplicate headers.
  const visible = (e) => !!e && !e.closest?.('[hidden], [aria-hidden="true"]') &&
    (e.ownerDocument !== document || !e.isConnected ||
      ((e.getClientRects().length > 0 || getComputedStyle(e).display === 'contents') &&
        !/hidden|collapse/.test(getComputedStyle(e).visibility)));
  const T = (e) => visible(e) ? (e.innerText || e.textContent || '').trim() : '';
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const meta = (n, scope = document) => scope.querySelector(`meta[property="${n}"],meta[name="${n}"]`)?.content || '';
  const unavailablePageTitle = /^(?:(?:404|410)(?:\s+error)?|(?:job |page |posting )?not found|(?:job|posting) (?:unavailable|no longer available))\s*(?:$|[|\u2013\u2014:-])/i;
  const isLinkedIn = /(^|\.)linkedin\.com$/i.test(location.hostname);
  const fieldValue = (e) => clean(e?.getAttribute('content') || T(e));
  const NON_TITLE_REGION = 'nav, aside, [role="navigation"], [role="complementary"], button, [role="button"], [role="menuitem"]';
  const jobTitle = cleanCapturedTitle;
  function firstTitle(scope, selectors) {
    for (const selector of selectors) {
      for (const element of scope.querySelectorAll(selector)) {
        if (element.closest(NON_TITLE_REGION)) continue;
        const text = jobTitle(element.tagName === 'META' ? fieldValue(element) : T(element));
        if (text) return text;
      }
    }
    return '';
  }
  // Only detached responses fetched from this exact posting may supply
  // anonymous structured data. Live-page recommendations never get this trust.
  const recoveredLinkedInIds = new WeakMap();

  const BAD_COMPANY = /^(home|sign in|log in|login|menu|jobs?|job search|search jobs|apply now|careers?|smartrecruiters|workable|skip to (?:main )?content)$/i;
  const isJobBoard = /(^|\.)(indeed\.[a-z.]+|glassdoor\.[a-z.]+|linkedin\.com|ziprecruiter\.com|dice\.com|simplyhired\.[a-z.]+|hiring\.cafe|hiringcafe\.com)$/i.test(location.hostname);
  function employer(value) {
    const name = clean(value);
    if (!name || BAD_COMPANY.test(name)) return '';
    if (isJobBoard && /^(indeed(?:\.com)?|glassdoor(?:\.com)?|linkedin|ziprecruiter|dice|simplyhired|hiringcafe)$/i.test(name.replace(/\s/g, ''))) return '';
    return name;
  }
  function firstText(scope, selectors) {
    for (const selector of selectors) {
      const text = [...scope.querySelectorAll(selector)].map(e => clean(T(e))).find(Boolean);
      if (text) return text;
    }
    return '';
  }
  function linkedinUrlId(url) {
    if (!url) return '';
    try {
      const u = new URL(url, location.href);
      if (!/(^|\.)linkedin\.com$/i.test(u.hostname)) return '';
      const selected = u.searchParams.get('currentJobId');
      return /^\d+$/.test(selected || '') ? selected : u.pathname.match(/^\/jobs\/view\/(?:[^/]*-)?(\d+)\/?$/)?.[1] || '';
    } catch { return ''; }
  }
  function linkedinIdentifierId(value) {
    if (value && typeof value === 'object') return linkedinIdentifierId(value.value ?? value['@id']);
    const text = String(value ?? '').trim();
    return linkedinUrlId(text) || text.match(/^urn:li:jobPosting:(\d+)$/)?.[1] || (/^\d+$/.test(text) ? text : '');
  }
  function linkedinSourceId(url) {
    const id = linkedinUrlId(url);
    if (id) return id;
    try {
      const u = new URL(url);
      return /(^|\.)linkedin\.com$/i.test(u.hostname) ? u.pathname.match(/^\/jobs-guest\/jobs\/api\/jobPosting\/(\d+)\/?$/)?.[1] || '' : '';
    } catch { return ''; }
  }
  function linkedinMicrodataMatches(node) {
    const id = linkedinSelectedId();
    const urlNode = node.querySelector('[itemprop~="url"]');
    const url = node.getAttribute('itemid') || urlNode?.getAttribute('content') || urlNode?.getAttribute('href') || T(urlNode);
    if (url) return linkedinUrlId(url) === id;
    const identifier = node.querySelector('[itemprop~="identifier"]');
    const value = fieldValue(identifier?.querySelector('[itemprop~="value"]')) || fieldValue(identifier);
    if (value) return linkedinIdentifierId(value) === id;
    const doc = node.ownerDocument;
    return recoveredLinkedInIds.get(doc) === id && doc.querySelectorAll('[itemtype*="schema.org/JobPosting" i]').length === 1;
  }
  function linkedinSelectedId() {
    const id = linkedinUrlId(location.href);
    if (id) return id;
    // Search/collection panes can change without updating the address bar.
    for (const a of document.querySelectorAll('.job-details-jobs-unified-top-card__job-title a[href], [data-testid="job-details-top-card"] [data-testid="job-title"] a[href], .jobs-search__job-details h1 a[href]')) {
      if (visible(a) && linkedinUrlId(a.href)) return linkedinUrlId(a.href);
    }
    return '';
  }
  function postingUrl() {
    const u = new URL(location.href);
    if (/indeed\./i.test(u.hostname) && (u.searchParams.get('vjk') || u.searchParams.get('jk'))) return `${u.origin}/viewjob?jk=${u.searchParams.get('vjk') || u.searchParams.get('jk')}`;
    if (/glassdoor\./i.test(u.hostname)) {
      const selected = document.querySelector('[id^="jd-job-title-"]')?.id.replace('jd-job-title-', '');
      const link = selected && document.getElementById('job-title-' + selected);
      if (link?.href) return link.href.split('#')[0];
      // Recommendation lists can virtualize away the selected card. The detail
      // header still carries the posting ID, so never save the generic search URL.
      if (/^\d+$/.test(selected || '')) return `${u.origin}/job-listing/j?jl=${selected}`;
    }
    if (isLinkedIn && linkedinSelectedId()) return `${u.origin}/jobs/view/${linkedinSelectedId()}/`;
    return u.href.split('#')[0];
  }
  function structuredJobPostings(scope) {
    const out = [];
    const visit = (x) => {
      if (!x || typeof x !== 'object') return;
      if (Array.isArray(x)) { x.forEach(visit); return; }
      if ([x['@type']].flat().includes('JobPosting')) out.push(x);
      for (const key of ['@graph', 'mainEntity', 'itemListElement', 'item']) visit(x[key]);
    };
    for (const sc of scope.querySelectorAll('script[type="application/ld+json"]')) {
      try { visit(JSON.parse(sc.textContent)); } catch { /* unrelated malformed data */ }
    }
    return out;
  }

  function jobPostings(scope = document) {
    const out = structuredJobPostings(scope);
    const here = postingUrl();
    const id = new URL(here).searchParams.get('jk') || new URL(here).searchParams.get('jl') || here.match(/\/jobs\/view\/(?:[^/]*-)?(\d+)/)?.[1];
    // Even a single structured posting may describe a recommendation.
    if (isLinkedIn && id) return out.filter(x => {
      if (x.url) return linkedinUrlId(x.url) === id;
      const identifier = x.identifier ?? x['@id'];
      if (identifier != null) return linkedinIdentifierId(identifier) === id;
      return out.length === 1 && recoveredLinkedInIds.get(scope) === id;
    });
    if (out.length <= 1) return out;
    return out.filter((x) => x.url && (x.url === here || (id && String(x.url).includes(id))));
  }

  // US states/territories plus common countries. Reference data answering one
  // question: does the text after the comma name a real region? That is what
  // separates a genuine "Austin, TX" from a fragment of the job description that
  // merely contains a comma. Unvalidated, the location regex below happily
  // reported "GitLab Runners, Azure" (lifted from a CI/CD tool list) as the job's
  // location, and TalentOS stored it as the city.
  const REGIONS = new Set(('al ak az ar ca co ct de fl ga hi id il in ia ks ky la me md ma mi mn ms mo mt ne nv nh ' +
    'nj nm ny nc nd oh ok or pa ri sc sd tn tx ut vt va wa wv wi wy dc pr vi gu ' +
    'alabama alaska arizona arkansas california colorado connecticut delaware florida georgia hawaii idaho ' +
    'illinois indiana iowa kansas kentucky louisiana maine maryland massachusetts michigan minnesota ' +
    'mississippi missouri montana nebraska nevada ohio oklahoma oregon pennsylvania tennessee texas utah ' +
    'vermont virginia washington wisconsin wyoming ' +
    'north|carolina north|dakota south|carolina south|dakota new|york new|jersey new|mexico ' +
    'new|hampshire west|virginia rhode|island district|of|columbia puerto|rico ' +
    'us usa canada uk india australia germany france ireland mexico netherlands spain poland brazil japan ' +
    'singapore philippines remote').split(' ').map((r) => r.replace(/\|/g, ' ')));

  const isRealRegion = (t) => REGIONS.has(String(t || '').toLowerCase().replace(/[^a-z ]/g, '').trim());

  // Every URL that identifies THIS posting, beyond the page we are standing on.
  //
  // This is the single highest-value thing the extension can report. Two
  // aggregators (LinkedIn and Indeed, say) assign one job two unrelated ids, so
  // nothing in their URLs can link them - but both usually link out to the SAME
  // employer requisition. Reporting that link lets TalentOS recognise them as one
  // posting with certainty, instead of inferring it from title/company text.
  function collectIdentityUrls() {
    const out = new Set();
    const here = location.hostname.replace(/^www\./, '');
    const add = (u) => {
      if (!u || typeof u !== 'string') return;
      try {
        const h = new URL(u, location.href);
        if (h.protocol.indexOf('http') === 0) out.add(h.href.split('#')[0]);
      } catch (e) { /* not a usable url */ }
    };

    for (const x of jobPostings()) {
      add(x.url); add(x.applyUrl);
      const target = x.potentialAction?.target;
      add(typeof target === 'string' ? target : target?.urlTemplate);
    }

    // Only accept an unambiguous external apply target; recommendations can
    // carry other jobs' apply links and must never become this job's identity.
    const applyTargets = new Set();
    const identityScope = isLinkedIn ? linkedinScope() : document;
    for (const a of (identityScope.querySelector('#job-details, #jobDescriptionText, [data-test="jobDetails"], main') || identityScope).querySelectorAll('a[href]')) {
      if (!visible(a) || (isLinkedIn && a.closest(LINKEDIN_UNRELATED))) continue;
      const label = ((a.innerText || '') + ' ' + (a.getAttribute('aria-label') || '')).trim();
      let host = '';
      try { host = new URL(a.href, location.href).hostname.replace(/^www\./, ''); } catch (e) { continue; }
      if (!host || host === here) continue;
      if (/\bapply\b/i.test(label) && !/other|similar|more jobs/i.test(label) && !a.closest('[data-test="similarJobs"], [class*="recommend" i]')) applyTargets.add(a.href);
    }
    if (applyTargets.size === 1) add([...applyTargets][0]);
    return Array.from(out);
  }

  function htmlToText(h) {
    const d = document.createElement('div');
    d.innerHTML = String(h || '');
    d.querySelectorAll('script,style').forEach((x) => x.remove());
    return (d.innerText || d.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
  }

  function report(status, percent, message, detail = '') {
    chrome.runtime.sendMessage({ action: 'captureProgress', status, percent, message, detail },
      () => void chrome.runtime.lastError);
  }

  // Async-render wait. NEVER busy-loop — it freezes the renderer (learned the hard way).
  async function waitFor(fn, { timeout = 10000, interval = 300 } = {}) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const v = fn();
      if (v) return v;
      await delay(interval);
    }
    return null;
  }

  // ───────── TIER 1: JSON-LD ─────────
  function fromJsonLd(scope = document) {
    for (const x of jobPostings(scope)) {
        const a = x.jobLocation?.address || x.jobLocation?.[0]?.address || {};
        const v = x.baseSalary?.value || {};
        return {
          method: 'jsonld',
          title: jobTitle(x.title),
          company: employer(x.hiringOrganization?.name),
          location: clean([a.addressLocality, a.addressRegion, a.addressCountry].filter(Boolean).join(', ')),
          jdText: htmlToText(x.description),
          postedAt: x.datePosted || null,
          employmentType: Array.isArray(x.employmentType) ? x.employmentType[0] : x.employmentType || null,
          salary: (v.minValue || v.maxValue)
            ? `${v.minValue ?? ''}${v.maxValue ? '-' + v.maxValue : ''} ${x.baseSalary?.currency || ''} ${v.unitText || ''}`.trim()
            : null,
          isRemote: /telecommute|remote/i.test(String(x.jobLocationType || '')),
        };
    }
    return null;
  }

  // ───────── TIER 1b: microdata ─────────
  function fromMicrodata() {
    const scope = isLinkedIn ? linkedinScope() : document;
    const md = [...scope.querySelectorAll('[itemtype*="schema.org/JobPosting" i]')].find(node => !isLinkedIn || linkedinMicrodataMatches(node));
    if (!md) return null;
    const ip = (n) => fieldValue(md.querySelector(`[itemprop~="${n}"]`));
    const jd = [...md.querySelectorAll('[itemprop~="description"]')].map(T).filter(Boolean).join('\n\n');
    if (!jobTitle(ip('title')) || jd.length < 150) return null;
    const organization = md.querySelector('[itemprop~="hiringOrganization"]');
    return { method: 'microdata', title: jobTitle(ip('title')), company: employer(fieldValue(organization?.querySelector('[itemprop~="name"]')) || fieldValue(organization)),
      location: ip('jobLocation'), jdText: jd,
      postedAt: md.querySelector('[itemprop="datePosted"]')?.getAttribute('content') || null,
      employmentType: ip('employmentType') || null, salary: ip('baseSalary') || null, isRemote: false };
  }

  // ───────── TIER 2: site adapters ─────────
  async function expandLinkedIn() {
    const description = descriptionNode(linkedinScope(), 1);
    if (!description) return;
    const scope = description.closest('.jobs-description, .show-more-less-html') || description.parentElement;
    if (!scope || scope === document.body || scope.matches('main')) return;
    const button = [...scope.querySelectorAll('button.jobs-description__footer-button, button[data-testid="expandable-text-button"], button.show-more-less-html__button--more, button[aria-controls]')]
      .find(b => visible(b) && !b.closest('a[href], form') && !b.hasAttribute('href') && !b.disabled &&
        b.getAttribute('aria-expanded') !== 'true' &&
        /(?:see|show)\s+more|^\s*[.…]+\s*$/i.test(T(b) || b.getAttribute('aria-label') || '') &&
        (!b.hasAttribute('aria-controls') || b.getAttribute('aria-controls').split(/\s+/).some(id => {
          const target = document.getElementById(id);
          return target && (target.contains(description) || description.contains(target));
        })));
    if (button) { button.click(); await delay(500); }
  }

  const LINKEDIN_UNRELATED = 'nav, aside, .feed-shared-update-v2, [data-testid="feed-update"], .job-card-container, [data-occludable-job-id], [data-testid="job-card"]';
  function linkedinScope(scope = document) {
    return [...scope.querySelectorAll('.jobs-search__job-details, .jobs-search__job-details--container, .jobs-details, [data-testid="job-details"]')].find(visible) || scope;
  }
  function descriptionNode(scope = document, minLength = 150) {
    const boundToPosting = e => {
      const posting = e.closest('[itemtype*="schema.org/JobPosting" i]');
      return !isLinkedIn || !posting || linkedinMicrodataMatches(posting);
    };
    for (const selector of ['#job-details', '.jobs-description__content', '.show-more-less-html__markup', '[data-sdui-component*="aboutTheJob"]', '#jobDescriptionText', '.simple-job-description-html', '.react-native-html-content', '[data-test="jobDescriptionContent"]', '[itemprop~="description"]', '[data-ui="job-description"]', '.job-sections']) {
      const node = [...scope.querySelectorAll(selector)].find(e => {
        if (T(e).length < minLength || (isLinkedIn && e.closest(LINKEDIN_UNRELATED))) return false;
        return boundToPosting(e);
      });
      if (node) return node;
    }
    return [...scope.querySelectorAll('[data-testid="expandable-text-box"]')]
      .filter(e => visible(e) && !e.closest(LINKEDIN_UNRELATED) && boundToPosting(e))
      .sort((a, b) => T(b).length - T(a).length)[0] || null;
  }
  function jobDescription(scope = document) {
    return T(descriptionNode(scope));
  }

  function linkedinTitleNode(scope) {
    const id = linkedinSelectedId();
    const valid = e => {
      const link = e.matches('a[href*="/jobs/view/"]') ? e : e.querySelector('a[href*="/jobs/view/"]');
      const posting = e.closest('[itemtype*="schema.org/JobPosting" i]');
      return visible(e) && !e.closest(`${LINKEDIN_UNRELATED}, ${NON_TITLE_REGION}`) && !!jobTitle(T(e)) &&
        (!posting || linkedinMicrodataMatches(posting)) &&
        (!link || linkedinUrlId(link.href) === id);
    };
    const titleFields = [...scope.querySelectorAll('.job-details-jobs-unified-top-card__job-title, [data-testid="job-title"], .top-card-layout__title')];
    const headings = 'h1, h2, [role="heading"]';
    for (const field of titleFields) {
      const heading = [...field.querySelectorAll(headings)].find(valid);
      if (heading) return heading;
      if (field.matches(headings) && valid(field)) return field;
    }
    const heading = [...scope.querySelectorAll('h1, [role="heading"][aria-level="1"]')].find(valid);
    if (heading) return heading;

    // Only a semantic title field may supply a non-heading title. Salary
    // chips and other actions can share the posting URL.
    return titleFields.find(field => !field.querySelector(headings) && valid(field)) || null;
  }

  const notPostingAction = 'aside, nav, footer, form, dialog, [role="complementary"], [role="dialog"], [inert], [aria-disabled="true"], [class*="recommend" i], .job-card-container, [data-occludable-job-id], [data-testid="job-card"]';
  const postingRegion = '[role="region"],section[aria-label],section[aria-labelledby]';
  const postingHeading = 'h1,h2,h3,h4,h5,h6,[role="heading"]';
  const controlLabel = element => clean(element.getAttribute('aria-label') || T(element));
  const nativeButton = element => element?.matches('button[type="button" i]:not([form]):not(:disabled):not([aria-disabled="true"])') &&
    !element.form && !/\bsubmit\b|\bsend application\b/i.test(T(element));

  function exactLinkedInApplyScope(posting) {
    const details = linkedinScope();
    const title = linkedinTitleNode(details);
    const titleLink = title?.closest('a[href*="/jobs/view/"]') ?? title?.querySelector('a[href*="/jobs/view/"]');
    const boundTitle = titleLink && linkedinUrlId(titleLink.href) === posting.id;
    const onPosting = linkedinUrlId(location.origin + location.pathname) === posting.id;
    const canonical = linkedinUrlId(document.querySelector('link[rel="canonical"]')?.href);
    const visibleLinkedTitles = [...details.querySelectorAll(
      '.job-details-jobs-unified-top-card__job-title a[href],a[data-testid="job-title"][href],[data-testid="job-title"] a[href]'
    )].filter(link => visible(link) && !link.closest(LINKEDIN_UNRELATED) && linkedinUrlId(link.href));
    if (visibleLinkedTitles.some(link => linkedinUrlId(link.href) !== posting.id)) return null;
    if ((titleLink && !boundTitle) || (!boundTitle && (!onPosting || (canonical && canonical !== posting.id)))) return null;
    const main = [...details.querySelectorAll('main,[role="main"]')].filter(visible);
    if (details.matches?.('main,[role="main"]')) main.push(details);
    const primary = main.length === 1
      ? [...main[0].querySelectorAll('[role="region"][aria-label="Primary content"],section[aria-label="Primary content"]')].filter(visible)
      : [];
    if (primary.length === 1 && (!title || main[0].contains(title))) return { element: primary[0], primary: true };
    const header = title?.closest('header,.job-details-jobs-unified-top-card,.job-details-jobs-unified-top-card__container--two-pane,.jobs-unified-top-card,.top-card-layout,[data-testid="job-details-top-card"]');
    return header && visible(header) ? { element: header, primary: false } : null;
  }

  function scopedPostingElements(scope, selector) {
    if (!scope) return [];
    const { element, primary } = scope;
    const eligible = node => visible(node) && !node.closest(notPostingAction) &&
      (!primary || node.closest(postingRegion) === element);
    const boundary = primary ? [...element.querySelectorAll(postingHeading)].find(eligible) : null;
    return [...element.querySelectorAll(selector)].filter(node => eligible(node) &&
      (!boundary || Boolean(node.compareDocumentPosition(boundary) & Node.DOCUMENT_POSITION_FOLLOWING)));
  }

  const offSiteApply = /^(?:apply (?:on|at|via) (?:the )?(?:company|employer)(?:['’]s)? (?:web)?site|responses managed off linkedin)[.!]?$/i;

  function observedApplyMode(url) {
    const posting = parseEasyApplyPosting(url);
    if (!posting || blockedCapturePage()) return 'unavailable';
    if (posting.platform === 'linkedin') {
      const scope = exactLinkedInApplyScope(posting);
      if (!scope) return 'unavailable';
      const controls = scopedPostingElements(scope, 'button,a[href],[role="button"]').filter(
        element => /^(?:easy apply|apply|sign in to apply)(?:\s|$)/i.test(controlLabel(element))
      );
      if (controls.some(element => /^sign in to apply$/i.test(controlLabel(element)))) return 'unavailable';
      if (controls.some(element => offSiteApply.test(controlLabel(element))) ||
          scopedPostingElements(scope, 'p,span,div').some(element => offSiteApply.test(T(element)))) return 'external';
      if (controls.length !== 1 || !nativeButton(controls[0])) return 'unknown';
      const entry = controlLabel(controls[0]);
      if (!scope.primary) return /^easy apply(?: (?:to|for) .{1,200})?$/i.test(entry) ? 'native' : 'unknown';
      const saveButtons = scopedPostingElements(scope, 'button').filter(element =>
        nativeButton(element) && /^(?:save|unsave) the job$/i.test(controlLabel(element)));
      return /^easy apply to this job$/i.test(entry) && saveButtons.length === 1 ? 'native' : 'unknown';
    }

    // A Quick Apply label on SimplyHired can still lead to an opaque redirect.
    if (posting.platform === 'simplyhired') return 'unknown';
    const current = parseEasyApplyPosting(location.href);
    const onPosting = current?.platform === posting.platform && current.id === posting.id;
    if (current && !onPosting) return 'unavailable';
    const indeed = posting.platform === 'indeed';
    const titleSelector = indeed
      ? '[data-testid="vj-job-title"],[data-testid="jobsearch-JobInfoHeader-title"],.jobsearch-JobInfoHeader-title'
      : '[id^="jd-job-title-"],[data-test="job-title"],[data-test="jobTitle"]';
    const titles = [...document.querySelectorAll(titleSelector)].filter(element => visible(element) && !element.closest(notPostingAction));
    if (titles.length !== 1) return 'unavailable';
    const [title] = titles;
    if (!indeed && title.id.startsWith('jd-job-title-') && title.id !== 'jd-job-title-' + posting.id) return 'unavailable';
    if (!onPosting && (indeed || title.id !== 'jd-job-title-' + posting.id)) return 'unavailable';
    const header = title.closest(indeed
      ? '[data-testid="desktop-job-header"],.jobsearch-JobInfoHeader,[data-testid="viewjob-main-content"],.jobsearch-RightPane'
      : '[class*="JobDetails_jobDetailsHeader"],[data-test="jobDetails"],[data-test="job-details"]');
    if (!header) return 'unavailable';
    const scope = { element: header, primary: false };
    const controls = scopedPostingElements(scope, 'button,a[href],[role="button"]').filter(element =>
      /^(?:apply|apply now|easy apply|quick apply|apply with indeed|sign in to apply)$/i.test(controlLabel(element)) ||
      offSiteApply.test(controlLabel(element)));
    if (controls.some(element => offSiteApply.test(controlLabel(element)))) return 'external';
    if (controls.length !== 1) return 'unknown';
    const [entry] = controls;
    const label = controlLabel(entry);
    if (/^sign in to apply$/i.test(label)) return 'unavailable';
    if (!indeed) return nativeButton(entry) && /^easy apply$/i.test(label) ? 'native' : 'unknown';
    if (entry.matches('a[href]:not([aria-disabled="true"])') && /^apply with indeed$/i.test(label)) {
      try {
        const target = new URL(entry.href);
        if (target.origin === 'https://smartapply.indeed.com' && !target.username && !target.password) return 'native';
      } catch { return 'unknown'; }
    }
    return nativeButton(entry) && /^apply now$/i.test(label) &&
      scopedPostingElements(scope, 'p,span,div').some(element => /^easily apply$/i.test(T(element))) ? 'native' : 'unknown';
  }

  function sourcePlatformHint(url) {
    try {
      const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
      if (/(^|\.)linkedin\.com$/.test(host)) return 'linkedin';
      if (/(^|\.)indeed\./.test(host)) return 'indeed';
      if (/(^|\.)glassdoor\./.test(host)) return 'glassdoor';
      if (host === 'jobs.lever.co') return 'lever';
      if (host === 'jobs.ashbyhq.com') return 'ashby';
      if (/(^|\.)greenhouse\.io$/.test(host)) return 'greenhouse';
      if (/(^|\.)myworkdayjobs\.com$/.test(host)) return 'workday';
      if (/(^|\.)smartrecruiters\.com$/.test(host)) return 'smartrecruiters';
      if (/(^|\.)workable\.com$/.test(host)) return 'workable';
    } catch { /* unresolved source */ }
    return null;
  }

  function linkedApplyTarget(url) {
    const posting = parseEasyApplyPosting(url);
    if (!posting) return null;
    let scope;
    if (posting.platform === 'linkedin') scope = exactLinkedInApplyScope(posting);
    else {
      const indeed = posting.platform === 'indeed';
      const selector = indeed ? '[data-testid="vj-job-title"],[data-testid="jobsearch-JobInfoHeader-title"],.jobsearch-JobInfoHeader-title'
        : '[id^="jd-job-title-"],[data-test="job-title"],[data-test="jobTitle"]';
      const titles = [...document.querySelectorAll(selector)].filter(element => visible(element) && !element.closest(notPostingAction));
      if (titles.length !== 1) return null;
      const header = titles[0].closest(indeed
        ? '[data-testid="desktop-job-header"],.jobsearch-JobInfoHeader,[data-testid="viewjob-main-content"],.jobsearch-RightPane'
        : '[class*="JobDetails_jobDetailsHeader"],[data-test="jobDetails"],[data-test="job-details"]');
      if (header) scope = { element: header, primary: false };
    }
    if (!scope) return null;
    const anchors = scopedPostingElements(scope, 'a[href]').filter(element =>
      /^(?:apply|apply now|easy apply|quick apply|apply with indeed|apply (?:on|at|via) (?:the )?(?:company|employer)(?:['’]s)? (?:web)?site)$/i.test(controlLabel(element)));
    if (anchors.length !== 1) return null;
    const href = safeRouteHttpsUrl(anchors[0].href, url)?.href ?? null;
    if (!href) return null;
    const unwrapped = unwrapLinkedInSafetyRedirect(href, url);
    return { href: unwrapped || href, safetyRedirect: Boolean(unwrapped) };
  }

  function inspectApplyRoute(url) {
    const postingUrlValue = postingUrl();
    if (postingUrlValue !== url) return makeRouteObservation({
      postingUrl: url, routeKind: 'unknown', observationMethod: 'extension_unknown', reasonCode: 'posting_selection_unverified' });
    const hostKey = sourcePlatformHint(url);
    const closed = unavailablePageTitle.test(document.title.trim()) ||
      /sorry (?:this|the) job is no longer available|this job (?:has expired|is no longer available)|this position (?:has been filled|is no longer available)|no longer accepting applications/i.test(T(document.body).slice(0, 4000));
    if (closed) return makeRouteObservation({ postingUrl: url, routeKind: 'closed', observationMethod: 'explicit_closed_posting', reasonCode: 'posting_closed' });
    if (blockedCapturePage()) return makeRouteObservation({ postingUrl: url, routeKind: 'unknown', observationMethod: 'route_unresolved', reasonCode: 'sign_in_or_verification_gate' });
    if (pageKind() === 'search' && !hasOpenJob()) return makeRouteObservation({
      postingUrl: url, routeKind: 'unknown', observationMethod: 'route_unresolved', reasonCode: 'search_card_only' });
    const mode = observedApplyMode(url);
    if (mode === 'native') return makeRouteObservation({
      postingUrl: url, routeKind: 'board_native', observationMethod: 'unique_job_bound_native_control' });
    if (mode === 'external') {
      const candidate = linkedApplyTarget(url);
      let trustedDestination = false;
      if (candidate) {
        try { trustedDestination = /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|myworkdayjobs\.com|smartrecruiters\.com|workable\.com)$/i.test(new URL(candidate.href).hostname); } catch { /* unresolved hint */ }
      }
      return makeRouteObservation({ postingUrl: url, routeKind: 'external', destinationUrl: candidate?.href,
        observationMethod: trustedDestination ? (candidate?.safetyRedirect ? 'linkedin_safety_redirect_unique' : 'unique_job_bound_apply_control') : 'route_unresolved',
        reasonCode: candidate ? 'external_apply_link_hint' : 'external_apply_marker' });
    }
    if (hostKey && ['lever', 'ashby', 'greenhouse', 'workday', 'smartrecruiters', 'workable'].includes(hostKey)) return makeRouteObservation({
      postingUrl: url, routeKind: 'direct_site', destinationUrl: url, observationMethod: 'direct_source_posting_unverified', reasonCode: 'ats_source_page_unverified' });
    return makeRouteObservation({ postingUrl: url, routeKind: 'unknown', observationMethod: 'route_unresolved', reasonCode: mode === 'unavailable' ? 'apply_control_unavailable' : 'apply_control_unverified' });
  }

  function companyFromDescription(text) {
    const match = String(text || '').match(/(?:^|\n)\s*(?:company description|about (?:the )?company)\s*:?\s+([^\n.!?]{2,140}?)\s+(?:is|provides|specializes|offers|delivers|was founded)\b/i);
    return match && !/^(we|our company|the company|this company)$/i.test(match[1]) ? employer(match[1]) : '';
  }

  function linkedinInfo(scope = document, description = '') {
    const metadataScope = scope;
    scope = linkedinScope(scope);
    const titleNode = linkedinTitleNode(scope);
    const header = titleNode?.closest('.job-details-jobs-unified-top-card, .top-card-layout, [data-testid="job-details-top-card"]')
      || titleNode?.parentElement || scope;
    // Search/collection titles can describe a previous selection. Page-level
    // title metadata is usable only on the matching detail page or recovery.
    const id = linkedinSelectedId();
    const canonicalId = linkedinUrlId(metadataScope.querySelector('link[rel="canonical"]')?.href);
    const metadataBound = recoveredLinkedInIds.get(metadataScope) === id ||
      (linkedinSourceId(location.origin + location.pathname) === id && (!canonicalId || canonicalId === id));
    const rawTitles = metadataBound
      ? [metadataScope.title, meta('og:title', metadataScope), meta('twitter:title', metadataScope)].filter(Boolean).map(clean)
      : [];
    const hiring = rawTitles.map(t => t.split('|')[0].match(/^(.+?)\s+hiring\s+(.+)$/i)).find(Boolean);
    const atTitle = rawTitles.map(t => t.split('|')[0].match(/^(.+)\s+at\s+(.+?)(?:\s+[\u2013\u2014]\s+.+|\s+in\s+[^|]+)?$/i)).find(Boolean);
    const branded = rawTitles.map(t => t.match(/^(.+?)\s*\|\s*(?:(.+?)\s*\|\s*)?LinkedIn(?: Jobs)?$/i)).find(Boolean);
    const metadataTitle = jobTitle(hiring?.[2].replace(/\s+in\s+[^|]+$/i, '')) || jobTitle(atTitle?.[1]) || jobTitle(branded?.[1]);
    let company = '';
    for (const selector of ['.job-details-jobs-unified-top-card__company-name a', '.job-details-jobs-unified-top-card__company-name', '.topcard__org-name-link', '[data-testid="company-name"]', '[data-testid="companyName"]', '[data-testid="company-name-link"]']) {
      company = employer(firstText(scope, [selector]));
      if (company) break;
    }
    // SDUI uses accessible company labels as well as ordinary company links.
    if (!company) {
      const aria = [...header.querySelectorAll('[aria-label]'), ...scope.querySelectorAll('[aria-label^="Company,"]')].filter(visible)
        .map(e => e.getAttribute('aria-label')).find(t => /^Company\s*[:,]/i.test(t || ''));
      company = employer((aria || '').replace(/^Company\s*[:,]\s*/i, '').replace(/\.$/, ''));
    }
    if (!company) {
      const names = [...header.querySelectorAll('a[href*="/company/"]')]
        .filter(a => !a.closest('aside, nav, [class*="recommend" i], [class*="similar-jobs" i]'))
        .map(a => employer(T(a))).filter(t => t && t.length <= 140 && !/^(follow|view|see who|show all)\b/i.test(t));
      const unique = [...new Set(names)];
      if (unique.length === 1) company = unique[0];
    }
    company = company || employer(hiring?.[1]) || employer(atTitle?.[2]) || employer(branded?.[2]);
    if (!company) {
      const logo = [...header.querySelectorAll('img[alt]')].map(e => e.alt.match(/^(.+?)\s+logo$/i)).find(Boolean);
      company = employer(logo?.[1]);
    }
    company = company || companyFromDescription(description);
    const primary = firstText(scope, ['.job-details-jobs-unified-top-card__primary-description-container', '.topcard__flavor--bullet', '[data-testid="job-location"]']);
    const lines = T(header).split('\n').map(clean);
    const locationLine = lines.find(t => t.includes(',') && !t.includes(company) && /·|remote|hybrid|on-site|, [A-Z][A-Za-z ]+$/.test(t)) || '';
    return { method: 'adapter:linkedin', title: jobTitle(T(titleNode)) || metadataTitle,
      company, location: clean((primary || locationLine).split('·')[0]), jdText: description,
      postedAt: header.querySelector('time[datetime]')?.getAttribute('datetime') || null,
      employmentType: /full[- ]time/i.test(T(header) + ' ' + description) ? 'FULL_TIME' : null,
      salary: null, isRemote: /\bremote\b/i.test(primary || locationLine) };
  }

  async function linkedin() {
    await waitFor(() => descriptionNode(linkedinScope(), 1) && linkedinTitleNode(linkedinScope()), { timeout: 6000 });
    const headerLinks = [...linkedinScope().querySelectorAll('.job-details-jobs-unified-top-card__job-title a[href], [data-testid="job-title"] a[href]')].filter(visible);
    if (headerLinks.length && !headerLinks.some(a => linkedinUrlId(a.href) === linkedinSelectedId())) {
      throw new Error('The selected LinkedIn job details are still loading. Wait for the selected job and capture again.');
    }
    await expandLinkedIn();
    let result = linkedinInfo(document, jobDescription(linkedinScope()));
    if (!result.company) {
      await waitFor(() => {
        result = linkedinInfo(document, jobDescription(linkedinScope()));
        return result.company;
      }, { timeout: 2000, interval: 250 });
    }
    return result;
  }

  function mergeMissing(target, source) {
    if (!source) return target;
    if (!target) return source;
    for (const key of ['title', 'company', 'location', 'postedAt', 'employmentType', 'salary']) {
      if (!target[key] && source[key]) target[key] = source[key];
    }
    if ((target.jdText || '').trim().length < 200 && (source.jdText || '').length > (target.jdText || '').length) target.jdText = source.jdText;
    return target;
  }

  async function recoverMissingFields(result) {
    const incomplete = r => !r?.title || !r?.company || (r.jdText || '').trim().length < 150;
    if (!incomplete(result)) return result;
    if (isLinkedIn) {
      result = mergeMissing(result, linkedinInfo(document, jobDescription(linkedinScope())));
    } else if (!result?.title) {
      // Other boards also hydrate headings after the rest of the posting.
      const title = await waitFor(() => genericTitle(document).title, { timeout: 1200, interval: 150 });
      if (title) result = mergeMissing(result, { method: 'generic', title });
    }
    if (!incomplete(result)) return result;
    const id = new URL(postingUrl()).pathname.match(/\/jobs\/view\/(?:[^/]*-)?(\d+)/)?.[1];
    const urls = isLinkedIn && id ? [`${location.origin}/jobs-guest/jobs/api/jobPosting/${id}`, postingUrl()] : [postingUrl()];
    for (const url of urls) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const response = await fetch(url, { credentials: url.includes('/jobs-guest/') ? 'omit' : 'same-origin', signal: controller.signal });
        if (!response.ok) continue;
        if (isLinkedIn && linkedinSourceId(response.url) !== id) continue;
        const html = await response.text();
        if (html.length > 4000000) continue;
        const doc = new DOMParser().parseFromString(html, 'text/html');
        if (unavailablePageTitle.test(doc.title.trim()) || /^(just a moment|access denied|verify.*human|security check|sign in|log in)/i.test(doc.title.trim())) continue;
        if (isLinkedIn) recoveredLinkedInIds.set(doc, id);
        let recovered = fromJsonLd(doc);
        const jd = jobDescription(doc);
        if (isLinkedIn) recovered = mergeMissing(recovered, linkedinInfo(doc, jd));
        else if (/(^|\.)indeed\.[a-z.]+$/i.test(location.hostname)) recovered = mergeMissing(recovered, indeedInfo(doc));
        else if (/(^|\.)glassdoor\.[a-z.]+$/i.test(location.hostname)) recovered = mergeMissing(recovered, glassdoorInfo(doc));
        else recovered = mergeMissing(recovered, {
          method: 'static:posting', title: firstTitle(doc, ['[data-test="job-title"]', '[data-testid="jobsearch-JobInfoHeader-title"]', '.jobsearch-JobInfoHeader-title']) || genericTitle(doc).title,
          company: employer(firstText(doc, ['[data-testid="inlineHeader-companyName"] a', '[data-testid="inlineHeader-companyName"]', '[data-testid="company-name"]', '[data-test="employerName"]', '[itemprop="hiringOrganization"] [itemprop="name"]'])) || companyFromDescription(jd),
          location: firstText(doc, ['[data-test="location"]', '[data-testid="job-location"]', '[data-testid="text-location"]']), jdText: jd,
        });
        result = mergeMissing(result, recovered);
        if (!incomplete(result)) break;
      } catch { /* Keep the visible-page result when public recovery is unavailable. */ }
      finally { clearTimeout(timeout); }
    }
    return result;
  }

  function indeedInfo(scope = document) {
    const title = [...scope.querySelectorAll('[data-testid="vj-job-title"], [data-testid="jobsearch-JobInfoHeader-title"], .jobsearch-JobInfoHeader-title')].find(e => jobTitle(T(e)));
    const pane = title?.closest('[data-testid="viewjob-main-content"], .jobsearch-RightPane, #jobsearch-ViewjobPaneWrapper, .jobsearch-ViewJobLayout-jobDisplay') || scope;
    const header = title?.closest('[data-testid="desktop-job-header"], .jobsearch-JobInfoHeader') || pane;
    const metadata = header.querySelector('[data-testid="company-info-metadata"]');
    let company = '';
    // Indeed also renders non-linked employers as vj-company-name (confirmed
    // on a live posting). Read that explicit field before profile-link variants.
    // Keep the search inside this job's header, never navigation/recommendations.
    for (const selector of ['[data-testid="vj-company-name"]', '[data-testid="company-info-metadata"] a[href*="/cmp/"]', '[data-testid="inlineHeader-companyName"] a', '[data-testid="inlineHeader-companyName"]', '[data-testid="company-name"]', '.jobsearch-InlineCompanyRating-companyHeader a', '.jobsearch-InlineCompanyRating-companyHeader']) {
      const link = header.querySelector(selector);
      const text = T(link) || link?.getAttribute('aria-label') || '';
      company = employer(text.replace(/\s*\(opens in a new tab\)\s*$/i, ''));
      if (company) break;
    }
    if (!company && header !== scope) {
      const candidates = [...header.querySelectorAll('a[href*="/cmp/"]')]
        .filter(a => !a.closest('nav, footer, aside, [class*="recommend" i]'))
        .map(a => employer(T(a))).filter(Boolean);
      const unique = [...new Set(candidates)];
      if (unique.length === 1) company = unique[0];
    }
    let locationText = firstText(header, ['[data-testid="job-location"]', '[data-testid="inlineHeader-companyLocation"]', '[data-testid="text-location"]', '#jobLocationText']);
    if (!locationText && metadata) {
      // Location is an unlabelled sibling of the company link in the new layout.
      // Accept a complete city/region value, never arbitrary description prose.
      const nodes = [...metadata.querySelectorAll('[dir="ltr"]')].filter(e => !e.closest('a, [data-testid="vj-company-name"]') && !e.querySelector('a, [data-testid="vj-company-name"]'));
      locationText = nodes.map(e => clean(T(e))).find(text => {
        if (/^remote$/i.test(text)) return true;
        const match = text.match(/^([\p{L}.' -]{2,80}),\s*([\p{L}. ]{2,60}?)(?:\s+\d{5}(?:-\d{4})?)?(?:\s+\([^()\n]{1,80}\))?$/u);
        return match && isRealRegion(match[2]);
      }) || '';
    }
    const details = T(pane.querySelector('[data-testid="jobDetailsSection"], #jobDetailsSection'));
    const headerDetails = T(header) + '\n' + details;
    const pay = headerDetails.match(/(?:\b(?:from|up to|starting at)\s+)?\$[\d,]+(?:\.\d{1,2})?(?:\s*[-–—]\s*\$?[\d,]+(?:\.\d{1,2})?)?\s*(?:an?|per|\/)?\s*(?:year|hour|month|week|day|hr|yr)?/i);
    return { method: 'adapter:indeed', title: jobTitle(T(title)) || firstTitle(header, ['h1']), company,
      location: locationText, jdText: jobDescription(pane),
      externalId: new URL(postingUrl()).searchParams.get('jk') || null,
      postedAt: null, salary: pay ? clean(pay[0]) : null,
      employmentType: /full[- ]time/i.test(headerDetails) ? 'FULL_TIME' : /part[- ]time/i.test(headerDetails) ? 'PART_TIME' : null,
      isRemote: /\bremote\b/i.test(locationText) };
  }

  async function indeed() {
    await waitFor(() => document.querySelector('[data-testid="vj-job-title"], [data-testid="jobsearch-JobInfoHeader-title"], .jobsearch-JobInfoHeader-title'));
    let result = indeedInfo();
    if (!result.company || result.jdText.length < 150) {
      await waitFor(() => {
        result = indeedInfo();
        return result.company && result.jdText.length >= 150;
      }, { timeout: 2500, interval: 250 });
    }
    return result;
  }

  function glassdoorInfo(scope = document) {
    const description = scope.querySelector('[data-test="jobDescriptionContent"], [data-test="jobDescription"], [class*="JobDetails_jobDescription__"]');
    const selectedTitle = scope.querySelector('[id^="jd-job-title-"]');
    // A JobDetails_jobDetailsHeader is only a header, not the full job pane.
    // Use the smallest shared ancestor of the selected title and description.
    let pane = selectedTitle;
    while (pane && description && !pane.contains(description)) pane = pane.parentElement;
    if (!description || !pane) pane = scope.querySelector('[data-test="jobDetails"], [data-test="job-details"]') || scope;
    return { method: 'adapter:glassdoor',
      title: jobTitle(T(selectedTitle)) || firstTitle(pane, ['[data-test="job-title"]', '[data-test="jobTitle"]', 'h1']),
      company: employer(firstText(pane, ['[class*="EmployerProfile_employerNameHeading"]', '[data-test="employerName"]', '[data-test="employer-name"]', '[class*="EmployerProfile_compactEmployerName"]'])),
      location: firstText(pane, ['[data-test="location"]', '[data-test="location-name"]', '[data-test="job-location"]', '[class*="JobDetails_location"]']),
      jdText: T(description),
      externalId: selectedTitle?.id.replace('jd-job-title-', '') || null,
      postedAt: null, salary: firstText(pane, ['[id^="jd-salary-"]', '[data-test="detailSalary"]', '[data-test="salary-estimate"]']) || null,
      employmentType: null, isRemote: false };
  }

  async function glassdoor() {
    await waitFor(() => document.querySelector('[data-test="jobDescriptionContent"], [data-test="jobDescription"], [class*="JobDetails_jobDescription__"]'), { timeout: 6000 });
    return glassdoorInfo();
  }

  // ATS shells may initially contain only cookie consent. Poll explicit job
  // fields/structured data, not every DOM block, and stop after six seconds.
  async function hydratedAts() {
    let result;
    await waitFor(() => {
      const organization = document.querySelector('[itemprop~="hiringOrganization"]');
      const sections = [...document.querySelectorAll('[data-ui="job-description"], [data-ui="job-requirements"], [data-ui="job-benefits"]')];
      const dom = {
        method: 'adapter:ats',
        title: firstTitle(document, ['[data-ui="job-title"]', '[itemprop~="title"]', '.job-title', 'h1']),
        company: employer(fieldValue(organization?.querySelector('[itemprop~="name"]')) || fieldValue(organization) || firstText(document, ['[data-ui="company-name"]'])),
        jdText: sections.length ? sections.map(T).filter(Boolean).join('\n\n') : jobDescription(),
        location: firstText(document, ['[data-ui="job-location"]', '[itemprop~="jobLocation"]']),
      };
      result = mergeMissing(mergeMissing(fromJsonLd(), fromMicrodata()), dom);
      return result?.title && result?.company && (result.jdText || '').trim().length >= 200;
    }, { timeout: 6000, interval: 250 });
    return mergeMissing(result, generic());
  }

  const ADAPTERS = [
    { m: (u) => isLinkedIn && /^\/jobs\//.test(new URL(u).pathname), f: linkedin },
    { m: (u) => /indeed\.[a-z.]+\/(viewjob|jobs|job)/.test(u), f: indeed },
    { m: (u) => /glassdoor\.[a-z.]+\//.test(u), f: glassdoor },
    { m: (u) => /(^|\.)(smartrecruiters|workable)\.com$/i.test(new URL(u).hostname), f: hydratedAts },
  ];

  // ───────── TIER 3: generic brute force (LIVE-TESTED on Greenhouse + WWR) ─────────
  function genericTitle(scope) {
    const heading = firstTitle(scope, ['[data-ui="job-title"]', '[data-testid="job-title"]', '[data-test="job-title"]', '[itemprop~="title"]', '.job-title', 'h1', '[role="heading"][aria-level="1"]']);
    if (heading) return { title: heading, signal: 'h1' };
    // A company/site suffix cannot turn an action or salary into a role title.
    const metadataTitle = value => {
      const title = jobTitle(value.split('|')[0]);
      return title && jobTitle(title.split(/\s+[-\u2013\u2014]\s+/)[0]) ? title : '';
    };
    const ogTitle = metadataTitle(meta('og:title', scope));
    return ogTitle ? { title: ogTitle, signal: 'og:title' } : { title: metadataTitle(scope.title) };
  }

  function generic() {
    const { title, signal } = genericTitle(document);
    const docParts = document.title.split(/\s*\|\s*|\s+[-\u2013\u2014]\s+/).map(clean).filter(Boolean);
    const site = clean(meta('og:site_name'));
    const signals = signal ? [signal] : [];

    // company: LD Organization → "…at Company" → og:site_name → last title part
    let company = '';
    for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
      let p; try { p = JSON.parse(s.textContent); } catch { continue; }
      const arr = Array.isArray(p) ? p : (Array.isArray(p['@graph']) ? p['@graph'] : [p]);
      // A JobPosting's hiringOrganization IS the employer by definition, so
      // prefer it over a standalone Organization node and over any page-level
      // fallback. Reaching og:site_name means we report the SITE as the
      // employer, which is how "Indeed.com" ended up stored as a company.
      const posting = arr.find((x) => x?.['@type'] === 'JobPosting' && x?.hiringOrganization?.name);
      if (posting) { company = clean(posting.hiringOrganization.name); signals.push('ld:hiringOrganization'); break; }
      const org = arr.find((x) => x?.['@type'] === 'Organization');
      if (!isJobBoard && org?.name) { company = clean(org.name); signals.push('ld:Organization'); break; }
    }
    if (!company) { const m = document.title.match(/\bat\s+([^|\-–—]{2,60})/i); if (m) { company = clean(m[1]); signals.push('title:at'); } }
    if (!company && site && !isJobBoard) { company = site; }
    if (!company && !isJobBoard && docParts.length >= 2) { company = docParts[docParts.length - 1]; }

    // JD block scoring
    const KW = /responsibilit|qualificat|requirement|experience|benefit|about the (job|role)|what you|we are looking|skills|salary|compensation|apply/i;
    let best = null, bestScore = 0;
    document.querySelectorAll('div,section,article,main,td').forEach((e) => {
      const t = T(e), len = t.length;
      if (len < 400 || len > 60000) return;
      const linkLen = [...e.querySelectorAll('a')].reduce((s, a) => s + T(a).length, 0);
      const linkRatio = linkLen / Math.max(1, len);
      if (linkRatio > 0.4) return;                       // nav/list, not prose
      const kw = (t.match(KW) || []).length;
      let sc = Math.log(len) * 10 + kw * 25 - e.querySelectorAll('div,section').length * 0.4 - linkRatio * 60;
      if (e.tagName === 'ARTICLE' || e.tagName === 'MAIN') sc += 15;
      if (/job|description|posting|content|detail/i.test(String(e.className) + e.id)) sc += 20;
      if (sc > bestScore) { bestScore = sc; best = e; }
    });
    const jdText = T(best);
    if (jdText) signals.push('heuristic:block');

    const scope = (jdText || document.body.innerText).slice(0, 4000);
    // Only accept "City, Region" when Region really names a region.
    let loc = null;
    const LOC_RE = /\b([A-Z][A-Za-z.'\-]+(?: [A-Z][A-Za-z.'\-]+){0,3}),\s*([A-Z]{2}\b|[A-Z][a-z]+(?: [A-Z][a-z]+)?)/g;
    for (const m of scope.matchAll(LOC_RE)) {
      if (isRealRegion(m[2])) { loc = m; break; }
    }
    const remote = /\bremote\b|\bwork from home\b|\btelecommute\b/i.test(scope);
    const sal = scope.match(/(?:\$|USD\s?)[\d,]+(?:\.\d+)?\s*(?:-|–|to)\s*(?:\$|USD\s?)?[\d,]+(?:\.\d+)?(?:\s*(?:per|a|\/)\s*(?:year|yr|hour|hr|month))?/i)
             || scope.match(/(?:\$|USD\s?)[\d,]{4,}(?:\s*(?:per|a|\/)\s*(?:year|yr|hour|hr))?/i);

    return { method: 'generic', title: jobTitle(title), company: employer(company),
      location: loc ? clean(loc[1] + ', ' + loc[2]) : (remote ? 'Remote' : ''), jdText,
      postedAt: null, employmentType: /full[- ]time/i.test(scope) ? 'FULL_TIME' : null,
      salary: sal ? clean(sal[0]) : null, isRemote: remote, signals };
  }

  // ───────── confidence ─────────
  function score(r) {
    if (!r) return 0;
    let b = r.method === 'jsonld' ? 92 : r.method === 'microdata' ? 85 : r.method.startsWith('adapter') ? 72 : 34;
    if (!jobTitle(r.title)) b -= 30;
    if (!r.company) b -= 15;
    if ((r.jdText || '').length < 200) b -= 35;
    if (!r.location) b -= 5;
    if ((r.jdText || '').length > 1500) b += 5;
    return Math.max(0, Math.min(100, b));
  }

  // ───────── MODE B: search-page cards ─────────
  // Outermost filtering is MANDATORY — without it Indeed matched 968 nested
  // elements and produced duplicate cards.
  function detectCards() {
    const SELS = ['[data-jk]', '[data-occludable-job-id]', '.job_seen_beacon', '.job-card-container',
      '[data-testid="job-card"]', 'tr.job-post', 'li.feature', '.posting', '[data-test="jobListing"]', '[data-test="job-card"]',
      '[class*="job_result" i]', '[class*="job-card" i]', '[class*="jobCard" i]', 'article'];
    const outermost = (els) => els.filter((e) => !els.some((o) => o !== e && o.contains(e)));
    for (const sel of SELS) {
      let els; try { els = [...document.querySelectorAll(sel)]; } catch { continue; }
      if (els.length < 3) continue;
      els = outermost(els).filter((e) => e.querySelector('a[href]') || e.matches('a[href]'));
      if (els.length < 3 || els.length > 200) continue;
      const lens = els.map((e) => T(e).length).filter((l) => l > 20);
      if (lens.length < 3) continue;
      if (lens.reduce((a, b) => a + b, 0) / lens.length < 40) continue;
      return { sel, els };
    }
    return null;
  }

  function extractCards() {
    const found = detectCards();
    if (!found) return [];
    const host = location.hostname;
    return found.els.map((el) => {
      const a = el.querySelector('a[href*="/jobs/view/"], a[href*="/viewjob"], a[href*="/job-listing/"], a[href]') || (el.matches('a[href]') ? el : null);
      const lines = [...new Set(T(el).split('\n').map((l) => l.trim()).filter(Boolean))];
      const id = el.getAttribute('data-jk') || el.getAttribute('data-occludable-job-id') || null;
      let url = a?.href || null;
      if (/linkedin\.com/.test(host) && id) url = `https://www.linkedin.com/jobs/view/${id}`;
      if (/indeed\.com/.test(host) && id) url = `https://${host}/viewjob?jk=${id}`;
      const company = employer(T(el.querySelector('[data-testid="company-name"],[data-testid="companyName"],[data-test="employerName"],.artdeco-entity-lockup__subtitle,[class*="companyName" i]')) || lines[1] || '');
      let loc = clean(T(el.querySelector('[data-testid="text-location"],.job-card-container__metadata-wrapper,[class*="location" i]')) || lines[2] || '');
      if (company && loc.startsWith(company)) loc = clean(loc.slice(company.length)); // strip company prefix
      return {
        title: firstTitle(el, ['.job-card-list__title--link', 'a.job-card-container__link', 'h2 a span[title]', 'h2', 'h3', '[class*="title" i]']) || jobTitle(lines[0]),
        company, location: loc, externalId: id, applyUrl: url,
        jdText: '', method: 'card', confidence: 35, needsRecovery: true,
        sourceSite: host.replace(/^www\./, ''),
      };
    }).filter((c) => c.applyUrl && (c.title || (isLinkedIn && linkedinUrlId(c.applyUrl)) || (/(^|\.)indeed\.[a-z.]+$/i.test(host) && new URL(c.applyUrl).searchParams.has('jk'))));
  }

  // ───────── orchestration ─────────
  function blockedCapturePage() {
    if (/^(just a moment|access denied|verify (?:you are|you're) human|security check|sign in|sign up|log in|join linkedin)/i.test(document.title.trim()) || /\/(authwall|signin|login)(?:\/|$)/i.test(location.pathname)) {
      return 'This site is showing a sign-in or verification page. Complete it in the open tab, then capture the fully loaded posting again.';
    }
    if (unavailablePageTitle.test(document.title.trim())) {
      return 'This job link opens an unavailable page. Open the original posting to capture it.';
    }
    if (/sorry (?:this|the) job is no longer available|this job (?:has expired|is no longer available)|this position (?:has been filled|is no longer available)|no longer accepting applications/i.test(T(document.body).slice(0, 4000))) {
      return 'The source page says this posting is no longer accepting applications. Open a current posting to capture it.';
    }
    return '';
  }

  async function captureOne() {
    report('running', 15, 'Reading page');
    const blocked = blockedCapturePage();
    if (blocked) throw new Error(blocked);
    if (isLinkedIn) {
      if (!/^\/jobs\//.test(location.pathname)) throw new Error('Open the LinkedIn job posting before capturing. Social posts cannot be captured as jobs.');
      await waitFor(() => linkedinSelectedId(), { timeout: 6000, interval: 250 });
      if (!linkedinSelectedId()) throw new Error('Select a LinkedIn job and wait for its details to load before capturing.');
    }
    const selectedUrl = postingUrl();
    let r = fromJsonLd() || fromMicrodata();
    const postedAt = r?.postedAt;
    if (r) r.company = employer(r.company);
    if (!r || !r.company || !r.title || (r.jdText || '').length < 200) {
      const a = ADAPTERS.find((x) => x.m(location.href));
      if (a) { report('running', 45, 'Running site adapter'); const r2 = await a.f(); if (r2) { r2.company = employer(r2.company); if (score(r2) > score(r)) r = r2; else if (r) { for (const key of ['title', 'company', 'location', 'jdText']) if (!r[key] && r2[key]) r[key] = r2[key]; } } }
    }
    if (!isLinkedIn && (!r || !r.title || score(r) < 45)) { report('running', 70, 'Generic extraction'); const r3 = generic(); if (score(r3) > score(r)) r = r3; else r = mergeMissing(r, r3); }
    r = await recoverMissingFields(r);
    if (!r) throw new Error('Nothing extractable on this page.');
    if (postingUrl() !== selectedUrl) throw new Error('The selected job changed during capture. Capture the open job again.');
    if (!r.postedAt && postedAt) r.postedAt = postedAt;
    r.title = jobTitle(r.title);
    r.company = employer(r.company);
    const confidence = score(r);
    const routeObservation = inspectApplyRoute(selectedUrl);
    return { ...r, confidence, captureMethod: r.method, routeObservation,
      needsRecovery: !r.title || !r.company || confidence < 60 || (r.jdText || '').length < 200,
      applyUrl: selectedUrl, sourceUrl: selectedUrl, sourceSite: location.hostname.replace(/^www\./, ''),
      identityUrls: collectIdentityUrls(),
      capturedAt: new Date().toISOString(), idempotencyKey: crypto.randomUUID() };
  }

  async function run(mode) {
    if (window.__tosCapRunning) return null;
    window.__tosCapRunning = true;
    try {
      if (mode === 'cards') {
        report('running', 30, 'Scanning search results');
        const cards = extractCards().map((c) => ({ ...c, capturedAt: new Date().toISOString(), idempotencyKey: crypto.randomUUID() }));
        report('complete', 100, `${cards.length} jobs found`, 'Full descriptions will be read from each posting in your browser.');
        return { mode: 'cards', cards };
      }
      const job = await captureOne();
      report('complete', 100, `Captured (${job.confidence}%)`,
        '');
      return { mode: 'single', job };
    } catch (e) {
      report('failed', 0, 'Capture failed', e.message);
      throw e;
    } finally { window.__tosCapRunning = false; }
  }

  function hasOpenJob() {
    if (isLinkedIn && linkedinSelectedId() && jobDescription(linkedinScope()).length >= 150) return true;
    if (document.querySelector('[id^="jd-job-title-"]') && document.querySelector('[class*="JobDetails_jobDescription__"], [data-test="jobDescriptionContent"]')) return true;
    if (document.querySelector('[data-testid="vj-job-title"], [data-testid="jobsearch-JobInfoHeader-title"], .job-details-jobs-unified-top-card__job-title') && jobDescription().length >= 150) return true;
    return false;
  }

  function pageKind() {
    const u = location.href;
    if (/[?&](?:vjk|currentJobId|jl)=/.test(u)) return 'single';
    if (/linkedin\.com\/jobs\/(search|collections)/.test(u)) return 'search';
    if (/indeed\.com\/jobs\?/.test(u)) return 'search';
    if (/(ziprecruiter|dice|simplyhired)\.com\/(jobs|jobs-search|search)/.test(u)) return 'search';
    if (detectCards() && !fromJsonLd()) return 'search';
    return 'single';
  }

  chrome.runtime.onMessage.addListener((msg, _s, sendResponse) => {
    if (msg.action === 'detectPage') {
      const easyApplyBlocked = blockedCapturePage();
      sendResponse({ ok: true, kind: pageKind(), hasOpenJob: hasOpenJob(), postingUrl: postingUrl(), ...(easyApplyBlocked ? { easyApplyBlocked } : {}) });
      return true;
    }
    if (msg.action === 'verifyEasyApply') {
      const url = postingUrl();
      sendResponse({ postingUrl: url, mode: observedApplyMode(url), routeObservation: inspectApplyRoute(url) });
      return true;
    }
    if (msg.action !== 'captureNow') return false;
    run(msg.mode).then((d) => sendResponse({ ok: true, ...d }))
                 .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  });

  console.log('[TalentOS Job Capture] ready —', pageKind());
}
