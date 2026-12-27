"""Record Texas AP-cohort county career discovery; only robots endpoints fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'data/public-sector'
DATE = '2026-11-05'

COUNTIES = {
    '135073': {
        'name': 'COUNTY OF THROCKMORTON',
        'site': 'https://www.throckmortoncounty.org/',
        'career': '',
        'evidence': 'https://www.throckmortoncounty.org/page/throckmorton.contactus; https://apps.dentoncounty.gov/website/trs/DirectoryDetail.asp?county=Throckmorton',
        'authority': 'Throckmorton County government; County-hosted pages and the County Treasurers Directory identify throckmortoncounty.org as the County site. Indexed search did not identify a durable County career route. Exclude Throckmorton CAD, City of Throckmorton, schools, and special districts.',
        'review': 'Official County site identified in indexed County and state-association directory results; no durable County career page or application route surfaced. No career URL is counted.',
        'status': 'official_county_site_no_durable_career_route_found_robots_404',
        'vendor': 'Official Throckmorton County website; no durable careers route identified',
        'board': 'https://www.throckmortoncounty.org/',
        'type': 'official_county_site_no_career_route_found',
        'robots': '404_html',
        'snapshot': 'tx_county_throckmorton_county_current_robots_2026-11-05.txt',
        'robot_note': 'Throckmorton County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_career_route_unresolved',
        'coverage': 'Official County site identified from County pages and a state-association directory; indexed search did not surface a durable career route. Robots returned HTTP 404 HTML. Terms/access unresolved.',
        'note': 'Indexed County-hosted pages and the County Treasurers Directory identify throckmortoncounty.org as the official County site. Search results did not identify a durable County careers page or application route; no career URL is counted. Exclude Throckmorton CAD, City of Throckmorton, schools, and special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.throckmortoncounty.org/',
    },
    '175949': {
        'name': 'COUNTY OF TITUS',
        'site': 'https://www.co.titus.tx.us/',
        'career': '',
        'evidence': 'https://www.co.titus.tx.us/; https://www.co.titus.tx.us/page/co.directory; https://www.co.titus.tx.us/upload/page/0087/docs/November%209%202020.pdf',
        'authority': 'Titus County government; official County homepage and directory identify co.titus.tx.us as the County site. The homepage exposes an Employment Opportunities label, but indexed results do not expose its destination; no career URL is counted. Exclude Titus County Appraisal District, cities, schools, and special districts.',
        'review': 'Official County homepage and directory identified. The homepage Employment Opportunities destination is unresolved in indexed search, and a historical HR policy does not establish a durable career route.',
        'status': 'official_county_homepage_employment_link_destination_unresolved_robots_404',
        'vendor': 'Official Titus County website; Employment Opportunities destination unresolved',
        'board': 'https://www.co.titus.tx.us/',
        'type': 'official_county_site_employment_destination_unresolved',
        'robots': '404_html',
        'snapshot': 'tx_county_titus_county_current_robots_2026-11-05.txt',
        'robot_note': 'Titus County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_employment_destination_unresolved',
        'coverage': 'Official County homepage exposes an Employment Opportunities label, but exact route is not exposed in indexed results. No career URL counted. Robots returned HTTP 404 HTML. Terms/access unresolved.',
        'note': 'Indexed results identify the official Titus County homepage and directory and show an Employment Opportunities label; the destination is not exposed, so no career URL is counted. A historical HR policy and isolated application material do not establish a durable route. Exclude Titus County Appraisal District, cities, schools, and special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.co.titus.tx.us/',
    },
    '175950': {
        'name': 'COUNTY OF TOM GREEN',
        'site': 'https://www.tomgreencountytx.gov/',
        'career': 'https://ess.co.tom-green.tx.us/mss/employmentopportunities/default.aspx',
        'evidence': 'https://www.tomgreencountytx.gov/page/hr.HRHome; https://www.tomgreencountytx.gov/page/sitemap_main; https://ess.co.tom-green.tx.us/mss/employmentopportunities/default.aspx',
        'authority': 'Tom Green County government; official County HR and sitemap identify Employment Opportunities and the County ESS portal. Preserve separate Sheriff, Juvenile Board/CSCD, and elected-office hiring channels; verify legal employer/appointing authority for probation and shared judicial roles. Exclude City of San Angelo, schools, hospital, appraisal district, and separate authorities.',
        'review': 'Official County HR page, sitemap, and County-named Employee Self Service employment portal identified in indexed results. Verify completeness and office-level employer/appointing authority. County host and ESS portal robots endpoints returned HTTP 404 HTML.',
        'status': 'official_county_hr_and_ess_employment_portal_robots_404',
        'vendor': 'Tom Green County Employee Self Service employment portal; technology/terms unresolved',
        'board': 'https://ess.co.tom-green.tx.us/mss/employmentopportunities/default.aspx',
        'type': 'official_county_ess_employment_opportunities_portal',
        'robots': '404_html_county_and_ess_hosts',
        'snapshot': 'tx_county_tom_green_county_current_robots_2026-11-05.txt; tx_county_tom_green_portal_county_current_robots_2026-11-05.txt',
        'robot_note': 'Tom Green County and its ESS employment portal robots endpoints both returned HTTP 404 HTML; no rules were obtained or inferred.',
        'terms': 'terms_not_reviewed_access_authorization_and_department_coverage_unresolved',
        'coverage': 'Official County HR page and sitemap identify Employment Opportunities and the County ESS portal. Verify department and employer-parentage completeness. Both County and ESS robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.',
        'note': 'Indexed results identify Tom Green County’s HR page and sitemap with Employment Opportunities, plus the County-named ESS employment portal. Verify department completeness and legal employer/appointing authority, especially for separate Sheriff, Juvenile Board/CSCD, and elected-office channels. Exclude City of San Angelo, schools, hospital, appraisal district, and separate authorities. County and ESS robots endpoints returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.tomgreencountytx.gov/page/hr.HRHome',
    },
    '191593': {
        'name': 'COUNTY OF TRAVIS',
        'site': 'https://www.traviscountytx.gov/',
        'career': 'https://www.traviscountytx.gov/human-resources/careers',
        'evidence': 'https://www.traviscountytx.gov/human-resources/careers; https://www.traviscountytx.gov/human-resources/work-here; https://www.governmentjobs.com/careers/traviscounty',
        'authority': 'Travis County government; official County Careers and Work Here pages identify GovernmentJobs as the online application portal. Preserve separate temporary/election work, Sheriff, and CSCD channels, and verify legal employer parentage for any distinct department or court. Exclude City of Austin, schools, and special districts.',
        'review': 'Official County Careers and Work Here routes and the Travis County GovernmentJobs tenant identified in indexed results. GovernmentJobs wildcard robots disallows all paths; NEOGOV terms require written authorization/API rights before automated access.',
        'status': 'official_county_careers_governmentjobs_neogov_permission_required',
        'vendor': 'GovernmentJobs / NEOGOV; County Careers route',
        'board': 'https://www.governmentjobs.com/careers/traviscounty',
        'type': 'official_county_careers_governmentjobs_neogov_tenant',
        'robots': 'county_200_parseable_neogov_200_wildcard_disallow_all',
        'snapshot': 'tx_county_travis_county_current_robots_2026-11-05.txt; tx_county_travis_neogov_county_current_robots_2026-11-05.txt',
        'robot_note': 'Travis County robots.txt returned HTTP 200 and is parseable; it disallows administrative/system paths and query-pattern URLs, with no crawl delay specified in the reviewed text. GovernmentJobs robots.txt returned HTTP 200 and disallows all paths for User-agent *, while named crawlers have Allow: /. NEOGOV terms require written authorization/API rights before automated access; robots do not grant permission.',
        'terms': 'neogov_terms_require_written_permission_or_api_rights_access_authorization_unresolved',
        'coverage': 'Official County Careers/Work Here pages identify GovernmentJobs as the application portal. GovernmentJobs wildcard robots disallows all paths; NEOGOV terms require written authorization/API rights. County robots is parseable; no delay specified. No job page or payload fetched.',
        'note': 'Indexed evidence identifies Travis County’s official Careers and Work Here pages and the County-named GovernmentJobs tenant. Travis County robots.txt returned parseable HTTP 200, disallows administrative/system paths and query-pattern URLs, and specifies no crawl delay in the reviewed text. GovernmentJobs robots.txt returned HTTP 200 with Disallow: / for User-agent *, alongside Allow: / for named crawlers. NEOGOV terms require written permission or API rights before automated access; robots do not grant permission. Preserve temporary/election, Sheriff, and CSCD channels and verify any distinct employer parentage; exclude City of Austin, schools, and special districts. No career, application, or job page was requested and no vacancy details were retained.',
        'source_url': 'https://www.traviscountytx.gov/human-resources/careers',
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
            'verification_id': f'TX-COUNTY-APCOHORT-{census_id}',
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
        test_id = f'PSJ-{397 + index:04d}'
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
    print('Recorded Texas AP-cohort: Throckmorton, Titus, Tom Green, and Travis')


if __name__ == '__main__':
    main()
