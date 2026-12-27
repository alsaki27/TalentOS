"""Record Texas AG-cohort county career discovery; only robots endpoints fetched."""
from __future__ import annotations
import csv
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]; DATA=ROOT/'data/public-sector'; DATE='2026-11-05'
COUNTIES={
 '113516':{
  'name':'COUNTY OF POLK','site':'https://www.polktx.gov/','career':'https://www.polktx.gov/376/Employment',
  'evidence':'https://www.polktx.gov/; https://www.polktx.gov/376/Employment; https://www.polktx.gov/328/Human-Resources',
  'authority':'Polk County government; official County HR and Employment pages route applicants to an Applicant Access Portal, whose destination is unresolved. Preserve separate law-enforcement forms and Sheriff channels; verify exact appointing office per role and exclude cities, schools, hospital, tribal employers, and appraisal district.',
  'review':'Official County Employment page describes posted County openings and application procedures and links to an Applicant Access Portal. Portal destination and vacancy freshness are not verified. Sheriff/law-enforcement application instructions are separate.',
  'status':'official_county_employment_route_external_portal_destination_unresolved_robots_200',
  'vendor':'Official Polk County HR and Employment pages; external Applicant Access Portal destination unresolved','board':'https://www.polktx.gov/376/Employment','type':'official_county_employment_route_external_portal_unresolved',
  'robots':'200_parseable_path_specific_10s_delay','snapshot':'tx_county_polk_county_current_robots_2026-11-05.txt','robot_note':'Polk County robots.txt at polktx.gov returned HTTP 200 and is parseable. User-agent * has administrative, search, map, RSS, and system-path disallows and a 10-second crawl delay; /376/Employment is not listed as disallowed. No access authorization is inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_external_portal_destination_unresolved',
  'coverage':'Official County Employment and Human Resources routes identified on the current polktx.gov host. Applicant Access Portal destination unresolved; law-enforcement application instructions are separate. Robots HTTP 200, parseable, 10-second wildcard delay; County Employment path not listed as disallowed. Terms/access unresolved. No page or payload fetched.',
  'note':'Official Polk County Human Resources and Employment pages verify polktx.gov as the current County site and document County employment. The County Employment page links to an Applicant Access Portal, but indexed evidence does not expose the destination. Preserve the separate law-enforcement application instructions and Sheriff channel; verify hiring authority for each office. Exclude cities, schools, hospital, tribal employers, and appraisal district. The Census-era co.polk.tx.us candidate has been superseded by the current County site. robots.txt returned parseable HTTP 200, has path-specific administrative/search/map/RSS/system disallows and a 10-second wildcard crawl delay; /376/Employment is not listed as disallowed. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.polktx.gov/376/Employment'},
 '135066':{
  'name':'COUNTY OF POTTER','site':'https://www.co.potter.tx.us/','career':'https://www.co.potter.tx.us/page/Jobs.Openings',
  'evidence':'https://www.co.potter.tx.us/; https://www.co.potter.tx.us/page/Jobs.Openings; https://www.co.potter.tx.us/page/Online.Directory',
  'authority':'Potter County government; the County Jobs page describes County classified employment and separate Sheriff and Community Supervision & Corrections Department (CSCD) channels. Verify DA/Public Defender and CSCD legal employer/appointing authority by posting; exclude cities, schools, hospital, and appraisal district.',
  'review':'Official County Job Openings page describes weekly classified-job announcements and a County application. The index also identifies separate Sheriff and CSCD employment channels. Role freshness and DA/Public Defender hiring parentage need validation.',
  'status':'official_county_jobs_page_separate_sheriff_cscd_channels_robots_404',
  'vendor':'Official Potter County Job Openings page; Sheriff and CSCD channels are separate','board':'https://www.co.potter.tx.us/page/Jobs.Openings','type':'official_county_jobs_page_multi_office_separate_sheriff_cscd',
  'robots':'404_html','snapshot':'tx_county_potter_county_current_robots_2026-11-05.txt','robot_note':'Potter County robots.txt returned HTTP 404 with a large HTML error page; no rules were obtained or inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_office_employer_parentage_unresolved',
  'coverage':'Official County Job Openings index identified. It separates Sheriff and CSCD application channels; DA/Public Defender and other office parentage require role review. Robots returned HTTP 404 HTML. Terms/access and freshness unresolved. No page or payload fetched.',
  'note':'Official Potter County homepage, Job Openings page, and department directory identify co.potter.tx.us as the County site and careers route. The indexed page describes weekly classified-job announcements, a County application, and separate Sheriff and CSCD processes. Verify the statutory hiring authority for DA/Public Defender, probation/CSCD, and other named offices; exclude cities, schools, hospital, and appraisal district. robots.txt returned HTTP 404 with a large HTML error page; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.co.potter.tx.us/page/Jobs.Openings'},
 '194120':{
  'name':'COUNTY OF PRESIDIO','site':'https://www.co.presidio.tx.us/','career':'https://www.co.presidio.tx.us/page/presidio.jobs.openings',
  'evidence':'https://www.co.presidio.tx.us/; https://www.co.presidio.tx.us/page/presidio.jobs.openings; https://www.co.presidio.tx.us/page/presidio.County.Forms.Policy',
  'authority':'Presidio County government; County Job Openings and Employment Application routes are County-hosted. Preserve separate Sheriff and elected-office hiring processes and confirm statutory appointing authority per role; exclude the City of Presidio, school districts, hospital, utility systems, and appraisal district.',
  'review':'Official County Job Openings route and Employment Application are identified on co.presidio.tx.us. Separate Sheriff materials exist; listing completeness and vacancy freshness remain unresolved.',
  'status':'official_county_jobs_openings_page_and_application_robots_404',
  'vendor':'Official Presidio County Job Openings and Employment Application pages','board':'https://www.co.presidio.tx.us/page/presidio.jobs.openings','type':'official_county_jobs_openings_page_and_application',
  'robots':'404_html','snapshot':'tx_county_presidio_county_current_robots_2026-11-05.txt','robot_note':'Presidio County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_office_level_coverage_unresolved',
  'coverage':'Official County Job Openings and Employment Application routes identified. Countywide completeness, role freshness, and separate Sheriff/elected-office channels require follow-up. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
  'note':'Official Presidio County homepage, County Job Openings route, and County Forms/Policy page identify co.presidio.tx.us as the current County site and employment routes. The Sheriff has a separate employment channel; preserve it and verify role-level appointing authority. Exclude the City of Presidio, school districts, hospital, utility systems, and appraisal district. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms, access authorization, listing completeness, and freshness remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.co.presidio.tx.us/page/presidio.jobs.openings'},
 '175932':{
  'name':'COUNTY OF RAINS','site':'https://www.co.rains.tx.us/','career':'https://www.co.rains.tx.us/page/rains.Jobs.Openings',
  'evidence':'https://www.co.rains.tx.us/page/rains.Jobs.Openings; https://www.co.rains.tx.us/',
  'authority':'Rains County government; official County Jobs page provides a general County employment application and a separate Sheriff law-enforcement application. Confirm appointing authority per role; exclude Rains ISD, cities, hospital, and appraisal district.',
  'review':'Official County Jobs page identifies a general County application and separate Sheriff application/role channel. Search-index evidence is months old, so current vacancy status and coverage are unconfirmed.',
  'status':'official_county_jobs_page_separate_sheriff_channel_freshness_unconfirmed_robots_404',
  'vendor':'Official Rains County Jobs Openings page','board':'https://www.co.rains.tx.us/page/rains.Jobs.Openings','type':'official_county_jobs_page_separate_sheriff_channel',
  'robots':'404_html','snapshot':'tx_county_rains_county_current_robots_2026-11-05.txt','robot_note':'Rains County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_vacancy_freshness_unresolved',
  'coverage':'Official County Jobs page identified with general County and separate Sheriff application channels. Indexed evidence is months old; current vacancy status and completeness are unknown. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
  'note':'Official Rains County Job Openings page identifies co.rains.tx.us and distinguishes a general County employment application from a Sheriff law-enforcement application. Indexed evidence is months old; do not infer that any displayed or referenced role remains open. Confirm appointing authority per role and exclude Rains ISD, cities, hospital, and appraisal district. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.co.rains.tx.us/page/rains.Jobs.Openings'},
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
  row={k:'' for k in fields}; row.update({'verification_id':f'TX-COUNTY-AGCOHORT-{cid}','census_unit_id':cid,'state':'TX','entity_name_as_listed':c['name'],'homepage_url':c['site'],'homepage_evidence_urls':c['evidence'],'homepage_verification_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_reviewed_page_urls':c['career'],'career_verification_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board'],'board_status':c['status'],'robots_url':c['site'].rstrip('/')+'/robots.txt','robots_http_status':c['robots'],'robots_snapshot':c['snapshot'],'crawl_rules_status':c['robot_note'],'terms_url':'','terms_status':c['terms'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','verified_on_utc_date':DATE,'evidence_note':c['note']}); by_id[cid]=row
 write(path,fields,list(by_id.values()))
 sp=DATA/'public_sector_source_registry.csv'; sf,sources=read(sp); sb={r['source_id']:r for r in sources}
 tp=DATA/'public_sector_board_test_ledger.csv'; tf,tests=read(tp); tb={r['test_id']:r for r in tests}
 for n,(cid,c) in enumerate(COUNTIES.items()):
  sid='tx_'+c['name'][10:].lower().replace(' ','_')+'_county_career_discovery'; tid=f'PSJ-{361+n:04d}'
  src={k:'' for k in sf}; src.update({'source_id':sid,'scope':'texas_county_government_jobs','source_type':c['type'],'official_source_url':c['source_url'],'source_vintage':'Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched','source_key_or_identifier':f'census-gul-2026:general_purpose_government:{cid}','coverage_and_use':c['coverage'],'official_employer':c['authority'],'official_career_url':c['career'],'vendor_or_tenant':c['vendor'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','parse_status':'search_index_only_robots_reviewed_no_page_or_feed_parse','payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':c['robot_note'],'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':c['status'],'provenance_or_caveat':c['note']}); sb[sid]=src
  test={k:'' for k in tf}; test.update({'test_id':tid,'test_date':DATE,'source_id':sid,'official_employer':c['authority'],'official_career_url':c['career'],'board_source_or_api_url':c['board'],'vendor':c['vendor'],'fetch_method':'official search-index review and robots.txt endpoints only; no career or job page requested','fetch_result':'robots_only_no_career_or_job_page_fetched','parse_result':'not_fetched_no_parse','job_payload_evidence':'no job payload requested or retained','crawl_rules_and_terms_review':c['robot_note']+' Terms and access authorization unresolved.','schedule_viability':'not_tested','board_verification_status':c['status'],'limits_or_next_action':'Resolve terms and access authorization before any career-page request or feed assessment; validate current vacancies, exact employer parentage, and any separated office channel.'}); tb[tid]=test
 write(sp,sf,list(sb.values())); write(tp,tf,list(tb.values()))
 print('Recorded Texas AG-cohort: Polk, Potter, Presidio, and Rains')
if __name__=='__main__': main()
