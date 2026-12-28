"""Offline checks of the board parsers, on cut-down copies of each page layout.
Run: python3 -m unittest scripts/test_public_sector_ingest.py
"""

import json
import os
import sys
import argparse
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import public_sector_ingest as ingest  # noqa: E402


class Page:
    def __init__(self, text):
        self.text = text


def pages(*texts):
    return mock.patch.object(ingest, "fetch", side_effect=[Page(t) for t in texts])


def successfactors_row(ident, total):
    return (f'<tr class="data-row"><td><a href="/job/CLERK/{ident}/" class="jobTitle-link">Clerk</a>'
            '<span class="jobLocation">\n TALLAHASSEE, FL, US </span></td></tr>'
            f'<span class="paginationLabel">Results <b>1</b> of <b>{total}</b></span>')


class ParserTests(unittest.TestCase):
    def test_successfactors_reads_every_page(self):
        with pages(successfactors_row(1, 2), successfactors_row(2, 2)):
            stubs = list(ingest.successfactors_list({"base": "https://x.test"}))
        self.assertEqual([s["id"] for s in stubs], ["1", "2"])
        self.assertEqual(stubs[0]["location"], "TALLAHASSEE, FL, US")

    def test_a_list_that_stops_early_fails(self):
        with pages(successfactors_row(1, 500), "<p>try later</p>"):
            with self.assertRaises(ingest.FetchError):
                list(ingest.successfactors_list({"base": "https://x.test"}))

    def test_successfactors_description_keeps_nested_spans(self):
        html = ('<span class="jobdescription"><span>Posting Closing Date: 04/30/2027</span> <span>Must be a U.S. citizen.</span></span>'
                '<span>footer</span>')
        with pages(html):
            full = ingest.successfactors_detail({}, {"url": "https://x.test/job/1/"})
        self.assertIn("citizen", full["description"])
        self.assertNotIn("footer", full["description"])
        self.assertEqual(full["closing_date"], "2027-04-30")

    def test_jobaps_skips_commented_rows(self):
        row = '<tr><td><a href="https://x.test/CT/bulpreview.asp?b=&amp;R1={0}&amp;R2=B&amp;R3=1" class="JobTitle">Aide</a></td></tr>'
        with pages(row.format("A") + "<!--" + row.format("OLD") + "-->"):
            stubs = list(ingest.jobaps_list({"base": "https://x.test/CT/"}))
        self.assertEqual([s["id"] for s in stubs], ["A-B-1"])

    def test_county_pdfs_leave_out_descriptions_and_forms(self):
        html = ('Job Postings</p><a href="/o/1/GIS%20Intern%2012.21.2026.pdf">GIS Intern 12.21.2026.pdf</a>'
                '<a href="/o/1/Employment%20Application.pdf">Apply</a>'
                'Job Descriptions</p><a href="/o/2/Cook.pdf">Cook</a>')
        source = {"base": "https://x.test/page", "section": "Job Postings", "county": "Some County"}
        with pages(html):
            stubs = list(ingest.county_pdf_list(source))
        self.assertEqual([s["title"] for s in stubs], ["GIS Intern"])

    def test_an_empty_first_page_is_asked_for_again(self):
        row = '<a id="link_job_title_1" href="https://x.test/jobs/1">Aide</a>'
        with pages("<p>busy</p>", row, "<p></p>", "<p></p>", "<p></p>", "<p></p>"), mock.patch.object(ingest.time, "sleep"):
            got = list(ingest.pageup_list({"base": "https://x.test"}))
        self.assertEqual(len(got), 1)

    def test_successfactors_reads_tiles(self):
        html = ('<span id="tile-search-results-label">Showing 1 to 1 of 1 Jobs</span><ul>'
                '<li class="job-tile job-id-7"><a class="jobTitle-link x" href="/job/Dixon-Clerk/7/"> Clerk </a>'
                '<div id="job-7-desktop-section-location-value">Dixon, IL, US </div></li></ul>')
        with pages(html):
            stubs = list(ingest.successfactors_list({"base": "https://x.test"}))
        self.assertEqual([(s["id"], s["title"], s["location"]) for s in stubs], [("7", "Clerk", "Dixon, IL, US")])

    def test_workday_urls(self):
        source = {"base": "https://nc.wd108.myworkdayjobs.com/NC_Careers"}
        self.assertEqual(ingest.workday_urls(source),
                         ("https://nc.wd108.myworkdayjobs.com",
                          "https://nc.wd108.myworkdayjobs.com/wday/cxs/nc/NC_Careers"))

    def test_county_titles_and_uploads(self):
        self.assertEqual(ingest.county_pdf_title("Click Here", "Engineering Tech Job Description 2025-10-01.pdf"), "Engineering Tech")
        self.assertEqual(ingest.county_pdf_title("description of IT position", "10132026 IT Technician Position.pdf"), "IT Technician")
        self.assertEqual(ingest.county_pdf_title("Job Description - Veterans Specialist", "v.pdf"), "Veterans Specialist")
        html = ('<a href="https://newtools.cira.state.tx.us/upload/1/Job%20Description%20Clerk.pdf">Clerk</a>'
                '<a href="https://elsewhere.test/Aide.pdf">Aide</a>')
        source = {"base": "https://x.test/page", "county": "Some County", "posts_descriptions": True}
        with pages(html):
            self.assertEqual([s["title"] for s in ingest.county_pdf_list(source)], ["Clerk"])

    def test_payload(self):
        source = {"id": "fl", "employer": "State of Florida", "state": "FL"}
        stub = {"id": "1", "title": "Clerk", "url": "https://x.test/job/1/", "location": "TALLAHASSEE, FL, US, 32399",
                "description": "Files papers. Applicants must be U.S. citizens."}
        payload = ingest.build_payload(source, stub)
        self.assertEqual(payload["location"], "TALLAHASSEE, FL, USA")
        self.assertEqual(payload["raw"]["source"], "publicsector-fl")
        self.assertEqual(payload["raw"]["eligibility_text"], ["Applicants must be U.S. citizens."])

    def test_field_matching(self):
        profiles = ingest.load_profiles(ingest.Path(ingest.FIELDS_FILE))
        self.assertEqual(ingest.title_field(profiles, "Civil Engineer"), ("civil", False))
        self.assertIsNone(ingest.title_field(profiles, "Civil Engineer Intern"))
        stub = {"title": "Civil Engineer", "description": "Design stormwater systems in AutoCAD.", "state": "VA"}
        active = {"fields": [{"field": "civil", "places": [{"state": "VA", "citizen": False, "clearance": False}]}]}
        self.assertEqual(ingest.field_match(profiles, stub, active)[0], "civil")
        self.assertIsNone(ingest.field_match(profiles, {**stub, "state": "FL"}, active))
        self.assertIsNone(ingest.field_match(profiles, {**stub, "description": "Requires 10 years of experience."}, active))

    def test_ruled_out(self):
        for text in ("U.S. citizenship is required.", "Applicants must be a U.S. citizen.",
                     "Must be a U.S. Citizen or National.", "Requires an active Secret clearance.",
                     "Must be able to obtain a security clearance.", "TS/SCI required; PMP preferred."):
            self.assertTrue(ingest.ruled_out(text), text)
        for text in ("Must be a U.S. citizen or permanent resident.", "Must be a U.S. citizen or legally authorized to work.",
                     "We hire only U.S. citizens and lawfully authorized alien workers.",
                     "U.S. citizenship is not required.", "No security clearance is needed.",
                     "A security clearance is preferred.", "You must currently reside in New York.",
                     "Vertical clearance surveys of bridges."):
            self.assertFalse(ingest.ruled_out(text), text)

    def test_sends_while_reading_and_stops_on_time(self):
        source = {"id": "x", "kind": "fake", "employer": "State of X", "state": "VA"}
        stubs = [{"id": str(n), "title": "Civil Engineer", "url": "https://x.test", "description": "d"} for n in range(30)]
        args = argparse.Namespace(match="titles", limit=0, role_group="all")
        sizes = []
        with mock.patch.dict(ingest.KINDS, {"fake": (None, None)}), \
                mock.patch.object(ingest, "fetch_effective_keywords", return_value=[]), \
                mock.patch.object(ingest, "fetch_seen_external_ids", return_value=set()), \
                mock.patch.object(ingest, "candidates", return_value=(30, stubs, None)):
            ingest.collect([source], args, "", "", {}, send=lambda sid, batch: sizes.append(len(batch)))
            self.assertEqual(sizes, [25, 5])
            jobs, _ = ingest.collect([source], args, "", "", {}, stop_at=0)
            self.assertFalse(jobs)

    def test_a_broken_list_keeps_what_was_read(self):
        def stubs():
            yield 1
            raise ingest.FetchError("stopped")
        got = list(ingest.until_it_fails(stubs()))
        self.assertEqual(got[0], 1)
        self.assertIsInstance(got[1], ingest.FetchError)

    def test_a_slow_list_is_cut_off_but_kept(self):
        got = list(ingest.until_it_fails(ingest.within(iter([1, 2, 3]), 0)))
        self.assertEqual(got[0], 1)
        self.assertIsInstance(got[1], ingest.ListTimeUp)

    def test_take_turns(self):
        self.assertEqual(ingest.take_turns([[1, 2, 3], [4], []]), [1, 4, 2, 3])

    def test_every_source_has_a_parser_and_a_safe_name(self):
        with open(ingest.SOURCES_FILE, encoding="utf-8") as handle:
            sources = json.load(handle)["sources"]
        for source in sources:
            self.assertIn(source["kind"], ingest.KINDS)
            self.assertRegex(source["id"], r"^[a-z0-9-]+$")  # the seen-ids route accepts only these


if __name__ == "__main__":
    unittest.main()
