"""Record Texas AE-cohort county career discovery; only robots endpoints fetched."""
from __future__ import annotations
import csv
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]; DATA=ROOT/'data/public-sector'; DATE='2026-11-05'
COUNTIES={
 '135062':{
  'name':'COUNTY OF OCHILTREE','site':'https://www.co.ochiltree.tx.us/','career':'https://www.co.ochiltree.tx.us/page/ochiltree.Jobs.Openings',
  'evidence':'https://www.co.ochiltree.tx.us/; https://www.co.ochiltree.tx.us/page/ochiltree.Jobs.Openings; https://www.co.ochiltree.tx.us/upload/page/7510/Updated%20OC%20Employee%20Handbook.pdf',
  'authority':'Ochiltree County government; the County Employment page directs users to separate county-office pages for current openings. Exclude Ochiltree Hospital District and shared judicial/CSCD employers.',
  'review':'Official County Jobs Openings route states that current opportunities may also appear on individual office pages; this index does not establish a complete County vacancy list.',
  'status':'official_county_jobs_index_office_specific_follow_up_required_robots_404',
  'vendor':'Official Ochiltree County Jobs Openings index','board':'https://www.co.ochiltree.tx.us/page/ochiltree.Jobs.Openings','type':'official_county_jobs_page_office_specific_channels',
  'robots':'404_html','snapshot':'tx_county_ochiltree_county_current_robots_2026-11-05.txt','robot_note':'Ochiltree County robots.txt returned HTTP 404 HTML; no rules inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_office_level_coverage_unresolved',
  'coverage':'Official County Jobs index identified and advises checking each office page for current openings. Hospital District and shared judicial employers excluded. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
  'note':'Official Ochiltree County homepage, Jobs Openings page, and County employee handbook identify co.ochiltree.tx.us as the current County site and career index. The indexed Jobs page explicitly directs applicants to check each County office page for current openings, so this is not a complete County-wide vacancy list. Exclude the Hospital District and verify shared judicial/CSCD employer parentage. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.co.ochiltree.tx.us/page/ochiltree.Jobs.Openings'},
 '135063':{
  'name':'COUNTY OF OLDHAM','site':'https://www.co.oldham.tx.us/','career':'https://www.co.oldham.tx.us/page/Jobs.Openings',
  'evidence':'https://www.co.oldham.tx.us/; https://www.co.oldham.tx.us/page/Jobs.Openings',
  'authority':'Oldham County government. Search-index evidence on the Job Openings route is for a Texas DPS driver-license position (a State of Texas employer), not County employment; separately verify County hiring authority.',
  'review':'Official County homepage links Job Openings. The indexed Job Openings page currently shows only a Texas DPS position with an application window of Jan. 6–21, 2026, which is closed and not a County employer posting. No current County vacancy is established.',
  'status':'official_county_jobs_page_state_dps_lead_closed_no_current_county_vacancy_robots_404',
  'vendor':'Official Oldham County Job Openings page; indexed DPS link is State of Texas','board':'https://www.co.oldham.tx.us/page/Jobs.Openings','type':'official_county_jobs_index_no_current_county_role_verified',
  'robots':'404_html','snapshot':'tx_county_oldham_county_current_robots_2026-11-05.txt','robot_note':'Oldham County robots.txt returned HTTP 404 HTML; no rules inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_county_vacancy_status_unresolved',
  'coverage':'Official County Job Openings route identified, but the indexed hiring item is an expired State DPS position, not a County vacancy. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
  'note':'Official Oldham County homepage and Job Openings page verify co.oldham.tx.us and a County job-index route. The current indexed item is a Texas Department of Public Safety driver-license position with an application window of January 6–21, 2026; that is a State employer and the window is closed, so it is not retained as County vacancy evidence. County current vacancy status remains unknown. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.co.oldham.tx.us/page/Jobs.Openings'},
 '175929':{
  'name':'COUNTY OF ORANGE','site':'https://www.co.orange.tx.us/','career':'https://www.co.orange.tx.us/jobs/1911/',
  'evidence':'https://www.co.orange.tx.us/; https://www.co.orange.tx.us/jobs/1911/; https://www.co.orange.tx.us/media/Human%20Resources/20250911%20COMPLETE%20HR%20POLICY.pdf',
  'authority':'Orange County, Texas government; the Jobs page covers County departments including Sheriff, Road & Bridge, Parks, Expo, and Adult Probation channels. Confirm CSCD or partner employer status by role; exclude municipalities, school districts, hospital, and appraisal district.',
  'review':'Official County Current Job Postings page lists County openings across offices and departments. Search-indexed listing freshness is current, but each role’s hiring authority must be confirmed.',
  'status':'official_county_current_job_postings_multi_office_robots_parseable',
  'vendor':'Official Orange County, Texas Current Job Postings page','board':'https://www.co.orange.tx.us/jobs/1911/','type':'official_county_current_job_postings_page_multi_office',
  'robots':'200_parseable_path_specific_search_disallow','snapshot':'tx_county_orange_county_current_robots_2026-11-05.txt','robot_note':'Orange County robots HTTP 200 is parseable, allows /, and disallows query patterns used for search. The /jobs/1911/ path is not listed as disallowed. No crawl delay is specified. Terms and access authorization remain unresolved.',
  'terms':'terms_not_reviewed_role_level_employer_parentage_and_access_authorization_unresolved',
  'coverage':'Official County Current Job Postings route identified. Robots HTTP 200 allows general paths and disallows search query patterns; /jobs/1911/ is not listed. No crawl delay specified. Terms/access and role-level parentage unresolved. No page or payload fetched.',
  'note':'Official Orange County, Texas homepage, Current Job Postings page, and HR policy identify co.orange.tx.us as the County site and careers route. The indexed Jobs page lists multiple County office and department channels; verify that each posting belongs to the County rather than a shared CSCD or separate partner. Exclude cities, schools, hospital, and appraisal district. robots.txt is parseable HTTP 200, allows /, and disallows query patterns used for search; /jobs/1911/ is not listed as disallowed and no crawl delay is specified. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.co.orange.tx.us/jobs/1911/'},
 '135064':{
  'name':'COUNTY OF PALO PINTO','site':'https://www.co.palo-pinto.tx.us/','career':'https://www.co.palo-pinto.tx.us/page/Jobs.Openings',
  'evidence':'https://www.co.palo-pinto.tx.us/page/homepage; https://www.co.palo-pinto.tx.us/page/Jobs.Openings; https://newtools.cira.state.tx.us/page/palopinto.Jobs.Openings',
  'authority':'Palo Pinto County government; County Jobs index mixes County offices and Sheriff channel. Preserve office and Sheriff hiring authority; exclude Palo Pinto General Hospital, Palo Pinto ISD, and separate ESDs.',
  'review':'Current official County Employment Opportunities page lists County-office notices and Sheriff roles; postings use separate County office and Sheriff application instructions. Freshness varies by indexed item.',
  'status':'official_county_employment_page_current_multi_office_sheriff_channels_robots_404',
  'vendor':'Official Palo Pinto County Employment Opportunities pages','board':'https://www.co.palo-pinto.tx.us/page/Jobs.Openings','type':'official_county_jobs_page_multi_office_and_sheriff_channels',
  'robots':'404_html_county_and_cira_hosts','snapshot':'tx_county_palo_pinto_county_current_robots_2026-11-05.txt; tx_county_palo_pinto_cira_current_robots_2026-11-05.txt','robot_note':'Palo Pinto County host and newtools.cira.state.tx.us robots endpoints returned HTTP 404 HTML; no rules inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_posting_freshness_unresolved',
  'coverage':'Official County Employment Opportunities route identified and indexed with County-office and Sheriff notices. Both County and CIRA robots endpoints returned HTTP 404 HTML. Terms/access and posting freshness unresolved. No page or payload fetched.',
  'note':'Official Palo Pinto County homepage, County-hosted Job Openings page, and CIRA-hosted Employment Opportunities page identify the County employment route and separate office/Sheriff channels. Indexed items vary in age; do not treat every notice as current. Exclude Palo Pinto General Hospital, ISD, and separate ESDs. robots.txt returned HTTP 404 HTML on both the County host and CIRA host; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.co.palo-pinto.tx.us/page/Jobs.Openings'},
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
  row={k:'' for k in fields}; row.update({'verification_id':f'TX-COUNTY-AECOHORT-{cid}','census_unit_id':cid,'state':'TX','entity_name_as_listed':c['name'],'homepage_url':c['site'],'homepage_evidence_urls':c['evidence'],'homepage_verification_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_reviewed_page_urls':c['career'],'career_verification_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board'],'board_status':c['status'],'robots_url':c['site'].rstrip('/')+'/robots.txt','robots_http_status':c['robots'],'robots_snapshot':c['snapshot'],'crawl_rules_status':c['robot_note'],'terms_url':'','terms_status':c['terms'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','verified_on_utc_date':DATE,'evidence_note':c['note']}); by_id[cid]=row
 write(path,fields,list(by_id.values()))
 sp=DATA/'public_sector_source_registry.csv'; sf,sources=read(sp); sb={r['source_id']:r for r in sources}
 tp=DATA/'public_sector_board_test_ledger.csv'; tf,tests=read(tp); tb={r['test_id']:r for r in tests}
 for n,(cid,c) in enumerate(COUNTIES.items()):
  sid='tx_'+c['name'][10:].lower().replace(' ','_')+'_county_career_discovery'; tid=f'PSJ-{353+n:04d}'
  src={k:'' for k in sf}; src.update({'source_id':sid,'scope':'texas_county_government_jobs','source_type':c['type'],'official_source_url':c['source_url'],'source_vintage':'Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched','source_key_or_identifier':f'census-gul-2026:general_purpose_government:{cid}','coverage_and_use':c['coverage'],'official_employer':c['authority'],'official_career_url':c['career'],'vendor_or_tenant':c['vendor'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','parse_status':'search_index_only_robots_reviewed_no_page_or_feed_parse','payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':c['robot_note'],'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':c['status'],'provenance_or_caveat':c['note']}); sb[sid]=src
  test={k:'' for k in tf}; test.update({'test_id':tid,'test_date':DATE,'source_id':sid,'official_employer':c['authority'],'official_career_url':c['career'],'board_source_or_api_url':c['board'],'vendor':c['vendor'],'fetch_method':'official search-index review and robots.txt endpoints only; no career or job page requested','fetch_result':'robots_only_no_career_or_job_page_fetched','parse_result':'not_fetched_no_parse','job_payload_evidence':'no job payload requested or retained','crawl_rules_and_terms_review':c['robot_note']+' Terms and access authorization unresolved.','schedule_viability':'not_tested','board_verification_status':c['status'],'limits_or_next_action':'Resolve terms and access authorization before any career-page request or feed assessment; validate current vacancies, exact employer parentage, and any separated office channel.'}); tb[tid]=test
 write(sp,sf,list(sb.values())); write(tp,tf,list(tb.values()))
 print('Recorded Texas AE-cohort: Ochiltree, Oldham, Orange, and Palo Pinto')
if __name__=='__main__': main()
