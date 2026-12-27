"""Record Texas P-cohort county career discovery; only robots endpoints were fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
DATA=ROOT/'data/public-sector'
DATE='2026-11-05'
COUNTIES={
 '183772':{
  'name':'COUNTY OF HENDERSON','site':'https://www.henderson-county.com/','career':'https://www.henderson-county.com/Jobs.aspx',
  'evidence':['https://www.henderson-county.com/','https://www.henderson-county.com/236/Human-Resources','https://www.henderson-county.com/Jobs.aspx'],
  'authority':'Henderson County Human Resources coordinates County employment; Sheriff applications are a distinct department channel and require role-level attribution.',
  'review':'Official County Human Resources page provides the County employment application; the County site also has a Jobs module. Treat current contents and the module’s scope as unconfirmed until an authorized page review.',
  'robots':'200_parseable_path_specific_disallows','snapshot':'data/public-sector/source-snapshots/tx_county_henderson_county_current_robots_2026-11-05.txt',
  'crawl':'Henderson County robots HTTP 200 is parseable; general rules disallow specified administrative/search paths and set Crawl-delay: 10. The Jobs route is not listed as disallowed. Robots guidance does not establish automated access or reuse authorization.',
  'note':'Official Henderson County homepage and Human Resources page verify the County site and employment channel. HR provides a downloadable employment application, and the official Jobs module is a career-route lead; whether the module is County-only and whether its indexed listing is current remain unresolved. The Sheriff has a separate application resource. robots.txt is parseable HTTP 200 with specified path disallows and a 10-second general crawl delay; /Jobs.aspx is not disallowed. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_career_route_scope_and_freshness_unconfirmed_robots_parseable_terms_unresolved','type':'official_county_jobs_module_and_hr_application_scope_unconfirmed',
  'employer':'Henderson County government; Sheriff channel requires posting-level attribution; City of Henderson and Henderson County Appraisal District excluded','vendor':'Official Henderson County Human Resources application and County Jobs module; module scope unresolved','board':'https://www.henderson-county.com/Jobs.aspx',
  'coverage':'Official County HR and Jobs routes identified. Robots permits the observed Jobs path and specifies a 10-second crawl delay; terms, freshness, and County-only module scope need review before integration. No page or payload fetched.','source_url':'https://www.henderson-county.com/236/Human-Resources','terms_status':'terms_not_reviewed_scope_and_access_authorization_unestablished'},
 '194116':{
  'name':'COUNTY OF HIDALGO','site':'https://www.hidalgocounty.us/','career':'https://www.hidalgocounty.us/1528/Jobs/1000',
  'evidence':['https://www.hidalgocounty.us/1528/Jobs/1000','https://www.hidalgocounty.us/ArchiveCenter/ViewFile/Item/628','https://www.governmentjobs.com/careers/hidalgocountytx'],
  'authority':'Hidalgo County Human Resources provides the County career portal; confirm hiring department and whether separately named districts are the employing authority for each posting.',
  'review':'Official County Jobs page and HR materials identify County employment; current search-index evidence identifies the Hidalgo County GovernmentJobs/NEOGOV tenant. Do not include Hidalgo County Health and Human Services, RMA, cities, ISDs, or other separately established employers without row-level confirmation.',
  'robots':'200_parseable_path_disallows_10s','snapshot':'data/public-sector/source-snapshots/tx_county_hidalgo_county_current_robots_2026-11-05.txt',
  'crawl':'Hidalgo County robots HTTP 200 is parseable with specified administrative, search, RSS, and system-path disallows and Crawl-delay: 10. The County Jobs path is not listed as disallowed. GovernmentJobs/NEOGOV robots returns HTTP 200 User-agent: * Disallow: /, so board access is held. Terms and reuse authorization remain unresolved.',
  'note':'Official Hidalgo County Jobs and HR materials identify County employment; the current GovernmentJobs/NEOGOV tenant is corroborated by search-index evidence. Keep Hidalgo County Health and Human Services, Hidalgo County Regional Mobility Authority, and other separate public employers out of the County denominator unless posting-level records establish the County as employer. County robots.txt is parseable HTTP 200 with a 10-second general crawl delay and no disallow for the Jobs path. GovernmentJobs/NEOGOV robots.txt disallows all paths; hold portal access. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_career_route_neogov_robots_disallow_all_access_hold','type':'official_county_career_page_governmentjobs_neogov_robots_disallow_all',
  'employer':'Hidalgo County government; independently established health and mobility entities and other local governments excluded absent posting-level County attribution','vendor':'Official County Jobs page links to GovernmentJobs/NEOGOV','board':'https://www.governmentjobs.com/careers/hidalgocountytx',
  'coverage':'Official County Jobs route and GovernmentJobs/NEOGOV tenant identified. County robots sets a 10-second delay and does not disallow the Jobs path; vendor robots disallows all paths. No board page or job payload tested.','source_url':'https://www.hidalgocounty.us/1528/Jobs/1000','terms_status':'terms_not_reviewed_vendor_robots_disallow_all_access_unestablished'},
 '135049':{
  'name':'COUNTY OF HOCKLEY','site':'https://www.co.hockley.tx.us/','career':'https://www.co.hockley.tx.us/default.aspx?hockley_county/jobs.openings',
  'evidence':['https://www.co.hockley.tx.us/','https://www.co.hockley.tx.us/upload/page/4434/District%20Clerk%20Deputy%20opening.pdf'],
  'authority':'Hockley County government; the named County office or department is the hiring authority; keep the City of Levelland and Hockley County Appraisal District separate.',
  'review':'The current official County homepage has a Human Resources link; a County-hosted 2025 posting identifies a legacy County Job Openings route. The current target and page freshness were not verified.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_hockley_county_current_robots_2026-11-05.txt',
  'crawl':'Hockley County robots endpoint returned HTTP 404 HTML; no rules inferred. The legacy Job Openings route is not requested until terms and automated-access authorization are established.',
  'note':'Hockley County’s current official website is first-party verified and provides a Human Resources link. A County-hosted District Clerk posting from 2025 points applicants to the County Job Openings route; this is a career-path lead, not evidence of current vacancies or a currently working index. Separate City of Levelland, school, appraisal-district, and judicial employers. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_career_route_legacy_target_freshness_unconfirmed_robots_unavailable','type':'official_county_career_page_legacy_route_freshness_unconfirmed',
  'employer':'Hockley County government; City of Levelland and appraisal district excluded; review named judicial or department employer per posting','vendor':'Official County HR link and County-hosted notice identify a legacy County Job Openings route; current route status unverified','board':'https://www.co.hockley.tx.us/default.aspx?hockley_county/jobs.openings',
  'coverage':'Official County HR and legacy Job Openings leads identified; target freshness, terms, robots, and access authorization unresolved. No current listing or payload fetched.','source_url':'https://www.co.hockley.tx.us/','terms_status':'terms_not_reviewed_legacy_target_access_authorization_unestablished'},
 '175896':{
  'name':'COUNTY OF HOOD','site':'https://hoodcounty.texas.gov/','career':'',
  'evidence':['https://comptroller.texas.gov/taxes/property-tax/county-directory/hood.php','https://hoodcounty.texas.gov/Documents/Departments/Personnel/Documentation/HIPAA%20Notice%20of%20Privacy%20Practices_202003311634372057.pdf','https://hoodcounty.texas.gov/'],
  'authority':'Hood County government; Personnel and Risk Management oversees employee programs. Hood County Central Appraisal District, cities, hospital district, and school districts are separate employers.',
  'review':'Texas Comptroller’s county directory identifies hoodcounty.texas.gov for the County tax office and County-hosted personnel records corroborate the domain. No official County-wide career route was verified; a third-party search lead is not counted pending first-party confirmation.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_hood_county_current_robots_2026-11-05.txt',
  'crawl':'Hood County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'The Texas Comptroller county directory identifies hoodcounty.texas.gov for the County tax office, and County-hosted Personnel and Risk Management documents corroborate County control. A third-party indexed claim of a current employment route was not verified against an official career index and is not counted as an official career URL. Hood Central Appraisal District and other separately established entities are excluded. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. No County page was requested and no vacancy details were retained.',
  'status':'official_county_site_verified_career_route_unverified_robots_unavailable','type':'official_county_site_third_party_career_route_lead_unverified',
  'employer':'Hood County government; Hood Central Appraisal District, municipalities, hospital district, and ISDs excluded','vendor':'Official County Personnel and Risk Management materials; no verified public County career index','board':'',
  'coverage':'County domain verified from official state and County sources. Possible career route remains third-party-only and is not counted. No job content fetched.','source_url':'https://hoodcounty.texas.gov/','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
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
  row={k:'' for k in fields}; row.update({'verification_id':f'TX-COUNTY-PCOHORT-{cid}','census_unit_id':cid,'state':'TX','entity_name_as_listed':c['name'],'homepage_url':c['site'],'homepage_evidence_urls':'; '.join(c['evidence']),'homepage_verification_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_reviewed_page_urls':c['career'],'career_verification_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board'],'board_status':c['status'],'robots_url':c['site'].rstrip('/')+'/robots.txt','robots_http_status':c['robots'],'robots_snapshot':c['snapshot'],'crawl_rules_status':c['crawl'],'terms_url':'','terms_status':c['terms_status'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','verified_on_utc_date':DATE,'evidence_note':c['note']}); by_id[cid]=row
 write(path,fields,list(by_id.values()))
 path=DATA/'public_sector_source_registry.csv'; sf,sources=read(path); source_by_id={r['source_id']:r for r in sources}
 path=DATA/'public_sector_board_test_ledger.csv'; tf,tests=read(path); test_by_id={r['test_id']:r for r in tests}
 for offset,(cid,c) in enumerate(COUNTIES.items()):
  sid='tx_'+c['name'][10:].lower().replace(' ','_')+'_county_career_discovery'; tid=f'PSJ-{293+offset:04d}'
  src={k:'' for k in sf}; src.update({'source_id':sid,'scope':'texas_county_government_jobs','source_type':c['type'],'official_source_url':c['source_url'],'source_vintage':'Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched','source_key_or_identifier':f'census-gul-2026:general_purpose_government:{cid}','coverage_and_use':c['coverage'],'official_employer':c['employer'],'official_career_url':c['career'],'vendor_or_tenant':c['vendor'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','parse_status':'search_index_only_robots_reviewed_no_page_or_feed_parse','payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':c['crawl'],'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':c['status'],'provenance_or_caveat':c['note']}); source_by_id[sid]=src
  test={k:'' for k in tf}; test.update({'test_id':tid,'test_date':DATE,'source_id':sid,'official_employer':c['employer'],'official_career_url':c['career'],'board_source_or_api_url':c['board'] or c['source_url'],'vendor':c['vendor'],'fetch_method':'official search-index review and robots.txt endpoints only; no career or job page requested','fetch_result':'robots_only_no_career_or_job_page_fetched','parse_result':'not_fetched_no_parse','job_payload_evidence':'no job payload requested or retained','crawl_rules_and_terms_review':c['crawl'],'schedule_viability':'not_tested','board_verification_status':c['status'],'limits_or_next_action':'Resolve terms and access authorization before any career-page request or feed assessment; review posting-level hiring parentage before integration.'}); test_by_id[tid]=test
 write(DATA/'public_sector_source_registry.csv',sf,list(source_by_id.values())); write(DATA/'public_sector_board_test_ledger.csv',tf,list(test_by_id.values()))
 print('Recorded Texas P-cohort county site/career review: '+', '.join(c['name'].replace('COUNTY OF ','') for c in COUNTIES.values()))
if __name__=='__main__': main()
