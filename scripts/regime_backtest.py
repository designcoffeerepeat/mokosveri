# Proxy backtest for the market regime board (public/regime.js).
#
# The board reads live SPY, QQQ and SPX option chains. There is no free
# history of those chains, so the board itself cannot be replayed. This tests
# the regime idea on the closest free history: SqueezeMetrics' daily S&P 500
# dealer gamma estimate (GEX, free CSV) with S&P 500 daily prices from Yahoo.
# Each day's GEX (published after that day's close) is used to judge the NEXT
# day only, so there is no lookahead.
#
# Run: python3 scripts/regime_backtest.py   (needs network, no keys)
import csv, io, json, math, statistics as st, urllib.request
from datetime import datetime, timezone

UA = {'User-Agent': 'Mozilla/5.0'}
def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60).read()

g = json.loads(get('https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?period1=1293840000&period2=4102444800&interval=1d'))['chart']['result'][0]
q = g['indicators']['quote'][0]
px = {}
for i, t in enumerate(g['timestamp']):
    o, h, l, c = q['open'][i], q['high'][i], q['low'][i], q['close'][i]
    if None in (o, h, l, c):
        continue
    px[datetime.fromtimestamp(t + g['meta'].get('gmtoffset', 0), timezone.utc).strftime('%Y-%m-%d')] = (o, h, l, c)
rows = sorted((r['date'], float(r['gex'])) for r in csv.DictReader(io.StringIO(get('https://squeezemetrics.com/monitor/static/DIX.csv').decode())) if r['date'] in px and r['gex'])
dates = [d for d, _ in rows]
print('days',len(rows),dates[0],dates[-1], 'neg share %.1f%%'%(100*sum(1 for _,x in rows if x<0)/len(rows)))
# build records: signal at close of day t, outcome day t+1
rec=[]
for i in range(1,len(rows)-1):
    d0,gex=rows[i]; dp=rows[i-1][0]; d1=rows[i+1][0]
    o,h,l,c=px[d0]; cp=px[dp][3]; o1,h1,l1,c1=px[d1]
    rec.append(dict(d=d0,gex=gex,r0=c/cp-1,r1=c1/c-1,rng1=(h1-l1)/c,oc1=c1/o1-1))
def mean(a): return sum(a)/len(a) if a else float('nan')
def tstat(a):
    if len(a)<3: return float('nan')
    return mean(a)/(st.stdev(a)/math.sqrt(len(a)))
def corr(x,y):
    mx,my=mean(x),mean(y); sx=math.sqrt(sum((a-mx)**2 for a in x)); sy=math.sqrt(sum((b-my)**2 for b in y))
    return sum((a-mx)*(b-my) for a,b in zip(x,y))/(sx*sy)
pos=[r for r in rec if r['gex']>0]; neg=[r for r in rec if r['gex']<=0]
out={}
print('\n1) Next day move size')
for name,s in [('all',rec),('absorbing (gex>0)',pos),('extending (gex<0)',neg)]:
    print(f"  {name:20s} n={len(s):5d}  avg |move| {100*mean([abs(r['r1']) for r in s]):.2f}%  avg range {100*mean([r['rng1'] for r in s]):.2f}%")
print('\n2) Does the next day continue or reverse today? corr(today, tomorrow)')
for name,s in [('all',rec),('absorbing',pos),('extending',neg)]:
    print(f"  {name:10s} corr {corr([r['r0'] for r in s],[r['r1'] for r in s]):+.3f}")
print('\n3) Buy the dip (today closed down >= 0.5%, hold next day close to close)')
def dip(s,th=-0.005): return [r['r1'] for r in s if r['r0']<=th]
for name,s in [('always long (baseline)',rec),('dip, any regime',rec),('dip, absorbing',pos),('dip, extending',neg)]:
    a=[r['r1'] for r in s] if name.startswith('always') else dip(s)
    win=100*sum(1 for x in a if x>0)/len(a)
    print(f"  {name:24s} n={len(a):5d} avg next day {100*mean(a):+.3f}%  win {win:.0f}%  t={tstat(a):+.2f}")
print('\n4) Sell the rip (today closed up >= 0.5%, short next day)')
for name,s in [('rip, absorbing',pos),('rip, extending',neg)]:
    a=[-r['r1'] for r in s if r['r0']>=0.005]
    win=100*sum(1 for x in a if x>0)/len(a)
    print(f"  {name:24s} n={len(a):5d} avg next day {100*mean(a):+.3f}%  win {win:.0f}%  t={tstat(a):+.2f}")
print('\n5) Split by period (avg |move| absorbing vs extending; dip-buy absorbing vs extending)')
for lo,hi in [('2011','2015'),('2016','2020'),('2021','2026')]:
    p=[r for r in pos if lo<=r['d'][:4]<=hi]; n=[r for r in neg if lo<=r['d'][:4]<=hi]
    print(f"  {lo}-{hi}: |move| {100*mean([abs(r['r1']) for r in p]):.2f}% vs {100*mean([abs(r['r1']) for r in n]):.2f}%  | dip-buy {100*mean(dip(p)):+.3f}% (n={len(dip(p))}) vs {100*mean(dip(n)):+.3f}% (n={len(dip(n))})")
print('\n6) Intraday: corr(today close-to-close, tomorrow open-to-close)')
for name,s in [('all',rec),('absorbing',pos),('extending',neg)]:
    print(f"  {name:10s} corr {corr([r['r0'] for r in s],[r['oc1'] for r in s]):+.3f}")
print('\n7) Risk of dip buying: stdev and worst next day')
for name,s in [('dip, absorbing',pos),('dip, extending',neg)]:
    a=dip(s); print(f"  {name:16s} stdev {100*st.stdev(a):.2f}%  worst {100*min(a):+.2f}%  avg/stdev {mean(a)/st.stdev(a):+.3f}")
print('\n8) Regime persistence: P(extending tomorrow | extending today)')
ee=sum(1 for i in range(len(rows)-1) if rows[i][1]<=0 and rows[i+1][1]<=0); e=sum(1 for i in range(len(rows)-1) if rows[i][1]<=0)
print(f"  {100*ee/e:.0f}% of {e}")
