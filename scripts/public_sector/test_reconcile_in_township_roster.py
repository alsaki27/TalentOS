import unittest

from reconcile_in_township_roster import reconcile


def roster_row(roster_id: str, county: str, name: str) -> dict[str, str]:
    return {
        "roster_id": roster_id,
        "county_code": "01",
        "county_name": county,
        "township_code": roster_id[-4:],
        "township_name": name,
    }


def census_row(unit_id: str, county: str, name: str, active: str = "Y") -> dict[str, str]:
    return {
        "census_unit_id": unit_id,
        "census_name": name,
        "county_name": county,
        "county_fips": "001",
        "jurisdiction_type": "township",
        "active_in_source": active,
    }


class ReconcileTests(unittest.TestCase):
    def test_county_and_name_match_and_inactive_row_is_retained(self) -> None:
        records, summary = reconcile(
            [roster_row("01-0001", "Adams", "FRENCH")],
            [census_row("101", "ADAMS COUNTY", "TOWNSHIP OF FRENCH", "N")],
        )
        self.assertEqual(len(records), 1)
        self.assertEqual(records[0]["match_status"], "matched_name_and_county")
        self.assertEqual(records[0]["census_active_in_source"], "N")
        self.assertEqual(summary["census_inactive_or_unstated_rows"], 1)

    def test_civil_township_name_variant_matches(self) -> None:
        records, _ = reconcile(
            [roster_row("01-0001", "LaPorte", "CASS")],
            [census_row("102", "LAPORTE", "CIVIL TOWNSHIP OF CASS")],
        )
        self.assertEqual(records[0]["match_status"], "matched_name_and_county")
        self.assertEqual(records[0]["state_roster_id"], "01-0001")

    def test_duplicate_keys_are_ambiguous(self) -> None:
        records, summary = reconcile(
            [
                roster_row("01-0001", "Adams", "FRENCH"),
                roster_row("01-0002", "Adams", "FRENCH"),
            ],
            [census_row("103", "Adams", "TOWNSHIP OF FRENCH")],
        )
        self.assertEqual(records[0]["match_status"], "ambiguous_duplicate_key")
        self.assertEqual(summary["status_counts"]["ambiguous_duplicate_key"], 3)

    def test_unmatched_census_and_roster_rows_are_both_preserved(self) -> None:
        records, _ = reconcile(
            [roster_row("01-0001", "Wayne", "GREENE")],
            [census_row("104", "Wayne", "TOWNSHIP OF GREEN")],
        )
        self.assertEqual(len(records), 2)
        self.assertEqual(records[0]["match_status"], "unmatched_possible_name_variant")
        self.assertEqual(records[0]["candidate_state_names"], "GREENE")
        self.assertEqual(records[1]["record_kind"], "state_roster_record")
        self.assertEqual(records[1]["match_status"], "state_roster_only")


if __name__ == "__main__":
    unittest.main()
