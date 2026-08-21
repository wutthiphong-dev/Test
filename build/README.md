# Build pipeline

`cold-chain-pilot-dashboard.html` is generated, not hand-edited. The weight data is
converted to JSON once at build time and embedded in the page, so the browser never
reads the `.xlsx` at runtime.

## Files

| File | Role |
|---|---|
| `extract_weight.py` | Reads `ยอดขาย_น้ำหนัก_รายวัน.xlsx` (Sheet1), filters and aggregates it, writes `weight.json`. Prints the reference statistics so the numbers can be checked against the source. |
| `build_dashboard.py` | Injects `weight.json` into `add_script.js`, then inserts the sidebar, the styles, the weight page and the script into `dashboard_base.html`. |
| `dashboard_base.html` | The original sales-only dashboard. Treated as read-only input. |
| `add_sidebar.html` | Sidebar navigation markup. |
| `add_page.html` | Weight overview page markup. |
| `add_style.css` | Styles for the sidebar and the weight page — new selectors only. |
| `add_script.js` | Weight page logic, wrapped in an IIFE. `__WDATA__` is the JSON placeholder. |

## The base file is never edited

`build_dashboard.py` only *inserts* three blocks into the base dashboard, then asserts
that stripping those exact blocks back out reproduces the base file character for
character. If any existing markup, CSS or JS were changed, the build fails. The sales
page therefore keeps its original layout, charts, table, filters and behaviour; the
sidebar only shifts it right by its own width.

The new CSS is appended in its own `<style>` block after the original, and defines
only new selectors. The new JS is a separate `<script>` wrapped in an IIFE, so it
cannot collide with the existing top-level bindings. New table rows use `data-w`
rather than `data-nm`, so the existing detail-drawer code never selects them.

## Data preparation

From 1,511 rows the extractor keeps rows where `P_Group` is `Chicken` or `Pork`
(dropping the `ผลรวมทั้งหมด` roll-up) and `WH` starts with `สาขา` (dropping the
per-zone subtotal rows), leaving 1,496 rows = 748 branches × 2 product groups.
`Total Sales(invat)` and `ยอดขายรายวัน` are stripped of `฿` and `,` before use.

Two independent checks confirm the filtering neither drops nor double-counts rows:

- the extractor's grand total reproduces the workbook's own `ผลรวมทั้งหมด` row
  (874,727.78 kg/day);
- branch names, zones and daily sales match the sales dataset used by the original
  dashboard for all 748 branches.

Standard deviation is the population SD (ddof=0).

## Run

```bash
pip install openpyxl
cd build
python3 extract_weight.py     # -> weight.json
python3 build_dashboard.py    # -> ../cold-chain-pilot-dashboard.html
```
