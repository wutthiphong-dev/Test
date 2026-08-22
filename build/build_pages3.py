"""
Inserts the sidebar entries, styles, page shells and script for the four
loss pages into the existing dashboard.

Nothing already in the file is edited. The build inserts three blocks and
then asserts that removing exactly those blocks reproduces the base file
character for character, so the sales, weight and existing sidebar markup
cannot drift.
"""
import os

BASE = 'dashboard_base3.html'          # dashboard with sidebar + sales + weight pages
OUT  = '../cold-chain-pilot-dashboard.html'
R = lambda p: open(p, encoding='utf-8').read()

base  = R(BASE)
nav   = R('add3_nav.html').rstrip('\n')
css   = R('add3_style.css').rstrip('\n')
pages = R('add3_pages.html').rstrip('\n')
js    = R('add3_script.js').rstrip('\n')
data  = R('loss.json')

assert '</script' not in data.lower()
js = js.replace('__LDATA__', data)
assert '__LDATA__' not in js

NAV_ANCHOR = '</nav>\n  <div class="sb-foot">'
assert base.count(NAV_ANCHOR) == 1 and base.count('</head>') == 1 and base.count('</body>') == 1

NAV_ADD  = '\n<!-- ===== added: loss pages nav ===== -->\n' + nav + '\n  '
HEAD_ADD = '\n<!-- ===== added: styles for the loss pages ===== -->\n<style>\n' + css + '\n</style>\n'
BODY_ADD = ('\n<!-- ===== added: loss pages ===== -->\n' + pages + '\n<script>\n' + js + '\n</script>\n')

out = base.replace(NAV_ANCHOR, NAV_ADD + NAV_ANCHOR, 1)
out = out.replace('</head>', HEAD_ADD + '</head>', 1)
out = out.replace('</body>', BODY_ADD + '</body>', 1)

check = out.replace(NAV_ADD, '', 1).replace(HEAD_ADD, '', 1).replace(BODY_ADD, '', 1)
assert check == base, 'existing content was modified!'

open(OUT, 'w', encoding='utf-8').write(out)
print(f'base   : {len(base):,} chars')
print(f'output : {len(out):,} chars (+{len(out)-len(base):,})')
print(f'on disk: {os.path.getsize(OUT):,} bytes')
print('VERIFIED: sales page, weight page and existing sidebar preserved character for character')
