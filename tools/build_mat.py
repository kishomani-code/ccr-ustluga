"""v4.28: warehouse stock + MRF per ident (EP-3 E&I Materials FollowUp, sheet 'EP Materials') -> mat.json
Used by: punch "Waiting for materials" (rules in px.js), CCR-SPBA menu (SF list tools/spba_sf.json).
Usage: python3 tools/build_mat.py --input input --out mat.json   (file name must contain 'Materials_FollowUp')"""
import argparse, glob, json, os, re, collections, datetime as dt
ap = argparse.ArgumentParser(); ap.add_argument('--input', default='input'); ap.add_argument('--out', default='mat.json'); ap.add_argument('--file')
a = ap.parse_args()
f = a.file or next(iter(sorted([p for p in glob.glob(os.path.join(a.input, '**', '*'), recursive=True) if re.search(r'Materials.?Follow.?Up', os.path.basename(p), re.I)])), None)
if not f: print('no Materials FollowUp in input - mat.json unchanged'); raise SystemExit(0)
EXTRA = ['EIZOH00001', 'QHOUM00001', 'QAUMO00002', 'QAUMO00003', 'QLOOP00001', 'EBOXJ00004', 'EBOXJ00002', 'QFIRD00008', 'QSEFA00001', 'QSEFA00002', 'QSEFA00003', 'QSEFA00004', 'QSEFA00005', 'QREMO00001', 'QREMO00002',
         'SSAFS00002', 'SSAFS00003', 'SSAFS00010', 'ECTAG00001', 'ECTAG00002', 'EDDRC00002', 'ERSSC00004', 'ERSSC00007', 'ERSSC00008', 'EELSS00001']
SF = json.load(open(os.path.join(os.path.dirname(__file__), 'spba_sf.json')))
WANT = set(EXTRA) | {x['id'] for x in SF}
def rows():
    if f.lower().endswith('.xlsb'):
        from pyxlsb import open_workbook
        with open_workbook(f) as wb:
            with wb.get_sheet('EP Materials') as s:
                for r in s.rows(): yield [c.v for c in r]
    else:
        import openpyxl
        ws = openpyxl.load_workbook(f, read_only=True, data_only=True)['EP Materials']
        for r in ws.iter_rows(values_only=True): yield list(r)
num = lambda v: float(v) if isinstance(v, (int, float)) else (float(v) if re.fullmatch(r'\d+(\.\d+)?', str(v or '').strip()) else 0.0)
A = collections.defaultdict(lambda: {'rcv': 0, 'bal': 0, 'res': 0, 'cons': 0, 'mrf': set(), 'wh': set(), 'en': '', 'ru': '', 'u': '', 'pl': set()})
hi = None
for i, r in enumerate(rows()):
    if hi is None:
        if r and any(str(x).strip() == 'Ident' for x in r if x is not None):
            hi = i; H = [str(x).strip() if x is not None else '' for x in r]
            # 23.12.2026: true stock = second balance set (StockBalance2 / ReservedMRF2, unit UnitKey2); the first set is not maintained
            C = {k: next((H.index(n) for n in names if n in H), d) for k, names, d in (
                ('id', ['Ident'], 5), ('q', ['Qty2', 'Qty'], 16), ('b', ['StockBalance2', 'StockBalance'], 20), ('r', ['ReservedMRF2', 'ReservedMRF'], 21),
                ('c', ['Consumption2', 'Сonsumption2', 'Consumption', 'Сonsumption'], 22), ('u', ['UnitKey2', 'UnitKey'], 15), ('wh', ['PlaceofUnloading'], 19),
                ('en', ['DescriptionENG'], 10), ('ru', ['DescriptionRU'], 11), ('pl', ['Packinglist/1'], 1))}
            C['m'] = 37 + (C['id'] - 5); print('columns', C)
        continue
    if len(r) <= max(C.values()): continue
    idn = str(r[C['id']] or '').strip()
    if idn not in WANT: continue
    o = A[idn]
    o['rcv'] += num(r[C['q']]); o['bal'] += num(r[C['b']]); o['res'] += num(r[C['r']]); o['cons'] += num(r[C['c']])
    if num(r[C['r']]) > 0 and r[C['m']]: o['mrf'].add(str(r[C['m']]).strip())
    if num(r[C['b']]) > 0 and r[C['wh']]: o['wh'].add(str(r[C['wh']]).strip())
    if r[C['pl']]: o['pl'].add(str(r[C['pl']]).strip())
    o['en'] = o['en'] or str(r[C['en']] or '')[:160]; o['ru'] = o['ru'] or str(r[C['ru']] or '')[:160]; o['u'] = o['u'] or str(r[C['u']] or '').strip()
out = {k: {**{x: v[x] for x in ('rcv', 'bal', 'res', 'cons', 'en', 'ru', 'u')}, 'mrf': sorted(v['mrf'])[:6], 'wh': sorted(v['wh'])[:4], 'pl': sorted(v['pl'])[:6]} for k, v in A.items()}
fd = re.search(r'(\d\d\.\d\d\.\d{4})', os.path.basename(f))
json.dump({'date': os.environ.get('MATDATE') or (fd and fd.group(1)) or dt.datetime.now().strftime('%d.%m.%Y'), 'src': os.path.basename(f), 'm': out, 'sf': SF}, open(a.out, 'w'), ensure_ascii=False, separators=(',', ':'))
print(f'materials follow-up {os.path.basename(f)}: {len(out)} idents with stock / MRF -> {a.out}')
