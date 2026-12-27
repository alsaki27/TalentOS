"""Record Texas AI-cohort county career discovery; only robots endpoints fetched."""
from __future__ import annotations
import csv
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]; DATA=ROOT/'data/public-sector'; DATE='2026-11-05'
COUNTIES={
 '175935':{
  'name':'COUNTY OF REFUGIO','site':'https://www.co.refugio.tx.us/','career':'https://newtools.cira.state.tx.us/page/refugio.Jobs.Openings',
  'evidence':'https://www.co.refugio.tx.us/; https://newtools.cira.state.tx.us/page/refugio.Jobs.Openings; https://www.co.refugio.tx.us/upload/page/1079/docs/final_manual08112022.pdf',
  'authority':'Refugio County government; the County-branded Jobs page is hosted on CIRA and identifies the County HR/Treasurer contact and County applications. Preserve separate law-enforcement application handling and verify statutory hiring authority for named offices; exclude cities, school districts, memorial hospital, and appraisal district.',
  'review':'Official County-branded Jobs page on CIRA instructs applicants to contact County HR/Treasurer for current information and obtain applications; it identifies separate law-enforcement and County application materials. Current vacancy status and completeness require follow-up.',
  'status':'official_county_jobs_page_cira_host_separate_law_enforcement_forms_robots_404',
  'vendor':'Official Refugio County Jobs page hosted on CIRA; separate application forms','board':'https://newtools.cira.state.tx.us/page/refugio.Jobs.Openings','type':'official_county_jobs_page_cira_hosted_multiple_application_channels',
  'robots':'404_html_county_and_cira_hosts','snapshot':'tx_county_refugio_county_current_robots_2026-11-05.txt; tx_county_refugio_cira_current_robots_2026-11-05.txt','robot_note':'Refugio County host and newtools.cira.state.tx.us robots endpoints both returned HTTP 404 HTML; no rules were obtained or inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_channel_completeness_unresolved',
  'coverage':'Official County-branded Jobs page on CIRA and separate application forms identified. County page directs applicants to HR/Treasurer for current information. Both County and CIRA robots endpoints returned HTTP 404 HTML. Terms/access and vacancy freshness unresolved. No page or payload fetched.',
  'note':'Official Refugio County homepage and County-branded Jobs page identify co.refugio.tx.us as the County site and the CIRA-hosted County Jobs route. The indexed page directs applicants to County HR/Treasurer for the current status and application; separate law-enforcement application materials are identified. Preserve that split and confirm each hiring office. Exclude cities, school districts, memorial hospital, and appraisal district. robots.txt on both the County and CIRA hosts returned HTTP 404 HTML; no rules or permission are inferred. Terms, access authorization, completeness, and freshness remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://newtools.cira.state.tx.us/page/refugio.Jobs.Openings'},
 '191592':{
  'name':'COUNTY OF ROBERTS','site':'https://www.co.roberts.tx.us/','career':'',
  'evidence':'https://www.co.roberts.tx.us/; https://www.co.roberts.tx.us/upload/page/9360/Employee%20Handbook%2011122019.pdf',
  'authority':'Roberts County government; the County homepage verifies the official County site. A 2019 employee handbook confirms employment policies but no durable current career route was identified in indexed evidence.',
  'review':'Official County homepage and historical employee handbook found; indexed search did not identify a current County careers page or durable vacancy index. No career URL is counted.',
  'status':'official_county_site_no_durable_career_route_found_robots_404',
  'vendor':'Official Roberts County website; no durable careers route identified','board':'https://www.co.roberts.tx.us/','type':'official_county_site_no_career_route_found',
  'robots':'404_html','snapshot':'tx_county_roberts_county_current_robots_2026-11-05.txt','robot_note':'Roberts County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_career_route_unresolved',
  'coverage':'Official County homepage identified; a historical employee handbook supports employer identity but no durable career index was found in indexed search. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
  'note':'Official Roberts County homepage verifies co.roberts.tx.us as the County site. A 2019 County employee handbook documents employment policies, but indexed evidence did not locate a current or durable County careers route; no career URL is counted. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.co.roberts.tx.us/'},
 '194121':{
  'name':'COUNTY OF ROBERTSON','site':'https://www.co.robertson.tx.us/','career':'https://www.co.robertson.tx.us/page/robertson.jobs.openings',
  'evidence':'https://www.co.robertson.tx.us/; https://www.co.robertson.tx.us/page/robertson.jobs.openings; https://www.co.robertson.tx.us/upload/page/5880/ROBERTSON%20COUNTY%20EMPLOYMENT%20APPLICATION.pdf',
  'authority':'Robertson County government; County Employment Opportunities and employment application are County-hosted. Preserve elected-office and department hiring authority; verify parentage for shared judicial, probation, or partner roles and exclude schools, cities, hospital, and appraisal district.',
  'review':'Official County Employment Opportunities route and County employment application identified. Search-indexed page does not establish current vacancy details or complete office coverage.',
  'status':'official_county_employment_opportunities_page_vacancy_status_unconfirmed_robots_404',
  'vendor':'Official Robertson County Employment Opportunities page','board':'https://www.co.robertson.tx.us/page/robertson.jobs.openings','type':'official_county_employment_opportunities_page',
  'robots':'404_html','snapshot':'tx_county_robertson_county_current_robots_2026-11-05.txt','robot_note':'Robertson County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_office_level_coverage_unresolved',
  'coverage':'Official County Employment Opportunities route and County application identified. Indexed results do not establish current vacancy details or complete office coverage. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
  'note':'Official Robertson County Employment Opportunities page and County employment application identify co.robertson.tx.us as the County site and career route. Indexed evidence confirms the route but not current vacancy details or completeness. Preserve elected-office hiring authority and verify parentage for shared judicial, probation, or partner roles; exclude schools, cities, hospital, and appraisal district. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.co.robertson.tx.us/page/robertson.jobs.openings'},
 '175936':{
  'name':'COUNTY OF ROCKWALL','site':'https://www.rockwallcountytexas.com/','career':'https://www.rockwallcountytexas.com/242/Employment',
  'evidence':'https://www.rockwallcountytexas.com/; https://www.rockwallcountytexas.com/242/Employment; https://www.rockwallcountytexas.com/361/Employment-Volunteers',
  'authority':'Rockwall County government; official Employment page separates non-law-enforcement and law-enforcement postings. Indexed ApplicantPool listings are an external destination candidate, but first-party linkage and provider terms are unconfirmed. Verify elected-office and District Attorney hiring parentage; exclude cities, schools, hospital, appraisal district, and EDC.',
  'review':'Official County Employment page identifies current non-law-enforcement and law-enforcement routes. ApplicantPool is an indexed external listing candidate whose linkage from the County page is not established. Current listing freshness, completeness, and external-provider terms require follow-up.',
  'status':'official_county_employment_page_external_applicantpool_linkage_unconfirmed_robots_200',
  'vendor':'Official Rockwall County Employment page; ApplicantPool external listing candidate not linked/verified','board':'https://www.rockwallcountytexas.com/242/Employment','type':'official_county_employment_page_separate_law_enforcement_routes_external_board_unresolved',
  'robots':'200_parseable_path_specific_10s_delay; applicantpool_candidate_200_selected_paths_disallowed','snapshot':'tx_county_rockwall_county_current_robots_2026-11-05.txt; tx_county_rockwall_applicantpool_candidate_robots_2026-11-05.txt','robot_note':'Rockwall County robots.txt returned HTTP 200 and is parseable, with path-specific system/search disallows and a 10-second wildcard crawl delay; /242/Employment is not listed. ApplicantPool candidate robots returned HTTP 200 and disallows internal-job paths, not /jobs/; no crawl delay is specified. The candidate destination is not verified as County-linked, and robots do not establish access or reuse permission.',
  'terms':'terms_not_reviewed_county_access_authorization_and_applicantpool_linkage_terms_unresolved',
  'coverage':'Official County Employment page separates non-law-enforcement and law-enforcement routes. ApplicantPool listing is only an external candidate pending first-party linkage and provider-term review. County robots HTTP 200, 10-second delay, career path not listed; ApplicantPool robots HTTP 200 allows the indexed public jobs path but disallows internal-job paths. No access authorization inferred. No page or payload fetched.',
  'note':'Official Rockwall County Employment page identifies County job postings and separates non-law-enforcement and law-enforcement channels. Search-index evidence also surfaced an ApplicantPool jobs listing, but a County-to-provider link was not established, so it remains an unverified external destination candidate pending linkage and terms review. Verify elected-office and District Attorney hiring parentage. Exclude cities, schools, hospital, appraisal district, and EDC. County robots.txt returned parseable HTTP 200 with path-specific disallows and a 10-second wildcard crawl delay; /242/Employment is not listed. ApplicantPool robots returned HTTP 200, disallows internal-job paths but not /jobs/, and specifies no delay. Robots do not establish access or reuse permission. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.rockwallcountytexas.com/242/Employment'},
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
  row={k:'' for k in fields}; row.update({'verification_id':f'TX-COUNTY-AICOHORT-{cid}','census_unit_id':cid,'state':'TX','entity_name_as_listed':c['name'],'homepage_url':c['site'],'homepage_evidence_urls':c['evidence'],'homepage_verification_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_reviewed_page_urls':c['career'],'career_verification_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board'],'board_status':c['status'],'robots_url':c['site'].rstrip('/')+'/robots.txt','robots_http_status':c['robots'],'robots_snapshot':c['snapshot'],'crawl_rules_status':c['robot_note'],'terms_url':'','terms_status':c['terms'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','verified_on_utc_date':DATE,'evidence_note':c['note']}); by_id[cid]=row
 write(path,fields,list(by_id.values()))
 sp=DATA/'public_sector_source_registry.csv'; sf,sources=read(sp); sb={r['source_id']:r for r in sources}
 tp=DATA/'public_sector_board_test_ledger.csv'; tf,tests=read(tp); tb={r['test_id']:r for r in tests}
 for n,(cid,c) in enumerate(COUNTIES.items()):
  sid='tx_'+c['name'][10:].lower().replace(' ','_')+'_county_career_discovery'; tid=f'PSJ-{369+n:04d}'
  src={k:'' for k in sf}; src.update({'source_id':sid,'scope':'texas_county_government_jobs','source_type':c['type'],'official_source_url':c['source_url'],'source_vintage':'Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched','source_key_or_identifier':f'census-gul-2026:general_purpose_government:{cid}','coverage_and_use':c['coverage'],'official_employer':c['authority'],'official_career_url':c['career'],'vendor_or_tenant':c['vendor'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','parse_status':'search_index_only_robots_reviewed_no_page_or_feed_parse','payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':c['robot_note'],'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':c['status'],'provenance_or_caveat':c['note']}); sb[sid]=src
  test={k:'' for k in tf}; test.update({'test_id':tid,'test_date':DATE,'source_id':sid,'official_employer':c['authority'],'official_career_url':c['career'],'board_source_or_api_url':c['board'],'vendor':c['vendor'],'fetch_method':'official search-index review and robots.txt endpoints only; no career or job page requested','fetch_result':'robots_only_no_career_or_job_page_fetched','parse_result':'not_fetched_no_parse','job_payload_evidence':'no job payload requested or retained','crawl_rules_and_terms_review':c['robot_note']+' Terms and access authorization unresolved.','schedule_viability':'not_tested','board_verification_status':c['status'],'limits_or_next_action':'Resolve terms and access authorization before any career-page request or feed assessment; validate current vacancies, exact employer parentage, and any separated office channel.'}); tb[tid]=test
 write(sp,sf,list(sb.values())); write(tp,tf,list(tb.values()))
 print('Recorded Texas AI-cohort: Refugio, Roberts, Robertson, and Rockwall')
if __name__=='__main__': main()
