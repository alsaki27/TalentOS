"""Record Texas AM-cohort county career discovery; only robots endpoints fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'data/public-sector'
DATE = '2026-11-05'

COUNTIES = {
    '183774': {
        'name': 'COUNTY OF SMITH',
        'site': 'https://www.smith-county.com/',
        'career': 'https://www.governmentjobs.com/careers/smithcountytx',
        'evidence': 'https://www.smith-county.com/209/Human-Resources; https://www.governmentjobs.com/careers/smithcountytx',
        'authority': 'Smith County government; official Smith County Human Resources page directs applicants to its employment website, and the Smith County-named GovernmentJobs tenant supplies the indexed career route. Verify office-level appointing authority and any separate district/probation employers; exclude cities, schools, and special districts.',
        'review': 'Official County Human Resources page and Smith County GovernmentJobs tenant identified in indexed results. NEOGOV/GovernmentJobs wildcard robots rule disallows all paths; automated access requires written authorization/API rights. No job or application page was fetched.',
        'status': 'official_county_hr_governmentjobs_neogov_tenant_permission_required_robots_disallow_all',
        'vendor': 'GovernmentJobs / NEOGOV; County HR page identifies the employment website',
        'board': 'https://www.governmentjobs.com/careers/smithcountytx',
        'type': 'official_county_governmentjobs_neogov_career_tenant',
        'robots': 'county_200_parseable_neogov_200_wildcard_disallow_all',
        'snapshot': 'tx_county_smith_county_current_robots_2026-11-05.txt; tx_county_smith_neogov_county_current_robots_2026-11-05.txt',
        'robot_note': 'Smith County robots.txt returned HTTP 200 and has wildcard disallows for admin/search-related paths; the County HR path is not listed. GovernmentJobs robots.txt returned HTTP 200 and disallows all paths for User-agent *, while named search-engine and job-search bots have Allow: /. NEOGOV terms require written authorization/API rights before automated access; robots do not grant permission.',
        'terms': 'neogov_terms_require_written_permission_or_api_rights_access_authorization_unresolved',
        'coverage': 'Official County HR page directs applicants to the Smith County employment site, and the Smith County GovernmentJobs tenant is indexed. GovernmentJobs wildcard robots disallows all paths; NEOGOV terms require written authorization/API rights. No job page or payload fetched. County robots rules also recorded.',
        'note': 'Indexed evidence identifies the official Smith County HR page and Smith County-named GovernmentJobs tenant. The County robots.txt returned parseable HTTP 200 and lists administrative/search paths under wildcard disallows; GovernmentJobs robots.txt returned HTTP 200 with Disallow: / for User-agent *, alongside Allow: / for named crawlers. NEOGOV terms require written permission or API rights before automated access; robots do not grant permission. Verify office-level hiring authority and separate district/probation employers; exclude cities, schools, and special districts. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.smith-county.com/209/Human-Resources',
    },
    '175942': {
        'name': 'COUNTY OF SOMERVELL',
        'site': 'https://www.somervell.co/',
        'career': 'https://www.somervell.co/Jobs.aspx',
        'evidence': 'https://www.somervell.co/1/Home; https://www.somervell.co/200/Employment; https://www.somervell.co/Jobs.aspx',
        'authority': 'Somervell County government; official County Employment page directs applicants to the County-hosted Jobs/CivicEngage board. Preserve separate Sheriff, court, Road and Bridge, and other department channels; validate employer parentage for probation and shared judicial roles. Exclude cities, schools, and special districts.',
        'review': 'Official County Employment page and County-hosted Jobs board identified in indexed results. The board organizes department channels; current completeness and role-level hiring authority require follow-up.',
        'status': 'official_county_employment_page_and_civicengage_jobs_board_robots_200_terms_unreviewed',
        'vendor': 'County-hosted Somervell County Jobs page / CivicEngage',
        'board': 'https://www.somervell.co/Jobs.aspx',
        'type': 'official_county_civicengage_jobs_board',
        'robots': '200_parseable',
        'snapshot': 'tx_county_somervell_county_current_robots_2026-11-05.txt',
        'robot_note': 'Somervell County robots.txt returned HTTP 200 and is parseable; no terms or access authorization were reviewed or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_department_coverage_unresolved',
        'coverage': 'Official County Employment page and County-hosted Jobs board identified, with department categories. Verify completeness and employer parentage. Robots returned HTTP 200 and is parseable; terms/access unresolved. No page or payload fetched.',
        'note': 'Indexed results identify Somervell County’s official homepage, Employment page, and County-hosted CivicEngage Jobs route. The board presents department-level employment channels; verify completeness and employer/appointing authority for Sheriff, court, probation, and other shared roles. Exclude cities, schools, and special districts. robots.txt returned HTTP 200 and is parseable; no terms or access permission are inferred. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.somervell.co/200/Employment',
    },
    '175943': {
        'name': 'COUNTY OF STARR',
        'site': 'https://www.co.starr.tx.us/',
        'career': '',
        'evidence': 'https://www.co.starr.tx.us/; https://www.co.starr.tx.us/page/sitemap; https://www.co.starr.tx.us/upload/page/6492/docs/Starr%20County%20Policy%20Manual%202025.pdf',
        'authority': 'Starr County government; official County homepage and sitemap expose Job Openings labels, while the County personnel policy says each elected or appointed official determines how to announce openings. Exact online destination is not exposed in indexed results, so no career URL is counted. Exclude appraisal district, cities, schools, and special districts.',
        'review': 'Official County homepage, sitemap, and personnel policy identified in indexed results. Job Openings destination is unresolved and hiring notices may use non-web channels; no career URL is counted.',
        'status': 'official_county_site_job_openings_destination_unresolved_policy_allows_offline_channels_robots_404',
        'vendor': 'Official Starr County website; Job Openings destination unresolved',
        'board': 'https://www.co.starr.tx.us/',
        'type': 'official_county_site_job_openings_destination_unresolved',
        'robots': '404_html',
        'snapshot': 'tx_county_starr_county_current_robots_2026-11-05.txt',
        'robot_note': 'Starr County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_career_destination_unresolved',
        'coverage': 'Official County homepage and sitemap expose a Job Openings label, but no exact route is exposed in indexed results. County policy also allows non-web announcements determined by each official. No career URL counted. Robots returned HTTP 404 HTML. Terms/access unresolved.',
        'note': 'Indexed results identify Starr County’s official homepage and sitemap with Job Openings labels. The exact destination was not exposed, so no career URL is counted. County personnel policy says each elected or appointed official determines how openings are announced and allows non-web channels; a public online page would not establish complete vacancy coverage. Exclude appraisal district, cities, schools, and special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.co.starr.tx.us/',
    },
    '135071': {
        'name': 'COUNTY OF STEPHENS',
        'site': 'https://www.co.stephens.tx.us/',
        'career': 'https://www.co.stephens.tx.us/page/stephens.jobs.openings',
        'evidence': 'https://www.co.stephens.tx.us/; https://www.co.stephens.tx.us/page/stephens.jobs.openings; https://www.co.stephens.tx.us/page/stephens.sheriff',
        'authority': 'Stephens County government; official County Jobs page and application route are County-hosted, with separate Sheriff employment material. Verify elected-office and employer parentage for district roles; exclude schools, cities, and appraisal district.',
        'review': 'Official County Jobs page and employment application identified in indexed results. Separate Sheriff employment channel exists; current completeness and department-level hiring authority require follow-up.',
        'status': 'official_county_jobs_page_and_application_separate_sheriff_channel_robots_404',
        'vendor': 'Official Stephens County Jobs page; separate Sheriff employment material',
        'board': 'https://www.co.stephens.tx.us/page/stephens.jobs.openings',
        'type': 'official_county_jobs_page_separate_sheriff_channel',
        'robots': '404_html',
        'snapshot': 'tx_county_stephens_county_current_robots_2026-11-05.txt',
        'robot_note': 'Stephens County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_department_coverage_unresolved',
        'coverage': 'Official County Jobs page and application route identified, plus separate Sheriff employment material. Verify department-level authority and completeness. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
        'note': 'Indexed results identify the official Stephens County homepage, County Jobs page, employment application, and separate Sheriff employment material. Verify elected-office and any district-employer parentage; exclude schools, cities, and appraisal district. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms, access authorization, and channel completeness remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.co.stephens.tx.us/page/stephens.jobs.openings',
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
            'verification_id': f'TX-COUNTY-AMCOHORT-{census_id}',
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
        test_id = f'PSJ-{385 + index:04d}'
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
    print('Recorded Texas AM-cohort: Smith, Somervell, Starr, and Stephens')


if __name__ == '__main__':
    main()
