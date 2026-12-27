"""Record Texas U-cohort county career discovery; only robots endpoints were fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
DATA=ROOT/'data/public-sector'
DATE='2026-11-05'
COUNTIES={
 '175909':{
  'name':'COUNTY OF KERR','site':'https://kerrcountytx.gov/','career':'https://kerrcountytx.gov/human-resources',
  'evidence':['https://kerrcountytx.gov/','https://kerrcountytx.gov/human-resources'],
  'authority':'Kerr County Human Resources identifies County openings and separate County and Sheriff application forms. Attribute district-court and other elected-office roles to the legally named hiring employer at posting level.',
  'review':'Official County Human Resources page identifies current openings and County/Sheriff application channels. Posting freshness and source completeness remain unconfirmed.',
  'robots':'200_parseable_wildcard_allow_gptbot_disallow','snapshot':'data/public-sector/source-snapshots/tx_county_kerr_county_current_robots_2026-11-05.txt',
  'crawl':'Kerr County robots HTTP 200 disallows GPTBot at all paths and has an empty Disallow for User-agent: *. No crawl delay is specified. Robots guidance does not establish terms or automated access authorization.',
  'note':'Official Kerr County homepage and Human Resources page verify kerrcountytx.gov as the current County domain and identify Current Openings plus County and Sheriff application channels. The County robots endpoint returns HTTP 200, disallows GPTBot, and has an empty wildcard Disallow; no crawl delay is specified. This does not establish access or reuse permission. Preserve distinct Sheriff, district-court, and other employer parentage at posting level. Terms and authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_hr_current_openings_robots_parseable_terms_unresolved','type':'official_county_human_resources_current_openings_county_and_sheriff_channels',
  'employer':'Kerr County government; separate County and Sheriff application channels; verify district-court and other hiring parentage','vendor':'Official County Human Resources page; no external tenant established','board':'https://kerrcountytx.gov/human-resources',
  'coverage':'Official HR route lists County openings and County/Sheriff application channels. Robots wildcard allows paths but GPTBot is disallowed; terms/access remain unresolved. No page or payload fetched.','source_url':'https://kerrcountytx.gov/human-resources','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
 '175910':{
  'name':'COUNTY OF KIMBLE','site':'https://www.co.kimble.tx.us/','career':'https://www.co.kimble.tx.us/page/Jobs.Openings',
  'evidence':['https://www.co.kimble.tx.us/','https://www.co.kimble.tx.us/page/Jobs.Openings','https://www.co.kimble.tx.us/page/Contact'],
  'authority':'Kimble County official Job Openings page links to a County employment application submitted to the Treasurer. Confirm each listed opportunity’s actual hiring entity before attribution; separate districts and partner agencies are not presumed County employees.',
  'review':'Official County homepage and Job Openings page identify an Employment Opportunities index and County application instructions. The indexed opportunity’s employer parentage and freshness are not independently confirmed.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_kimble_county_current_robots_2026-11-05.txt',
  'crawl':'Kimble County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'Official Kimble County homepage and Job Openings page identify the County employment index and application route through the Treasurer. An indexed opportunity mentions Wildlife Services, so confirm the employer before treating any individual role as County employment. Kimble County robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_jobs_page_indexed_employer_parentage_unconfirmed_robots_unavailable','type':'official_county_employment_index_employer_parentage_to_verify_robots_unavailable',
  'employer':'Kimble County government; confirm individual opportunity employer, including separately administered programs','vendor':'Official County-hosted Job Openings page and County employment application','board':'https://www.co.kimble.tx.us/page/Jobs.Openings',
  'coverage':'Official County Job Openings index identified; parentage/freshness unresolved. Robots returned HTTP 404 HTML; terms/access unresolved. No page or payload fetched.','source_url':'https://www.co.kimble.tx.us/page/Jobs.Openings','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
 '209535':{
  'name':'COUNTY OF KNOX','site':'https://www.knoxcountytexas.org/','career':'https://www.knoxcountytexas.org/page/knox.employment.opportunities',
  'evidence':['https://www.knoxcountytexas.org/','https://www.knoxcountytexas.org/page/knox.employment.opportunities'],
  'authority':'Knox County, Texas government; preserve named County department and Sheriff hiring authority per posting. Knox County Schools and other districts are separate employers.',
  'review':'Official Knox County, Texas search-indexed Employment Opportunities page identifies an Employment Application, an Employment Opportunities section, and job leads. Current vacancy status and index completeness are not independently verified.',
  'robots':'200_parseable_content_signals_allow_10s_unspecified','snapshot':'data/public-sector/source-snapshots/tx_county_knox_county_current_robots_2026-11-05.txt',
  'crawl':'Knox County robots HTTP 200 is parseable. User-agent: * has Content-Signal: search=yes, ai-train=no, use=reference and Allow: /. Named crawler groups including GPTBot are disallowed. No crawl delay is specified. Signals and robots do not establish automated access or content-reuse authorization.',
  'note':'Official Knox County, Texas homepage and Employment Opportunities page identify the County career index and application route; distinguish Knox County, Texas from unrelated Knox County governments and exclude Knox County Schools. Search-index vacancy freshness is not independently confirmed. The robots endpoint returns HTTP 200 with search=yes, ai-train=no, use=reference and wildcard Allow: /, while named crawler groups including GPTBot are disallowed; no crawl delay is specified. Content signals do not grant job-data reuse permission. Terms and authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_employment_index_robots_content_signals_terms_unresolved','type':'official_county_career_page_content_signals_no_fetch',
  'employer':'Knox County, Texas government; Knox County Schools and other districts are separate employers','vendor':'Official County-hosted Employment Opportunities page','board':'https://www.knoxcountytexas.org/page/knox.employment.opportunities',
  'coverage':'Official County Employment Opportunities page identified. Robots allows wildcard paths and signals search=yes, ai-train=no, use=reference; named crawlers are disallowed. Terms/access remain unresolved. No page or payload fetched.','source_url':'https://www.knoxcountytexas.org/page/knox.employment.opportunities','terms_status':'terms_not_reviewed_content_signal_does_not_grant_reuse_access_authorization_unestablished'},
 '175912':{
  'name':'COUNTY OF LAMB','site':'https://www.co.lamb.tx.us/page/homepage','career':'https://www.co.lamb.tx.us/page/WE%20ARE%20HIRING',
  'evidence':['https://www.co.lamb.tx.us/page/homepage','https://www.co.lamb.tx.us/page/WE%20ARE%20HIRING'],
  'authority':'Lamb County government; the official Job Openings route is County-hosted. Attribute Sheriff and individual elected-office hiring to the named County authority at posting level.',
  'review':'Official County homepage links Job Openings to a County-hosted Job Opening(s) route. Search-index evidence recently reported no openings, but no page was requested and vacancy status is not asserted.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_lamb_county_current_robots_2026-11-05.txt',
  'crawl':'Lamb County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'Official Lamb County homepage identifies the current co.lamb.tx.us domain and links Job Openings to the County-hosted WE ARE HIRING route, superseding the stale Census candidate lambco.tx.us. Search-index evidence indicates the page recently said there were no openings, but freshness is not confirmed and no vacancy details were retained. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested.',
  'status':'official_county_job_openings_route_indexed_robots_unavailable_vacancy_freshness_unconfirmed','type':'official_county_hosted_job_openings_route_robots_unavailable',
  'employer':'Lamb County government; verify Sheriff and elected-office roles by named hiring authority','vendor':'Official County-hosted WE ARE HIRING page','board':'https://www.co.lamb.tx.us/page/WE%20ARE%20HIRING',
  'coverage':'Official County homepage Job Openings link and County-hosted employment route identified. Search-index freshness is unconfirmed; robots returned HTTP 404 HTML. No page or payload fetched.','source_url':'https://www.co.lamb.tx.us/page/WE%20ARE%20HIRING','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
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
  row={k:'' for k in fields}; row.update({'verification_id':f'TX-COUNTY-UCOHORT-{cid}','census_unit_id':cid,'state':'TX','entity_name_as_listed':c['name'],'homepage_url':c['site'],'homepage_evidence_urls':'; '.join(c['evidence']),'homepage_verification_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_reviewed_page_urls':c['career'],'career_verification_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board'],'board_status':c['status'],'robots_url':c['site'].rstrip('/')+'/robots.txt','robots_http_status':c['robots'],'robots_snapshot':c['snapshot'],'crawl_rules_status':c['crawl'],'terms_url':'','terms_status':c['terms_status'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','verified_on_utc_date':DATE,'evidence_note':c['note']}); by_id[cid]=row
 write(path,fields,list(by_id.values()))
 path=DATA/'public_sector_source_registry.csv'; sf,sources=read(path); source_by_id={r['source_id']:r for r in sources}
 path=DATA/'public_sector_board_test_ledger.csv'; tf,tests=read(path); test_by_id={r['test_id']:r for r in tests}
 for offset,(cid,c) in enumerate(COUNTIES.items()):
  sid='tx_'+c['name'][10:].lower().replace(' ','_')+'_county_career_discovery'; tid=f'PSJ-{313+offset:04d}'
  src={k:'' for k in sf}; src.update({'source_id':sid,'scope':'texas_county_government_jobs','source_type':c['type'],'official_source_url':c['source_url'],'source_vintage':'Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched','source_key_or_identifier':f'census-gul-2026:general_purpose_government:{cid}','coverage_and_use':c['coverage'],'official_employer':c['employer'],'official_career_url':c['career'],'vendor_or_tenant':c['vendor'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','parse_status':'search_index_only_robots_reviewed_no_page_or_feed_parse','payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':c['crawl'],'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':c['status'],'provenance_or_caveat':c['note']}); source_by_id[sid]=src
  test={k:'' for k in tf}; test.update({'test_id':tid,'test_date':DATE,'source_id':sid,'official_employer':c['employer'],'official_career_url':c['career'],'board_source_or_api_url':c['board'] or c['source_url'],'vendor':c['vendor'],'fetch_method':'official search-index review and robots.txt endpoints only; no career or job page requested','fetch_result':'robots_only_no_career_or_job_page_fetched','parse_result':'not_fetched_no_parse','job_payload_evidence':'no job payload requested or retained','crawl_rules_and_terms_review':c['crawl'],'schedule_viability':'not_tested','board_verification_status':c['status'],'limits_or_next_action':'Resolve terms and access authorization before any career-page request or feed assessment; review posting-level hiring parentage before integration.'}); test_by_id[tid]=test
 write(DATA/'public_sector_source_registry.csv',sf,list(source_by_id.values())); write(DATA/'public_sector_board_test_ledger.csv',tf,list(test_by_id.values()))
 print('Recorded Texas U-cohort county site/career review: '+', '.join(c['name'].replace('COUNTY OF ','') for c in COUNTIES.values()))
if __name__=='__main__': main()
