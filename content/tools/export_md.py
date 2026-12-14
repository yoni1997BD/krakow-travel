#!/usr/bin/env python3
"""Builds the trip's planning folder from the app's active data: one complete export plus per-topic files.

    python content/tools/export_md.py [output-folder]

Default folder: ../Travel Itinerary Planning (outside the repo, so nothing in it is ever deployed). It writes:

    Complete_Data_Export.md   everything; the authoritative reference
    Attractions.md, Restaurants.md, Cafes_Bakeries.md, Nightlife.md, Events.md, Shopping.md   per-topic views
    Menus.md                  the structured menus
    Travel_Overview.md        compact planning view: areas, distances from the stay, nearby places

Reads app/data/ only and never writes there. Photos are left out on purpose. The accommodation is read from
stay.json in the output folder, never from the repo (CLAUDE.md: the stay's address stays out of the repo):
    {"name": "…", "address": "…", "lat": 50.0, "lng": 19.9, "from": "2026-12-15", "to": "2026-12-19"}
After building, it checks every file against the source data, appends the results to the complete export and
exits 1 if a check fails.
"""
import collections
import datetime as dt
import json
import math
import re
import sys
import unicodedata
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'app' / 'data'
DEFAULT_OUT = ROOT.parent / 'Travel Itinerary Planning'


def load(path):
    return json.loads(Path(path).read_text(encoding='utf-8'))


CATS = load(DATA / 'categories.json')
PLACES = load(DATA / 'places.json')
EVENTS = load(DATA / 'events.json')
VISIT = load(DATA / 'visit.json')
TRIP = load(DATA / 'trip.json')
MENUS = {p.stem: load(p) for p in sorted((DATA / 'menus').glob('*.json'))}
CENTRES = {p.stem: load(p) for p in sorted((DATA / 'shops').glob('*.json'))}

COMPLETE, MENUS_MD, OVERVIEW = 'Complete_Data_Export.md', 'Menus.md', 'Travel_Overview.md'
# Per-topic files and the app categories each one covers. Every category is in exactly one file.
TOPICS = {
    'Attractions.md': ('Attractions & Sightseeing', ['attraction']),
    'Restaurants.md': ('Restaurants', ['restaurant']),
    'Cafes_Bakeries.md': ('Cafés, Bakeries, Breakfast & Brunch', ['cafe', 'breakfast']),
    'Nightlife.md': ('Nightlife', ['nightlife']),
    'Events.md': ('Christmas & Events', ['christmas']),
    'Shopping.md': ('Shopping', ['shopping']),
}
FILE_OF_CAT = {cat: f for f, (_, cats) in TOPICS.items() for cat in cats}

# Every field the renderer knows. A field outside these sets fails validation, so nothing is dropped silently.
KNOWN = {
    'place': {'id', 'name', 'category', 'subcategory', 'also', 'address', 'lat', 'lng', 'desc', 'links', 'hours', 'serving',
              'rating', 'reviewCount', 'price', 'notes', 'sources', 'photos', 'items', 'menu', 'visit', 'shops'},
    'links': {'instagram', 'website', 'googleMaps', 'menu', 'reservation'},
    'item': {'name', 'type', 'desc', 'price', 'photo', 'link'},
    'source': {'label', 'url'},
    'event': {'id', 'placeId', 'name', 'date', 'start', 'end', 'type', 'desc', 'where', 'price', 'ticket', 'status', 'note',
              'verified', 'source'},
    'visit': {'admission', 'priceSummary', 'tickets', 'dates', 'season', 'eventTimes', 'freeDays', 'duration', 'bestTime',
              'winter', 'reservation', 'restrictions', 'costForTwo', 'dressCode', 'age', 'accessibility', 'indoor',
              'weatherDependent', 'bookingUrl', 'priceVerified'},
    'ticket': {'type', 'pricePLN', 'couplePLN', 'includes', 'online', 'walkIn', 'notes'},
    'menu': {'format', 'placeIds', 'name', 'title', 'status', 'menuDate', 'dateNote', 'verified', 'sourceUrl', 'warning',
             'serving', 'notes', 'sections'},
    'section': {'title', 'titleOriginal', 'note', 'items'},
    'menuItem': {'name', 'nameOriginal', 'desc', 'price', 'unit', 'priceText', 'portion', 'pieces', 'origin', 'ageing',
                 'variants', 'extras', 'dietary', 'allergens', 'flags', 'recommended'},
    'option': {'name', 'price'},
    'centre': {'format', 'placeId', 'name', 'short', 'type', 'zoned', 'address', 'hours', 'website', 'maps', 'pageLabel',
               'levels', 'notes', 'stores'},
    'level': {'id', 'key', 'label', 'name'},
    'store': {'id', 'name', 'category', 'sub', 'desc', 'levels', 'unit', 'unitText', 'taxFree', 'taxFreeSome', 'taxFreeText',
              'deal', 'dealHeadline', 'dealScope', 'ends', 'endsOnly', 'endsPart', 'promo', 'conditions', 'outlet', 'website',
              'pages', 'sources', 'checked', 'status'},
}

# Labels as the app shows them (app/js/shops.js, visit.js, events.js).
TAX_FREE = {
    'branch': ('Branch verified', 'Confirmed for this store location'),
    'brand': ('Brand level', 'The brand takes part in Poland; this branch is not verified, so ask at the till'),
    'unk': ('Unknown', 'No reliable confirmation found'),
    'na': ('Not applicable', 'Restaurants and services'),
}
TAX_FREE_SHORT = {'branch': 'Verified here', 'brand': 'Brand level', 'unk': 'Unknown', 'na': 'n/a'}
DEAL = {
    'yes': 'Confirmed promotion',
    'maybe': 'Promotion, validity unconfirmed',
    'online': 'Online-only promotion',
    'campaign': 'Holiday campaign, no discount',
    'expired': 'Promotion ended before your trip',
    'none': 'No confirmed promotion',
    'na': 'Promotions not applicable',
}
DEAL_SHORT = {'maybe': 'Validity unconfirmed', 'online': 'Online only', 'campaign': 'Campaign, no discount',
              'expired': 'Ended before the trip', 'none': 'None confirmed', 'na': 'n/a'}
STORE_CATEGORY_ORDER = ['Fashion & Clothing', 'Shoes', 'Sports', 'Bags & Accessories', 'Optics', 'Perfume & Cosmetics',
                        'Drugstore & Personal Care', 'Electronics & Computers', 'Mobile & Accessories', 'Home', 'Books & Gifts',
                        'Supermarkets & Food', 'Restaurants', 'Cafés & Desserts', 'Entertainment & Leisure',
                        'Banks & Currency Exchange', 'Services']
ADMISSION = {'free': 'Free admission', 'free-with-optional-purchases': 'Free entry · purchases optional', 'paid': 'Paid admission'}
EVENT_STATUS = {
    'confirmed': 'Confirmed (announced for that date)',
    'weekly': 'Weekly night · not announced for these dates',
    'unconfirmed': 'Not confirmed (date or time from a single unofficial source)',
}
REEL = re.compile(r'instagram\.com/(?:[\w.]+/)?reels?/[\w-]+', re.I)  # same test as app/js/sheet.js
DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
NA = '*Not available in the current dataset*'

# Travel overview: approximate areas. Not app data: a place takes the nearest reference point within AREA_RADIUS
# (straight line); farther places are "Outer Kraków – <direction from Rynek Główny>"; a 32-xxx postcode is outside
# the city. ponytail: nearest-point areas ignore the river and district borders; draw polygons if that ever matters.
AREAS = [  # an area may have several reference points (same name)
    ('Old Town – Main Square and surroundings', 50.0625, 19.9375),
    ('Old Town – south (Grodzka, Kanonicza) and Wawel', 50.0560, 19.9370),
    ('Starowiślna and Wielopole (south-east edge of the Old Town)', 50.0580, 19.9445),
    ('Kazimierz and Stradom', 50.0515, 19.9440),
    ('Podgórze (Rynek Podgórski, Plac Bohaterów Getta)', 50.0445, 19.9500),
    ('Zabłocie', 50.0485, 19.9620),
    ('Grzegórzki – riverside (Galeria Kazimierz)', 50.0555, 19.9610),
    ('Grzegórzki – Wesoła and Lubicz', 50.0630, 19.9540),
    ('North of the Old Town (Kleparz, Main Station)', 50.0695, 19.9390),
    ('West of the Old Town (Piasek, Nowy Świat, Krasińskiego)', 50.0610, 19.9270),
    ('Dębniki (south bank, opposite Wawel)', 50.0490, 19.9290),
    ('Zwierzyniec (Kościuszki street, Salwator, Kościuszko Mound)', 50.0545, 19.9220),
    ('Zwierzyniec (Kościuszki street, Salwator, Kościuszko Mound)', 50.0545, 19.8980),
    ('Nowa Huta', 50.0740, 20.0440),
]
AREA_RADIUS = 1200
NEARBY_RADIUS = 300
NOTE_KEYS = ('Where', 'Allow', 'Best time', 'December', 'Booking', 'Reservations', 'Check before going',
             'Christmas hidden gem', 'Christmas fair')

# ---------- Markdown helpers ----------

ESC = re.compile(r'([\\`*_\[\]<>~|])')


def _line(line):
    line = re.sub(r'^(\s*)([#+=-])', r'\1\\\2', line)
    return re.sub(r'^(\s*\d+)([.)])(?=\s)', r'\1\\\2', line)


def md(text):
    """Inline text with Markdown punctuation escaped; line breaks become hard breaks."""
    s = ESC.sub(r'\\\1', str(text).strip())
    return '  \n'.join(_line(line) for line in s.split('\n'))


def cell(text):
    return md(text).replace('  \n', '<br>')


def url(u):
    return u.replace(' ', '%20').replace('(', '%28').replace(')', '%29').replace('<', '%3C').replace('>', '%3E')


def link(label, u):
    if isinstance(u, str) and re.match(r'https?://', u):
        return f'[{md(label)}]({url(u)})'
    return md(f'{label}: {u}')


def anchor(aid):
    return f'<a id="{aid}"></a>'


def fold(text):
    s = str(text).lower().replace('ł', 'l')
    return ''.join(c for c in unicodedata.normalize('NFD', s) if not unicodedata.combining(c))


def slug(text):
    return re.sub(r'[^a-z0-9]+', '-', fold(text)).strip('-')


def day_label(iso):
    d = dt.date.fromisoformat(iso)
    return f'{DAYS[d.weekday()]} {d.day} {MONTHS[d.month - 1]} {d.year}'


def zl(value):
    """The app's price format (app/js/sheet.js fmtPrice): a number or a bare range gets "zł"."""
    if isinstance(value, (int, float)) or re.fullmatch(r'[\d\s.,–-]+', str(value)):
        return f'{value} zł'
    return str(value)


def num(n):
    return f'{n:,}'


def metres(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a['lat'], a['lng'], b['lat'], b['lng']))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * 6371000 * math.asin(math.sqrt(h))


def walk_minutes(m):
    return max(1, round(m * 1.25 / 80))  # app/js/geo.js walkMinutes


def fmt_dist(m):
    return f'{m:.0f} m' if m < 1000 else f'{m / 1000:.1f} km'


# ---------- Categories ----------

CAT = {c['id']: c for c in CATS}
SUB = {(c['id'], s['id']): s for c in CATS for s in c.get('subcategories', [])}
BY_ID = {p['id']: p for p in PLACES}


def cls_label(cls):
    cat, _, sub = cls.partition('/')
    return CAT[cat]['label'] + (f' › {SUB[(cat, sub)]["label"]}' if sub else '')


def primary(p):
    return p['category'] + (f'/{p["subcategory"]}' if p.get('subcategory') else '')


def classes(p):
    return [primary(p)] + p.get('also', [])


def in_cat(p, cat, sub=None):
    for c in classes(p):
        c_cat, _, c_sub = c.partition('/')
        if c_cat == cat and (sub is None or c_sub == sub):
            return True
    return False


def home_cls(p, cats):
    """The classification under which a file covering `cats` gives the place its full entry (primary first)."""
    return next((c for c in classes(p) if c.partition('/')[0] in cats), None)


def file_of(p):
    return FILE_OF_CAT[p['category']]


def by_name(places):
    return sorted(places, key=lambda p: fold(p['name']))


def place_link(pid):
    return f'[{md(BY_ID[pid]["name"])}](#place-{pid})' if pid in BY_ID else md(pid)


EVENTS_AT = collections.defaultdict(list)
for _e in EVENTS:
    EVENTS_AT[_e['placeId']].append(_e)


def ev_key(e):
    return (e['date'], e.get('start') or '')


def minutes(t):
    h, m = t.split(':')
    return int(h) * 60 + int(m)


def ev_time(e):
    if not e.get('start'):
        return 'all day'
    if not e.get('end'):
        return f'from {e["start"]}'
    nxt = ' (ends the next day)' if minutes(e['end']) <= minutes(e['start']) else ''
    return f'{e["start"]}–{e["end"]}{nxt}'


def ev_when(e):
    return f'{day_label(e["date"])} · {ev_time(e)}'


def menu_counts(m):
    return sum(len(s['items']) for s in m['sections']), len(m['sections'])


def reels_of(p):
    return [s for s in p.get('sources', []) if REEL.search(s.get('url', ''))]


def map_links(p):
    """(label, url) for Google Maps and Apple Maps, as the place sheet builds them (app/js/geo.js)."""
    g = p.get('links', {}).get('googleMaps')
    if g:
        out = [('Google Maps', g)]
    else:
        q = f'{p["name"]}, {p["address"]}' if p.get('address') else f'{p["lat"]},{p["lng"]}'
        out = [('Google Maps (search link the app builds from name and address; no place link in the dataset)',
                'https://www.google.com/maps/search/?api=1&query=' + quote(q, safe=''))]
    out.append(('Apple Maps (walking directions the app builds from the coordinates)',
                f'https://maps.apple.com/directions?destination={p["lat"]},{p["lng"]}&mode=walking'))
    return out


# ---------- Place entry ----------

def visit_lines(v):
    title = 'Tickets & Visitor Info' if v.get('tickets') or v.get('admission') or v.get('bookingUrl') else 'Good to Know'
    out = [f'**{title}:**', '']
    badge = ADMISSION.get(v.get('admission'))
    if badge or v.get('priceSummary'):
        out.append('- **Admission:** ' + ' · '.join(md(x) for x in (badge, v.get('priceSummary')) if x))
    for t in v.get('tickets', []):
        price = f'{t["pricePLN"]} zł' if isinstance(t.get('pricePLN'), (int, float)) else 'price not published'
        bits = [price]
        if isinstance(t.get('couplePLN'), (int, float)):
            bits.append(f'{t["couplePLN"]} zł for two')
        if t.get('includes'):
            bits.append(f'includes: {t["includes"]}')
        how = [w for w, ok in (('online', t.get('online') is True), ('at the door', t.get('walkIn') is True),
                               ('no walk-in', t.get('walkIn') is False), ('not online', t.get('online') is False)) if ok]
        if how:
            bits.append('tickets: ' + ', '.join(how))
        if t.get('notes'):
            bits.append(t['notes'])
        out.append(f'- **Ticket – {md(t.get("type", "Ticket"))}:** ' + ' · '.join(md(b) for b in bits))
    d = v.get('dates') or {}
    if d.get('start'):
        out.append(f'- **Dates:** {d["start"]}' + (f' – {d["end"]}' if d.get('end') and d['end'] != d['start'] else ''))
    setting = [v['indoor'].capitalize()] if v.get('indoor') else []
    if v.get('weatherDependent') is True:
        setting.append('weather-dependent')
    elif v.get('weatherDependent') is False:
        setting.append('not weather-dependent')
    rows = [('Season', v.get('season')), ('Event times', v.get('eventTimes')), ('Free days', v.get('freeDays')),
            ('Recommended duration', v.get('duration')), ('Best time to visit', v.get('bestTime')),
            ('Setting', ' · '.join(setting)), ('In winter', v.get('winter')), ('Reservation', v.get('reservation')),
            ('Cost for two', v.get('costForTwo')), ('Dress code', v.get('dressCode')), ('Age', v.get('age')),
            ('Accessibility', v.get('accessibility')), ('Restrictions and notes', v.get('restrictions'))]
    out += [f'- **{k}:** {md(val)}' for k, val in rows if val]
    if v.get('bookingUrl'):
        out.append(f'- **Official ticket page:** {link("View tickets", v["bookingUrl"])}')
    if v.get('priceVerified'):
        out.append(f'- **Prices verified:** {md(v["priceVerified"])}')
    return out + ['']


def item_line(it):
    meta = [it['type']] if it.get('type') else []
    if it.get('price') not in (None, ''):
        meta.append(zl(it['price']))
    s = f'- **{md(it["name"])}**' + (f' ({md(" · ".join(meta))})' if meta else '')
    if it.get('desc'):
        s += f' — {md(it["desc"])}'
    if it.get('link'):
        host = 'Instagram' if 'instagram.com' in it['link'] else 'Google Maps' if 'google.com/maps' in it['link'] else 'Link'
        s += ' · ' + link(host, it['link'])
    return s


def place_entry(p, file):
    cat = CAT[p['category']]
    sub = SUB.get((p['category'], p.get('subcategory')), {})
    links = p.get('links', {})
    L = [anchor(f'place-{p["id"]}'), f'#### {md(p["name"])}', '']
    head = [('Category', cls_label(primary(p)))]
    if p.get('also'):
        head.append(('Also listed under', '; '.join(cls_label(c) for c in p['also'])))
    head += [('Address', p.get('address')), ('Coordinates', f'{p["lat"]}, {p["lng"]}'), ('Opening Hours', p.get('hours'))]
    if p.get('serving'):
        head.append(('Serving Times', p['serving']))
    head.append(('Price Range', zl(p['price']) if p.get('price') not in (None, '') else None))
    rating = None
    if isinstance(p.get('rating'), (int, float)):
        rating = f'{p["rating"]:.1f} / 5' + (f' ({num(p["reviewCount"])} reviews)' if isinstance(p.get('reviewCount'), int) else '')
    head.append(('Rating', rating))
    lines = [f'**{k}:** {md(v) if v not in (None, "") else NA}' for k, v in head]
    if p.get('shops'):
        lines.append(f'**Store directory:** {p["shops"]} stores · see [{md(p["name"])} directory](#centre-{p["id"]})')
    lines.append(f'**App ID:** `{p["id"]}`')
    if file not in (COMPLETE, file_of(p)):
        lines.append(f'**Main entry:** [{file_of(p)}]({file_of(p)}#place-{p["id"]}) (primary category)')
    L += ['  \n'.join(lines), '']

    L += ['**Description:**  ', md(p['desc']) if p.get('desc') else NA, '']

    items = p.get('items', [])
    others = [i for i in items if i.get('type') != 'highlight']
    highs = [i for i in items if i.get('type') == 'highlight']
    for title, lst in ((sub.get('itemsTitle') or cat.get('itemsTitle') or 'Recommended', others),
                       (sub.get('highlightsTitle') or cat.get('highlightsTitle') or 'Highlights', highs)):
        if lst:
            L += [f'**{title}:**', ''] + [item_line(i) for i in lst] + ['']

    if p.get('visit'):
        v = VISIT['places'].get(p['id'])
        L += visit_lines(v) if v else ['**Visitor info:** flagged in places.json but missing from visit.json', '']

    evs = sorted(EVENTS_AT.get(p['id'], []), key=ev_key)
    if evs:
        L += ['**Events:**', '']
        L += [f'- {md(ev_when(e))} — [{md(e["name"])}](#event-{e["id"]}) · {md(EVENT_STATUS.get(e["status"], e["status"]))}' for e in evs]
        L.append('')

    if p.get('menu'):
        m = MENUS.get(p['menu'])
        if m:
            n_items, n_sec = menu_counts(m)
            bits = [f'{n_items} items in {n_sec} sections', f'status: {m["status"]}']
            if m.get('menuDate'):
                bits.append(f'menu date: {m["menuDate"]}')
            bits.append(f'verified: {m["verified"]}')
            title = f' — {md(m["title"])}' if m.get('title') else ''
            L.append(f'**Structured menu ("View menu"):** [{md(m["name"])}](#menu-{p["menu"]}){title} · {md(" · ".join(bits))}  ')
            if m.get('warning'):
                L.append(f'**Menu warning:** {md(m["warning"])}')
            L.append('')
        else:
            L += [f'**Structured menu:** key `{p["menu"]}` has no file in app/data/menus/', '']

    if p.get('notes'):
        L += ['**My notes (public notes shown in the app):**', '']
        L += [f'> {md(line)}  ' if line.strip() else '>' for line in p['notes'].split('\n')]
        L.append('')

    ll = []
    if links.get('website'):
        ll.append(link('Official Website', links['website']))
    if links.get('instagram'):
        handle = re.sub(r'^https://www\.instagram\.com/|/$', '', links['instagram'])
        ll.append(link(f'Instagram (@{handle})', links['instagram']))
    if links.get('menu'):
        ll.append(link('Official menu' if p.get('menu') else 'Menu', links['menu']))
    if links.get('reservation'):
        ll.append(link('Reservation', links['reservation']))
    ll += [link(label, u) for label, u in map_links(p)]
    L += ['**Links:**', ''] + [f'- {x}' for x in ll] + ['']

    reels = reels_of(p)
    if reels:
        L += ['**Instagram Reels:**', ''] + [f'- {link(s.get("label") or "Reel", s["url"])}' for s in reels] + ['']
    srcs = [s for s in p.get('sources', []) if s not in reels]
    if srcs:
        L += ['**Sources:** ' + ' · '.join(link(s.get('label') or 'link', s.get('url', '')) for s in srcs), '']

    missing = [name for name, ok in (('official website', links.get('website')), ('Instagram account', links.get('instagram')),
                                     ('reservation link', links.get('reservation'))) if not ok]
    if missing:
        L += [f'**Not in the dataset:** {", ".join(missing)}.', '']

    ver = []
    if p.get('visit') and VISIT['places'].get(p['id']):
        ver.append(f'visitor info checked {VISIT["verified"]} (file date)')
    if p.get('menu') and MENUS.get(p['menu']):
        m = MENUS[p['menu']]
        ver.append(f'menu verified {m["verified"]} ({m["status"]})')
    if evs:
        ver.append('events verified ' + ', '.join(sorted({e['verified'] for e in evs})))
    if ver:
        L += [f'**Verification status:** {md("; ".join(ver))}.', '']
    L += ['---', '']
    return L


# ---------- Store entries ----------

def level_names(centre, s, short=False):
    lv = {l['id']: l for l in centre['levels']}
    unknown = ('Zone unknown', 'Not marked on the centre map') if centre.get('zoned') else ('Floor unknown', 'Floor not published by the mall')
    out = []
    for i in s['levels']:
        if i in lv:
            out.append(lv[i]['label'] if short else lv[i]['name'])
        else:
            out.append(unknown[0] if short else f'{unknown[0]} ({unknown[1]})')
    return ' + '.join(out)


def tax_free_label(s):
    title, hint = TAX_FREE[s['taxFree']]
    if s['taxFree'] == 'brand' and s.get('taxFreeSome'):
        return f'{title} · some branches only — {hint}'
    return f'{title} — {hint}'


def deal_label(s):
    if s.get('outlet') and s['deal'] == 'none':
        return 'Outlet price only, no extra promotion'
    return DEAL[s['deal']]


def store_row(cid, centre, s):
    name = f'[{md(s["name"])}](#store-{cid}-{s["id"]})'
    if s.get('status'):
        name += f' ⚠ {cell(s["status"])}'
    where = level_names(centre, s, short=True) + (f' · {s["unit"]}' if s.get('unit') else '')
    tf = TAX_FREE_SHORT[s['taxFree']] + (' (some branches)' if s['taxFree'] == 'brand' and s.get('taxFreeSome') else '')
    if s['deal'] == 'yes':
        deal = f'**Confirmed:** {cell(s.get("dealHeadline", ""))}'
    elif s.get('outlet') and s['deal'] == 'none':
        deal = 'Outlet price only'
    else:
        deal = DEAL_SHORT[s['deal']]
    return f'| {name} | {cell(s["sub"])} | {cell(where)} | {tf} | {deal} |'


def store_entry(cid, centre, s):
    L = [anchor(f'store-{cid}-{s["id"]}'), f'##### {md(s["name"])}', '']
    head = [f'**Category:** {md(s["category"])}' + (f' › {md(s["sub"])}' if s.get('sub') and s['sub'] != s['category'] else '')]
    where = level_names(centre, s)
    if s.get('unitText') or s.get('unit'):
        where += ' · ' + (s.get('unitText') or f'Unit {s["unit"]}')
    head.append(f'**Location in the centre:** {md(where)}')
    if s.get('status'):
        head.append(f'**⚠ Status:** {md(s["status"])}')
    head.append(f'**About:** {md(s["desc"])}')
    L += ['  \n'.join(head), '']
    b = [f'- **Promotion status:** {md(deal_label(s))}']
    if s['deal'] == 'yes' or s.get('dealHeadline'):
        b.append(f'- **Confirmed deal:** {md(s.get("dealHeadline", ""))}' + (f' — {md(s["dealScope"])}' if s.get('dealScope') else ''))
    if s.get('ends'):
        note = ' (single-day offer)' if s.get('endsOnly') else ' (earliest end; other offers in the headline run longer or are undated)' if s.get('endsPart') else ''
        b.append(f'- **Promotion ends:** {s["ends"]}{note}')
    if s.get('outlet'):
        b.append('- **Outlet pricing:** ' + ('Outlet store: the base is the regular outlet price. The discount is extra only where the promotion says so.'
                                              if s['deal'] == 'yes' else 'Outlet store: prices are the regular outlet prices.'))
    b.append(f'- **Promotions during the visit:** {md(s["promo"])}')
    if s.get('conditions'):
        b.append(f'- **Important conditions:** {md(s["conditions"])}')
    b.append(f'- **Tax Free:** {md(tax_free_label(s))}')
    b.append(f'- **Tax Free details:** {md(s["taxFreeText"])}')
    shown = set()
    links = []
    if s.get('website'):
        links.append(link('Website', s['website']))
        shown.add(s['website'])
    pages = s.get('pages', [])
    for i, pg in enumerate(pages):
        links.append(link(centre['pageLabel'] + (f' {i + 1}' if len(pages) > 1 else ''), pg))
        shown.add(pg)
    if links:
        b.append('- **Links:** ' + ' · '.join(links))
    srcs = [x for x in s.get('sources', []) if x.get('url') not in shown]
    if srcs or s.get('checked'):
        label = f'Sources (checked {s["checked"]})' if s.get('checked') else 'Sources'
        b.append(f'- **{label}:** ' + (' · '.join(link(x.get('label') or 'link', x.get('url', '')) for x in srcs) or 'only the links above'))
    return L + b + ['']


# ---------- Shared numbers ----------

STORES = [(cid, c, s) for cid, c in CENTRES.items() for s in c['stores']]
MENU_ITEMS = sum(menu_counts(m)[0] for m in MENUS.values())
N_SUBS = sum(len(c.get('subcategories', [])) for c in CATS)
DEALS = collections.Counter(s['deal'] for _, _, s in STORES)
TF = collections.Counter(s['taxFree'] for _, _, s in STORES)
BRANDS = collections.defaultdict(set)
for _cid, _c, _s in STORES:
    BRANDS[fold(_s['name'])].add(_cid)
TODAY = dt.date.today().isoformat()
TRIP_DAYS = f'{day_label(TRIP["start"])} – {day_label(TRIP["end"])}'


def file_header(title, scope, related=True):
    L = [f'# {title}', '', f'**Generated:** {TODAY} from the travel app\'s active data (`Travel Application/app/data/`)  ',
         f'**Trip:** {TRIP["name"]}, {TRIP_DAYS}  ', f'**Scope:** {scope}']
    if related:
        L += ['', '**Files in this folder:** [Travel_Overview.md](Travel_Overview.md) (planning view) · '
              '[Complete_Data_Export.md](Complete_Data_Export.md) (authoritative, everything) · '
              + ' · '.join(f'[{f}]({f})' for f in TOPICS) + f' · [{MENUS_MD}]({MENUS_MD})']
    return L + ['']


def category_toc(cats, n=1):
    L = []
    for c in CATS:
        if c['id'] not in cats:
            continue
        total = sum(1 for p in PLACES if in_cat(p, c['id']))
        L.append(f'{n}. [{md(c["label"])}](#cat-{c["id"]}) ({total} places)')
        n += 1
        for s in c.get('subcategories', []):
            k = sum(1 for p in PLACES if in_cat(p, c['id'], s['id']))
            if k:
                L.append(f'    - [{md(s["label"])}](#sub-{c["id"]}-{s["id"]}) ({k})')
        k = sum(1 for p in PLACES if c['id'] in classes(p))
        if k:
            L.append(f'    - [Other {md(c["label"])} (no subcategory)](#sub-{c["id"]}-none) ({k})')
    return L, n


def legend_places():
    return [
        '**Fields in a place entry**', '',
        '- **Category / Also listed under:** the primary classification and any extra ones. A place has one full entry per file; '
        'each other subcategory lists it under "Also listed here" with a link. **Main entry** points to the file of its primary category.',
        '- **Address, Coordinates:** exactly as stored. The dataset has no separate neighbourhood or district field; some addresses name one.',
        '- **Opening Hours:** as written in the app, evaluated in Kraków time. **Serving Times** are food serving times that differ from the opening hours.',
        '- **Price Range, Rating:** as stored. The dataset does not name the rating\'s source per place.',
        '- **What to order / What to see / Highlights:** the place\'s recommended items, under the same titles the app uses for that category.',
        '- **Tickets & Visitor Info / Good to Know:** from `visit.json`. Prices are per adult in PLN; a missing price is "price not published", never estimated.',
        '- **Events:** dated events at the venue; full details in the [Events calendar](#events).',
        '- **Structured menu:** link to the full menu in [the menus](#menus).',
        '- **My notes:** the notes shown in the app\'s "My notes" card. They are public in the app.',
        '- **Links:** official links from the dataset. When a place has no Google Maps link, the app builds a Google Maps search from '
        'the name and address; Apple Maps walking directions are always built from the coordinates. Both generated links are labelled.',
        '- **Instagram Reels, Sources:** as stored. Reels are the `sources` entries whose URL is an Instagram reel.',
        '- **Not in the dataset:** official links the place does not have. Missing core fields show *Not available in the current dataset*.',
        '- **Verification status:** `places.json` has no per-place verification field. Where a place has visitor info, a menu or '
        'events, their verification dates are listed.', '']


def legend_stores():
    return [
        '**Store directories**', '',
        '- **Tax Free** levels are kept apart, as in the app: **Branch verified** (confirmed for this store location), **Brand level** '
        '(the brand takes part in Poland; this branch is not verified), **Unknown** (no reliable confirmation), **Not applicable** (restaurants and services).',
        '- **Promotion status:** **Confirmed promotion** (valid on at least one trip day), **Promotion, validity unconfirmed**, '
        '**Online-only promotion**, **Holiday campaign, no discount**, **Promotion ended before your trip**, **No confirmed promotion**, '
        '**Promotions not applicable**. Only "Confirmed" is a confirmed deal.',
        '- Stores carry their own research date ("checked"). A store\'s source links that repeat its Website or centre-page link are listed once, under Links.', '']


# ---------- Sections ----------

def category_section(c, cats, file):
    members = [p for p in PLACES if in_cat(p, c['id'])]
    prim = sum(1 for p in members if p['category'] == c['id'])
    L = [anchor(f'cat-{c["id"]}'), f'## {md(c["label"])}', '',
         f'{prim} places with this primary category; {len(members)} listed in the app including extra classifications.', '']
    for s in c.get('subcategories', []) + [{'id': None, 'label': f'Other {c["label"]} (no subcategory)'}]:
        key = f'{c["id"]}/{s["id"]}' if s['id'] else c['id']
        listed = [p for p in members if key in classes(p)]
        if not listed:
            continue
        full = [p for p in listed if home_cls(p, cats) == key]
        extra = [p for p in listed if home_cls(p, cats) != key]
        L += [anchor(f'sub-{c["id"]}-{s["id"] or "none"}'), f'### {md(s["label"])}', '',
              f'{len(listed)} places' + (f' · {len(extra)} with the full entry under another subcategory (linked below)' if extra else ''), '']
        for p in by_name(full):
            L += place_entry(p, file)
        if extra:
            L += [f'**Also listed under {md(s["label"])}** (full entry under another subcategory):', '']
            L += [f'- {place_link(p["id"])} — primary: {md(cls_label(primary(p)))}' for p in by_name(extra)]
            L += ['', '---', '']
    return L


def events_section():
    L = [anchor('events'), '## Events Calendar (December 2026)', '',
         f'{len(EVENTS)} dated events at {len(EVENTS_AT)} venues, in Kraków local time. Status: only **Confirmed** is certain.', '']
    by_day = collections.defaultdict(list)
    for e in EVENTS:
        by_day[e['date']].append(e)
    for d in sorted(by_day):
        L += [anchor(f'day-{d}'), f'### {day_label(d)}', '']
        for e in sorted(by_day[d], key=ev_key):
            rows = [f'**Venue:** {place_link(e["placeId"])}', f'**When:** {md(ev_when(e))}', f'**Type:** {md(e["type"])}']
            if e.get('where'):
                rows.append(f'**Where at the venue:** {md(e["where"])}')
            rows.append(f'**Price:** {md(e["price"]) if e.get("price") else NA}')
            rows.append(f'**Status:** {md(EVENT_STATUS.get(e["status"], e["status"]))}')
            if e.get('desc'):
                rows.append(f'**Description:** {md(e["desc"])}')
            if e.get('note'):
                rows.append(f'**Note:** {md(e["note"])}')
            if e.get('ticket'):
                rows.append(f'**Tickets:** {link("Ticket page", e["ticket"])}')
            if e.get('source'):
                rows.append(f'**Source:** {link("Source", e["source"])}')
            rows.append(f'**Verified:** {e["verified"]} · **Event ID:** `{e["id"]}`')
            L += [anchor(f'event-{e["id"]}'), f'#### {md(e["name"])}', '', '  \n'.join(rows), '']
    return L + ['---', '']


def directories_section():
    L = [anchor('directories'), '## Shopping-Centre Store Directories', '',
         f'{len(STORES)} store branches in {len(CENTRES)} centres. A brand with branches in several centres is listed under each centre.', '',
         '| Centre | Stores | Tax Free: branch verified | Brand level | Unknown | n/a | Confirmed promotions | Unconfirmed validity | Online only | Campaign | Ended | None | n/a |',
         '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|']
    for cid, c in CENTRES.items():
        t = collections.Counter(s['taxFree'] for s in c['stores'])
        d = collections.Counter(s['deal'] for s in c['stores'])
        L.append(f'| [{md(c["name"])}](#centre-{cid}) | {len(c["stores"])} | {t["branch"]} | {t["brand"]} | {t["unk"]} | {t["na"]} | '
                 f'{d["yes"]} | {d["maybe"]} | {d["online"]} | {d["campaign"]} | {d["expired"]} | {d["none"]} | {d["na"]} |')
    L += [f'| **Total** | **{len(STORES)}** | {TF["branch"]} | {TF["brand"]} | {TF["unk"]} | {TF["na"]} | {DEALS["yes"]} | {DEALS["maybe"]} | '
          f'{DEALS["online"]} | {DEALS["campaign"]} | {DEALS["expired"]} | {DEALS["none"]} | {DEALS["na"]} |', '']
    for cid, c in CENTRES.items():
        p = BY_ID.get(cid, {})
        L += [anchor(f'centre-{cid}'), f'### {md(c["name"])}', '', f'Map entry: {place_link(cid)}', '', '| Field | Value |', '|---|---|']
        rows = [('Name', c['name']), ('Short name', c.get('short')), ('Type', c.get('type')),
                ('Address (directory)', c.get('address')), ('Address (map entry)', p.get('address')),
                ('Coordinates (map entry)', f'{p["lat"]}, {p["lng"]}' if p else None),
                ('Opening hours (directory)', c.get('hours')), ('Opening hours (map entry)', p.get('hours')),
                ('Description (map entry)', p.get('desc')), ('Total stores', str(len(c['stores']))),
                ('Layout', 'Zones' if c.get('zoned') else 'Floors')]
        L += [f'| {k} | {cell(v) if v else NA} |' for k, v in rows]
        L.append(f'| Website | {link(c["website"], c["website"]) if c.get("website") else NA} |')
        L.append(f'| Google Maps | {link("Google Maps", c["maps"]) if c.get("maps") else NA} |')
        L.append(f'| {"Zones" if c.get("zoned") else "Floors"} | ' + '<br>'.join(cell(f'{l["label"]}: {l["name"]}') for l in c['levels']) + ' |')
        L.append('')
        if c.get('notes'):
            L += ['**Centre notes (visitor information, Tax Free rules, promotions):**', ''] + [f'- {md(n)}' for n in c['notes']] + ['']
        cats = collections.defaultdict(list)
        for s in c['stores']:
            cats[s['category']].append(s)
        order = [k for k in STORE_CATEGORY_ORDER if k in cats] + sorted(k for k in cats if k not in STORE_CATEGORY_ORDER)
        L += ['**Store categories:** ' + ' · '.join(f'{md(k)} ({len(cats[k])})' for k in order), '']
        for k in order:
            lst = sorted(cats[k], key=lambda s: fold(s['name']))
            L += [f'#### {md(c["short"] or c["name"])} — {md(k)} ({len(lst)})', '',
                  f'| Store | Type | {"Zone" if c.get("zoned") else "Floor"} · unit | Tax Free | Promotion |', '|---|---|---|---|---|']
            L += [store_row(cid, c, s) for s in lst] + ['']
            for s in lst:
                L += store_entry(cid, c, s)
        L += ['---', '']
    return L


def menus_section(title):
    L = [anchor('menus'), f'## {title}', '',
         f'{len(MENUS)} menus, {num(MENU_ITEMS)} items. Prices are in PLN (zł); `unit` says what a price is for (per 100 g, per bottle). '
         '★ marks an item that matches one of the place\'s recommended items. A menu\'s warning is shown as the app shows it.', '']
    for key, m in MENUS.items():
        n_items, n_sec = menu_counts(m)
        rows = ['**Used by:** ' + ', '.join(place_link(pid) for pid in m['placeIds'])]
        if m.get('title'):
            rows.append(f'**Title:** {md(m["title"])}')
        rows.append(f'**Status:** {m["status"]} · **Items:** {n_items} in {n_sec} sections · **Verified:** {m["verified"]}')
        if m.get('menuDate'):
            rows.append(f'**Menu date:** {m["menuDate"]}')
        if m.get('dateNote'):
            rows.append(f'**Date note:** {md(m["dateNote"])}')
        if m.get('warning'):
            rows.append(f'**Warning:** {md(m["warning"])}')
        if m.get('serving'):
            rows.append(f'**Serving:** {md(m["serving"])}')
        rows.append(f'**Source:** {link("Menu source", m["sourceUrl"])}')
        L += [anchor(f'menu-{key}'), f'### {md(m["name"])}', '', '  \n'.join(rows), '']
        if m.get('notes'):
            L += ['**Menu notes:**', ''] + [f'- {md(n)}' for n in m['notes']] + ['']
        for s in m['sections']:
            L += [f'#### ' + md(s['title']) + (f' ({md(s["titleOriginal"])})' if s.get('titleOriginal') else ''), '']
            if s.get('note'):
                L += [f'*{md(s["note"])}*', '']
            L += ['| Item | Price (zł) | Details |', '|---|---|---|']
            for it in s['items']:
                name = ('★ ' if it.get('recommended') else '') + f'**{cell(it["name"])}**'
                if it.get('nameOriginal'):
                    name += f' ({cell(it["nameOriginal"])})'
                price = ''
                if it.get('price') is not None:
                    price = str(it['price']) + (f' / {it["unit"]}' if it.get('unit') else '')
                if it.get('priceText'):
                    price = (price + ' · ' if price else '') + it['priceText']
                det = [it['desc']] if it.get('desc') else []
                for f, label in (('portion', 'Portion'), ('pieces', 'Pieces'), ('origin', 'Origin'), ('ageing', 'Ageing')):
                    if it.get(f) not in (None, ''):
                        det.append(f'{label}: {it[f]}')
                if it.get('unit') and it.get('price') is None:
                    det.append(f'Unit: {it["unit"]}')
                for f, label in (('variants', 'Variants'), ('extras', 'Extras')):
                    if it.get(f):
                        det.append(f'{label}: ' + '; '.join(f'{o["name"]} {o["price"]}' if o.get('price') is not None else o['name'] for o in it[f]))
                for f, label in (('dietary', 'Dietary'), ('allergens', 'Allergens'), ('flags', 'Flags')):
                    if it.get(f):
                        det.append(f'{label}: ' + ', '.join(it[f]))
                L.append(f'| {name} | {cell(price) if price else "—"} | {cell(" · ".join(det)) if det else "—"} |')
            L.append('')
        L += ['---', '']
    return L


def stats_section():
    instagram = sum(1 for p in PLACES if p.get('links', {}).get('instagram'))
    reel_places = sum(1 for p in PLACES if reels_of(p))
    n_reels = sum(len(reels_of(p)) for p in PLACES)
    tf_some = sum(1 for _, _, s in STORES if s['taxFree'] == 'brand' and s.get('taxFreeSome'))
    L = [anchor('overview'), '## Overview and Summary Statistics', '',
         'Each place is **one record and one map pin**. A place has one primary category (its badge and marker colour) and may be '
         'listed under more categories through the app\'s `also` field. "Unique locations" counts each place once, under its primary '
         'category; "Additional entries" counts places whose primary category is elsewhere but which the app also lists here. '
         'Stores inside shopping centres are **not** map pins; they are counted separately.', '',
         '### Mapped locations by category', '',
         '| Category | Unique locations (primary) | Additional entries (via `also`) | Total listed in the app |', '|---|---:|---:|---:|']
    for c in CATS:
        prim = sum(1 for p in PLACES if p['category'] == c['id'])
        tot = sum(1 for p in PLACES if in_cat(p, c['id']))
        L.append(f'| [{md(c["label"])}](#cat-{c["id"]}) | {prim} | {tot - prim} | {tot} |')
    L += [f'| **All mapped locations** | **{len(PLACES)}** | — | — |', '',
          '### Shopping-centre directories (not map pins)', '', '| Item | Count |', '|---|---:|',
          f'| Shopping centres and outlets with a store directory (each is also one mapped location) | {len(CENTRES)} |',
          f'| Individual store branches listed in the directories | {len(STORES)} |',
          f'| Distinct store names across the six centres | {len(BRANDS)} |',
          f'| Store names present in two or more centres (each branch kept separately) | {sum(1 for v in BRANDS.values() if len(v) > 1)} |', '',
          '### Mapped locations by subcategory', '', '| Category › Subcategory | Primary | Additional (via `also`) | Total listed |', '|---|---:|---:|---:|']
    for c in CATS:
        for s in c.get('subcategories', []):
            prim = sum(1 for p in PLACES if p['category'] == c['id'] and p.get('subcategory') == s['id'])
            tot = sum(1 for p in PLACES if in_cat(p, c['id'], s['id']))
            L.append(f'| {md(c["label"])} › {md(s["label"])} | {prim} | {tot - prim} | {tot} |')
        none = sum(1 for p in PLACES if p['category'] == c['id'] and not p.get('subcategory'))
        cat_also = sum(1 for p in PLACES if c['id'] in p.get('also', []))
        if none or cat_also:
            L.append(f'| {md(c["label"])} (no subcategory) | {none} | {cat_also} | {none + cat_also} |')
    rows = [('Unique mapped locations (map pins)', len(PLACES)), ('Categories', len(CATS)), ('Subcategories', N_SUBS)]
    for c in CATS:
        prim = sum(1 for p in PLACES if p['category'] == c['id'])
        tot = sum(1 for p in PLACES if in_cat(p, c['id']))
        rows.append((f'{c["label"]}: primary / listed incl. `also`', f'{prim} / {tot}'))
    rows += [
        ('Places with more than one classification (`also`)', sum(1 for p in PLACES if p.get('also'))),
        ('Shopping centres and outlets with store directories', len(CENTRES)),
        ('Individual store branches', len(STORES)),
        ('Confirmed store promotions (valid on at least one trip day)', DEALS['yes']),
        ('Store promotions with unconfirmed validity', DEALS['maybe']),
        ('Online-only store promotions', DEALS['online']),
        ('Holiday campaigns without a discount', DEALS['campaign']),
        ('Store promotions that ended before the trip', DEALS['expired']),
        ('Confirmed Tax Free stores (verified for the branch)', TF['branch']),
        (f'Brand-level Tax Free stores (branch not verified; {tf_some} at some branches only)', TF['brand']),
        ('Stores with unknown Tax Free status', TF['unk']),
        ('Stores where Tax Free does not apply (restaurants, services)', TF['na']),
        ('Places with an official Instagram account', instagram),
        ('Places with Instagram Reel links', reel_places),
        ('Instagram Reel links in total', n_reels),
        ('Places with an official website', sum(1 for p in PLACES if p.get('links', {}).get('website'))),
        ('Places with a Google Maps place link', sum(1 for p in PLACES if p.get('links', {}).get('googleMaps'))),
        ('Places with a reservation link', sum(1 for p in PLACES if p.get('links', {}).get('reservation'))),
        ('Places with an official menu link', sum(1 for p in PLACES if p.get('links', {}).get('menu'))),
        ('Places with a structured menu ("View menu")', sum(1 for p in PLACES if p.get('menu'))),
        ('Structured menu files / menu items', f'{len(MENUS)} / {num(MENU_ITEMS)}'),
        ('Places with visitor info (tickets, best time, duration)', sum(1 for p in PLACES if p.get('visit'))),
        ('Dated events / venues with events', f'{len(EVENTS)} / {len(EVENTS_AT)}'),
        ('Recommended items and highlights on places', sum(len(p.get('items', [])) for p in PLACES)),
        ('Places with a rating', sum(1 for p in PLACES if isinstance(p.get('rating'), (int, float)))),
        ('Places with opening hours', sum(1 for p in PLACES if p.get('hours'))),
        ('Export generation date', TODAY),
    ]
    L += ['', '### Key totals', '', '| Measure | Count |', '|---|---:|'] + [f'| {k} | {v} |' for k, v in rows] + ['', '---', '']
    return L


def norm_url(u):
    return re.sub(r'^https?://(www\.)?|/$', '', (u or '').strip().lower())


def tokens(s):
    """Times and numbers in a value ("8:00", "15", "644"), so "08:00" and "8:00" compare equal."""
    return {':'.join(str(int(x)) for x in t.split(':')) for t in re.findall(r'\d{1,2}:\d{2}|\d+', s or '')}


def assess(field, a, b):
    if field == 'name':
        fa, fb = fold(a), fold(b)
        return 'Name variant' if fa in fb or fb in fa else '**Conflict**'
    ta, tb = tokens(a), tokens(b)
    if ta == tb:
        return 'Same times and numbers, different wording'
    if ta <= tb or tb <= ta:
        return 'Consistent; one side gives more detail'
    return '**Conflict**'


def quality_section():
    L = [anchor('quality'), '## Appendix B — Duplicates, Branches, Missing Information and Discrepancies', '']
    issues = {}

    L += ['### Duplicate records', '']
    ids = collections.Counter(p['id'] for p in PLACES)
    names = collections.defaultdict(list)
    for p in PLACES:
        names[fold(p['name'])].append(p['id'])
    dup_ids = [i for i, n in ids.items() if n > 1]
    dup_names = {k: v for k, v in names.items() if len(v) > 1}
    store_dups = []
    for cid, c in CENTRES.items():
        sid = collections.Counter(s['id'] for s in c['stores'])
        sname = collections.Counter(fold(s['name']) for s in c['stores'])
        store_dups += [f'{c["name"]}: store id `{k}` ×{n}' for k, n in sid.items() if n > 1]
        store_dups += [f'{c["name"]}: store name "{k}" ×{n}' for k, n in sname.items() if n > 1]
    issues['duplicates'] = len(dup_ids) + len(dup_names) + len(store_dups)
    L.append(f'- Duplicate place ids: {len(dup_ids)}' + (f' ({", ".join(dup_ids)})' if dup_ids else ''))
    L.append(f'- Places with the same name: {len(dup_names)}' + (' (' + '; '.join(', '.join(v) for v in dup_names.values()) + ')' if dup_names else ''))
    L.append(f'- Duplicate stores within one centre: {len(store_dups)}' + (' (' + '; '.join(store_dups) + ')' if store_dups else ''))
    L += [f'- Places listed in more than one category through `also`: {sum(1 for p in PLACES if p.get("also"))}. Each is one record and '
          'one map pin, exported once in full and linked from its other subcategories.', '']

    L += ['### Places at the same address or within 15 m', '',
          'These are separate businesses or sights that share a building or site. They are separate records in the app and are kept separate here.', '',
          '| Places | Shared address | Distance |', '|---|---|---:|']
    pairs = []
    for i, a in enumerate(PLACES):
        for b in PLACES[i + 1:]:
            d = metres(a, b)
            same = a.get('address') and a.get('address') == b.get('address')
            if same or d < 15:
                pairs.append((a, b, d, same))
    for a, b, d, same in sorted(pairs, key=lambda x: x[2]):
        L.append(f'| {place_link(a["id"])} · {place_link(b["id"])} | {cell(a["address"]) if same else "different addresses"} | {d:.0f} m |')
    L.append('')
    issues['shared'] = len(pairs)

    L += ['### Branches of one business (separate map pins)', '',
          'Places sharing one official Instagram account. Each branch has its own address and coordinates.', '']
    ig = collections.defaultdict(list)
    for p in PLACES:
        if p.get('links', {}).get('instagram'):
            ig[p['links']['instagram']].append(p['id'])
    for handle, pids in sorted(ig.items()):
        if len(pids) > 1:
            name = '@' + re.sub(r'^https://www\.instagram\.com/|/$', '', handle)
            L.append(f'- {link(name, handle)}: ' + ', '.join(place_link(x) for x in pids))
    L.append('')

    multi = sorted(((k, v) for k, v in BRANDS.items() if len(v) > 1), key=lambda kv: (-len(kv[1]), kv[0]))
    L += [f'### Store names present in several centres ({len(multi)})', '',
          'Each physical branch stays a separate store under its own centre.', '', '| Store name | Centres |', '|---|---|']
    disp = {}
    for cid, c in CENTRES.items():
        for s in c['stores']:
            disp.setdefault((fold(s['name']), cid), s)
    for k, cids in multi:
        cells = [f'[{md(CENTRES[cid]["short"] or CENTRES[cid]["name"])}](#store-{cid}-{disp[(k, cid)]["id"]})' for cid in sorted(cids)]
        L.append(f'| {cell(disp[(k, sorted(cids)[0])]["name"])} | {" · ".join(cells)} |')
    L.append('')

    L += ['### Discrepancies between active datasets', '',
          'Where two active files describe the same thing differently, both values are shown. Nothing was resolved or changed. '
          'The assessment compares the times and numbers in both values: "different wording" means they agree, '
          '"**Conflict**" means they disagree.', '',
          '| Record | Field | Value A | Value B | Assessment |', '|---|---|---|---|---|']
    disc = []
    for cid, c in CENTRES.items():
        p = BY_ID.get(cid)
        if not p:
            disc.append((cid, 'map entry', 'directory exists', 'no place in places.json'))
            continue
        if p.get('shops') != len(c['stores']):
            disc.append((place_link(cid), 'store count', f'places.json shops: {p.get("shops")}', f'directory: {len(c["stores"])} stores'))
        if fold(p['name']) != fold(c['name']):
            disc.append((place_link(cid), 'name', f'places.json: {p["name"]}', f'directory: {c["name"]}'))
        if (p.get('address') or '') != (c.get('address') or ''):
            disc.append((place_link(cid), 'address', f'places.json: {p.get("address")}', f'directory: {c.get("address")}'))
        if (p.get('hours') or '') != (c.get('hours') or ''):
            disc.append((place_link(cid), 'opening hours', f'places.json: {p.get("hours") or "none"}', f'directory: {c.get("hours") or "none"}'))
        if norm_url(p.get('links', {}).get('website')) != norm_url(c.get('website')):
            disc.append((place_link(cid), 'website', f'places.json: {p.get("links", {}).get("website") or "none"}', f'directory: {c.get("website") or "none"}'))
    for p in PLACES:
        m = MENUS.get(p.get('menu'))
        if m and p.get('serving') and m.get('serving') and p['serving'].strip() != m['serving'].strip():
            disc.append((place_link(p['id']), 'serving times', f'places.json: {p["serving"]}', f'menu file: {m["serving"]}'))
        if p.get('menu') and not m:
            disc.append((place_link(p['id']), 'menu', f'menu key {p["menu"]}', 'no menu file'))
        if m and p['id'] not in m['placeIds']:
            disc.append((place_link(p['id']), 'menu', f'uses menu {p["menu"]}', 'menu file does not list this place'))
        if p.get('visit') and p['id'] not in VISIT['places']:
            disc.append((place_link(p['id']), 'visitor info', 'visit: true', 'no entry in visit.json'))
    for vid in VISIT['places']:
        if vid not in BY_ID or not BY_ID[vid].get('visit'):
            disc.append((md(vid), 'visitor info', 'entry in visit.json', 'place missing or not flagged'))
    for key, m in MENUS.items():
        for pid in m['placeIds']:
            if pid not in BY_ID or BY_ID[pid].get('menu') != key:
                disc.append((md(key), 'menu', f'lists place {pid}', 'place missing or uses another menu'))
    for e in EVENTS:
        if e['placeId'] not in BY_ID:
            disc.append((md(e['id']), 'event venue', e['placeId'], 'no such place'))
    for cid, c in CENTRES.items():
        for s in c['stores']:
            if s['deal'] == 'yes' and s.get('ends') and s['ends'] < TRIP['start']:
                disc.append((f'[{md(s["name"])}](#store-{cid}-{s["id"]})', 'promotion', 'marked confirmed', f'ends {s["ends"]}, before the trip'))
    issues['discrepancies'] = len(disc)
    issues['conflicts'] = []
    for r, f, a, b in disc:
        verdict = assess(f, a.split(': ', 1)[-1], b.split(': ', 1)[-1]) if f in ('name', 'address', 'opening hours', 'serving times') else '**Conflict**'
        if 'Conflict' in verdict:
            issues['conflicts'].append(f'{r} {f}')
        L.append(f'| {r} | {f} | {cell(a)} | {cell(b)} | {verdict} |')
    if not disc:
        L.append('| — | — | No discrepancies found | — | — |')
    L.append('')

    flagged = [(cid, c, s) for cid, c in CENTRES.items() for s in c['stores'] if s.get('status')]
    L += [f'### Stores with a status warning ({len(flagged)})', '']
    L += [f'- [{md(s["name"])}](#store-{cid}-{s["id"]}) ({md(c["name"])}): {md(s["status"])}' for cid, c, s in flagged] + ['']

    L += ['### Missing information (places)', '', '| Field | Places with it | Places without it |', '|---|---:|---:|']
    fields = [('Address', lambda p: p.get('address')), ('Opening hours', lambda p: p.get('hours')),
              ('Price range', lambda p: p.get('price')), ('Rating', lambda p: isinstance(p.get('rating'), (int, float))),
              ('Description', lambda p: p.get('desc')), ('Official website', lambda p: p.get('links', {}).get('website')),
              ('Instagram account', lambda p: p.get('links', {}).get('instagram')),
              ('Google Maps place link', lambda p: p.get('links', {}).get('googleMaps')),
              ('Reservation link', lambda p: p.get('links', {}).get('reservation')),
              ('Recommended items', lambda p: p.get('items')), ('Sources', lambda p: p.get('sources')),
              ('Subcategory', lambda p: p.get('subcategory'))]
    for name, f in fields:
        n = sum(1 for p in PLACES if f(p))
        L.append(f'| {name} | {n} | {len(PLACES) - n} |')
    L.append('')
    for name, f in (('without an address', lambda p: not p.get('address')), ('without opening hours', lambda p: not p.get('hours'))):
        lst = by_name([p for p in PLACES if f(p)])
        L += [f'**Places {name} ({len(lst)}):** ' + ', '.join(place_link(p['id']) for p in lst), '']
    return L + ['---', ''], issues


# ---------- Files ----------

def build_complete():
    L = file_header('Kraków Travel App — Complete Data Export',
                    'every mapped place, its visitor info, events and structured menu, plus every store in the six '
                    'shopping-centre directories. Text only; no images. This is the authoritative reference; the other files are views of it.')
    toc, n = category_toc({c['id'] for c in CATS}, 3)
    L += ['## Contents', '', '1. [Overview and summary statistics](#overview)', '2. [How to read this export](#legend)'] + toc
    L += [f'{n}. [Events calendar (December 2026)](#events) ({len(EVENTS)} events)',
          f'{n + 1}. [Shopping-centre store directories](#directories) ({len(STORES)} stores)']
    L += [f'    - [{md(c["name"])}](#centre-{cid}) ({len(c["stores"])} stores)' for cid, c in CENTRES.items()]
    L += [f'{n + 2}. [Appendix A — Full structured menus](#menus) ({len(MENUS)} menus, {num(MENU_ITEMS)} items)',
          f'{n + 3}. [Appendix B — Duplicates, branches, missing information and discrepancies](#quality)',
          f'{n + 4}. [Appendix C — Validation against the source datasets](#validation)', '', '---', '']
    L += stats_section()
    L += [anchor('legend'), '## How to Read This Export', '',
          '**Source datasets** (all in `Travel Application/app/data/`, read on the export date, including uncommitted changes in the working copy):', '',
          f'- `places.json`: {len(PLACES)} places, the map pins and their place sheets.',
          f'- `categories.json`: {len(CATS)} categories and {N_SUBS} subcategories.',
          f'- `events.json`: {len(EVENTS)} dated events, each tied to one place.',
          f'- `visit.json`: visitor info for {len(VISIT["places"])} places (file verified {VISIT["verified"]}, currency {VISIT["currency"]}).',
          f'- `menus/*.json`: {len(MENUS)} structured menus ({num(MENU_ITEMS)} items), opened by **View menu**.',
          f'- `shops/*.json`: {len(CENTRES)} shopping-centre directories ({len(STORES)} stores), opened by **Shops · N**.',
          '- `trip.json`: trip name and dates only.', '',
          '**Not included:** photos and photo credits (left out by design), the test data in `app/dev/`, the withheld-photo preview in '
          '`app/private/`, research folders outside the app, and anything stored only on the phone (favourites, visited places, the '
          'daily plan, the accommodation). The dataset holds no accommodation, transport or other practical locations, so this '
          'export has no such sections; the accommodation is in [Travel_Overview.md](Travel_Overview.md).', '']
    L += legend_places() + legend_stores() + ['---', '']
    for c in CATS:
        L += category_section(c, {c['id'] for c in CATS}, COMPLETE)
    L += events_section() + directories_section() + menus_section('Appendix A — Full Structured Menus')
    q, issues = quality_section()
    return L + q, issues


def build_topic(file):
    title, cats = TOPICS[file]
    listed = [p for p in PLACES if any(in_cat(p, c) for c in cats)]
    prim = sum(1 for p in listed if p['category'] in cats)
    scope = f'{len(listed)} places ({prim} with their primary category here, {len(listed) - prim} listed here from other categories)'
    if file == 'Events.md':
        scope += f', plus all {len(EVENTS)} dated events'
    if file == 'Shopping.md':
        scope += f', plus all {len(CENTRES)} shopping-centre directories with {len(STORES)} store branches'
    L = file_header(f'{title} — Kraków Trip', scope + '. Text only; complete entries as in the complete export.')
    toc, n = category_toc(set(cats))
    L += ['## Contents', '', *toc]
    if file == 'Events.md':
        L.append(f'{n}. [Events calendar (December 2026)](#events) ({len(EVENTS)} events)')
        L += [f'    - [{day_label(d)}](#day-{d}) ({sum(1 for e in EVENTS if e["date"] == d)})' for d in sorted({e['date'] for e in EVENTS})]
        n += 1
    if file == 'Shopping.md':
        L.append(f'{n}. [Shopping-centre store directories](#directories) ({len(STORES)} stores)')
        L += [f'    - [{md(c["name"])}](#centre-{cid}) ({len(c["stores"])} stores)' for cid, c in CENTRES.items()]
        n += 1
    L += [f'{n}. [How to read this file](#legend)', '', '---', '']
    for c in CATS:
        if c['id'] in cats:
            L += category_section(c, set(cats), file)
    if file == 'Events.md':
        L += events_section()
    if file == 'Shopping.md':
        L += directories_section()
    L += [anchor('legend'), '## How to Read This File', ''] + legend_places() + (legend_stores() if file == 'Shopping.md' else [])
    L.append('Data conflicts, duplicates and missing-information counts are in [Appendix B of the complete export](#quality).')
    return L + ['']


def build_menus():
    L = file_header('Menus — Kraków Trip', f'all {len(MENUS)} structured menus ({num(MENU_ITEMS)} items) that the app opens with **View menu**.')
    L += ['## Contents', '']
    L += [f'- [{md(m["name"])}](#menu-{k}) ({menu_counts(m)[0]} items) — ' + ', '.join(place_link(pid) for pid in m['placeIds'])
          for k, m in sorted(MENUS.items(), key=lambda kv: fold(kv[1]['name']))]
    L += ['', '---', '']
    return L + menus_section('Full Structured Menus')


def area_of(p):
    if re.search(r'\b32-\d{3}\b', p.get('address') or ''):
        return 'Outside Kraków (day trip)'
    d, name = min((metres(p, {'lat': la, 'lng': ln}), n) for n, la, ln in AREAS)
    if d <= AREA_RADIUS:
        return name
    lat0, lng0 = TRIP['center']
    dy, dx = p['lat'] - lat0, (p['lng'] - lng0) * math.cos(math.radians(lat0))
    ang = (math.degrees(math.atan2(dx, dy)) + 360) % 360
    return 'Outer Kraków – ' + ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][int((ang + 22.5) // 45) % 8]


def build_overview(stay):
    centre = {'lat': TRIP['center'][0], 'lng': TRIP['center'][1]}
    ref = stay or centre
    ref_name = 'the stay' if stay else 'Rynek Główny'
    dist = {p['id']: metres(ref, p) for p in PLACES}
    area = {p['id']: area_of(p) for p in PLACES}
    area_order = [n for n, _, _ in AREAS] + sorted({a for a in area.values() if a.startswith('Outer')}) + ['Outside Kraków (day trip)']
    area_order = [a for a in dict.fromkeys(area_order) if a in area.values()]

    def away(pid):
        m = dist[pid]
        return f'{fmt_dist(m)} (≈ {walk_minutes(m)} min walk)' if m <= 3000 else fmt_dist(m)

    L = file_header('Travel Overview — Itinerary Planning Reference',
                    f'all {len(PLACES)} mapped places in one compact view, grouped by area and indexed by category, with the '
                    f'distance from {ref_name}, nearby places and links to the detailed files. Built for planning daily itineraries.')
    L += ['## Contents', '', '1. [The stay](#stay)', '2. [How to use this overview](#how)', '3. [Areas at a glance](#areas)',
          '4. [Category index](#index)'] + [f'    - [{md(c["label"])}](#index-{c["id"]})' for c in CATS]
    L += ['5. [Events by day](#events-by-day)', '6. [Places by area](#by-area)']
    L += [f'    - [{md(a)}](#area-{slug(a)}) ({sum(1 for v in area.values() if v == a)})' for a in area_order]
    L += ['', '---', '']

    L += [anchor('stay'), '## The Stay', '']
    if stay:
        rows = [f'**{md(stay["name"])}**', f'**Address:** {md(stay["address"])}', f'**Coordinates:** {stay["lat"]:.8f}, {stay["lng"]:.8f}']
        if stay.get('from'):
            rows.append(f'**Stay:** {day_label(stay["from"])} – {day_label(stay["to"])}')
        rows.append(f'**Area:** {md(area_of(stay))} (approximate, from the coordinates)')
        ll = f'{stay["lat"]:.8f},{stay["lng"]:.8f}'
        g = f'https://www.google.com/maps/search/?api=1&query={ll}'
        a = f'https://maps.apple.com/?ll={ll}&q=' + quote(stay['name'])
        rows.append(f'**Maps:** {link("Google Maps", g)} · {link("Apple Maps", a)}')
        near = sorted(PLACES, key=lambda p: dist[p['id']])[:10]
        rows.append('**Closest mapped places:** ' + ' · '.join(f'[{md(p["name"])}](#place-{p["id"]}) {fmt_dist(dist[p["id"]])}' for p in near))
        L += ['  \n'.join(rows), '',
              'The stay is the reference point for every "From the stay" distance below. It comes from `stay.json` in this folder, '
              'not from the app: the app keeps the accommodation only on the phone.', '']
    else:
        L += ['No `stay.json` in this folder, so distances are measured from Rynek Główny (the app\'s map centre).', '']
    L += ['---', '']

    L += [anchor('how'), '## How to Use This Overview', '',
          f'- **Distances** are straight lines from {ref_name}. The walking estimate is the app\'s own: straight line × 1.25 at 80 m per minute; it is shown up to 3 km.',
          f'- **Nearby** lists other mapped places within {NEARBY_RADIUS} m (straight line), closest first, up to six.',
          f'- **Area** is not app data. It is assigned from the coordinates: the nearest of the reference points below within {AREA_RADIUS / 1000:.1f} km; '
          'farther places are "Outer Kraków" with their direction from Rynek Główny; addresses with a 32-xxx postcode are outside Kraków. '
          'Boundaries are approximate (the river and district borders are not modelled).',
          '- **Hours, prices, ratings, descriptions** are the app\'s data as stored; *Not available* means the app has none.',
          '- **Highlights** are the names of the place\'s recommended items; the details (prices, descriptions, links) are in the detailed file.',
          '- **From notes** repeats the planning lines from the app\'s notes (Where, Allow, Best time, December, Booking, Check before going).',
          '- **Details** links go to the full entry in the topic file and in the complete export.', '',
          '| Area reference point | Coordinates |', '|---|---|']
    L += [f'| {md(n)} | {la}, {ln} |' for n, la, ln in AREAS] + ['', '---', '']

    L += [anchor('areas'), '## Areas at a Glance', '', f'| Area | Places | From {ref_name} (nearest – farthest) | Mix |', '|---|---:|---|---|']
    for a in area_order:
        ps = [p for p in PLACES if area[p['id']] == a]
        ds = sorted(dist[p['id']] for p in ps)
        mix = collections.Counter(CAT[p['category']]['label'] for p in ps)
        L.append(f'| [{md(a)}](#area-{slug(a)}) | {len(ps)} | {fmt_dist(ds[0])} – {fmt_dist(ds[-1])} | '
                 + ', '.join(f'{md(k)} {v}' for k, v in mix.most_common()) + ' |')
    L += ['', '---', '']

    L += [anchor('index'), '## Category Index', '',
          f'Every place listed under each category (as in the app, including extra classifications), closest to {ref_name} first.', '']
    for c in CATS:
        ps = sorted((p for p in PLACES if in_cat(p, c['id'])), key=lambda p: dist[p['id']])
        L += [anchor(f'index-{c["id"]}'), f'### {md(c["label"])} ({len(ps)})', '',
              f'| Place | Type | Area | From {ref_name} | Rating |', '|---|---|---|---|---|']
        for p in ps:
            kinds = [cls_label(k) for k in classes(p) if k.partition('/')[0] == c['id']]
            typ = ' / '.join(k.split(' › ')[-1] for k in kinds) + ('' if p['category'] == c['id'] else f' (primary: {cls_label(primary(p))})')
            rating = f'{p["rating"]:.1f}' if isinstance(p.get('rating'), (int, float)) else '—'
            L.append(f'| [{md(p["name"])}](#place-{p["id"]}) | {cell(typ)} | {cell(area[p["id"]])} | {fmt_dist(dist[p["id"]])} | {rating} |')
        L.append('')
    L += ['---', '']

    L += [anchor('events-by-day'), '## Events by Day', '',
          f'All {len(EVENTS)} dated events; details in [Events.md](Events.md#events). Only **Confirmed** is certain.', '',
          '| Date | Time | Event | Venue | Area | Status |', '|---|---|---|---|---|---|']
    for e in sorted(EVENTS, key=ev_key):
        L.append(f'| {day_label(e["date"])} | {cell(ev_time(e))} | [{md(e["name"])}](Events.md#event-{e["id"]}) | '
                 f'[{md(BY_ID[e["placeId"]]["name"])}](#place-{e["placeId"]}) | {cell(area[e["placeId"]])} | {e["status"]} |')
    L += ['', '---', '']

    L += [anchor('by-area'), '## Places by Area', '']
    for a in area_order:
        ps = sorted((p for p in PLACES if area[p['id']] == a), key=lambda p: dist[p['id']])
        L += [anchor(f'area-{slug(a)}'), f'### {md(a)}', '', f'{len(ps)} places, closest to {ref_name} first.', '']
        for p in ps:
            L += overview_entry(p, area[p['id']], away(p['id']), ref_name)
    return L


def overview_entry(p, area, away, ref_name):
    kind = cls_label(primary(p)) + (' (also: ' + '; '.join(cls_label(c) for c in p['also']) + ')' if p.get('also') else '')
    rows = [f'**Type:** {md(kind)}', f'**Area:** {md(area)} · **From {ref_name}:** {away}',
            f'**Address:** {md(p["address"]) if p.get("address") else NA} · **Coordinates:** {p["lat"]}, {p["lng"]}',
            f'**Hours:** {md(p["hours"]) if p.get("hours") else NA}']
    if p.get('serving'):
        rows.append(f'**Serving:** {md(p["serving"])}')
    rating = f'{p["rating"]:.1f} / 5' + (f' ({num(p["reviewCount"])} reviews)' if isinstance(p.get('reviewCount'), int) else '') \
        if isinstance(p.get('rating'), (int, float)) else NA
    rows.append(f'**Price:** {md(zl(p["price"])) if p.get("price") not in (None, "") else NA} · **Rating:** {rating}')
    rows.append(f'**About:** {md(p["desc"])}')
    if p.get('items'):
        rows.append('**Highlights:** ' + ' · '.join(md(i['name']) for i in p['items']))
    v = VISIT['places'].get(p['id']) if p.get('visit') else None
    if v:
        bits = [x for x in (ADMISSION.get(v.get('admission')), v.get('priceSummary')) if x]
        for label, key in (('Allow', 'duration'), ('Best time', 'bestTime'), ('In winter', 'winter'), ('Booking', 'reservation'), ('Season', 'season')):
            if v.get(key):
                bits.append(f'{label}: {v[key]}')
        d = v.get('dates') or {}
        if d.get('start'):
            bits.append(f'Dates: {d["start"]} – {d.get("end", d["start"])}')
        if bits:
            rows.append('**Visiting:** ' + md(' · '.join(bits)))
    notes = [l.strip() for l in (p.get('notes') or '').split('\n') if l.strip().split(':')[0] in NOTE_KEYS]
    if notes:
        rows.append('**From notes:** ' + ' · '.join(md(l) for l in notes))
    seasonal = []
    if in_cat(p, 'christmas'):
        seasonal.append('Christmas: ' + ', '.join(cls_label(c) for c in classes(p) if c.startswith('christmas')))
    evs = sorted(EVENTS_AT.get(p['id'], []), key=ev_key)
    seasonal += [f'[{md(e["name"])}](Events.md#event-{e["id"]}) {md(ev_when(e))} ({e["status"]})' for e in evs]
    if seasonal:
        rows.append('**Seasonal and events:** ' + ' · '.join(s if s.startswith('[') else md(s) for s in seasonal))
    near = sorted((metres(p, q), q) for q in PLACES if q['id'] != p['id'])
    near = [(d, q) for d, q in near if d <= NEARBY_RADIUS][:6]
    if near:
        rows.append(f'**Nearby (≤ {NEARBY_RADIUS} m):** ' + ' · '.join(f'[{md(q["name"])}](#place-{q["id"]}) {d:.0f} m' for d, q in near))
    extra = []
    if p.get('menu'):
        extra.append(f'[Menu]({MENUS_MD}#menu-{p["menu"]})')
    if p.get('shops'):
        extra.append(f'[{p["shops"]} stores](Shopping.md#centre-{p["id"]})')
    rows.append('**Maps:** ' + ' · '.join(link(label.split(' (')[0], u) for label, u in map_links(p)))
    rows.append(f'**Details:** [{file_of(p)}]({file_of(p)}#place-{p["id"]}) · [Complete export]({COMPLETE}#place-{p["id"]})'
                + (' · ' + ' · '.join(extra) if extra else ''))
    return [anchor(f'place-{p["id"]}'), f'#### {md(p["name"])}', '', '  \n'.join(rows), '']


# ---------- Cross-file links ----------

def home_file(target):
    if target.startswith('place-') and target[6:] in BY_ID:
        return file_of(BY_ID[target[6:]])
    if target.startswith(('event-', 'day-')) or target == 'events':
        return 'Events.md'
    if target.startswith('menu-') or target == 'menus':
        return MENUS_MD
    if target.startswith(('centre-', 'store-')) or target == 'directories':
        return 'Shopping.md'
    if target.startswith(('cat-', 'sub-')):
        cat = target.split('-')[1]
        return FILE_OF_CAT.get(cat)
    return COMPLETE


def relink(files):
    """`](#x)` that has no anchor in its own file points to the file that holds x (its primary file first)."""
    anchors = {f: set(re.findall(r'<a id="([^"]+)"></a>', t)) for f, t in files.items()}
    out = {}
    for f, t in files.items():
        def fix(m):
            target = m.group(1)
            if target in anchors[f]:
                return m.group(0)
            dest = home_file(target)
            if target not in anchors.get(dest, ()):
                dest = next((g for g in files if target in anchors[g]), COMPLETE)
            return f']({dest}#{target})'
        out[f] = re.sub(r'\]\(#([^)]+)\)', fix, t)
    return out


# ---------- Validation ----------

def place_urls(p):
    us = list(p.get('links', {}).values())
    us += [s['url'] for s in p.get('sources', []) if s.get('url')]
    return us + [i['link'] for i in p.get('items', []) if i.get('link')]


def place_texts(p):
    t = [p.get('desc'), p.get('hours'), p.get('serving'), p.get('address')]
    t += [line for line in (p.get('notes') or '').split('\n') if line.strip()]
    t += [i.get('desc') for i in p.get('items', [])] + [i['name'] for i in p.get('items', [])]
    v = VISIT['places'].get(p['id']) if p.get('visit') else None
    if v:
        t += [v.get(k) for k in ('priceSummary', 'bestTime', 'duration', 'winter', 'reservation', 'restrictions', 'costForTwo',
                                 'freeDays', 'priceVerified', 'season', 'eventTimes', 'dressCode', 'age', 'accessibility')]
    return t


def event_texts(e):
    return [e.get('desc'), e.get('note'), e['name']]


def store_texts(s):
    return [s['desc'], s['promo'], s['taxFreeText'], s.get('conditions'), s.get('dealHeadline')]


def store_urls(s):
    return ([s['website']] if s.get('website') else []) + s.get('pages', []) + [x['url'] for x in s.get('sources', []) if x.get('url')]


def lost(text, texts=(), urls=()):
    texts = [t for t in texts if isinstance(t, str) and t.strip()]
    gone_t = [t for t in texts if md(t) not in text and cell(t) not in text]
    gone_u = [u for u in set(urls) if f'({url(u)})' not in text]
    return len(texts), gone_t, len(set(urls)), gone_u


def unknown_fields():
    unknown = []
    for p in PLACES:
        unknown += [f'place.{k}' for k in p if k not in KNOWN['place']]
        unknown += [f'links.{k}' for k in p.get('links', {}) if k not in KNOWN['links']]
        unknown += [f'item.{k}' for i in p.get('items', []) for k in i if k not in KNOWN['item']]
        unknown += [f'source.{k}' for s in p.get('sources', []) for k in s if k not in KNOWN['source']]
    unknown += [f'event.{k}' for e in EVENTS for k in e if k not in KNOWN['event']]
    for v in VISIT['places'].values():
        unknown += [f'visit.{k}' for k in v if k not in KNOWN['visit']]
        unknown += [f'ticket.{k}' for t in v.get('tickets', []) for k in t if k not in KNOWN['ticket']]
    for m in MENUS.values():
        unknown += [f'menu.{k}' for k in m if k not in KNOWN['menu']]
        for s in m['sections']:
            unknown += [f'section.{k}' for k in s if k not in KNOWN['section']]
            for i in s['items']:
                unknown += [f'menuItem.{k}' for k in i if k not in KNOWN['menuItem']]
                unknown += [f'option.{k}' for f in ('variants', 'extras') for o in i.get(f, []) for k in o if k not in KNOWN['option']]
    for c in CENTRES.values():
        unknown += [f'centre.{k}' for k in c if k not in KNOWN['centre']]
        unknown += [f'level.{k}' for l in c['levels'] for k in l if k not in KNOWN['level']]
        unknown += [f'store.{k}' for s in c['stores'] for k in s if k not in KNOWN['store']]
    return sorted(set(unknown))


def validate(files, stay):
    """[(file, check, expected, found, ok)] and the details of anything lost."""
    rows, problems = [], {}
    anchors = {f: re.findall(r'<a id="([^"]+)"></a>', t) for f, t in files.items()}

    def check(f, name, expected, found):
        rows.append((f, name, expected, found, expected == found))

    def count(f, prefix):
        return {a for a in anchors[f] if a.startswith(prefix)}

    store_ids = {f'store-{cid}-{s["id"]}' for cid, _, s in STORES}
    for f, t in files.items():
        check(f, 'Anchors are unique', len(anchors[f]), len(set(anchors[f])))
        targets = re.findall(r'\]\(([\w.]*\.md)?#([^)]+)\)', t)
        broken = sorted({(d or f) + '#' + a for d, a in targets if a not in set(anchors.get(d or f, []))})
        check(f, 'Links to sections (in this file and other files) that resolve', 0, len(broken))
        if broken:
            problems[f'{f}: broken links'] = broken[:10]
        check(f, 'Embedded images', 0, t.count('!['))
        check(f, 'App photo paths, photo files or inline image data', 0, len(re.findall(r'photos/[\w-]+/|\.webp|data:image', t, re.I)))
        check(f, 'Personal contact address from trip.json', 0, t.count(TRIP.get('contact', '\0')))

    def places_check(f, expected_places):
        exp = {f'place-{p["id"]}' for p in expected_places}
        check(f, 'Places with a full entry', len(exp), len(count(f, 'place-')))
        check(f, 'Exactly the expected places', exp, count(f, 'place-'))

    def text_check(f, texts, urls):
        n_t, gone_t, n_u, gone_u = lost(files[f], texts, urls)
        check(f, f'Text fields preserved verbatim ({n_t} checked)', 0, len(gone_t))
        check(f, f'Links preserved ({n_u} distinct URLs)', 0, len(gone_u))
        if gone_t or gone_u:
            problems[f'{f}: lost'] = (gone_t + gone_u)[:10]

    def menus_check(f, text):
        check(f, 'Menus', len(MENUS), len(count(f, 'menu-')))
        part = text[text.index('<a id="menus">'):]
        part = part[:part.index('<a id="quality">')] if '<a id="quality">' in part else part
        check(f, 'Menu items (table rows)', MENU_ITEMS, len(re.findall(r'^\| (?!Item \|)(?!---)', part, re.M)))

    def stores_check(f, text):
        check(f, 'Shopping centres', len(CENTRES), len(count(f, 'centre-')))
        check(f, 'Store branches with a full entry', store_ids, count(f, 'store-'))
        part = text[text.index('<a id="directories">'):]
        check(f, 'Store index rows', len(STORES), len(re.findall(r'^\| \[[^\]]+\]\((?:[\w.]*\.md)?#store-', part, re.M)))

    all_texts = [t for p in PLACES for t in place_texts(p)] + [t for e in EVENTS for t in event_texts(e)] \
        + [t for _, c, s in STORES for t in store_texts(s)] + [n for c in CENTRES.values() for n in c.get('notes', [])]
    all_urls = [u for p in PLACES for u in place_urls(p)] + [e[k] for e in EVENTS for k in ('ticket', 'source') if e.get(k)] \
        + [v['bookingUrl'] for v in VISIT['places'].values() if v.get('bookingUrl')] + [m['sourceUrl'] for m in MENUS.values()] \
        + [c[k] for c in CENTRES.values() for k in ('website', 'maps') if c.get(k)] + [u for _, _, s in STORES for u in store_urls(s)]

    f = COMPLETE
    places_check(f, PLACES)
    check(f, 'Events', len(EVENTS), len(count(f, 'event-')))
    stores_check(f, files[f])
    menus_check(f, files[f])
    check(f, 'Every category has a section', len(CATS), len(count(f, 'cat-')))
    text_check(f, all_texts, all_urls)
    check(f, 'Fields the export does not know (would be dropped)', 0, len(unknown_fields()))

    covered = set()
    for f, (_, cats) in TOPICS.items():
        ps = [p for p in PLACES if any(in_cat(p, c) for c in cats)]
        covered |= {p['id'] for p in ps}
        places_check(f, ps)
        texts = [t for p in ps for t in place_texts(p)]
        urls = [u for p in ps for u in place_urls(p)]
        if f == 'Events.md':
            check(f, 'Events', len(EVENTS), len(count(f, 'event-')))
            texts += [t for e in EVENTS for t in event_texts(e)]
            urls += [e[k] for e in EVENTS for k in ('ticket', 'source') if e.get(k)]
        if f == 'Shopping.md':
            stores_check(f, files[f])
            texts += [t for _, _, s in STORES for t in store_texts(s)] + [n for c in CENTRES.values() for n in c.get('notes', [])]
            urls += [u for _, _, s in STORES for u in store_urls(s)] + [c[k] for c in CENTRES.values() for k in ('website', 'maps') if c.get(k)]
        text_check(f, texts, urls)
    check('Topic files', 'Every place has a full entry in at least one topic file', len(PLACES), len(covered))

    menus_check(MENUS_MD, files[MENUS_MD])
    text_check(MENUS_MD, [], [m['sourceUrl'] for m in MENUS.values()])

    f = OVERVIEW
    places_check(f, PLACES)
    t = files[f]
    gone = [p['id'] for p in PLACES if md(p['desc']) not in t or md(p['name']) not in t]
    check(f, 'Every place shows its name and full description', 0, len(gone))
    check(f, 'Every place has Google Maps and Apple Maps links', len(PLACES),
          sum(1 for p in PLACES if all(f'({url(u)})' in t for _, u in map_links(p))))
    check(f, 'Every place links to its detailed entries', len(PLACES),
          sum(1 for p in PLACES if f'({file_of(p)}#place-{p["id"]})' in t and f'({COMPLETE}#place-{p["id"]})' in t))
    check(f, 'Events in the day table', len(EVENTS), len(re.findall(r'\(Events\.md#event-[^)]+\) \| \[', t)))
    if stay:
        check(f, 'Stay address and coordinates present', 2, int(md(stay['address']) in t) + int(f'{stay["lat"]:.8f}, {stay["lng"]:.8f}' in t))
    return rows, problems


def fmt_check(v):
    return f'{len(v)} ids' if isinstance(v, set) else str(v)


def main():
    out_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_OUT
    stay_file = out_dir / 'stay.json'
    stay = load(stay_file) if stay_file.exists() else None

    complete, issues = build_complete()
    files = {COMPLETE: complete}
    for f in TOPICS:
        files[f] = build_topic(f)
    files[MENUS_MD] = build_menus()
    files[OVERVIEW] = build_overview(stay)
    files[COMPLETE] += [anchor('validation'), '## Appendix C — Validation Against the Source Datasets', '',
                        'The export script (`Travel Application/content/tools/export_md.py`) re-read every file in this folder after '
                        'building it and compared it with the source files. It only reads `app/data/`; it never writes there.', '']
    files = relink({f: '\n'.join(lines) + '\n' for f, lines in files.items()})

    rows, problems = validate(files, stay)
    table = ['| File | Check | Expected | Found | Result |', '|---|---|---:|---:|---|']
    table += [f'| {f} | {md(name)} | {fmt_check(e)} | {fmt_check(fd)} | {"Pass" if ok else "**FAIL**"} |' for f, name, e, fd, ok in rows]
    table += ['', f'Duplicate records found: {issues["duplicates"]} · Places sharing an address or within 15 m: {issues["shared"]} · '
              f'Differences between active datasets: {issues["discrepancies"]}, of which substantive conflicts: {len(issues["conflicts"])} '
              '(see [Appendix B](#quality)).', '']
    files[COMPLETE] += '\n'.join(table) + '\n'

    out_dir.mkdir(parents=True, exist_ok=True)
    for f, t in files.items():
        (out_dir / f).write_text(t, encoding='utf-8', newline='\n')

    print(f'Wrote {out_dir}' + ('' if stay else ' (no stay.json: distances from Rynek Główny)'))
    for f, t in files.items():
        print(f'  {f:26} {len(t.encode("utf-8")):>10,} bytes {t.count(chr(10)):>7,} lines')
    print(f'{len(PLACES)} places, {len(STORES)} stores, {len(EVENTS)} events, {len(MENUS)} menus / {MENU_ITEMS} items')
    for f, name, e, fd, ok in rows:
        if not ok:
            print(f'  FAIL {f}: {name}: expected {fmt_check(e)}, found {fmt_check(fd)}')
    for k, v in problems.items():
        print(f'  {k}: {v}')
    print(f'{sum(1 for r in rows if r[4])}/{len(rows)} checks pass · duplicates {issues["duplicates"]} · '
          f'discrepancies {issues["discrepancies"]} · conflicts {issues["conflicts"]}')
    return 0 if all(r[4] for r in rows) else 1


if __name__ == '__main__':
    sys.exit(main())
