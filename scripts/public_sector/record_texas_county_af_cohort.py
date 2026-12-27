"""Record Texas AF-cohort county career discovery; only robots endpoints fetched."""
from __future__ import annotations
import csv
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]; DATA=ROOT/'data/public-sector'; DATE='2026-11-05'
COUNTIES={
 '113515':{
  'name':'COUNTY OF PANOLA','site':'https://www.co.panola.tx.us/','career':'https://www.co.panola.tx.us/List.aspx',
  'evidence':'https://www.co.panola.tx.us/; https://www.co.panola.tx.us/List.aspx; https://www.co.panola.tx.us/1204/Sheriffs-Office; https://www.co.panola.tx.us/1193/Constable',
  'authority':'Panola County government; the County notification page identifies a County Jobs list, while Sheriff and Constable pages provide separate employment-form channels. Confirm employer and hiring authority for each office; exclude Panola College, cities, schools, hospital, and appraisal district.',
  'review':'Official County Notify Me page lists a Government Jobs category named County Jobs. Sheriff and Constable pages have separate employment forms. The job-list destination and vacancy freshness remain unverified.',
  'status':'official_county_jobs_category_separate_office_forms_destination_unresolved_robots_200',
  'vendor':'Official Panola County site; County Jobs notification category and separate office forms','board':'https://www.co.panola.tx.us/List.aspx','type':'official_county_jobs_notification_category_and_office_forms',
  'robots':'200_parseable_path_specific_disallows_10s_delay','snapshot':'tx_county_panola_county_current_robots_2026-11-05.txt','robot_note':'Panola County robots.txt returned HTTP 200 and is parseable. User-agent * disallows administrative, search, map, RSS, and related paths, but does not list /List.aspx; Crawl-delay is 10 seconds. No access authorization is inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_job_list_destination_unresolved',
  'coverage':'Official County Jobs notification category and separate Sheriff/Constable employment forms identified. Robots HTTP 200, 10-second wildcard delay; /List.aspx is not listed as disallowed. The County Jobs category destination and completeness remain unverified. Terms/access unresolved. No page or payload fetched.',
  'note':'Official Panola County homepage, County Notify Me page, Sheriff page, and Constable page identify the County site, a Government Jobs category named County Jobs, and distinct Sheriff/Constable employment forms. The exact County Jobs category destination and vacancy freshness are not established from indexed evidence. Preserve the separate office channels and verify employer parentage per role; exclude Panola College, cities, schools, hospital, and appraisal district. robots.txt returned parseable HTTP 200, disallows administrative/search/map/RSS paths, does not list /List.aspx, and specifies a 10-second wildcard crawl delay. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.co.panola.tx.us/List.aspx'},
 '135065':{
  'name':'COUNTY OF PARKER','site':'https://www.parkercountytx.gov/','career':'https://www.parkercountytx.gov/jobs.aspx',
  'evidence':'https://www.parkercountytx.gov/; https://www.parkercountytx.gov/246/Human-Resources; https://www.parkercountytx.gov/jobs.aspx',
  'authority':'Parker County government; official HR and Jobs pages list County departments and Sheriff roles. Preserve elected-office/Sheriff hiring authority and verify whether probation roles belong to a separate CSCD employer; exclude cities, schools, hospital, and appraisal district.',
  'review':'Official Human Resources and Job Opportunities pages describe open County positions across departments. The indexed Jobs page includes current-indexed roles, Sheriff roles, and County department positions; verify each named hiring unit and posting freshness.',
  'status':'official_county_current_job_opportunities_multi_office_robots_200',
  'vendor':'Official Parker County Human Resources and Job Opportunities pages','board':'https://www.parkercountytx.gov/jobs.aspx','type':'official_county_current_jobs_page_multi_office',
  'robots':'200_parseable_path_specific_disallows_10s_delay','snapshot':'tx_county_parker_county_current_robots_2026-11-05.txt','robot_note':'Parker County robots.txt returned HTTP 200 and is parseable. User-agent * disallows administrative, search, map, RSS, calendar, bid, FAQ, and related paths, but does not list /jobs.aspx; Crawl-delay is 10 seconds. No access authorization is inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_role_parentage_unresolved',
  'coverage':'Official County Human Resources and Job Opportunities routes identified, covering County departments and separately labeled Sheriff roles. Robots HTTP 200, 10-second wildcard delay; /jobs.aspx is not listed as disallowed. Terms/access and exact role-level employer parentage remain unresolved. No page or payload fetched.',
  'note':'Official Parker County Human Resources and Job Opportunities pages identify parkercountytx.gov as the current County host and the County jobs route. Search-index evidence shows County department and Sheriff roles and a current jobs index; preserve each named hiring authority and confirm whether probation roles are County or a separate CSCD employer. Exclude cities, schools, hospital, and appraisal district. robots.txt returned parseable HTTP 200, disallows administrative/search/map/RSS/calendar/bid/FAQ paths, does not list /jobs.aspx, and specifies a 10-second wildcard crawl delay. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.parkercountytx.gov/jobs.aspx'},
 '175930':{
  'name':'COUNTY OF PARMER','site':'https://parmercounty.texas.gov/','career':'',
  'evidence':'https://parmercounty.texas.gov/',
  'authority':'Parmer County government. The official homepage exposes “Job opportunity” and “Employment Application” links, but their target paths and hiring-office scope are unresolved.',
  'review':'Official Parmer County homepage is verified and search-indexed with Job opportunity and Employment Application labels. Target URLs and current vacancy status are not exposed in indexed results, so no career URL is counted.',
  'status':'official_county_homepage_employment_links_target_unresolved_robots_200',
  'vendor':'Official Parmer County website; employment link targets unresolved','board':'https://parmercounty.texas.gov/','type':'official_county_homepage_employment_link_targets_unresolved',
  'robots':'200_parseable_wildcard_allows','snapshot':'tx_county_parmer_county_current_robots_2026-11-05.txt','robot_note':'Parmer County robots.txt returned HTTP 200 and contains a wildcard User-agent group with an empty Disallow value; no Crawl-delay is specified. No access authorization is inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_employment_link_targets_unresolved',
  'coverage':'Official County homepage and employment-link labels identified, but target paths are not exposed in indexed results. No explicit careers URL counted. Robots HTTP 200 wildcard group has an empty Disallow and no Crawl-delay. Terms/access unresolved. No page or payload fetched.',
  'note':'The official Parmer County homepage identifies parmercounty.texas.gov and displays “Job opportunity” and “Employment Application” links in indexed results. Exact link targets, hiring-office coverage, and current vacancy status are unresolved; therefore no career URL is counted. robots.txt returned HTTP 200 with an empty Disallow under User-agent * and no Crawl-delay; this is not access permission. Terms and authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://parmercounty.texas.gov/'},
 '175931':{
  'name':'COUNTY OF PECOS','site':'https://www.co.pecos.tx.us/','career':'https://www.co.pecos.tx.us/employment/',
  'evidence':'https://www.co.pecos.tx.us/; https://www.co.pecos.tx.us/employment/',
  'authority':'Pecos County government; the indexed Employment Information page includes County employment information, general application, and current opportunities. Verify the appointing office and distinguish separately administered probation/partner employers.',
  'review':'Official Employment Information page is search-indexed with current employment opportunities and a County general application. Indexed examples include County Auditor and other office channels; freshness and role-level hiring authority require validation.',
  'status':'official_county_employment_page_current_opportunities_multi_office_robots_timeout',
  'vendor':'Official Pecos County Employment Information page','board':'https://www.co.pecos.tx.us/employment/','type':'official_county_employment_page_current_opportunities_multi_office',
  'robots':'request_error_read_timeout_and_dns_failure_alias','snapshot':'','robot_note':'Pecos County robots.txt on www.co.pecos.tx.us timed out; the non-www co.pecos.tx.us hostname failed DNS resolution. No robots rules were obtained or inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_role_parentage_unresolved',
  'coverage':'Official County Employment Information page identified from indexed evidence; it includes County application and current-opportunities sections. The www robots request timed out and non-www alias failed DNS. No rules inferred. Terms/access and role-level employer parentage unresolved. No page or payload fetched.',
  'note':'Official Pecos County Employment Information page is indexed at co.pecos.tx.us/employment and describes County employee information, a general County application, and current employment opportunities. Individual office roles and any separately administered probation/partner employers need parentage review. robots.txt timed out on the www hostname; the non-www alias failed DNS resolution, so no rules were obtained or inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.co.pecos.tx.us/employment/'},
}
def read(path):
 with path.open(encoding='utf-8-sig',newline='') as f:
  r=csv.DictReader(f); return list(r.fieldnames or []),list(r)
def write(path,fields,rows):
 tmp=path.with_suffix(path.suffix+'.tmp')
 with tmp.open('w',encoding='utf-8-sig',newline='') as f:
  w=csv.DictWriter(f,fieldnames=fields,lineterminator='\n'); w.writeheader(); w.writerows(rows)
 try: tmp.replace(path)
 except PermissionError:
  with tmp.open('rb') as source,path.open('wb') as target:
   while chunk:=source.read(1024*1024): target.write(chunk)
  tmp.unlink()
def main():
 path=DATA/'public_employer_discovery_queue_2026.csv'; fields,rows=read(path)
 for cid,c in COUNTIES.items():
  found=[r for r in rows if r['census_unit_id'].strip()==cid]
  if len(found)!=1: raise ValueError(f"Expected one row for {c['name']}; got {len(found)}")
  found[0].update({'official_homepage_candidate':c['site'],'homepage_candidate_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_url_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board'],'board_status':c['status'],'crawl_rules_status':c['robot_note'],'terms_status':c['terms'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','discovery_note':c['note']})
 write(path,fields,rows)
 path=DATA/'public_employer_site_verification_ledger.csv'; fields,rows=read(path); by_id={r['census_unit_id'].strip():r for r in rows}
 for cid,c in COUNTIES.items():
  row={k:'' for k in fields}; row.update({'verification_id':f'TX-COUNTY-AFCOHORT-{cid}','census_unit_id':cid,'state':'TX','entity_name_as_listed':c['name'],'homepage_url':c['site'],'homepage_evidence_urls':c['evidence'],'homepage_verification_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_reviewed_page_urls':c['career'],'career_verification_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board'],'board_status':c['status'],'robots_url':c['site'].rstrip('/')+'/robots.txt','robots_http_status':c['robots'],'robots_snapshot':c['snapshot'],'crawl_rules_status':c['robot_note'],'terms_url':'','terms_status':c['terms'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','verified_on_utc_date':DATE,'evidence_note':c['note']}); by_id[cid]=row
 write(path,fields,list(by_id.values()))
 sp=DATA/'public_sector_source_registry.csv'; sf,sources=read(sp); sb={r['source_id']:r for r in sources}
 tp=DATA/'public_sector_board_test_ledger.csv'; tf,tests=read(tp); tb={r['test_id']:r for r in tests}
 for n,(cid,c) in enumerate(COUNTIES.items()):
  sid='tx_'+c['name'][10:].lower().replace(' ','_')+'_county_career_discovery'; tid=f'PSJ-{357+n:04d}'
  src={k:'' for k in sf}; src.update({'source_id':sid,'scope':'texas_county_government_jobs','source_type':c['type'],'official_source_url':c['source_url'],'source_vintage':'Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched','source_key_or_identifier':f'census-gul-2026:general_purpose_government:{cid}','coverage_and_use':c['coverage'],'official_employer':c['authority'],'official_career_url':c['career'],'vendor_or_tenant':c['vendor'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','parse_status':'search_index_only_robots_reviewed_no_page_or_feed_parse','payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':c['robot_note'],'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':c['status'],'provenance_or_caveat':c['note']}); sb[sid]=src
  test={k:'' for k in tf}; test.update({'test_id':tid,'test_date':DATE,'source_id':sid,'official_employer':c['authority'],'official_career_url':c['career'],'board_source_or_api_url':c['board'],'vendor':c['vendor'],'fetch_method':'official search-index review and robots.txt endpoints only; no career or job page requested','fetch_result':'robots_only_no_career_or_job_page_fetched','parse_result':'not_fetched_no_parse','job_payload_evidence':'no job payload requested or retained','crawl_rules_and_terms_review':c['robot_note']+' Terms and access authorization unresolved.','schedule_viability':'not_tested','board_verification_status':c['status'],'limits_or_next_action':'Resolve terms and access authorization before any career-page request or feed assessment; validate current vacancies, exact employer parentage, and any separated office channel.'}); tb[tid]=test
 write(sp,sf,list(sb.values())); write(tp,tf,list(tb.values()))
 print('Recorded Texas AF-cohort: Panola, Parker, Parmer, and Pecos')
if __name__=='__main__': main()
