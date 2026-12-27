"""Record Texas AO-cohort county career discovery; only robots endpoints fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'data/public-sector'
DATE = '2026-11-05'

COUNTIES = {
    '135072': {
        'name': 'COUNTY OF TARRANT',
        'site': 'https://www.tarrantcountytx.gov/',
        'career': 'https://www.tarrantcountytx.gov/en/human-resources/employment-opportunities.html',
        'evidence': 'https://www.tarrantcountytx.gov/en/human-resources/employment-opportunities.html; https://www.tarrantcountytx.gov/en/human-resources/employment-opportunities/on-line-application-information.html; https://www.governmentjobs.com/careers/tarrant',
        'authority': 'Tarrant County government; official County Employment Opportunities and online-application pages identify County hiring. The indexed application system is GovernmentJobs/NEOGOV. Preserve separate Sheriff and CSCD applicant channels and verify any district employer parentage; exclude cities, schools, and separate authorities.',
        'review': 'Official County Employment Opportunities and application-information routes identified, plus a Tarrant County GovernmentJobs tenant in indexed results. GovernmentJobs wildcard robots disallows all paths; NEOGOV terms require written authorization/API rights before automated access.',
        'status': 'official_county_employment_route_governmentjobs_neogov_permission_required',
        'vendor': 'GovernmentJobs / NEOGOV; County Employment Opportunities route',
        'board': 'https://www.governmentjobs.com/careers/tarrant',
        'type': 'official_county_employment_opportunities_governmentjobs_neogov_tenant',
        'robots': 'county_200_parseable_30s_delay_neogov_200_wildcard_disallow_all',
        'snapshot': 'tx_county_tarrant_county_current_robots_2026-11-05.txt; tx_county_tarrant_neogov_county_current_robots_2026-11-05.txt',
        'robot_note': 'Tarrant County robots.txt returned HTTP 200 and is parseable; it disallows /en/search.html and sets a 30-second crawl delay. GovernmentJobs robots.txt returned HTTP 200 and disallows all paths for User-agent *, while named crawlers have Allow: /. NEOGOV terms require written authorization/API rights before automated access; robots do not grant permission.',
        'terms': 'neogov_terms_require_written_permission_or_api_rights_access_authorization_unresolved',
        'coverage': 'Official County employment/application pages and GovernmentJobs tenant identified. GovernmentJobs wildcard robots disallows all paths; NEOGOV terms require written authorization/API rights. County robots has a 30-second delay. No career/job page or payload fetched.',
        'note': 'Indexed evidence identifies the official Tarrant County Employment Opportunities and online-application information routes, plus a Tarrant County GovernmentJobs tenant. Tarrant County robots.txt returned parseable HTTP 200, disallows /en/search.html, and specifies a 30-second crawl delay. GovernmentJobs robots.txt returned HTTP 200 with Disallow: / for User-agent *, alongside Allow: / for named crawlers. NEOGOV terms require written permission or API rights before automated access; robots do not grant permission. Preserve separate Sheriff and CSCD applicant channels and verify any district employer parentage; exclude cities, schools, and separate authorities. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.tarrantcountytx.gov/en/human-resources/employment-opportunities.html',
    },
    '175947': {
        'name': 'COUNTY OF TAYLOR',
        'site': 'https://www.taylorcounty.texas.gov/',
        'career': 'https://www.taylorcounty.texas.gov/Jobs.aspx',
        'evidence': 'https://www.taylorcounty.texas.gov/; https://www.taylorcounty.texas.gov/Jobs.aspx; https://www.taylorcounty.texas.gov/271/Employment-Opportunities; https://www.taylorcounty.texas.gov/144/Human-Resources-Risk-Management',
        'authority': 'Taylor County government; County-hosted Jobs/CivicEngage board and HR pages identify County employment channels. Preserve elected-office, Sheriff, courts, and district/public-defender hiring authority; verify employer parentage for any shared district role. Exclude City of Taylor, schools, and special districts.',
        'review': 'Official County Jobs board and HR/employment routes identified in indexed results. Multiple department channels are represented; office-level authority and current completeness require follow-up.',
        'status': 'official_county_jobs_board_civicengage_department_channels_robots_200_terms_unreviewed',
        'vendor': 'County-hosted Taylor County Jobs page / CivicEngage',
        'board': 'https://www.taylorcounty.texas.gov/Jobs.aspx',
        'type': 'official_county_civicengage_jobs_board',
        'robots': '200_parseable',
        'snapshot': 'tx_county_taylor_county_current_robots_2026-11-05.txt',
        'robot_note': 'Taylor County robots.txt returned HTTP 200 and is parseable; administrative/search paths are disallowed and the County Jobs route is not listed. No terms or access authorization were reviewed or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_department_coverage_unresolved',
        'coverage': 'Official County Jobs board and HR pages identified. Verify department scope and employer parentage. Robots returned HTTP 200 and is parseable; terms/access unresolved. No page or payload fetched.',
        'note': 'Indexed results identify Taylor County’s current .texas.gov homepage, County-hosted Jobs/CivicEngage route, and HR pages. Preserve elected-office, Sheriff, courts, and district/public-defender hiring channels and verify any shared district employer parentage; exclude City of Taylor, schools, and special districts. robots.txt returned HTTP 200 and is parseable; administrative/search paths are disallowed and the County Jobs route is not listed, but terms or access permission are not inferred. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.taylorcounty.texas.gov/Jobs.aspx',
    },
    '175948': {
        'name': 'COUNTY OF TERRELL',
        'site': 'https://www.co.terrell.tx.us/',
        'career': '',
        'evidence': 'https://www.co.terrell.tx.us/; https://comptroller.texas.gov/taxes/property-tax/county-directory/terrell.php; https://www.txdmv.gov/tax-assessor-collectors/county-tax-offices/terrell',
        'authority': 'Terrell County government; current County homepage and Texas Comptroller/TxDMV directories identify co.terrell.tx.us as the County site. Indexed search did not identify a durable County career page or application route. Exclude Terrell County ISD, City of Sanderson, and special districts.',
        'review': 'Official County homepage and state directories identified; indexed results did not locate a durable County career route. No career URL is counted.',
        'status': 'official_county_site_no_durable_career_route_found_robots_404',
        'vendor': 'Official Terrell County website; no durable careers route identified',
        'board': 'https://www.co.terrell.tx.us/',
        'type': 'official_county_site_no_career_route_found',
        'robots': '404_html',
        'snapshot': 'tx_county_terrell_county_current_robots_2026-11-05.txt',
        'robot_note': 'Terrell County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_career_route_unresolved',
        'coverage': 'Official County site identified through County and state-directory evidence; no durable career route found in indexed search. Robots returned HTTP 404 HTML. Terms/access unresolved.',
        'note': 'Indexed results identify https://www.co.terrell.tx.us/ as the official Terrell County homepage, also listed by Texas Comptroller and TxDMV directories. Indexed search did not identify a durable County careers page or application route; no career URL is counted. Exclude Terrell County ISD, City of Sanderson, and special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.co.terrell.tx.us/',
    },
    '202611': {
        'name': 'COUNTY OF TERRY',
        'site': 'https://www.co.terry.tx.us/',
        'career': '',
        'evidence': 'https://www.co.terry.tx.us/page/homepage; https://www.co.terry.tx.us/page/terry.directory; https://www.co.terry.tx.us/upload/page/12042/COBwebsite.pdf',
        'authority': 'Terry County government; County-hosted homepage/directory and county-treasurer directory evidence identify co.terry.tx.us as the County site. Indexed evidence includes historical office-level material but no durable current County-wide career route. Preserve separate Sheriff and Extension channels; exclude Terry County Appraisal District, City of Brownfield, schools, and other special districts.',
        'review': 'Official County homepage and directory identified in indexed results. Historical County-hosted position materials do not establish a durable current County-wide career route; no career URL is counted.',
        'status': 'official_county_site_historical_office_material_no_durable_career_route_robots_404',
        'vendor': 'Official Terry County website; no durable County-wide career route identified',
        'board': 'https://www.co.terry.tx.us/',
        'type': 'official_county_site_historical_job_material_no_career_index',
        'robots': '404_html',
        'snapshot': 'tx_county_terry_county_current_robots_2026-11-05.txt',
        'robot_note': 'Terry County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_durable_career_route_unresolved',
        'coverage': 'Official County homepage and directory identified; older office-level materials do not establish a durable current County-wide careers route. Robots returned HTTP 404 HTML. Terms/access unresolved.',
        'note': 'Indexed results identify the current Terry County homepage and County directory; only historical office-level job materials surfaced, not a durable current County-wide career route, so no career URL is counted. Preserve separate Sheriff and Extension employer channels; exclude Terry County Appraisal District, City of Brownfield, schools, and other special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.co.terry.tx.us/page/homepage',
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
            'verification_id': f'TX-COUNTY-AOCOHORT-{census_id}',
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
        test_id = f'PSJ-{393 + index:04d}'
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
    print('Recorded Texas AO-cohort: Tarrant, Taylor, Terrell, and Terry')


if __name__ == '__main__':
    main()
