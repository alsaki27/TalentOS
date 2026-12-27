"""Record Texas J-cohort county career discovery; no career/job pages are fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
DATA=ROOT/'data/public-sector'
DATE='2026-11-05'
COUNTIES={
 '175877':{
  'name':'COUNTY OF EDWARDS','site':'https://www.co.edwards.tx.us/','career':'',
  'evidence':['https://www.co.edwards.tx.us/','https://www.co.edwards.tx.us/page/County.Judge','https://www.txdmv.gov/tax-assessor-collectors/county-tax-offices/edwards'],
  'authority':'Edwards County government; specific hiring authority varies among elected offices and departments.',
  'review':'Current official .tx.us County site supersedes the stale Census .us candidate. Homepage search results expose a Job Openings navigation item, but its destination was not resolved, so no career URL is counted.',
  'robots':'404','snapshot':'data/public-sector/source-snapshots/tx_county_edwards_county_current_robots_2026-11-05.txt',
  'crawl':'robots endpoint HTTP 404 returned HTML; no rules inferred; exact-domain search did not locate website reuse terms; authorization unestablished.',
  'note':'Official Edwards County homepage and current County Judge/Contact pages identify the .co.edwards.tx.us site and supersede the old Census .us candidate. Search results show a Job Openings navigation item, but no destination URL or current employment route was verified. A 2023 County-hosted clerical-position notice is stale and is not treated as a current board. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Exact-domain search did not locate website reuse terms. No County, career, application, or job page was requested.',
  'status':'official_site_verified_job_openings_target_unresolved','type':'official_county_site_career_target_unresolved',
  'employer':'Edwards County government; individual elected offices and departments may hire separately','vendor':'Official County site; Job Openings navigation target unresolved; no board/feed identified',
  'coverage':'County site confirmed; Job Openings destination unresolved and excluded from career-URL count. No job payload or feed tested.',
  'source_url':'https://www.co.edwards.tx.us/','board_url':'','terms_url':'','terms_status':'not_located_official_domain_search_authorization_unestablished'},
 '175878':{
  'name':'COUNTY OF ELLIS','site':'https://www.elliscountytx.gov/','career':'https://www.elliscountytx.gov/Jobs.aspx',
  'evidence':['https://www.elliscountytx.gov/','https://www.elliscountytx.gov/164/Employment','https://www.elliscountytx.gov/Jobs.aspx'],
  'authority':'Ellis County Human Resources supports County recruitment; elected offices and departments retain role-specific hiring parentage. Ellis County CSCD recruiting is a separate employer and is excluded.',
  'review':'Current .gov homepage and official Employment page supersede the Census .tx.us candidate. County pages route employment opportunities to the Ellis County GovernmentJobs/NEOGOV tenant. CSCD vacancies are kept separate.',
  'robots':'200','snapshot':'data/public-sector/source-snapshots/tx_county_ellis_county_current_robots_2026-11-05.txt',
  'crawl':'County robots HTTP 200 parseable CivicEngage rules; administrative, search, RSS, alerts, and system paths disallowed; 10-second general Crawl-delay; County Job Postings path is not disallowed. NEOGOV Terms of Use prohibit scraping/automated access to public-facing customer career content absent written authorization; no authorization established.',
  'note':'Official Ellis County .gov homepage and Employment page supersede the old Census .tx.us candidate and link County employment to GovernmentJobs/NEOGOV. The County Job Postings path is distinct from Ellis County CSCD (Adult Probation) employment; exclude CSCD from the County employer route unless employer identity is separately established. County robots.txt returned parseable HTTP 200 CivicEngage rules with a 10-second general Crawl-delay; the County Job Postings path is not disallowed. NEOGOV Terms of Use prohibit automated access to public-facing career-page content absent authorization. No vendor, careers, application, or job page was requested and no vacancy details were retained.',
  'status':'official_neogov_career_route_provider_terms_hold','type':'official_county_career_page_neogov_terms_hold',
  'employer':'Ellis County government; Ellis County CSCD is a separate employer and not included in this route','vendor':'GovernmentJobs.com / NEOGOV; County route verified, provider Terms of Use prohibit automated access absent authorization',
  'coverage':'Official County job path and NEOGOV tenant identified; provider access held under explicit terms. CSCD remains distinct. No job payload or feed tested.',
  'source_url':'https://www.elliscountytx.gov/164/Employment','board_url':'https://www.governmentjobs.com/careers/elliscotx','terms_url':'https://www.neogov.com/terms-of-use','terms_status':'provider_terms_prohibit_automated_access_without_permission'},
 '175879':{
  'name':'COUNTY OF EL PASO','site':'https://www.epcounty.com/','career':'https://www.epcounty.com/737/Careers',
  'evidence':['https://www.epcounty.com/','https://www.epcounty.com/737/Careers','https://www.epcounty.com/774/Jobs---FAQ'],
  'authority':'El Paso County Human Resources coordinates recruitment; attribute openings to the named County department or office. CSCD vacancies are separate and require employer-level review.',
  'review':'Official County Careers and Jobs FAQ pages identify GovernmentJobs/NEOGOV as the online application provider. The County and CSCD routes must be separated by employer.',
  'robots':'200','snapshot':'data/public-sector/source-snapshots/tx_county_el_paso_county_current_robots_2026-11-05.txt',
  'crawl':'County robots HTTP 200 parseable CivicEngage rules; administrative, search, RSS, calendar, bids, FAQ, and system paths disallowed; 10-second general Crawl-delay; County Careers path is not disallowed. NEOGOV Terms of Use prohibit scraping/automated access to public-facing customer career content absent written authorization; no authorization established.',
  'note':'Official El Paso County Careers page and Jobs FAQ identify the GovernmentJobs/NEOGOV application system; the Careers page is an official County route. County robots.txt returned parseable HTTP 200 CivicEngage rules with a 10-second general Crawl-delay; the Careers path is not disallowed. NEOGOV Terms of Use prohibit automated access to public-facing career-page content absent authorization. Keep Community Supervision and Corrections Department postings separate by employer. No NEOGOV, County careers, application, or job page was requested and no vacancy details were retained.',
  'status':'official_neogov_career_route_provider_terms_hold','type':'official_county_career_page_neogov_terms_hold',
  'employer':'El Paso County government; CSCD route requires separate employer attribution','vendor':'GovernmentJobs.com / NEOGOV; County route verified, provider Terms of Use prohibit automated access absent authorization',
  'coverage':'Official County Careers route and NEOGOV application system verified; provider access held under explicit terms. No job payload or feed tested.',
  'source_url':'https://www.epcounty.com/737/Careers','board_url':'https://www.governmentjobs.com/careers/elpasocounty','terms_url':'https://www.neogov.com/terms-of-use','terms_status':'provider_terms_prohibit_automated_access_without_permission'},
 '202609':{
  'name':'COUNTY OF FANNIN','site':'https://www.co.fannin.tx.us/','career':'https://www.co.fannin.tx.us/page/fannin.Jobs.Openings',
  'evidence':['https://www.co.fannin.tx.us/','https://www.co.fannin.tx.us/page/fannin.Jobs.Openings'],
  'authority':'Fannin County government; County department positions and Sheriff positions use distinct application channels and must be attributed to the named hiring unit.',
  'review':'Official County Career Openings page provides separate applications for Sheriff and non-Sheriff positions. Vacancy freshness remains unconfirmed; no posting details retained.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_fannin_county_robots_2026-11-05.txt',
  'crawl':'robots HTTP 404 returned HTML; no rules inferred; exact-domain search did not locate website reuse terms; authorization unestablished.',
  'note':'Official Fannin County search results identify the County Career Openings page and distinguish Sheriff from non-Sheriff applications. Search-indexed vacancy freshness was not established and no details were retained. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Exact-domain search did not locate content-reuse terms. No County, careers, application, or job page was requested.',
  'status':'official_career_route_search_only_robots_unavailable_freshness_unresolved','type':'official_county_career_page_robots_unavailable_freshness_unresolved',
  'employer':'Fannin County government; Sheriff and non-Sheriff hiring are distinct routes','vendor':"First-party County Career Openings page with separate County and Sheriff's Office applications",
  'coverage':'Official County career route identified; posting freshness unresolved and robots rules unavailable. No job payload or feed tested.',
  'source_url':'https://www.co.fannin.tx.us/page/fannin.Jobs.Openings','board_url':'https://www.co.fannin.tx.us/page/fannin.Jobs.Openings','terms_url':'','terms_status':'not_located_official_domain_search_authorization_unestablished'},
}

def read(path):
 with path.open(encoding='utf-8-sig',newline='') as f:
  r=csv.DictReader(f); return list(r.fieldnames or []),list(r)
def write(path,fields,rows):
 tmp=path.with_suffix(path.suffix+'.tmp')
 with tmp.open('w',encoding='utf-8-sig',newline='') as f:
  w=csv.DictWriter(f,fieldnames=fields,lineterminator='\n'); w.writeheader(); w.writerows(rows)
 tmp.replace(path)
def main():
 path=DATA/'public_employer_discovery_queue_2026.csv'; fields,rows=read(path)
 for cid,c in COUNTIES.items():
  found=[r for r in rows if r['census_unit_id'].strip()==cid]
  if len(found)!=1: raise ValueError(f"Expected one row for {c['name']}, got {len(found)}")
  found[0].update({'official_homepage_candidate':c['site'],'homepage_candidate_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_url_status':c['review'],'board_vendor':c['vendor'],'board_tenant':'','board_status':c['status'],'crawl_rules_status':c['crawl'],'terms_status':c['terms_status'],'fetch_status':'robots_endpoint_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','discovery_note':c['note']})
 write(path,fields,rows)
 path=DATA/'public_employer_site_verification_ledger.csv'; fields,rows=read(path); by_id={r['census_unit_id'].strip():r for r in rows}
 for cid,c in COUNTIES.items():
  row={k:'' for k in fields}; row.update({'verification_id':f'TX-COUNTY-JCOHORT-{cid}','census_unit_id':cid,'state':'TX','entity_name_as_listed':c['name'],'homepage_url':c['site'],'homepage_evidence_urls':'; '.join(c['evidence']),'homepage_verification_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_reviewed_page_urls':c['career'],'career_verification_status':c['review'],'board_vendor':c['vendor'],'board_tenant':'','board_status':c['status'],'robots_url':c['site'].rstrip('/')+'/robots.txt','robots_http_status':c['robots'],'robots_snapshot':c['snapshot'],'crawl_rules_status':c['crawl'],'terms_url':c['terms_url'],'terms_status':c['terms_status'],'fetch_status':'robots_endpoint_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','verified_on_utc_date':DATE,'evidence_note':c['note']}); by_id[cid]=row
 write(path,fields,list(by_id.values()))
 path=DATA/'public_sector_source_registry.csv'; sf,sources=read(path); source_by_id={r['source_id']:r for r in sources}
 path=DATA/'public_sector_board_test_ledger.csv'; tf,tests=read(path); test_by_id={r['test_id']:r for r in tests}
 for offset,(cid,c) in enumerate(COUNTIES.items()):
  sid='tx_'+c['name'][10:].lower()+'_county_career_discovery'; tid=f'PSJ-{268+offset:04d}'
  src={k:'' for k in sf}; src.update({'source_id':sid,'scope':'texas_county_government_jobs','source_type':c['type'],'official_source_url':c['source_url'],'source_vintage':'Official search-index evidence reviewed 2026-11-05; destinations not fetched','source_key_or_identifier':f'census-gul-2026:general_purpose_government:{cid}','coverage_and_use':c['coverage'],'official_employer':c['employer'],'official_career_url':c['career'],'vendor_or_tenant':c['vendor'],'fetch_status':'not_fetched_career_pages_not_requested','parse_status':'search_index_only_no_page_or_feed_parse','payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':c['crawl'],'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':c['status'],'provenance_or_caveat':c['note']}); source_by_id[sid]=src
  test={k:'' for k in tf}; test.update({'test_id':tid,'test_date':DATE,'source_id':sid,'official_employer':c['employer'],'official_career_url':c['career'],'board_source_or_api_url':c['board_url'] or c['source_url'],'vendor':c['vendor'],'fetch_method':'official search-index review and robots.txt only; no destination page requested','fetch_result':'robots_only_no_career_or_job_page_fetched','parse_result':'not_fetched_no_parse','job_payload_evidence':'no job payload requested or retained','crawl_rules_and_terms_review':c['crawl'],'schedule_viability':'not_tested','board_verification_status':c['status'],'limits_or_next_action':'Resolve authorization for NEOGOV routes; verify unresolved destination/freshness and per-posting employer before any job-page request.'}); test_by_id[tid]=test
 write(DATA/'public_sector_source_registry.csv',sf,list(source_by_id.values())); write(DATA/'public_sector_board_test_ledger.csv',tf,list(test_by_id.values()))
 print('Recorded Texas J-cohort county routes: '+', '.join(c['name'].replace('COUNTY OF ','') for c in COUNTIES.values()))
if __name__=='__main__': main()
