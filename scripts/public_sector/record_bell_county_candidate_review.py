"""Record Bell County's unlinked iApplicants lead and robots/terms gates."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
DATA=ROOT/'data/public-sector'
DATE='2026-11-05'
CENSUS_ID='175852'
SOURCE_ID='tx_bell_county_iapplicants_candidate_hold'
TEST_ID='PSJ-0272'
COUNTY_ROBOTS='robots HTTP 200 parseable; wildcard User-agent: * disallows /; named search and social user agents are explicitly allowed; no crawl delay observed. This is crawler guidance, not access authorization.'
PORTAL_ROBOTS='iApplicants robots endpoint returned HTTP 521 (16-byte error); no rules inferred; vendor terms and automated-access authorization not located.'
NOTE=('Bell County remains unverified for countywide career-board integration. Texas DMV and Texas court directories identify bellcountytx.com as a Bell County website, and an older Bell County HR application notice points to that domain; however, the County robots file is parseable and disallows / for User-agent: *. Search results identify https://bellcounty.iapplicants.com/ as “Bell County Career Information,” but no current first-party County link to this tenant was located. The iApplicants robots endpoint returned HTTP 521, so no rules were inferred; provider terms and access authorization were not located. A separate Bell County Workday search result identifies a CSCD posting; keep that route separate pending employer-parentage review. No county homepage, careers, vendor, application, or job page was requested and no vacancy details were retained.')

def read(path):
    with path.open(encoding='utf-8-sig',newline='') as f:
        r=csv.DictReader(f); return list(r.fieldnames or []),list(r)
def write(path,fields,rows):
    tmp=path.with_suffix(path.suffix+'.tmp')
    with tmp.open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.DictWriter(f,fieldnames=fields,lineterminator='\n'); w.writeheader(); w.writerows(rows)
    tmp.replace(path)
def main():
    p=DATA/'public_employer_discovery_queue_2026.csv'; fields,rows=read(p)
    matches=[r for r in rows if r['census_unit_id'].strip()==CENSUS_ID]
    if len(matches)!=1: raise ValueError(f'Expected one Bell County queue row, got {len(matches)}')
    matches[0].update({
        'official_homepage_candidate':'https://www.bellcountytx.com/',
        'homepage_candidate_status':'state_official_directory_candidate_not_first_party_verified',
        'employer_status':'county_government_identified_in_official_state_directories_site_linkage_unverified',
        'hiring_authority_status':'Bell County Human Resources and elected offices; current iApplicants tenant linkage and posting-level hiring parentage require first-party confirmation.',
        'official_careers_url':'',
        'career_url_status':'Search-indexed Bell County-branded iApplicants careers portal located, but current first-party County linkage is unverified; no career URL counted. Separate Workday CSCD result is not assumed to be County-wide hiring.',
        'board_vendor':'iApplicants / isolved Talent Acquisition; search-indexed Bell County portal, first-party linkage and provider terms unverified',
        'board_tenant':'https://bellcounty.iapplicants.com/ (candidate only)',
        'board_status':'candidate_unverified_first_party_link_missing_provider_terms_unlocated_access_hold',
        'crawl_rules_status':COUNTY_ROBOTS+' '+PORTAL_ROBOTS,
        'terms_status':'provider_terms_not_located_access_authorization_unestablished_county_robots_disallow_all',
        'fetch_status':'robots_endpoints_only_no_homepage_career_or_job_page_fetched',
        'payload_evidence_status':'no_job_payload_observed',
        'schedule_viability_status':'not_assessed_no_feed_test',
        'discovery_note':NOTE,
    })
    write(p,fields,rows)

    p=DATA/'public_sector_source_registry.csv'; fields,rows=read(p); by_id={r['source_id']:r for r in rows}
    src={k:'' for k in fields}; src.update({
        'source_id':SOURCE_ID,'scope':'texas_county_government_jobs','source_type':'unverified_county_career_board_candidate_access_hold',
        'official_source_url':'https://www.txdmv.gov/tax-assessor-collectors/county-tax-offices/bell',
        'source_vintage':'Official-directory, search-index, and robots-only review 2026-11-05; candidate portal not fetched',
        'source_key_or_identifier':f'census-gul-2026:general_purpose_government:{CENSUS_ID}',
        'coverage_and_use':'Potential Bell County career route only. Official first-party tenant linkage, provider terms, and access authorization are unverified. Exclude from verified board and career-URL counts.',
        'official_employer':'Bell County government identified by state directories; portal employer claim not independently linked by current first-party County source',
        'official_career_url':'','vendor_or_tenant':'iApplicants / isolved Talent Acquisition; https://bellcounty.iapplicants.com/ candidate tenant; no first-party link verified',
        'fetch_status':'robots_endpoints_only_no_homepage_career_or_job_page_fetched',
        'parse_status':'search_index_only_robots_reviewed_no_page_or_feed_parse',
        'payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':COUNTY_ROBOTS+' '+PORTAL_ROBOTS,
        'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':'candidate_unverified_first_party_link_missing_provider_terms_unlocated_access_hold',
        'provenance_or_caveat':NOTE,
    }); by_id[SOURCE_ID]=src; write(p,fields,list(by_id.values()))

    p=DATA/'public_sector_board_test_ledger.csv'; fields,rows=read(p); by_id={r['test_id']:r for r in rows}
    test={k:'' for k in fields}; test.update({
        'test_id':TEST_ID,'test_date':DATE,'source_id':SOURCE_ID,
        'official_employer':'Bell County government (official state-directory identity; iApplicants linkage unverified)',
        'official_career_url':'','board_source_or_api_url':'https://bellcounty.iapplicants.com/',
        'vendor':'iApplicants / isolved Talent Acquisition; first-party linkage and terms unverified',
        'fetch_method':'official source/search-index review plus robots.txt endpoints only',
        'fetch_result':'county_robots_200_disallow_all_iapplicants_robots_521_no_career_or_job_page_fetched',
        'parse_result':'robots_rules_parsed_for_county_origin_provider_rules_unavailable',
        'job_payload_evidence':'no job payload requested or retained',
        'crawl_rules_and_terms_review':COUNTY_ROBOTS+' '+PORTAL_ROBOTS,
        'schedule_viability':'not_tested','board_verification_status':'candidate_unverified_first_party_link_missing_provider_terms_unlocated_access_hold',
        'limits_or_next_action':'Obtain current County first-party link and provider terms/permission; resolve whether the Workday CSCD tenant is a separate employer before considering integration.',
    }); by_id[TEST_ID]=test; write(p,fields,list(by_id.values()))
    print(f'Recorded Bell County held portal candidate as {TEST_ID}; no career URL added.')
if __name__=='__main__': main()
