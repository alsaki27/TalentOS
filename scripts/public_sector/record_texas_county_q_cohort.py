"""Record Texas Q-cohort county career discovery; only robots endpoints were fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
DATA=ROOT/'data/public-sector'
DATE='2026-11-05'
COUNTIES={
 '113498':{
  'name':'COUNTY OF HOUSTON','site':'https://www.co.houston.tx.us/','career':'https://www.co.houston.tx.us/page/houston.Jobs.Openings',
  'evidence':['https://www.co.houston.tx.us/','https://www.co.houston.tx.us/page/houston.Jobs.Openings'],
  'authority':'Houston County Human Resources and the named County offices coordinate hiring; Sheriff and any district-attorney roles require hiring-authority review before integration.',
  'review':'Official County Job Openings page directs applicants to contact the hiring department and includes department-specific application channels. Vacancy freshness and the employer relationship of any named judicial office remain to be confirmed.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_houston_county_current_robots_2026-11-05.txt',
  'crawl':'Houston County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'Official Houston County homepage and Job Openings page identify the County site and employment route. The route directs applicants to the hiring department and has department-specific application channels; preserve the named County office or statutory judicial employer at the posting level. Vacancy freshness was not independently confirmed and no vacancy details were retained. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested.',
  'status':'official_county_career_route_mixed_department_parentage_robots_unavailable_terms_unresolved','type':'official_county_career_page_mixed_department_parentage_review',
  'employer':'Houston County government; review named Sheriff, County office, and statutory judicial employer per posting; exclude City of Houston and independent districts','vendor':'Official County Job Openings index with department-specific applications','board':'https://www.co.houston.tx.us/page/houston.Jobs.Openings',
  'coverage':'Official County Job Openings route identified; posting parentage and freshness need confirmation. Robots returned HTTP 404 HTML; no page or payload fetched.','source_url':'https://www.co.houston.tx.us/page/houston.Jobs.Openings','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
 '175898':{
  'name':'COUNTY OF HOWARD','site':'https://www.co.howard.tx.us/','career':'https://www.co.howard.tx.us/page/howard.Jobs.Openings',
  'evidence':['https://www.co.howard.tx.us/','https://www.co.howard.tx.us/1204/County-Offices','https://www.co.howard.tx.us/page/howard.Jobs.Openings'],
  'authority':'Howard County government offices determine hiring; separately governed school, college, health, and special-district employers are excluded. Adult probation/district positions require posting-level employer attribution.',
  'review':'Official County website and County Offices page identify County employment resources; a County-hosted 2024 posting names the Job Openings page, so route currency and vacancy freshness remain unconfirmed.',
  'robots':'200_parseable_path_specific_disallows_10s','snapshot':'data/public-sector/source-snapshots/tx_county_howard_county_current_robots_2026-11-05.txt',
  'crawl':'Howard County robots HTTP 200 is parseable with specified system, search, RSS, and calendar path disallows and a 10-second general crawl delay. The recorded Jobs route is not listed as disallowed. Terms and automated access authorization remain unresolved.',
  'note':'Official Howard County website and County Offices page identify the County employment-resources route. A County-hosted 2024 posting points to the Job Openings URL, but current target behavior and vacancy freshness were not rechecked. Preserve County department parentage and exclude independent Howard College District, school, health, and special-district employers; adult probation roles require employer review. robots.txt is parseable HTTP 200 with a 10-second general crawl delay and does not list the Jobs path among disallows. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_career_route_freshness_unconfirmed_robots_parseable_terms_unresolved','type':'official_county_career_page_robots_parseable_freshness_unconfirmed',
  'employer':'Howard County government; exclude Howard College District, schools, health and special districts; verify judicial employer per posting','vendor':'Official County employment-resources and Job Openings pages; no external vendor identified','board':'https://www.co.howard.tx.us/page/howard.Jobs.Openings',
  'coverage':'Official County employment route identified; freshness and terms unresolved. Robots rules set a 10-second crawl delay and do not disallow the Jobs path. No page or job payload fetched.','source_url':'https://www.co.howard.tx.us/page/howard.Jobs.Openings','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
 '175899':{
  'name':'COUNTY OF HUNT','site':'https://www.huntcounty.net/','career':'https://www.huntcounty.net/page/jobopenings',
  'evidence':['https://www.huntcounty.net/','https://www.huntcounty.net/page/jobopenings','https://www.huntcounty.net/upload/page/8894/docs/Hunt%20County%20Human%20Resources%20Manual%20112222.pdf'],
  'authority':'Hunt County Human Resources centrally manages County hiring; the department head or elected official is the selecting authority. Distinct district/judicial employers require role-level attribution.',
  'review':'Official County Career Opportunities page identifies HR-managed County openings and an application process; the County HR manual describes public posting and weekly site updates. The indexed contents are not retained.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_hunt_county_current_robots_2026-11-05.txt',
  'crawl':'Hunt County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'Official Hunt County Career Opportunities page identifies HR-managed employment, current-opening/application routes, and the County’s stated external posting process. A County HR manual says the site lists job openings and is updated weekly; no vacancy titles or details were retained. Attribute vacancies to the named department and exclude separate city, health-care, school, and district employers. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested.',
  'status':'official_county_career_route_robots_unavailable_terms_unresolved','type':'official_county_career_page_robots_unavailable',
  'employer':'Hunt County government; verify department or judicial employer by posting; exclude separate municipal, health-care, school, and district employers','vendor':'Official Hunt County Human Resources Career Opportunities page and County-hosted application process','board':'https://www.huntcounty.net/page/jobopenings',
  'coverage':'Official County career route identified; robots returned HTTP 404 HTML, and terms and access authorization remain unresolved. No page or job payload fetched.','source_url':'https://www.huntcounty.net/page/jobopenings','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
 '175900':{
  'name':'COUNTY OF HUTCHINSON','site':'https://www.co.hutchinson.tx.us/','career':'https://www.co.hutchinson.tx.us/county-information/employment-opportunities/',
  'evidence':['https://www.co.hutchinson.tx.us/','https://www.co.hutchinson.tx.us/county-information/employment-opportunities/','https://www.co.hutchinson.tx.us/upload/page/11611/docs/2026/HC%20Personnel%20Policy%20Manual%20revised%203-23-2026.pdf'],
  'authority':'Hutchinson County offices and elected officials select employees; applications are routed through County HR/Treasurer resources. Attribute Sheriff and other department roles by the named County office.',
  'review':'Official County Employment Opportunities page publishes current open positions and application instructions; official 2026 personnel policy states postings may also be announced through local newspapers and the Texas Workforce Commission.',
  'robots':'200_parseable_specific_disallows','snapshot':'data/public-sector/source-snapshots/tx_county_hutchinson_county_current_robots_2026-11-05.txt',
  'crawl':'Hutchinson County robots HTTP 200 is parseable and disallows selected system paths (/bin, /config, /install, /umbraco, /views); the Employment Opportunities path is not listed. This does not grant permission to fetch or reuse job content.',
  'note':'Official Hutchinson County Employment Opportunities page provides County application instructions; its search-indexed excerpt reports no posts to display, but that is not proof there are no offline or otherwise advertised openings. The current County personnel policy says openings may also be announced in local newspapers or through the Texas Workforce Commission and identifies individual department/elected-official selection authority. The County robots file is parseable HTTP 200 and does not disallow the Employment Opportunities path. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_career_route_robots_parseable_terms_unresolved_offline_channels','type':'official_county_career_page_parseable_robots_other_posting_channels',
  'employer':'Hutchinson County government; department/elected-official hiring authority per role; City of Stinnett, appraisal district, ISDs, and other districts excluded','vendor':'Official County Employment Opportunities page with County application instructions','board':'https://www.co.hutchinson.tx.us/county-information/employment-opportunities/',
  'coverage':'Official County career route identified; County policy describes additional announcement channels. Robots rules allow the observed path but terms and access authorization remain unresolved. No page or job payload fetched.','source_url':'https://www.co.hutchinson.tx.us/county-information/employment-opportunities/','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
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
  row={k:'' for k in fields}; row.update({'verification_id':f'TX-COUNTY-QCOHORT-{cid}','census_unit_id':cid,'state':'TX','entity_name_as_listed':c['name'],'homepage_url':c['site'],'homepage_evidence_urls':'; '.join(c['evidence']),'homepage_verification_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_reviewed_page_urls':c['career'],'career_verification_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board'],'board_status':c['status'],'robots_url':c['site'].rstrip('/')+'/robots.txt','robots_http_status':c['robots'],'robots_snapshot':c['snapshot'],'crawl_rules_status':c['crawl'],'terms_url':'','terms_status':c['terms_status'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','verified_on_utc_date':DATE,'evidence_note':c['note']}); by_id[cid]=row
 write(path,fields,list(by_id.values()))
 path=DATA/'public_sector_source_registry.csv'; sf,sources=read(path); source_by_id={r['source_id']:r for r in sources}
 path=DATA/'public_sector_board_test_ledger.csv'; tf,tests=read(path); test_by_id={r['test_id']:r for r in tests}
 for offset,(cid,c) in enumerate(COUNTIES.items()):
  sid='tx_'+c['name'][10:].lower().replace(' ','_')+'_county_career_discovery'; tid=f'PSJ-{297+offset:04d}'
  src={k:'' for k in sf}; src.update({'source_id':sid,'scope':'texas_county_government_jobs','source_type':c['type'],'official_source_url':c['source_url'],'source_vintage':'Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched','source_key_or_identifier':f'census-gul-2026:general_purpose_government:{cid}','coverage_and_use':c['coverage'],'official_employer':c['employer'],'official_career_url':c['career'],'vendor_or_tenant':c['vendor'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','parse_status':'search_index_only_robots_reviewed_no_page_or_feed_parse','payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':c['crawl'],'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':c['status'],'provenance_or_caveat':c['note']}); source_by_id[sid]=src
  test={k:'' for k in tf}; test.update({'test_id':tid,'test_date':DATE,'source_id':sid,'official_employer':c['employer'],'official_career_url':c['career'],'board_source_or_api_url':c['board'] or c['source_url'],'vendor':c['vendor'],'fetch_method':'official search-index review and robots.txt endpoints only; no career or job page requested','fetch_result':'robots_only_no_career_or_job_page_fetched','parse_result':'not_fetched_no_parse','job_payload_evidence':'no job payload requested or retained','crawl_rules_and_terms_review':c['crawl'],'schedule_viability':'not_tested','board_verification_status':c['status'],'limits_or_next_action':'Resolve terms and access authorization before any career-page request or feed assessment; review posting-level hiring parentage before integration.'}); test_by_id[tid]=test
 write(DATA/'public_sector_source_registry.csv',sf,list(source_by_id.values())); write(DATA/'public_sector_board_test_ledger.csv',tf,list(test_by_id.values()))
 print('Recorded Texas Q-cohort county site/career review: '+', '.join(c['name'].replace('COUNTY OF ','') for c in COUNTIES.values()))
if __name__=='__main__': main()
