"""Record Texas AK-cohort county career discovery; only robots endpoints fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'data/public-sector'
DATE = '2026-11-05'

COUNTIES = {
    '183773': {
        'name': 'COUNTY OF SAN JACINTO',
        'site': 'https://www.co.san-jacinto.tx.us/',
        'career': 'https://www.co.san-jacinto.tx.us/page/sanjacinto.Jobs.Openings',
        'evidence': 'https://www.co.san-jacinto.tx.us/; https://www.co.san-jacinto.tx.us/page/sanjacinto.Jobs.Openings; https://www.co.san-jacinto.tx.us/page/sanjacinto.HR; https://www.co.san-jacinto.tx.us/upload/page/6931/SJC%20PERSONNEL%20POLICY%20MANUAL%20ADOPTED.pdf',
        'authority': 'San Jacinto County government; official County Jobs Openings page and HR page identify County hiring and the Treasurer as HR contact. Preserve separate Sheriff hiring channels and elected-office authority; confirm parentage of probation or any shared judicial roles. Exclude cities, school districts, hospital, and appraisal district.',
        'review': 'Official County Jobs Openings route and HR contact identified in indexed results. The page shows County employment/application channels; current completeness and office-level authority require follow-up.',
        'status': 'official_county_jobs_openings_page_hr_and_sheriff_channels_robots_404',
        'vendor': 'Official San Jacinto County Jobs Openings page; separate Sheriff channel',
        'board': 'https://www.co.san-jacinto.tx.us/page/sanjacinto.Jobs.Openings',
        'type': 'official_county_jobs_openings_page_separate_sheriff_channel',
        'robots': '404_html',
        'snapshot': 'tx_county_san_jacinto_county_current_robots_2026-11-05.txt',
        'robot_note': 'San Jacinto County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_office_level_coverage_unresolved',
        'coverage': 'Official County Jobs Openings route and HR contact identified in indexed evidence. Preserve separate Sheriff channel and verify office-level hiring authority and completeness. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
        'note': 'Indexed results identify the official San Jacinto County homepage, County Jobs Openings page, and HR page identifying the Treasurer as HR contact. The County employment route includes separate Sheriff-related hiring material; verify elected-office and any probation/shared judicial employer parentage. Exclude cities, school districts, hospital, and appraisal district. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms, access authorization, and channel completeness remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.co.san-jacinto.tx.us/page/sanjacinto.Jobs.Openings',
    },
    '202610': {
        'name': 'COUNTY OF SAN PATRICIO',
        'site': 'https://www.sanpatriciocountytx.gov/',
        'career': '',
        'evidence': 'https://www.sanpatriciocountytx.gov/; https://www.sanpatriciocountytx.gov/page/hr.home',
        'authority': 'San Patricio County government; current official County homepage is on sanpatriciocountytx.gov and indexed HR page is County-hosted. Search-index evidence exposes an Employment label but not its destination; do not count a career URL until the exact County route is identified. Exclude CAD, EDC, schools, and municipalities.',
        'review': 'Official County homepage and HR page identified in indexed results. The indexed homepage exposes an Employment label, but the exact destination is not recoverable from search results, so no careers URL is counted.',
        'status': 'official_county_site_hr_page_career_destination_unresolved_robots_404',
        'vendor': 'Official San Patricio County website; employment destination unresolved',
        'board': 'https://www.sanpatriciocountytx.gov/',
        'type': 'official_county_site_employment_link_destination_unresolved',
        'robots': '404_html',
        'snapshot': 'tx_county_san_patricio_county_current_robots_2026-11-05.txt',
        'robot_note': 'San Patricio County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_employment_destination_unresolved',
        'coverage': 'Current official County homepage and HR page identified; indexed homepage exposes an Employment label whose destination is unresolved. No career URL counted. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
        'note': 'Indexed results identify https://www.sanpatriciocountytx.gov/ as the current official County homepage and /page/hr.home as a County HR page. An Employment label appears in indexed homepage evidence, but its destination is not exposed, so no career URL is counted. Exclude CAD, EDC, schools, and municipalities. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms, access authorization, and exact employment destination remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.sanpatriciocountytx.gov/',
    },
    '175938': {
        'name': 'COUNTY OF SAN SABA',
        'site': 'https://www.co.san-saba.tx.us/',
        'career': 'https://www.co.san-saba.tx.us/page/sansaba.Jobs.Openings',
        'evidence': 'https://www.co.san-saba.tx.us/; https://www.co.san-saba.tx.us/page/sansaba.Jobs.Openings; https://www.co.san-saba.tx.us/page/sansaba.County.Treasurer',
        'authority': 'San Saba County government; official County Jobs Openings page and Treasurer page identify County employment and application channels. Preserve Sheriff and elected-office hiring authority, and confirm employer parentage for any judicial-district listings. Exclude cities, schools, hospital, and appraisal district.',
        'review': 'Official County Jobs Openings route and County application/contact channels identified in indexed results. Current completeness and office-level authority require follow-up.',
        'status': 'official_county_jobs_openings_page_separate_sheriff_and_judicial_channels_robots_404',
        'vendor': 'Official San Saba County Jobs Openings page; separate Sheriff and judicial channels',
        'board': 'https://www.co.san-saba.tx.us/page/sansaba.Jobs.Openings',
        'type': 'official_county_jobs_openings_page_separate_sheriff_and_judicial_channels',
        'robots': '404_html',
        'snapshot': 'tx_county_san_saba_county_current_robots_2026-11-05.txt',
        'robot_note': 'San Saba County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_office_level_coverage_unresolved',
        'coverage': 'Official County Jobs Openings route and County application/contact channels identified. Verify current completeness and office-level hiring authority, including judicial-district employer parentage. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
        'note': 'Indexed results identify the official San Saba County homepage, Jobs Openings route, and Treasurer page with County application/contact channels. Preserve separate Sheriff and judicial-district channels and verify each hiring office’s employer/appointing authority. Exclude cities, schools, hospital, and appraisal district. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms, access authorization, and channel completeness remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.co.san-saba.tx.us/page/sansaba.Jobs.Openings',
    },
    '135069': {
        'name': 'COUNTY OF SCHLEICHER',
        'site': 'https://www.schleichercounty.gov/',
        'career': 'https://www.schleichercounty.gov/page/Jobs',
        'evidence': 'https://www.schleichercounty.gov/; https://www.schleichercounty.gov/page/Jobs',
        'authority': 'Schleicher County government; official County homepage and Job Openings page identify the County employer and County-hosted employment route. Verify office-level hiring authority for Sheriff or other elected departments; exclude Schleicher County ISD and other special districts.',
        'review': 'Official County Job Openings route identified in indexed results. Indexed evidence reports the County page as the employment channel; current completeness and department-level authority require follow-up.',
        'status': 'official_county_job_openings_page_robots_404',
        'vendor': 'Official Schleicher County Job Openings page',
        'board': 'https://www.schleichercounty.gov/page/Jobs',
        'type': 'official_county_jobs_openings_page',
        'robots': '404_html',
        'snapshot': 'tx_county_schleicher_county_current_robots_2026-11-05.txt',
        'robot_note': 'Schleicher County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_department_coverage_unresolved',
        'coverage': 'Official County Job Openings route identified. Verify current completeness and whether separate elected-office channels exist. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
        'note': 'Indexed results identify the official Schleicher County homepage and County-hosted Job Openings route. Verify current completeness and department-level hiring authority; exclude Schleicher County ISD and other special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms, access authorization, and any separate office channels remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.schleichercounty.gov/page/Jobs',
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
            'verification_id': f'TX-COUNTY-AKCOHORT-{census_id}',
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
        test_id = f'PSJ-{377 + index:04d}'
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
    print('Recorded Texas AK-cohort: San Jacinto, San Patricio, San Saba, and Schleicher')


if __name__ == '__main__':
    main()
