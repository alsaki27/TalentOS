import time
import unittest
from datetime import datetime, timezone
from unittest import mock

from . import boards, inflow

NOW = datetime(2026, 12, 27, tzinfo=timezone.utc)


def posting(n, company="Acme", title="Accountant", **extra):
    return {"posting_id": f"p{n}", "company_id": str(n), "company": company, "title": title, "region": "TX",
            "city": "Austin", "country": "US", "remote": False, "posted_at": "2026-12-26T00:00:00Z",
            "apply_url": f"https://example.com/{n}", "description": "text", **extra}


def matched(n, field="accounting", verdict="match", reason="title 'Accountant'"):
    return {"posting_id": f"p{n}", "profile_id": field, "verdict": verdict, "reason": reason}


def chosen(postings, matches, seen=(), applied=None, blocked=(), limit=10):
    by_id = {p["posting_id"]: p for p in postings}
    result = inflow.select(matches, by_id, set(seen), applied or {}, set(blocked), limit, NOW)
    return [p["posting_id"] for p, _ in result]


class SelectTest(unittest.TestCase):
    def test_skips_sent_blocked_old_smartrecruiters_and_skills_only(self):
        rows = [posting(1), posting(2, "B"), posting(3, "C", posted_at="2026-10-01"),
                posting(4, "D", apply_url="https://jobs.smartrecruiters.com/x/1"), posting(5, "E"),
                posting(6, "F")]
        matches = [matched(n) for n in (1, 2, 3, 4, 6)] + [matched(5, reason="skills only; skills: excel")]
        self.assertEqual(chosen(rows, matches, seen={"p1"}, blocked={"2"}), ["p6"])

    def test_never_sends_an_employer_ruled_too_big_whatever_size_it_claims(self):
        self.assertEqual(chosen([posting(1, "SpaceX"), posting(2, "B")], [matched(1), matched(2)]), ["p2"])
        companies = [{"name": "SpaceX", "ats": "greenhouse", "slug": "spacex", "size": "1001-5000"}]
        self.assertEqual(inflow.pick_boards(companies, {"spacex": 3}), [])

    def test_one_of_each_title_and_a_cap_per_employer(self):
        rows = [posting(n, title=f"Accountant {n}") for n in range(1, 9)] + [posting(9, title="Accountant 1")]
        self.assertEqual(len(chosen(rows, [matched(n) for n in range(1, 10)])), inflow.PER_COMPANY)

    def test_fields_take_turns_and_applied_employers_come_first(self):
        rows = [posting(1, "A"), posting(2, "B"), posting(3, "C", title="Drafter")]
        matches = [matched(1), matched(2), matched(3, "drafting", "review", "title 'Drafter' (no description)")]
        self.assertEqual(chosen(rows, matches, applied={"b": 4}, limit=2), ["p2", "p3"])


class BoardsTest(unittest.TestCase):
    def test_company_names_meet_across_suffixes(self):
        self.assertEqual(inflow.company_key("Acme, Inc."), inflow.company_key("ACME LLC"))

    def test_boards_skip_very_large_and_unknown_systems(self):
        companies = [{"name": "Acme", "ats": "lever", "slug": "acme", "size": "51-200"},
                     {"name": "Big", "ats": "greenhouse", "slug": "big", "size": "10001+"},
                     {"name": "Pay", "ats": "paylocity", "slug": "pay", "size": "51-200"}]
        picked = inflow.pick_boards(companies, {"acme": 2, "big": 9, "pay": 1})
        self.assertEqual([b["slug"] for b in picked], ["acme"])

    def test_places(self):
        self.assertEqual(boards.place("Austin, TX")["region"], "TX")
        self.assertEqual(boards.place("Toronto, ON")["country"], "CA")
        self.assertIsNone(boards.place("London, England", "United Kingdom"))
        self.assertTrue(boards.place("Remote - US")["remote"])

    def test_the_us_label_alone_does_not_beat_a_foreign_city(self):
        self.assertIsNone(boards.place("Hyderabad Office", "United States"))
        self.assertIsNone(boards.place("Bengaluru", "United States", "Karnataka"))
        self.assertEqual(boards.place("London, KY", "United States")["country"], "US")
        self.assertEqual(boards.place("Panama City", "United States")["country"], "US")

    def test_greenhouse_keeps_only_wanted_titles(self):
        data = {"jobs": [{"id": 1, "title": "Accountant", "location": {"name": "Austin, TX"},
                          "content": "&lt;p&gt;GAAP&lt;/p&gt;", "absolute_url": "u"},
                         {"id": 2, "title": "Chef", "location": {"name": "Austin, TX"}}]}
        with mock.patch.object(boards, "request_json", return_value=data):
            rows = boards.greenhouse({"ats": "greenhouse", "slug": "a", "name": "A"}, lambda t: t == "Accountant")
        self.assertEqual([(r["posting_id"], r["description"]) for r in rows], [("greenhouse:a/1", "GAAP")])

    def test_workday_reads_the_detail_of_wanted_titles(self):
        def fake(method, url, **kwargs):
            if method == "POST":
                return {"total": 1, "jobPostings": [{"title": "Drafter", "externalPath": "/job/x/Drafter_R1",
                                                     "postedOn": "Posted Today"}]}
            return {"jobPostingInfo": {"location": "Tampa, FL", "jobDescription": "<b>AutoCAD</b>",
                                       "startDate": "2026-12-26", "country": {"descriptor": "United States of America"}}}
        with mock.patch.object(boards, "request_json", side_effect=fake):
            rows = boards.workday({"ats": "workday", "slug": "t.wd1/careers", "name": "T"}, lambda t: True)
        self.assertEqual((rows[0]["city"], rows[0]["description"], rows[0]["apply_url"]),
                         ("Tampa", "AutoCAD", "https://t.wd1.myworkdayjobs.com/careers/job/x/Drafter_R1"))

    def test_workday_skips_old_and_already_sent_postings_without_a_request(self):
        listing = {"total": 2, "jobPostings": [
            {"title": "Drafter", "externalPath": "/job/x/Old_R1", "postedOn": "Posted 20 Days Ago"},
            {"title": "Drafter", "externalPath": "/job/x/Sent_R2", "postedOn": "Posted Today"}]}
        with mock.patch.object(boards, "request_json", return_value=listing) as request:
            rows = boards.workday({"ats": "workday", "slug": "t.wd1/c", "name": "T"}, lambda t: True,
                                  seen=frozenset({"workday:t.wd1/c/sent_r2"}))
        self.assertEqual((rows, request.call_count), ([], 1))

    def test_a_rate_limited_workday_request_is_tried_again(self):
        limited = mock.Mock(status_code=429, headers={"Retry-After": "0"})
        ok = mock.Mock(status_code=200, headers={})
        ok.json.return_value = {"total": 0}
        with mock.patch.object(boards.requests, "request", side_effect=[limited, ok]) as request, \
                mock.patch.object(boards, "WORKDAY_GAP_SECONDS", 0):
            self.assertEqual(boards.request_json("GET", "https://t.wd1.myworkdayjobs.com/x"), {"total": 0})
        self.assertEqual(request.call_count, 2)

    def test_slow_workday_boards_do_not_hold_up_the_others(self):
        order = []

        def slow(board, wanted, seen=frozenset()):
            time.sleep(0.05)
            order.append("workday")
            return []

        def quick(board, wanted):
            order.append("lever")
            return []

        chosen_boards = [{"ats": "workday", "slug": str(n), "name": f"W{n}"} for n in range(10)]
        chosen_boards.append({"ats": "lever", "slug": "l", "name": "L"})
        with mock.patch.dict(boards.FETCHERS, {"workday": slow, "lever": quick}):
            _, read, _ = inflow.read_boards(chosen_boards, [])
        self.assertEqual((order[0], len(read)), ("lever", 11))

    def test_only_fields_being_placed_unless_unknown(self):
        profiles = [mock.Mock(id="accounting"), mock.Mock(id="civil")]
        active = {"fields": [{"field": "civil"}]}
        self.assertEqual([p.id for p in inflow.placed_fields(profiles, active)], ["civil"])
        self.assertEqual(inflow.placed_fields(profiles, {"fields": []}), profiles)


if __name__ == "__main__":
    unittest.main()
