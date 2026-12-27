"""Record Texas AL-cohort county career discovery; only robots endpoints fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'data/public-sector'
DATE = '2026-11-05'

COUNTIES = {
    '175939': {
        'name': 'COUNTY OF SCURRY',
        'site': 'https://www.co.scurry.tx.us/',
        'career': 'https://www.co.scurry.tx.us/page/JobsOpenings',
        'evidence': 'https://www.co.scurry.tx.us/; https://www.co.scurry.tx.us/page/JobsOpenings; https://www.co.scurry.tx.us/upload/template/0023/PERSONNEL%20POLICY%20MANUAL%2009.03.2024.pdf',
        'authority': 'Scurry County government; official County homepage and Job Openings page identify County employment channels. Preserve separate Sheriff and EMS channels and verify parentage of shared judicial or partner roles; exclude Scurry County Appraisal District, cities, schools, and special districts.',
        'review': 'Official County Job Openings route and application channels identified in indexed results. Current completeness, freshness, and office-level employer authority require follow-up.',
        'status': 'official_county_job_openings_page_multiple_office_channels_robots_404',
        'vendor': 'Official Scurry County Job Openings page; separate Sheriff and EMS channels',
        'board': 'https://www.co.scurry.tx.us/page/JobsOpenings',
        'type': 'official_county_job_openings_page_multiple_office_channels',
        'robots': '404_html',
        'snapshot': 'tx_county_scurry_county_current_robots_2026-11-05.txt',
        'robot_note': 'Scurry County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_office_level_coverage_unresolved',
        'coverage': 'Official County Job Openings route and County application channels identified. Preserve Sheriff and EMS channels; verify office-level employer authority and completeness. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
        'note': 'Indexed results identify the current Scurry County homepage and County Job Openings page with County application channels. Preserve separate Sheriff and EMS hiring channels and verify parentage of shared judicial or partner roles; exclude Scurry County Appraisal District, cities, schools, and special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms, access authorization, and channel completeness remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.co.scurry.tx.us/page/JobsOpenings',
    },
    '175940': {
        'name': 'COUNTY OF SHACKELFORD',
        'site': 'https://www.shackelfordcounty.org/',
        'career': 'https://www.shackelfordcounty.org/page/shackelford.Job.Openings',
        'evidence': 'https://www.shackelfordcounty.org/; https://www.shackelfordcounty.org/page/shackelford.Job.Openings; https://www.shackelfordcounty.org/upload/page/8838/2024/20241230025608.pdf',
        'authority': 'Shackelford County government; official County Job Openings page is County-hosted and currently reflects a Sheriff channel. Preserve elected-Sheriff hiring authority and confirm whether the County maintains other department channels. Exclude schools, cities, and appraisal district.',
        'review': 'Official County Job Openings route identified in indexed evidence; indexed scope is Sheriff-related. A County-wide HR index and coverage completeness were not established.',
        'status': 'official_county_site_sheriff_job_openings_route_countywide_scope_unresolved_robots_404',
        'vendor': 'Official Shackelford County Job Openings page; Sheriff channel',
        'board': 'https://www.shackelfordcounty.org/page/shackelford.Job.Openings',
        'type': 'official_county_site_sheriff_job_openings_route_scope_limited',
        'robots': '404_html',
        'snapshot': 'tx_county_shackelford_county_current_robots_2026-11-05.txt',
        'robot_note': 'Shackelford County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_countywide_scope_unresolved',
        'coverage': 'Official County-hosted Job Openings route identified, with indexed evidence scoped to Sheriff hiring. Verify appointing authority and whether other County department channels exist. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
        'note': 'Indexed results identify the official Shackelford County homepage and County-hosted Job Openings route; the indexed scope is Sheriff-related, so preserve elected-Sheriff hiring authority and verify whether other County department channels exist. A County-wide HR index was not established. Exclude schools, cities, and appraisal district. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.shackelfordcounty.org/page/shackelford.Job.Openings',
    },
    '175941': {
        'name': 'COUNTY OF SHELBY',
        'site': 'https://www.co.shelby.tx.us/',
        'career': 'https://www.co.shelby.tx.us/page/shelby.jobs.openings',
        'evidence': 'https://www.co.shelby.tx.us/; https://www.co.shelby.tx.us/page/shelby.jobs.openings',
        'authority': 'Shelby County government; official County Job Openings route includes office-specific notices and application channels. Preserve elected-office hiring authority and verify any judicial-district or probation employer parentage. Exclude Shelby County Appraisal District, cities, schools, and special districts.',
        'review': 'Official County Job Openings route identified in indexed evidence. Indexed postings include mixed dates/statuses, so vacancy freshness and channel completeness are unresolved.',
        'status': 'official_county_jobs_openings_page_mixed_vintage_office_channels_robots_404',
        'vendor': 'Official Shelby County Job Openings page',
        'board': 'https://www.co.shelby.tx.us/page/shelby.jobs.openings',
        'type': 'official_county_jobs_openings_page_mixed_vintage',
        'robots': '404_html',
        'snapshot': 'tx_county_shelby_county_current_robots_2026-11-05.txt',
        'robot_note': 'Shelby County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_posting_freshness_unresolved',
        'coverage': 'Official County Job Openings route identified with office-specific channels. Indexed content has mixed dates/statuses; freshness and completeness require follow-up. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
        'note': 'Indexed results identify the official Shelby County homepage and County Job Openings route. The indexed page contains office-specific items with mixed dates/statuses; posting freshness and coverage completeness remain unresolved. Preserve elected-office authority and verify any judicial-district or probation employer parentage. Exclude Shelby County Appraisal District, cities, schools, and special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.co.shelby.tx.us/page/shelby.jobs.openings',
    },
    '135070': {
        'name': 'COUNTY OF SHERMAN',
        'site': 'https://www.shermancountytx.gov/',
        'career': '',
        'evidence': 'https://www.shermancountytx.gov/; https://www.shermancountytx.gov/page/homepage',
        'authority': 'Sherman County government; official County homepage identifies the current County site and exposes a Job Openings label. Search-index evidence does not expose the link destination, so no career URL is counted. Exclude the City of Sherman, Sherman ISD, and other special districts.',
        'review': 'Official County homepage identified in indexed results; its Job Openings link destination was not exposed by search results. No career URL is counted pending an exact route.',
        'status': 'official_county_site_job_openings_link_destination_unresolved_robots_404',
        'vendor': 'Official Sherman County website; Job Openings destination unresolved',
        'board': 'https://www.shermancountytx.gov/',
        'type': 'official_county_site_job_openings_destination_unresolved',
        'robots': '404_html',
        'snapshot': 'tx_county_sherman_county_current_robots_2026-11-05.txt',
        'robot_note': 'Sherman County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_career_destination_unresolved',
        'coverage': 'Official County homepage and Job Openings label identified; exact route is not exposed in indexed results. No career URL counted. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
        'note': 'Indexed results identify the official Sherman County homepage and a Job Openings label, but do not expose its destination. No career URL is counted pending an exact County route. Do not confuse the City of Sherman or Sherman ISD with Sherman County; exclude other special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.shermancountytx.gov/',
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
            'verification_id': f'TX-COUNTY-ALCOHORT-{census_id}',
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
        test_id = f'PSJ-{381 + index:04d}'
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
    print('Recorded Texas AL-cohort: Scurry, Shackelford, Shelby, and Sherman')


if __name__ == '__main__':
    main()
