"""Imports the Kraków shopping guide (research HTML) into the app's shopping-centre directories.

  python content/tools/shops.py GUIDE.html [--dry-run]

Reads the guide's embedded CENTER_LIST, writes app/data/shops/<place id>.json per centre (format krakow-shops/1,
content/SCHEMA.md → Shopping directories) and sets `shops` (the store count) on the centre's place. Add the centres'
places first (places.py upsert). Every run checks that no field of the guide is lost and that the promotion end
dates read from the headlines are right; nothing is written unless all of it passes.
"""

import argparse
import html
import json
import re
import sys

from places import ROOT, SHOPS, SHOPS_FORMAT, check_shops, clean, dataset_path, load_json, slugify, write_json_atomic

# Guide centre key -> place id in app/data/places.json
CENTRES = {'bonarka': 'bonarka-city-center', 'dok': 'designer-outlet-krakow', 'gk': 'galeria-krakowska',
           'gkz': 'galeria-kazimierz', 'ser': 'centrum-serenada', 'fac': 'factory-krakow'}

# Guide store field -> app field
FIELDS = {'n': 'name', 'c': 'category', 's': 'sub', 'd': 'desc', 'f': 'levels', 'u': 'unit', 'ut': 'unitText',
          'b': 'pages', 'w': 'website', 't': 'taxFree', 'pt': 'taxFreeSome', 'td': 'taxFreeText', 'dl': 'deal',
          'dh': 'dealHeadline', 'ds': 'dealScope', 'p': 'promo', 'k': 'conditions', 'src': 'sources', 'st': 'status',
          'vd': 'checked', 'ob': 'outlet'}

ANCHOR = re.compile(r'<a href="([^"]+)"[^>]*>(.*?)</a>')
YEAR_MONTH = {'Dec': '2026-12', 'Jan': '2027-01', 'Feb': '2027-02'}  # the guide covers Dec 2026 – Feb 2027
DATE = re.compile(r'(?:\b(until|to)\s+)?\b(\d{1,2})(?:\s*[–-]\s*(\d{1,2}))?\s+(Dec|Jan|Feb)\b')
DATE_ONLY = re.compile(r'(?:(?:until|to)\s+)?\d{1,2}(?:\s*[–-]\s*\d{1,2})?\s+(?:Dec|Jan|Feb)(?:\s+only)?')


def deal_end(headline):
    """The earliest end date in a promotion headline ("· until 17 Dec", "15–18 Dec", "(16 Dec)", "15 Dec only"):
    ends = that day; endsOnly = a single-day offer; endsPart = other offers in the headline run longer or are undated."""
    found = []
    for until, day, last, month in DATE.findall(headline):
        found.append((f'{YEAR_MONTH[month]}-{int(last or day):02d}', not until and not last))
    if not found:
        return {}
    ends, single = min(found)
    segments = [s.strip() for s in headline.split(' · ')]
    whole = any(DATE_ONLY.fullmatch(s) for s in segments)  # a segment that is only a date covers the whole headline
    undated = any(not DATE.search(s) for s in segments)
    part = len({d for d, _ in found}) > 1 or (not whole and undated)
    return {'ends': ends, 'endsOnly': single or None, 'endsPart': part or None}


def self_check():
    cases = {
        '-30% on the second item onward · until 17 Dec': {'ends': '2026-12-17'},
        'Discounted tickets on Wednesday (16 Dec)': {'ends': '2026-12-16', 'endsOnly': True},
        '2+2 on Xmas collection · 15 Dec only': {'ends': '2026-12-15', 'endsOnly': True},
        '-30% on 2+ accessories · 15–17 Dec': {'ends': '2026-12-17'},
        'Sale up to -50% · to 31 Jan': {'ends': '2027-01-31'},
        '-20% bags (15 Dec) · -30% Xmas socks ×3': {'ends': '2026-12-15', 'endsOnly': True, 'endsPart': True},
        'Winter accessories 2+1 (3rd for 1 zł) until 16 Dec · -20% on 2 ski items until 31 Dec': {'ends': '2026-12-16', 'endsPart': True},
        'Bags 49.99 zł (was 159.99) · wallets 29.99 zł (was 99.99) · until 4 Jan': {'ends': '2027-01-04'},
        'Galaxy S26 FE 2499 zł (was 3499) · to 31 Dec': {'ends': '2026-12-31'},
        'Weekly deals, e.g. Azzaro EDP 124.99 zł · 15–16 Dec': {'ends': '2026-12-16'},
        '-20% for students · Tue & Thu': {},
    }
    for text, want in cases.items():
        got = {k: v for k, v in deal_end(text).items() if v}
        assert got == want, f'deal_end({text!r}) = {got}, expected {want}'


def guide_centres(path):
    for line in open(path, encoding='utf-8'):
        if line.startswith('const CENTER_LIST = '):
            return json.loads(line[len('const CENTER_LIST = '):].strip().rstrip(';'))
    sys.exit(f'{path}: no CENTER_LIST found')


def text_of(fragment):
    return html.unescape(re.sub(r'<[^>]+>', '', fragment)).strip()


def sources_of(fragment):
    found = [{'label': text_of(label), 'url': html.unescape(url)} for url, label in ANCHOR.findall(fragment)]
    assert not ANCHOR.sub('', fragment).replace('·', '').strip(), f'unparsed source text in {fragment!r}'
    return found


def convert(c):
    place_id = CENTRES[c['key']]
    scope = {'b': f'At the {c["name"]} branch', 'n': 'Chain-wide promotion'}  # the guide's short codes
    stores, ids = [], set()
    for s in c['data']:
        rec = {FIELDS[k]: v for k, v in s.items()}
        rec['taxFreeSome'] = bool(s['pt']) or None
        rec['outlet'] = bool(s['ob']) or None
        rec['dealScope'] = scope.get(s['ds'], s['ds'])
        rec['sources'] = sources_of(s['src'])
        if s['dl'] == 'yes':
            rec.update(deal_end(s['dh']))
        sid = slugify(s['n']) or 'store'
        while sid in ids:
            sid += '-2'
        ids.add(sid)
        stores.append(clean({'id': sid, **rec}))
    centre = {
        'format': SHOPS_FORMAT, 'placeId': place_id, 'name': c['full'], 'short': c['name'], 'type': c['type'],
        'zoned': bool(c['zones']), 'address': c['address'], 'hours': c['hours'], 'website': c['web'], 'maps': c['maps'],
        'pageLabel': 'Mall page' if c['page'] == c['name'] else c['page'],
        'levels': [clean({'id': f['k'], 'key': f.get('key'), 'label': f['cap'], 'name': f['name']}) for f in c['floors']],
        'notes': [text_of(p) for p in c['foot'].split('</p>') if text_of(p)],
        'stores': stores,
    }
    return place_id, clean(centre)


def check_lossless(c, centre):
    """Every non-empty guide value is in the converted store, unchanged (codes and source links resolved)."""
    assert len(centre['stores']) == len(c['data']), c['key']
    for s, rec in zip(c['data'], centre['stores']):
        for k, v in s.items():
            got = rec.get(FIELDS[k])
            if k in ('pt', 'ob'):
                assert bool(v) == bool(got), (c['key'], s['n'], k)
            elif k == 'ds':
                assert (got is None) == (not v), (c['key'], s['n'], k)
            elif k == 'src':
                assert [x['url'] for x in got or []] == [html.unescape(u) for u, _ in ANCHOR.findall(v)], (c['key'], s['n'], k)
            elif isinstance(v, str):
                assert (got or '') == v.strip(), (c['key'], s['n'], k)
            elif isinstance(v, list):
                assert (got or []) == v, (c['key'], s['n'], k)
            else:
                assert got == v, (c['key'], s['n'], k)
    assert ' '.join(centre['notes']) .replace(' ', '') == text_of(c['foot']).replace(' ', '').replace('\n', ''), c['key']


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('guide', help='the interactive shopping guide HTML from the research folder')
    ap.add_argument('--dry-run', action='store_true')
    args = ap.parse_args(argv)
    self_check()

    guide = guide_centres(args.guide)
    unknown = [c['key'] for c in guide if c['key'] not in CENTRES]
    if unknown:
        sys.exit(f'centres missing from CENTRES: {unknown}')
    path = dataset_path(False)
    places = load_json(path)
    by_id = {p['id']: p for p in places}
    out = {}
    for c in guide:
        place_id, centre = convert(c)
        check_lossless(c, centre)
        if place_id not in by_id:
            sys.exit(f'place "{place_id}" ({c["full"]}) is not in {path.name}: add it with places.py upsert first')
        by_id[place_id]['shops'] = len(centre['stores'])
        out[place_id] = centre
    errors = [e for pid, centre in out.items() for e in check_shops(pid, centre, by_id)]
    for e in errors:
        print(f'  ERROR: {e}')
    if errors:
        return 1

    for pid, centre in out.items():
        stores = centre['stores']
        print(f'{pid}: {len(stores)} stores, {sum(s["deal"] == "yes" for s in stores)} confirmed deals '
              f'({sum("ends" in s for s in stores)} with an end date), '
              f'Tax Free {sum(s["taxFree"] == "branch" for s in stores)} branch / {sum(s["taxFree"] == "brand" for s in stores)} brand')
    print(f'total: {sum(len(c["stores"]) for c in out.values())} stores in {len(out)} centres')
    if args.dry_run:
        print('Dry run: nothing was written.')
        return 0
    SHOPS.mkdir(parents=True, exist_ok=True)
    for pid, centre in out.items():
        with open(SHOPS / f'{pid}.json', 'w', encoding='utf-8', newline='\n') as f:  # compact: fetched on demand
            f.write(json.dumps(centre, ensure_ascii=False, separators=(',', ':')) + '\n')
    write_json_atomic(path, places)
    print(f'Wrote app/data/shops/ ({len(out)} files) and the store counts in {path.relative_to(ROOT).as_posix()}.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
