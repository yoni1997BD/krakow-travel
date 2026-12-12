"""Withheld research photos: a local-only gallery preview and the photo coverage audit.

Photos that a research package marks reference-only (Instagram or official-website photos without the owner's
permission) never go into app/photos/ or places.json. This script prepares them exactly like `places.py photos`
(same WebP sizes and caps, upright, sRGB, metadata stripped) into app/private/, which git ignores and the deploy
never sees, so their galleries can be checked locally at http://localhost:8123/?private.
It reads production data and never changes it. Re-running is safe: existing files are reused.

  python content/tools/withheld.py [--reports DIR] [--since GIT_REV]

Writes app/private/photos.json ({placeId: {"photos": [...], "items": {item name: src}}}) and app/private/photos/<id>/.
--reports writes photo-coverage-audit.md and withheld-photos.md there; --since counts production photos added after
that commit as "new".
"""

import argparse
import hashlib
import json
import re
import shutil
import subprocess
import sys
from collections import Counter, defaultdict
from pathlib import Path

from PIL import Image, ImageOps

import places as T

RESEARCH = T.ROOT.parent / 'מחקרים'
PRIVATE = T.APP / 'private'
CAP = 8          # photos per place, production + preview (content/README.md)
MIN_EDGE = 480   # px: smaller originals look soft even as thumbnails
NEAR_DUP = 5     # dHash bits: at or below this, two photos are the same shot

PACKAGES = ['Cafes_Bakeries', 'Breakfast_Brunch', 'Steaks_and_Beef', 'Top7_Sushi', 'Top7_Italian',
            'Attractions_and_Hidden_Gems', 'Nightlife_and_Christmas_Gems']
# Package ids merged into one record per physical place in the Dec 2026 integration (README → Research packages).
MERGED = {'maly-rynek-christmas-fair': 'kiermasz-maly-rynek', 'szopki-exhibition-krzysztofory': 'wystawa-szopek-krzysztofory',
          'candlelight-christmas-palac-pod-baranami': 'piwnica-pod-baranami', 'ice-park-jordana': 'ice-park-park-jordana',
          'mit-courtyard-christmas-lights': 'muzeum-inzynierii-i-techniki', 'kopiec-krakusa-podgorze-dusk': 'kopiec-krakusa',
          'nowa-huta-christmas': 'nowa-huta-plac-centralny'}
# Became an event at a venue (events.json), so there is no gallery for its photos.
EVENTS = {'korowod-koledniczy': 'event at jarmark-rynek-glowny (19 Dec); events have no gallery, and the photos show a 2013 procession elsewhere'}
# Checked on contact sheets (Dec 2026): (fate, reason). The hashes miss a re-framed shot of the same scene.
REJECT = {'urban-coffee-plac-wolnica/venue-01.jpg': ('quality', 'promotional graphic (map pin and address)'),
          'smakolyki/food-03.jpg': ('quality', 'decorative graphics drawn over the photo'),
          'eszeweria/venue-02.jpg': ('duplicate', 'same corner and paintings as photo 01 in the gallery')}
VENUE_KINDS = {'venue', 'interior', 'exterior', 'atmosphere', 'view', 'dancefloor', 'seasonal'}
OPEN_LICENCE = re.compile(r'^(CC0|CC BY(-SA)? [\d.]+|Public domain)', re.I)


def post_code(url):
    m = re.search(r'/p/([A-Za-z0-9_-]+)', url or '')
    return m.group(1) if m else (url or '').split('?')[0].rstrip('/')


def dhash(path):
    im = ImageOps.exif_transpose(Image.open(path)).convert('L').resize((9, 8), Image.LANCZOS)
    px = im.tobytes()
    return sum(1 << i for i in range(64) if px[i // 8 * 9 + i % 8] > px[i // 8 * 9 + i % 8 + 1])


def research_entries():
    """Every research photo as a flat record, with its canonical place id."""
    out = []
    for pkg in PACKAGES:
        pdir, fdir = RESEARCH / f'Krakow_{pkg}_Import_Package', RESEARCH / f'Krakow_{pkg}_Photos'
        if pkg == 'Cafes_Bakeries':  # published with permission on Dec 11; its photo-sources.json has no files
            raw = [{**ph, 'placeIds': [pl['placeId']], 'sourceUrl': ph['postUrl'], 'usage': {'status': 'permission'}}
                   for pl in T.load_json(fdir / 'manifest.json')['places'] for ph in pl['photos']]
        else:
            raw = T.load_json(pdir / 'photo-sources.json')
        for e in raw:
            rel = e.get('file') or e.get('localFile')
            path = next((p.resolve() for p in (RESEARCH / rel, pdir / rel, fdir / rel) if p.is_file()), None) if rel else None
            pid = e['placeIds'][0]
            licence = e.get('license') or ''
            out.append({
                'pkg': pkg, 'researchId': pid, 'place': None if pid in EVENTS else MERGED.get(pid, pid), 'path': path,
                'name': path and path.relative_to(fdir).as_posix() if path and fdir in path.parents else (path and path.name),
                'caption': e.get('caption'), 'credit': e.get('credit') or e.get('attribution'), 'sourceUrl': e.get('sourceUrl'),
                'kind': e.get('kind'), 'dish': e.get('menuItem') or e.get('dish'), 'textOverlay': e.get('textOverlay') is True,
                'branch': e.get('branchAssociation') or '', 'licence': licence,
                # A CC0 / CC BY / CC BY-SA file on Commons may be published whatever the package flag says.
                'open': bool(e['usage'].get('publishable')) or ('commons.wikimedia.org' in (e.get('sourceUrl') or '') and bool(OPEN_LICENCE.match(licence))),
                'cafe': e['usage'].get('status') == 'permission',
            })
    return out


def classify(entries, places, baseline):
    """Decides each research photo's fate, place by place, in gallery order (venue photos first, as for the cafés)."""
    by_id = {p['id']: p for p in places}
    kept = defaultdict(list)       # place -> [(sha, dhash)] of photos in the gallery (production + preview)
    count = Counter()
    for p in places:
        for ph in p.get('photos', []):
            sm = T.APP / ph['src'].replace('.webp', '-sm.webp')
            kept[p['id']].append((ph.get('hash'), dhash(sm) if sm.is_file() else None))
            count[p['id']] += 1
    prod_src = {(p['id'], post_code(ph.get('sourceUrl'))): ph for p in places for ph in p.get('photos', []) if ph.get('sourceUrl')}
    prod_hash = {(p['id'], ph.get('hash')): ph for p in places for ph in p.get('photos', [])}
    order = sorted(entries, key=lambda e: (e['place'] or '', e['kind'] not in VENUE_KINDS))
    matched = set()  # production photos already claimed by a research photo (two packages can hold the same file)
    for e in order:
        pid = e['place']
        e['sha'] = hashlib.sha256(e['path'].read_bytes()).hexdigest()[:16] if e['path'] else None
        hit = prod_hash.get((pid, e['sha'])) or prod_src.get((pid, post_code(e['sourceUrl'])))
        if not e['path']:
            e['fate'], e['why'] = 'no file', 'link only: the image was never saved'
        elif pid is None:
            e['fate'], e['why'] = 'excluded', EVENTS[e['researchId']]
        elif pid not in by_id:
            e['fate'], e['why'] = 'excluded', f'no place "{pid}" in the app'
        elif hit and hit['src'] in matched:
            e['fate'], e['why'] = 'duplicate', 'the same photo is in another research package and already in the app'
        elif hit:
            e['fate'] = 'new' if hit['src'] not in baseline else 'in app'
            e['src'] = hit['src']
            matched.add(hit['src'])
        else:
            e['dh'] = dhash(e['path'])
            same = next((s for s, d in kept[pid] if s == e['sha'] or (d is not None and bin(d ^ e['dh']).count('1') <= NEAR_DUP)), 0)
            edge = max(Image.open(e['path']).size)
            if same != 0:
                e['fate'], e['why'] = 'duplicate', 'same or near-identical shot already in the gallery'
            elif e['name'] in REJECT:
                e['fate'], e['why'] = REJECT[e['name']]
            elif e['textOverlay'] or edge < MIN_EDGE:
                e['fate'], e['why'] = 'quality', 'text drawn over the photo' if e['textOverlay'] else f'only {edge} px on the long edge'
            elif e['kind'] in VENUE_KINDS and re.search(r'not (stated|confirmed)', e['branch']):
                e['fate'], e['why'] = 'excluded', 'venue photo from a shared account; branch not confirmed'
            elif count[pid] >= CAP:
                e['fate'], e['why'] = 'excluded', f'gallery already has {CAP} photos'
            elif e['cafe']:
                e['fate'], e['why'] = 'excluded', 'not selected in the Dec 11 café import'
            elif e['open']:
                e['fate'], e['why'] = 'publishable', 'open licence but not imported yet: run places.py photos'
            else:
                e['fate'], e['why'] = 'withheld', 'reference-only: no permission to republish'
                kept[pid].append((e['sha'], e['dh']))
                count[pid] += 1
    return order


def build_preview(entries, places):
    by_id = {p['id']: p for p in places}
    overlay, wanted = {}, set()
    for pid in sorted({e['place'] for e in entries if e['fate'] == 'withheld'}):
        rel, folder = f'private/photos/{pid}/', PRIVATE / 'photos' / pid
        folder.mkdir(parents=True, exist_ok=True)
        photos = []
        for n, e in enumerate((e for e in entries if e['place'] == pid and e['fate'] == 'withheld'), 1):
            name = f'{n:02d}-{e["sha"][:8]}'
            if not all((folder / f'{name}{s}.webp').is_file() for s in ('', '-sm')):
                im = T.prepare(e['path'])
                for suffix, spec in (('', T.LARGE), ('-sm', T.SMALL)):
                    (folder / f'{name}{suffix}.webp').write_bytes(T.encode(im, spec))
            wanted |= {folder / f'{name}.webp', folder / f'{name}-sm.webp'}
            e['src'] = f'{rel}{name}.webp'
            photos.append(T.clean({'src': e['src'], 'caption': e['caption'], 'credit': f'{e["credit"]} · not cleared for publication',
                                   'sourceUrl': e['sourceUrl'], 'hash': e['sha']}))
        # Recommended items get the photo from the same post (as for the cafés) or of the same dish.
        strip = lambda t: re.sub(r'\s*\([^)]*\)|["“”]', '', T.fold(t or '')).strip()
        mine = [e for e in entries if e['place'] == pid and e['fate'] == 'withheld']
        items = {}
        for item in by_id[pid].get('items', []):
            if item.get('photo'):
                continue
            match = next((e for e in mine if item.get('link') and post_code(item['link']) == post_code(e['sourceUrl'])), None) or \
                next((e for e in mine if e['dish'] and strip(e['dish']) == strip(item['name'])), None)
            if match:
                items[item['name']] = match['src']
        overlay[pid] = {'photos': photos, **({'items': items} if items else {})}
    for f in (PRIVATE / 'photos').glob('*/*'):  # files of photos that left the preview
        if f not in wanted:
            f.unlink()
    for d in (PRIVATE / 'photos').glob('*'):
        if d.is_dir() and not any(d.iterdir()):
            d.rmdir()
    T.write_json_atomic(PRIVATE / 'photos.json', overlay)
    return overlay


def sizes(folder, pattern):
    files = list(folder.glob(pattern))
    return len(files), sum(f.stat().st_size for f in files)


def write_reports(out, entries, places, overlay, cats):
    files = [e for e in entries if e['path']]
    per = defaultdict(Counter)
    for e in files:
        per[e['place']][e['fate']] += 1
    label = lambda p: (next((s['label'] for s in cats[p['category']].get('subcategories', []) if s['id'] == p.get('subcategory')), None)
                       or cats[p['category']]['label'])
    rows, summary = [], defaultdict(Counter)
    for p in sorted(places, key=lambda p: (p['category'], label(p), p['id'])):
        c, prod, prev = per[p['id']], len(p.get('photos', [])), len(overlay.get(p['id'], {}).get('photos', []))
        research = sum(c.values())
        reason = ''
        if not prod:
            reason = ('only reference-only photos (preview ' + str(prev) + ')' if prev else
                      'no research photos' if not research else 'all research photos excluded: ' +
                      '; '.join(sorted({e['why'] for e in files if e['place'] == p['id']})))
        rows.append(f"| {p['id']} | {label(p)} | {research} | {c['in app']} | {c['new']} | {c['duplicate']} | {c['quality']} | "
                    f"{c['withheld']} | {c['excluded'] + c['publishable']} | {prod} | {'yes' if prod else 'no'} | {prev} | "
                    f"{'yes' if p.get('menu') else ''} | {reason} |")
        s = summary[f"{cats[p['category']]['label']} › {label(p)}" if p.get('subcategory') else cats[p['category']]['label']]
        s.update(places=1, gallery=int(prod > 0), research=research, prod=prod, new=c['new'], withheld=c['withheld'],
                 preview=int(prev > 0), zero=int(not prod), menus=int('menu' in p))
    big, sm = sizes(T.APP / 'photos', '*/*[0-9a-f].webp'), sizes(T.APP / 'photos', '*/*-sm.webp')
    pbig, psm = sizes(PRIVATE / 'photos', '*/*[0-9a-f].webp'), sizes(PRIVATE / 'photos', '*/*-sm.webp')
    fates = Counter(e['fate'] for e in files)
    head = [
        '# Photo coverage audit', '',
        'Generated by `Travel Application/content/tools/withheld.py`. One row per place in `app/data/places.json`. '
        'Research photos are the files in the `מחקרים/Krakow_*_Photos/` collections (Instagram links with no saved file are not counted).', '',
        f'- Research photo files: {len(files)} ({", ".join(f"{k}: {v}" for k, v in sorted(fates.items()))}).',
        f'- Production photos: {big[0]} full-size ({big[1] / 1e6:.1f} MB) + {sm[0]} thumbnails ({sm[1] / 1e6:.1f} MB).',
        f'- Local preview (git-ignored `app/private/`): {pbig[0]} full-size ({pbig[1] / 1e6:.1f} MB) + {psm[0]} thumbnails ({psm[1] / 1e6:.1f} MB).', '',
        '## By category', '',
        '| Category | Places | With a gallery | Research photos | In production | New now | Withheld (prepared locally) | Previewable with ?private | No production photos | Menus |',
        '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|']
    for k, s in summary.items():
        head.append(f"| {k} | {s['places']} | {s['gallery']} | {s['research']} | {s['prod']} | {s['new']} | {s['withheld']} | {s['preview']} | {s['zero']} | {s['menus']} |")
    head += ['', '## By place', '',
             'Columns: research files mapped to the place · already in the app · newly integrated · duplicates excluded · '
             'quality excluded · withheld (reference-only, prepared locally) · other exclusions (8-photo cap, unconfirmed branch) · '
             'production photos now · gallery in production · preview photos · menu · why there is no production gallery.', '',
             '| Place | Type | Research | In app | New | Dup | Quality | Withheld | Other | Prod | Gallery | Preview | Menu | Reason |',
             '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|---|---|']
    (out / 'photo-coverage-audit.md').write_text('\n'.join(head + rows) + '\n', encoding='utf-8', newline='\n')

    lines = ['# Photos withheld from production', '',
             'These research photos are **not** on the public site. They are reference-only (Instagram or official-website photos; '
             'no permission to republish was recorded), so they were prepared only in the git-ignored `app/private/` folder. '
             'See them locally at `http://localhost:8123/?private`.', '',
             'To publish one after the business allows it, import the original with its post link:', '',
             '```', 'python content/tools/places.py photos <place-id> "<original file>" --credit "@handle on Instagram, used with permission" '
             '--caption "<caption>" --source-url <post URL>', '```', '',
             'The preview then drops it automatically the next time `withheld.py` runs.', '']
    for pid in sorted({e['place'] for e in files if e['fate'] == 'withheld'}):
        mine = [e for e in files if e['place'] == pid and e['fate'] == 'withheld']
        lines += [f'## {pid} ({len(mine)})', '', '| # | Original (in מחקרים/) | Caption | Credit | Source |', '|---|---|---|---|---|']
        lines += [f"| {i} | {e['path'].relative_to(RESEARCH).as_posix()} | {e['caption'] or ''} | {e['credit'] or ''} | {e['sourceUrl'] or ''} |"
                  for i, e in enumerate(mine, 1)]
        lines.append('')
    lines += ['## Excluded research photos', '', '| Place | Original | Fate | Reason |', '|---|---|---|---|']
    lines += [f"| {e['place'] or e['researchId']} | {e['path'].relative_to(RESEARCH).as_posix()} | {e['fate']} | {e['why']} |"
              for e in files if e['fate'] in ('duplicate', 'quality', 'excluded', 'publishable')]
    links = [e for e in entries if not e['path']]
    lines += ['', f'## Instagram links with no saved image ({len(links)})', '',
              'Listed in the nightlife package as reference-only links; the research session could not save them.', '']
    lines += [f"- {e['place'] or e['researchId']}: {e['sourceUrl']}" for e in links if e['pkg'] != 'Cafes_Bakeries']
    (out / 'withheld-photos.md').write_text('\n'.join(lines) + '\n', encoding='utf-8', newline='\n')


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--reports', type=Path, help='folder for photo-coverage-audit.md and withheld-photos.md')
    ap.add_argument('--since', help='git revision: production photos added after it count as "new"')
    args = ap.parse_args(argv)
    sys.stdout.reconfigure(encoding='utf-8')
    places = T.load_json(T.dataset_path(False))
    baseline = {ph['src'] for p in places for ph in p.get('photos', [])}
    if args.since:
        old = json.loads(subprocess.run(['git', 'show', f'{args.since}:app/data/places.json'], cwd=T.ROOT, capture_output=True,
                                        check=True, encoding='utf-8').stdout)
        baseline = {ph['src'] for p in old for ph in p.get('photos', [])}
    entries = classify(research_entries(), places, baseline)
    overlay = build_preview(entries, places)
    fates = Counter(e['fate'] for e in entries)
    print(', '.join(f'{k}: {v}' for k, v in sorted(fates.items())))
    print(f'app/private/photos.json: {sum(len(v["photos"]) for v in overlay.values())} photos for {len(overlay)} places, '
          f'{sum(len(v.get("items", {})) for v in overlay.values())} item photo links')
    for e in entries:
        if e['fate'] == 'publishable':
            print(f'  publishable but not imported: {e["place"]} {e["name"]}')
    if args.reports:
        args.reports.mkdir(parents=True, exist_ok=True)
        write_reports(args.reports, entries, places, overlay, T.load_categories())
        print(f'Reports written to {args.reports}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
