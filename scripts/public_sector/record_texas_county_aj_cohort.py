"""Record Texas AJ-cohort county career discovery; only robots endpoints fetched."""
from __future__ import annotations
import csv
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]; DATA=ROOT/'data/public-sector'; DATE='2026-11-05'
COUNTIES={
 '135068':{
  'name':'COUNTY OF RUNNELS','site':'https://www.runnelscounty.org/','career':'',
  'evidence':'https://www.runnelscounty.org/; https://www.runnelscounty.org/upload/page/5998/docs/Dispatch/11.10.25%20Dispatch%20Job%20Opening.pdf; https://newtools.cira.state.tx.us/upload/page/5996/docs/COUNTYJUDGEAPP.pdf',
  'authority':'Runnels County government; the current County domain is runnelscounty.org, superseding the Census-era co.runnels.tx.us candidate. Indexed job material is limited to individual position/application leads; no durable County careers index is verified.',
  'review':'Official County homepage and isolated County employment materials are indexed. A 2025 dispatch notice and older CIRA-hosted County application are single-item/form leads, not a current County-wide job board; no career URL is counted.',
  'status':'official_county_site_single_posting_and_application_leads_no_durable_career_route_robots_404',
  'vendor':'Official Runnels County website; stale single-posting and CIRA application leads only','board':'https://www.runnelscounty.org/','type':'official_county_site_no_durable_career_route_found',
  'robots':'404_html','snapshot':'tx_county_runnels_county_current_robots_2026-11-05.txt','robot_note':'Runnels County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_durable_career_route_unresolved',
  'coverage':'Official County site identified on current runnelscounty.org host. Indexed job evidence consists of a single 2025 posting and an older application form; no durable careers index found. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
  'note':'Official Runnels County homepage and external government directory evidence identify runnelscounty.org as the current County site, superseding the Census-era co.runnels.tx.us candidate. Indexed County employment material is limited to a 2025 dispatch notice and an older CIRA-hosted County Judge application; these are single-position/form leads, not a current durable career index, and no career URL is counted. Exclude the Runnels Central Appraisal District as a separate employer. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.runnelscounty.org/'},
 '113518':{
  'name':'COUNTY OF RUSK','site':'https://www.ruskcountytx.gov/','career':'https://www.ruskcountytx.gov/page/Jobs.Openings',
  'evidence':'https://www.ruskcountytx.gov/; https://www.ruskcountytx.gov/page/Jobs.Openings; https://www.ruskcountytx.gov/upload/page/2810/docs/Treasurer/HandbookPosting/Employee%20Handbook_2020.pdf',
  'authority':'Rusk County government; current County homepage and Jobs page use ruskcountytx.gov, superseding the Census-era co.rusk.tx.us candidate. The Jobs page includes Sheriff and Juvenile Probation channels; confirm appointing authority and whether probation roles belong to a separate CSCD. Exclude Rusk ISD, appraisal district, cities, hospital, and other special districts.',
  'review':'Official County Job Openings page identifies current County postings and a separate Sheriff route. Indexed Juvenile Probation items require employer-parentage validation; posting freshness and completeness remain to be checked.',
  'status':'official_county_job_openings_page_sheriff_probation_parentage_review_robots_404',
  'vendor':'Official Rusk County Job Openings page; separate Sheriff channel','board':'https://www.ruskcountytx.gov/page/Jobs.Openings','type':'official_county_jobs_openings_page_separate_sheriff_and_probation_channels',
  'robots':'404_html','snapshot':'tx_county_rusk_county_current_robots_2026-11-05.txt','robot_note':'Rusk County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_probation_parentage_unresolved',
  'coverage':'Official current County Job Openings route identified with County, Sheriff, and Juvenile Probation leads. Verify probation employer parentage and role freshness. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
  'note':'Official Rusk County homepage and Job Openings route identify ruskcountytx.gov as the current County site and employment index, superseding the Census-era co.rusk.tx.us candidate. The indexed route includes County postings and a separate Sheriff channel; Juvenile Probation leads require confirmation of statutory employer/appointing authority and any CSCD relationship. Exclude Rusk ISD, appraisal district, cities, hospital, and other special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms, access authorization, posting freshness, and coverage remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.ruskcountytx.gov/page/Jobs.Openings'},
 '175937':{
  'name':'COUNTY OF SABINE','site':'https://www.co.sabine.tx.us/','career':'https://www.co.sabine.tx.us/page/sabine.Jobs.Openings',
  'evidence':'https://www.co.sabine.tx.us/page/sabine.Jobs.Openings; https://www.co.sabine.tx.us/',
  'authority':'Sabine County government; official County Job Openings route is County-hosted. Confirm office-level appointing authority and distinguish any separately administered Sheriff, emergency services, school, hospital, or appraisal-district employers.',
  'review':'Official County Jobs Openings page is current-indexed with employment application and multiple County job leads. Current status, office-level hiring authority, and coverage completeness should be rechecked before use.',
  'status':'official_county_jobs_openings_page_current_indexed_multi_office_robots_404',
  'vendor':'Official Sabine County Jobs Openings page','board':'https://www.co.sabine.tx.us/page/sabine.Jobs.Openings','type':'official_county_jobs_openings_page',
  'robots':'404_html','snapshot':'tx_county_sabine_county_current_robots_2026-11-05.txt','robot_note':'Sabine County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_role_parentage_unresolved',
  'coverage':'Official County Jobs Openings route identified with current-indexed County employment leads. Verify status, hiring authority, and completeness. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
  'note':'Official Sabine County homepage and Jobs Openings page identify co.sabine.tx.us as the County site and employment route. The indexed page shows County job and application links; listing freshness, full office coverage, and appointing authority remain to be rechecked. Distinguish separate Sheriff, emergency services, school, hospital, and appraisal-district employers. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.co.sabine.tx.us/page/sabine.Jobs.Openings'},
 '209537':{
  'name':'COUNTY OF SAN AUGUSTINE','site':'https://www.co.san-augustine.tx.us/','career':'',
  'evidence':'https://www.co.san-augustine.tx.us/upload/page/10624/docs/pct1job.pdf; https://www.co.san-augustine.tx.us/upload/page/10663/San%20Augustine%20County%20Elections%20Office%20Job%20Opportunity.pdf',
  'authority':'San Augustine County government; official County-hosted employment notices verify the County employer and current host. Indexed evidence contains isolated precinct/elections notices but no durable County-wide careers route. Exclude the City of San Augustine, school districts, hospital, and appraisal district.',
  'review':'Official County-hosted precinct and Elections Office employment notices are indexed, but they are isolated office-level postings, not a durable careers index. No career URL is counted; freshness is not established.',
  'status':'official_county_site_isolated_office_notices_no_durable_career_route_robots_404',
  'vendor':'Official San Augustine County-hosted employment notices; no durable career index identified','board':'https://www.co.san-augustine.tx.us/','type':'official_county_site_isolated_job_notices_no_career_index',
  'robots':'404_html','snapshot':'tx_county_san_augustine_county_current_robots_2026-11-05.txt','robot_note':'San Augustine County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_durable_career_route_unresolved',
  'coverage':'Official County employment notices identify office-specific hiring, but no durable County career index was found in indexed search. City employment pages are a separate employer. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
  'note':'Official San Augustine County-hosted employment notices identify the County employer and County site host, but indexed evidence consists of isolated precinct and Elections Office notices rather than a durable County-wide career route; no career URL is counted. Do not confuse City of San Augustine job pages with County employment. Exclude school districts, hospital, and appraisal district. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.co.san-augustine.tx.us/'},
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
  row={k:'' for k in fields}; row.update({'verification_id':f'TX-COUNTY-AJCOHORT-{cid}','census_unit_id':cid,'state':'TX','entity_name_as_listed':c['name'],'homepage_url':c['site'],'homepage_evidence_urls':c['evidence'],'homepage_verification_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_reviewed_page_urls':c['career'],'career_verification_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board'],'board_status':c['status'],'robots_url':c['site'].rstrip('/')+'/robots.txt','robots_http_status':c['robots'],'robots_snapshot':c['snapshot'],'crawl_rules_status':c['robot_note'],'terms_url':'','terms_status':c['terms'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','verified_on_utc_date':DATE,'evidence_note':c['note']}); by_id[cid]=row
 write(path,fields,list(by_id.values()))
 sp=DATA/'public_sector_source_registry.csv'; sf,sources=read(sp); sb={r['source_id']:r for r in sources}
 tp=DATA/'public_sector_board_test_ledger.csv'; tf,tests=read(tp); tb={r['test_id']:r for r in tests}
 for n,(cid,c) in enumerate(COUNTIES.items()):
  sid='tx_'+c['name'][10:].lower().replace(' ','_')+'_county_career_discovery'; tid=f'PSJ-{373+n:04d}'
  src={k:'' for k in sf}; src.update({'source_id':sid,'scope':'texas_county_government_jobs','source_type':c['type'],'official_source_url':c['source_url'],'source_vintage':'Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched','source_key_or_identifier':f'census-gul-2026:general_purpose_government:{cid}','coverage_and_use':c['coverage'],'official_employer':c['authority'],'official_career_url':c['career'],'vendor_or_tenant':c['vendor'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','parse_status':'search_index_only_robots_reviewed_no_page_or_feed_parse','payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':c['robot_note'],'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':c['status'],'provenance_or_caveat':c['note']}); sb[sid]=src
  test={k:'' for k in tf}; test.update({'test_id':tid,'test_date':DATE,'source_id':sid,'official_employer':c['authority'],'official_career_url':c['career'],'board_source_or_api_url':c['board'],'vendor':c['vendor'],'fetch_method':'official search-index review and robots.txt endpoints only; no career or job page requested','fetch_result':'robots_only_no_career_or_job_page_fetched','parse_result':'not_fetched_no_parse','job_payload_evidence':'no job payload requested or retained','crawl_rules_and_terms_review':c['robot_note']+' Terms and access authorization unresolved.','schedule_viability':'not_tested','board_verification_status':c['status'],'limits_or_next_action':'Resolve terms and access authorization before any career-page request or feed assessment; validate current vacancies, exact employer parentage, and any separated office channel.'}); tb[tid]=test
 write(sp,sf,list(sb.values())); write(tp,tf,list(tb.values()))
 print('Recorded Texas AJ-cohort: Runnels, Rusk, Sabine, and San Augustine')
if __name__=='__main__': main()
