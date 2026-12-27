"""Record Texas N-cohort county career discovery; only robots endpoints were fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
DATA=ROOT/'data/public-sector'
DATE='2026-11-05'
COUNTIES={
 '175888':{
  'name':'COUNTY OF GUADALUPE','site':'https://www.guadalupetx.gov/','career':'https://www.guadalupetx.gov/page/hr.jobs',
  'evidence':['https://www.guadalupetx.gov/','https://www.guadalupetx.gov/page/hr.jobs','https://www.guadalupetx.gov/page/cosheriff.%20recruiting-jobs'],
  'authority':'Guadalupe County Human Resources coordinates general County hiring; departments with separate application paths must be reviewed at the posting level. City of Seguin is separate.',
  'review':'Official County HR Employment Opportunities page identifies County-wide and department-specific hiring channels. The stale Census county-clerk.net candidate is superseded by the current guadalupetx.gov domain.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_guadalupe_county_current_robots_2026-11-05.txt',
  'crawl':'Guadalupe County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization not established.',
  'note':'The stale Census candidate pointed to an unrelated county-clerk.net URL; official County sources identify guadalupetx.gov as the Guadalupe County site. Its HR Employment Opportunities page distinguishes general County departments from Sheriff, Juvenile Services, Fire, and Constable application channels. Keep the City of Seguin separate and attribute any future posting to the named hiring authority. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unestablished. No County career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_career_route_department_channels_separated_robots_unavailable_terms_unresolved','type':'official_county_career_page_multiple_application_channels_access_unverified',
  'employer':'Guadalupe County government; department channels require posting-level attribution; City of Seguin excluded','vendor':'Official County HR Employment Opportunities page with department-specific application channels',
  'coverage':'Official County HR career route identified; separate County channels preserved; robots, terms, and access authorization unresolved. No job payload or feed tested.',
  'source_url':'https://www.guadalupetx.gov/page/hr.jobs','board_url':'https://www.guadalupetx.gov/page/hr.jobs','terms_url':'','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
 '187619':{
  'name':'COUNTY OF HALE','site':'https://www.halecounty.org/','career':'',
  'evidence':['https://www.txdmv.gov/tax-assessor-collectors/county-tax-offices/hale','https://www.comptroller.texas.gov/taxes/property-tax/county-directory/hale.php','https://www.halecounty.org/'],
  'authority':'Hale County government; office and department heads determine position notices. Hale County CSCD is a separate judicial employer.',
  'review':'Official state directories identify halecounty.org as the current County website, superseding the stale texasonline.net candidate. No current County-wide career page was identified; an old CSCD employment form is excluded.',
  'robots':'200_disallow_all','snapshot':'data/public-sector/source-snapshots/tx_county_hale_county_current_robots_2026-11-05.txt',
  'crawl':'Hale County robots HTTP 200 is parseable; User-agent: * disallows /. Named Google, Bing, Facebook, LinkedIn, and Twitter agents are allowed, but the generic review crawler is not. Do not access County page content; this is crawler guidance and does not grant reuse rights.',
  'note':'Official Texas state directories identify halecounty.org as Hale County’s current website and supersede the stale texasonline.net candidate. County personnel policy describes local announcement practices rather than a public online career board; no current County career route was identified. An older Hale County CSCD application is a separate judicial employer and excluded. robots.txt returned parseable HTTP 200 rules with User-agent: * disallowing /; no County page was requested. Terms and access authorization remain unresolved.',
  'status':'official_county_site_verified_no_career_route_robots_disallow_all_access_hold','type':'official_county_site_career_route_not_found_robots_disallow_all',
  'employer':'Hale County government; Hale County CSCD is a separate judicial employer','vendor':'Official County domain; no public County career board identified; generic crawler disallowed by robots.txt',
  'coverage':'County site verified, but no online career route identified; generic crawling disallowed. CSCD excluded. No page or job payload fetched.',
  'source_url':'https://www.halecounty.org/','board_url':'','terms_url':'','terms_status':'terms_not_reviewed_robots_disallow_all_access_authorization_unestablished'},
 '175889':{
  'name':'COUNTY OF HAMILTON','site':'https://www.hamiltoncountytx.gov/','career':'https://www.hamiltoncountytx.gov/page/hamilton.employee',
  'evidence':['https://www.hamiltoncountytx.gov/','https://www.hamiltoncountytx.gov/page/hamilton.employee'],
  'authority':'Hamilton County government; the County website separates general employment application materials from law-enforcement recruiting.',
  'review':'Official County Employee page identifies employment opportunities, application materials, and distinct communications/law-enforcement routes; vacancy freshness is unresolved.',
  'robots':'200_content_signals','snapshot':'data/public-sector/source-snapshots/tx_county_hamilton_county_current_robots_2026-11-05.txt',
  'crawl':'Hamilton County robots HTTP 200 is parseable and contains Content-Signal guidance without disallow rules. Absent ai-input/ai-train signals grant neither permission nor restriction for those uses; automated job collection and reuse authorization remain unresolved.',
  'note':'Official Hamilton County Employee page provides an Employment Opportunities route and separate application resources. Search-indexed opening freshness was not rechecked and no vacancy details were retained. robots.txt returned parseable HTTP 200 Content-Signal guidance without disallow rules; the absence of a use signal does not establish permission. Terms and automated-access authorization remain unresolved. No County career, application, or job page was requested.',
  'status':'official_county_career_route_robots_content_signal_terms_unresolved_freshness_unconfirmed','type':'official_county_career_page_content_signal_access_unresolved',
  'employer':'Hamilton County government; department hiring channels require posting-level attribution','vendor':'Official County Employee page with Employment Opportunities and application resources',
  'coverage':'Official County career route identified; robots signals reviewed but access authorization and freshness unresolved. No job payload or feed tested.',
  'source_url':'https://www.hamiltoncountytx.gov/page/hamilton.employee','board_url':'https://www.hamiltoncountytx.gov/page/hamilton.employee','terms_url':'','terms_status':'terms_not_reviewed_content_signals_do_not_grant_authorization'},
 '113491':{
  'name':'COUNTY OF HARDIN','site':'https://www.hardincountytx.gov/','career':'https://www.hardincountytx.gov/page/Jobs.Openings',
  'evidence':['https://www.hardincountytx.gov/','https://www.hardincountytx.gov/page/Jobs.Openings','https://www.hardincountytx.gov/page/HumanResources'],
  'authority':'Hardin County Human Resources receives County applications; attribute future postings to the named County office or department, including separate District Attorney, Sheriff, and Juvenile channels.',
  'review':'Official County Employment Opportunities and Human Resources pages identify a County job index and application process. Role-level hiring parentage must be checked before integration.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_hardin_county_current_robots_2026-11-05.txt',
  'crawl':'Hardin County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization not established.',
  'note':'Official Hardin County Employment Opportunities and Human Resources pages identify the County career index and HR application process. Preserve the named office or department as hiring parentage and review District Attorney, Sheriff, and Juvenile channels separately. Vacancy freshness was not independently confirmed; no details were retained. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unestablished. No County career, application, or job page was requested.',
  'status':'official_county_career_route_mixed_department_parentage_robots_unavailable_terms_unresolved','type':'official_county_career_page_robots_unavailable_parentage_review',
  'employer':'Hardin County government; role-level District Attorney, Sheriff, and Juvenile hiring parentage review required','vendor':'Official County Employment Opportunities page and Human Resources application channel',
  'coverage':'Official County job index identified; role-level parentage and freshness unresolved; robots, terms, and access authorization unresolved. No job payload or feed tested.',
  'source_url':'https://www.hardincountytx.gov/page/Jobs.Openings','board_url':'https://www.hardincountytx.gov/page/Jobs.Openings','terms_url':'','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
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
  row={k:'' for k in fields}; row.update({'verification_id':f'TX-COUNTY-NCOHORT-{cid}','census_unit_id':cid,'state':'TX','entity_name_as_listed':c['name'],'homepage_url':c['site'],'homepage_evidence_urls':'; '.join(c['evidence']),'homepage_verification_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_reviewed_page_urls':c['career'],'career_verification_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board_url'],'board_status':c['status'],'robots_url':c['site'].rstrip('/')+'/robots.txt','robots_http_status':c['robots'],'robots_snapshot':c['snapshot'],'crawl_rules_status':c['crawl'],'terms_url':c['terms_url'],'terms_status':c['terms_status'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','verified_on_utc_date':DATE,'evidence_note':c['note']}); by_id[cid]=row
 write(path,fields,list(by_id.values()))
 path=DATA/'public_sector_source_registry.csv'; sf,sources=read(path); source_by_id={r['source_id']:r for r in sources}
 path=DATA/'public_sector_board_test_ledger.csv'; tf,tests=read(path); test_by_id={r['test_id']:r for r in tests}
 for offset,(cid,c) in enumerate(COUNTIES.items()):
  sid='tx_'+c['name'][10:].lower().replace(' ','_')+'_county_career_discovery'; tid=f'PSJ-{285+offset:04d}'
  src={k:'' for k in sf}; src.update({'source_id':sid,'scope':'texas_county_government_jobs','source_type':c['type'],'official_source_url':c['source_url'],'source_vintage':'Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched','source_key_or_identifier':f'census-gul-2026:general_purpose_government:{cid}','coverage_and_use':c['coverage'],'official_employer':c['employer'],'official_career_url':c['career'],'vendor_or_tenant':c['vendor'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','parse_status':'search_index_only_robots_reviewed_no_page_or_feed_parse','payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':c['crawl'],'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':c['status'],'provenance_or_caveat':c['note']}); source_by_id[sid]=src
  test={k:'' for k in tf}; test.update({'test_id':tid,'test_date':DATE,'source_id':sid,'official_employer':c['employer'],'official_career_url':c['career'],'board_source_or_api_url':c['board_url'] or c['source_url'],'vendor':c['vendor'],'fetch_method':'official search-index review and robots.txt endpoints only; no career or job page requested','fetch_result':'robots_only_no_career_or_job_page_fetched','parse_result':'not_fetched_no_parse','job_payload_evidence':'no job payload requested or retained','crawl_rules_and_terms_review':c['crawl'],'schedule_viability':'not_tested','board_verification_status':c['status'],'limits_or_next_action':'Resolve terms and access authorization before any career-page request or feed assessment; review posting-level hiring parentage before integration.'}); test_by_id[tid]=test
 write(DATA/'public_sector_source_registry.csv',sf,list(source_by_id.values())); write(DATA/'public_sector_board_test_ledger.csv',tf,list(test_by_id.values()))
 print('Recorded Texas N-cohort county site/career review: '+', '.join(c['name'].replace('COUNTY OF ','') for c in COUNTIES.values()))
if __name__=='__main__': main()
