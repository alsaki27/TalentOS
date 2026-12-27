"""Record Texas Y-cohort county career discovery; only robots endpoints were fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
DATA=ROOT/'data/public-sector'
DATE='2026-11-05'
COUNTIES={
 '175919':{
  'name':'COUNTY OF MCLENNAN','site':'https://www.mclennan.gov/','career':'https://www.mclennan.gov/1259/Careers',
  'evidence':['https://www.mclennan.gov/','https://www.mclennan.gov/1259/Careers','https://www.mclennan.gov/413/Human-Resources'],
  'authority':'McLennan County Human Resources coordinates County recruitment; its official Careers page says applications are routed to the responsible hiring department. Verify each department’s legal hiring authority and exclude separate school, city, and district employers.',
  'review':'Official County Careers page describes online applications and a separate Career Opportunities portal. The portal destination remains unresolved from search-index review; the County Careers page is retained as the official entrypoint.',
  'robots':'403_cloudflare_html','snapshot':'data/public-sector/source-snapshots/tx_county_mclennan_county_current_robots_2026-11-05.txt',
  'crawl':'McLennan County robots request returned HTTP 403 Cloudflare challenge HTML; no robots rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'Official McLennan County website and Careers page verify the current mclennan.gov County domain and online application process. The County Careers page links to a Career Opportunities portal, but search-index review did not resolve its destination. McLennan County robots.txt returned HTTP 403 Cloudflare challenge HTML; no rules or permission are inferred. The County page routes applications to the responsible department, so preserve named employer parentage. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_careers_page_portal_destination_unresolved_robots_403','type':'official_county_careers_portal_destination_unresolved_robots_challenge',
  'employer':'McLennan County government; applications routed to named hiring department; schools, cities, and other districts are separate','vendor':'Official County Careers page links a separate portal; portal vendor unresolved','board':'https://www.mclennan.gov/1259/Careers',
  'coverage':'Official County Careers entrypoint and online process identified; portal destination unresolved. Robots returned HTTP 403 Cloudflare HTML. Terms/access unresolved. No page or payload fetched.','source_url':'https://www.mclennan.gov/1259/Careers','terms_status':'terms_not_reviewed_portal_destination_and_access_authorization_unresolved'},
 '194118':{
  'name':'COUNTY OF MCMULLEN','site':'https://mcmullencounty.org/','career':'https://mcmullencounty.org/county-jobs/',
  'evidence':['https://mcmullencounty.org/','https://mcmullencounty.org/county-jobs/','https://www.txcourts.gov/media/1460591/2025-county-clerk-offices.pdf'],
  'authority':'McMullen County government; County Jobs page links a County employment application. McMullen County ISD and 156th Judicial District roles are separate employers.',
  'review':'Official County-hosted County Jobs page identifies a County employment application. Vacancy index and live-posting scope are not established.',
  'robots':'200_parseable_admin_path_disallow','snapshot':'data/public-sector/source-snapshots/tx_county_mcmullen_county_current_robots_2026-11-05.txt',
  'crawl':'McMullen County robots HTTP 200 is parseable and disallows /wp-admin/ while allowing wp-admin/admin-ajax.php; no crawl delay is specified. The County Jobs route is not listed as disallowed. Terms and access authorization remain unresolved.',
  'note':'Official McMullen County homepage, County Judge page, and Texas Office of Court Administration directory identify mcmullencounty.org as the County site, superseding the stale Census co.mcmullen.tx.us candidate. The County Jobs page links an employment application but does not establish a current vacancy index. Keep McMullen County ISD and the multi-county 156th Judicial District separate. Robots.txt is HTTP 200 and disallows /wp-admin/ only among the observed paths; the County Jobs route is not listed as disallowed. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_jobs_page_application_route_no_vacancy_index_robots_parseable','type':'official_county_jobs_application_route_wp_robots_path_specific',
  'employer':'McMullen County government; McMullen County ISD and 156th Judicial District are separate employers','vendor':'Official County-hosted County Jobs page and employment application','board':'https://mcmullencounty.org/county-jobs/',
  'coverage':'Official County Jobs/application route identified; no live vacancy index established. Robots is parseable with only a wp-admin disallow. Terms/access unresolved. No page or payload fetched.','source_url':'https://mcmullencounty.org/county-jobs/','terms_status':'terms_not_reviewed_vacancy_index_and_access_authorization_unresolved'},
 '175920':{
  'name':'COUNTY OF MADISON','site':'https://www.co.madison.tx.us/','career':'https://www.co.madison.tx.us/page/madison.Jobs.Openings',
  'evidence':['https://www.co.madison.tx.us/','https://www.co.madison.tx.us/page/madison.Jobs.Openings','https://www.co.madison.tx.us/upload/page/0418/personnel%20policy%20updated%20sept17%20pdf.pdf'],
  'authority':'Madison County government. The Jobs page separately labels Sheriff roles and lists District Attorney and Auditor roles; confirm appointment/legal employer parentage for statutory offices and courts.',
  'review':'Official County Jobs page and personnel policy identify County hiring/application channels. Search-index evidence includes Sheriff, District Attorney, and Auditor sections; posting-level hiring parentage is required.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_madison_county_current_robots_2026-11-05.txt',
  'crawl':'Madison County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'Official Madison County homepage and Jobs page identify the current County employment index and application channels; County personnel policy describes recruitment and applications. The indexed page separates Sheriff positions and lists District Attorney/Auditor roles, whose hiring authority must be verified per posting. Keep Madison County ISD, city, appraisal-district, and other employers distinct. County robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_jobs_index_multiple_offices_parentage_review_robots_unavailable','type':'official_county_jobs_page_sheriff_da_auditor_channels_robots_unavailable',
  'employer':'Madison County government; Sheriff, DA, and Auditor role parentage requires posting-level review','vendor':'Official County-hosted Jobs page and County application','board':'https://www.co.madison.tx.us/page/madison.Jobs.Openings',
  'coverage':'Official County Jobs index identified; distinguish office-level and statutory hiring authorities. Robots returned HTTP 404 HTML; terms/access unresolved. No page or payload fetched.','source_url':'https://www.co.madison.tx.us/page/madison.Jobs.Openings','terms_status':'terms_not_reviewed_employer_parentage_and_access_authorization_unresolved'},
 '175921':{
  'name':'COUNTY OF MARION','site':'https://www.co.marion.tx.us/','career':'https://www.co.marion.tx.us/page/marion.Jobs.Openings',
  'evidence':['https://www.co.marion.tx.us/','https://www.co.marion.tx.us/page/marion.Jobs.Openings','https://www.etcog.org/marion-county'],
  'authority':'Marion County government. Verify hiring parentage for Sheriff, County offices, and any listed district or community-supervision positions; Upshur/Marion CSCD is a separate employer.',
  'review':'Official County-hosted Jobs page identifies a County employment application and current-job section. Current posting status and index completeness are not independently confirmed.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_marion_county_current_robots_2026-11-05.txt',
  'crawl':'Marion County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'Official Marion County homepage and County-hosted Jobs page identify the current County site and employment application. Preserve named Sheriff and County-office parentage; exclude the Upshur/Marion CSCD as a separate judicial employer and review any district-office roles individually. The County robots endpoint returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_jobs_page_current_opening_section_robots_unavailable_scope_review','type':'official_county_jobs_page_application_and_openings_section_robots_unavailable',
  'employer':'Marion County government; Upshur/Marion CSCD is separate; verify Sheriff and district office parentage','vendor':'Official County-hosted Jobs page and employment application','board':'https://www.co.marion.tx.us/page/marion.Jobs.Openings',
  'coverage':'Official County Jobs/application page identified. CSCD is excluded from County-only hiring. Robots returned HTTP 404 HTML; terms/access unresolved. No page or payload fetched.','source_url':'https://www.co.marion.tx.us/page/marion.Jobs.Openings','terms_status':'terms_not_reviewed_employer_parentage_and_access_authorization_unresolved'},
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
  row={k:'' for k in fields}; row.update({'verification_id':f'TX-COUNTY-YCOHORT-{cid}','census_unit_id':cid,'state':'TX','entity_name_as_listed':c['name'],'homepage_url':c['site'],'homepage_evidence_urls':'; '.join(c['evidence']),'homepage_verification_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_reviewed_page_urls':c['career'],'career_verification_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board'],'board_status':c['status'],'robots_url':c['site'].rstrip('/')+'/robots.txt','robots_http_status':c['robots'],'robots_snapshot':c['snapshot'],'crawl_rules_status':c['crawl'],'terms_url':'','terms_status':c['terms_status'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','verified_on_utc_date':DATE,'evidence_note':c['note']}); by_id[cid]=row
 write(path,fields,list(by_id.values()))
 path=DATA/'public_sector_source_registry.csv'; sf,sources=read(path); source_by_id={r['source_id']:r for r in sources}
 path=DATA/'public_sector_board_test_ledger.csv'; tf,tests=read(path); test_by_id={r['test_id']:r for r in tests}
 for offset,(cid,c) in enumerate(COUNTIES.items()):
  sid='tx_'+c['name'][10:].lower().replace(' ','_')+'_county_career_discovery'; tid=f'PSJ-{329+offset:04d}'
  src={k:'' for k in sf}; src.update({'source_id':sid,'scope':'texas_county_government_jobs','source_type':c['type'],'official_source_url':c['source_url'],'source_vintage':'Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched','source_key_or_identifier':f'census-gul-2026:general_purpose_government:{cid}','coverage_and_use':c['coverage'],'official_employer':c['employer'],'official_career_url':c['career'],'vendor_or_tenant':c['vendor'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','parse_status':'search_index_only_robots_reviewed_no_page_or_feed_parse','payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':c['crawl'],'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':c['status'],'provenance_or_caveat':c['note']}); source_by_id[sid]=src
  test={k:'' for k in tf}; test.update({'test_id':tid,'test_date':DATE,'source_id':sid,'official_employer':c['employer'],'official_career_url':c['career'],'board_source_or_api_url':c['board'] or c['source_url'],'vendor':c['vendor'],'fetch_method':'official search-index review and robots.txt endpoints only; no career or job page requested','fetch_result':'robots_only_no_career_or_job_page_fetched','parse_result':'not_fetched_no_parse','job_payload_evidence':'no job payload requested or retained','crawl_rules_and_terms_review':c['crawl'],'schedule_viability':'not_tested','board_verification_status':c['status'],'limits_or_next_action':'Resolve terms and access authorization before any career-page request or feed assessment; review posting-level hiring parentage before integration.'}); test_by_id[tid]=test
 write(DATA/'public_sector_source_registry.csv',sf,list(source_by_id.values())); write(DATA/'public_sector_board_test_ledger.csv',tf,list(test_by_id.values()))
 print('Recorded Texas Y-cohort county site/career review: '+', '.join(c['name'].replace('COUNTY OF ','') for c in COUNTIES.values()))
if __name__=='__main__': main()
