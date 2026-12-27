"""Record Texas R-cohort county career discovery; only robots endpoints were fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
DATA=ROOT/'data/public-sector'
DATE='2026-11-05'
COUNTIES={
 '113499':{
  'name':'COUNTY OF IRION','site':'https://www.co.irion.tx.us/','career':'https://www.co.irion.tx.us/jobs.aspx',
  'evidence':['https://www.co.irion.tx.us/','https://www.co.irion.tx.us/jobs.aspx','https://www.co.irion.tx.us/list.aspx'],
  'authority':'Irion County government; search-index evidence identifies the Sheriff category in the County job module. Verify the hiring office for each role; Irion County ISD and the Water Conservation District are separate employers.',
  'review':'Official County Employment Opportunities and Jobs routes identify a County-hosted job module. Search-index evidence shows only a Sheriff category; no County-wide openings coverage is inferred.',
  'robots':'200_parseable_path_specific_disallows_10s','snapshot':'data/public-sector/source-snapshots/tx_county_irion_county_current_robots_2026-11-05.txt',
  'crawl':'Irion County robots HTTP 200 is parseable with specified system, search, RSS, and administration disallows and a 10-second general crawl delay. The County Jobs path is not listed as disallowed. Terms and automated-access authorization remain unresolved.',
  'note':'The current Irion County homepage identifies Employment Opportunities, and its County-hosted Jobs module is the official career route. Search-index evidence shows a Sheriff-specific category; preserve that department scope rather than assuming general County vacancy coverage. Irion County ISD and Irion County Water Conservation District are separate employers. robots.txt is parseable HTTP 200 with a 10-second general crawl delay and does not disallow the Jobs path. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_career_route_department_only_robots_parseable_terms_unresolved','type':'official_county_department_career_module_robots_parseable',
  'employer':'Irion County government; County Jobs module search-index evidence is Sheriff-category only; exclude ISD and Water Conservation District','vendor':'Official County-hosted CivicEngage Jobs module; provider terms not reviewed','board':'https://www.co.irion.tx.us/jobs.aspx',
  'coverage':'Official County Jobs module identified, but observed search-index category is Sheriff-only; do not treat it as proof of a complete County-wide board. Robots sets a 10-second crawl delay; terms and access unresolved. No page or payload fetched.','source_url':'https://www.co.irion.tx.us/jobs.aspx','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
 '135051':{
  'name':'COUNTY OF JACK','site':'https://www.jackcounty.texas.gov/','career':'https://www.jackcountysheriff.com/home.html',
  'evidence':['https://www.jackcounty.texas.gov/media/886','https://www.jackcounty.texas.gov/media/1081','https://www.tcole.texas.gov/document/hiring-flyer-11-25.pdf','https://www.jackcountysheriff.com/home.html'],
  'authority':'Jack County government; the discovered route is the County Sheriff’s Office recruiting page. Other County offices may use separate application channels.',
  'review':'County-hosted documents on the current jackcounty.texas.gov domain and a Texas Commission on Law Enforcement notice verify County site control; the Sheriff’s Office site is the identified recruiting channel. No County-wide career index was verified.',
  'robots':'200_parseable_path_disallows','snapshot':'data/public-sector/source-snapshots/tx_county_jack_county_current_robots_2026-11-05.txt',
  'crawl':'Jack County robots HTTP 200 is parseable and disallows specified Drupal/system paths; the Sheriff career homepage is on a separate host. The Jack County Sheriff robots endpoint returns HTTP 200 with selected path disallows and no site-wide block. Terms and automated-access authorization remain unresolved.',
  'note':'County-hosted current documents on jackcounty.texas.gov and Texas Commission on Law Enforcement evidence verify the current County domain and Sheriff recruiting reference, superseding the stale Census jackcounty.org candidate. The discovered careers route is Jack County Sheriff’s Office only; no County-wide HR job index was identified. Keep any district/judicial employer attribution separate. County robots.txt is parseable HTTP 200 with specified path disallows; the distinct Sheriff domain robots.txt is HTTP 200 with selected path disallows. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_site_and_sheriff_route_verified_countywide_board_not_found_terms_unresolved','type':'official_county_site_department_only_sheriff_career_route',
  'employer':'Jack County government; recorded career route is Sheriff’s Office only; review statutory district/judicial roles separately','vendor':'Jack County Sheriff’s Office recruiting site; no County-wide HR board verified','board':'https://www.jackcountysheriff.com/home.html',
  'coverage':'Current County domain is corroborated by County-hosted documents and TCOLE; Sheriff careers route is a distinct departmental source. County-wide job board not identified. No job content fetched.','source_url':'https://www.jackcountysheriff.com/home.html','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
 '175901':{
  'name':'COUNTY OF JACKSON','site':'https://www.co.jackson.tx.us/','career':'https://www.co.jackson.tx.us/page/jackson.jobs.openings',
  'evidence':['https://www.co.jackson.tx.us/','https://www.co.jackson.tx.us/page/jackson.jobs.openings','https://www.co.jackson.tx.us/upload/page/2363/docs/Employee%20Info/PersonnelPolicyAmended051424.pdf'],
  'authority':'Jackson County government; review the named County office and hiring authority for each role. The Navigation District, Groundwater Conservation District, ISD, and City employers are separate.',
  'review':'Official County Job Openings page identifies County applications and a County job index; vacancy freshness is not confirmed because search-index evidence is several months old.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_jackson_county_current_robots_2026-11-05.txt',
  'crawl':'Jackson County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'Official Jackson County homepage and Job Openings page identify the County job index. Search-index evidence is several months old, so vacancy freshness is unconfirmed; no job titles or details were retained. Keep the Navigation District, Groundwater Conservation District, school district, and municipalities separate unless a posting establishes County hiring authority. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested.',
  'status':'official_county_career_route_vacancy_freshness_unconfirmed_robots_unavailable','type':'official_county_career_page_robots_unavailable_freshness_unconfirmed',
  'employer':'Jackson County government; Navigation and Groundwater Conservation districts, ISD, and municipalities excluded','vendor':'Official County Job Openings page (County-hosted template/provider terms unresolved)','board':'https://www.co.jackson.tx.us/page/jackson.jobs.openings',
  'coverage':'Official County career route identified; vacancy freshness and terms unresolved. Robots returned HTTP 404 HTML; no job page or payload fetched.','source_url':'https://www.co.jackson.tx.us/page/jackson.jobs.openings','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
 '175902':{
  'name':'COUNTY OF JASPER','site':'https://www.co.jasper.tx.us/','career':'https://www.co.jasper.tx.us/page/Jobs.Openings',
  'evidence':['https://www.co.jasper.tx.us/','https://www.co.jasper.tx.us/page/Jobs.Openings','https://www.co.jasper.tx.us/upload/page/1139/docs/Jobs/APPLICATION%20FOR%20EMPLOYMENT.pdf'],
  'authority':'Jasper County government; the official index distinguishes general County and Sheriff applications. Record the County office or department as named by each vacancy. City of Jasper, Jasper ISD, and Jasper County Water Control and Improvement District are separate employers.',
  'review':'Official Jasper County Employment Opportunities page provides separate general County and Sheriff application resources and lists current job openings. A separate Jasper County–City of Newton route in Illinois remains a different unresolved Census row.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_jasper_county_current_robots_2026-11-05.txt',
  'crawl':'Jasper County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'Official Jasper County, Texas Employment Opportunities page identifies general County and Sheriff application channels. Preserve posting-level department attribution and keep the City of Jasper, Jasper ISD, and separate water district out of the County denominator. This Texas source is distinct from the unresolved shared Jasper County–City of Newton career route in Illinois. Search-index vacancy evidence is not retained; freshness and access authorization remain unresolved. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. No career, application, or job page was requested.',
  'status':'official_county_career_route_general_and_sheriff_channels_robots_unavailable','type':'official_county_career_page_separate_general_sheriff_channels',
  'employer':'Jasper County, Texas government; City of Jasper, ISD, and water district excluded; Illinois Jasper/City of Newton source is separate','vendor':'Official County Employment Opportunities index with general and Sheriff applications','board':'https://www.co.jasper.tx.us/page/Jobs.Openings',
  'coverage':'Official County career index and separate application channels identified. Robots returned HTTP 404 HTML; terms, access authorization, and vacancy freshness unresolved. No job page or payload fetched.','source_url':'https://www.co.jasper.tx.us/page/Jobs.Openings','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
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
  row={k:'' for k in fields}; row.update({'verification_id':f'TX-COUNTY-RCOHORT-{cid}','census_unit_id':cid,'state':'TX','entity_name_as_listed':c['name'],'homepage_url':c['site'],'homepage_evidence_urls':'; '.join(c['evidence']),'homepage_verification_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_reviewed_page_urls':c['career'],'career_verification_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board'],'board_status':c['status'],'robots_url':c['site'].rstrip('/')+'/robots.txt','robots_http_status':c['robots'],'robots_snapshot':c['snapshot'],'crawl_rules_status':c['crawl'],'terms_url':'','terms_status':c['terms_status'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','verified_on_utc_date':DATE,'evidence_note':c['note']}); by_id[cid]=row
 write(path,fields,list(by_id.values()))
 path=DATA/'public_sector_source_registry.csv'; sf,sources=read(path); source_by_id={r['source_id']:r for r in sources}
 path=DATA/'public_sector_board_test_ledger.csv'; tf,tests=read(path); test_by_id={r['test_id']:r for r in tests}
 for offset,(cid,c) in enumerate(COUNTIES.items()):
  sid='tx_'+c['name'][10:].lower().replace(' ','_')+'_county_career_discovery'; tid=f'PSJ-{301+offset:04d}'
  src={k:'' for k in sf}; src.update({'source_id':sid,'scope':'texas_county_government_jobs','source_type':c['type'],'official_source_url':c['source_url'],'source_vintage':'Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched','source_key_or_identifier':f'census-gul-2026:general_purpose_government:{cid}','coverage_and_use':c['coverage'],'official_employer':c['employer'],'official_career_url':c['career'],'vendor_or_tenant':c['vendor'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','parse_status':'search_index_only_robots_reviewed_no_page_or_feed_parse','payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':c['crawl'],'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':c['status'],'provenance_or_caveat':c['note']}); source_by_id[sid]=src
  test={k:'' for k in tf}; test.update({'test_id':tid,'test_date':DATE,'source_id':sid,'official_employer':c['employer'],'official_career_url':c['career'],'board_source_or_api_url':c['board'] or c['source_url'],'vendor':c['vendor'],'fetch_method':'official search-index review and robots.txt endpoints only; no career or job page requested','fetch_result':'robots_only_no_career_or_job_page_fetched','parse_result':'not_fetched_no_parse','job_payload_evidence':'no job payload requested or retained','crawl_rules_and_terms_review':c['crawl'],'schedule_viability':'not_tested','board_verification_status':c['status'],'limits_or_next_action':'Resolve terms and access authorization before any career-page request or feed assessment; review posting-level hiring parentage before integration.'}); test_by_id[tid]=test
 write(DATA/'public_sector_source_registry.csv',sf,list(source_by_id.values())); write(DATA/'public_sector_board_test_ledger.csv',tf,list(test_by_id.values()))
 print('Recorded Texas R-cohort county site/career review: '+', '.join(c['name'].replace('COUNTY OF ','') for c in COUNTIES.values()))
if __name__=='__main__': main()
