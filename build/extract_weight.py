import openpyxl, json, math, statistics
from collections import Counter, defaultdict

SRC = "../ยอดขาย_น้ำหนัก_รายวัน.xlsx"
wb = openpyxl.load_workbook(SRC, data_only=True)
ws = wb['Sheet1']

def money(v):
    if v is None: return 0.0
    if isinstance(v, (int, float)): return float(v)
    return float(str(v).replace('฿','').replace(',','').strip() or 0)

rows_all = list(ws.iter_rows(min_row=2, values_only=True))
print("raw rows:", len(rows_all))
print("P_Group values:", Counter(r[0] for r in rows_all))

# --- filters per spec
rows = [r for r in rows_all
        if r[0] in ('Chicken','Pork')
        and r[3] and str(r[3]).startswith('สาขา')]
print("after filter:", len(rows), "(expect 1496)")

branches = defaultdict(lambda: {"zone":None, "chicken":0.0, "pork":0.0,
                                "salesC":0.0, "salesP":0.0, "volC":0.0, "volP":0.0})
for pg, area, sub, wh, vol, tot, daily, wt in rows:
    b = branches[wh]
    b["zone"] = area
    key = "chicken" if pg == "Chicken" else "pork"
    b[key] += float(wt or 0)
    b["salesC" if pg=="Chicken" else "salesP"] += money(daily)
    b["volC" if pg=="Chicken" else "volP"] += float(vol or 0)

print("unique branches:", len(branches), "(expect 748)")
# every branch should have exactly 2 rows
cnt = Counter(r[3] for r in rows)
print("branches without exactly 2 rows:", [k for k,v in cnt.items() if v!=2][:5])
print("zones:", sorted({b['zone'] for b in branches.values()}))

def stats(vals):
    v = sorted(vals); n = len(v)
    def q(p):
        k=(n-1)*p; f=math.floor(k); c=math.ceil(k)
        return v[f] if f==c else v[f]*(c-k)+v[c]*(k-f)
    return {"n":n, "sum":sum(v), "mean":sum(v)/n, "median":q(.5), "min":v[0], "max":v[-1],
            "q1":q(.25), "q3":q(.75), "sd":statistics.pstdev(v), "sdSample":statistics.stdev(v)}

tot = [b["chicken"]+b["pork"] for b in branches.values()]
s = stats(tot)
print("\n=== TOTAL mode (chicken+pork) ===")
for k in ("n","mean","median","min","max","q1","q3","sd","sdSample"):
    print(f"  {k:9s} {s[k]:,.4f}")
print("  IQR      ", f"{s['q3']-s['q1']:,.2f}")
print("chicken chain total:", f"{sum(b['chicken'] for b in branches.values()):,.2f}", "(expect ~442,196)")
print("pork    chain total:", f"{sum(b['pork'] for b in branches.values()):,.2f}", "(expect ~432,531)")
print("grand   chain total:", f"{s['sum']:,.2f}")

# ================= emit JSON =================
zones = sorted({b['zone'] for b in branches.values()}, key=lambda z:int(z.split()[-1]))
zi = {z:i for i,z in enumerate(zones)}
items = sorted(branches.items(), key=lambda kv: -(kv[1]['chicken']+kv[1]['pork']))
out = {
  "zones": zones,
  # [order, name, zoneIdx, wChicken, wPork, salesChicken, salesPork]
  "branches": [[i+1, name, zi[b['zone']], round(b['chicken'],3), round(b['pork'],3),
                round(b['salesC'],2), round(b['salesP'],2)]
               for i,(name,b) in enumerate(items)],
}
with open('weight.json','w',encoding='utf-8') as f:
    json.dump(out, f, ensure_ascii=False, separators=(',',':'))
import os
print("\nweight.json bytes:", os.path.getsize('weight.json'))
print("sample:", out['branches'][0], out['branches'][-1])

# sanity: recompute stats from emitted (rounded) values for each mode
for mode,f in (("chicken",lambda r:r[3]),("pork",lambda r:r[4]),("total",lambda r:r[3]+r[4])):
    v=[f(r) for r in out['branches']]
    s=stats(v)
    print(f"  {mode:8s} n={s['n']} sum={s['sum']:,.1f} mean={s['mean']:,.2f} med={s['median']:,.2f} "
          f"min={s['min']:,.2f} max={s['max']:,.2f} q1={s['q1']:,.2f} q3={s['q3']:,.2f} sd={s['sd']:,.2f}")
