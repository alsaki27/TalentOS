"""Record Texas AQ-cohort county career discovery; only robots endpoints fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'data/public-sector'
DATE = '2026-11-05'

COUNTIES = {
    '113523': {
        'name': 'COUNTY OF TRINITY',
        'site': 'https://www.co.trinity.tx.us/',
        'career': 'https://www.co.trinity.tx.us/page/trinity.jobs.openings',
        'evidence': 'https://www.co.trinity.tx.us/page/trinity.jobs.openings; https://www.co.trinity.tx.us/upload/page/3917/docs/Jobs/TRINITY%20COUNTY%20EMPLOYMENT%20APPLICATION%20-%20REVISED%202018.pdf',
        'authority': 'Trinity County government; official County Employment Opportunities page, applicant procedures, and application are County-hosted. Preserve elected-office, Sheriff, courts, and any separate probation employer channels; verify hiring authority for shared district roles. Exclude cities, schools, hospital, and appraisal district.',
        'review': 'Official County Employment Opportunities route and application materials identified in indexed results. Current vacancy status and department-level hiring authority/completeness require follow-up.',
        'status': 'official_county_employment_opportunities_page_application_robots_404',
        'vendor': 'Official Trinity County Employment Opportunities page',
        'board': 'https://www.co.trinity.tx.us/page/trinity.jobs.openings',
        'type': 'official_county_employment_opportunities_page',
        'robots': '404_html',
        'snapshot': 'tx_county_trinity_county_current_robots_2026-11-05.txt',
        'robot_note': 'Trinity County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_department_coverage_unresolved',
        'coverage': 'Official County Employment Opportunities page and application materials identified. Verify current status and department/hiring-authority completeness. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
        'note': 'Indexed results identify Trinity County’s official Employment Opportunities page, applicant procedures, and County application. Preserve elected-office and Sheriff channels and verify courts/probation employer parentage. Exclude cities, schools, hospital, and appraisal district. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms, access authorization, and route completeness remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.co.trinity.tx.us/page/trinity.jobs.openings',
    },
    '175951': {
        'name': 'COUNTY OF TYLER',
        'site': 'https://www.co.tyler.tx.us/',
        'career': 'https://www.co.tyler.tx.us/page/tyler.jobs.openings',
        'evidence': 'https://www.co.tyler.tx.us/page/tyler.jobs.openings; https://www.co.tyler.tx.us/page/tyler.HR',
        'authority': 'Tyler County government; official County Job Openings and HR pages identify County hiring and the Treasurer as HR administrator. Preserve separate Sheriff, District Clerk, and any shared judicial channels and verify employer parentage; exclude Tyler County Hospital District, appraisal district, City of Woodville, schools, and other special districts.',
        'review': 'Official County Job Openings route, HR contact, and application information identified in indexed results. Separate Sheriff and department channels exist; current completeness and legal employer/appointing authority require follow-up.',
        'status': 'official_county_jobs_openings_page_hr_and_department_channels_robots_404',
        'vendor': 'Official Tyler County Job Openings page; separate Sheriff and office channels',
        'board': 'https://www.co.tyler.tx.us/page/tyler.jobs.openings',
        'type': 'official_county_jobs_openings_page_multiple_office_channels',
        'robots': '404_html',
        'snapshot': 'tx_county_tyler_county_current_robots_2026-11-05.txt',
        'robot_note': 'Tyler County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_department_coverage_unresolved',
        'coverage': 'Official County Job Openings and HR routes identified with separate Sheriff and department channels. Verify current completeness and employer parentage. Robots returned HTTP 404 HTML. Terms/access unresolved.',
        'note': 'Indexed results identify Tyler County’s official Job Openings route, HR page, and County application; the Treasurer is identified as HR administrator. Preserve separate Sheriff and department channels and verify shared judicial or other employer parentage; exclude Tyler County Hospital District, appraisal district, City of Woodville, schools, and other special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms, access authorization, and channel completeness remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.co.tyler.tx.us/page/tyler.jobs.openings',
    },
    '175952': {
        'name': 'COUNTY OF UPSHUR',
        'site': 'https://www.countyofupshur.com/',
        'career': 'https://www.countyofupshur.com/page/jobs',
        'evidence': 'https://www.countyofupshur.com/; https://www.countyofupshur.com/page/jobs',
        'authority': 'Upshur County government; County-hosted Job Openings page identifies County department and Sheriff application channels, with County HR/Treasurer submission instructions. Preserve Sheriff appointing authority and verify shared judicial or other employer parentage. Exclude Upshur County Appraisal District, cities, schools, and special districts.',
        'review': 'Official County Job Openings page identifies separate general County and Sheriff application paths. County robots request redirected to an HTML error page; no robots rules were obtained. Current vacancy completeness and terms/access remain unresolved.',
        'status': 'official_county_jobs_page_separate_sheriff_application_robots_error_html_redirect',
        'vendor': 'Official Upshur County Job Openings page; separate Sheriff application',
        'board': 'https://www.countyofupshur.com/page/jobs',
        'type': 'official_county_jobs_page_separate_sheriff_application_channels',
        'robots': '200_html_error_redirect_to_servererror404',
        'snapshot': 'tx_county_upshur_county_current_robots_2026-11-05.txt',
        'robot_note': 'Upshur County /robots.txt request redirected to /error/servererror404.htm and returned HTTP 200 HTML; this is not a usable robots file. No rules or permission were inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_office_level_coverage_unresolved',
        'coverage': 'Official County Job Openings page and separate County/Sheriff application routes identified. robots.txt redirected to an HTTP 200 HTML error page, so no rules were obtained. Terms/access and current channel completeness unresolved. No page or payload fetched.',
        'note': 'Indexed results identify Upshur County’s official homepage and County Job Openings page, which separates general County and Sheriff application channels and provides HR/Treasurer instructions. Verify elected-Sheriff hiring authority and shared judicial/other employer parentage; exclude appraisal district, cities, schools, and special districts. The /robots.txt request redirected to /error/servererror404.htm and returned HTTP 200 HTML; this is not a usable robots file, and no rules or permission are inferred. Terms, access authorization, and completeness remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.countyofupshur.com/page/jobs',
    },
    '175953': {
        'name': 'COUNTY OF UPTON',
        'site': 'https://www.co.upton.tx.us/',
        'career': '',
        'evidence': 'https://www.co.upton.tx.us/page/upton.home; https://www.co.upton.tx.us/page/upton.County.Clerk; https://www.co.upton.tx.us/upload/page/6653/SO%20Application.pdf; https://apps.dentoncounty.gov/website/trs/DirectoryDetail.asp?county=Upton',
        'authority': 'Upton County government; official County homepage, County-hosted clerk/Sheriff materials, and County Treasurers Directory identify co.upton.tx.us as the County site. Indexed evidence includes a Sheriff application but no durable County-wide careers route. Preserve Sheriff hiring authority and exclude cities, schools, and special districts.',
        'review': 'Official County homepage and office pages identified. The indexed Sheriff application is office-specific and does not establish a durable County-wide career route; no career URL is counted.',
        'status': 'official_county_site_sheriff_application_only_no_durable_county_career_route_robots_404',
        'vendor': 'Official Upton County website; separate Sheriff application only',
        'board': 'https://www.co.upton.tx.us/',
        'type': 'official_county_site_sheriff_application_no_countywide_career_index',
        'robots': '404_html',
        'snapshot': 'tx_county_upton_county_current_robots_2026-11-05.txt',
        'robot_note': 'Upton County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_durable_career_route_unresolved',
        'coverage': 'Official County homepage and office routes identified, including a separate Sheriff application. No durable County-wide career route found in indexed search. Robots returned HTTP 404 HTML. Terms/access unresolved.',
        'note': 'Indexed County-hosted pages and the County Treasurers Directory identify co.upton.tx.us as Upton County’s official site. A Sheriff employment application is indexed, but no durable County-wide career page or job index was found; no career URL is counted. Preserve Sheriff hiring authority and exclude cities, schools, and special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.co.upton.tx.us/',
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
            'verification_id': f'TX-COUNTY-AQCOHORT-{census_id}',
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
        test_id = f'PSJ-{401 + index:04d}'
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
    print('Recorded Texas AQ-cohort: Trinity, Tyler, Upshur, and Upton')


if __name__ == '__main__':
    main()
