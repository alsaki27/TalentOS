"""Record Texas AC-cohort county site and career discovery; only robots endpoints fetched."""
from __future__ import annotations
import csv
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]; DATA=ROOT/'data/public-sector'; DATE='2026-11-05'
COUNTIES={
 '175926':{
  'name':'COUNTY OF MOORE','site':'https://www.co.moore.tx.us/','career':'https://www.co.moore.tx.us/page/moore.jobs.openings',
  'evidence':'https://www.co.moore.tx.us/; https://www.co.moore.tx.us/page/moore.jobs.openings',
  'authority':'Moore County government; the jobs index includes distinct Extension, library, CSCD, Public Defender, and District Attorney channels. Verify employer authority by posting; exclude Moore County Appraisal District and other separate districts.',
  'review':'Official County Employment Opportunities page has a County job application and indexed open positions across multiple office channels; job freshness and the hiring authority of shared programs require confirmation.',
  'status':'official_county_employment_page_multi_office_external_entities_need_parentage_check_robots_404',
  'vendor':'Official Moore County Employment Opportunities page','board':'https://www.co.moore.tx.us/page/moore.jobs.openings','type':'official_county_employment_page_multi_office_channel',
  'robots':'404_html','snapshot':'tx_county_moore_county_current_robots_2026-11-05.txt','robot_note':'Moore County robots.txt returned HTTP 404 HTML; no rules inferred.',
  'terms':'terms_not_reviewed_employer_parentage_access_authorization_and_vacancy_freshness_unresolved',
  'coverage':'Official County Employment Opportunities page identified. It includes Extension and shared judicial channels that need role-level employer confirmation. Robots returned HTTP 404 HTML. Terms/access and posting freshness unresolved. No career or job page fetched.',
  'note':'Official Moore County homepage and County-hosted Employment Opportunities page identify co.moore.tx.us as the current County site and career route. The indexed page shows open positions and a County application but mixes Extension, library, community supervision, Public Defender, and District Attorney channels; confirm statutory or partner employer parentage per position. Exclude appraisal and other separate districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms, access authorization, and posting freshness remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.co.moore.tx.us/page/moore.jobs.openings'},
 '187627':{
  'name':'COUNTY OF MORRIS','site':'https://www.co.morris.tx.us/','career':'https://www.co.morris.tx.us/page/morris.Jobs.Openings',
  'evidence':'https://www.co.morris.tx.us/; https://www.co.morris.tx.us/page/morris.Jobs.Openings',
  'authority':'Morris County government; the indexed page has separate Sheriff and general County application routes and a County Auditor role appointed by district judges. Verify each hiring authority; exclude Morris County Hospital District, cities, schools, and water districts.',
  'review':'Official County Job Postings page distinguishes the Sheriff channel from other areas and currently indexes several roles; freshness and role-level hiring authority are not independently verified.',
  'status':'official_county_jobs_page_sheriff_and_other_channels_freshness_unconfirmed_robots_404',
  'vendor':'Official Morris County Job Postings page','board':'https://www.co.morris.tx.us/page/morris.Jobs.Openings','type':'official_county_jobs_page_sheriff_and_department_channels',
  'robots':'404_html','snapshot':'tx_county_morris_county_current_robots_2026-11-05.txt','robot_note':'Morris County robots.txt returned HTTP 404 HTML; no rules inferred.',
  'terms':'terms_not_reviewed_employer_parentage_access_authorization_and_vacancy_freshness_unresolved',
  'coverage':'Official County Job Postings route identified; page separates general and Sheriff applications. Robots returned HTTP 404 HTML. Terms/access and current vacancy status unresolved. No career or job page fetched.',
  'note':'Official Morris County homepage and Job Postings page identify co.morris.tx.us as the current County site and career route. The indexed page separates Sheriff applications from general County openings and includes roles with distinct appointing/hiring authorities, including County Auditor. Preserve role-level employer boundaries and exclude hospital, city, ISD, and water district employers. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms, access authorization, and vacancy freshness remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.co.morris.tx.us/page/morris.Jobs.Openings'},
 '135060':{
  'name':'COUNTY OF MOTLEY','site':'https://www.co.motley.tx.us/','career':'',
  'evidence':'https://www.co.motley.tx.us/; https://www.co.motley.tx.us/upload/page/10397/Road%20and%20Bridge%20Department....Help%20Wanted.pdf',
  'authority':'Motley County government. An indexed County-hosted Road & Bridge notice is a single-posting lead; Motley County ISD is a separate employer.',
  'review':'Official County homepage verified; a County-hosted Road & Bridge notice is indexed but appears several months old and does not establish a durable career route or current vacancy. No career URL counted.',
  'status':'official_county_homepage_single_road_bridge_notice_stale_no_career_route_robots_404',
  'vendor':'County homepage and historical Road & Bridge notice','board':'https://www.co.motley.tx.us/','type':'official_county_single_job_notice_discovery_only',
  'robots':'404_html','snapshot':'tx_county_motley_county_current_robots_2026-11-05.txt','robot_note':'Motley County robots.txt returned HTTP 404 HTML; no rules inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_posting_freshness_unresolved',
  'coverage':'Official County site verified; an older Road & Bridge notice is retained as discovery evidence only. No durable career route counted. Robots returned HTTP 404 HTML. Terms/access unresolved. No page fetched.',
  'note':'Official Motley County homepage at co.motley.tx.us verifies the current County site. Search-index evidence includes a County-hosted Road & Bridge job notice, but it appears several months old and is a single notice rather than a durable careers route; no career URL is counted. Exclude Motley County ISD. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.co.motley.tx.us/upload/page/10397/Road%20and%20Bridge%20Department....Help%20Wanted.pdf'},
 '175927':{
  'name':'COUNTY OF NACOGDOCHES','site':'https://www.nacogdochesco.gov/','career':'https://www.nacogdochesco.gov/Jobs.aspx',
  'evidence':'https://www.nacogdochesco.gov/; https://www.nacogdochesco.gov/Jobs.aspx; https://co.nacogdoches.tx.us/Downloads/Job%20Application.pdf?v20220331142306=',
  'authority':'Nacogdoches County government; County jobs portal covers County offices, while the Sheriff also has a separate hiring route. Exclude Nacogdoches County Hospital District, City of Nacogdoches, NISD, and Texas A&M/Prairie View A&M Extension roles.',
  'review':'Official County site and Jobs module are current. Search-indexed County job page shows a County Jobs category; external application destination and live posting parentage were not checked.',
  'status':'official_county_jobs_module_current_host_corrected_robots_parseable_10s',
  'vendor':'Official Nacogdoches County Jobs module; external destination unresolved','board':'https://www.nacogdochesco.gov/Jobs.aspx','type':'official_county_civicengage_jobs_module',
  'robots':'200_parseable_path_disallows_10s','snapshot':'tx_county_nacogdoches_county_current_robots_2026-11-05.txt','robot_note':'Nacogdoches County robots HTTP 200 is parseable, has path-specific system/search disallows and a 10-second wildcard crawl delay. No disallow is observed for /Jobs.aspx. Terms and access authorization remain unresolved.',
  'terms':'terms_not_reviewed_access_authorization_and_posting_parentage_unresolved',
  'coverage':'Official County Jobs module identified on current County host. Robots HTTP 200 has path-specific disallows and a 10-second delay; no disallow observed for /Jobs.aspx. External application destination and role-level parentage unresolved. No page or payload fetched.',
  'note':'Official Nacogdoches County homepage and Jobs module identify nacogdochesco.gov as the current County site and career route, correcting the Census-era co.nacogdoches.tx.us candidate. Search-index evidence distinguishes a County Jobs category and the Sheriff office has a separate recruitment route. Preserve County/Sheriff parentage; exclude City of Nacogdoches, NISD, hospital district, and Texas A&M/Prairie View A&M Extension employers. County robots.txt is parseable HTTP 200 with selected path disallows and a 10-second wildcard delay; no disallow is observed for /Jobs.aspx. Terms, access authorization, posting parentage, and vacancy freshness remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.nacogdochesco.gov/Jobs.aspx'},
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
  row={k:'' for k in fields}; row.update({'verification_id':f'TX-COUNTY-ACCOHORT-{cid}','census_unit_id':cid,'state':'TX','entity_name_as_listed':c['name'],'homepage_url':c['site'],'homepage_evidence_urls':c['evidence'],'homepage_verification_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_reviewed_page_urls':c['career'],'career_verification_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board'],'board_status':c['status'],'robots_url':c['site'].rstrip('/')+'/robots.txt','robots_http_status':c['robots'],'robots_snapshot':c['snapshot'],'crawl_rules_status':c['robot_note'],'terms_url':'','terms_status':c['terms'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','verified_on_utc_date':DATE,'evidence_note':c['note']}); by_id[cid]=row
 write(path,fields,list(by_id.values()))
 sp=DATA/'public_sector_source_registry.csv'; sf,sources=read(sp); sb={r['source_id']:r for r in sources}
 tp=DATA/'public_sector_board_test_ledger.csv'; tf,tests=read(tp); tb={r['test_id']:r for r in tests}
 for n,(cid,c) in enumerate(COUNTIES.items()):
  sid='tx_'+c['name'][10:].lower().replace(' ','_')+'_county_career_discovery'; tid=f'PSJ-{345+n:04d}'
  src={k:'' for k in sf}; src.update({'source_id':sid,'scope':'texas_county_government_jobs','source_type':c['type'],'official_source_url':c['source_url'],'source_vintage':'Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched','source_key_or_identifier':f'census-gul-2026:general_purpose_government:{cid}','coverage_and_use':c['coverage'],'official_employer':c['authority'],'official_career_url':c['career'],'vendor_or_tenant':c['vendor'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','parse_status':'search_index_only_robots_reviewed_no_page_or_feed_parse','payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':c['robot_note'],'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':c['status'],'provenance_or_caveat':c['note']}); sb[sid]=src
  test={k:'' for k in tf}; test.update({'test_id':tid,'test_date':DATE,'source_id':sid,'official_employer':c['authority'],'official_career_url':c['career'],'board_source_or_api_url':c['board'],'vendor':c['vendor'],'fetch_method':'official search-index review and robots.txt endpoints only; no career or job page requested','fetch_result':'robots_only_no_career_or_job_page_fetched','parse_result':'not_fetched_no_parse','job_payload_evidence':'no job payload requested or retained','crawl_rules_and_terms_review':c['robot_note']+' Terms and access authorization unresolved.','schedule_viability':'not_tested','board_verification_status':c['status'],'limits_or_next_action':'Resolve terms and access authorization before any career-page request or feed assessment; verify employer parentage and vacancy freshness before integration.'}); tb[tid]=test
 write(sp,sf,list(sb.values())); write(tp,tf,list(tb.values()))
 print('Recorded Texas AC-cohort: Moore, Morris, Motley, and Nacogdoches')
if __name__=='__main__': main()
