#!/usr/bin/env python3
"""Idempotently record Georgia county sites, crosswalks, and job-source clues."""

from __future__ import annotations

import csv
from urllib.parse import urlsplit
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
SITE_LEDGER = DATA / "public_employer_site_verification_ledger.csv"
SOURCE_REGISTRY = DATA / "public_sector_source_registry.csv"
TEST_LEDGER = DATA / "public_sector_board_test_ledger.csv"
CROSSWALK = DATA / "georgia_county_site_directory_crosswalk_2026-11-05.csv"

COUNTIES = {
    "161728": {
        "verification_id": "GA-COUNTY-001",
        "name": "COUNTY OF BACON",
        "site": "https://baconcounty.org/",
        "evidence": "https://georgiapa.com/county-websites/; https://baconcounty.org/; https://baconcounty.org/administration.php; https://www.georgiacca.com/member_directory.cfm?sid=7",
        "career_pages": "https://baconcounty.org/uploads/Ad%20for%20Elections%20Clerk%20-%202025.pdf",
        "career_review": "A first-party search-indexed notice names a Bacon County Board of Elections and Registration Elections Clerk vacancy and provides an application contact; no countywide HR/careers portal or job-feed endpoint was discovered and posting freshness is unresolved.",
        "robots_url": "https://baconcounty.org/robots.txt",
        "robots_status": "200",
        "robots_snapshot": "data/public-sector/source-snapshots/ga_county_bacon_robots_2026-11-05.txt",
        "crawl": "robots_200_wildcard_disallows_admin_includes_config_logs_backup_and_wordpress_system_paths; 10_second_crawl_delay; terms_unreviewed",
        "note": "First-party homepage identifies Bacon County GOVERNMENT and gives the county courthouse address and contact; Administration page identifies the Board of Commissioners and Administrator. The Georgia County Clerks Association member directory independently lists baconcounty.org. Search-indexed county Elections Board vacancy notice is one posting, not a feed; freshness and any hiring relationship to county HR remain unresolved. Robots rules were retrieved separately; no career page, PDF, or feed was fetched. Terms not reviewed.",
    },
    "161729": {
        "verification_id": "GA-COUNTY-002",
        "name": "COUNTY OF BAKER",
        "site": "https://www.bakercountyga.com/",
        "evidence": "https://georgiapa.com/county-websites/; https://www.bakercountyga.com/; https://www.bakercountyga.com/government; https://www.bakercountyga.com/county-manager; https://www.swgrc.org/council",
        "career_pages": "",
        "career_review": "No countywide career page or job source was identified in this review; hiring route remains undiscovered.",
        "robots_url": "https://www.bakercountyga.com/robots.txt",
        "robots_status": "200",
        "robots_snapshot": "data/public-sector/source-snapshots/ga_county_baker_robots_2026-11-05.txt",
        "crawl": "robots_200_wildcard_allows_root_disallows_lightbox_query; 10_second_delay_for_dotbot_and_ahrefsbot; terms_unreviewed",
        "note": "First-party site identifies Baker County, Newton, Georgia, the Board of Commissioners, county manager, and county government address. The Southwest Georgia Regional Commission directory corroborates county officials and county contact details. The site is Wix-hosted. No careers page, job posting, application route, or feed was fetched or verified. Terms not reviewed.",
    },
    "161734": {
        "verification_id": "GA-COUNTY-003",
        "name": "COUNTY OF BROOKS",
        "site": "https://brookscountyga.gov/",
        "evidence": "https://georgiapa.com/d-j/; https://brookscountyga.gov/; https://brookscountyga.gov/career-opportunities",
        "career_pages": "https://brookscountyga.gov/career-opportunities",
        "career_review": "Official county site exposes a Career Opportunities page, but the surfaced vacancy is for Brooks County Superior Court/Clerk of Courts. Treat the hiring authority as the court, not as a countywide Board of Commissioners job source; no structured job feed observed.",
        "robots_url": "https://brookscountyga.gov/robots.txt",
        "robots_status": "200",
        "robots_snapshot": "data/public-sector/source-snapshots/ga_county_brooks_robots_2026-11-05.txt",
        "crawl": "robots_200_disallows_admin_and_api_paths; career_path_not_disallowed; terms_unreviewed",
        "note": "First-party .gov site identifies the Brooks County Board of Commissioners. Search-indexed Career Opportunities content describes a Brooks County Superior Court/Clerk of Courts vacancy with an in-person/email application route; freshness is not assessed and the page was not fetched. Court and county Board hiring identities remain separate. Robots rules were retrieved separately. Terms not reviewed; no job feed fetched.",
    },
    "161787": {
        "verification_id": "GA-COUNTY-004",
        "name": "COUNTY OF TATTNALL",
        "site": "https://www.tattnallcountyga.com/",
        "evidence": "https://georgiapa.com/s-w/; https://www.tattnallcountyga.com/government.cfm; https://www.tattnallcountyga.com/government-at-a-glance.cfm; https://www.tattnallcountyga.com/jobs.cfm",
        "official_careers_url": "https://www.tattnallcountyga.com/jobs.cfm",
        "career_pages": "https://www.tattnallcountyga.com/jobs.cfm; https://www.tattnallcountyga.com/tc-online.cfm",
        "career_review": "First-party county site has a Job Openings page; search-indexed content said no jobs were available when crawled last month. This is a countywide discovery page, not a job feed; no vacancy payload or application endpoint was fetched.",
        "robots_url": "https://www.tattnallcountyga.com/robots.txt",
        "robots_status": "404",
        "robots_snapshot": "data/public-sector/source-snapshots/ga_county_tattnall_robots_2026-11-05.txt",
        "crawl": "robots_http_404_html_response_no_rules_inferred",
        "note": "Secondary directory lists tattnallcountyga.com; first-party Government at a Glance page identifies the county commissioners, elected/appointed county officials, and manager form of government. Search-indexed Job Openings and Online Services pages are on the same county site. robots.txt returned HTTP 404 with HTML, so no rules were inferred. Terms were not reviewed; no county homepage, career page, or job feed was directly fetched.",
    },
    "124423": {
        "verification_id": "GA-COUNTY-005",
        "name": "COUNTY OF TOOMBS",
        "site": "https://www.toombscountyga.gov/",
        "evidence": "https://georgiapa.com/s-w/; https://www.toombscountyga.gov/contact-us/; https://www.toombscountyga.gov/job-openings/",
        "official_careers_url": "https://www.toombscountyga.gov/job-openings/",
        "career_pages": "https://www.toombscountyga.gov/job-openings/",
        "career_review": "First-party Toombs County Commission Job Openings page and employment application route were identified in search results. Search-indexed content was last crawled about 1.3 years ago; vacancy freshness is unresolved and no job page or feed was fetched.",
        "robots_url": "https://www.toombscountyga.gov/robots.txt",
        "robots_status": "200",
        "robots_snapshot": "data/public-sector/source-snapshots/ga_county_toombs_robots_2026-11-05.txt",
        "crawl": "robots_200_content_signals_search_yes_ai_train_no_use_reference; wildcard_disallows_calendar_events_cdn_and_query_paths; 3_second_crawl_delay; terms_unreviewed",
        "note": "Secondary directory target is toombscountyga.gov; first-party indexed Contact Us page identifies Toombs County Commission and its address. Search-indexed Job Openings page is titled Toombs County Commission and links an employment application. The index's last crawl is about 1.3 years old; freshness is unresolved. Robots allows non-query paths, disallows calendar/events/CDN/query paths, and specifies a 3-second crawl delay; content signals include search=yes, ai-train=no, use=reference. Terms and AI-input/automated job-collection permission remain unresolved. No career page or feed was directly fetched.",
    },
    "161794": {
        "verification_id": "GA-COUNTY-006",
        "name": "COUNTY OF WASHINGTON",
        "site": "https://www.washingtoncountyga.gov/",
        "evidence": "https://georgiapa.com/s-w/; https://www.washingtoncountyga.gov/Jobs.aspx; https://washingtoncountyga.gov/199/Employment-Opportunities; https://washingtoncountyga.gov/m/directory",
        "official_careers_url": "https://www.washingtoncountyga.gov/Jobs.aspx",
        "career_pages": "https://www.washingtoncountyga.gov/Jobs.aspx; https://washingtoncountyga.gov/199/Employment-Opportunities",
        "career_review": "First-party county job module lists employer departments and a search-indexed Equipment Operator/Truck Driver posting dated September 17, 2026, marked Open Until Filled. Vacancy status and application route require re-verification; no job page or feed was fetched.",
        "robots_url": "https://www.washingtoncountyga.gov/robots.txt",
        "robots_status": "200",
        "robots_snapshot": "data/public-sector/source-snapshots/ga_county_washington_robots_2026-11-05.txt",
        "crawl": "robots_200_wildcard_disallows_admin_support_search_rss_calendar_and_other_system_paths; 10_second_crawl_delay; listed_jobs_path_not_disallowed",
        "note": "Secondary directory lists washingtoncountyga.gov. First-party county Job Opportunities and Employment Opportunities pages identify Washington County government hiring, with departments including Board of Commissioners, Board of Elections, Magistrate Court, Recreation, Road/Public Works, and Tax Assessors. The Jobs.aspx search-index result showed one road department Equipment Operator/Truck Driver posting dated September 17, 2026 and marked Open Until Filled; freshness was not confirmed directly. Robots returned HTTP 200 with a 10-second wildcard crawl delay; the listed job path is not disallowed. Terms were not reviewed; no job page or feed was fetched.",
    },
    "161782": {
        "verification_id": "GA-COUNTY-007",
        "name": "COUNTY OF SCHLEY",
        "site": "https://schleycountyga.us/",
        "evidence": "https://georgiapa.com/s-w/; https://schleycountyga.us/pages/administration; https://schleycountyga.us/pages/employment-opportunities; https://schleycountyga.us/documents",
        "official_careers_url": "https://schleycountyga.us/pages/employment-opportunities",
        "career_pages": "https://schleycountyga.us/pages/employment-opportunities; https://schleycountyga.us/documents",
        "career_review": "First-party Employment Opportunities page lists Fire/EMS, Public Works, Board of Commission, and E-911 and says no positions are available; search-indexed three weeks ago. The County Manager page identifies personnel responsibilities. No job feed or application endpoint was observed.",
        "robots_url": "https://schleycountyga.us/robots.txt",
        "robots_status": "404",
        "robots_snapshot": "data/public-sector/source-snapshots/ga_county_schley_robots_2026-11-05.txt",
        "crawl": "robots_http_404_html_response_no_rules_inferred",
        "note": "Secondary directory lists schleycountyga.us. First-party Administration page identifies the county offices, County Manager, County Clerk, and personnel duties; the Employment Opportunities page lists county departments and says no positions were available in a search-indexed result crawled about three weeks ago. robots.txt returned HTTP 404 HTML; no rules were inferred. Terms were not reviewed, and no county page or job feed was fetched.",
    },
    "161796": {
        "verification_id": "GA-COUNTY-008",
        "name": "COUNTY OF WILCOX",
        "site": "https://www.wilcoxcountygeorgia.com/",
        "evidence": "https://georgiapa.com/s-w/; https://www.wilcoxcountygeorgia.com/27/Your-Government; https://www.wilcoxcountygeorgia.com/175/County-Commissioners; https://www.wilcoxcountygeorgia.com/178/Employment-Opportunities",
        "official_careers_url": "https://www.wilcoxcountygeorgia.com/178/Employment-Opportunities",
        "career_pages": "https://www.wilcoxcountygeorgia.com/178/Employment-Opportunities; https://www.wilcoxcountygeorgia.com/27/Your-Government",
        "career_review": "First-party county HR Employment Opportunities page and Board/Manager pages identify the county hiring route. Search-indexed content listed an EMA Coordinator notice dated February 4, 2026 and an Office Manager/Appraiser I notice; posting freshness is unresolved and no postings or feed were fetched.",
        "robots_url": "https://www.wilcoxcountygeorgia.com/robots.txt",
        "robots_status": "200",
        "robots_snapshot": "data/public-sector/source-snapshots/ga_county_wilcox_robots_2026-11-05.txt",
        "crawl": "robots_200_wildcard_disallows_admin_support_search_rss_calendar_and_other_system_paths; 10_second_crawl_delay; listed_employment_path_not_disallowed",
        "note": "Secondary directory lists wilcoxcountygeorgia.com. First-party Your Government and County Commissioners pages identify the County Board and Manager; the Employment Opportunities page identifies HR and offers an application, with search-indexed openings dated February 4, 2026 and an Office Manager/Appraiser I posting. Vacancy freshness is unresolved. Robots returned HTTP 200 with a 10-second wildcard crawl delay; the listed employment path is not disallowed. Terms were not reviewed; no job page, application, or feed was fetched.",
    },
    "161770": {
        "verification_id": "GA-COUNTY-009",
        "name": "COUNTY OF MERIWETHER",
        "site": "https://www.meriwethercountyga.gov/",
        "evidence": "https://www.meriwethercountyga.gov/Jobs.aspx; https://www.meriwethercountyga.gov/408/Human-Resources; https://georgiapa.com/l-r/",
        "official_careers_url": "https://www.meriwethercountyga.gov/Jobs.aspx",
        "career_pages": "https://www.meriwethercountyga.gov/Jobs.aspx; https://www.meriwethercountyga.gov/408/Human-Resources",
        "career_review": "First-party county Jobs and Human Resources pages identify Meriwether County hiring. Search-indexed jobs include county department roles and an Industrial Development Authority role; current posting status has not been independently checked and the IDA hiring relationship should be kept distinct.",
        "robots_url": "https://www.meriwethercountyga.gov/robots.txt",
        "robots_status": "200",
        "robots_snapshot": "data/public-sector/source-snapshots/ga_county_meriwether_robots_2026-11-05.txt",
        "crawl": "robots_200_wildcard_allows_root; disallows_admin_search_rss_calendar_and_system_paths; 10_second_crawl_delay; Jobs.aspx_not_disallowed; content_signal_search_yes_ai_train_no_use_reference; no_ai_input_signal; terms_unreviewed",
        "note": "First-party Meriwether County Jobs and Human Resources search results identify the county employer and HR hiring function. Search-indexed Jobs content lists county department roles and an Industrial Development Authority position, whose hiring parentage should be retained as a separate employer. The secondary directory target (.us) differs from this current county .gov site. Robots returned HTTP 200; wildcard allows root, blocks administrative/search/RSS/calendar/system paths and specifies a 10-second delay. Content-Signal says search=yes, ai-train=no, use=reference; no ai-input signal was present. This does not establish terms or automated job-collection permission. No county page, job, or feed was fetched.",
    },
    "194946": {
        "verification_id": "GA-COUNTY-010",
        "name": "COUNTY OF ELBERT",
        "site": "https://www.elbertga.us/",
        "evidence": "https://www.elbertga.us/; https://elbertga.us/job-opportunities.php; https://georgiapa.com/d-j/",
        "official_careers_url": "https://elbertga.us/job-opportunities.php",
        "career_pages": "https://elbertga.us/job-opportunities.php",
        "career_review": "First-party Elbert County Board of Commissioners site identifies current job opportunities and an equal-opportunity/E-Verify employer statement. The indexed listing is for a nonprofit partner organization, with final decisions made by that nonprofit; no county vacancy or structured feed was observed.",
        "robots_url": "https://www.elbertga.us/robots.txt",
        "robots_status": "200",
        "robots_snapshot": "data/public-sector/source-snapshots/ga_county_elbert_robots_2026-11-05.txt",
        "crawl": "robots_200_wildcard_10_second_crawl_delay_disallows_admin_includes_config_logs_backup_and_wordpress_system_paths; listed_job_opportunities_path_not_disallowed; terms_unreviewed",
        "note": "First-party Elbert County Board of Commissioners home and Job Opportunities page identify the county government employer and its recruitment route. Search-indexed page lists a Keep Elbert County Beautiful, Inc. Executive Director role; the nonprofit board makes interviews and final decisions, so this is a partner listing and not a county government vacancy. The directory target (.net/Comm.htm) differs from the verified .us county site. Robots returned HTTP 200 with a 10-second wildcard delay and blocks administrative/configuration/system paths; the job route is not disallowed by observed rules. Terms were not reviewed; no page, job notice, or feed was fetched.",
    },
    "161736": {
        "verification_id": "GA-COUNTY-011",
        "name": "COUNTY OF CHARLTON",
        "site": "https://www.charltoncountyga.us/",
        "evidence": "https://www.charltoncountyga.us/; https://www.charltoncountyga.us/Jobs.aspx; https://georgiapa.com/county-websites/",
        "official_careers_url": "https://www.charltoncountyga.us/Jobs.aspx",
        "career_pages": "https://www.charltoncountyga.us/Jobs.aspx",
        "career_review": "First-party Charlton County site links Employment and a county Jobs module. Search-indexed vacancies include EMS roles with dates from 2025 marked Open Until Filled, plus a Clerk of Court posting that closed October 30, 2026; freshness and court hiring authority need separate treatment.",
        "robots_url": "https://www.charltoncountyga.us/robots.txt",
        "robots_status": "200",
        "robots_snapshot": "data/public-sector/source-snapshots/ga_county_charlton_robots_2026-11-05.txt",
        "crawl": "robots_200_wildcard_disallows_admin_search_rss_calendar_and_system_paths; 10_second_crawl_delay; Jobs.aspx_not_disallowed; terms_unreviewed",
        "note": "First-party Charlton County site identifies county contact details and an Employment link to a county Jobs module. Search-indexed listings include EMS roles dated January 2025 and marked Open Until Filled, plus a Clerk of Court opening posted October 16, 2026 and closed October 30, 2026; freshness and hiring-parentage remain distinct. Robots returned HTTP 200, disallows administrative/search/RSS/calendar/system paths, and specifies a 10-second wildcard delay; /Jobs.aspx is not disallowed by observed rules. Terms were not reviewed; no career page, posting, or feed was fetched.",
    },
    "161746": {
        "verification_id": "GA-COUNTY-012",
        "name": "COUNTY OF DOOLY",
        "site": "https://doolycountyga.gov/",
        "evidence": "https://doolycountyga.gov/; https://doolycountyga.gov/board-of-commissioners; https://doolycountyga.gov/contact; https://doolycountyga.gov/employment; https://doolycountyga.com/",
        "official_careers_url": "https://doolycountyga.gov/employment",
        "career_pages": "https://doolycountyga.gov/employment; https://doolycountyga.gov/contact",
        "career_review": "First-party Dooly County government site identifies its Board of Commissioners and HR contact and exposes an Employment & Careers route. Search-indexed page says current openings are available and applications are accepted online or at the HR office; specific postings and current status were not verified.",
        "robots_url": "https://www.doolycountyga.gov/robots.txt",
        "robots_status": "200",
        "robots_snapshot": "data/public-sector/source-snapshots/ga_county_dooly_robots_2026-11-05.txt",
        "crawl": "robots_200_wildcard_allows_root_disallows_admin_login_setup_and_password_reset; no_crawl_delay_observed; employment_path_not_disallowed; terms_unreviewed",
        "note": "First-party Dooly County .gov homepage identifies Government of Dooly County, the Board of Commissioners, and county service contacts; the County contact page lists Human Resources. Search-indexed Employment & Careers route says current openings are available and applications may be submitted online or in person at HR, but no individual vacancy or posting status was verified. The secondary directory target and legacy .com county site differ from the current verified .gov site. Robots returned HTTP 200, allows root, disallows admin/login/setup/password-reset paths, and showed no crawl delay; the employment route is not disallowed by observed rules. Terms were not reviewed; no page, posting, or feed was fetched.",
    },
    "124408": {
        "verification_id": "GA-COUNTY-013",
        "name": "COUNTY OF EVANS",
        "site": "https://evanscounty.org/",
        "evidence": "https://evanscounty.org/government/; https://evanscounty.org/contact/; https://georgiapa.com/d-j/",
        "career_pages": "",
        "career_review": "First-party Government and Contact pages identify the Evans County Board of Commissioners and its office. No countywide careers or employment route was identified in this review.",
        "robots_url": "https://evanscounty.org/robots.txt",
        "robots_status": "200",
        "robots_snapshot": "data/public-sector/source-snapshots/ga_county_evans_robots_2026-11-05.txt",
        "crawl": "robots_200_disallows_wp_admin_allows_admin_ajax; no_crawl_delay_observed; terms_unreviewed",
        "note": "First-party Government and Contact pages identify Evans County and the Board of Commissioners office; the secondary directory target uses the same county domain. No countywide hiring page or feed was identified. Robots returned HTTP 200, disallows /wp-admin/ and allows /wp-admin/admin-ajax.php; no crawl delay observed. Terms were not reviewed and no county page or job data was fetched.",
    },
    "161739": {
        "verification_id": "GA-COUNTY-014",
        "name": "COUNTY OF CLINCH",
        "site": "https://clinchcountyga.gov/",
        "evidence": "https://clinchcountyga.gov/index.html; https://georgiapa.com/county-websites/; https://www.dca.ga.gov/sites/default/files/2020_county_catalog_final_0.pdf",
        "career_pages": "",
        "career_review": "First-party county site identifies the Clinch County Board of Commissioners, but no countywide hiring route was identified. Clinch Memorial Hospital has separate jobs and must not be conflated with county government employment.",
        "robots_url": "https://clinchcountyga.gov/robots.txt",
        "robots_status": "200",
        "robots_snapshot": "data/public-sector/source-snapshots/ga_county_clinch_robots_2026-11-05.txt",
        "crawl": "robots_200_disallows_ajax_and_apps; no_crawl_delay_for_wildcard_observed; 10_second_delay_dotbot_only; terms_unreviewed",
        "note": "First-party Clinch County page identifies the county and Board of Commissioners; the Georgia DCA county government catalog and secondary directory list the .gov host. A separate Clinch Memorial Hospital jobs site is not a county Board career source. No countywide hiring route was identified. Robots returned HTTP 200, disallows /ajax/ and /apps/, and specifies a 10-second delay for dotbot only; no wildcard delay observed. Terms were not reviewed; no page or job data was fetched.",
    },
    "124422": {
        "verification_id": "GA-COUNTY-015",
        "name": "COUNTY OF TERRELL",
        "site": "https://terrellcountyga.gov/",
        "evidence": "https://www.terrellcountyga.gov/; https://terrellcountyga.gov/page1.html; https://terrellcountyga.gov/assets/files/JAN-4MINUTES.pdf; https://www.accg.org/county.php?county=terrell",
        "career_pages": "",
        "career_review": "First-party county pages and the county association identify the Board of Commissioners and county office. A separate legacy Terrell County Jobs page is indexed on an older courthouse-branded host, last crawled over three years ago; it is retained as an unverified stale lead, not a current county careers route.",
        "robots_url": "https://terrellcountyga.gov/robots.txt",
        "robots_status": "404",
        "robots_snapshot": "data/public-sector/source-snapshots/ga_county_terrell_robots_2026-11-05.txt",
        "crawl": "robots_http_404_html_response_no_rules_inferred; terms_unreviewed",
        "note": "First-party Terrell County Board of Commissioners pages and county minutes identify the county government at terrellcountyga.gov; the Association County Commissioners of Georgia directory lists this as the county website. Its pages are older and should be refreshed before relying on current career routes. A separate legacy courthouse-branded Jobs page is search-indexed but last crawled over three years ago, so it is not treated as a current county career URL. Robots returned HTTP 404 HTML; no rules were inferred. Terms were not reviewed; no county page, legacy jobs page, or feed was fetched.",
    },
    "161768": {
        "verification_id": "GA-COUNTY-016",
        "name": "COUNTY OF MCINTOSH",
        "site": "https://www.mcintoshcountyga.com/",
        "evidence": "https://www.mcintoshcountyga.com/Jobs.aspx; https://www.mcintoshcountyga.com/212/Employment-Opportunities; https://georgiapa.com/l-r/",
        "official_careers_url": "https://www.mcintoshcountyga.com/Jobs.aspx",
        "career_pages": "https://www.mcintoshcountyga.com/Jobs.aspx; https://www.mcintoshcountyga.com/212/Employment-Opportunities",
        "career_review": "First-party McIntosh County Jobs and Employment pages identify county openings. Search-indexed Jobs content includes a Board of Commissioners Building Inspector/Code Enforcement role and a Wiregrass E911 Dispatcher role serving Long and McIntosh counties; distinguish the joint E911 hiring entity.",
        "robots_url": "https://www.mcintoshcountyga.com/robots.txt",
        "robots_status": "200",
        "robots_snapshot": "data/public-sector/source-snapshots/ga_county_mcintosh_robots_2026-11-05.txt",
        "crawl": "robots_200_wildcard_disallows_admin_search_rss_calendar_and_system_paths; 10_second_crawl_delay; Jobs.aspx_not_disallowed; terms_unreviewed",
        "note": "First-party McIntosh County jobs and employment pages identify a countywide hiring route. Search-indexed Jobs content includes a Board of Commissioners Building Inspector/Code Enforcement opening posted May 21, 2026 and an E911 dispatcher role serving Long and McIntosh counties, whose joint hiring parentage remains distinct. Robots returned HTTP 200, disallows administrative/search/RSS/calendar/system paths and specifies a 10-second wildcard delay; the Jobs path is not disallowed. Terms were not reviewed; no county page or job data was fetched.",
    },
    "161781": {
        "verification_id": "GA-COUNTY-017",
        "name": "COUNTY OF RANDOLPH",
        "site": "https://www.randolphcountyga.com/",
        "evidence": "https://www.randolphcountyga.com/jobs; https://georgiapa.com/l-r/",
        "official_careers_url": "https://www.randolphcountyga.com/jobs",
        "career_pages": "https://www.randolphcountyga.com/jobs",
        "career_review": "First-party Randolph County Job Openings page identifies Board of Commissioners and Board of Tax Assessors listings. Search-indexed roles were posted June-August 2026 and marked Open Until Filled; status and hiring authority should be checked per department.",
        "robots_url": "https://www.randolphcountyga.com/robots.txt",
        "robots_status": "404",
        "robots_snapshot": "data/public-sector/source-snapshots/ga_county_randolph_robots_2026-11-05.txt",
        "crawl": "robots_http_404_html_response_no_rules_inferred; terms_unreviewed",
        "note": "First-party Randolph County Job Openings page identifies the Board of Commissioners and Board of Tax Assessors as hiring units. Search-indexed posts from June-August 2026 are marked Open Until Filled; current status and hiring authority remain to be checked individually. Robots returned HTTP 404 HTML; no rules were inferred. Terms were not reviewed; no county page, posting, or feed was fetched.",
    },
    "161783": {
        "verification_id": "GA-COUNTY-018",
        "name": "COUNTY OF SCREVEN",
        "site": "https://www.screvencountyboc.com/",
        "evidence": "https://www.screvencountyboc.com/employment-opportunities; https://georgiapa.com/s-w/",
        "official_careers_url": "https://www.screvencountyboc.com/employment-opportunities",
        "career_pages": "https://www.screvencountyboc.com/employment-opportunities",
        "career_review": "First-party Screven County HR page says HR fills all county positions and lists current opportunities. Indexed positions include posts dated August 2025 and May 2024 plus a Corrections Officer listing; vacancy freshness is unresolved.",
        "robots_url": "https://www.screvencountyboc.com/robots.txt",
        "robots_status": "200",
        "robots_snapshot": "data/public-sector/source-snapshots/ga_county_screven_robots_2026-11-05.txt",
        "crawl": "robots_200_squarespace_disallows_search_account_config_and_api_paths; employment_path_not_disallowed; no_crawl_delay_observed; terms_unreviewed",
        "note": "First-party Screven County Board of Commissioners HR page states that HR fills all county positions and lists current opportunities. Search-indexed listings include Field Appraiser posted August 7, 2025, Tag/Tax Clerk posted May 20, 2024, and Corrections Officer without an indexed date; freshness is unresolved. The verified county HR domain differs from the secondary directory host. Robots returned HTTP 200 and disallows search/account/configuration/API paths; the employment page path is not disallowed and no crawl delay was observed. Terms were not reviewed; no page or job data was fetched.",
    },
    "102121": {
        "verification_id": "GA-COUNTY-019",
        "name": "COUNTY OF CALHOUN",
        "site": "https://calhouncountyga.com/",
        "evidence": "https://calhouncountyga.com/; https://calhouncountyga.com/commissioners/; https://calhouncountyga.com/offices/; https://calhouncountyga.com/contacts/; https://georgiapa.com/county-websites/",
        "career_pages": "",
        "career_review": "First-party county website identifies the Board of Commissioners, county clerk/manager, county offices, and contact details. No countywide careers route was identified in this review.",
        "robots_url": "https://calhouncountyga.com/robots.txt",
        "robots_status": "200",
        "robots_snapshot": "data/public-sector/source-snapshots/ga_county_calhoun_robots_2026-11-05.txt",
        "crawl": "robots_http_200_empty_body_no_rules_observed; terms_unreviewed",
        "note": "First-party Calhoun County homepage and Commissioners, Offices, and Contacts pages identify the Board of Commissioners, county clerk/manager, and county offices in Morgan, Georgia. The homepage is actively indexed with 2026 county notices. No countywide careers route was identified. Robots returned HTTP 200 with an empty body, so no directives or permission were inferred. Terms were not reviewed and no county page or job data was fetched.",
    },
    "161752": {
        "verification_id": "GA-COUNTY-020",
        "name": "COUNTY OF GLASCOCK",
        "site": "https://glascockcountyga.com/",
        "evidence": "http://glascockcountyga.com/commissioners/commissioners/; https://www.glascockcountyga.com/media/596; https://www.glascockcountyga.com/media/1391; https://georgiapa.com/d-j/",
        "career_pages": "",
        "career_review": "First-party county Board of Commissioners pages and meeting materials identify county government. No countywide careers route was identified; the Glascock County school system's separate HR/jobs pages were not treated as county Board hiring.",
        "robots_url": "https://glascockcountyga.com/robots.txt",
        "robots_status": "200",
        "robots_snapshot": "data/public-sector/source-snapshots/ga_county_glascock_robots_2026-11-05.txt",
        "crawl": "robots_200_drupal_allows_root_disallows_admin_search_user_and_oembed_paths; no_crawl_delay_observed; terms_unreviewed",
        "note": "First-party Glascock County Board of Commissioners site and indexed commissioner meeting materials identify the county employer and commissioners. No county government careers route was identified. Separate Glascock County Consolidated School HR/jobs pages belong to the school system and are not county Board hiring. Robots returned HTTP 200 with standard Drupal rules allowing general pages while disallowing admin, search, and account paths; no crawl delay was observed. Terms remain unreviewed; no page or job data was fetched.",
    },
    "161772": {
        "verification_id": "GA-COUNTY-021",
        "name": "COUNTY OF MONTGOMERY",
        "site": "https://www.montcoga.gov/",
        "evidence": "https://www.montcoga.gov/media/2591; https://www.montcoga.gov/media/2391; https://www.montcoga.gov/media/3126; https://www.montcoga.gov/emergency-management-agency-ema/directory-listing/tristan-willis; https://georgiapa.com/l-r/",
        "career_pages": "https://www.montcoga.gov/media/2591; https://www.montcoga.gov/media/2391; https://www.montcoga.gov/media/3126",
        "career_review": "First-party Montgomery County notices identify Road Department equipment operator/laborer and Board of Tax Assessors Chief Appraiser openings; another EMA Director notice closed February 28, 2025. Notice freshness and present status are unresolved. No structured countywide career page or job feed was identified.",
        "robots_url": "https://www.montcoga.gov/robots.txt",
        "robots_status": "200",
        "robots_snapshot": "data/public-sector/source-snapshots/ga_county_montgomery_robots_2026-11-05.txt",
        "crawl": "robots_200_drupal_allows_root_disallows_admin_search_user_and_oembed_paths; no_crawl_delay_observed; terms_unreviewed",
        "note": "First-party Montgomery County .gov notices identify the Board of Commissioners' Road Department Equipment Operator/Laborer posting and a Board of Tax Assessors Chief Appraiser posting; indexed dates are not clear and application status is not verified. A separate EMA Director notice had a February 28, 2025 deadline and is stale. The directory candidate uses a different host. No structured countywide careers page or feed was identified. Robots returned HTTP 200 with Drupal rules disallowing admin/search/account/oEmbed paths and no crawl delay; terms remain unreviewed and no county page or job data was fetched.",
    },
    "207694": {
        "verification_id": "GA-COUNTY-022",
        "name": "COUNTY OF CANDLER",
        "site": "https://www.candlerco-ga.gov/",
        "evidence": "https://www.candlerco-ga.gov/; https://www.candlerco-ga.gov/Jobs.aspx; https://georgiapa.com/county-websites/",
        "official_careers_url": "https://www.candlerco-ga.gov/Jobs.aspx",
        "career_pages": "https://www.candlerco-ga.gov/Jobs.aspx",
        "career_review": "First-party Candler County site identifies the Board of Commissioners and a CivicEngage Jobs module. Search-indexed module currently has two Board Positions: Board of Elections and DFCS; the second is a state agency hiring authority, and neither is a regular county employee vacancy.",
        "robots_url": "https://www.candlerco-ga.gov/robots.txt",
        "robots_status": "200",
        "robots_snapshot": "data/public-sector/source-snapshots/ga_county_candler_robots_2026-11-05.txt",
        "crawl": "robots_200_civicengage_disallows_admin_search_rss_calendar_and_system_paths; 10_second_wildcard_crawl_delay; Jobs.aspx_not_disallowed; terms_unreviewed",
        "note": "First-party Candler County .gov homepage identifies the Board of Commissioners and current county government; the Jobs.aspx module is county-controlled. Its search-indexed categories show two Board Positions (Board of Elections and DFCS) and no full-time/part-time/seasonal employee openings; the DFCS opening belongs to a state agency. The secondary directory points to a distinct combined Metter-Candler domain. Robots returned HTTP 200, disallows admin/search/RSS/calendar/system paths, and specifies a 10-second wildcard delay; Jobs.aspx is not disallowed. Terms were not reviewed, and no county page or job data was fetched.",
    },

}

DIRECTORY_SOURCE = {
    "source_id": "ga_public_affairs_county_website_directory",
    "scope": "georgia_county_governments",
    "source_type": "secondary_county_website_directory",
    "official_source_url": "https://georgiapa.com/county-websites/",
    "source_vintage": "Reviewed 2026-11-05; selected links from A-C, D-J, L-R, and S-W segments mapped to 25 original no-candidate Census county records",
    "source_key_or_identifier": "county_name_to_county_website_candidate",
    "coverage_and_use": "Secondary directory crosswalked against 25 Georgia county records that originally had no Census homepage candidate. Twenty-two county sites were independently first-party verified; three remaining directory targets are unresolved discovery leads. Two targets point only to Georgia.gov county profiles and the Telfair target resolves to a Chamber site, not county government. Not authoritative identity evidence or job-feed permission.",
    "official_employer": "Georgia Public Affairs directory publisher (secondary source)",
    "official_career_url": "",
    "final_url": "",
    "vendor_or_tenant": "",
    "fetch_status": "reviewed_via_search_open; no automated fetch by sync script",
    "parse_status": "25 selected directory-to-Census links crosswalked manually from four segments; no bulk extraction",
    "payload_evidence_status": "not_applicable",
    "crawl_rules_status": "not_reviewed_directory_page_used_as_secondary_discovery_reference_only",
    "schedule_viability_status": "not_assessed_not_a_job_source",
    "board_verification_status": "discovery_only_secondary_directory",
    "provenance_or_caveat": "First-party county pages independently confirm Bacon, Baker, Brooks, Tattnall, Toombs, Washington, Schley, Wilcox, Meriwether, Elbert, Charlton, Dooly, Evans, Clinch, Terrell, McIntosh, Randolph, Screven, Calhoun, Glascock, Montgomery, and Candler; directory targets are state portal profile pages for Bacon and Baker and differing/older domains for Brooks, Meriwether, Elbert, Dooly, Clinch, Terrell, Screven, Montgomery, and Candler. Three leads remain: Georgia.gov profiles for Irwin and Wheeler, plus the Telfair Chamber of Commerce site. Georgia Public Affairs is not a state agency or county association; no candidate link is considered first-party verification or job-feed permission. Crosswalk: data/public-sector/georgia_county_site_directory_crosswalk_2026-11-05.csv.",
}

# Preserve the directory's displayed targets verbatim. Targets without a scheme
# are not normalized into fetchable URLs until first-party verification.
DIRECTORY_TARGETS = {
    "102121": ("COUNTY OF CALHOUN", "www.calhouncountyga.com/county", "https://georgiapa.com/county-websites/"),
    "207694": ("COUNTY OF CANDLER", "www.metter-candlercounty.com/better-community-county-government.php", "https://georgiapa.com/county-websites/"),
    "161736": ("COUNTY OF CHARLTON", "www.charltoncountyga.us", "https://georgiapa.com/county-websites/"),
    "161739": ("COUNTY OF CLINCH", "www.clinchcountyga.com", "https://georgiapa.com/county-websites/"),
    "161746": ("COUNTY OF DOOLY", "www.doolycountyga.com/board-of-commissioners", "https://georgiapa.com/d-j/"),
    "194946": ("COUNTY OF ELBERT", "www.elbertco.net/Comm.htm", "https://georgiapa.com/d-j/"),
    "124408": ("COUNTY OF EVANS", "http://evanscounty.org/government/", "https://georgiapa.com/d-j/"),
    "161752": ("COUNTY OF GLASCOCK", "http://glascockcountyga.com/commissioners/commissioners/", "https://georgiapa.com/d-j/"),
    "161760": ("COUNTY OF IRWIN", "https://georgia.gov/cities-counties/irwin-county", "https://georgiapa.com/d-j/"),
    "161768": ("COUNTY OF MCINTOSH", "www.mcintoshcountyga.com", "https://georgiapa.com/l-r/"),
    "161770": ("COUNTY OF MERIWETHER", "www.meriwethercountyga.us", "https://georgiapa.com/l-r/"),
    "161772": ("COUNTY OF MONTGOMERY", "www.montgomerycountyga.gov", "https://georgiapa.com/l-r/"),
    "161781": ("COUNTY OF RANDOLPH", "www.randolphcountyga.com/board-of-commissioners", "https://georgiapa.com/l-r/"),
    "161782": ("COUNTY OF SCHLEY", "www.schleycountyga.us", "https://georgiapa.com/s-w/"),
    "161783": ("COUNTY OF SCREVEN", "www.screvencounty.com", "https://georgiapa.com/s-w/"),
    "161787": ("COUNTY OF TATTNALL", "www.tattnallcountyga.com", "https://georgiapa.com/s-w/"),
    "207699": ("COUNTY OF TELFAIR", "www.telfairco.org", "https://georgiapa.com/s-w/"),
    "124422": ("COUNTY OF TERRELL", "www.terrellcountygeorgia.com", "https://georgiapa.com/s-w/"),
    "124423": ("COUNTY OF TOOMBS", "www.toombscountyga.gov", "https://georgiapa.com/s-w/"),
    "161794": ("COUNTY OF WASHINGTON", "www.washingtoncountyga.gov", "https://georgiapa.com/s-w/"),
    "207702": ("COUNTY OF WHEELER", "https://georgia.gov/cities-counties/wheeler-county", "https://georgiapa.com/s-w/"),
    "161796": ("COUNTY OF WILCOX", "www.wilcoxcountygeorgia.com/departments/commissioners", "https://georgiapa.com/s-w/"),
}

SOURCES = [
    {
        "source_id": "ga_county_bacon_elections_clerk_notice",
        "test_id": "PSJ-0093",
        "scope": "county_elections_job_notice",
        "source_type": "official_single_job_notice_discovery",
        "official_source_url": "https://baconcounty.org/uploads/Ad%20for%20Elections%20Clerk%20-%202025.pdf",
        "official_employer": "Bacon County Board of Elections and Registration (hiring relationship to county HR unresolved)",
        "vendor": "First-party county website; application contact in notice",
        "coverage": "Search-indexed notice describes one Elections Clerk vacancy and an application contact; no feed endpoint or active status verified.",
        "fetch": "No PDF or job feed fetched; search-indexed snippet only; posting freshness unresolved",
        "crawl": "Bacon robots.txt HTTP 200; wildcard 10-second crawl delay; upload path not disallowed by observed rules; terms not reviewed",
    },
    {
        "source_id": "ga_brooks_superior_court_career_opportunities",
        "test_id": "PSJ-0094",
        "scope": "county_court_jobs",
        "source_type": "official_court_career_page_discovery",
        "official_source_url": "https://brookscountyga.gov/career-opportunities",
        "official_employer": "Brooks County Superior Court / Clerk of Courts (as named in listing; not mapped to county Board employer)",
        "vendor": "First-party Brooks County government site; application route described as email/in person",
        "coverage": "Career page search result describes one Superior Court clerk vacancy; posting freshness and full hiring authority not independently assessed; no feed endpoint observed.",
        "fetch": "No career page or job feed fetched; search-indexed page content only",
        "crawl": "Brooks robots.txt HTTP 200 disallows admin and API paths; listed career path not disallowed; terms not reviewed",
    },
    {
        "source_id": "ga_tattnall_county_job_openings",
        "test_id": "PSJ-0095",
        "scope": "county_jobs",
        "source_type": "official_career_page_discovery",
        "official_source_url": "https://www.tattnallcountyga.com/jobs.cfm",
        "official_employer": "Tattnall County Government",
        "vendor": "First-party county website; job feed/application endpoint not established",
        "coverage": "Official county Job Openings route; search-indexed content said no current jobs were available, but no structured job payload was observed.",
        "fetch": "No county page or feed fetched; search-indexed official-page snippet only",
        "crawl": "robots.txt HTTP 404 returned HTML; no rules inferred; terms not reviewed",
    },
    {
        "source_id": "ga_toombs_county_job_openings",
        "test_id": "PSJ-0096",
        "scope": "county_jobs",
        "source_type": "official_career_page_discovery",
        "official_source_url": "https://www.toombscountyga.gov/job-openings/",
        "official_employer": "Toombs County Commission",
        "vendor": "First-party county commission site; application route linked, underlying system not established",
        "coverage": "Official Commission Job Openings page; indexed content is approximately 1.3 years old, so vacancy freshness is unresolved.",
        "fetch": "No county page, vacancy, or feed fetched; search-indexed official-page content only",
        "crawl": "robots.txt HTTP 200; wildcard 3-second delay; query routes disallowed; job path has no query; content signal allows search/use=reference but does not establish feed permission; terms not reviewed",
    },
    {
        "source_id": "ga_washington_county_jobs",
        "test_id": "PSJ-0097",
        "scope": "county_jobs",
        "source_type": "official_career_page_discovery",
        "official_source_url": "https://www.washingtoncountyga.gov/Jobs.aspx",
        "official_employer": "Washington County, Georgia Board of Commissioners",
        "vendor": "CivicEngage job module; no separate feed or application tenant identified",
        "coverage": "County job module includes departments and one indexed Equipment Operator/Truck Driver posting dated September 17, 2026, marked Open Until Filled; freshness not directly verified.",
        "fetch": "No county job page or feed fetched; search-indexed official-page content only",
        "crawl": "robots.txt HTTP 200; wildcard 10-second crawl delay; listed path not disallowed; terms not reviewed",
    },
    {
        "source_id": "ga_schley_county_employment_opportunities",
        "test_id": "PSJ-0098",
        "scope": "county_jobs",
        "source_type": "official_career_page_discovery",
        "official_source_url": "https://schleycountyga.us/pages/employment-opportunities",
        "official_employer": "Schley County Government",
        "vendor": "First-party county website; application vendor not identified",
        "coverage": "County Employment Opportunities page lists multiple departments and search-indexed content reported no current positions; no feed endpoint observed.",
        "fetch": "No county page or feed fetched; search-indexed official-page snippet only",
        "crawl": "robots.txt HTTP 404 returned HTML; no rules inferred; terms not reviewed",
    },
    {
        "source_id": "ga_wilcox_county_employment_opportunities",
        "test_id": "PSJ-0099",
        "scope": "county_jobs",
        "source_type": "official_career_page_discovery",
        "official_source_url": "https://www.wilcoxcountygeorgia.com/178/Employment-Opportunities",
        "official_employer": "Wilcox County Government / Human Resources",
        "vendor": "First-party county website; application route available, underlying system not identified",
        "coverage": "County HR page advertises an employment application and indexed notices, including one dated February 4, 2026; vacancy freshness not verified.",
        "fetch": "No county page, application, posting, or feed fetched; search-indexed official-page content only",
        "crawl": "robots.txt HTTP 200; wildcard 10-second crawl delay; listed employment path not disallowed; terms not reviewed",
    },
    {
        "source_id": "ga_meriwether_county_jobs",
        "test_id": "PSJ-0100",
        "scope": "county_jobs",
        "source_type": "official_career_page_discovery",
        "official_source_url": "https://www.meriwethercountyga.gov/Jobs.aspx",
        "official_employer": "Meriwether County Government; Industrial Development Authority listing should remain a distinct hiring entity",
        "vendor": "CivicEngage county Jobs module; no feed endpoint tested",
        "coverage": "First-party county Jobs/HR pages; search-indexed openings include county department roles and an Industrial Development Authority role. Posting freshness not directly verified; no structured feed observed.",
        "fetch": "No county page, posting, or feed fetched; search-indexed official-page content only",
        "crawl": "robots.txt HTTP 200; wildcard allows root, blocks administrative/search/RSS/calendar/system paths, 10-second delay; /Jobs.aspx not disallowed; Content-Signal search=yes, ai-train=no, use=reference, no ai-input signal; terms and automated collection permission unresolved",
    },
    {
        "source_id": "ga_elbert_county_job_opportunities",
        "test_id": "PSJ-0101",
        "scope": "county_partner_job_listing",
        "source_type": "official_county_site_partner_job_listing_discovery",
        "official_source_url": "https://elbertga.us/job-opportunities.php",
        "official_employer": "Keep Elbert County Beautiful, Inc. (partner nonprofit; not a county vacancy)",
        "vendor": "First-party Elbert County Board of Commissioners website",
        "coverage": "County site job-opportunities page is a hiring route, but the indexed Executive Director opening belongs to a nonprofit and final hiring decisions are made by its board; no county vacancy or structured feed observed.",
        "fetch": "No county page, vacancy notice, or feed fetched; search-indexed official-page content only",
        "crawl": "robots.txt HTTP 200; wildcard 10-second delay; job-opportunities path not disallowed; terms not reviewed",
    },
    {
        "source_id": "ga_charlton_county_jobs",
        "test_id": "PSJ-0102",
        "scope": "county_jobs_with_court_unit",
        "source_type": "official_career_page_discovery",
        "official_source_url": "https://www.charltoncountyga.us/Jobs.aspx",
        "official_employer": "Charlton County Government; Clerk of Court listing retained as a distinct hiring unit",
        "vendor": "CivicEngage county Jobs module; no feed endpoint tested",
        "coverage": "Search-indexed county Jobs module lists EMS roles, including 2025 postings marked Open Until Filled, and a Clerk of Court role that closed October 30, 2026; freshness and court hiring parentage require review.",
        "fetch": "No county page, vacancy, or feed fetched; search-indexed official-page content only",
        "crawl": "robots.txt HTTP 200; wildcard disallows admin/search/RSS/calendar/system paths and has 10-second delay; /Jobs.aspx not disallowed; terms not reviewed",
    },
    {
        "source_id": "ga_dooly_county_employment_careers",
        "test_id": "PSJ-0103",
        "scope": "county_jobs",
        "source_type": "official_career_page_discovery",
        "official_source_url": "https://doolycountyga.gov/employment",
        "official_employer": "Dooly County Government / Board of Commissioners; HR contact listed by county",
        "vendor": "First-party county .gov website; application tenant not identified",
        "coverage": "Search-indexed Employment & Careers page reports current openings and online or in-person application routes; no individual vacancy or structured feed was observed.",
        "fetch": "No county page, vacancy, or feed fetched; search-indexed official-page content only",
        "crawl": "robots.txt HTTP 200; wildcard allows root, disallows admin/login/setup/password-reset; no crawl delay observed; employment path not disallowed; terms not reviewed",
    },
    {
        "source_id": "ga_terrell_legacy_jobs_page",
        "test_id": "PSJ-0104",
        "scope": "county_jobs_legacy_discovery",
        "source_type": "stale_legacy_career_page_lead",
        "official_source_url": "https://terrellcountyga.terrellcountycourthouse.com/page4.html",
        "official_employer": "Terrell County Board of Commissioners (named by the indexed page; legacy host ownership/control not verified)",
        "vendor": "Legacy courthouse-branded host; platform and current ownership not identified",
        "coverage": "Search-indexed Jobs page last crawled about 3.7 years ago lists generic county job categories and application directions; no current vacancy status or hiring feed established.",
        "fetch": "No page or feed fetched; only current terrellcountyga.gov robots.txt was checked, not the legacy host; indexed search result only",
        "crawl": "Legacy host robots rules, terms, ownership, and crawl permission not reviewed; current county .gov robots.txt returned 404 and does not apply to the legacy host",
        "method": "No legacy-host page or feed request; current county .gov robots.txt only; search-indexed stale result reviewed",
    },
    {
        "source_id": "ga_mcintosh_county_jobs",
        "test_id": "PSJ-0105",
        "scope": "county_jobs_with_joint_e911_unit",
        "source_type": "official_career_page_discovery",
        "official_source_url": "https://www.mcintoshcountyga.com/Jobs.aspx",
        "official_employer": "McIntosh County Board of Commissioners; Wiregrass E911 Center joint-service employer remains distinct",
        "vendor": "CivicEngage county Jobs module; no feed endpoint tested",
        "coverage": "Search-indexed Jobs module lists a Board of Commissioners Building Inspector/Code Enforcement role and a Wiregrass E911 Dispatcher role serving Long and McIntosh counties; current status not directly checked.",
        "fetch": "No county page, vacancy, or feed fetched; search-indexed official-page content only",
        "crawl": "robots.txt HTTP 200; wildcard disallows admin/search/RSS/calendar/system paths and has 10-second delay; /Jobs.aspx not disallowed; terms not reviewed",
    },
    {
        "source_id": "ga_randolph_county_jobs",
        "test_id": "PSJ-0106",
        "scope": "county_jobs_by_department",
        "source_type": "official_career_page_discovery",
        "official_source_url": "https://www.randolphcountyga.com/jobs",
        "official_employer": "Randolph County Board of Commissioners and Board of Tax Assessors (separate hiring units)",
        "vendor": "First-party county website; online application route is indexed, tenant not identified",
        "coverage": "Search-indexed Job Openings page lists Board of Commissioners road/public works positions posted August 17 and 11, 2026 and Chief Appraiser posted June 8, 2026; all marked Open Until Filled, freshness not confirmed.",
        "fetch": "No county page, posting, application, or feed fetched; search-indexed official-page content only",
        "crawl": "robots.txt returned HTTP 404 HTML; no rules inferred; terms not reviewed",
    },
    {
        "source_id": "ga_screven_county_hr_opportunities",
        "test_id": "PSJ-0107",
        "scope": "county_jobs",
        "source_type": "official_human_resources_career_page_discovery",
        "official_source_url": "https://www.screvencountyboc.com/employment-opportunities",
        "official_employer": "Screven County Government / Human Resources",
        "vendor": "First-party Board of Commissioners site on Squarespace; no feed endpoint observed",
        "coverage": "HR page says it fills all county positions and lists Field Appraiser posted August 7, 2025, Tag/Tax Clerk posted May 20, 2024, and Corrections Officer; freshness unresolved.",
        "fetch": "No county page, vacancy, or feed fetched; search-indexed official-page content only",
        "crawl": "robots.txt HTTP 200; Squarespace disallows search/account/configuration/API paths; employment page not disallowed; no crawl delay observed; terms not reviewed",
    },
    {
        "source_id": "ga_candler_county_jobs_module",
        "test_id": "PSJ-0108",
        "scope": "county_jobs_module",
        "source_type": "official_career_page_discovery",
        "official_source_url": "https://www.candlerco-ga.gov/Jobs.aspx",
        "official_employer": "Candler County Board of Commissioners; Board of Elections is separate county-controlled unit and DFCS is a state agency",
        "vendor": "First-party CivicEngage Jobs module; feed endpoint not tested",
        "coverage": "Search-indexed module lists Board of Elections and DFCS under Board Positions, with zero full-time, part-time, and seasonal employee vacancies; no county employee opening evidenced.",
        "fetch": "No county page or job feed fetched; search-indexed official-page content only",
        "crawl": "Robots HTTP 200; /Jobs.aspx not disallowed; 10-second wildcard delay; terms unreviewed",
    },
    {
        "source_id": "ga_montgomery_county_road_department_notice",
        "test_id": "PSJ-0109",
        "scope": "county_department_job_notice",
        "source_type": "official_single_job_notice_discovery",
        "official_source_url": "https://www.montcoga.gov/media/2591",
        "official_employer": "Montgomery County Board of Commissioners, Road Department",
        "vendor": "First-party county .gov notice; application system not identified",
        "coverage": "Search-indexed Equipment Operator/Laborer notice; posting date and current vacancy status not verified.",
        "fetch": "No county notice or job feed fetched; search-indexed official-page content only",
        "crawl": "Robots HTTP 200; Drupal rules disallow administrative/search/account/oEmbed paths; no crawl delay; terms unreviewed",
    },
    {
        "source_id": "ga_montgomery_county_chief_appraiser_notice",
        "test_id": "PSJ-0110",
        "scope": "county_assessor_job_notice",
        "source_type": "official_single_job_notice_discovery",
        "official_source_url": "https://www.montcoga.gov/media/2391",
        "official_employer": "Montgomery County Board of Tax Assessors (distinct county hiring authority)",
        "vendor": "First-party county .gov notice; application system not identified",
        "coverage": "Search-indexed Chief Appraiser notice; posting date and current vacancy status not verified.",
        "fetch": "No county notice or job feed fetched; search-indexed official-page content only",
        "crawl": "Robots HTTP 200; Drupal rules disallow administrative/search/account/oEmbed paths; no crawl delay; terms unreviewed",
    },
    {
        "source_id": "ga_telfair_county_glga_job_notice",
        "test_id": "PSJ-0111",
        "scope": "county_job_notice_secondary_board",
        "source_type": "secondary_local_government_job_notice_discovery",
        "official_source_url": "https://www.glga.org/listing/3760",
        "official_employer": "Telfair County Board of Commissioners (as described by Georgia Local Government Access listing; county site not verified)",
        "vendor": "Georgia Local Government Access (secondary local-government listing site)",
        "coverage": "Listing deadline was April 10, 2026 and is closed; retained as a stale discovery clue, not a current vacancy or feed.",
        "fetch": "No listing or job feed fetched; search-indexed listing only",
        "crawl": "Publisher robots and terms not reviewed; no automated collection permission established",
    },
]


def read_csv(path: Path) -> tuple[list[str], list[dict[str, str]]]:
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        return list(reader.fieldnames or []), list(reader)


def write_csv(path: Path, fields: list[str], rows: list[dict[str, str]]) -> None:
    temp = path.with_suffix(path.suffix + ".tmp")
    with temp.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    temp.replace(path)


def main() -> None:
    site_fields, site_rows = read_csv(SITE_LEDGER)
    site_map = {row["census_unit_id"].strip(): row for row in site_rows}
    for census_id, config in COUNTIES.items():
        row = {field: "" for field in site_fields}
        row.update({
            "verification_id": config["verification_id"],
            "census_unit_id": census_id,
            "state": "GA",
            "entity_name_as_listed": config["name"],
            "homepage_url": config["site"],
            "homepage_evidence_urls": config["evidence"],
            "homepage_verification_status": "first_party_county_government_site_confirmed",
            "employer_status": "county_government_identified",
            "hiring_authority_status": config["career_review"],
            "official_careers_url": config.get("official_careers_url", ""),
            "career_reviewed_page_urls": config["career_pages"],
            "career_verification_status": config["career_review"],
            "board_vendor": "",
            "board_tenant": "",
            "board_status": "discovery_only_no_county_job_feed_tested",
            "robots_url": config["robots_url"],
            "robots_http_status": config["robots_status"],
            "robots_snapshot": config["robots_snapshot"],
            "crawl_rules_status": config["crawl"],
            "terms_url": "",
            "terms_status": "not_reviewed",
            "fetch_status": "not_attempted_for_job_data",
            "payload_evidence_status": "no_job_feed_payload_observed",
            "schedule_viability_status": "not_assessed_no_feed_test",
            "verified_on_utc_date": "2026-11-05",
            "evidence_note": config["note"],
        })
        site_map[census_id] = row
    write_csv(SITE_LEDGER, site_fields, list(site_map.values()))

    queue = {row["census_unit_id"].strip(): row for row in read_csv(DATA / "public_employer_discovery_queue_2026.csv")[1]}
    census = {row["census_unit_id"].strip(): row for row in read_csv(DATA / "public_employer_inventory_seed_2026.csv")[1]}
    first_party = dict(COUNTIES)
    crosswalk_fields = [
        "census_unit_id", "entity_name_as_listed", "state", "census_homepage_candidate_from_census",
        "current_queue_homepage_candidate",
        "secondary_directory_url", "directory_target_as_displayed", "target_classification",
        "first_party_site_url", "first_party_verification_status", "robots_status", "terms_status",
        "job_source_status", "reviewed_on", "evidence_note",
    ]
    crosswalk_rows: list[dict[str, str]] = []
    for census_id, row in census.items():
        if census_id not in DIRECTORY_TARGETS and census_id not in first_party:
            continue
        if census_id in DIRECTORY_TARGETS:
            entity_name, target, directory_url = DIRECTORY_TARGETS[census_id]
        elif census_id == "207699":
            target_classification = "directory_target_resolves_to_chamber_not_county_homepage"
            target_status = "unverified_directory_lead"
            note = "The displayed Telfair target resolves to the Telfair County Chamber of Commerce, whose indexed site identifies the publisher as the Chamber; it is not verified as the county government's homepage. No county-controlled homepage, careers route, robots rules, or terms were verified from this directory target."
        else:
            target = {
                "161728": "www.georgia.gov/cities-counties/bacon-county",
                "161729": "www.georgia.gov/cities-counties/baker-county",
                "161734": "www.brookscountyga.us",
            }[census_id]
            entity_name = first_party[census_id]["name"]
            directory_url = "https://georgiapa.com/county-websites/"
        county = first_party.get(census_id)
        state_portal = "georgia.gov/" in target.lower()
        queue_row = queue[census_id]
        if row.get("state") != "GA" or row.get("entity_type_label") != "COUNTY" or row.get("official_homepage_candidate", "").strip():
            raise RuntimeError(f"Crosswalk input is not an original Georgia county record without a Census homepage candidate: {census_id}")
        if row.get("entity_name") != entity_name:
            raise RuntimeError(f"County name mismatch for Census unit {census_id}: {row.get('entity_name')!r} != {entity_name!r}")
        target_host = urlsplit(target if "://" in target else f"//{target}").hostname or ""
        verified_host = urlsplit(county["site"]).hostname if county else ""
        same_host = target_host.removeprefix("www.").lower() == (verified_host or "").removeprefix("www.").lower()
        if county and (state_portal or not same_host):
            target_classification = "state_county_profile_not_county_homepage" if state_portal else "secondary_directory_target_differs_from_verified_first_party_site"
            target_status = "verified_first_party_site; directory_target_not_current_county_homepage"
            note = county["note"] + f" Secondary directory target retained as displayed ({target}); it is not treated as the current first-party county homepage."
        elif county:
            target_classification = "directory_target_matches_independently_verified_county_site"
            target_status = "verified_first_party_county_site"
            note = county["note"]
        else:
            target_classification = "state_county_profile_not_county_homepage" if state_portal else "unverified_county_site_target"
            target_status = "unverified_directory_lead"
            note = "Target is transcribed from a secondary Georgia Public Affairs county website directory. It was not visited or verified as a current county-controlled homepage; check official county pages, robots rules, terms, employer identity, and careers route before any crawl."
        crosswalk_rows.append({
            "census_unit_id": census_id,
            "entity_name_as_listed": row["entity_name"],
            "state": "GA",
            "census_homepage_candidate_from_census": row.get("official_homepage_candidate", ""),
            "current_queue_homepage_candidate": queue_row.get("official_homepage_candidate", ""),
            "secondary_directory_url": directory_url,
            "directory_target_as_displayed": target,
            "target_classification": target_classification,
            "first_party_site_url": county["site"] if county else "",
            "first_party_verification_status": target_status,
            "robots_status": county["robots_status"] if county else "not_checked",
            "terms_status": "not_reviewed",
            "job_source_status": "separate_source_lead_recorded" if census_id in {"161728", "161734", "161787", "124423", "161794", "161782", "161796", "161770", "194946", "161736", "161746", "124422", "161768", "161781", "161783", "207694", "161772", "207699"} else "not_reviewed",
            "reviewed_on": "2026-11-05",
            "evidence_note": note,
        })
    expected_ids = set(DIRECTORY_TARGETS) | set(first_party)
    if {row["census_unit_id"] for row in crosswalk_rows} != expected_ids or len(crosswalk_rows) != 25:
        raise RuntimeError("Georgia directory crosswalk must contain exactly the 25 selected original no-candidate county records")
    crosswalk_rows.sort(key=lambda row: int(row["census_unit_id"]))
    write_csv(CROSSWALK, crosswalk_fields, crosswalk_rows)

    source_fields, source_rows = read_csv(SOURCE_REGISTRY)
    source_map = {row.get("source_id", ""): row for row in source_rows}
    source_map[DIRECTORY_SOURCE["source_id"]] = {field: DIRECTORY_SOURCE.get(field, "") for field in source_fields}
    test_fields, test_rows = read_csv(TEST_LEDGER)
    test_map = {row.get("test_id", ""): row for row in test_rows}
    for config in SOURCES:
        source = {field: "" for field in source_fields}
        source.update({
            "source_id": config["source_id"],
            "scope": config["scope"],
            "source_type": config["source_type"],
            "official_source_url": config["official_source_url"],
            "source_vintage": "Reviewed 2026-11-05; no page/feed fetch",
            "source_key_or_identifier": "one source page; no stable job/feed key observed",
            "coverage_and_use": config["coverage"],
            "official_employer": config["official_employer"],
            "official_career_url": config["official_source_url"],
            "final_url": "",
            "vendor_or_tenant": config["vendor"],
            "fetch_status": config["fetch"],
            "parse_status": "search/open discovery evidence only; no structured data parsed",
            "payload_evidence_status": "no_machine_readable_job_payload_observed",
            "crawl_rules_status": config["crawl"],
            "schedule_viability_status": "not_assessed_no_feed_test",
            "board_verification_status": "discovery_only_terms_unreviewed_and_permission_unresolved",
            "provenance_or_caveat": "Robots snapshots are retained under data/public-sector/source-snapshots. Search/open was used to review indexed official-page content; this sync script made no network requests and no job rows were retained.",
        })
        source_map[config["source_id"]] = source
        test = {field: "" for field in test_fields}
        test.update({
            "test_id": config["test_id"],
            "test_date": "2026-11-05",
            "source_id": config["source_id"],
            "official_employer": config["official_employer"],
            "official_career_url": config["official_source_url"],
            "board_source_or_api_url": config["official_source_url"],
            "final_url": "",
            "vendor": config["vendor"],
            "tenant": "",
            "fetch_method": config.get("method", "No page/PDF/feed request; robots.txt only was fetched; indexed official-page content reviewed via search/open"),
            "fetch_result": config["fetch"],
            "parse_result": config["coverage"],
            "job_payload_evidence": "No structured job payload observed; no job records retained",
            "crawl_rules_and_terms_review": config["crawl"],
            "schedule_viability": "not_assessed_no_feed_test",
            "board_verification_status": "discovery_only_terms_unreviewed_permission_unresolved",
            "limits_or_next_action": "Review publisher terms and verify hiring parentage and posting freshness before any job-page or feed test. Do not treat this single posting or court hiring page as a countywide job feed.",
        })
        test_map[config["test_id"]] = test

    write_csv(SOURCE_REGISTRY, source_fields, list(source_map.values()))
    write_csv(TEST_LEDGER, test_fields, list(test_map.values()))
    print(f"georgia_county_sites_upserted={len(COUNTIES)}")
    print(f"georgia_discovery_directory_upserted=1")
    print(f"georgia_job_source_leads_upserted={len(SOURCES)}")
    print(f"site_verification_rows={len(site_map)} source_registry_rows={len(source_map)} source_review_ledger_rows={len(test_map)}")
    print(f"georgia_county_directory_crosswalk_rows={len(crosswalk_rows)}; original_no_candidate_leads_mapped={len(DIRECTORY_TARGETS)}; remaining_unverified_county_sites={sum(row['first_party_verification_status'] == 'unverified_directory_lead' for row in crosswalk_rows)}")


if __name__ == "__main__":
    main()
