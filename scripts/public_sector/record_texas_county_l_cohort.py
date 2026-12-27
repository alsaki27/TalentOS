"""Record Texas L-cohort county career discovery; only robots endpoints were fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
DATA=ROOT/'data/public-sector'
DATE='2026-11-05'
COUNTIES={
 '113485':{
  'name':'COUNTY OF GARZA','site':'https://www.garzacounty.net/','career':'',
  'evidence':['https://www.txcourts.gov/media/1460597/district-courts.pdf','https://www.garzacounty.net/','https://www.garzacounty.net/upload/page/0052/2025/Dalby%20RFP%20Bond%20Advertisment.pdf'],
  'authority':'Garza County government; the District Court listing identifies a separate judicial unit and must not be confused with County-wide hiring.',
  'review':'The stale Census Angelfire candidate is superseded by the Garza County domain identified in official court materials and County-hosted records. No current County-wide career index was identified; an older Sheriff PDF is a stale single-posting clue and is not counted.',
  'robots':'200_html','snapshot':'data/public-sector/source-snapshots/tx_county_garza_county_current_robots_2026-11-05.txt',
  'crawl':'Garza County robots.txt returned an HTTP 200 HTML response, not parseable as rules; no rules inferred. Terms and automated-access authorization not established.',
  'note':'The stale Census homepage candidate on Angelfire is superseded by garzacounty.net, which is identified in official Texas court materials and used for County-hosted records. The robots endpoint returned HTTP 200 HTML rather than rules; no permission is inferred. Search results surfaced an older Sheriff single-posting PDF, but no current County-wide career index was identified and the old notice is excluded from career coverage. No County, career, application, or job page was requested.',
  'status':'official_county_site_verified_no_current_career_route_found','type':'official_county_site_no_career_route_verified',
  'employer':'Garza County government; the 106th District Court is a separate judicial unit','vendor':'Official County domain; no current countywide career board or feed identified',
  'coverage':'County site verified; no current career route identified. Stale single-posting Sheriff clue excluded. No job payload or feed tested.',
  'source_url':'https://www.garzacounty.net/','board_url':'','terms_url':'','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
 '209534':{
  'name':'COUNTY OF GILLESPIE','site':'https://www.gillespiecounty.gov/','career':'https://www.gillespiecounty.gov/Jobs.aspx',
  'evidence':['https://www.gillespiecounty.gov/','https://www.gillespiecounty.gov/Jobs.aspx','https://www.gillespiecounty.gov/1194/Human-Resources'],
  'authority':'Gillespie County Human Resources supports recruitment; the 216th Judicial District employment category is a separate judicial/CSCD employer route and is excluded from County coverage.',
  'review':'Official County Jobs index provides current employment categories and a separate 216th Judicial District category. The District category is excluded pending employer-specific review.',
  'robots':'200','snapshot':'data/public-sector/source-snapshots/tx_county_gillespie_county_current_robots_2026-11-05.txt',
  'crawl':'Gillespie County robots HTTP 200 parseable CivicEngage rules; administrative, search, RSS, map, and utility paths disallowed; 10-second general Crawl-delay; the Jobs.aspx path is not disallowed. Terms and automated-access authorization remain unreviewed.',
  'note':'Official Gillespie County HR and Jobs pages establish a County employment route and a separate 216th Judicial District employment category; exclude the judicial category from County employer coverage unless hiring parentage is confirmed. Robots.txt returned parseable HTTP 200 CivicEngage rules with a 10-second general Crawl-delay; the Jobs.aspx route is not disallowed. Terms and automated-access authorization remain unresolved. Search-indexed vacancy details were not retained and no County, career, application, or job page was requested.',
  'status':'official_county_career_route_robots_reviewed_terms_unresolved_scope_separated','type':'official_county_career_page_terms_unresolved_scope_review',
  'employer':'Gillespie County government; 216th Judicial District route is separate and excluded','vendor':'County CivicEngage / Jobs.aspx career index; County HR page also provides an application resource',
  'coverage':'Official County Jobs index identified; exclude distinct 216th Judicial District category; robots reviewed; terms and automated access unresolved. No job payload or feed tested.',
  'source_url':'https://www.gillespiecounty.gov/Jobs.aspx','board_url':'https://www.gillespiecounty.gov/Jobs.aspx','terms_url':'','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
 '175885':{
  'name':'COUNTY OF GLASSCOCK','site':'https://www.co.glasscock.tx.us/','career':'https://www.co.glasscock.tx.us/page/Jobs.Openings',
  'evidence':['https://www.co.glasscock.tx.us/','https://www.co.glasscock.tx.us/page/Jobs.Openings'],
  'authority':'Glasscock County government; the County homepage and Job Openings route are first-party County sources.',
  'review':'Official County homepage links Job Openings, and the indexed County page is an Employment Opportunities route; current vacancy freshness remains unconfirmed.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_glasscock_county_current_robots_2026-11-05.txt',
  'crawl':'Glasscock County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization not established.',
  'note':'The official Glasscock County homepage identifies County government and links to Job Openings; search-index results identify an Employment Opportunities page. Freshness was not confirmed and no posting details were retained. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unestablished. No County career, application, or job page was requested.',
  'status':'official_county_career_route_search_index_only_robots_unavailable_freshness_unresolved','type':'official_county_career_page_robots_unavailable_freshness_unresolved',
  'employer':'Glasscock County government','vendor':'Official County Job Openings page; no third-party board or feed identified',
  'coverage':'Official County Job Openings route identified; vacancy freshness, robots rules, terms, and access authorization unresolved. No job payload or feed tested.',
  'source_url':'https://www.co.glasscock.tx.us/page/Jobs.Openings','board_url':'https://www.co.glasscock.tx.us/page/Jobs.Openings','terms_url':'','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
 '135044':{
  'name':'COUNTY OF GOLIAD','site':'https://www.co.goliad.tx.us/','career':'https://www.co.goliad.tx.us/page/goliad.HumanResources',
  'evidence':['https://www.co.goliad.tx.us/','https://www.co.goliad.tx.us/page/goliad.HumanResources','https://www.co.goliad.tx.us/page/goliad.sheriff'],
  'authority':'Goliad County Human Resources provides County employment application resources; Sheriff’s Office recruiting has a separate route. City of Goliad and Goliad ISD are separate employers.',
  'review':'Official County HR page includes an Employment Application resource; Sheriff page identifies separate Sheriff employment opportunities. Do not merge the City or ISD routes.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_goliad_county_current_robots_2026-11-05.txt',
  'crawl':'Goliad County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization not established.',
  'note':'Official Goliad County Human Resources page includes an Employment Application resource, while its Sheriff page identifies a distinct Sheriff employment route. City of Goliad and Goliad ISD career paths are separate employers and excluded. The HR resource is a career/application path, not evidence of an active vacancy. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unestablished. No County career, application, or job page was requested.',
  'status':'official_county_hr_application_route_sheriff_separate_robots_unavailable_terms_unresolved','type':'official_county_hr_application_route_access_unverified',
  'employer':'Goliad County government; Sheriff channel is distinct; City and ISD are excluded','vendor':'Official County Human Resources page with Employment Application resource; Sheriff has a separate career route',
  'coverage':'Official County HR application path identified; Sheriff route kept distinct; no vacancy inferred; robots, terms, and access authorization unresolved. No job payload or feed tested.',
  'source_url':'https://www.co.goliad.tx.us/page/goliad.HumanResources','board_url':'https://www.co.goliad.tx.us/page/goliad.HumanResources','terms_url':'','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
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
  found[0].update({'official_homepage_candidate':c['site'],'homepage_candidate_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_url_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board_url'],'board_status':c['status'],'crawl_rules_status':c['crawl'],'terms_status':c['terms_status'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','discovery_note':c['note']})
 write(path,fields,rows)
 path=DATA/'public_employer_site_verification_ledger.csv'; fields,rows=read(path); by_id={r['census_unit_id'].strip():r for r in rows}
 for cid,c in COUNTIES.items():
  row={k:'' for k in fields}; row.update({'verification_id':f'TX-COUNTY-LCOHORT-{cid}','census_unit_id':cid,'state':'TX','entity_name_as_listed':c['name'],'homepage_url':c['site'],'homepage_evidence_urls':'; '.join(c['evidence']),'homepage_verification_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_reviewed_page_urls':c['career'],'career_verification_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board_url'],'board_status':c['status'],'robots_url':c['site'].rstrip('/')+'/robots.txt','robots_http_status':c['robots'],'robots_snapshot':c['snapshot'],'crawl_rules_status':c['crawl'],'terms_url':c['terms_url'],'terms_status':c['terms_status'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','verified_on_utc_date':DATE,'evidence_note':c['note']}); by_id[cid]=row
 write(path,fields,list(by_id.values()))
 path=DATA/'public_sector_source_registry.csv'; sf,sources=read(path); source_by_id={r['source_id']:r for r in sources}
 path=DATA/'public_sector_board_test_ledger.csv'; tf,tests=read(path); test_by_id={r['test_id']:r for r in tests}
 for offset,(cid,c) in enumerate(COUNTIES.items()):
  sid='tx_'+c['name'][10:].lower().replace(' ','_')+'_county_career_discovery'; tid=f'PSJ-{277+offset:04d}'
  src={k:'' for k in sf}; src.update({'source_id':sid,'scope':'texas_county_government_jobs','source_type':c['type'],'official_source_url':c['source_url'],'source_vintage':'Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched','source_key_or_identifier':f'census-gul-2026:general_purpose_government:{cid}','coverage_and_use':c['coverage'],'official_employer':c['employer'],'official_career_url':c['career'],'vendor_or_tenant':c['vendor'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','parse_status':'search_index_only_robots_reviewed_no_page_or_feed_parse','payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':c['crawl'],'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':c['status'],'provenance_or_caveat':c['note']}); source_by_id[sid]=src
  test={k:'' for k in tf}; test.update({'test_id':tid,'test_date':DATE,'source_id':sid,'official_employer':c['employer'],'official_career_url':c['career'],'board_source_or_api_url':c['board_url'] or c['source_url'],'vendor':c['vendor'],'fetch_method':'official search-index review and robots.txt endpoints only; no career or job page requested','fetch_result':'robots_only_no_career_or_job_page_fetched','parse_result':'not_fetched_no_parse','job_payload_evidence':'no job payload requested or retained','crawl_rules_and_terms_review':c['crawl'],'schedule_viability':'not_tested','board_verification_status':c['status'],'limits_or_next_action':'Resolve terms and access authorization before any career-page request or feed assessment; review freshness and hiring parentage after access is established.'}); test_by_id[tid]=test
 write(DATA/'public_sector_source_registry.csv',sf,list(source_by_id.values())); write(DATA/'public_sector_board_test_ledger.csv',tf,list(test_by_id.values()))
 print('Recorded Texas L-cohort county site/career review: '+', '.join(c['name'].replace('COUNTY OF ','') for c in COUNTIES.values()))
if __name__=='__main__': main()
