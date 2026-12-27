"""Record Texas AR-cohort county career discovery; only robots endpoints fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'data/public-sector'
DATE = '2026-11-05'

COUNTIES = {
    '175954': {
        'name': 'COUNTY OF UVALDE',
        'site': 'https://www.uvaldecounty.gov/',
        'career': 'https://www.uvaldecounty.gov/uvalde-county-job-openings',
        'evidence': 'https://www.uvaldecounty.gov/; https://www.uvaldecounty.gov/uvalde-county-job-openings; https://www.uvaldecounty.gov/_files/ugd/e2f0cf_32b01cba0d4b48b7ac38fa6dd5e4ed44.pdf',
        'authority': 'Uvalde County government; official County Job Openings page and application identify County hiring. The page also surfaces district-court, district-attorney, and CSCD channels whose separate legal employer/appointing authority must be validated. Preserve separate Sheriff and elected-office hiring; exclude City of Uvalde, schools, hospital district, appraisal district, and other special districts.',
        'review': 'Official County Job Openings route and County application identified in indexed results. Multiple department and separate district/probation channels require employer-parentage review; current completeness requires follow-up.',
        'status': 'official_county_job_openings_page_multiple_department_and_district_channels_robots_200',
        'vendor': 'Official Uvalde County Job Openings page; separate Sheriff/district/probation channels',
        'board': 'https://www.uvaldecounty.gov/uvalde-county-job-openings',
        'type': 'official_county_job_openings_page_multiple_department_channels',
        'robots': '200_parseable_wildcard_all_except_lightbox_named_bot_disallows',
        'snapshot': 'tx_county_uvalde_county_current_robots_2026-11-05.txt',
        'robot_note': 'Uvalde County robots.txt returned HTTP 200 and is parseable. User-agent * allows / except query URLs containing lightbox=; PetalBot is disallowed and dotbot/AhrefsBot have 10-second delays. No access authorization is inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_department_parentage_unresolved',
        'coverage': 'Official County Job Openings page and application identified; district, probation, Sheriff, and other office parentage needs review. Robots returned parseable HTTP 200 with bot-specific rules. Terms/access unresolved. No page or payload fetched.',
        'note': 'Indexed results identify Uvalde County’s official .gov homepage, County Job Openings page, and employment application; the current host corrects the Census candidate. Preserve Sheriff, elected-office, district-court, district-attorney, and CSCD channels and verify each legal employer/appointing authority. Exclude City of Uvalde, schools, hospital district, appraisal district, and other special districts. robots.txt returned parseable HTTP 200: User-agent * allows / except lightbox query URLs; PetalBot is disallowed and dotbot/AhrefsBot have 10-second delays. No access permission is inferred. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.uvaldecounty.gov/uvalde-county-job-openings',
    },
    '135074': {
        'name': 'COUNTY OF VAL VERDE',
        'site': 'https://www.valverdecounty.texas.gov/',
        'career': 'https://www.valverdecounty.texas.gov/Jobs.aspx',
        'evidence': 'https://www.valverdecounty.texas.gov/Jobs.aspx; https://valverdecounty.texas.gov/174/Employment-Information; https://valverdecounty.texas.gov/474/Job-Opportunities',
        'authority': 'Val Verde County government; County-hosted Jobs and Employment Information pages identify County HR and job channels. Preserve separate Sheriff hiring, elected offices, and any district/probation employers; exclude City of Del Rio, schools, hospital district, appraisal district, and other special districts.',
        'review': 'Official County Jobs/CivicEngage board, Employment Information page, and separate Sheriff Job Opportunities page identified in indexed results. Verify channel completeness and legal employer/appointing authority.',
        'status': 'official_county_jobs_board_employment_information_and_sheriff_route_robots_200',
        'vendor': 'County-hosted Val Verde County Jobs page / CivicEngage; separate Sheriff channel',
        'board': 'https://www.valverdecounty.texas.gov/Jobs.aspx',
        'type': 'official_county_jobs_board_separate_sheriff_route',
        'robots': '200_parseable_10s_wildcard_delay',
        'snapshot': 'tx_county_val_verde_county_current_robots_2026-11-05.txt',
        'robot_note': 'Val Verde County robots.txt returned HTTP 200 and is parseable, with a 10-second wildcard crawl delay and crawler-specific 20-second delays. Robots rules do not establish terms or access permission.',
        'terms': 'terms_not_reviewed_access_authorization_and_department_parentage_unresolved',
        'coverage': 'Official County Jobs board and Employment Information page identified, plus a separate Sheriff route. Verify department and legal employer parentage. Robots returned parseable HTTP 200 with a 10-second wildcard delay. Terms/access unresolved. No page or payload fetched.',
        'note': 'Indexed results identify Val Verde County’s current .texas.gov homepage, County Jobs/CivicEngage board, Employment Information page, and separate Sheriff Job Opportunities page. Preserve elected-office and any district/probation employer channels and verify legal parentage; exclude City of Del Rio, schools, hospital district, appraisal district, and other special districts. robots.txt returned parseable HTTP 200 with a 10-second wildcard crawl delay and crawler-specific 20-second delays; rules do not establish access or reuse permission. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.valverdecounty.texas.gov/Jobs.aspx',
    },
    '113524': {
        'name': 'COUNTY OF VAN ZANDT',
        'site': 'https://www.vanzandtcounty.org/',
        'career': 'https://www.vanzandtcounty.org/page/vanzandt.jobs.openings',
        'evidence': 'https://www.vanzandtcounty.org/; https://www.vanzandtcounty.org/page/vanzandt.jobs.openings; https://www.vanzandtcounty.org/upload/page/2715/docs/Jobs/Employment%20Application%20V2018%202.pdf',
        'authority': 'Van Zandt County government; official County Jobs page and application are County-hosted. Preserve Fire Marshal, Sheriff, elected-office, District Attorney, and other office channels; verify employer/appointing authority for DA and shared district roles. Exclude appraisal district, cities, schools, and special districts.',
        'review': 'Official County Jobs page and employment application identified in indexed results. Multiple office and district channels require parentage checks; current completeness and freshness remain unresolved.',
        'status': 'official_county_jobs_page_multi_office_and_district_channels_robots_404',
        'vendor': 'Official Van Zandt County Jobs page; separate office channels',
        'board': 'https://www.vanzandtcounty.org/page/vanzandt.jobs.openings',
        'type': 'official_county_jobs_page_multiple_office_channels',
        'robots': '404_html',
        'snapshot': 'tx_county_van_zandt_county_current_robots_2026-11-05.txt',
        'robot_note': 'Van Zandt County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_office_parentage_unresolved',
        'coverage': 'Official County Jobs page and application identified. Validate office and district employer/appointing authority and route completeness. Robots returned HTTP 404 HTML. Terms/access unresolved.',
        'note': 'Indexed results identify Van Zandt County’s official homepage, Jobs page, and County employment application. Preserve Fire Marshal, Sheriff, elected-office, District Attorney, and other channels; verify employer/appointing authority for DA and shared district roles. Exclude appraisal district, cities, schools, and special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms, access authorization, and route completeness remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.vanzandtcounty.org/page/vanzandt.jobs.openings',
    },
    '175955': {
        'name': 'COUNTY OF VICTORIA',
        'site': 'https://www.victoriacountytx.gov/',
        'career': 'https://www.victoriacountytx.gov/page/employment',
        'evidence': 'https://www.victoriacountytx.gov/; https://www.victoriacountytx.gov/page/employment; https://www.victoriacountytx.gov/Jobs.aspx; https://www.victoriacountytx.gov/page/so.employment',
        'authority': 'Victoria County government; official County Job Opportunities page separates general County applications from a Sheriff application, with a County Jobs/CivicEngage route. Preserve elected-office and any shared district/probation employers; exclude City of Victoria, Victoria County Hospital District, appraisal district, schools, and other special districts.',
        'review': 'Official County Job Opportunities and County Jobs/CivicEngage routes identified, plus separate Sheriff employment. Verify completeness and office-level legal employer/appointing authority.',
        'status': 'official_county_job_opportunities_general_and_sheriff_channels_robots_200',
        'vendor': 'Official Victoria County Job Opportunities page / CivicEngage; separate Sheriff channel',
        'board': 'https://www.victoriacountytx.gov/page/employment',
        'type': 'official_county_job_opportunities_general_and_sheriff_channels',
        'robots': '200_parseable_10s_wildcard_delay',
        'snapshot': 'tx_county_victoria_county_current_robots_2026-11-05.txt',
        'robot_note': 'Victoria County robots.txt returned HTTP 200 and is parseable, with a 10-second wildcard crawl delay and crawler-specific 20-second delays. Robots rules do not establish terms or access permission.',
        'terms': 'terms_not_reviewed_access_authorization_and_department_parentage_unresolved',
        'coverage': 'Official County Job Opportunities/CivicEngage routes identified, separating general County and Sheriff applications. Verify completeness and office employer parentage. Robots returned parseable HTTP 200 with a 10-second wildcard delay. Terms/access unresolved. No page or payload fetched.',
        'note': 'Indexed results identify Victoria County’s official .gov homepage, County Job Opportunities page, County Jobs/CivicEngage route, and separate Sheriff employment page. Preserve general County, elected-office, Sheriff, and any district/probation employer channels; exclude City of Victoria, Victoria County Hospital District, appraisal district, schools, and other special districts. robots.txt returned parseable HTTP 200 with a 10-second wildcard crawl delay and crawler-specific 20-second delays; rules do not establish access or reuse permission. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.victoriacountytx.gov/page/employment',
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
            'verification_id': f'TX-COUNTY-ARCOHORT-{census_id}',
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
        test_id = f'PSJ-{405 + index:04d}'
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
    print('Recorded Texas AR-cohort: Uvalde, Val Verde, Van Zandt, and Victoria')


if __name__ == '__main__':
    main()
