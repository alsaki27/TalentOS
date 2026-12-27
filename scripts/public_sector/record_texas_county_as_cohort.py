"""Record Texas AS-cohort county career discovery; only robots endpoints fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'data/public-sector'
DATE = '2026-11-05'

COUNTIES = {
    '135075': {
        'name': 'COUNTY OF WALKER',
        'site': 'https://www.co.walker.tx.us/',
        'career': '',
        'evidence': 'https://www.co.walker.tx.us/egov/apps/document/center.egov?id=7536&view=item; https://www.co.walker.tx.us/egov/documents/1662759676_007.pdf; https://www.co.walker.tx.us/egov/documents/1696344696_45672.pdf',
        'authority': 'Walker County government; County-hosted employment application and personnel policy establish County hiring and say positions are posted on the County website, but indexed search did not identify a durable public career index. Preserve elected-office and Sheriff hiring authority; verify the separate Walker County Public Safety Communications Center employer/appointing authority. Exclude appraisal district, cities, schools, ESDs, and other special districts.',
        'review': 'Official County application and personnel-policy recruitment evidence identified; no durable County-wide online careers route surfaced in indexed results. No career URL is counted.',
        'status': 'official_county_site_policy_application_no_durable_career_index_robots_200_300s',
        'vendor': 'Official Walker County website; indexed employment application/policy only',
        'board': 'https://www.co.walker.tx.us/',
        'type': 'official_county_site_employment_policy_no_durable_career_index',
        'robots': '200_parseable_300s_wildcard_delay',
        'snapshot': 'tx_county_walker_county_current_robots_2026-11-05.txt',
        'robot_note': 'Walker County robots.txt returned HTTP 200 and is parseable; User-agent * has a 300-second crawl delay and several system/event/help paths disallowed. No access authorization is inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_career_route_unresolved',
        'coverage': 'Official County application and personnel policy identified, but no durable online career index surfaced. Robots returned parseable HTTP 200 with a 300-second wildcard delay. Terms/access unresolved. No page or payload fetched.',
        'note': 'Indexed County-hosted application and personnel-policy evidence identifies co.walker.tx.us as the official County site and says recruitment may be posted on the County website, but search did not identify a durable current career index; no career URL is counted. Preserve Sheriff and elected-office channels and verify the separate Walker County Public Safety Communications Center employer/appointing authority. Exclude appraisal district, cities, schools, ESDs, and other special districts. robots.txt returned parseable HTTP 200 with a 300-second wildcard crawl delay and several system/event/help disallows; no access permission is inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.co.walker.tx.us/',
    },
    '175956': {
        'name': 'COUNTY OF WALLER',
        'site': 'https://www.co.waller.tx.us/',
        'career': 'https://www.co.waller.tx.us/page/Employment.Opps',
        'evidence': 'https://www.co.waller.tx.us/; https://www.co.waller.tx.us/page/Employment.Opps; https://www.co.waller.tx.us/upload/page/0229/docs/Waller%20County%20Employment%20Application%20-%20Updated%20050726.pdf',
        'authority': 'Waller County government; County-hosted Employment Opportunities page provides County, Sheriff, and Criminal District Attorney applications and department posting channels. Verify legal employer/appointing authority for Criminal District Attorney and any shared judicial/probation roles. Exclude City of Waller, Waller ISD, Prairie View A&M, appraisal district, and special districts.',
        'review': 'Official County Employment Opportunities route and separate County/Sheriff/Criminal District Attorney application channels identified in indexed results. Current scope completeness and office-level legal employer remain to be checked.',
        'status': 'official_county_employment_opportunities_page_multiple_application_channels_robots_404',
        'vendor': 'Official Waller County Employment Opportunities page; separate Sheriff and Criminal DA applications',
        'board': 'https://www.co.waller.tx.us/page/Employment.Opps',
        'type': 'official_county_employment_opportunities_page_multiple_office_channels',
        'robots': '404_html',
        'snapshot': 'tx_county_waller_county_current_robots_2026-11-05.txt',
        'robot_note': 'Waller County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_office_parentage_unresolved',
        'coverage': 'Official County Employment Opportunities page and general/Sheriff/Criminal District Attorney applications identified. Verify employer parentage and channel completeness. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
        'note': 'Indexed results identify Waller County’s official homepage and Employment Opportunities route with separate general County, Sheriff, and Criminal District Attorney applications. Verify DA and shared judicial/probation employer/appointing authority. Exclude City of Waller, Waller ISD, Prairie View A&M, appraisal district, and special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms, access authorization, and channel completeness remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.co.waller.tx.us/page/Employment.Opps',
    },
    '113526': {
        'name': 'COUNTY OF WARD',
        'site': 'https://www.co.ward.tx.us/',
        'career': 'https://www.co.ward.tx.us/page/ward.jobs.openings',
        'evidence': 'https://www.co.ward.tx.us/; https://www.co.ward.tx.us/page/ward.jobs.openings',
        'authority': 'Ward County government; official County Careers with Ward County page is County-hosted. Preserve separate Sheriff and elected-office hiring authority and verify shared district/probation employer parentage. Exclude City of Monahans, schools, appraisal district, and other special districts.',
        'review': 'Official County Careers with Ward County page identified in indexed results. Search evidence does not establish current vacancy payload or full office-level coverage.',
        'status': 'official_county_careers_page_current_payload_and_scope_unconfirmed_robots_404',
        'vendor': 'Official Ward County Careers page',
        'board': 'https://www.co.ward.tx.us/page/ward.jobs.openings',
        'type': 'official_county_careers_page',
        'robots': '404_html',
        'snapshot': 'tx_county_ward_county_current_robots_2026-11-05.txt',
        'robot_note': 'Ward County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_office_level_coverage_unresolved',
        'coverage': 'Official County Careers page identified; indexed evidence does not establish current vacancy payload or complete office coverage. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
        'note': 'Indexed results identify Ward County’s County-hosted Careers with Ward County page. Search evidence does not establish current vacancy payload or complete office-level coverage. Preserve Sheriff and elected-office hiring authority and verify shared district/probation employer parentage. Exclude City of Monahans, schools, appraisal district, and other special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.co.ward.tx.us/page/ward.jobs.openings',
    },
    '175957': {
        'name': 'COUNTY OF WASHINGTON',
        'site': 'https://www.co.washington.tx.us/',
        'career': 'https://www.co.washington.tx.us/page/washington.jobs.openings',
        'evidence': 'https://www.co.washington.tx.us/; https://www.co.washington.tx.us/page/washington.jobs.openings',
        'authority': 'Washington County government; County-hosted Employment Opportunities page and County HR office/application channel identify County hiring. Preserve Sheriff, County Attorney, elected-office, and any district/probation employer channels and verify appointing authority. Exclude City of Brenham, schools, hospital district, appraisal district, and special districts.',
        'review': 'Official County Employment Opportunities page and HR application/submission route identified in indexed results. Multiple department channels require employer-parentage checks; current completeness and freshness need follow-up.',
        'status': 'official_county_employment_opportunities_page_hr_and_multiple_office_channels_robots_404',
        'vendor': 'Official Washington County Employment Opportunities page',
        'board': 'https://www.co.washington.tx.us/page/washington.jobs.openings',
        'type': 'official_county_employment_opportunities_page_multiple_office_channels',
        'robots': '404_html',
        'snapshot': 'tx_county_washington_county_current_robots_2026-11-05.txt',
        'robot_note': 'Washington County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_office_parentage_unresolved',
        'coverage': 'Official County Employment Opportunities page and HR route identified, with County office channels. Verify appointing authority and district/probation parentage. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
        'note': 'Indexed results identify Washington County’s official homepage and Employment Opportunities page, which identifies the County HR office and application route. Preserve Sheriff, County Attorney, elected-office, and any district/probation channels and verify hiring authority. Exclude City of Brenham, schools, hospital district, appraisal district, and special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms, access authorization, and route completeness remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.co.washington.tx.us/page/washington.jobs.openings',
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
            'verification_id': f'TX-COUNTY-ASCOHORT-{census_id}',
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
        test_id = f'PSJ-{409 + index:04d}'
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
    print('Recorded Texas AS-cohort: Walker, Waller, Ward, and Washington')


if __name__ == '__main__':
    main()
