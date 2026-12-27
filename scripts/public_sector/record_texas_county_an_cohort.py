"""Record Texas AN-cohort county career discovery; only robots endpoints fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'data/public-sector'
DATE = '2026-11-05'

COUNTIES = {
    '175944': {
        'name': 'COUNTY OF STERLING',
        'site': 'https://www.sterlingcotx.gov/',
        'career': '',
        'evidence': 'https://www.sterlingcotx.gov/',
        'authority': 'Sterling County government; indexed official homepage establishes sterlingcotx.gov as the current County site and displays a Job Openings label. Search results do not expose the link destination, so no career URL is counted. Exclude City of Sterling City, schools, and special districts.',
        'review': 'Official County homepage and Job Openings label identified in indexed results. Exact employment route and County-wide coverage are unresolved; no career URL is counted.',
        'status': 'official_county_homepage_job_openings_destination_unresolved_robots_404',
        'vendor': 'Official Sterling County website; Job Openings destination unresolved',
        'board': 'https://www.sterlingcotx.gov/',
        'type': 'official_county_site_job_openings_destination_unresolved',
        'robots': '404_html',
        'snapshot': 'tx_county_sterling_county_current_robots_2026-11-05.txt',
        'robot_note': 'Sterling County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_career_destination_unresolved',
        'coverage': 'Official County homepage displays a Job Openings label, but the exact destination is not exposed in indexed results. No career URL counted. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
        'note': 'Indexed results identify https://www.sterlingcotx.gov/ as the official Sterling County homepage and display a Job Openings label, but do not expose its destination. No career URL is counted pending an exact County route. Exclude City of Sterling City, schools, and special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.sterlingcotx.gov/',
    },
    '175945': {
        'name': 'COUNTY OF STONEWALL',
        'site': 'https://www.stonewallcounty.org/',
        'career': '',
        'evidence': 'https://www.stonewallcounty.org/page/stonewall.home; https://gov.txdirectory.com/online/county/detail.php?id=217',
        'authority': 'Stonewall County government; County-hosted pages and state-directory evidence identify stonewallcounty.org as the County site. Indexed results did not identify a durable County career route. Exclude appraisal district, cities, schools, and special districts.',
        'review': 'Official County site identified from County-hosted pages and state-directory evidence; indexed search did not locate a durable County careers index or application route. No career URL is counted.',
        'status': 'official_county_site_no_durable_career_route_found_robots_404',
        'vendor': 'Official Stonewall County website; no durable careers route identified',
        'board': 'https://www.stonewallcounty.org/',
        'type': 'official_county_site_no_career_route_found',
        'robots': '404_html',
        'snapshot': 'tx_county_stonewall_county_current_robots_2026-11-05.txt',
        'robot_note': 'Stonewall County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_career_route_unresolved',
        'coverage': 'Official County site identified; indexed search did not surface a durable career route. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
        'note': 'County-hosted pages and state-directory evidence identify stonewallcounty.org as the official Stonewall County site. Indexed search did not identify a durable County career page or employment application route; no career URL is counted. Exclude appraisal district, cities, schools, and special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.stonewallcounty.org/',
    },
    '175946': {
        'name': 'COUNTY OF SUTTON',
        'site': 'https://www.co.sutton.tx.us/',
        'career': '',
        'evidence': 'https://www.co.sutton.tx.us/; https://www.co.sutton.tx.us/page/sutton.Jobs.Openings; https://cms7files.revize.com/suttoncounty/Maintenance%20Desc.%20and%20Application.pdf',
        'authority': 'Sutton County government; official County-hosted Employment Opportunities page is indexed, but its surfaced leads name external employers rather than verified Sutton County vacancies. A historical County application notice is not a durable current career route. No County career URL is counted. Exclude cities, schools, and special districts.',
        'review': 'Official Employment Opportunities route identified, but indexed content surfaces other employers; current County vacancy index not established. A historical application notice is stale evidence and is not counted as a current career route.',
        'status': 'official_county_employment_page_external_employer_leads_no_verified_county_career_route_robots_404',
        'vendor': 'Official Sutton County Employment Opportunities page; indexed leads are external employers',
        'board': 'https://www.co.sutton.tx.us/page/sutton.Jobs.Openings',
        'type': 'official_county_page_external_employment_leads_county_career_route_unverified',
        'robots': '404_html',
        'snapshot': 'tx_county_sutton_county_current_robots_2026-11-05.txt',
        'robot_note': 'Sutton County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_county_employer_route_unresolved',
        'coverage': 'Official County Employment Opportunities page is indexed, but surfaced entries identify external employers. No County career URL counted. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
        'note': 'Indexed results identify Sutton County’s official homepage and County-hosted Employment Opportunities page; surfaced leads name external employers, so they are excluded from Sutton County government hiring. A historical County application notice does not establish a durable current County career route; no career URL is counted. Exclude cities, schools, and special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.co.sutton.tx.us/page/sutton.Jobs.Openings',
    },
    '113520': {
        'name': 'COUNTY OF SWISHER',
        'site': 'https://www.co.swisher.tx.us/',
        'career': 'https://www.co.swisher.tx.us/page/swisher.Jobs.Openings',
        'evidence': 'https://www.co.swisher.tx.us/; https://www.co.swisher.tx.us/page/swisher.Jobs.Openings; https://www.co.swisher.tx.us/page/swisher.sheriff',
        'authority': 'Swisher County government; County-hosted Jobs Openings page and employment application identify County hiring channels. Preserve separate Sheriff employment information and verify any Extension or other partner-employer parentage. Exclude Swisher County ISD, appraisal district, cities, and special districts.',
        'review': 'Official County Jobs Openings route and County employment application identified in indexed results. Separate Sheriff information exists; current completeness and department-level hiring authority require follow-up.',
        'status': 'official_county_jobs_openings_page_application_and_sheriff_channel_robots_404',
        'vendor': 'Official Swisher County Jobs Openings page; separate Sheriff information',
        'board': 'https://www.co.swisher.tx.us/page/swisher.Jobs.Openings',
        'type': 'official_county_jobs_openings_page_separate_sheriff_channel',
        'robots': '404_html',
        'snapshot': 'tx_county_swisher_county_current_robots_2026-11-05.txt',
        'robot_note': 'Swisher County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_department_coverage_unresolved',
        'coverage': 'Official County Jobs Openings route and employment application identified, plus separate Sheriff information. Verify department-level authority, partner-employer parentage, and current completeness. Robots returned HTTP 404 HTML. Terms/access unresolved.',
        'note': 'Indexed results identify Swisher County’s current hyphenated County site, County Jobs Openings page, and employment application; this corrects the stale Census candidate swisher.co.tx.us. Preserve separate Sheriff employment information and confirm Extension or partner-employer parentage. Exclude Swisher County ISD, appraisal district, cities, and special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms, access authorization, and route completeness remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.co.swisher.tx.us/page/swisher.Jobs.Openings',
    },
}


def read(path: Path):
    with path.open(encoding='utf-8-sig', newline='') as f:
        reader = csv.DictReader(f)
        return list(reader.fieldnames or []), list(reader)


def write(path: Path, fields, rows):
    temp = path.with_suffix(path.suffix + '.tmp')
    with temp.open('w', encoding='utf-8-sig', newline='') as f:
        writer = csv.DictWriter(f, fieldnames=fields, lineterminator='\n')
        writer.writeheader()
        writer.writerows(rows)
    try:
        temp.replace(path)
    except PermissionError:
        with temp.open('rb') as source, path.open('wb') as target:
            while chunk := source.read(1024 * 1024):
                target.write(chunk)
        temp.unlink()


def main():
    path = DATA / 'public_employer_discovery_queue_2026.csv'
    fields, rows = read(path)
    for census_id, county in COUNTIES.items():
        found = [row for row in rows if row['census_unit_id'].strip() == census_id]
        if len(found) != 1:
            raise ValueError(f"Expected one row for {county['name']}; got {len(found)}")
        found[0].update({
            'official_homepage_candidate': county['site'],
            'homepage_candidate_status': 'first_party_county_government_site_confirmed',
            'employer_status': 'county_government_identified',
            'hiring_authority_status': county['authority'],
            'official_careers_url': county['career'],
            'career_url_status': county['review'],
            'board_vendor': county['vendor'],
            'board_tenant': county['board'],
            'board_status': county['status'],
            'crawl_rules_status': county['robot_note'],
            'terms_status': county['terms'],
            'fetch_status': 'robots_endpoints_only_career_pages_not_requested',
            'payload_evidence_status': 'no_job_payload_observed',
            'schedule_viability_status': 'not_assessed_no_feed_test',
            'discovery_note': county['note'],
        })
    write(path, fields, rows)

    path = DATA / 'public_employer_site_verification_ledger.csv'
    fields, rows = read(path)
    by_id = {row['census_unit_id'].strip(): row for row in rows}
    for census_id, county in COUNTIES.items():
        row = {key: '' for key in fields}
        row.update({
            'verification_id': f'TX-COUNTY-ANCOHORT-{census_id}',
            'census_unit_id': census_id,
            'state': 'TX',
            'entity_name_as_listed': county['name'],
            'homepage_url': county['site'],
            'homepage_evidence_urls': county['evidence'],
            'homepage_verification_status': 'first_party_county_government_site_confirmed',
            'employer_status': 'county_government_identified',
            'hiring_authority_status': county['authority'],
            'official_careers_url': county['career'],
            'career_reviewed_page_urls': county['career'],
            'career_verification_status': county['review'],
            'board_vendor': county['vendor'],
            'board_tenant': county['board'],
            'board_status': county['status'],
            'robots_url': county['site'].rstrip('/') + '/robots.txt',
            'robots_http_status': county['robots'],
            'robots_snapshot': county['snapshot'],
            'crawl_rules_status': county['robot_note'],
            'terms_url': '',
            'terms_status': county['terms'],
            'fetch_status': 'robots_endpoints_only_career_pages_not_requested',
            'payload_evidence_status': 'no_job_payload_observed',
            'schedule_viability_status': 'not_assessed_no_feed_test',
            'verified_on_utc_date': DATE,
            'evidence_note': county['note'],
        })
        by_id[census_id] = row
    write(path, fields, list(by_id.values()))

    source_path = DATA / 'public_sector_source_registry.csv'
    source_fields, sources = read(source_path)
    sources_by_id = {row['source_id']: row for row in sources}
    test_path = DATA / 'public_sector_board_test_ledger.csv'
    test_fields, tests = read(test_path)
    tests_by_id = {row['test_id']: row for row in tests}
    for index, (census_id, county) in enumerate(COUNTIES.items()):
        source_id = 'tx_' + county['name'][10:].lower().replace(' ', '_') + '_county_career_discovery'
        test_id = f'PSJ-{389 + index:04d}'
        source = {key: '' for key in source_fields}
        source.update({
            'source_id': source_id,
            'scope': 'texas_county_government_jobs',
            'source_type': county['type'],
            'official_source_url': county['source_url'],
            'source_vintage': 'Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched',
            'source_key_or_identifier': f'census-gul-2026:general_purpose_government:{census_id}',
            'coverage_and_use': county['coverage'],
            'official_employer': county['authority'],
            'official_career_url': county['career'],
            'vendor_or_tenant': county['vendor'],
            'fetch_status': 'robots_endpoints_only_career_pages_not_requested',
            'parse_status': 'search_index_only_robots_reviewed_no_page_or_feed_parse',
            'payload_evidence_status': 'no_job_payload_requested_or_retained',
            'crawl_rules_status': county['robot_note'],
            'schedule_viability_status': 'not_assessed_no_feed_test',
            'board_verification_status': county['status'],
            'provenance_or_caveat': county['note'],
        })
        sources_by_id[source_id] = source
        test = {key: '' for key in test_fields}
        test.update({
            'test_id': test_id,
            'test_date': DATE,
            'source_id': source_id,
            'official_employer': county['authority'],
            'official_career_url': county['career'],
            'board_source_or_api_url': county['board'],
            'vendor': county['vendor'],
            'fetch_method': 'official search-index review and robots.txt endpoints only; no career or job page requested',
            'fetch_result': 'robots_only_no_career_or_job_page_fetched',
            'parse_result': 'not_fetched_no_parse',
            'job_payload_evidence': 'no job payload requested or retained',
            'crawl_rules_and_terms_review': county['robot_note'] + ' Terms and access authorization unresolved.',
            'schedule_viability': 'not_tested',
            'board_verification_status': county['status'],
            'limits_or_next_action': 'Resolve terms and access authorization before any career-page request or feed assessment; validate current vacancies, exact employer parentage, and separated office channels.',
        })
        tests_by_id[test_id] = test
    write(source_path, source_fields, list(sources_by_id.values()))
    write(test_path, test_fields, list(tests_by_id.values()))
    print('Recorded Texas AN-cohort: Sterling, Stonewall, Sutton, and Swisher')


if __name__ == '__main__':
    main()
