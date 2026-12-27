"""Record Texas K-cohort county career discovery; only robots endpoints were fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
DATA=ROOT/'data/public-sector'
DATE='2026-11-05'
COUNTIES={
 '135042':{
  'name':'COUNTY OF FAYETTE','site':'https://www.co.fayette.tx.us/','career':'https://www.co.fayette.tx.us/page/fayette.Jobs.Openings',
  'evidence':['https://www.co.fayette.tx.us/','https://www.co.fayette.tx.us/page/fayette.Jobs.Openings'],
  'authority':'Fayette County government; County departments and the Sheriff’s Office use distinct role-level hiring channels.',
  'review':'Official County Employment Opportunities page is indexed with employment application and separate Sheriff Deputy, Dispatcher, and Jailer leads; freshness not confirmed.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_fayette_county_current_robots_2026-11-05.txt',
  'crawl':'Fayette County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization not established.',
  'note':'Official Fayette County search-index results identify the County Employment Opportunities page and distinguish general employment application information from Sheriff Deputy, Dispatcher, and Jailer leads. Vacancy freshness was not confirmed and no posting details were retained. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unestablished. No County career, application, or job page was requested.',
  'status':'official_career_route_search_only_robots_unavailable_freshness_and_terms_unresolved','type':'official_county_career_page_robots_unavailable_terms_unresolved',
  'employer':'Fayette County government; Sheriff roles are county positions with a distinct hiring channel','vendor':'Official County Employment Opportunities page; no third-party board or feed verified',
  'coverage':'Official County career path identified from search-index evidence; robots rules, terms, and vacancy freshness unresolved. No job payload or feed tested.',
  'source_url':'https://www.co.fayette.tx.us/page/fayette.Jobs.Openings','board_url':'https://www.co.fayette.tx.us/page/fayette.Jobs.Openings','terms_url':'','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
 '183771':{
  'name':'COUNTY OF FORT BEND','site':'https://www.fortbendcountytx.gov/','career':'https://www.fortbendcountytx.gov/government/departments/human-resources/employment',
  'evidence':['https://www.fortbendcountytx.gov/','https://www.fortbendcountytx.gov/government/departments/human-resources/employment','https://www.fortbendcountytx.gov/government/departments/human-resources'],
  'authority':'Fort Bend County Human Resources coordinates County recruitment; departments and offices post their openings. Sheriff hiring has a separate process.',
  'review':'Official County Employment and Human Resources pages direct applicants to fortbendcounty.jobs and identify a separate Sheriff route. Board provider and terms are unresolved.',
  'robots':'200','snapshot':'data/public-sector/source-snapshots/tx_county_fort_bend_county_current_robots_2026-11-05.txt',
  'crawl':'Fort Bend County robots HTTP 200 parseable Drupal rules; core/profile and administrative/search paths disallowed; no general crawl delay observed. fortbendcounty.jobs robots returned HTTP 404 HTML; no provider rules inferred. Board provider terms and automated-access authorization remain unresolved.',
  'note':'Official Fort Bend County Human Resources Employment page directs applicants to fortbendcounty.jobs and states that departments post openings with HR; the Sheriff’s Office has a distinct hiring route. The countywide board tenant is identified, but its provider and terms were not established. County robots.txt returned parseable HTTP 200 Drupal rules; fortbendcounty.jobs robots returned HTTP 404 HTML, from which no provider rules are inferred. No careers, board, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_career_route_board_provider_terms_unresolved_access_hold','type':'official_county_career_page_external_board_terms_unresolved',
  'employer':'Fort Bend County government; Sheriff hiring channel is distinct but remains County employment','vendor':'Official County HR route links to https://www.fortbendcounty.jobs/; board provider and terms not identified',
  'coverage':'Official County HR career route and board tenant link verified from search-index evidence; provider terms/access authorization unresolved. No job payload or feed tested.',
  'source_url':'https://www.fortbendcountytx.gov/government/departments/human-resources/employment','board_url':'https://www.fortbendcounty.jobs/','terms_url':'','terms_status':'board_provider_terms_not_identified_access_authorization_unestablished'},
 '135043':{
  'name':'COUNTY OF FRIO','site':'https://www.co.frio.tx.us/','career':'https://www.co.frio.tx.us/page/jobs.home',
  'evidence':['https://www.co.frio.tx.us/','https://www.co.frio.tx.us/page/jobs.home'],
  'authority':'Frio County government and its elected offices; Sheriff and Jail roles use a distinct application path. Cross-county probation and regional public-defender listings are separate employers.',
  'review':'Official Frio County Jobs page identifies County openings and separate Non-County Job Listings; cross-employer entries are excluded from the County denominator.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_frio_county_current_robots_2026-11-05.txt',
  'crawl':'Frio County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization not established.',
  'note':'Official Frio County Jobs page separates Current Job Openings from Non-County Job Listings and identifies County HR application handling plus separate Sheriff/Jail application steps. Listings for other counties, a regional public defender office, and a judicial-district CSCD are excluded from Frio County employer coverage. Vacancy freshness was not independently rechecked; no details were retained. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. No County career, application, or job page was requested.',
  'status':'official_county_career_route_mixed_employer_scope_robots_unavailable_terms_unresolved','type':'official_county_career_page_mixed_employer_scope_access_unverified',
  'employer':'Frio County government; other counties, regional public defender, and judicial CSCD listings are separate employers','vendor':'Official Frio County Jobs page and County application channels; no third-party board/feed verified',
  'coverage':'Official County Jobs route verified; non-County list entries excluded; robots rules, terms, and access authorization unresolved. No job payload or feed tested.',
  'source_url':'https://www.co.frio.tx.us/page/jobs.home','board_url':'https://www.co.frio.tx.us/page/jobs.home','terms_url':'','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
 '175884':{
  'name':'COUNTY OF GALVESTON','site':'https://www.galvestoncountytx.gov/','career':'https://galvestoncountytx.wd503.myworkdayjobs.com/en-US/CountyofGalvestonCareers',
  'evidence':['https://www.galvestoncountytx.gov/','https://www.galvestoncountytx.gov/county-offices/auditor-s-office/job-postings','https://www.galvestoncountytx.gov/county-offices/information-technology/workday','https://galvestoncountytx.wd503.myworkdayjobs.com/en-US/CountyofGalvestonCareers'],
  'authority':'Galveston County Human Resources supports County recruiting; attribute a posting to its named County office or department. City of Galveston is a separate employer.',
  'review':'Official County Job Postings information points to Careers under Human Resources; official County Workday materials identify Recruiting as a Workday function, and the County-branded Workday career tenant is indexed. Workday access is held pending applicable terms/authorization review.',
  'robots':'403_county_200_workday','snapshot':'data/public-sector/source-snapshots/tx_county_galveston_county_current_robots_2026-11-05.txt; data/public-sector/source-snapshots/tx_county_galveston_workday_robots_2026-11-05.txt',
  'crawl':'Galveston County robots endpoint returned HTTP 403 HTML; no County rules inferred. County Workday tenant robots HTTP 200 allows /CountyofGalvestonCareers/ and disallows /refreshFacet/. Workday Terms prohibit data mining/robots or similar extraction for Sites that reference those Terms; applicability to this tenant and any authorization were not verified. Hold all tenant access.',
  'note':'Official Galveston County Job Postings page says current postings are under Careers on Human Resources; County Workday project materials identify Recruiting as a Workday function, and search-index results identify a County of Galveston Careers tenant. Do not confuse the County with the City of Galveston or County CSCD as a separate hiring unit. County robots.txt returned HTTP 403 HTML, so no County rules are inferred. The Workday tenant robots file allows /CountyofGalvestonCareers/ and disallows /refreshFacet/. Workday’s online terms prohibit data mining, robots, or similar extraction for Sites that directly reference those Terms; applicability to this tenant is unverified, and access authorization is not established. No Workday career/job page was requested and no vacancy details were retained.',
  'status':'official_workday_career_route_terms_applicability_and_authorization_hold','type':'official_county_workday_career_route_provider_terms_access_hold',
  'employer':'Galveston County government; City of Galveston is a separate employer and must remain excluded','vendor':'County of Galveston Careers tenant on Workday; provider-term applicability to this tenant and authorization unverified',
  'coverage':'County career tenant identified from County materials and search-index evidence; robots permits the careers path, but Workday terms applicability and access authorization are unresolved. No job payload or feed tested.',
  'source_url':'https://www.galvestoncountytx.gov/county-offices/auditor-s-office/job-postings','board_url':'https://galvestoncountytx.wd503.myworkdayjobs.com/en-US/CountyofGalvestonCareers','terms_url':'https://www.workday.com/en-us/legal/site-terms.html','terms_status':'workday_terms_prohibit_automated_extraction_where_applicable_tenant_applicability_unverified_access_authorization_unestablished'},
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
  found[0].update({'official_homepage_candidate':c['site'],'homepage_candidate_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_url_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board_url'],'board_status':c['status'],'crawl_rules_status':c['crawl'],'terms_status':c['terms_status'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','discovery_note':c['note']})
 write(path,fields,rows)
 path=DATA/'public_employer_site_verification_ledger.csv'; fields,rows=read(path); by_id={r['census_unit_id'].strip():r for r in rows}
 for cid,c in COUNTIES.items():
  row={k:'' for k in fields}; row.update({'verification_id':f'TX-COUNTY-KCOHORT-{cid}','census_unit_id':cid,'state':'TX','entity_name_as_listed':c['name'],'homepage_url':c['site'],'homepage_evidence_urls':'; '.join(c['evidence']),'homepage_verification_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_reviewed_page_urls':c['career'],'career_verification_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board_url'],'board_status':c['status'],'robots_url':c['site'].rstrip('/')+'/robots.txt','robots_http_status':c['robots'],'robots_snapshot':c['snapshot'],'crawl_rules_status':c['crawl'],'terms_url':c['terms_url'],'terms_status':c['terms_status'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','verified_on_utc_date':DATE,'evidence_note':c['note']}); by_id[cid]=row
 write(path,fields,list(by_id.values()))
 path=DATA/'public_sector_source_registry.csv'; sf,sources=read(path); source_by_id={r['source_id']:r for r in sources}
 path=DATA/'public_sector_board_test_ledger.csv'; tf,tests=read(path); test_by_id={r['test_id']:r for r in tests}
 for offset,(cid,c) in enumerate(COUNTIES.items()):
  sid='tx_'+c['name'][10:].lower().replace(' ','_')+'_county_career_discovery'; tid=f'PSJ-{273+offset:04d}'
  src={k:'' for k in sf}; src.update({'source_id':sid,'scope':'texas_county_government_jobs','source_type':c['type'],'official_source_url':c['source_url'],'source_vintage':'Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched','source_key_or_identifier':f'census-gul-2026:general_purpose_government:{cid}','coverage_and_use':c['coverage'],'official_employer':c['employer'],'official_career_url':c['career'],'vendor_or_tenant':c['vendor'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','parse_status':'search_index_only_robots_reviewed_no_page_or_feed_parse','payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':c['crawl'],'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':c['status'],'provenance_or_caveat':c['note']}); source_by_id[sid]=src
  test={k:'' for k in tf}; test.update({'test_id':tid,'test_date':DATE,'source_id':sid,'official_employer':c['employer'],'official_career_url':c['career'],'board_source_or_api_url':c['board_url'],'vendor':c['vendor'],'fetch_method':'official search-index review and robots.txt endpoints only; no career or job page requested','fetch_result':'robots_only_no_career_or_job_page_fetched','parse_result':'not_fetched_no_parse','job_payload_evidence':'no job payload requested or retained','crawl_rules_and_terms_review':c['crawl'],'schedule_viability':'not_tested','board_verification_status':c['status'],'limits_or_next_action':'Resolve provider terms and access authorization before any career-tenant visit or feed assessment; review freshness and hiring parentage after access is established.'}); test_by_id[tid]=test
 write(DATA/'public_sector_source_registry.csv',sf,list(source_by_id.values())); write(DATA/'public_sector_board_test_ledger.csv',tf,list(test_by_id.values()))
 print('Recorded Texas K-cohort county career routes: '+', '.join(c['name'].replace('COUNTY OF ','') for c in COUNTIES.values()))
if __name__=='__main__': main()
