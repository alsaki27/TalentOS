"""Record Texas S-cohort county career discovery; only robots endpoints were fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
DATA=ROOT/'data/public-sector'
DATE='2026-11-05'
COUNTIES={
 '135052':{
  'name':'COUNTY OF JEFFERSON','site':'https://jeffersoncountytx.gov/','career':'https://jeffersoncountytx.gov/HumanResources',
  'evidence':['https://jeffersoncountytx.gov/','https://jeffersoncountytx.gov/HumanResources','https://www.governmentjobs.com/careers/jeffcotx'],
  'authority':'Jefferson County Human Resources coordinates County hiring; the County Personnel Policy specifies department/elected-official participation. Separate health, school, municipal, and district employers are excluded.',
  'review':'Official County Human Resources page directs applicants to the GovernmentJobs/NEOGOV careers tenant for current County opportunities. County-owned policy confirms online applications for advertised positions.',
  'robots':'200_parseable_path_specific_disallows','snapshot':'data/public-sector/source-snapshots/tx_county_jefferson_county_current_robots_2026-11-05.txt',
  'crawl':'Jefferson County robots HTTP 200 is parseable with selected system-path disallows and no disallow on the Human Resources route. The linked GovernmentJobs/NEOGOV robots endpoint returns HTTP 200 User-agent: * Disallow: /, so hold board access. Terms and reuse authorization remain unresolved.',
  'note':'Official Jefferson County homepage and Human Resources page verify the current County domain, superseding the stale Census co.jefferson.tx.us candidate. The County HR page links to the GovernmentJobs/NEOGOV tenant for current opportunities; official County employment policy corroborates online applications. County robots.txt is parseable HTTP 200 and does not disallow the HR path; linked GovernmentJobs/NEOGOV robots disallows all paths, so the board is held. Keep County hospital, cities, school districts, and other separate employers distinct. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_career_route_neogov_robots_disallow_all_access_hold','type':'official_county_career_page_governmentjobs_neogov_robots_disallow_all',
  'employer':'Jefferson County government; hospital, school, city, and other separate districts excluded','vendor':'Official County Human Resources page links to GovernmentJobs/NEOGOV','board':'https://www.governmentjobs.com/careers/jeffcotx',
  'coverage':'Official County HR career entrypoint and NEOGOV tenant identified. County robots permits the HR path, but GovernmentJobs robots disallows all paths; no board page or job payload tested.','source_url':'https://jeffersoncountytx.gov/HumanResources','terms_status':'terms_not_reviewed_vendor_robots_disallow_all_access_unestablished'},
 '113501':{
  'name':'COUNTY OF JIM HOGG','site':'https://www.co.jim-hogg.tx.us/','career':'',
  'evidence':['https://www.co.jim-hogg.tx.us/','https://www.co.jim-hogg.tx.us/page/jim-hogg.Home','https://www.co.jim-hogg.tx.us/upload/page/9533/docs/position_opendeputy_sheriff.pdf'],
  'authority':'Jim Hogg County government; individual County offices and elected officials determine hiring. Jim Hogg County ISD, WCID 2, and the 229th Judicial District are separate hiring authorities.',
  'review':'Current official County site supersedes the stale Census CMS candidate. Search-index evidence exposes a job announcement but no current County-wide career index or durable online openings route was verified.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_jim_hogg_county_current_robots_2026-11-05.txt',
  'crawl':'Jim Hogg County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'Official Jim Hogg County homepage and County-hosted material verify co.jim-hogg.tx.us as the current County domain and supersede the stale /ips/cms/index.html candidate. A search-indexed County-hosted job announcement is not sufficient to establish a durable public career board or current vacancy status, so no official career URL is counted. Keep Jim Hogg County ISD, WCID 2, and 229th Judicial District employers separate. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unresolved. No County career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_site_verified_no_career_index_identified_robots_unavailable','type':'official_county_site_career_route_not_verified_robots_unavailable',
  'employer':'Jim Hogg County government; ISD, water district, and 229th Judicial District are separate employers','vendor':'Official County website; no durable public County career index verified','board':'',
  'coverage':'County domain verified; no public County-wide career route confirmed. Search-indexed single-posting clue not counted as a board. No page or job payload fetched.','source_url':'https://www.co.jim-hogg.tx.us/','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
 '175904':{
  'name':'COUNTY OF JIM WELLS','site':'https://www.co.jim-wells.tx.us/','career':'https://www.co.jim-wells.tx.us/page/co.county.employment',
  'evidence':['https://www.co.jim-wells.tx.us/','https://www.co.jim-wells.tx.us/page/co.county.employment','https://www.co.jim-wells.tx.us/page/sitemap'],
  'authority':'Jim Wells County government; the identified Employment route includes a Sheriff’s Office channel. Review other named departments or district/judicial offices for posting-level employer attribution.',
  'review':'Official County Job Opportunities and Employment pages identify a County-hosted job index and application instructions. The search index’s currentness was not independently confirmed.',
  'robots':'404_html_large_response','snapshot':'data/public-sector/source-snapshots/tx_county_jim_wells_county_current_robots_2026-11-05.txt',
  'crawl':'Jim Wells County robots endpoint returned HTTP 404 with a large HTML response; no rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'Official Jim Wells County homepage and Employment page identify the County job index and application instructions. Search-index vacancy freshness was not independently confirmed; no titles or vacancy details were retained. The current route identifies Sheriff’s Office hiring; keep the City of Alice, City of Orange Grove, ISDs, and independent districts separate. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested.',
  'status':'official_county_career_route_sheriff_department_channel_robots_unavailable','type':'official_county_career_page_sheriff_channel_robots_unavailable',
  'employer':'Jim Wells County government; City of Alice, City of Orange Grove, schools, and separate districts excluded','vendor':'Official County-hosted Employment page with Sheriff application channel','board':'https://www.co.jim-wells.tx.us/page/co.county.employment',
  'coverage':'Official County career index identified with a Sheriff channel; freshness, terms, and access authorization unresolved. Robots returned HTTP 404 HTML; no job page or payload fetched.','source_url':'https://www.co.jim-wells.tx.us/page/co.county.employment','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
 '191589':{
  'name':'COUNTY OF JOHNSON','site':'https://www.johnsoncountytx.org/','career':'https://www.johnsoncountytx.org/departments/personnel-department/job-openings-650',
  'evidence':['https://www.johnsoncountytx.org/departments/personnel-department/job-openings-650','https://www.johnsoncountytx.org/'],
  'authority':'Johnson County Personnel Department manages County job postings; review named department and separately governed appraisal, school, hospital, city, and district employers separately.',
  'review':'Official County Job Openings page says hiring is transitioning systems and instructs applicants to check both new and previous portals. Outbound tenant URLs and vendor terms were not resolved.',
  'robots':'403_html_access_denied','snapshot':'data/public-sector/source-snapshots/tx_county_johnson_county_current_robots_2026-11-05.txt',
  'crawl':'Johnson County robots request returned HTTP 403 Access Denied HTML; no robots rules inferred. The County HR page references two hiring portals but their destinations were not resolved. Terms and automated-access authorization remain unestablished.',
  'note':'Official Johnson County Job Openings page identifies a transition to new and previous hiring systems and directs applicants to check both for the most complete list. Since the outbound destinations were not resolved without opening the career page, do not infer a vendor or tenant. The County robots endpoint returned HTTP 403 Access Denied HTML; no rules are inferred. Keep Johnson County Central Appraisal District, municipalities, ISDs, hospital, and other districts separate. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_career_route_multiple_vendor_destinations_unresolved_robots_403','type':'official_county_career_landing_page_external_vendors_unresolved',
  'employer':'Johnson County government; appraisal district, municipalities, ISDs, hospital, and separate districts excluded','vendor':'Official County Personnel Job Openings page links to new and legacy systems; destinations unresolved','board':'https://www.johnsoncountytx.org/departments/personnel-department/job-openings-650',
  'coverage':'Official County HR career landing page identified; County is transitioning systems, so complete portal set and vendor terms remain unresolved. Robots returned HTTP 403 HTML. No job page or payload fetched.','source_url':'https://www.johnsoncountytx.org/departments/personnel-department/job-openings-650','terms_status':'terms_not_reviewed_vendor_destinations_and_access_authorization_unresolved'},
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
  found[0].update({'official_homepage_candidate':c['site'],'homepage_candidate_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_url_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board'],'board_status':c['status'],'crawl_rules_status':c['crawl'],'terms_status':c['terms_status'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','discovery_note':c['note']})
 write(path,fields,rows)
 path=DATA/'public_employer_site_verification_ledger.csv'; fields,rows=read(path); by_id={r['census_unit_id'].strip():r for r in rows}
 for cid,c in COUNTIES.items():
  row={k:'' for k in fields}; row.update({'verification_id':f'TX-COUNTY-SCOHORT-{cid}','census_unit_id':cid,'state':'TX','entity_name_as_listed':c['name'],'homepage_url':c['site'],'homepage_evidence_urls':'; '.join(c['evidence']),'homepage_verification_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_reviewed_page_urls':c['career'],'career_verification_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board'],'board_status':c['status'],'robots_url':c['site'].rstrip('/')+'/robots.txt','robots_http_status':c['robots'],'robots_snapshot':c['snapshot'],'crawl_rules_status':c['crawl'],'terms_url':'','terms_status':c['terms_status'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','verified_on_utc_date':DATE,'evidence_note':c['note']}); by_id[cid]=row
 write(path,fields,list(by_id.values()))
 path=DATA/'public_sector_source_registry.csv'; sf,sources=read(path); source_by_id={r['source_id']:r for r in sources}
 path=DATA/'public_sector_board_test_ledger.csv'; tf,tests=read(path); test_by_id={r['test_id']:r for r in tests}
 for offset,(cid,c) in enumerate(COUNTIES.items()):
  sid='tx_'+c['name'][10:].lower().replace(' ','_')+'_county_career_discovery'; tid=f'PSJ-{305+offset:04d}'
  src={k:'' for k in sf}; src.update({'source_id':sid,'scope':'texas_county_government_jobs','source_type':c['type'],'official_source_url':c['source_url'],'source_vintage':'Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched','source_key_or_identifier':f'census-gul-2026:general_purpose_government:{cid}','coverage_and_use':c['coverage'],'official_employer':c['employer'],'official_career_url':c['career'],'vendor_or_tenant':c['vendor'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','parse_status':'search_index_only_robots_reviewed_no_page_or_feed_parse','payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':c['crawl'],'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':c['status'],'provenance_or_caveat':c['note']}); source_by_id[sid]=src
  test={k:'' for k in tf}; test.update({'test_id':tid,'test_date':DATE,'source_id':sid,'official_employer':c['employer'],'official_career_url':c['career'],'board_source_or_api_url':c['board'] or c['source_url'],'vendor':c['vendor'],'fetch_method':'official search-index review and robots.txt endpoints only; no career or job page requested','fetch_result':'robots_only_no_career_or_job_page_fetched','parse_result':'not_fetched_no_parse','job_payload_evidence':'no job payload requested or retained','crawl_rules_and_terms_review':c['crawl'],'schedule_viability':'not_tested','board_verification_status':c['status'],'limits_or_next_action':'Resolve terms and access authorization before any career-page request or feed assessment; review posting-level hiring parentage before integration.'}); test_by_id[tid]=test
 write(DATA/'public_sector_source_registry.csv',sf,list(source_by_id.values())); write(DATA/'public_sector_board_test_ledger.csv',tf,list(test_by_id.values()))
 print('Recorded Texas S-cohort county site/career review: '+', '.join(c['name'].replace('COUNTY OF ','') for c in COUNTIES.values()))
if __name__=='__main__': main()
