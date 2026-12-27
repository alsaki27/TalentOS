import unittest
from scripts.job_pool import match

from scripts.job_pool.match import Profile, evaluate, location_fit, phrase_pattern, required_years, run
from scripts.job_pool.pool import to_pool_row


def posting(**over):
    return {"posting_id": "p1", "company_id": "c1", "title": "Staff Accountant", "country": "US",
            "city": "Tampa", "region": "FL", "location_text": "", "remote": False, "posted_at": "",
            "apply_url": "https://example.com/1", "description": "Month-end close and reconciliation.", **over}


ACCOUNTING = Profile(id="a", titles=["staff accountant"], skills=["reconciliation", "gaap", "excel"],
                     max_years=5, places=[{"region": "FL", "city": "Tampa"}])


class MatchTests(unittest.TestCase):
    def test_single_words_in_the_text_never_drop_a_job(self):
        text = "Reconciliation for our sales, marketing, retail and warehouse customer service teams."
        self.assertEqual(evaluate(ACCOUNTING, posting(description=text))[0], "match")

    def test_whole_words_only(self):
        self.assertIsNone(phrase_pattern(["row"]).search("growing team"))
        self.assertIsNotNone(phrase_pattern(["full stack"]).search("Full-Stack Developer"))
        self.assertIsNone(phrase_pattern(["java"]).search("javascript"))

    def test_lowest_stated_years_counts(self):
        self.assertEqual(required_years("2+ years of experience required; 8 years experience preferred."), (2, 2))
        self.assertEqual(required_years("3-5 years of accounting experience"), (3, 3))
        self.assertEqual(required_years("Experience: five yrs."), (5, 5))
        self.assertIsNone(required_years("25 years of combined industry experience."))

    def test_mixed_year_requirements_go_to_review(self):
        text = "1 year of experience with NetSuite. 8+ years of experience required. Reconciliation."
        self.assertEqual(evaluate(ACCOUNTING, posting(description=text))[0], "review")

    def test_senior_titles_and_other_towns(self):
        self.assertEqual(evaluate(ACCOUNTING, posting(title="Senior Staff Accountant")), ("no", "senior title"))
        self.assertEqual(evaluate(ACCOUNTING, posting(city="Clearwater"))[0], "review")

    def test_too_much_experience_is_rejected(self):
        verdict = evaluate(ACCOUNTING, posting(description="Requires 7+ years of experience."))
        self.assertEqual(verdict, ("no", "experience"))

    def test_location(self):
        self.assertEqual(location_fit(ACCOUNTING, posting()), "yes")
        self.assertEqual(location_fit(ACCOUNTING, posting(city="Austin", region="TX")), "no")
        self.assertEqual(location_fit(ACCOUNTING, posting(city="", region="")), "unknown")
        self.assertEqual(location_fit(ACCOUNTING, posting(region="Florida")), "yes")
        self.assertEqual(location_fit(ACCOUNTING, posting(country="CA", remote=True)), "no")
        self.assertEqual(location_fit(ACCOUNTING, posting(city="", region="TX", remote=True)), "yes")

    def test_unsure_goes_to_review_not_away(self):
        self.assertEqual(evaluate(ACCOUNTING, posting(description=""))[0], "review")
        skills_only = posting(title="Finance Associate", description="Reconciliation, GAAP and Excel.")
        self.assertEqual(evaluate(ACCOUNTING, skills_only)[0], "review")

    def test_run_counts_rejections_and_skips_excluded_companies(self):
        rows = [posting(), posting(posting_id="p2", city="Austin", region="TX"),
                posting(posting_id="p3", company_id="big")]
        matches, summary = run(rows, [ACCOUNTING], excluded_companies={"big"})
        self.assertEqual([m["posting_id"] for m in matches], ["p1"])
        self.assertEqual(summary["profiles"]["a"]["rejected"]["location"], 1)
        self.assertEqual(summary["rejected_samples"]["a: location"][0]["posting_id"], "p2")


class PoolTests(unittest.TestCase):
    def test_keeps_location_and_description_and_canada(self):
        row = to_pool_row({"posting_id": "x", "title": "GIS Analyst", "country": "Canada", "is_remote": None,
                           "normalized_payload": '{"location": {"city": "Montreal", "state": "QC"},'
                                                 ' "description_html": "<p>Maps &amp; data</p>"}'})
        self.assertEqual((row["country"], row["city"], row["region"]), ("CA", "Montreal", "QC"))
        self.assertIn("Maps & data", row["description"])

    def test_location_fields_beat_the_country_column(self):
        row = to_pool_row({"posting_id": "t", "country": "United States",
                           "normalized_payload": '{"location": {"city": "Toronto", "state": "ON"}}'})
        self.assertEqual(row["country"], "CA")
        self.assertIsNone(to_pool_row({"posting_id": "g", "country": "United States",
                                       "normalized_payload": '{"location": {"country": "Germany"}}'}))

    def test_drops_other_countries_but_keeps_unknown(self):
        self.assertIsNone(to_pool_row({"posting_id": "x", "country": "France"}))
        self.assertEqual(to_pool_row({"posting_id": "y", "country": None})["country"], "")

class CitizenWordingTest(unittest.TestCase):
    def test_residents_are_not_shut_out(self):
        for text in ("Must be a U.S. citizen or permanent resident.", "US citizenship or green card required",
                     "No security clearance required."):
            self.assertIsNone(match._CITIZEN.search(text), text)
        for text in ("Must be a US citizen.", "U.S. citizenship is required", "Active security clearance"):
            self.assertIsNotNone(match._CITIZEN.search(text), text)


if __name__ == "__main__":
    unittest.main()
