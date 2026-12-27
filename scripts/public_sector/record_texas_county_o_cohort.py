"""Record Texas O-cohort county career discovery; only robots endpoints were fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
DATA=ROOT/'data/public-sector'
DATE='2026-11-05'
COUNTIES={
 '175891':{
  'name':'COUNTY OF HARRIS','site':'https://www.harriscountytx.gov/','career':'https://hrrm.harriscountytx.gov/Careers/Career-Opportunities',
  'evidence':['https://hrrm.harriscountytx.gov/Careers/Career-Opportunities','https://hrrm.harriscountytx.gov/Careers/How-to-Apply'],
  'authority':'Harris County Human Resources & Talent coordinates general County hiring; named department and special-district roles require posting-level employer attribution.',
  'review':'Official County HR & Talent Career Opportunities page identifies County-wide professional, technical, and clerical vacancies and links to the GovernmentJobs application portal. County hospital and other independent entities remain separate employers.',
  'robots':'200_parseable_path_specific_disallows','snapshot':'data/public-sector/source-snapshots/tx_county_harris_county_current_robots_2026-11-05.txt',
  'crawl':'Harris County robots HTTP 200 is parseable. User-agent * disallows listed system paths; the /Careers/ route is not among them. The linked GovernmentJobs/NEOGOV robots endpoint returns HTTP 200 User-agent: * Disallow: /, so automated board access is held. Robots guidance does not grant reuse authorization.',
  'note':'Official Harris County HR & Talent Career Opportunities and How to Apply pages identify a County-wide career route and link to the application portal. Harris County Flood Control District is covered by County HR policy but remains a separately represented employer where the posting identifies it; Harris Health and other independent entities are excluded from the County denominator. County robots.txt is parseable HTTP 200 and does not disallow the career path; the linked GovernmentJobs/NEOGOV robots.txt disallows /. The board is held pending a permitted access route, terms review, and authorization. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_career_route_vendor_robots_disallow_all_access_hold','type':'official_county_career_page_governmentjobs_neogov_robots_disallow_all',
  'employer':'Harris County government; attribute each posting to the named County department or separately identified County district; Harris Health and other independent employers excluded','vendor':'Official Harris County HR & Talent portal linking to GovernmentJobs/NEOGOV','board':'https://www.governmentjobs.com/careers/harriscountytx',
  'coverage':'Official County career entrypoint identified. County path is not disallowed by its robots file; linked GovernmentJobs/NEOGOV robots file disallows all paths. No board page or job payload tested.','source_url':'https://hrrm.harriscountytx.gov/Careers/Career-Opportunities','terms_status':'terms_not_reviewed_vendor_robots_disallow_all_access_unestablished'},
 '175892':{
  'name':'COUNTY OF HARRISON','site':'https://www.harrisoncountytexas.gov/','career':'https://www.harrisoncountytexas.gov/page/HR',
  'evidence':['https://www.harrisoncountytexas.gov/page/HR','https://www.harrisoncountytexas.gov/page/Sheriff'],
  'authority':'Harrison County Human Resources handles County employment; attribute postings to County departments, and keep separate judicial or district employers distinct when identified.',
  'review':'Official Human Resources page describes County employment across departments and links to current job openings. The outbound board destination is not verified because the destination page was not opened.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_harrison_county_current_robots_2026-11-05.txt',
  'crawl':'Harrison County robots endpoint returned HTTP 404 HTML; no rules inferred. The external destination of the HR openings link is unresolved. Terms and automated-access authorization are unestablished.',
  'note':'Official Harrison County Human Resources page describes employment across County departments and provides a link to current openings. The destination/vendor was not resolved because the linked page was not opened. Sheriff and any judicial or district employers must be attributed by the named hiring authority. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_career_route_vendor_unresolved_robots_unavailable_access_hold','type':'official_county_career_page_external_board_destination_unresolved',
  'employer':'Harrison County government; verify the named County department or separate district/judicial hiring authority for each posting','vendor':'Official Harrison County HR page links to current job openings; destination not resolved','board':'',
  'coverage':'Official County HR career route identified, but linked board destination, terms, robots, and access authorization are unresolved. No page or job payload fetched.','source_url':'https://www.harrisoncountytexas.gov/page/HR','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
 '175894':{
  'name':'COUNTY OF HAYS','site':'https://www.hayscountytx.gov/','career':'https://www.hayscountytx.gov/Jobs.aspx',
  'evidence':['https://www.hayscountytx.gov/Jobs.aspx','https://www.hayscountytx.gov/326/Human-Resources'],
  'authority':'Hays County Human Resources coordinates general County employment; Sheriff recruiting is a distinct County department channel and should be attributed at the posting level.',
  'review':'Official County Jobs page links applicants to its GovernmentJobs tab. Search-index evidence identifies the Hays County GovernmentJobs/NEOGOV tenant; board content was not accessed.',
  'robots':'403_html_cloudflare','snapshot':'data/public-sector/source-snapshots/tx_county_hays_county_current_robots_2026-11-05.txt',
  'crawl':'Hays County robots request returned HTTP 403 Cloudflare challenge HTML; no robots rules inferred. The linked GovernmentJobs/NEOGOV robots endpoint returns HTTP 200 User-agent: * Disallow: /, so automated board access is held. Terms and access authorization remain unestablished.',
  'note':'Official Hays County Jobs page links to a Government Jobs tab, and official HR and Sheriff recruiting pages distinguish general County and Sheriff hiring channels. Search-index evidence identifies the tenant as GovernmentJobs/NEOGOV; its robots.txt returns HTTP 200 User-agent: * Disallow: /. Hold board access. The County robots endpoint returned HTTP 403 Cloudflare HTML, from which no rules are inferred. No County career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_career_route_neogov_robots_disallow_all_access_hold','type':'official_county_career_page_governmentjobs_neogov_robots_disallow_all',
  'employer':'Hays County government; Hays County Sheriff is a County department channel; exclude cities, school districts, and emergency service districts','vendor':'Official County Jobs page linking to GovernmentJobs/NEOGOV','board':'https://www.governmentjobs.com/careers/hayscountytx',
  'coverage':'Official County Jobs entrypoint and vendor tenant identified. Linked GovernmentJobs/NEOGOV robots.txt disallows all paths; County robots response was an HTTP 403 challenge. No board page or job payload tested.','source_url':'https://www.hayscountytx.gov/Jobs.aspx','terms_status':'terms_not_reviewed_vendor_robots_disallow_all_access_unestablished'},
 '135048':{
  'name':'COUNTY OF HEMPHILL','site':'https://www.co.hemphill.tx.us/','career':'',
  'evidence':['https://comptroller.texas.gov/taxes/property-tax/county-directory/hemphill.php','https://www.co.hemphill.tx.us/upload/page/7645/20260209113735943.pdf','https://www.co.hemphill.tx.us/'],
  'authority':'Hemphill County government; individual County offices determine hiring. Hemphill County Appraisal District, City of Hemphill, and Hemphill County Hospital District are separate employers.',
  'review':'Texas Comptroller county directory and current County-hosted 2026 records identify the County domain. No public County-wide career index was found; County personnel handbook describes announcements through local newspapers and the Texas Workforce Commission.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_hemphill_county_current_robots_2026-11-05.txt',
  'crawl':'Hemphill County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'Texas Comptroller’s official county directory and current County-hosted 2026 records corroborate co.hemphill.tx.us as the County website; the original Census candidate is restored and verified. The County personnel handbook describes job announcements that may include local newspapers and the Texas Workforce Commission; no public online County-wide career index was identified. Hemphill County Appraisal District, City of Hemphill, and Hemphill County Hospital District are separate employers. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. No County page was requested and no vacancy details were retained.',
  'status':'official_county_site_verified_no_online_career_route_found_robots_unavailable','type':'official_county_site_no_public_career_route_identified',
  'employer':'Hemphill County government; appraisal district, City of Hemphill, and hospital district excluded','vendor':'Official County website; no public online County career index identified','board':'',
  'coverage':'County site verified; no online County-wide career route identified. Distinct municipal, appraisal-district, and hospital employers excluded. No vacancy or job payload fetched.','source_url':'https://www.co.hemphill.tx.us/','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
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
  row={k:'' for k in fields}; row.update({'verification_id':f'TX-COUNTY-OCOHORT-{cid}','census_unit_id':cid,'state':'TX','entity_name_as_listed':c['name'],'homepage_url':c['site'],'homepage_evidence_urls':'; '.join(c['evidence']),'homepage_verification_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_reviewed_page_urls':c['career'],'career_verification_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board'],'board_status':c['status'],'robots_url':c['site'].rstrip('/')+'/robots.txt','robots_http_status':c['robots'],'robots_snapshot':c['snapshot'],'crawl_rules_status':c['crawl'],'terms_url':'','terms_status':c['terms_status'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','verified_on_utc_date':DATE,'evidence_note':c['note']}); by_id[cid]=row
 write(path,fields,list(by_id.values()))
 path=DATA/'public_sector_source_registry.csv'; sf,sources=read(path); source_by_id={r['source_id']:r for r in sources}
 path=DATA/'public_sector_board_test_ledger.csv'; tf,tests=read(path); test_by_id={r['test_id']:r for r in tests}
 for offset,(cid,c) in enumerate(COUNTIES.items()):
  sid='tx_'+c['name'][10:].lower().replace(' ','_')+'_county_career_discovery'; tid=f'PSJ-{289+offset:04d}'
  src={k:'' for k in sf}; src.update({'source_id':sid,'scope':'texas_county_government_jobs','source_type':c['type'],'official_source_url':c['source_url'],'source_vintage':'Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched','source_key_or_identifier':f'census-gul-2026:general_purpose_government:{cid}','coverage_and_use':c['coverage'],'official_employer':c['employer'],'official_career_url':c['career'],'vendor_or_tenant':c['vendor'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','parse_status':'search_index_only_robots_reviewed_no_page_or_feed_parse','payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':c['crawl'],'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':c['status'],'provenance_or_caveat':c['note']}); source_by_id[sid]=src
  test={k:'' for k in tf}; test.update({'test_id':tid,'test_date':DATE,'source_id':sid,'official_employer':c['employer'],'official_career_url':c['career'],'board_source_or_api_url':c['board'] or c['source_url'],'vendor':c['vendor'],'fetch_method':'official search-index review and robots.txt endpoints only; no career or job page requested','fetch_result':'robots_only_no_career_or_job_page_fetched','parse_result':'not_fetched_no_parse','job_payload_evidence':'no job payload requested or retained','crawl_rules_and_terms_review':c['crawl'],'schedule_viability':'not_tested','board_verification_status':c['status'],'limits_or_next_action':'Resolve terms and access authorization before any career-page request or feed assessment; review posting-level hiring parentage before integration.'}); test_by_id[tid]=test
 write(DATA/'public_sector_source_registry.csv',sf,list(source_by_id.values())); write(DATA/'public_sector_board_test_ledger.csv',tf,list(test_by_id.values()))
 print('Recorded Texas O-cohort county site/career review: '+', '.join(c['name'].replace('COUNTY OF ','') for c in COUNTIES.values()))
if __name__=='__main__': main()
