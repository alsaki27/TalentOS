"""Restore Hemphill's untouched Census queue candidate after correcting the N-cohort ID."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
DATA=ROOT/'data/public-sector'
CENSUS_ID='135048'
WRONG_VERIFICATION_ID='TX-COUNTY-NCOHORT-135048'

def read(path):
    with path.open(encoding='utf-8-sig',newline='') as f:
        r=csv.DictReader(f); return list(r.fieldnames or []),list(r)
def write(path,fields,rows):
    tmp=path.with_suffix(path.suffix+'.tmp')
    with tmp.open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.DictWriter(f,fieldnames=fields,lineterminator='\n'); w.writeheader(); w.writerows(rows)
    tmp.replace(path)

def main():
    _,seed=read(DATA/'public_employer_inventory_seed_2026.csv')
    source=next(r for r in seed if r['census_unit_id']==CENSUS_ID)
    path=DATA/'public_employer_discovery_queue_2026.csv'; fields,rows=read(path)
    matches=[r for r in rows if r['census_unit_id'].strip()==CENSUS_ID]
    if len(matches)!=1 or matches[0]['entity_name_as_listed']!='COUNTY OF HEMPHILL':
        raise ValueError('Hemphill Census row identity does not match expected seed')
    q=matches[0]
    q.update({
        'official_homepage_candidate':source['official_homepage_candidate'],
        'homepage_candidate_status':'candidate_unverified',
        'employer_status':'source_record_employer_unverified',
        'hiring_authority_status':'unresolved',
        'official_careers_url':'',
        'career_url_status':'not_discovered',
        'board_vendor':'','board_tenant':'','board_status':'not_reviewed',
        'crawl_rules_status':'not_reviewed','terms_status':'not_reviewed',
        'fetch_status':'not_attempted','payload_evidence_status':'not_observed',
        'schedule_viability_status':'not_assessed',
        'discovery_note':'Census Government Units Listing record is an entity lead, not proof of a hiring employer or board. Homepage values are unverified candidates. Confirm current legal entity, parentage, hiring authority, official careers URL, robots rules, terms, and API/feed permission before any job-source test.',
    })
    write(path,fields,rows)

    path=DATA/'public_employer_site_verification_ledger.csv'; fields,rows=read(path)
    rows=[r for r in rows if r['verification_id']!=WRONG_VERIFICATION_ID]
    write(path,fields,rows)
    print('Restored Hemphill County Census candidate and removed the miskeyed site-ledger row.')

if __name__=='__main__': main()
