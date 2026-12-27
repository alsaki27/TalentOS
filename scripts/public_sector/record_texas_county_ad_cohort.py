"""Record Texas AD-cohort county site/career discovery; only robots endpoints fetched."""
from __future__ import annotations
import csv
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]; DATA=ROOT/'data/public-sector'; DATE='2026-11-05'
COUNTIES={
 '135061':{
  'name':'COUNTY OF NAVARRO','site':'https://www.co.navarro.tx.us/','career':'https://www.co.navarro.tx.us/page/HumanResources',
  'evidence':'https://www.co.navarro.tx.us/page/HumanResources; https://www.ncsotx.org/employment',
  'authority':'Navarro County government; County HR page distinguishes County and Sheriff applications. Verify the named office and statutory employer per posting; exclude Navarro ISD and appraisal district.',
  'review':'Current official HR page describes County recruitment and lists office openings, with a separate Sheriff application route. Freshness and role-level employer authority remain to be confirmed.',
  'status':'official_county_hr_page_current_openings_separate_sheriff_route_robots_404',
  'vendor':'Official Navarro County HR page and separate Sheriff employment page','board':'https://www.co.navarro.tx.us/page/HumanResources','type':'official_county_hr_page_multi_office_and_sheriff_channels',
  'robots':'404_html','snapshot':'tx_county_navarro_county_current_robots_2026-11-05.txt; tx_county_navarro_canonical_robots_2026-11-05.txt','robot_note':'Navarro County robots.txt returned HTTP 404 HTML on both www and non-www host variants; no rules inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_posting_parentage_unresolved',
  'coverage':'Official County HR and County Jobs channels identified; separate Sheriff hiring route is documented. Robots returned HTTP 404 HTML on both host variants. Terms/access and posting freshness unresolved. No page or payload fetched.',
  'note':'Official Navarro County Human Resources page identifies the County recruitment function, County employment application, current indexed office openings, and a separate Sheriff employment route. Preserve County vs Sheriff application channels and verify statutory/office-level hiring authority. Exclude ISD and appraisal district. robots.txt returned HTTP 404 HTML on both www and non-www hostname variants; no rules or permission are inferred. Terms, access authorization, and role freshness remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.co.navarro.tx.us/page/HumanResources'},
 '113512':{
  'name':'COUNTY OF NEWTON','site':'https://www.co.newton.tx.us/','career':'https://www.co.newton.tx.us/page/newton.jobs.openings',
  'evidence':'https://www.co.newton.tx.us/; https://www.co.newton.tx.us/page/newton.jobs.openings',
  'authority':'Newton County government; indexed Jobs page lists County offices and Sheriff. Verify named hiring authority per role and exclude Newton County Appraisal District, cities, school districts, and separate districts.',
  'review':'Official County Job Openings page has an employment application and current-indexed part-time and full-time openings. Posting freshness and named employer should be rechecked before use.',
  'status':'official_county_current_jobs_page_multiple_offices_robots_404',
  'vendor':'Official Newton County Job Openings page','board':'https://www.co.newton.tx.us/page/newton.jobs.openings','type':'official_county_jobs_openings_page',
  'robots':'404_html','snapshot':'tx_county_newton_county_current_robots_2026-11-05.txt','robot_note':'Newton County robots.txt returned HTTP 404 HTML; no rules inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_posting_parentage_unresolved',
  'coverage':'Official County Job Openings route and application identified. Robots returned HTTP 404 HTML. Terms/access and current posting details unresolved. No page or payload fetched.',
  'note':'Official Newton County Job Openings page identifies co.newton.tx.us as the current County site and career route, and the search index shows County openings and an employment application. Verify employer authority and vacancy status by posting; exclude cities, appraisal district, schools, and separate districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.co.newton.tx.us/page/newton.jobs.openings'},
 '191591':{
  'name':'COUNTY OF NOLAN','site':'https://www.co.nolan.tx.us/','career':'https://www.co.nolan.tx.us/page/nolan.Jobs.Openings',
  'evidence':'https://www.co.nolan.tx.us/page/nolan.Jobs.Openings; https://www.nolanso.org/',
  'authority':'Nolan County government; County Job Openings route and Sheriff recruitment are distinct channels. Confirm each vacancy parentage; exclude the shared 32nd Judicial District CSCD and Nolan County Hospital District.',
  'review':'Official County site has a Job Openings page indexed five months ago; current posting status is unconfirmed. Sheriff page is a separate office channel and should not be merged into County-wide HR without role-level review.',
  'status':'official_county_jobs_index_freshness_unconfirmed_separate_sheriff_route_robots_404',
  'vendor':'Official Nolan County Job Openings page; separate Nolan County Sheriff recruitment','board':'https://www.co.nolan.tx.us/page/nolan.Jobs.Openings','type':'official_county_jobs_page_freshness_unconfirmed',
  'robots':'404_html','snapshot':'tx_county_nolan_county_current_robots_2026-11-05.txt','robot_note':'Nolan County robots.txt returned HTTP 404 HTML; no rules inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_posting_freshness_unresolved',
  'coverage':'Official County Job Openings route identified from search index, but page freshness is uncertain. Separate Sheriff employment page also found. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
  'note':'Official Nolan County Job Openings page identifies co.nolan.tx.us as the County host and a career index, though its search-index crawl is five months old and no current County vacancy status is established. The Sheriff maintains a separate recruiting route; preserve that hiring channel and exclude the shared 32nd Judicial District CSCD and hospital district. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms, access authorization, and vacancy freshness remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.co.nolan.tx.us/page/nolan.Jobs.Openings'},
 '175928':{
  'name':'COUNTY OF NUECES','site':'https://www.nuecesco.com/','career':'https://nuecesco.wd5.myworkdayjobs.com/External',
  'evidence':'https://www.nuecesco.com/county-services/human-resources; https://nuecesco.wd5.myworkdayjobs.com/External',
  'authority':'Nueces County government; Workday identifies County career pages. Verify department/statutory authority per posting and exclude Nueces County Appraisal District, Corpus Christi and other municipalities, hospital district, and school districts.',
  'review':'Current official County HR page and Workday career tenant are indexed. Workday robots allows /External/ but the indexed posting URL uses a lowercase /external path; case-sensitive applicability is unresolved. County robots request returned HTTP 403.',
  'status':'official_county_workday_careers_current_domain_corrected_county_robots_403_workday_path_case_unresolved',
  'vendor':'Nueces County Workday career tenant; terms/access unresolved','board':'https://nuecesco.wd5.myworkdayjobs.com/External','type':'official_county_workday_careers_page',
  'robots':'403_county_workday_200_path_case_unresolved','snapshot':'tx_county_nueces_county_current_robots_2026-11-05.txt; tx_county_nueces_workday_robots_2026-11-05.txt','robot_note':'Nueces County robots endpoint returned HTTP 403. Workday robots HTTP 200 allows /External/ and disallows /refreshFacet/; the indexed job URL uses lowercase /external, so applicability is unresolved. Terms and access authorization remain unresolved.',
  'terms':'terms_not_reviewed_access_authorization_and_workday_path_rule_applicability_unresolved',
  'coverage':'Official County HR and Workday career tenant identified. County robots returned HTTP 403; Workday robots returns 200 with /External/ allowed and /refreshFacet/ disallowed, but indexed URL path case differs. Resolve terms and exact route before any page request or feed assessment.',
  'note':'Official Nueces County Human Resources page identifies the current County website and HR contacts, while the indexed Workday tenant brands the destination as Nueces County Career Pages and uses a current County email domain. The new County Workday tenant supersedes the Census-era host; preserve County office/statutory employer parentage and exclude appraisal district, cities, hospital district, and schools. County robots.txt returned HTTP 403. Workday robots HTTP 200 allows /External/ and disallows /refreshFacet/; the indexed posting path uses lowercase /external, so rule applicability is unresolved. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://nuecesco.wd5.myworkdayjobs.com/External'},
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
  row={k:'' for k in fields}; row.update({'verification_id':f'TX-COUNTY-ADCOHORT-{cid}','census_unit_id':cid,'state':'TX','entity_name_as_listed':c['name'],'homepage_url':c['site'],'homepage_evidence_urls':c['evidence'],'homepage_verification_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_reviewed_page_urls':c['career'],'career_verification_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board'],'board_status':c['status'],'robots_url':c['site'].rstrip('/')+'/robots.txt','robots_http_status':c['robots'],'robots_snapshot':c['snapshot'],'crawl_rules_status':c['robot_note'],'terms_url':'','terms_status':c['terms'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','verified_on_utc_date':DATE,'evidence_note':c['note']}); by_id[cid]=row
 write(path,fields,list(by_id.values()))
 sp=DATA/'public_sector_source_registry.csv'; sf,sources=read(sp); sb={r['source_id']:r for r in sources}
 tp=DATA/'public_sector_board_test_ledger.csv'; tf,tests=read(tp); tb={r['test_id']:r for r in tests}
 for n,(cid,c) in enumerate(COUNTIES.items()):
  sid='tx_'+c['name'][10:].lower().replace(' ','_')+'_county_career_discovery'; tid=f'PSJ-{349+n:04d}'
  src={k:'' for k in sf}; src.update({'source_id':sid,'scope':'texas_county_government_jobs','source_type':c['type'],'official_source_url':c['source_url'],'source_vintage':'Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched','source_key_or_identifier':f'census-gul-2026:general_purpose_government:{cid}','coverage_and_use':c['coverage'],'official_employer':c['authority'],'official_career_url':c['career'],'vendor_or_tenant':c['vendor'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','parse_status':'search_index_only_robots_reviewed_no_page_or_feed_parse','payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':c['robot_note'],'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':c['status'],'provenance_or_caveat':c['note']}); sb[sid]=src
  test={k:'' for k in tf}; test.update({'test_id':tid,'test_date':DATE,'source_id':sid,'official_employer':c['authority'],'official_career_url':c['career'],'board_source_or_api_url':c['board'],'vendor':c['vendor'],'fetch_method':'official search-index review and robots.txt endpoints only; no career or job page requested','fetch_result':'robots_only_no_career_or_job_page_fetched','parse_result':'not_fetched_no_parse','job_payload_evidence':'no job payload requested or retained','crawl_rules_and_terms_review':c['robot_note']+' Terms and access authorization unresolved.','schedule_viability':'not_tested','board_verification_status':c['status'],'limits_or_next_action':'Resolve terms and access authorization; confirm current route, robots-rule applicability, vacancy freshness, and hiring parentage before any page request or feed assessment.'}); tb[tid]=test
 write(sp,sf,list(sb.values())); write(tp,tf,list(tb.values()))
 print('Recorded Texas AD-cohort: Navarro, Newton, Nolan, and Nueces')
if __name__=='__main__': main()
