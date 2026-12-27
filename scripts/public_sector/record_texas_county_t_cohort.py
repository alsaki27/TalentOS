"""Verify that the previously recorded Texas T-cohort rows remain consistent."""
import csv
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
DATA=ROOT/'data/public-sector'
EXPECTED={
 '175905':('COUNTY OF JONES','https://www.co.jones.tx.us/page/jones.Jobs.Openings','tx_jones_county_career_discovery','PSJ-0309'),
 '175906':('COUNTY OF KARNES','https://www.co.karnes.tx.us/page/karnes.Jobs.Openings','tx_karnes_county_career_discovery','PSJ-0310'),
 '113502':('COUNTY OF KAUFMAN','https://www.kaufmancounty.net/jobs.aspx','tx_kaufman_county_career_discovery','PSJ-0311'),
 '175907':('COUNTY OF KENDALL','https://www.kendallcountytx.gov/143/Apply-For','tx_kendall_county_career_discovery','PSJ-0312'),
}
def rows(name):
 with (DATA/name).open(encoding='utf-8-sig',newline='') as f: return list(csv.DictReader(f))
queue=rows('public_employer_discovery_queue_2026.csv')
site=rows('public_employer_site_verification_ledger.csv')
sources=rows('public_sector_source_registry.csv')
tests=rows('public_sector_board_test_ledger.csv')
errors=[]
for cid,(name,career,source_id,test_id) in EXPECTED.items():
 q=[r for r in queue if r['census_unit_id'].strip()==cid]
 s=[r for r in site if r['census_unit_id'].strip()==cid and r['verification_id']==f'TX-COUNTY-TCOHORT-{cid}']
 src=[r for r in sources if r['source_id']==source_id]
 tst=[r for r in tests if r['test_id']==test_id]
 if len(q)!=1 or q[0]['entity_name_as_listed']!=name or q[0]['official_careers_url']!=career: errors.append(f'queue:{cid}')
 if len(s)!=1 or s[0]['official_careers_url']!=career: errors.append(f'site:{cid}')
 if len(src)!=1 or src[0]['official_career_url']!=career: errors.append(f'source:{source_id}')
 if len(tst)!=1 or tst[0]['official_career_url']!=career: errors.append(f'test:{test_id}')
if errors: raise SystemExit('T-cohort consistency check failed: '+', '.join(errors))
print('T-cohort rows verified in queue, site, source, and board-test ledgers.')
