"""Seal the flights file for the app: python content/tools/seal_flights.py <krakow-flights.json> [--code CODE]

Encrypts the flights file (format at the top of app/js/flights.js) into app/data/flights.enc, which is safe to publish:
AES-256-GCM with a key derived from the trip code (PBKDF2-SHA256, 600 000 rounds). The phone asks for the code once,
keeps it, and imports every later sealed version by itself (js/flights.js).

Without --code a new random code is made and printed; the phone then needs it typed again. Reuse the code for updates.
Never commit the flights file or the code: keep both outside the repository.
"""
import argparse, json, os, secrets, sys
from pathlib import Path
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives import hashes

ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'  # Crockford base32: no I, L, O, U
ROUNDS = 600_000  # must match js/flights.js
MAGIC = b'KTF1'
OUT = Path(__file__).resolve().parents[2] / 'app' / 'data' / 'flights.enc'


def normalize(code):
    """Same as normCode in js/flights.js: case, spaces and dashes don't matter; O reads as 0, I and L as 1."""
    code = ''.join(c for c in code.upper() if c.isalnum())
    return code.translate(str.maketrans('OIL', '011'))


def new_code():
    raw = ''.join(secrets.choice(ALPHABET) for _ in range(12))  # 60 bits
    return '-'.join(raw[i:i + 4] for i in range(0, 12, 4))


def seal(data: bytes, code: str) -> bytes:
    salt, iv = os.urandom(16), os.urandom(12)
    key = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=ROUNDS).derive(normalize(code).encode())
    return MAGIC + salt + iv + AESGCM(key).encrypt(iv, data, None)


def open_sealed(blob: bytes, code: str) -> bytes:
    salt, iv, ct = blob[4:20], blob[20:32], blob[32:]
    key = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=ROUNDS).derive(normalize(code).encode())
    return AESGCM(key).decrypt(iv, ct, None)


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument('pack')
    ap.add_argument('--code')
    args = ap.parse_args()
    data = Path(args.pack).read_bytes()
    if json.loads(data).get('kind') != 'krakow-flights':
        sys.exit('not a flights file')
    code = args.code or new_code()
    if len(normalize(code)) < 12:
        sys.exit('the code needs at least 12 letters or digits')
    blob = seal(data, code)
    assert open_sealed(blob, code) == data  # self-check: the sealed file opens with this code
    OUT.write_bytes(blob)
    print(f'{OUT} ({len(blob) // 1024} KB)')
    if not args.code:
        print(f'New trip code: {code}')


if __name__ == '__main__':
    main()
