"""Record Texas AH-cohort county career discovery; only robots endpoints fetched."""
from __future__ import annotations
import csv
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]; DATA=ROOT/'data/public-sector'; DATE='2026-11-05'
COUNTIES={
 '175933':{
  'name':'COUNTY OF REAGAN','site':'https://www.co.reagan.tx.us/','career':'https://www.co.reagan.tx.us/page/Employment.Opportunities',
  'evidence':'https://www.co.reagan.tx.us/; https://www.co.reagan.tx.us/page/Employment.Opportunities',
  'authority':'Reagan County government; official County Employment Opportunities page lists a County caseworker/case-aide notice and Sheriff patrol-deputy channel. The older indexed item naming a Pecos County probation role is a different employer. Preserve office-specific hiring authority; exclude Reagan County ISD, cities, hospital, and appraisal district.',
  'review':'Official County Employment Opportunities route is linked from the County homepage and lists County/Sheriff employment leads. One older indexed Community Supervision Officer notice names Pecos County, not Reagan County; freshness and parentage must be checked per item.',
  'status':'official_county_employment_opportunities_index_mixed_office_employer_leads_robots_404',
  'vendor':'Official Reagan County Employment Opportunities page','board':'https://www.co.reagan.tx.us/page/Employment.Opportunities','type':'official_county_employment_opportunities_page_multi_office',
  'robots':'404_html','snapshot':'tx_county_reagan_county_current_robots_2026-11-05.txt','robot_note':'Reagan County robots.txt returned HTTP 404 with a large HTML error page; no rules were obtained or inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_posting_parentage_freshness_unresolved',
  'coverage':'Official County Employment Opportunities route identified. Indexed leads include County and Sheriff channels; one older probation item names Pecos County and is excluded from Reagan County vacancies. Robots returned HTTP 404 HTML. Terms/access and freshness unresolved. No page or payload fetched.',
  'note':'Official Reagan County homepage links to its Employment Opportunities page. Indexed evidence shows County and Sheriff employment channels; an older Community Supervision Officer item names Pecos County and is not treated as Reagan County employment. Confirm hiring authority, role parentage, and vacancy freshness. Exclude Reagan County ISD, cities, hospital, and appraisal district. robots.txt returned HTTP 404 with a large HTML error page; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.co.reagan.tx.us/page/Employment.Opportunities'},
 '209536':{
  'name':'COUNTY OF REAL','site':'https://www.co.real.tx.us/','career':'https://www.co.real.tx.us/page/real.Jobs.Openings',
  'evidence':'https://www.co.real.tx.us/; https://www.co.real.tx.us/page/real.Jobs.Openings',
  'authority':'Real County government; the County Jobs Openings page includes County and Sheriff application channels and an AgriLife Extension role. Confirm Texas A&M AgriLife as the hiring employer for extension roles; preserve Sheriff authority and exclude schools, cities, hospital, and appraisal district.',
  'review':'Official County Jobs Openings page includes County employment application information, a Sheriff deputy channel, and a Texas A&M AgriLife Extension lead. Current vacancy status and role-level hiring parentage require validation.',
  'status':'official_county_jobs_openings_page_mixed_office_and_agrilife_lead_robots_404',
  'vendor':'Official Real County Jobs Openings page','board':'https://www.co.real.tx.us/page/real.Jobs.Openings','type':'official_county_jobs_openings_page_mixed_office_channels',
  'robots':'404_html','snapshot':'tx_county_real_county_current_robots_2026-11-05.txt','robot_note':'Real County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_role_parentage_unresolved',
  'coverage':'Official County Jobs Openings route identified with County and Sheriff channels and an AgriLife role lead. Verify the latter employer; robots returned HTTP 404 HTML. Terms/access and vacancy freshness unresolved. No page or payload fetched.',
  'note':'Official Real County homepage and Jobs Openings page identify co.real.tx.us as the County site and employment route. The indexed page includes County and Sheriff employment channels plus a Texas A&M AgriLife Extension lead; confirm whether each position is hired by the County or AgriLife. Preserve Sheriff hiring authority. Exclude schools, cities, hospital, and appraisal district. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.co.real.tx.us/page/real.Jobs.Openings'},
 '113517':{
  'name':'COUNTY OF RED RIVER','site':'https://www.co.red-river.tx.us/','career':'',
  'evidence':'https://www.co.red-river.tx.us/; https://www.co.red-river.tx.us/upload/page/12235/docs/Signed%20Policy%20Manual.pdf',
  'authority':'Red River County government; current County homepage and County personnel policy identify the employer. No durable County career index was found in indexed evidence; a prior single-position Tax Office notice is not a current board. Verify appointing authority by office; exclude cities, schools, hospital, and appraisal district.',
  'review':'Official County homepage and personnel policy verify the County site and employer, but indexed search did not identify a durable careers route. A prior Tax Office job notice is a single-position lead, not a current County-wide index; no career URL is counted.',
  'status':'official_county_site_no_durable_career_route_found_single_notice_excluded_robots_404',
  'vendor':'Official Red River County homepage; no durable career index identified','board':'https://www.co.red-river.tx.us/','type':'official_county_site_no_durable_career_route_found',
  'robots':'404_html','snapshot':'tx_county_red_river_county_current_robots_2026-11-05.txt','robot_note':'Red River County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_career_route_unresolved',
  'coverage':'Official County site and personnel policy identified; no durable County careers route found in indexed results. Prior single Tax Office notice excluded as a board. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
  'note':'Official Red River County homepage and County personnel policy identify co.red-river.tx.us as the current County site and employer. Indexed evidence did not identify a durable County-wide careers route. A prior Tax Office job notice is retained only as a historical single-posting clue and is not counted as a career URL or current vacancy. Confirm appointing authority per office; exclude cities, schools, hospital, and appraisal district. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.co.red-river.tx.us/'},
 '175934':{
  'name':'COUNTY OF REEVES','site':'https://www.reevescounty.org/','career':'https://www.reevescounty.org/government/job-postings',
  'evidence':'https://www.reevescounty.org/; https://www.reevescounty.org/government/job-postings',
  'authority':'Reeves County government; County Career/Job Opportunities index is County-hosted. Exclude Reeves County Hospital District, Reeves County Appraisal District, separate Emergency Services Districts, cities, and school districts; verify hiring parentage for any named department.',
  'review':'Official Reeves County Career/Job Opportunities route is indexed on the County website. Search results identify the page but do not establish a complete or current list of County openings; verify each role and freshness.',
  'status':'official_county_career_job_opportunities_index_freshness_unconfirmed_robots_403',
  'vendor':'Official Reeves County Career/Job Opportunities page','board':'https://www.reevescounty.org/government/job-postings','type':'official_county_career_job_opportunities_index',
  'robots':'403_html','snapshot':'tx_county_reeves_county_current_robots_2026-11-05.txt','robot_note':'Reeves County robots.txt returned HTTP 403 HTML; no rules were obtained or inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_role_level_employer_parentage_unresolved',
  'coverage':'Official County Career/Job Opportunities index identified. Separate hospital district, appraisal district, and ESD employers excluded. County robots endpoint returned HTTP 403 HTML. Terms/access and role freshness unresolved. No page or payload fetched.',
  'note':'Official Reeves County homepage and Career/Job Opportunities index identify reevescounty.org as the County site and employment route. Do not merge County hiring with Reeves County Hospital District, Reeves County Appraisal District, separate Emergency Services Districts, cities, or school districts. Verify hiring parentage per role. robots.txt returned HTTP 403 HTML; no rules or permission are inferred. Terms, access authorization, listing completeness, and freshness remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.reevescounty.org/government/job-postings'},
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
  row={k:'' for k in fields}; row.update({'verification_id':f'TX-COUNTY-AHCOHORT-{cid}','census_unit_id':cid,'state':'TX','entity_name_as_listed':c['name'],'homepage_url':c['site'],'homepage_evidence_urls':c['evidence'],'homepage_verification_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_reviewed_page_urls':c['career'],'career_verification_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board'],'board_status':c['status'],'robots_url':c['site'].rstrip('/')+'/robots.txt','robots_http_status':c['robots'],'robots_snapshot':c['snapshot'],'crawl_rules_status':c['robot_note'],'terms_url':'','terms_status':c['terms'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','verified_on_utc_date':DATE,'evidence_note':c['note']}); by_id[cid]=row
 write(path,fields,list(by_id.values()))
 sp=DATA/'public_sector_source_registry.csv'; sf,sources=read(sp); sb={r['source_id']:r for r in sources}
 tp=DATA/'public_sector_board_test_ledger.csv'; tf,tests=read(tp); tb={r['test_id']:r for r in tests}
 for n,(cid,c) in enumerate(COUNTIES.items()):
  sid='tx_'+c['name'][10:].lower().replace(' ','_')+'_county_career_discovery'; tid=f'PSJ-{365+n:04d}'
  src={k:'' for k in sf}; src.update({'source_id':sid,'scope':'texas_county_government_jobs','source_type':c['type'],'official_source_url':c['source_url'],'source_vintage':'Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched','source_key_or_identifier':f'census-gul-2026:general_purpose_government:{cid}','coverage_and_use':c['coverage'],'official_employer':c['authority'],'official_career_url':c['career'],'vendor_or_tenant':c['vendor'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','parse_status':'search_index_only_robots_reviewed_no_page_or_feed_parse','payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':c['robot_note'],'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':c['status'],'provenance_or_caveat':c['note']}); sb[sid]=src
  test={k:'' for k in tf}; test.update({'test_id':tid,'test_date':DATE,'source_id':sid,'official_employer':c['authority'],'official_career_url':c['career'],'board_source_or_api_url':c['board'],'vendor':c['vendor'],'fetch_method':'official search-index review and robots.txt endpoints only; no career or job page requested','fetch_result':'robots_only_no_career_or_job_page_fetched','parse_result':'not_fetched_no_parse','job_payload_evidence':'no job payload requested or retained','crawl_rules_and_terms_review':c['robot_note']+' Terms and access authorization unresolved.','schedule_viability':'not_tested','board_verification_status':c['status'],'limits_or_next_action':'Resolve terms and access authorization before any career-page request or feed assessment; validate current vacancies, exact employer parentage, and any separated office channel.'}); tb[tid]=test
 write(sp,sf,list(sb.values())); write(tp,tf,list(tb.values()))
 print('Recorded Texas AH-cohort: Reagan, Real, Red River, and Reeves')
if __name__=='__main__': main()
