#!/usr/bin/env python3
"""Differential test: an independent Python model (exact fractions) against scripts/risk_audit.js on random synthetic proposals.

Usage: python3 tests/reference_model.py SEED COUNT   (offline, needs Node.js; writes only to a temporary folder)
"""
from fractions import Fraction
import math,json,os,random,tempfile,collections,subprocess,sys,copy
from datetime import datetime,timezone
NOW=1798358400000
iso=lambda ms:datetime.fromtimestamp(ms/1000,timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.')+f'{int(ms%1000):03d}Z'
ms=lambda s:datetime.fromisoformat(s.replace('Z','+00:00')).timestamp()*1000
H=3600000;M=60000
def near(v,s):
    q=Fraction(repr(v))/Fraction(repr(s));return q.denominator==1
def twd(v,s,up):
    q=v/Fraction(repr(s));return math.ceil(q) if up else math.floor(q)
def ref(d,now=NOW):
    p,s,m,t,n=(d[k] for k in('policy','state','market','trade','news'));perp=d['profile']=='usdt-perp';L=t['side']=='long';k=1 if L else -1
    age=lambda x,a:0<=now-ms(x)<=a
    f,l,g=p['feeBps']/1e4,p['slipBps']/1e4,p['gapBps']/1e4;q0=m['ask'] if L else m['bid'];e=q0*(1+k*l);fr=p['fundingBps']*p['fundingPeriods']/1e4;Q,fx=t['quantity'],s['fx']
    loss=lambda st:(Q*(k*(e-st*(1-k*l))+f*(e+st*(1-k*l))+e*fr)+4*p['fixedFee'])*fx
    raw=q0-k*t['stopDistance'];R,S=loss(raw),loss(raw*(1-k*g));c=max(t['claimedRisk'],S if p['sizeWithGap'] else R);o1=sum(z['risk'] for z in s['positions']);o=max(o1,s['openRisk']);E,Hh=s['equity'],s['high'];no=sum(z['notional'] for z in s['positions'])
    T=t['targets'];rew=(sum(z['quantity']*(k*(z['price']*(1-k*l)-e)-f*(e+z['price']*(1-k*l))-e*fr) for z in T)-4*p['fixedFee'])*fx
    lots=[round(z['quantity']/m['qtyStep']) for z in T];F=lambda v:Fraction(repr(v));al=lambda v:near(v,m['qtyStep']);tk=lambda v:near(v,m['tickSize']);ti=lambda v:round(F(v)/F(m['tickSize']))
    ex=perp and m['reduceOnlyMinNotionalExempt'];rr=abs(q0-t['stop'])
    G={
     'approved':[t['symbol'],t['strategy'],t['style'],m['venue']] in [[a['symbol'],a['strategy'],a['style'],a['venue']] for a in p['approvedPairs']] and p['approved'],
     'perpcaps':not perp or(p['tradeRisk']<=3 and p['totalRisk']<=3 and p['fundingPeriods']>=1 and t['reduceOnlyExits']),
     'spot':perp or(L and p['fundingBps']==0 and p['fundingPeriods']==0 and not t['reduceOnlyExits'] and not m['reduceOnlyMinNotionalExempt']),
     'fresh':age(s['at'],M) and age(s['fxAt'],M) and age(m['at'],M) and age(n['at'],15*M) and all(age(x['at'],60*M) for x in d['correlations']),
     'costs':all(p[z]>=min([a[w] for a in p['approvedPairs'] if [a['symbol'],a['strategy'],a['style']]==[t['symbol'],t['strategy'],t['style']]] or [0]) for z,w in(('feeBps','minFeeBps'),('slipBps','minSlipBps'))) and p['slipBps']>=min([a['minSlipBps'] for a in p['approvedPairs'] if [a['symbol'],a['strategy'],a['style']]==[t['symbol'],t['strategy'],t['style']]] or [0]) and (not perp or(p['feeBps']>=5 and p['fundingBps']*p['fundingPeriods']>=84-1e-9)),
     'fxband':not(s['accountCurrency']=='AED' and s['quoteCurrency'] in('USDT','USD')) or abs(fx-3.6725)<=.005*3.6725,
     'cap15':not perp or p['lossLimit']<=.15*s['original'],'tick':all(tk(v) for v in [m['bid'],m['ask'],t['stop']]+[z['price'] for z in T]),'maxq':max([Q]+[z['quantity'] for z in T])<=m['maxQty'],'book':Q<=(m['askQty'] if L else m['bidQty']),'half':(m['ask']-m['bid'])/(m['ask']+m['bid'])*1e4<=p['slipBps']+1e-9,
     'flags':s['reconciled'] and s['entryEnabled'] and m['verified'] and n['verified'] and m['status']=='TRADING' and all(x['verified'] for x in d['correlations']),
     'lev':t['leverage']==1,'dd':(Hh-E)/Hh*100<p['drawdownPct'] and s['original']-E<p['lossLimit'] and Hh>=E and s['cash']<=E and p['lossLimit']<s['original'],
     'spread':0<=(m['ask']-m['bid'])/((m['ask']+m['bid'])/2)*1e4<=p['spreadBps'],
     'stop':t['stop']<m['bid'] if L else t['stop']>m['ask'],
     'claim':abs(t['claimedRisk']/R-1)*100<=p['claimTolerancePct'] if R>0 else False,
     'round':raw>0 and round(Fraction(repr(t['stop']))/Fraction(repr(m['tickSize'])))==twd(F(q0)-k*F(t['stopDistance']),m['tickSize'],L),
     'pos':len(s['positions'])<p['maxPositions'] and all(z['symbol']!=t['symbol'] and z['symbol'] in p['knownSymbols'] for z in s['positions']) and len({z['symbol'] for z in s['positions']})==len(s['positions']) and all(z['notional']>0 and (z['side']=='long' or z['profile']=='usdt-perp') for z in s['positions']) and abs(o1-s['openRisk'])<=1e-7,
     'risk':c<=min(p['tradeRisk'],E*.01) and c+o<=min(p['totalRisk'],E*.03) and c+o+s['dailyLoss']<=min(p['dailyLimit'] or 1e99,E*.03),
     'room':E-c-o>=Hh*(1-p['drawdownPct']/100) and E-c-o>=s['original']-p['lossLimit'],
     'cash':Q*e*fx*(1+f)+4*p['fixedFee']*fx+c<=s['cash'] and Q*e*fx+no<=E*p['exposurePct']/100 and Q*q0<=m['maxExecutableNotional'],
     'min':Q>=m['minQty'] and al(Q) and Q*min(q0,e)>=m['minNotional'] and all(al(z['quantity']) and z['quantity']>=m['minQty'] and (ex or z['quantity']*min(z['price'],t['stop'])>=m['minNotional']) for z in T),
     'news':ms(n['from'])<=now-H and ms(n['to'])>=now+4*H and not any(x['relevant'] and ms(x['at'])-4*H<=now<=ms(x['at'])+H for x in n['events']),
     'corr':all(x['value']*(1 if z['side']==t['side'] else -1)<.5 for x,z in zip(d['correlations'],s['positions'])) and len(d['correlations'])==len(s['positions']),
     'targets':len(T)==3 and all(k*(b-a)>0 for a,b in zip([e]+[z['price'] for z in T],[z['price'] for z in T])) and all(z['price']>0 for z in T) and sum(lots)==round(Q/m['qtyStep']),
     'R':not perp or(all(ti(z['price'])==twd(F(q0)+k*j*F(t['stopDistance']),m['tickSize'],not L) for z,j in zip(T,(1,3,5))) and max(lots)==min(lots)),
     'rr':rew>0 and rew/c>=(p['minRR'] or 0),
     'session':(d['profile']!='equity' and m['session'] is None) or(d['profile']=='equity' and m['session']['verified'] and ms(m['session']['open'])<=now<ms(m['session']['close']))}
    return [x for x,v in G.items() if not v],R,S,rew
def dust(o,k): o[k]=math.nextafter(o[k],math.inf)
def make(r):
    prof=r.choice(['usdt-perp']*3+['spot','equity']);perp=prof=='usdt-perp';L=not perp or r.random()<.5;k=1 if L else -1
    px=10**r.uniform(-4,4.8);dg=-(int(__import__('math').floor(__import__('math').log10(px)))-r.choice([2,3,4]));tm=r.choice([1,1,5]);G=lambda n:float(Fraction(n*tm)/Fraction(10)**dg);tick=G(1);ib=max(1,round(px/tick));ia=ib+round(px*r.uniform(0,8)/1e4/tick);bid,ask=G(ib),G(ia);iq=ia if L else ib;q0=G(iq);sd=r.uniform(.01,.12);sdx=max(sd*q0,(ia-ib+1.5)*tick);sd=sdx/q0;stop=G(twd(Fraction(repr(q0))-k*Fraction(repr(sdx)),tick,L));isd=max(1,round(sdx/tick));fx=r.choice([3.6725]*8+[3.655,3.69,3.66]) if perp else r.choice([1,3.6725])
    E=r.choice([300,300,299.3,290,280.5,3000]);st=10**r.randint(-6,2);u=max(1,int(r.uniform(.05,1.1)*E*.01/(q0*sd*fx)/st/3)) if q0*sd*fx*st*3<E*.01 else 1;lots=[u]*3
    if r.random()<.1: lots[r.randrange(3)]+=1
    Q=round(sum(lots)*st,8)
    fb,fp=r.choice([(1,84),(1,84),(1,168),(2,84),(.5,168),(1,83),(3,30)]) if perp else (0,0);ms_=r.choice([2,5]) if perp else r.choice([0,5]);null=lambda v:v if r.random()<.7 else None;npos=r.choice([0,0,0,1,2,3]);names=['X1','X2','X3']
    pos=[dict(id=str(i),symbol=names[i],profile=prof,side=r.choice(['long','short']) if perp else 'long',risk=r.uniform(0,.9),notional=r.uniform(1,60)) for i in range(npos)]
    ro=perp and r.random()<.9;vn='BINANCE_USDM' if perp else 'V'
    at=iso(NOW-r.randint(0,59000))
    d=dict(mode='paper',profile=prof,policy=dict(approved=True,approvedPairs=[dict(symbol='TEST',strategy='S',style='swing',minSlipBps=ms_,venue=vn,minFeeBps=5 if perp else r.choice([0,5])),dict(symbol='X1',strategy='Z',style='swing',minSlipBps=5,minFeeBps=5,venue=vn)],knownSymbols=['TEST','X1','X2','X3'],tradeRisk=3,totalRisk=3 if perp else r.choice([3,9]),dailyLimit=null(r.choice([3,9])),drawdownPct=10,lossLimit=r.choice([45]*9+[46]),maxPositions=3,exposurePct=100,spreadBps=r.choice([4,10,30]),minRR=null(r.choice([.5,1,1.5])),feeBps=r.choice([5,5,5,10,4.99]) if perp else r.choice([0,5,10]),slipBps=r.choice([5,5,5,8,2]) if perp else r.choice([0,5,5]),gapBps=r.choice([0,100,500]),sizeWithGap=r.random()<.2,fundingBps=fb,fundingPeriods=fp,fixedFee=r.choice([0,0,0,.05]),claimTolerancePct=r.choice([.5,.5,.05])),
     state=dict(at=at,reconciled=True,entryEnabled=True,equity=E,original=300 if E<=300 else 3000,high=max(300,E) if E<=300 else E,cash=E*r.choice([1,1,.6]),dailyLoss=r.choice([0,0,1.5]),openRisk=sum(z['risk'] for z in pos),positions=pos,accountCurrency='AED',quoteCurrency='USDT' if fx!=1 else 'AED',fx=fx,fxAt=at),
     market=dict(symbol='TEST',at=at,verified=True,status='TRADING',bid=bid,ask=ask,qtyStep=st,tickSize=tick,maxQty=r.choice([1e6]*6+[Q,Q*.9]),bidQty=r.choice([1e6]*8+[Q,Q*.9]),askQty=r.choice([1e6]*8+[Q,Q*.9]),minQty=st,minNotional=r.choice([1e-3,1,5]),maxExecutableNotional=r.choice([1e5,60]),session=dict(verified=True,open=iso(NOW-H),close=iso(NOW+H)) if prof=='equity' else None,venue='BINANCE_USDM' if perp else 'V',reduceOnlyMinNotionalExempt=ro),
     trade=dict(symbol='TEST',strategy='S',style='swing',side='long' if L else 'short',leverage=1,quantity=Q,stop=stop,targets=[dict(price=G(twd(Fraction(repr(q0))+k*j*Fraction(repr(sdx)),tick,not L)),quantity=float(repr(round(a*st,8)))) for j,a in zip((1,3,5),lots)],claimedRisk=0,stopDistance=sdx,reduceOnlyExits=perp),
     news=dict(at=iso(NOW-r.randint(0,14*M)),verified=True,**{'from':iso(NOW-2*H)},to=iso(NOW+5*H),events=[]),correlations=[dict(id=z['id'],at=at,verified=True,value=r.uniform(-.6,.6)) for z in pos])
    if any(z['price']<=0 for z in d['trade']['targets']): return make(r)
    d['trade']['claimedRisk']=max(0,ref(d)[1]*(1 if r.random()<.6 else r.uniform(.993,1.007)))
    # up to two targeted disturbances
    def ev(): d['news']['events'].append(dict(at=iso(NOW+int(r.uniform(-1.5,4.5)*H)),relevant=r.random()<.8))
    X=[ev,lambda:d['policy'].update(approvedPairs=[dict(symbol='TEST',strategy='Z',style='swing',minSlipBps=5,minFeeBps=5,venue=vn),dict(symbol='X1',strategy='S',style='swing',minSlipBps=5,minFeeBps=5,venue=vn),dict(symbol='TEST',strategy='S',style='day',minSlipBps=5,minFeeBps=5,venue=vn)]),lambda:d['state'].update(equity=r.uniform(250,300)),lambda:d['state'].update(high=r.uniform(300,340)),
      lambda:d['trade'].update(stop=G(iq-k*isd+r.randint(-3,3))),lambda:d['trade']['targets'][r.randrange(3)].update(price=G(iq+k*3*isd+r.randint(-2,2))),lambda:d['trade']['targets'][0].update(price=d['trade']['targets'][0]['price']+tick*r.choice([.5,1,-1,.001])),
      lambda:d['trade']['targets'][0].update(quantity=d['trade']['targets'][0]['quantity']+st),lambda:d['trade'].update(quantity=Q+st*r.choice([.5,1,-1])),lambda:d['trade'].update(stopDistance=sdx+tick*r.choice([.3,-.3,1,1e-7])),lambda:d['market'].update(venue='OTHER',reduceOnlyMinNotionalExempt=False),lambda:d['trade'].update(leverage=r.choice([2,.5])),
      lambda:d['state'].update(at=iso(NOW-r.randint(50000,70000))),lambda:d['market'].update(at=iso(NOW+r.randint(-2000,2000))),lambda:d['news'].update(at=iso(NOW-r.randint(13,17)*M)),lambda:d['news'].update(to=iso(NOW+int(r.uniform(3.5,4.5)*H))),
      lambda:d['market'].update(bid=G(ib-r.randint(0,4))),lambda:d['state'].update(openRisk=d['state']['openRisk']+r.choice([1e-9,1e-3])),lambda:dust(d['trade'],r.choice(['stop','quantity'])),lambda:dust(d['trade']['targets'][r.randrange(3)],r.choice(['price','quantity'])),lambda:dust(d['market'],r.choice(['bid','ask'])),lambda:[z.update(symbol='X1') for z in pos],lambda:[z.update(notional=0) for z in pos[:1]],lambda:[z.update(profile=r.choice(['spot','equity','usdt-perp']),side=r.choice(['long','short'])) for z in pos],lambda:d['state'].update(entryEnabled=False),lambda:d['policy'].update(tradeRisk=r.uniform(.1,4)),lambda:d['trade'].update(side='short' if L else 'long')]
    if r.random()<.45:
        for _ in range(r.choice([1,1,2])): r.choice(X)()
    return d
if __name__=='__main__':
    seed,n=int(sys.argv[1]),int(sys.argv[2]);audit_js=os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),'scripts','risk_audit.js');tmp=tempfile.mkdtemp();r=random.Random(seed);C=[dict(d=make(r),now=NOW) for _ in range(n)]
    a,b=os.path.join(tmp,'cases.json'),os.path.join(tmp,'answers.json');json.dump(C,open(a,'w'));subprocess.run(['node','-e',"const [f,i,o]=process.argv.slice(1),fs=require('fs'),{audit}=require(f);fs.writeFileSync(o,JSON.stringify(JSON.parse(fs.readFileSync(i)).map(c=>audit(c.d,c.now))))",audit_js,a,b],check=True)
    T=collections.Counter();G=collections.Counter();bad=[];combo=collections.Counter()
    for c,o in zip(C,json.load(open(b))):
        w,R,S,rew=ref(c['d']);ok=not w;got=o['status']!='WAIT';T[('accept' if got else 'wait','ref accept' if ok else 'ref wait')]+=1
        if got: combo[(c['d']['profile'],c['d']['trade']['side'])]+=1
        if len(w)==1:G[w[0]]+=1
        if got!=ok or got and max(abs(o['plannedRisk']-R),abs(o['stressRisk']-S),abs(o['netTargetProfit']-rew))>1e-6: bad.append((w,o.get('reason'),R))
    print('seed',seed,dict(T),'accepted by profile',dict(combo),'\nsole-reason refusals',dict(G),'\ndisagreements',len(bad),bad[:5])
