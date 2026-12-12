"""Self-check for places.py: python content/tools/test_places.py (prints OK or fails on an assert)."""

import places as P

# ids: Polish letters fold to ASCII; a second branch gets its street, then a number
assert P.slugify('Café Łódź – Kraków!') == 'cafe-lodz-krakow'
assert P.street_slug('ul. Floriańska 12/3, 31-019 Kraków') == 'florianska'
assert P.new_id({'name': 'Charlotte'}, set()) == 'charlotte'
assert P.new_id({'name': 'Charlotte', 'address': 'plac Szczepański 2'}, {'charlotte'}) == 'charlotte-szczepanski'
assert P.new_id({'name': 'Charlotte', 'address': 'plac Szczepański 2'}, {'charlotte', 'charlotte-szczepanski'}) == 'charlotte-szczepanski-2'

# duplicates: similar name AND (same spot OR same address). A shared Instagram or name alone is a branch, not a duplicate.
a = {'name': 'Charlotte', 'lat': 50.0637, 'lng': 19.9351, 'address': 'plac Szczepański 2, 31-011 Kraków',
     'links': {'instagram': 'https://www.instagram.com/charlotte/'}}
assert P.same_place(a, {'name': 'Charlotte Chleb i Wino', 'lat': 50.06372, 'lng': 19.93515})           # 3 m away
assert P.same_place(a, {'name': 'charlotte', 'lat': 50.07, 'lng': 19.95, 'address': 'pl. Szczepański 2'})  # same address
assert not P.same_place(a, {'name': 'Charlotte', 'lat': 50.0510, 'lng': 19.9450, 'address': 'ul. Szeroka 1',
                            'links': {'instagram': 'https://www.instagram.com/charlotte/'}})          # another branch
assert not P.same_place(a, {'name': 'Other Café', 'lat': 50.0637, 'lng': 19.9351})                      # neighbour

# merge: empty input never wipes; lists merge by key; the id never changes
old = {'id': 'x', 'name': 'X', 'desc': 'Keep', 'links': {'website': 'https://x.pl'},
       'items': [{'name': 'Latte', 'price': 14}], 'photos': [{'src': 'photos/x/01.webp', 'credit': 'Own photo'}]}
new = P.normalize({'id': 'y', 'desc': '', 'links': {'instagram': '@x.cafe', 'menu': ''},
                   'items': [{'name': 'latte', 'price': 15}, {'name': 'Cake'}],
                   'photos': [{'src': 'photos/x/01.webp', 'caption': 'Bar'}]})
m = P.merge(old, new)
assert m['id'] == 'x' and m['desc'] == 'Keep'
assert m['links'] == {'website': 'https://x.pl', 'instagram': 'https://www.instagram.com/x.cafe/'}
assert [i['name'].lower() for i in m['items']] == ['latte', 'cake'] and m['items'][0]['price'] == 15
assert m['photos'] == [{'src': 'photos/x/01.webp', 'credit': 'Own photo', 'caption': 'Bar'}]
assert P.merge(m, P.normalize(new)) == m  # re-running the same import changes nothing

# welcome crop: 1:2 portrait around the subject, clamped inside the photo; tall photos lose top and bottom equally
assert P.portrait_box(3000, 2000, 0.5) == (1000, 0, 2000, 2000)
assert P.portrait_box(3000, 2000, 0.95) == (2000, 0, 3000, 2000)
assert P.portrait_box(1000, 2400, 0.5) == (0, 200, 1000, 2200)

# subcategory: one of its category's configured ids, nothing else
cats = {'cafe': {'id': 'cafe', 'subcategories': [{'id': 'coffee'}]}, 'shopping': {'id': 'shopping'}}
rec = {'id': 'x', 'name': 'X', 'category': 'cafe', 'lat': 50.06, 'lng': 19.94, 'address': 'ul. Floriańska 1'}
sub_errors = lambda r: [e for e in P.check_record(r, cats, True)[0] if 'subcategor' in e]
assert not sub_errors(rec) and not sub_errors({**rec, 'subcategory': 'coffee'})
assert sub_errors({**rec, 'subcategory': 'tea'}) and sub_errors({**rec, 'category': 'shopping', 'subcategory': 'coffee'})

assert P.instagram_url('https://instagram.com/some_cafe?igsh=abc') == 'https://www.instagram.com/some_cafe/'

# multiple classifications: real category/subcategory ids, never a repeat of the primary one
cats['breakfast'] = {'id': 'breakfast', 'subcategories': [{'id': 'brunch'}]}
also_errors = lambda r: [e for e in P.check_record(r, cats, True)[0] if 'also' in e]
assert not also_errors({**rec, 'also': ['breakfast/brunch', 'shopping']})
assert also_errors({**rec, 'also': ['breakfast/lunch']}) and also_errors({**rec, 'also': ['bars']})
assert also_errors({**rec, 'subcategory': 'coffee', 'also': ['cafe/coffee']})

# opening hours: a date exception is readable; anything else stays text only
assert P.hours_readable('Mon–Sat 8:00–20:00 · Dec 17 8:00–16:00 · Dec 24–26 closed (note)')
assert not P.hours_readable('Dec 40 8:00–16:00')

# menus: every research format becomes krakow-menu/2 with units, portions, variants and status kept
assert P.menu_unit('per100g') == ('100 g', None) and P.menu_unit('per 40 ml') == ('40 ml', None)
assert P.menu_unit('portion') == (None, None) and P.menu_unit('per serving (30 g or 50 g)') == (None, '30 g or 50 g')
steak = {'schemaVersion': 1, 'placeId': 's', 'name': 'S', 'completeness': 'complete (food)', 'source': {'url': 'https://s.pl', 'retrieved': '2026-12-12', 'menuDate': '2026-03'},
         'sections': [{'name': 'Steaks', 'namePl': 'Steki', 'items': [{'name': 'Rib eye', 'namePl': 'Antrykot', 'descPl': 'x', 'price': 54, 'unit': 'per100g', 'weight': '300 g', 'options': [{'label': 'XL', 'price': 60}]}]}]}
m = P.normalize_menu(steak)
assert m['status'] == 'complete' and m['placeIds'] == ['s'] and m['sections'][0]['titleOriginal'] == 'Steki'
assert m['sections'][0]['items'][0] == {'name': 'Rib eye', 'nameOriginal': 'Antrykot', 'price': 54, 'unit': '100 g', 'portion': '300 g', 'variants': [{'name': 'XL', 'price': 60}]}
assert P.auto_warning(m).startswith('Menu from Mar 2026') and P.auto_warning({**m, 'menuDate': '2026-11'}) is None
sushi = {'placeId': 'x', 'name': 'X', 'status': 'partial', 'source': {'url': 'https://x.pl', 'retrieved': '2026-12-12', 'validity': 'PDF from 2022'},
         'sections': [{'title': 'Nigiri', 'items': [{'name': 'Sake', 'price': None, 'priceText': '27 / 30', 'pieces': 2}]}]}
m = P.normalize_menu(sushi)
assert m['status'] == 'partial' and m['dateNote'] == 'PDF from 2022' and m['sections'][0]['items'][0] == {'name': 'Sake', 'priceText': '27 / 30', 'pieces': 2}
assert not P.check_menu('x', m, {'x'})[0]

# photos: a grainy image still ends up under the documented size caps (300 KB full size, 80 KB thumbnail)
from PIL import Image
grainy = Image.merge('RGB', [Image.effect_noise((1600, 1200), s) for s in (40, 50, 60)])
assert len(P.encode(grainy, P.LARGE)) <= P.LARGE[2] and len(P.encode(grainy, P.SMALL)) <= P.SMALL[2]
print('OK')
