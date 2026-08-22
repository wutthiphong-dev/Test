"""
Reads ยอดขาย_น้ำหนัก_รายวัน.xlsx (4 sheets) and writes loss.json for the
waste / discount / weight-loss / summary pages.

Every sheet names its columns differently, so each one gets an explicit map.
Rows are kept only when the product group is Chicken or Pork (dropping the
'ผลรวมทั้งหมด' roll-up) and the branch name starts with 'สาขา' (dropping the
per-zone subtotal rows).

Zones come from the sales sheet for every page, so all pages share the same
seven zones. The loss sheets carry an extra 'ปิด' area for five branches that
the sales sheet still files under เขต 1 / เขต 2.
"""
import openpyxl, json, math, os
from collections import defaultdict

SRC = "../ยอดขาย_น้ำหนัก_รายวัน.xlsx"
OUT = "loss.json"

def money(v):
    if v is None: return 0.0
    if isinstance(v, (int, float)): return float(v)
    return float(str(v).replace('฿', '').replace(',', '').strip() or 0)

wb = openpyxl.load_workbook(SRC, data_only=True)

# ---- sheet column maps: (product group, branch name, {field: column index}) ----
SHEETS = {
    'waste':    ('ของเสีย',      0, 3, {'qty':4, 'amount':5}),
    'discount': ('ลดราคา',       0, 3, {'vol':4, 'yellow':5, 'detail':6}),
    'wloss':    ('น้ำหนักหาย',   0, 3, {'qty':4, 'total':5}),   # header is 'P-Group' here
}

def keep(row, pg, nm):
    return row[pg] in ('Chicken', 'Pork') and row[nm] and str(row[nm]).startswith('สาขา')

# ---- sales sheet: the 748-branch spine everything left-joins onto ----
sales = {}
for r in wb['ยอดขาย น้ำหนัก'].iter_rows(min_row=2, values_only=True):
    if keep(r, 0, 3):
        d = sales.setdefault(r[3], {'zone':r[1], 'dailyC':0.0, 'dailyP':0.0,
                                    'totalC':0.0, 'totalP':0.0})
        side = 'C' if r[0] == 'Chicken' else 'P'
        d['daily' + side] += money(r[6])
        d['total' + side] += money(r[5])
assert len(sales) == 748, len(sales)

# ---- loss sheets ----
data = {}
for key, (sheet, pg, nm, cols) in SHEETS.items():
    per = defaultdict(lambda: defaultdict(float))
    for r in wb[sheet].iter_rows(min_row=2, values_only=True):
        if not keep(r, pg, nm): continue
        side = 'C' if r[pg] == 'Chicken' else 'P'
        for f, ci in cols.items():
            per[r[nm]][f + side] += money(r[ci])
    data[key] = per
    missing = set(per) - set(sales)
    assert not missing, f"{sheet}: branches absent from the sales sheet: {sorted(missing)[:5]}"
    print(f"{sheet:12s} branches={len(per):4d}")

zones = sorted({v['zone'] for v in sales.values()}, key=lambda z: int(z.split()[-1]))
zi = {z:i for i, z in enumerate(zones)}

def sd(v):                       # sample SD (ddof=1) — matches the reference figures
    n = len(v)
    if n < 2: return 0.0
    m = sum(v)/n
    return math.sqrt(sum((x-m)**2 for x in v)/(n-1))
def stats(v):
    a = sorted(v); n = len(a)
    q = lambda p: (lambda k, f, c: a[f] if f == c else a[f]*(c-k) + a[c]*(k-f))(
        (n-1)*p, math.floor((n-1)*p), math.ceil((n-1)*p))
    return dict(n=n, sum=sum(a), mean=sum(a)/n, median=q(.5), min=a[0], max=a[-1],
                q1=q(.25), q3=q(.75), sd=sd(a))

r2 = lambda x: round(x, 2)
rows = []
for name in sorted(sales, key=lambda n: -(sales[n]['totalC'] + sales[n]['totalP'])):
    s = sales[name]
    w, d, l = data['waste'].get(name), data['discount'].get(name), data['wloss'].get(name)
    flags = (1 if w else 0) | (2 if d else 0) | (4 if l else 0)
    rows.append([
        name, zi[s['zone']], r2(s['dailyC']), r2(s['dailyP']), r2(s['totalC']), r2(s['totalP']),
        r2(w['amountC']) if w else 0, r2(w['amountP']) if w else 0,
        r2(d['detailC']) if d else 0, r2(d['detailP']) if d else 0,
        r2(d['yellowC']) if d else 0, r2(d['yellowP']) if d else 0,
        r2(l['totalC'])  if l else 0, r2(l['totalP'])  if l else 0,
        flags,
    ])
for i, r in enumerate(rows): r.insert(0, i+1)     # rank by cumulative sales

out = {"zones": zones,
       "days": round(sum(v['totalC'] + v['totalP'] for v in sales.values())
                     / sum(v['dailyC'] + v['dailyP'] for v in sales.values())), "b": rows}
json.dump(out, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(f"\n{OUT}: {os.path.getsize(OUT):,} bytes · period = {out['days']} days")

# ---- verification against the stated reference figures ----
REF = {
  'ของเสีย  (Amount)':      (lambda r: r[7]+r[8],   dict(n=734, sum=36573457,  mean=49828,  median=44024,  mn=20,   mx=213504,   q1=29018,  q3=64201,  sd=31134),  1),
  'ลดราคา   (DetailTotal)': (lambda r: r[9]+r[10], dict(n=725, sum=281460835, mean=388222, median=269729, mn=37,   mx=3552919,  q1=105681, q3=512888, sd=427748), 2),
  'น้ำหนักหาย (Total)':      (lambda r: r[13]+r[14], dict(n=736, sum=182384006, mean=247804, median=236395, mn=1987, mx=718052,   q1=169460, q3=327198, sd=118305), 4),
}
print(f"\n{'metric':26s} {'computed':>16s} {'reference':>16s}")
ok = True
for label, (f, ref, bit) in REF.items():
    vals = [f(r) for r in rows if r[15] & bit]
    s = stats(vals)
    got = dict(n=s['n'], sum=s['sum'], mean=s['mean'], median=s['median'],
               mn=s['min'], mx=s['max'], q1=s['q1'], q3=s['q3'], sd=s['sd'])
    print(f"-- {label}")
    for k in ('n','sum','mean','median','mn','mx','q1','q3','sd'):
        good = abs(got[k]-ref[k]) <= 1.0
        ok &= good
        print(f"   {k:8s} {got[k]:>16,.0f} {ref[k]:>16,.0f}  {'ok' if good else 'MISMATCH'}")
# chicken / pork splits
for label, ci, pi, rc, rp in (('waste', 7, 8, 9482485, 27090972),
                              ('detail', 9, 10, 117705697, 163755138),
                              ('yellow', 11, 12, 16682018, 20011254),
                              ('wloss', 13, 14, 108527995, 73856011)):
    c, p = sum(r[ci] for r in rows), sum(r[pi] for r in rows)
    good = abs(c-rc) <= 1 and abs(p-rp) <= 1
    ok &= good
    print(f"   split {label:7s} C {c:>14,.0f} / P {p:>14,.0f}  {'ok' if good else 'MISMATCH'}")
print('\nALL REFERENCE FIGURES MATCH' if ok else '\n*** MISMATCH — check the filtering ***')
