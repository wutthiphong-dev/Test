import json, os

ORIG = 'dashboard_base.html'                  # the original sales-only dashboard
OUT  = '../cold-chain-pilot-dashboard.html'
R = lambda p: open(p, encoding='utf-8').read()

orig    = R(ORIG)
sidebar = R('add_sidebar.html').rstrip('\n')
page    = R('add_page.html').rstrip('\n')
css     = R('add_style.css').rstrip('\n')
js      = R('add_script.js').rstrip('\n')
wdata   = R('weight.json')

assert '</script' not in wdata.lower()
js = js.replace('__WDATA__', wdata)
assert '__WDATA__' not in js

CDN = '<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js"></script>'

HEAD_ADD = '\n<!-- ===== added: styles for sidebar + weight page ===== -->\n<style>\n' + css + '\n</style>\n'
BODY_TOP = '\n<!-- ===== added: sidebar navigation ===== -->\n' + sidebar + '\n'
BODY_END = ('\n<!-- ===== added: weight overview page ===== -->\n' + page + '\n'
            + CDN + '\n<script>\n' + js + '\n</script>\n')

# --- insert
assert orig.count('</head>') == 1 and orig.count('<body>') == 1 and orig.count('</body>') == 1
out = orig.replace('</head>', HEAD_ADD + '</head>', 1)
out = out.replace('<body>', '<body>' + BODY_TOP, 1)
out = out.replace('</body>', BODY_END + '</body>', 1)

# --- verify the original is untouched: strip exactly what we added, compare to source
check = out.replace(HEAD_ADD, '', 1).replace(BODY_TOP, '', 1).replace(BODY_END, '', 1)
assert check == orig, "original content was modified!"

open(OUT, 'w', encoding='utf-8').write(out)
print('original bytes :', len(orig))
print('output bytes   :', len(out), f'(+{len(out)-len(orig):,})')
print('VERIFIED: original markup, CSS and JS preserved byte-for-byte')
