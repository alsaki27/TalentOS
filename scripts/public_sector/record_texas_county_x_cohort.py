"""Record Texas X-cohort county career discovery; only robots endpoints were fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
DATA=ROOT/'data/public-sector'
DATE='2026-11-05'
COUNTIES={
 '175917':{
  'name':'COUNTY OF LOVING','site':'https://www.co.loving.tx.us/','career':'',
  'evidence':['https://www.co.loving.tx.us/page/loving.Home','https://www.co.loving.tx.us/page/loving.County.Clerk','https://www.txcourts.gov/media/1460595/constitutional-county-courts.pdf'],
  'authority':'Loving County government. County Clerk and Sheriff pages are office-specific. No durable public County-wide career index was found.',
  'review':'Official County homepage and clerk page identify the County site. Search-index review did not find a County-wide job or career route; no career URL is counted.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_loving_county_current_robots_2026-11-05.txt',
  'crawl':'Loving County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'Official Loving County homepage and County Clerk page, with the Texas Office of Court Administration directory, identify the current co.loving.tx.us County domain. No County-wide career index was found in search-index review; the County Sheriff’s Office and Clerk pages are office pages, not proof of a careers board. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_site_verified_no_career_route_found_robots_unavailable','type':'official_county_site_no_career_route_found_robots_unavailable',
  'employer':'Loving County government; no public County-wide employment index identified','vendor':'Official County site; no career vendor found','board':'',
  'coverage':'County site verified; no durable County-wide career route identified. Robots returned HTTP 404 HTML. No page or payload fetched.','source_url':'https://www.co.loving.tx.us/page/loving.Home','terms_status':'terms_not_reviewed_career_route_unresolved_access_authorization_unestablished'},
 '175918':{
  'name':'COUNTY OF LUBBOCK','site':'https://www.lubbockcounty.gov/','career':'https://www.governmentjobs.com/careers/colubbocktx',
  'evidence':['https://www.lubbockcounty.gov/','https://www.governmentjobs.com/careers/colubbocktx','https://www.lubbockcounty.gov/egov/documents/1743625766_33258.pdf'],
  'authority':'Lubbock County Human Resources administers County recruitment through GovernmentJobs/NEOGOV; verify hiring parentage for Sheriff, statutory offices, and district/community-supervision roles.',
  'review':'Current County site and official County policy identify the GovernmentJobs/NEOGOV tenant for County recruitment. NEOGOV robots disallows all paths, so board requests remain on hold.',
  'robots':'200_parseable_path_disallows_300s_linked_neogov_disallow_all','snapshot':'data/public-sector/source-snapshots/tx_county_lubbock_county_current_robots_2026-11-05.txt',
  'crawl':'Lubbock County robots HTTP 200 has path-specific disallows and Crawl-delay: 300 seconds; the GovernmentJobs/NEOGOV robots endpoint separately returns User-agent: * Disallow: /. Hold the board. Robots do not establish terms or reuse permission.',
  'note':'Official Lubbock County site and County HR policy identify GovernmentJobs/NEOGOV as a County recruitment channel. Lubbock County robots rules are parseable HTTP 200, disallow selected County system paths, and specify Crawl-delay: 300 seconds. GovernmentJobs/NEOGOV robots disallows all paths, so no board request is made. Terms and access authorization remain unresolved. Preserve Sheriff, statutory-office, and separate judicial/community-supervision employer parentage per posting. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_career_route_neogov_robots_disallow_all_access_hold','type':'official_county_jobs_tenant_governmentjobs_neogov_robots_disallow_all',
  'employer':'Lubbock County government; verify Sheriff, statutory-office, and judicial/community-supervision employer parentage','vendor':'GovernmentJobs/NEOGOV tenant identified by official County policy; provider robots disallows all paths','board':'https://www.governmentjobs.com/careers/colubbocktx',
  'coverage':'Official County policy identifies GovernmentJobs/NEOGOV recruitment. County host robots has a 300-second delay; vendor robots disallows all paths. Board held pending authorization. No page or payload fetched.','source_url':'https://www.lubbockcounty.gov/egov/documents/1743625766_33258.pdf','terms_status':'terms_not_reviewed_neogov_robots_disallow_all_access_authorization_unestablished'},
 '135057':{
  'name':'COUNTY OF LYNN','site':'https://www.co.lynn.tx.us/','career':'',
  'evidence':['https://www.co.lynn.tx.us/','https://www.co.lynn.tx.us/page/sitemap','https://www.co.lynn.tx.us/upload/page/5422/Job_Posting_Co._Clerk_Deputy_2026.pdf'],
  'authority':'Lynn County government. Sheriff and separate Lynn County Healthcare System hiring channels must remain distinct from County-wide hiring.',
  'review':'Official homepage and sitemap identify Job Openings and Apply for a County Job links, but their destination URL is unresolved. An individual County job notice does not establish a durable online index; no career URL is counted.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_lynn_county_current_robots_2026-11-05.txt',
  'crawl':'Lynn County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'Official Lynn County homepage and sitemap expose Job Openings and Apply for a County Job links, but search-index review did not resolve the destination URL. A standalone job notice is not treated as a durable County-wide board; Lynn County Healthcare System is a distinct employer. No career URL is counted. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_homepage_jobs_and_apply_links_target_unresolved_robots_unavailable','type':'official_county_homepage_career_links_unresolved_robots_unavailable',
  'employer':'Lynn County government; Lynn County Healthcare System and schools are separate employers','vendor':'Official County homepage and sitemap; Job Openings target unresolved','board':'',
  'coverage':'County homepage and sitemap identify employment links, but destination remains unresolved. Robots returned HTTP 404 HTML. No page or payload fetched.','source_url':'https://www.co.lynn.tx.us/page/sitemap','terms_status':'terms_not_reviewed_career_link_target_and_access_authorization_unresolved'},
 '187626':{
  'name':'COUNTY OF MCCULLOCH','site':'https://www.co.mcculloch.tx.us/','career':'',
  'evidence':['https://www.co.mcculloch.tx.us/','https://www.bradytx.com/jobpostings'],
  'authority':'McCulloch County government. Chamber member job-posting pages are separate private-employer discovery and are not County hiring channels.',
  'review':'Official County homepage verifies the County site; no County-wide career index found. Search-indexed Brady/McCulloch Chamber job posts explicitly cover Chamber members and are excluded from County employment.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_mcculloch_county_current_robots_2026-11-05.txt',
  'crawl':'McCulloch County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'Official McCulloch County homepage verifies the Census county-domain candidate. No County-wide career or employment page was identified in search-index review. The Brady/McCulloch County Chamber page labels its openings as Chamber-member jobs and is not evidence of County hiring. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_site_verified_no_career_route_found_chamber_jobs_excluded_robots_unavailable','type':'official_county_site_no_career_route_chamber_employer_jobs_excluded',
  'employer':'McCulloch County government; Chamber members are separate private employers','vendor':'Official County website; no County career index found','board':'',
  'coverage':'County homepage verified; Chamber-member job page excluded. Robots returned HTTP 404 HTML. No page or payload fetched.','source_url':'https://www.co.mcculloch.tx.us/','terms_status':'terms_not_reviewed_career_route_unresolved_access_authorization_unestablished'},
}
def read(path):
 with path.open(encoding='utf-8-sig',newline='') as f:
  r=csv.DictReader(f); return list(r.fieldnames or []),list(r)
def write(path,fields,rows):
 tmp=path.with_suffix(path.suffix+'.tmp')
 with tmp.open('w',encoding='utf-8-sig',newline='') as f:
  w=csv.DictWriter(f,fieldnames=fields,lineterminator='\n'); w.writeheader(); w.writerows(rows)
 try:
  tmp.replace(path)
 except PermissionError:
  # This workspace grants write access to existing data files but denies delete/replace.
  # Keep the complete staged CSV and copy it over the existing file in place.
  with tmp.open('rb') as source, path.open('wb') as target:
   while chunk:=source.read(1024*1024): target.write(chunk)
  tmp.unlink()
def main():
 path=DATA/'public_employer_discovery_queue_2026.csv'; fields,rows=read(path)
 for cid,c in COUNTIES.items():
  found=[r for r in rows if r['census_unit_id'].strip()==cid]
  if len(found)!=1: raise ValueError(f"Expected one row for {c['name']}, got {len(found)}")
  found[0].update({'official_homepage_candidate':c['site'],'homepage_candidate_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_url_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board'],'board_status':c['status'],'crawl_rules_status':c['crawl'],'terms_status':c['terms_status'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','discovery_note':c['note']})
 write(path,fields,rows)
 path=DATA/'public_employer_site_verification_ledger.csv'; fields,rows=read(path); by_id={r['census_unit_id'].strip():r for r in rows}
 for cid,c in COUNTIES.items():
  row={k:'' for k in fields}; row.update({'verification_id':f'TX-COUNTY-XCOHORT-{cid}','census_unit_id':cid,'state':'TX','entity_name_as_listed':c['name'],'homepage_url':c['site'],'homepage_evidence_urls':'; '.join(c['evidence']),'homepage_verification_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_reviewed_page_urls':c['career'],'career_verification_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board'],'board_status':c['status'],'robots_url':c['site'].rstrip('/')+'/robots.txt','robots_http_status':c['robots'],'robots_snapshot':c['snapshot'],'crawl_rules_status':c['crawl'],'terms_url':'','terms_status':c['terms_status'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','verified_on_utc_date':DATE,'evidence_note':c['note']}); by_id[cid]=row
 write(path,fields,list(by_id.values()))
 path=DATA/'public_sector_source_registry.csv'; sf,sources=read(path); source_by_id={r['source_id']:r for r in sources}
 path=DATA/'public_sector_board_test_ledger.csv'; tf,tests=read(path); test_by_id={r['test_id']:r for r in tests}
 for offset,(cid,c) in enumerate(COUNTIES.items()):
  sid='tx_'+c['name'][10:].lower().replace(' ','_')+'_county_career_discovery'; tid=f'PSJ-{325+offset:04d}'
  src={k:'' for k in sf}; src.update({'source_id':sid,'scope':'texas_county_government_jobs','source_type':c['type'],'official_source_url':c['source_url'],'source_vintage':'Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched','source_key_or_identifier':f'census-gul-2026:general_purpose_government:{cid}','coverage_and_use':c['coverage'],'official_employer':c['employer'],'official_career_url':c['career'],'vendor_or_tenant':c['vendor'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','parse_status':'search_index_only_robots_reviewed_no_page_or_feed_parse','payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':c['crawl'],'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':c['status'],'provenance_or_caveat':c['note']}); source_by_id[sid]=src
  test={k:'' for k in tf}; test.update({'test_id':tid,'test_date':DATE,'source_id':sid,'official_employer':c['employer'],'official_career_url':c['career'],'board_source_or_api_url':c['board'] or c['source_url'],'vendor':c['vendor'],'fetch_method':'official search-index review and robots.txt endpoints only; no career or job page requested','fetch_result':'robots_only_no_career_or_job_page_fetched','parse_result':'not_fetched_no_parse','job_payload_evidence':'no job payload requested or retained','crawl_rules_and_terms_review':c['crawl'],'schedule_viability':'not_tested','board_verification_status':c['status'],'limits_or_next_action':'Resolve terms and access authorization before any career-page request or feed assessment; review posting-level hiring parentage before integration.'}); test_by_id[tid]=test
 write(DATA/'public_sector_source_registry.csv',sf,list(source_by_id.values())); write(DATA/'public_sector_board_test_ledger.csv',tf,list(test_by_id.values()))
 print('Recorded Texas X-cohort county site/career review: '+', '.join(c['name'].replace('COUNTY OF ','') for c in COUNTIES.values()))
if __name__=='__main__': main()
