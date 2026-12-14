#!/usr/bin/env python3
"""Add Korean (외래어 표기법) spellings of foreign names to names.sqlite3.

Runs hangulize (github.com/hangulize/hangulize, via the Go tool in this folder)
over every given name and surname of the supported countries and stores the
results in a `hangul_names` table. Names hangulize cannot handle, and countries
without a hangulize language (GB, IE, FR, BE, DK, NO), and Greek names in Latin script, get
no row: the app shows the original spelling for them.

Usage:
    (cd scripts/suite-names && go build -o hz .)
    python3 scripts/suite-names/build_hangul.py server/node/data/names.sqlite3
"""
import re
import sqlite3
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
LANG = {
    'AT': 'deu', 'CH': 'deu', 'DE': 'deu', 'CZ': 'ces', 'ES': 'spa', 'FI': 'fin',
    'HU': 'hun', 'IT': 'ita', 'NL': 'nld', 'PL': 'pol', 'PT': 'por', 'RU': 'rus',
    'SE': 'swe', 'JP': 'jpn', 'GR': 'ell',
}
# Kanji given names the morphological analyzer reads wrong.
OVERRIDES = {
    ('JP', '七夏'): '나나카', ('JP', '充'): '미쓰루', ('JP', '学'): '마나부',
    ('JP', '拓真'): '다쿠마', ('JP', '治'): '오사무', ('JP', '涼平'): '료헤이',
    ('JP', '知実'): '도모미', ('JP', '聡太郎'): '소타로', ('JP', '裕太'): '유타',
    ('JP', '里佳'): '리카', ('JP', '陽子'): '요코',
}
HANGUL = re.compile(r'^[가-힣]+(?: [가-힣]+)*$')


def main() -> int:
    con = sqlite3.connect(sys.argv[1])
    names = sorted({
        (cc, name)
        for table in ('given_names', 'surnames')
        for cc, name in con.execute(f'SELECT country_code, name FROM {table}')
        if cc in LANG
    })
    stdin = ''.join(f'{LANG[cc]}\t{name}\n' for cc, name in names)
    out = subprocess.run([str(HERE / 'hz')], input=stdin, capture_output=True, text=True, check=True).stdout.split('\n')
    rows = []
    for (cc, name), h in zip(names, out):
        h = OVERRIDES.get((cc, name), h.strip())
        if h and HANGUL.match(h):
            rows.append((cc, name, h))
    con.execute('DROP TABLE IF EXISTS hangul_names')
    con.execute('CREATE TABLE hangul_names (country_code TEXT NOT NULL, name TEXT NOT NULL, hangul TEXT NOT NULL, '
                'PRIMARY KEY (country_code, name)) WITHOUT ROWID')
    con.executemany('INSERT INTO hangul_names VALUES (?, ?, ?)', rows)
    con.execute("INSERT OR REPLACE INTO metadata (key, value) VALUES ('source_hangul', 'hangulize v0.5.0 (github.com/hangulize/hangulize)')")
    con.commit()
    con.execute('VACUUM')
    print(f'{len(rows)} / {len(names)} names hangulized')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
