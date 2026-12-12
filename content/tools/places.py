"""Import, update and validate places for the Kraków travel app.

Python 3.10+ and Pillow only. Run from anywhere; paths are resolved from this file.
Field reference: content/SCHEMA.md. Workflow: content/README.md.

  python content/tools/places.py validate [--dev]
  python content/tools/places.py upsert INPUT.json [--dev] [--dry-run]
  python content/tools/places.py photos PLACE_ID IMAGE_OR_FOLDER... --credit TEXT [--caption TEXT] [--source-url URL] [--dev]
  python content/tools/places.py remove-photo PLACE_ID NN [--dev]   (NN = the number at the start of the file name)
  python content/tools/places.py verify PLACE_ID|--all [--links] [--dev]
  python content/tools/places.py welcome IMAGE... --credit TEXT... [--source-url URL...] [--focus X...]   (welcome screen photos, in order)
  python content/tools/places.py menu MENU.json [--key KEY] [--warning TEXT] [--dev]   (structured menu -> app/data/menus/KEY.json)

--dev works on the test dataset (app/dev/test-places.json, photos in app/dev/photos/).
Every write is all-or-nothing: the dataset is validated in memory first and replaced atomically.
"""

import argparse
import difflib
import hashlib
import io
import json
import math
import os
import re
import shutil
import sys
import tempfile
import time
import unicodedata
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]  # "Travel Application/"
APP = ROOT / 'app'
CATEGORIES = APP / 'data' / 'categories.json'
MENUS = APP / 'data' / 'menus'
MENU_FORMAT = 'krakow-menu/2'
SHOPS = APP / 'data' / 'shops'
SHOPS_FORMAT = 'krakow-shops/1'

TOP_KEYS = {'id', 'name', 'category', 'subcategory', 'also', 'address', 'lat', 'lng', 'desc', 'links', 'hours', 'serving',
            'rating', 'reviewCount', 'price', 'notes', 'sources', 'photos', 'items', 'menu', 'visit', 'shops'}
LINK_KEYS = {'instagram', 'website', 'googleMaps', 'menu', 'reservation'}
PHOTO_KEYS = {'src', 'caption', 'credit', 'sourceUrl', 'hash'}
ITEM_KEYS = {'name', 'type', 'desc', 'price', 'photo', 'link'}
SOURCE_KEYS = {'label', 'url'}
ITEM_TYPES = {'dish', 'dessert', 'pastry', 'drink', 'product', 'highlight'}
LEGACY_KEYS = {'url': 'links.website', 'instagram': 'links.instagram', 'photo': 'photos[]'}

ID_RE = re.compile(r'^[a-z0-9]+(-[a-z0-9]+)*$')
INSTAGRAM_RE = re.compile(r'^https://www\.instagram\.com/[A-Za-z0-9_.]+/$')
PHOTO_NAME_RE = re.compile(r'^(\d{2,3})-([0-9a-f]{8})\.webp$')  # NN-<content hash>.webp: new content = new URL
KRAKOW_BOX = (49.95, 50.15, 19.75, 20.15)  # lat min/max, lng min/max: outside only warns

# Opening-hours format the app can read (app/js/hours.js): segments joined by " · ", each "Mon–Fri 7:00–15:30",
# "Sun closed" or "Daily 9:00–18:00", with an optional trailing "(note)". Anything else is shown as text only.
# A segment may also start with a date ("Dec 17 8:00–16:00", "Dec 24–26 closed"): an exception for that date only.
_DAY = r'(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?'
_DATE = r'(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(?:[1-9]|[12]\d|3[01])(?:\s*[–-]\s*(?:[1-9]|[12]\d|3[01]))?'
HOURS_SEGMENT = re.compile(rf'^(?:daily|every day|{_DAY}(?:\s*[–-]\s*{_DAY})?|{_DATE})\s+(?:closed|\d{{1,2}}[:.]\d{{2}}\s*[–-]\s*\d{{1,2}}[:.]\d{{2}})$', re.I)


def hours_readable(text):
    clean = re.sub(r'\s*\([^)]*\)\s*$', '', text).strip()
    return all(HOURS_SEGMENT.match(seg.strip()) for seg in re.split(r'\s*·\s*', clean))

DUPLICATE_RADIUS_M = 40
NAME_SIMILARITY = 0.85

# Images: long edge in px, WebP quality steps (tried in order until under the size cap), size cap in bytes.
LARGE = (1600, (78, 70, 62), 300_000)
SMALL = (720, (70, 60, 52), 80_000)
HARD_CAP = {'large': 450_000, 'small': 120_000}  # validate fails above these
MIN_SOURCE_EDGE = 1000

# Welcome screen photos: a 1:2 portrait crop around a focal point (a phone is ~0.46; the drift zooms past the edges),
# 1200x2400 at most. Below WELCOME_MIN_H px tall they would look soft on an iPhone, so they are refused.
WELCOME = (2400, (84, 80, 76, 72), 500_000)
WELCOME_ASPECT = 0.5
WELCOME_MIN_H = 1600
TRIP = APP / 'data' / 'trip.json'


# ---------- Paths ----------

def dataset_path(dev):
    return APP / ('dev/test-places.json' if dev else 'data/places.json')


def events_path(dev):
    return APP / ('dev/test-events.json' if dev else 'data/events.json')


def visit_path(dev):
    return APP / ('dev/test-visit.json' if dev else 'data/visit.json')


def photo_prefix(dev, place_id):
    """Photo src as written in the JSON (relative to app/) and as a folder on disk."""
    rel = f"{'dev/' if dev else ''}photos/{place_id}/"
    return rel, APP / rel


def load_json(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def write_json_atomic(path, data):
    text = json.dumps(data, ensure_ascii=False, indent=2) + '\n'
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix='.tmp-', suffix='.json')
    with os.fdopen(fd, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)
    os.replace(tmp, path)


def load_categories():
    return {c['id']: c for c in load_json(CATEGORIES)}


# ---------- Text helpers ----------

def fold(text):
    """ASCII lower-case: 'Kraków Łódź' -> 'krakow lodz'."""
    text = str(text).replace('ł', 'l').replace('Ł', 'L')
    return unicodedata.normalize('NFKD', text).encode('ascii', 'ignore').decode().lower()


def slugify(text, max_len=60):
    return re.sub(r'[^a-z0-9]+', '-', fold(text)).strip('-')[:max_len].strip('-')


def street_slug(address):
    """'ul. Floriańska 12, 31-019 Kraków' -> 'florianska'."""
    first = str(address or '').split(',')[0]
    first = re.sub(r'^\s*(ul|al|pl|os|aleja|plac|ulica)\.?\s+', '', first, flags=re.I)
    return slugify(re.sub(r'\d+[a-zA-Z]?(/\d+)?', '', first))


def norm_address(address):
    a = fold(address or '')
    a = re.sub(r'\b\d{2}-\d{3}\b', ' ', a)                       # postcode
    a = re.sub(r'\b(ul|al|pl|os|ulica|aleja|plac|krakow|poland|polska)\b\.?', ' ', a)
    return re.sub(r'[^a-z0-9]+', '', a)


def similar_names(a, b):
    a, b = slugify(a), slugify(b)
    return a == b or difflib.SequenceMatcher(None, a, b).ratio() >= NAME_SIMILARITY or (min(len(a), len(b)) >= 5 and (a in b or b in a))


def distance_m(a, b):
    r = 6371000
    p1, p2 = math.radians(a['lat']), math.radians(b['lat'])
    dp, dl = p2 - p1, math.radians(b['lng'] - a['lng'])
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def same_place(a, b):
    """Duplicate = similar name AND (within 40 m OR same street address).
    A shared Instagram account or name alone is NOT a duplicate: branches are separate places."""
    if not similar_names(a.get('name', ''), b.get('name', '')):
        return False
    try:
        if distance_m(a, b) < DUPLICATE_RADIUS_M:
            return True
    except (KeyError, TypeError):
        pass
    return bool(a.get('address')) and norm_address(a.get('address')) == norm_address(b.get('address'))


def is_https(url):
    return isinstance(url, str) and re.match(r'^https://[^\s/]+\.[^\s]+$', url) is not None


def instagram_url(value):
    """'@handle', 'handle' or any instagram.com profile URL -> 'https://www.instagram.com/handle/'."""
    v = str(value).strip()
    m = re.match(r'^(?:https?://)?(?:www\.)?instagram\.com/([A-Za-z0-9_.]+)/?(?:\?.*)?$', v)
    handle = m.group(1) if m else v.lstrip('@')
    return f'https://www.instagram.com/{handle}/' if re.fullmatch(r'[A-Za-z0-9_.]+', handle) else v


# ---------- Normalise and merge ----------

def empty(v):
    return v is None or (isinstance(v, (str, list, dict)) and len(v) == 0)


def clean(value):
    """Trims strings and drops empty values everywhere, so blank template fields never land in the data."""
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, dict):
        out = {k: clean(v) for k, v in value.items()}
        return {k: v for k, v in out.items() if not empty(v)}
    if isinstance(value, list):
        return [x for x in (clean(v) for v in value) if not empty(x)]
    return value


def normalize(rec):
    rec = clean(rec)
    links = rec.get('links')
    if isinstance(links, dict) and links.get('instagram'):
        links['instagram'] = instagram_url(links['instagram'])
    return rec


def merge_list(old, new, key):
    """Updates entries that share `key` (case-insensitive), appends the rest. Never removes."""
    out = [dict(x) for x in old]
    index = {str(x.get(key, '')).casefold(): x for x in out}
    for entry in new:
        match = index.get(str(entry.get(key, '')).casefold())
        if match is not None:
            match.update(entry)
        else:
            out.append(dict(entry))
    return out


def merge(old, new):
    """Fields in `new` replace or extend `old`; missing or empty fields never wipe data; the id never changes."""
    out = dict(old)
    for k, v in new.items():
        if k == 'id':
            continue
        if k == 'links' and isinstance(v, dict):
            out['links'] = {**old.get('links', {}), **v}
        elif k in ('photos', 'items', 'sources') and isinstance(v, list):
            out[k] = merge_list(old.get(k, []), v, {'photos': 'src', 'items': 'name', 'sources': 'url'}[k])
        else:
            out[k] = v
    return out


def new_id(rec, taken):
    base = slugify(rec.get('name', '')) or 'place'
    candidates = [base]
    if rec.get('address') and street_slug(rec['address']):
        candidates.append(f"{base}-{street_slug(rec['address'])}")  # another branch of the same business
    for c in candidates:
        if c not in taken:
            return c
    n = 2
    while f'{candidates[-1]}-{n}' in taken:
        n += 1
    return f'{candidates[-1]}-{n}'


# ---------- Validation ----------

def check_record(rec, cats, dev):
    """Returns (errors, warnings) for one record."""
    errors, warnings = [], []
    pid = rec.get('id')
    who = pid or rec.get('name') or '?'
    err = lambda m: errors.append(f'{who}: {m}')
    warn = lambda m: warnings.append(f'{who}: {m}')

    for k in rec:
        if k in LEGACY_KEYS:
            err(f'old field "{k}": use {LEGACY_KEYS[k]}')
        elif k not in TOP_KEYS:
            err(f'unknown field "{k}"')
    if not isinstance(pid, str) or not ID_RE.match(pid):
        err('id must be a lower-case slug like "cafe-camelot"')
    if not isinstance(rec.get('name'), str) or not rec.get('name'):
        err('name is required')
    cat = cats.get(rec.get('category'))
    if not cat:
        err(f'category must be one of: {", ".join(cats)}')
    elif 'subcategory' in rec:
        subs = [s['id'] for s in cat.get('subcategories', [])]
        if rec['subcategory'] not in subs:
            err(f'subcategory must be one of: {", ".join(subs)}' if subs else f'category "{cat["id"]}" has no subcategories')
    also = rec.get('also', [])
    if not isinstance(also, list):
        err('also must be a list like ["breakfast/brunch", "christmas"]')
        also = []
    primary = f"{rec.get('category')}/{rec['subcategory']}" if rec.get('subcategory') else rec.get('category')
    for c in also:
        c_cat, _, c_sub = str(c).partition('/')
        if c_cat not in cats:
            err(f'also "{c}": category must be one of {", ".join(cats)}')
        elif c_sub and c_sub not in [s['id'] for s in cats[c_cat].get('subcategories', [])]:
            err(f'also "{c}": "{c_sub}" is not a subcategory of {c_cat}')
        elif c == primary or also.count(c) > 1:
            err(f'also "{c}" repeats a classification the place already has')
    if 'menu' in rec:
        menu_file = MENUS / f"{rec['menu']}.json"
        if not (isinstance(rec['menu'], str) and ID_RE.match(rec['menu']) and menu_file.is_file()):
            err(f'menu "{rec["menu"]}": app/data/menus/{rec["menu"]}.json does not exist (add it with the menu command)')
        elif pid not in load_json(menu_file).get('placeIds', []):
            err(f'menu "{rec["menu"]}" does not list this place in its placeIds')
    if 'visit' in rec and rec['visit'] is not True:
        err('visit must be true (the details live in data/visit.json)')
    if 'shops' in rec and not (type(rec['shops']) is int and rec['shops'] > 0):
        err('shops must be the number of stores in app/data/shops/<id>.json (written by shops.py)')
    lat, lng = rec.get('lat'), rec.get('lng')
    if not (isinstance(lat, (int, float)) and isinstance(lng, (int, float)) and -90 <= lat <= 90 and -180 <= lng <= 180):
        err('lat and lng are required numbers')
    elif not (KRAKOW_BOX[0] <= lat <= KRAKOW_BOX[1] and KRAKOW_BOX[2] <= lng <= KRAKOW_BOX[3]):
        warn(f'coordinates {lat}, {lng} are outside Kraków: check they are not swapped')
    if not rec.get('address') and not (cat and cat.get('addressOptional')):
        err('address is required for this category')
    for k in ('name', 'subcategory', 'address', 'desc', 'hours', 'serving', 'notes'):
        if k in rec and not isinstance(rec[k], str):
            err(f'{k} must be text')
    if isinstance(rec.get('hours'), str) and not hours_readable(rec['hours']):
        warn('hours are shown as text only: write them like "Mon–Fri 7:00–15:30 · Sat 9:00–15:00 · Sun closed" so the app can tell when it is open')
    if 'rating' in rec and not (isinstance(rec['rating'], (int, float)) and 0 <= rec['rating'] <= 5):
        err('rating must be a number from 0 to 5')
    if 'reviewCount' in rec and not (isinstance(rec['reviewCount'], int) and rec['reviewCount'] >= 0):
        err('reviewCount must be a whole number')
    if 'price' in rec and not isinstance(rec['price'], (str, int, float)):
        err('price must be text or a number')

    links = rec.get('links', {})
    if not isinstance(links, dict):
        err('links must be an object')
        links = {}
    for k, v in links.items():
        if k not in LINK_KEYS:
            err(f'unknown link "{k}" (use {", ".join(sorted(LINK_KEYS))})')
        elif not is_https(v):
            err(f'links.{k} must be an https:// URL')
    if links.get('instagram') and not INSTAGRAM_RE.match(links['instagram']):
        err('links.instagram must be a profile URL like https://www.instagram.com/handle/')

    for s in rec.get('sources', []):
        if not isinstance(s, dict) or set(s) - SOURCE_KEYS or not is_https(s.get('url')):
            err(f'sources entries need {{"label", "url": "https://..."}}: {s}')

    rel, folder = photo_prefix(dev, pid)
    srcs = []
    for ph in rec.get('photos', []):
        if not isinstance(ph, dict):
            err('photos entries must be objects')
            continue
        src = ph.get('src', '')
        srcs.append(src)
        if set(ph) - PHOTO_KEYS:
            err(f'unknown photo field(s) {sorted(set(ph) - PHOTO_KEYS)}')
        if not (isinstance(src, str) and src.startswith(rel) and PHOTO_NAME_RE.match(src[len(rel):])):
            err(f'photo src "{src}" must be {rel}NN-xxxxxxxx.webp (import it with the photos command)')
            continue
        for path, kind in ((APP / src, 'large'), (APP / src.replace('.webp', '-sm.webp'), 'small')):
            if not path.is_file():
                err(f'missing photo file app/{path.relative_to(APP).as_posix()}')
            elif path.stat().st_size > HARD_CAP[kind]:
                err(f'{path.name} is {path.stat().st_size // 1000} KB (max {HARD_CAP[kind] // 1000} KB)')
        if not ph.get('credit'):
            err(f'{src}: credit is required (who took it / where it is from / permission)')
        if ph.get('sourceUrl') and not is_https(ph['sourceUrl']):
            err(f'{src}: sourceUrl must be https://')
    if len(set(srcs)) != len(srcs):
        err('the same photo is listed twice')
    if len(srcs) > 8:
        warn(f'{len(srcs)} photos; 8 or fewer keeps the sheet light')

    names = set()
    for item in rec.get('items', []):
        if not isinstance(item, dict) or not item.get('name'):
            err('items entries need a name')
            continue
        if item['name'].casefold() in names:
            err(f'item "{item["name"]}" is listed twice')
        names.add(item['name'].casefold())
        if set(item) - ITEM_KEYS:
            err(f'item "{item["name"]}": unknown field(s) {sorted(set(item) - ITEM_KEYS)}')
        if item.get('type') and item['type'] not in ITEM_TYPES:
            err(f'item "{item["name"]}": type must be one of {", ".join(sorted(ITEM_TYPES))}')
        if 'price' in item and not isinstance(item['price'], (str, int, float)):
            err(f'item "{item["name"]}": price must be a number (PLN) or text')
        if item.get('photo') and item['photo'] not in srcs and not (APP / item['photo']).is_file():
            err(f'item "{item["name"]}": photo {item["photo"]} does not exist')
        if item.get('link') and not is_https(item['link']):
            err(f'item "{item["name"]}": link must be https://')
    return errors, warnings


def check_dataset(places, cats, dev):
    errors, warnings = [], []
    if not isinstance(places, list):
        return ['the dataset must be a JSON array'], []
    ids = [p.get('id') for p in places if isinstance(p, dict)]
    for dup in sorted({i for i in ids if ids.count(i) > 1 and i}):
        errors.append(f'id "{dup}" is used more than once')
    for p in places:
        e, w = check_record(p, cats, dev)
        errors += e
        warnings += w
    for i, a in enumerate(places):
        for b in places[i + 1:]:
            if same_place(a, b):
                warnings.append(f'{a.get("id")} and {b.get("id")} look like the same place (similar name, same spot)')
    # Photo files nobody references (left over from a failed or reverted import)
    root = APP / ('dev/photos' if dev else 'photos')
    if root.is_dir():
        used = {src for p in places for src in (ph.get('src') for ph in p.get('photos', []))}
        for f in sorted(root.glob('*/*')):
            rel = f.relative_to(APP).as_posix()
            if rel.replace('-sm.webp', '.webp') not in used:
                warnings.append(f'unused photo file app/{rel}')
    return errors, warnings


def report(errors, warnings):
    for w in warnings:
        print(f'  warning: {w}')
    for e in errors:
        print(f'  ERROR: {e}')


# ---------- Menus, events and visitor info (app/data/menus/, events.json, visit.json) ----------

MENU_KEYS = {'format', 'placeIds', 'name', 'title', 'status', 'menuDate', 'dateNote', 'verified', 'sourceUrl',
             'warning', 'serving', 'notes', 'sections'}
MENU_ITEM_KEYS = {'name', 'nameOriginal', 'desc', 'price', 'priceText', 'unit', 'portion', 'pieces', 'origin', 'ageing',
                  'variants', 'extras', 'dietary', 'allergens', 'flags', 'recommended'}
EVENT_KEYS = {'id', 'placeId', 'name', 'date', 'start', 'end', 'type', 'desc', 'where', 'price', 'ticket', 'status',
              'note', 'verified', 'source'}
EVENT_STATUSES = {'confirmed', 'weekly', 'unconfirmed'}
VISIT_KEYS = {'admission', 'priceSummary', 'tickets', 'dates', 'season', 'eventTimes', 'freeDays', 'duration', 'bestTime',
              'indoor', 'weatherDependent', 'winter', 'reservation', 'bookingUrl', 'restrictions', 'costForTwo',
              'dressCode', 'age', 'accessibility', 'priceVerified', 'sources'}
TICKET_KEYS = {'type', 'pricePLN', 'couplePLN', 'includes', 'online', 'walkIn', 'notes'}
ISO_DATE = re.compile(r'^\d{4}-\d{2}-\d{2}$')
CLOCK = re.compile(r'^([01]\d|2[0-3]):[0-5]\d$')
MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

# Shopping-centre directories (app/data/shops/<place id>.json, written by shops.py; SCHEMA.md → Shopping directories)
SHOPS_KEYS = {'format', 'placeId', 'name', 'short', 'type', 'zoned', 'address', 'hours', 'website', 'maps', 'pageLabel',
              'levels', 'notes', 'stores'}
STORE_KEYS = {'id', 'name', 'category', 'sub', 'desc', 'levels', 'unit', 'unitText', 'pages', 'website', 'taxFree',
              'taxFreeSome', 'taxFreeText', 'deal', 'dealHeadline', 'dealScope', 'ends', 'endsOnly', 'endsPart', 'promo',
              'conditions', 'sources', 'status', 'checked', 'outlet'}
TAX_FREE = {'branch', 'brand', 'unk', 'na'}  # verified at this branch / brand level only / unknown / not applicable
DEALS = {'yes', 'maybe', 'online', 'campaign', 'expired', 'none', 'na'}


def check_shops(pid, data, by_id):
    """One shopping directory against its place: format, store count, enums, levels, links."""
    errors = []
    err = lambda m: errors.append(f'shops/{pid}.json: {m}')
    if set(data) - SHOPS_KEYS:
        err(f'unknown field(s) {sorted(set(data) - SHOPS_KEYS)}')
    if data.get('format') != SHOPS_FORMAT:
        err(f'format must be "{SHOPS_FORMAT}" (use shops.py)')
    if data.get('placeId') != pid or pid not in by_id:
        err('placeId must match the file name and an existing place')
    stores = data.get('stores') or []
    if by_id.get(pid, {}).get('shops') != len(stores):
        err(f'the place\'s "shops" must be {len(stores)}, the number of stores')
    levels = {lv.get('id') for lv in data.get('levels', [])} | {'u'}  # u = floor or zone unknown
    ids = set()
    for s in stores:
        who = f'store {s.get("id")!r}'
        if set(s) - STORE_KEYS:
            err(f'{who}: unknown field(s) {sorted(set(s) - STORE_KEYS)}')
        if not ID_RE.match(str(s.get('id', ''))) or s['id'] in ids:
            err(f'{who}: needs a unique slug id')
        ids.add(s.get('id'))
        if not s.get('name') or not s.get('category'):
            err(f'{who}: needs a name and a category')
        if s.get('taxFree') not in TAX_FREE:
            err(f'{who}: taxFree must be one of {", ".join(sorted(TAX_FREE))}')
        if s.get('deal') not in DEALS:
            err(f'{who}: deal must be one of {", ".join(sorted(DEALS))}')
        if s.get('deal') == 'yes' and not s.get('dealHeadline'):
            err(f'{who}: a confirmed deal needs its dealHeadline')
        if not s.get('levels') or set(s['levels']) - levels:
            err(f'{who}: levels must be ids from the centre\'s levels (or "u")')
        for k in ('ends', 'checked'):
            if k in s and not ISO_DATE.match(s[k]):
                err(f'{who}: {k} must be YYYY-MM-DD')
        urls = [s.get('website'), *s.get('pages', []), *(x.get('url') for x in s.get('sources', []))]
        if any(u and not re.match(r'^https?://', u) for u in urls):
            err(f'{who}: links must be http(s) URLs')
    return errors


def menu_unit(unit):
    """Research price units -> (unit shown after the price, portion text). 'per100g' -> ('100 g', None)."""
    u = (unit or '').strip()
    if not u or u in ('portion', 'extra') or u.startswith(('single price', 'surcharge')):
        return None, None
    if u == 'portion (for 2)':
        return None, 'for 2'
    if u.startswith('per serving'):
        return None, u[len('per serving'):].strip(' ()')
    if '×' in u:
        return None, u
    m = re.match(r'^per[\s-]*(.+)$', u)
    u = m.group(1) if m else u
    return re.sub(r'^(\d+)\s*(g|ml|l)\b', r'\1 \2', u), None


def _pairs(values, label_key):
    out = []
    for v in values or []:
        if isinstance(v, dict) and v.get(label_key) or (isinstance(v, dict) and v.get('name')):
            entry = {'name': v.get(label_key) or v.get('name')}
            if isinstance(v.get('price'), (int, float)):
                entry['price'] = v['price']
            elif v.get('price') not in (None, ''):
                entry['priceText'] = str(v['price'])
            out.append(entry)
    return out


def normalize_menu(raw):
    """Any research menu (krakow-menu/1, the sushi/Italian format, the steak format) -> krakow-menu/2.
    Keeps sections in order, English and original names, prices in PLN, units, portions, pieces, variants, extras,
    dietary and allergen notes, flags and recommendations. Drops research-only fields (photo paths, usage notes)."""
    src = raw.get('source') or {}
    steak = 'schemaVersion' in raw
    notes = raw.get('notes') or []
    notes = [notes] if isinstance(notes, str) else list(notes)
    if src.get('notes'):
        notes.insert(0, src['notes'])
    if raw.get('branchNotes'):
        notes.append(raw['branchNotes'])
    legend = raw.get('legend')
    if isinstance(legend, dict):
        notes.append('Menu symbols: ' + '; '.join(f'{k} = {v}' for k, v in legend.items()))
    elif legend:
        notes.append(f'Menu symbols: {legend}' if isinstance(legend, str) else 'Menu symbols: ' + '; '.join(map(str, legend)))
    if steak and raw.get('completeness'):
        notes.insert(0, f"Coverage: {raw['completeness']}")
    if 'complete' in src:
        status = 'complete' if src['complete'] else 'partial'
    elif raw.get('status'):
        status = raw['status']
    else:
        status = 'complete' if str(raw.get('completeness', '')).lower().startswith('complete') else 'partial'
    serving = raw.get('servingHours')
    if isinstance(serving, dict):
        serving = ' · '.join(f'{k.capitalize()}: {v}' for k, v in serving.items() if k != 'note' and v) or serving.get('note')
    sections = []
    for sec in raw.get('sections', []):
        items = []
        for it in sec.get('items', []):
            item = {'name': it.get('name'),
                    'nameOriginal': it.get('nameOriginal') or it.get('namePl'),
                    'desc': it.get('desc')}
            if it.get('includes'):
                item['desc'] = f"{item['desc'] or ''} Includes: {it['includes']}".strip()
            if isinstance(it.get('price'), (int, float)):
                item['price'] = it['price']
            item['priceText'] = it.get('priceText')
            unit, portion = menu_unit(it.get('unit'))
            item['unit'] = unit if 'price' in item else None
            item['portion'] = it.get('portion') or it.get('size') or it.get('weight') or portion
            item['pieces'] = it.get('pieces')
            item['origin'] = it.get('origin')
            item['ageing'] = it.get('ageing')
            item['variants'] = _pairs(it.get('variants') or it.get('options'), 'label')
            item['extras'] = _pairs(it.get('extras'), 'label')
            item['dietary'] = it.get('dietary')
            item['allergens'] = it.get('allergens')
            item['flags'] = it.get('flags')
            item['recommended'] = it.get('recommended') is True or None
            items.append(clean(item))
        sections.append(clean({'title': sec.get('title') or sec.get('name'), 'titleOriginal': sec.get('titleOriginal') or sec.get('namePl'),
                               'note': sec.get('note'), 'items': items}))
    menu = {
        'format': MENU_FORMAT,
        'placeIds': raw.get('placeIds') or [raw.get('placeId')],
        'name': raw.get('business') or raw.get('name'),
        'title': raw.get('title'),
        'status': status,
        'menuDate': src.get('menuDate'),
        'dateNote': src.get('validity'),
        'verified': src.get('verified') or src.get('retrieved'),
        'sourceUrl': src.get('url') if is_https(src.get('url')) or str(src.get('url', '')).startswith('http://') else None,
        'serving': serving,
        'notes': notes,
        'sections': sections,
    }
    return clean(menu)


def auto_warning(menu):
    """A short caution for an undated menu or one dated more than four months before it was checked."""
    date, checked = menu.get('menuDate'), menu.get('verified', '')
    if not date:
        return None if menu.get('dateNote') else 'Undated menu: prices and dishes may have changed.'
    if re.match(r'^\d{4}-\d{2}', date) and re.match(r'^\d{4}-\d{2}', checked):
        months = (int(checked[:4]) - int(date[:4])) * 12 + int(checked[5:7]) - int(date[5:7])
        if months > 4:
            return f'Menu from {MONTHS[int(date[5:7]) - 1]} {date[:4]}: prices and dishes may have changed.'
    return None


def mark_recommended(menu, places):
    """Stars menu items whose name matches one of the place's recommended items (same name, accents and case ignored)."""
    strip = lambda t: re.sub(r'\s*\([^)]*\)', '', fold(t)).strip()
    wanted = {strip(i['name']) for p in places if p.get('id') in menu['placeIds'] for i in p.get('items', [])}
    n = 0
    for sec in menu['sections']:
        for item in sec['items']:
            if not item.get('recommended') and ({strip(item['name']), strip(item.get('nameOriginal', ''))} & wanted):
                item['recommended'] = True
                n += 1
    return n


def check_menu(key, menu, place_ids):
    errors, warnings = [], []
    err = lambda m: errors.append(f'menus/{key}.json: {m}')
    if set(menu) - MENU_KEYS:
        err(f'unknown field(s) {sorted(set(menu) - MENU_KEYS)}')
    if menu.get('format') != MENU_FORMAT:
        err(f'format must be "{MENU_FORMAT}" (use the menu command)')
    if menu.get('status') not in ('complete', 'partial'):
        err('status must be "complete" or "partial"')
    if not ISO_DATE.match(str(menu.get('verified', ''))):
        err('verified must be the date the menu was checked (YYYY-MM-DD)')
    for pid in menu.get('placeIds', []):
        if pid not in place_ids:
            warnings.append(f'menus/{key}.json: place "{pid}" is not in the dataset')
    if not menu.get('sections'):
        err('has no sections')
    for sec in menu.get('sections', []):
        if not sec.get('title') or not sec.get('items'):
            err(f'section "{sec.get("title")}" needs a title and items')
        for it in sec.get('items', []):
            if set(it) - MENU_ITEM_KEYS or not it.get('name'):
                err(f'item {it.get("name")!r}: needs a name; unknown field(s) {sorted(set(it) - MENU_ITEM_KEYS)}')
            if 'price' in it and not isinstance(it['price'], (int, float)):
                err(f'item {it.get("name")!r}: price must be a number (PLN); use priceText for ranges')
    return errors, warnings


def check_extras(places, dev):
    """Menus, events and visitor info, checked against the places they belong to."""
    errors, warnings = [], []
    by_id = {p.get('id'): p for p in places}
    menu_keys = {p['menu'] for p in places if p.get('menu')}
    if MENUS.is_dir() and not dev:
        for f in sorted(MENUS.glob('*.json')):
            e, w = check_menu(f.stem, load_json(f), by_id)
            errors += e
            warnings += w
            if f.stem not in menu_keys:
                warnings.append(f'unused menu file app/data/menus/{f.name}')

    ep = events_path(dev)
    events = load_json(ep) if ep.is_file() else []
    ids = set()
    for ev in events:
        who = f'events: {ev.get("id")}'
        if set(ev) - EVENT_KEYS:
            errors.append(f'{who}: unknown field(s) {sorted(set(ev) - EVENT_KEYS)}')
        if not ev.get('id') or ev['id'] in ids:
            errors.append(f'{who}: needs a unique id')
        ids.add(ev.get('id'))
        if ev.get('placeId') not in by_id:
            errors.append(f'{who}: placeId "{ev.get("placeId")}" is not a place')
        if not ev.get('name') or not ISO_DATE.match(str(ev.get('date', ''))):
            errors.append(f'{who}: needs a name and a date (YYYY-MM-DD)')
        for k in ('start', 'end'):
            if k in ev and not CLOCK.match(str(ev[k])):
                errors.append(f'{who}: {k} must be HH:MM (24 h, Kraków time)')
        if ev.get('status') not in EVENT_STATUSES:
            errors.append(f'{who}: status must be one of {", ".join(sorted(EVENT_STATUSES))}')
        for k in ('ticket', 'source'):
            if k in ev and not is_https(ev[k]):
                errors.append(f'{who}: {k} must be https://')

    vp = visit_path(dev)
    visit = load_json(vp).get('places', {}) if vp.is_file() else {}
    for pid, v in visit.items():
        who = f'visit: {pid}'
        if not by_id.get(pid, {}).get('visit'):
            errors.append(f'{who}: the place is missing or has no "visit": true')
        if set(v) - VISIT_KEYS:
            errors.append(f'{who}: unknown field(s) {sorted(set(v) - VISIT_KEYS)}')
        for t in v.get('tickets', []):
            if set(t) - TICKET_KEYS or not t.get('type'):
                errors.append(f'{who}: tickets need a type; allowed fields {sorted(TICKET_KEYS)}')
            for k in ('pricePLN', 'couplePLN'):
                if t.get(k) is not None and not isinstance(t[k], (int, float)):
                    errors.append(f'{who}: {k} must be a number or null (unknown)')
        if v.get('bookingUrl') and not is_https(v['bookingUrl']):
            errors.append(f'{who}: bookingUrl must be https://')
    for p in places:
        if p.get('visit') and p['id'] not in visit:
            errors.append(f'{p["id"]}: "visit": true but data/visit.json has no entry')

    if not dev:
        files = sorted(SHOPS.glob('*.json')) if SHOPS.is_dir() else []
        for f in files:
            errors += check_shops(f.stem, load_json(f), by_id)
        for p in places:
            if p.get('shops') and not (SHOPS / f'{p["id"]}.json').is_file():
                errors.append(f'{p["id"]}: "shops" is set but app/data/shops/{p["id"]}.json does not exist')
    return errors, warnings


# ---------- Commands ----------

def check_welcome():
    """Welcome photos listed in trip.json exist, follow the naming rule and are sharp enough for a phone."""
    from PIL import Image
    errors = []
    for ph in load_json(TRIP).get('welcome', []):
        src = ph.get('src', '')
        if not re.match(r'^welcome/\d{2}-[0-9a-f]{8}\.webp$', src) or not ph.get('credit'):
            errors.append(f'welcome photo "{src}" needs src welcome/NN-xxxxxxxx.webp and a credit (use the welcome command)')
        elif not (APP / src).is_file():
            errors.append(f'welcome photo app/{src} is missing')
        elif Image.open(APP / src).height < WELCOME_MIN_H:
            errors.append(f'welcome photo app/{src} is under {WELCOME_MIN_H} px tall (a preview, not a licensed original?)')
    return errors


def cmd_validate(args):
    cats = load_categories()
    places = load_json(dataset_path(args.dev))
    errors, warnings = check_dataset(places, cats, args.dev)
    e, w = check_extras(places, args.dev)
    errors += e
    warnings += w
    if not args.dev:
        errors += check_welcome()
    report(errors, warnings)
    print(f'{dataset_path(args.dev).relative_to(ROOT).as_posix()}: {len(places)} places, '
          f'{len(errors)} errors, {len(warnings)} warnings')
    return 1 if errors else 0


def cmd_upsert(args):
    cats = load_categories()
    path = dataset_path(args.dev)
    places = load_json(path)
    incoming = load_json(args.input)
    incoming = incoming if isinstance(incoming, list) else [incoming]
    by_id = {p['id']: i for i, p in enumerate(places)}
    result = [dict(p) for p in places]
    summary = {'added': [], 'updated': [], 'unchanged': [], 'rejected': []}

    for raw in incoming:
        rec = normalize(raw)
        label = rec.get('id') or rec.get('name') or '(no name)'
        if rec.get('id') in by_id:  # update an existing place: its id (and favorites) stay
            i = by_id[rec['id']]
            merged = merge(result[i], rec)
            errors, _ = check_record(merged, cats, args.dev)
            if errors:
                summary['rejected'].append((label, errors))
            elif merged == result[i]:
                summary['unchanged'].append(label)
            else:
                result[i] = merged
                summary['updated'].append(label)
            continue
        dup = next((p for p in result if same_place(p, rec)), None)
        if dup:
            summary['rejected'].append((label, [
                f'looks like existing place "{dup["id"]}" ({dup.get("address", "no address")}). '
                f'Same place: add "id": "{dup["id"]}" to update it. A different branch: give its own exact address and coordinates.']))
            continue
        rec.setdefault('id', new_id(rec, set(by_id)))
        rec = {'id': rec['id'], **{k: v for k, v in rec.items() if k != 'id'}}
        errors, _ = check_record(rec, cats, args.dev)
        if errors:
            summary['rejected'].append((label, errors))
            continue
        by_id[rec['id']] = len(result)
        result.append(rec)
        summary['added'].append(rec['id'])

    for kind in ('added', 'updated', 'unchanged'):
        if summary[kind]:
            print(f'{kind}: {", ".join(summary[kind])}')
    for label, errors in summary['rejected']:
        print(f'rejected: {label}')
        for e in errors:
            print(f'    {e}')
    if summary['rejected']:
        print('Nothing was written. Fix the rejected records and run again (re-running is safe).')
        return 1
    if args.dry_run:
        print('Dry run: nothing was written.')
        return 0
    if summary['added'] or summary['updated']:
        write_json_atomic(path, result)
        print(f'Wrote {path.relative_to(ROOT).as_posix()} ({len(result)} places).')
    return 0


def encode(img, spec):
    """Resized WebP bytes under the size cap (quality steps down as needed). No metadata is written.
    A very grainy photo still over the cap at the lowest quality is made 15 % smaller until it fits (never under half the edge)."""
    from PIL import Image
    edge, qualities, cap = spec
    im = img.copy()
    im.thumbnail((edge, edge), Image.LANCZOS)
    for q in qualities:
        buf = io.BytesIO()
        im.save(buf, 'WEBP', quality=q, method=6)
        if buf.tell() <= cap:
            break
    while buf.tell() > cap and max(im.size) > edge // 2:
        im.thumbnail((int(max(im.size) * 0.85),) * 2, Image.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, 'WEBP', quality=qualities[-1], method=6)
    return buf.getvalue()


def prepare(path):
    """Opens an image upright, in sRGB, without alpha. Metadata (EXIF, GPS) is dropped on save."""
    from PIL import Image, ImageCms, ImageOps
    try:  # iPhone HEIC photos need the optional pillow-heif package
        from pillow_heif import register_heif_opener
        register_heif_opener()
    except ImportError:
        pass
    im = ImageOps.exif_transpose(Image.open(path))
    icc = im.info.get('icc_profile')
    if icc:
        try:
            im = ImageCms.profileToProfile(im.convert('RGB'), ImageCms.ImageCmsProfile(io.BytesIO(icc)),
                                           ImageCms.createProfile('sRGB'), outputMode='RGB')
        except Exception:  # unreadable profile: keep the pixels as they are
            pass
    if im.mode in ('RGBA', 'LA', 'P'):
        im = im.convert('RGBA')
        flat = Image.new('RGB', im.size, (255, 255, 255))
        flat.paste(im, mask=im.split()[-1])
        im = flat
    return im.convert('RGB')


IMAGE_EXT = {'.jpg', '.jpeg', '.png', '.webp', '.heic', '.tif', '.tiff', '.bmp'}


def cmd_photos(args):
    path = dataset_path(args.dev)
    places = load_json(path)
    place = next((p for p in places if p.get('id') == args.place_id), None)
    if not place:
        print(f'No place with id "{args.place_id}". Add the place with upsert first.')
        return 1
    files = []
    for f in map(Path, args.images):
        files += sorted(x for x in f.iterdir() if x.suffix.lower() in IMAGE_EXT) if f.is_dir() else [f]
    if not files:
        print('No images found.')
        return 1
    if not args.credit:
        print('--credit is required (for example "Own photo" or "@handle on Instagram, used with permission").')
        return 1

    rel, folder = photo_prefix(args.dev, args.place_id)
    folder.mkdir(parents=True, exist_ok=True)
    known = {ph.get('hash'): ph['src'] for ph in place.get('photos', []) if ph.get('hash')}
    used = [int(m.group(1)) for f in folder.iterdir() if (m := re.match(r'^(\d+)-', f.name))]
    number = max(used, default=0)
    staged, entries = [], []
    tmp = Path(tempfile.mkdtemp(dir=folder.parent, prefix='.tmp-'))
    try:
        for f in files:
            digest = hashlib.sha256(f.read_bytes()).hexdigest()[:16]
            if digest in known:
                print(f'skipped {f.name}: already imported as {known[digest]}')
                continue
            try:
                im = prepare(f)
            except Exception as e:
                hint = ' For HEIC run: pip install pillow-heif' if f.suffix.lower() == '.heic' else ''
                print(f'ERROR {f.name}: not a readable image ({e}).{hint} Nothing was written.')
                return 1
            if max(im.size) < MIN_SOURCE_EDGE:
                print(f'  warning: {f.name} is only {im.size[0]}x{im.size[1]} px; it may look soft when enlarged')
            number += 1
            name = f'{number:02d}-{digest[:8]}'  # the hash makes a replaced photo a new URL, so no cache keeps the old one
            for suffix, spec in (('', LARGE), ('-sm', SMALL)):
                data = encode(im, spec)
                (tmp / f'{name}{suffix}.webp').write_bytes(data)
                staged.append((tmp / f'{name}{suffix}.webp', folder / f'{name}{suffix}.webp'))
            entry = {'src': f'{rel}{name}.webp', 'credit': args.credit}
            if args.caption:
                entry['caption'] = args.caption
            if args.source_url:
                entry['sourceUrl'] = args.source_url
            entry['hash'] = digest
            entries.append(entry)
            known[digest] = entry['src']
            sizes = '/'.join(f'{(tmp / f"{name}{s}.webp").stat().st_size // 1000} KB' for s in ('', '-sm'))
            print(f'{f.name} -> {entry["src"]} ({sizes})')
        if not entries:
            print('Nothing new to import.')
            return 0
        for src, dst in staged:
            shutil.move(str(src), str(dst))
        place['photos'] = place.get('photos', []) + entries
        write_json_atomic(path, places)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print(f'Added {len(entries)} photo(s) to {args.place_id}. Add captions with upsert '
          f'({{"id": "{args.place_id}", "photos": [{{"src": "...", "caption": "..."}}]}}), then run validate.')
    return 0


def portrait_box(w, h, focus, aspect=WELCOME_ASPECT):
    """Crop box (left, top, right, bottom) of the given width/height ratio, centred on focus (0-1 across) where it fits."""
    if w / h > aspect:
        cw = round(h * aspect)
        left = min(max(round(focus * w - cw / 2), 0), w - cw)
        return left, 0, left + cw, h
    ch = round(w / aspect)
    top = (h - ch) // 2
    return 0, top, w, top + ch


def cmd_welcome(args):
    """Replaces the welcome slideshow with these photos, in this order."""
    n = len(args.images)
    credits = args.credit if args.credit and len(args.credit) > 1 else (args.credit or []) * n
    urls = args.source_url or [None] * n
    if len(credits) != n or len(urls) != n:
        print('--credit is required: one for all photos or one per photo (author and license, e.g. "Jan Kowalski · CC BY-SA 4.0"). '
              '--source-url, if given, needs one per photo.')
        return 1
    focus = args.focus or [0.5] * len(args.images)
    if len(focus) != len(args.images) or not all(0 <= f <= 1 for f in focus):
        print('--focus needs one value from 0 (left edge) to 1 (right edge) per photo.')
        return 1
    folder = APP / 'welcome'
    out = []
    for i, (f, fx) in enumerate(zip(map(Path, args.images), focus), 1):
        try:
            im = prepare(f)
        except Exception as e:
            print(f'ERROR {f.name}: not a readable image ({e}). Nothing was written.')
            return 1
        box = portrait_box(*im.size, fx)
        crop_h = box[3] - box[1]
        if crop_h < WELCOME_MIN_H and not args.allow_small:
            print(f'ERROR {f.name}: {im.size[0]}x{im.size[1]} px is too small for a full-screen phone photo '
                  f'(needs {WELCOME_MIN_H} px tall; it would be upscaled). Use the full-size licensed download. Nothing was written.')
            return 1
        data = encode(im.crop(box), WELCOME)  # never enlarged: thumbnail() only shrinks
        out.append((f'{i:02d}-{hashlib.sha256(data).hexdigest()[:8]}.webp', data, f.name, box))
    folder.mkdir(exist_ok=True)
    for name, data, source, box in out:
        (folder / name).write_bytes(data)
        print(f'{source} -> app/welcome/{name} (crop {box[2] - box[0]}x{box[3] - box[1]}, {len(data) // 1000} KB)')
    trip = load_json(TRIP)
    trip['welcome'] = [{'src': f'welcome/{name}', 'credit': c, **({'sourceUrl': u} if u else {})}
                       for (name, *_), c, u in zip(out, credits, urls)]
    write_json_atomic(TRIP, trip)
    keep = {name for name, *_ in out}
    for old in folder.glob('*.webp'):
        if old.name not in keep:
            old.unlink()
    if args.allow_small:
        print('PREVIEW ONLY: undersized photos were allowed. validate will fail until they are replaced; do not publish.')
    return 0


def cmd_remove_photo(args):
    path = dataset_path(args.dev)
    places = load_json(path)
    place = next((p for p in places if p.get('id') == args.place_id), None)
    rel, folder = photo_prefix(args.dev, args.place_id)
    prefix = f'{rel}{int(args.number):02d}-'
    src = next((ph['src'] for ph in (place or {}).get('photos', []) if ph.get('src', '').startswith(prefix)), None)
    if not src:
        print(f'Photo {args.number} is not a photo of "{args.place_id}".')
        return 1
    place['photos'] = [ph for ph in place['photos'] if ph.get('src') != src]
    for item in place.get('items', []):
        if item.get('photo') == src:
            del item['photo']
            print(f'  item "{item["name"]}" no longer has a photo')
    write_json_atomic(path, places)
    for f in (APP / src, APP / src.replace('.webp', '-sm.webp')):
        f.unlink(missing_ok=True)
    print(f'Removed {src}. A replacement gets a new file name, so no phone keeps showing the old file.')
    return 0


def cmd_menu(args):
    """Normalizes a research menu and writes app/data/menus/<key>.json; sets `menu` on every place it lists."""
    path = dataset_path(args.dev)
    places = load_json(path)
    menu = normalize_menu(load_json(args.input))
    key = args.key or menu['placeIds'][0]
    if args.warning is not None:
        menu['warning'] = args.warning
    elif auto_warning(menu):
        menu['warning'] = auto_warning(menu)
    menu = clean(menu)
    starred = mark_recommended(menu, places)
    menu = {k: menu[k] for k in ['format', 'placeIds', 'name', 'title', 'status', 'menuDate', 'dateNote', 'verified',
                                 'sourceUrl', 'warning', 'serving', 'notes', 'sections'] if k in menu}
    errors, warnings = check_menu(key, menu, {p['id'] for p in places})
    report(errors, warnings)
    if errors:
        print('Nothing was written.')
        return 1
    MENUS.mkdir(parents=True, exist_ok=True)
    out = MENUS / f'{key}.json'
    text = json.dumps(menu, ensure_ascii=False, separators=(',', ':')) + '\n'  # compact: fetched on demand over the network
    out.write_text(text, encoding='utf-8', newline='\n')
    linked = [p['id'] for p in places if p['id'] in menu['placeIds']]
    for p in places:
        if p['id'] in linked:
            p['menu'] = key
    write_json_atomic(path, places)
    items = sum(len(s['items']) for s in menu['sections'])
    print(f'{out.relative_to(ROOT).as_posix()}: {len(menu["sections"])} sections, {items} items, {menu["status"]}, '
          f'{len(text) // 1000} KB, {starred} recommended item(s) starred; linked to {", ".join(linked) or "no place yet"}')
    return 0


def http_get(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'krakow-travel-import/1.0 (personal trip app)'})
    with urllib.request.urlopen(req, timeout=15) as res:
        return res.status, res.read()


def cmd_verify(args):
    places = load_json(dataset_path(args.dev))
    targets = places if args.all else [p for p in places if p.get('id') == args.place_id]
    if not targets:
        print('No matching place.')
        return 1
    problems = 0
    for p in targets:
        if p.get('address'):
            query = p['address'] if 'krak' in fold(p['address']) else f"{p['address']}, Kraków"
            url = 'https://nominatim.openstreetmap.org/search?' + urllib.parse.urlencode({'q': query, 'format': 'jsonv2', 'limit': 1})
            try:
                found = json.loads(http_get(url)[1])
            except Exception as e:
                found = None
                print(f'{p["id"]}: address lookup failed ({e})')
            if found:
                d = distance_m(p, {'lat': float(found[0]['lat']), 'lng': float(found[0]['lon'])})
                ok = d <= 75
                problems += not ok
                print(f'{p["id"]}: address is {d:.0f} m from the coordinates {"(ok)" if ok else "-- CHECK the coordinates"}')
            elif found is not None:
                print(f'{p["id"]}: OpenStreetMap does not know "{query}"; check the pin on a map by hand')
            time.sleep(1.1)  # Nominatim allows 1 request per second
        if args.links:
            urls = list(p.get('links', {}).values()) + [s['url'] for s in p.get('sources', [])] + \
                [i['link'] for i in p.get('items', []) if i.get('link')]
            for u in urls:
                try:
                    status = http_get(u)[0]
                except Exception as e:
                    status = getattr(e, 'code', str(e))
                lenient = 'instagram.com' in u  # Instagram often refuses scripts; check it by hand
                bad = status != 200 and not lenient
                problems += bad
                print(f'  {"BROKEN " if bad else ""}{status} {u}{" (Instagram: open it by hand to confirm)" if lenient and status != 200 else ""}')
    return 1 if problems else 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    v = sub.add_parser('validate')
    u = sub.add_parser('upsert')
    u.add_argument('input')
    u.add_argument('--dry-run', action='store_true')
    ph = sub.add_parser('photos')
    ph.add_argument('place_id')
    ph.add_argument('images', nargs='+')
    ph.add_argument('--credit')
    ph.add_argument('--caption')
    ph.add_argument('--source-url')
    rm = sub.add_parser('remove-photo')
    rm.add_argument('place_id')
    rm.add_argument('number')
    ve = sub.add_parser('verify')
    ve.add_argument('place_id', nargs='?')
    ve.add_argument('--all', action='store_true')
    ve.add_argument('--links', action='store_true')
    mn = sub.add_parser('menu')
    mn.add_argument('input', help='a menu-en.json from a research package (any of its formats) or a krakow-menu/2 file')
    mn.add_argument('--key', help='file name in app/data/menus/ (default: the first place id); branches share one file')
    mn.add_argument('--warning', help='caution shown above the menu (default: worked out from the menu date; "" for none)')
    for p in (v, u, ph, rm, ve, mn):
        p.add_argument('--dev', action='store_true', help='work on the test dataset (app/dev/)')
    w = sub.add_parser('welcome')
    w.add_argument('images', nargs='+')
    w.add_argument('--credit', nargs='+', help='author and license: one for all photos, or one per photo')
    w.add_argument('--source-url', nargs='+', help='per photo: the page with its license (shown as the credit link)')
    w.add_argument('--focus', nargs='+', type=float, help='per photo: where the subject is, 0 = left edge, 1 = right edge')
    w.add_argument('--allow-small', action='store_true', help='local preview with undersized images; never publish')
    args = ap.parse_args(argv)
    sys.stdout.reconfigure(encoding='utf-8')
    return {'validate': cmd_validate, 'upsert': cmd_upsert, 'photos': cmd_photos, 'welcome': cmd_welcome,
            'remove-photo': cmd_remove_photo, 'verify': cmd_verify, 'menu': cmd_menu}[args.cmd](args)


if __name__ == '__main__':
    sys.exit(main())
