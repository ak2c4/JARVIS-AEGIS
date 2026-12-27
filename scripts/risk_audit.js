"use strict";
// Offline paper-only independent audit. No network or broker.
// Price convention: the stop and every target are rounded to the tick TOWARDS the entry.
// Risk and R always come from the exact stop distance, never from the rounded stop.
// Exact: numbers are read as the shortest decimal that JavaScript prints, scaled to integers, and never pre-rounded.
function decimalParts(v){const [m,e="0"]=String(v).split("e"),[whole,part=""]=m.split(".");return {digits:BigInt(whole+part),scale:part.length-Number(e)}}
const scaled=(...values)=>{const parts=values.map(decimalParts),scale=Math.max(0,...parts.map(x=>x.scale));return parts.map(x=>x.digits*10n**BigInt(scale-x.scale))};
// Whole number of steps in value, or null when value is not an exact multiple.
function gridIndex(value,step){const [v,s]=scaled(value,step);return v%s===0n?v/s:null}
// Tick index of ref+k*distance, rounded up or down.
function tickIndex(ref,k,distance,tickSize,up){
 const [a,b,c]=scaled(ref,distance,tickSize),value=a+BigInt(k)*b,q=value/c,rest=value%c;
 return q+(up&&rest>0n?1n:!up&&rest<0n?-1n:0n);
}
// Valid stop and 1R/3R/5R prices, or an error. Never returns a price that is not positive, off the grid or on top of another level.
function levels(ref,side,stopDistance,tickSize){
 if(!["long","short"].includes(side)||![ref,stopDistance,tickSize].every(v=>typeof v==="number"&&Number.isFinite(v)&&v>=1e-10&&v<=1e12))throw Error("invalid levels input");
 const sign=side==="long"?1:-1,start=gridIndex(ref,tickSize),tick=decimalParts(tickSize);
 if(start===null)throw Error("reference price is not on the tick");
 const index=[tickIndex(ref,-sign,stopDistance,tickSize,sign===1),start,...[1,3,5].map(k=>tickIndex(ref,sign*k,stopDistance,tickSize,sign===-1))];
 if(index.some(n=>n<=0n))throw Error("a level is not a positive price");
 if(index.some((n,i)=>i&&BigInt(sign)*(n-index[i-1])<=0n))throw Error("tick too coarse for this stop distance");
 const prices=index.map(n=>Number(n*tick.digits+"e"+-tick.scale));
 if(prices.some((v,i)=>gridIndex(v,tickSize)!==index[i]))throw Error("a level cannot be represented exactly");
 return {stop:prices[0],targets:prices.slice(2)};
}
function audit(d,now=Date.now()){
 const reject=r=>{throw Error(r)};
 const schema=(o,k,l)=>{const want=k.split(" ");if(!o||Array.isArray(o)||typeof o!=="object"||Object.keys(o).length!==want.length||!want.every(x=>Object.prototype.hasOwnProperty.call(o,x)))reject("schema "+l)};
 const num=(v,l,min=0,max=1e12)=>{if(typeof v!=="number"||!Number.isFinite(v)||v<min||v>max)reject("number "+l);return v};
 const positive=(v,l)=>num(v,l,1e-10);
 const list=(v,l)=>{if(!Array.isArray(v))reject("array "+l);return v};
 const yes=(v,l)=>{if(v!==true)reject(l)};
 const stamp=(v,l)=>{if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(v))reject("UTC ISO timestamp "+l);const t=Date.parse(v),canonical=v.length===20?v.slice(0,-1)+".000Z":v;if(!Number.isFinite(t)||new Date(t).toISOString()!==canonical)reject("invalid calendar timestamp "+l);return t};
 const fresh=(v,l,maxAge=60000)=>{let t=stamp(v,l);if(t>now||now-t>maxAge)reject("stale/future "+l)};
 const close=(a,b)=>Math.abs(a-b)<=1e-7;
 const step=(v,s)=>gridIndex(v,s)!==null;
 try{
 if(!Number.isSafeInteger(now)||now<0||now>8640000000000000)reject("invalid audit clock");
 schema(d,"mode profile policy state market trade news correlations","root");
 if(d.mode!=="paper"||!["usdt-perp","spot","equity"].includes(d.profile))reject("paper only");
 const p=d.policy,s=d.state,m=d.market,t=d.trade,perp=d.profile==="usdt-perp";
 schema(p,"approved approvedPairs knownSymbols tradeRisk totalRisk dailyLimit drawdownPct lossLimit maxPositions exposurePct spreadBps minRR feeBps slipBps gapBps sizeWithGap fundingBps fundingPeriods fixedFee claimTolerancePct","policy");
 schema(t,"symbol strategy style side leverage quantity stop stopDistance targets claimedRisk reduceOnlyExits","trade");
 yes(p.approved,"policy unapproved");
 const symbolValid=v=>typeof v==="string"&&/^[A-Z0-9][A-Z0-9._/-]{0,39}$/.test(v);
 const known=list(p.knownSymbols,"known symbols");
 if(!known.length||known.some(v=>!symbolValid(v))||new Set(known).size!==known.length)reject("symbol registry");
 const pairs=list(p.approvedPairs,"approved pairs"),pairKeys=new Set();
 for(const a of pairs){schema(a,"symbol strategy style venue minFeeBps minSlipBps","approved combination");if(!known.includes(a.symbol)||typeof a.strategy!=="string"||!a.strategy.trim()||typeof a.style!=="string"||!a.style.trim()||typeof a.venue!=="string"||!a.venue.trim())reject("invalid approved combination");num(a.minFeeBps,"approved fee floor",perp?5:0,1000);num(a.minSlipBps,"approved slippage floor",perp?2:0,1000);const key=JSON.stringify([a.symbol,a.strategy,a.style]);if(pairKeys.has(key))reject("duplicate approved pair");pairKeys.add(key)}
 if(!pairKeys.has(JSON.stringify([t.symbol,t.strategy,t.style])))reject("unapproved strategy/symbol/style combination");
 const approved=pairs.find(a=>a.symbol===t.symbol&&a.strategy===t.strategy&&a.style===t.style);
 for(const k of ["tradeRisk","totalRisk","lossLimit","spreadBps"])positive(p[k],k);
 if(p.dailyLimit!==null)positive(p.dailyLimit,"dailyLimit");if(p.minRR!==null)positive(p.minRR,"minRR");
 num(p.drawdownPct,"drawdown",.01,10);num(p.maxPositions,"max positions",1,3);if(!Number.isInteger(p.maxPositions))reject("position count");
 num(p.exposurePct,"exposure",.01,100);
 for(const k of ["feeBps","slipBps","fundingBps"])num(p[k],k,0,1000);
 num(p.gapBps,"gap",0,5000);num(p.fixedFee,"fixed");num(p.claimTolerancePct,"claim tolerance",.001,.5);num(p.fundingPeriods,"funding periods",0,1000);
 if(!Number.isInteger(p.fundingPeriods)||typeof p.sizeWithGap!=="boolean")reject("cost policy");
 if(perp&&(p.tradeRisk>3||p.totalRisk>3||p.fundingPeriods<1))reject("crypto profile limit");
 if(p.slipBps<approved.minSlipBps||p.feeBps<approved.minFeeBps||(perp&&p.fundingBps*p.fundingPeriods<84-1e-9))reject("approved cost floor");
 if(!perp&&(p.fundingBps!==0||p.fundingPeriods!==0))reject("non-perp funding");
 schema(s,"at reconciled entryEnabled equity original high cash dailyLoss openRisk positions accountCurrency quoteCurrency fx fxAt","state");
 fresh(s.at,"state");fresh(s.fxAt,"fx");yes(s.reconciled,"state unreconciled");yes(s.entryEnabled,"entry disabled");
 for(const k of ["equity","original","high","fx"])positive(s[k],k);
 for(const k of ["cash","dailyLoss","openRisk"])num(s[k],k);
 if(s.high<s.equity||s.cash>s.equity||p.lossLimit>=s.original)reject("account/relative limits");
 if(![s.accountCurrency,s.quoteCurrency].every(v=>typeof v==="string"&&/^[A-Z]{3,5}$/.test(v)))reject("currency code");
 if(s.accountCurrency===s.quoteCurrency&&s.fx!==1)reject("same currency FX");
 if(perp&&(s.accountCurrency!=="AED"||s.quoteCurrency!=="USDT"))reject("perp currency");
 const banded=s.accountCurrency==="AED"&&["USD","USDT"].includes(s.quoteCurrency);
 if(banded&&Math.abs(s.fx/3.6725-1)>.005)reject("AED/USD FX outside paper model");
 if(perp&&p.lossLimit>s.original*.15)reject("original loss cap");
 if((s.high-s.equity)*100/s.high>=p.drawdownPct||s.original-s.equity>=p.lossLimit)reject("drawdown stop");
 schema(m,"symbol at verified status bid ask qtyStep tickSize minQty maxQty minNotional maxExecutableNotional bidQty askQty session venue reduceOnlyMinNotionalExempt","market");
 fresh(m.at,"quote");yes(m.verified,"unverified market");
 if(typeof m.venue!=="string"||!m.venue.trim()||typeof m.reduceOnlyMinNotionalExempt!=="boolean"||(m.reduceOnlyMinNotionalExempt&&(!perp||m.venue!=="BINANCE_USDM")))reject("invalid venue exemption");
 if(m.venue!==approved.venue)reject("venue not approved for this combination");
 if(m.status!=="TRADING"||m.symbol!==t.symbol)reject("market status/symbol");
 if(d.profile==="equity"){schema(m.session,"verified open close","session");yes(m.session.verified,"calendar unverified");if(!(stamp(m.session.open,"open")<=now&&now<stamp(m.session.close,"close")))reject("closed session")}else if(m.session!==null)reject("crypto session must be null");
 for(const k of ["bid","ask","qtyStep","tickSize","minQty","maxQty","minNotional","maxExecutableNotional","bidQty","askQty"])positive(m[k],k);
 if(m.maxQty<m.minQty||!step(m.bid,m.tickSize)||!step(m.ask,m.tickSize))reject("market grid/quantity bounds");
 if(m.ask<m.bid||(m.ask-m.bid)*20000/(m.ask+m.bid)>p.spreadBps)reject("spread");
 if((m.ask-m.bid)*10000/(m.ask+m.bid)>p.slipBps+1e-9)reject("half spread exceeds slippage");
 if(!["long","short"].includes(t.side)||(!perp&&t.side!=="long")||t.leverage!==1)reject("side/leverage");
 if(typeof t.reduceOnlyExits!=="boolean"||(perp&&!t.reduceOnlyExits)||(!perp&&t.reduceOnlyExits))reject("reduce-only exit mode");
 const exempt=perp&&m.reduceOnlyMinNotionalExempt&&t.reduceOnlyExits;
 positive(t.quantity,"quantity");positive(t.stop,"stop");positive(t.stopDistance,"stop distance");num(t.claimedRisk,"claimed risk");
 if(!step(t.quantity,m.qtyStep)||t.quantity<m.minQty||t.quantity>m.maxQty||!step(t.stop,m.tickSize))reject("quantity/stop grid or bounds");
 const sign=t.side==="long"?1:-1,ref=sign===1?m.ask:m.bid;
 if(sign===1?t.stop>=m.bid:t.stop<=m.ask)reject("invalid stop");
 const rawStop=ref-sign*t.stopDistance;positive(rawStop,"unrounded stop");
 if(gridIndex(t.stop,m.tickSize)!==tickIndex(ref,-sign,t.stopDistance,m.tickSize,sign===1))reject("stop not rounded toward entry");
 const f=p.feeBps/10000,l=p.slipBps/10000,g=p.gapBps/10000;
 const entry=ref*(1+sign*l),stop=rawStop*(1-sign*l),stressStop=rawStop*(1-sign*g)*(1-sign*l);
 const funding=entry*p.fundingBps*p.fundingPeriods/10000;
 const lossUnit=exit=>sign*(entry-exit)+f*(entry+exit)+funding;
 const fixed=4*p.fixedFee;
 const risk=(t.quantity*lossUnit(stop)+fixed)*s.fx,stress=(t.quantity*lossUnit(stressStop)+fixed)*s.fx;
 if(risk<=0||stress<risk)reject("risk model");
 const riskDelta=t.claimedRisk-risk,riskDeltaPct=riskDelta/risk*100;
 if(Math.abs(riskDeltaPct)>p.claimTolerancePct)reject("claimed risk mismatch");
 const chosen=Math.max(t.claimedRisk,p.sizeWithGap?stress:risk),positions=list(s.positions,"positions"),ids=new Set(),held=new Set();let total=0,exposure=0;
 if(positions.length>=p.maxPositions)reject("position limit");
 for(const x of positions){schema(x,"id symbol profile side risk notional","position");if(typeof x.id!=="string"||!x.id||ids.has(x.id)||!known.includes(x.symbol)||!["usdt-perp","spot","equity"].includes(x.profile)||!["long","short"].includes(x.side)||(x.side==="short"&&x.profile!=="usdt-perp"))reject("position identity");ids.add(x.id);total+=num(x.risk,"position risk");exposure+=positive(x.notional,"position notional");if(x.symbol===t.symbol||held.has(x.symbol))reject("duplicate symbol");held.add(x.symbol)}
 if(!close(total,s.openRisk))reject("open risk mismatch");
 const openRiskDelta=s.openRisk-total;total=Math.max(total,s.openRisk);
 if(chosen>Math.min(p.tradeRisk,s.equity*.01)||chosen+total>Math.min(p.totalRisk,s.equity*.03)||chosen+total+s.dailyLoss>Math.min(p.dailyLimit===null?Infinity:p.dailyLimit,s.equity*.03)||chosen+total>s.equity-s.high*(1-p.drawdownPct/100)||chosen+total>s.equity-s.original+p.lossLimit)reject("risk limit");
 const gross=t.quantity*entry*s.fx;
 if(gross*(1+f)+fixed*s.fx+chosen>s.cash||gross+exposure>s.equity*p.exposurePct/100||t.quantity>(sign===1?m.askQty:m.bidQty)||t.quantity*ref>m.maxExecutableNotional||Math.min(t.quantity*ref,t.quantity*entry)<m.minNotional)reject("cash/exposure/liquidity/minimum");
 schema(d.news,"at verified from to events","news");fresh(d.news.at,"news",15*60000);yes(d.news.verified,"news unverified");
 if(stamp(d.news.from,"coverage from")>now-3600000||stamp(d.news.to,"coverage to")<now+14400000)reject("news coverage");
 for(const e of list(d.news.events,"events")){schema(e,"at relevant","event");if(typeof e.relevant!=="boolean")reject("event relevance");const et=stamp(e.at,"event");if(e.relevant&&now>=et-14400000&&now<=et+3600000)reject("news blackout")}
 const used=new Set();
 for(const x of list(d.correlations,"correlations")){schema(x,"id at verified value","correlation");fresh(x.at,"correlation",60*60000);yes(x.verified,"correlation unverified");num(x.value,"correlation",-1,1);const pos=positions.find(y=>y.id===x.id);if(!pos||used.has(x.id))reject("correlation identity");used.add(x.id);if(x.value*(pos.side===t.side?1:-1)>=.5)reject("correlation limit")}
 if(used.size!==positions.length)reject("missing correlation");
 if(list(t.targets,"targets").length!==3)reject("three targets");
 let reward=-fixed-t.quantity*funding,prev=entry;
 const targetLots=[],multiples=[1,3,5];let index=0;
 for(const x of t.targets){schema(x,"price quantity","target");positive(x.price,"target price");positive(x.quantity,"target qty");if(sign*(x.price-prev)<=0||!step(x.price,m.tickSize)||!step(x.quantity,m.qtyStep)||x.quantity<m.minQty||x.quantity>m.maxQty||(!exempt&&(x.quantity*x.price<m.minNotional||x.quantity*t.stop<m.minNotional)))reject("target sequence/step/minimum");if(perp&&gridIndex(x.price,m.tickSize)!==tickIndex(ref,sign*multiples[index],t.stopDistance,m.tickSize,sign===-1))reject("target R multiple mismatch");index++;targetLots.push(gridIndex(x.quantity,m.qtyStep));prev=x.price;const exit=x.price*(1-sign*l);reward+=x.quantity*(sign*(exit-entry)-f*(entry+exit))}
 if(perp&&targetLots.some(n=>n!==targetLots[0]))reject("unequal target lots");
 if(targetLots.reduce((a,b)=>a+b,0n)!==gridIndex(t.quantity,m.qtyStep))reject("target sum mismatch");
 reward*=s.fx;if(reward<=0||(p.minRR!==null&&reward/chosen<p.minRR))reject("net reward/risk");
 const warnings=["Paper only; source truth, approval, FX and calendar must be verified independently.","No liquidation or guaranteed stop execution model."];
 if(!p.feeBps||!p.slipBps||!p.gapBps||(perp&&!p.fundingBps))warnings.push("Zero-cost/stress assumption requires review.");
 if(!banded&&s.accountCurrency!==s.quoteCurrency)warnings.push("No plausibility band for this FX pair; verify the rate.");
 const ignoredEvents=d.news.events.filter(e=>!e.relevant&&now>=Date.parse(e.at)-14400000&&now<=Date.parse(e.at)+3600000).length;
 if(ignoredEvents)warnings.push(ignoredEvents+" event(s) inside the blackout window marked not relevant.");
 const riskFree=positions.filter(x=>x.risk===0).length;
 if(riskFree)warnings.push(riskFree+" open position(s) reported with zero risk.");
 if(!p.sizeWithGap)warnings.push("Gap stress is diagnostic only.");
 return {status:"PAPER_AUDIT_MATCH",plannedRisk:risk,claimedRisk:t.claimedRisk,riskDelta,riskDeltaPct,budgetRisk:chosen,openRiskDelta,stressRisk:stress,netTargetProfit:reward,netRewardRisk:reward/chosen,ignoredEvents,warnings};
 }catch(e){return {status:"WAIT",reason:String(e.message||e)}}
}
function fixture(side="long"){
 const now=Date.parse("2026-12-27T08:00:00Z"),at=new Date(now).toISOString();
 const d={mode:"paper",profile:"usdt-perp",policy:{approved:true,approvedPairs:[{symbol:"TEST",strategy:"S",style:"swing",venue:"BINANCE_USDM",minFeeBps:5,minSlipBps:5}],knownSymbols:["TEST","OTHER","X1","X2","X3"],tradeRisk:3,totalRisk:3,dailyLimit:3,drawdownPct:10,lossLimit:45,maxPositions:3,exposurePct:100,spreadBps:30,minRR:1,feeBps:5,slipBps:6,gapBps:100,sizeWithGap:false,fundingBps:1,fundingPeriods:84,fixedFee:0,claimTolerancePct:.5},state:{at,reconciled:true,entryEnabled:true,equity:300,original:300,high:300,cash:300,dailyLoss:0,openRisk:0,positions:[],accountCurrency:"AED",quoteCurrency:"USDT",fx:3.6725,fxAt:at},market:{symbol:"TEST",at,verified:true,status:"TRADING",bid:9.99,ask:10,qtyStep:.1,tickSize:.001,minQty:.1,maxQty:100,minNotional:1,maxExecutableNotional:100,bidQty:100,askQty:100,session:null,venue:"BINANCE_USDM",reduceOnlyMinNotionalExempt:true},trade:{symbol:"TEST",strategy:"S",style:"swing",side,leverage:1,quantity:1.5,stop:side==="long"?9.8:10.2,stopDistance:side==="long"?.2:.21,targets:[1,3,5].map(i=>({price:Number((side==="long"?10+i*.2:9.99-i*.21).toFixed(3)),quantity:.5})),claimedRisk:0,reduceOnlyExits:true},news:{at,verified:true,from:new Date(now-7200000).toISOString(),to:new Date(now+18000000).toISOString(),events:[]},correlations:[]};
 const sign=side==="long"?1:-1,entry=(sign===1?10:9.99)*(1+sign*.0006),exit=d.trade.stop*(1-sign*.0006);
 d.trade.claimedRisk=1.5*(sign*(entry-exit)+.0005*(entry+exit)+entry*.0084)*3.6725;
 return {d,now};
}
function tests(){
 let count=0;const check=(condition,name)=>{if(!condition)throw Error("FAIL "+name);count++};
 const copy=x=>JSON.parse(JSON.stringify(x)),iso=v=>new Date(v).toISOString();
 // Every refusal names its reason, so that one check cannot hide the loss of another.
 const run=(base,now)=>({
  yes:(name,change=()=>{},warn)=>{const x=copy(base);change(x);const r=audit(x,now);check(r.status==="PAPER_AUDIT_MATCH"&&(!warn||r.warnings.some(w=>w.includes(warn))),name+JSON.stringify(r));return r},
  no:(name,reason,change)=>{const x=copy(base);change(x);const r=audit(x,now);check(r.status==="WAIT"&&r.reason===reason,name+" wanted <"+reason+"> got "+JSON.stringify(r))}});
 const claim=x=>{const p=x.policy,t=x.trade,m=x.market,sign=t.side==="long"?1:-1,ref=sign===1?m.ask:m.bid,l=p.slipBps/1e4,f=p.feeBps/1e4,entry=ref*(1+sign*l),exit=(ref-sign*t.stopDistance)*(1-sign*l);t.claimedRisk=(t.quantity*(sign*(entry-exit)+f*(entry+exit)+entry*p.fundingBps*p.fundingPeriods/1e4)+4*p.fixedFee)*x.state.fx;return x};
 const hold=(x,side="short",value=0,more={})=>{x.state.positions=[{id:"A",symbol:"OTHER",profile:"usdt-perp",side,risk:.1,notional:1,...more}];x.state.openRisk=x.state.positions[0].risk;x.correlations=[{id:"A",at:x.state.at,verified:true,value}]};
 for(const side of ["long","short"]){
  const {d,now}=fixture(side),{yes,no}=run(d,now),other=side==="long"?"short":"long";
  const good=yes(side);check(good.stressRisk>good.plannedRisk&&Math.abs(good.riskDelta)<1e-9&&good.ignoredEvents===0,"numbers");
  // Schema and scope
  no("unknown field","schema root",x=>{x.extra=1});no("missing news","schema root",x=>{delete x.news});no("live","paper only",x=>{x.mode="live"});no("profile","paper only",x=>{x.profile="margin"});
  no("null trade","schema trade",x=>{x.trade=null});no("array policy","schema policy",x=>{x.policy=[]});
  // Approval
  no("policy approval","policy unapproved",x=>{x.policy.approved=false});no("strategy","unapproved strategy/symbol/style combination",x=>{x.trade.strategy="X"});no("style","unapproved strategy/symbol/style combination",x=>{x.trade.style="day"});no("no pairs","unapproved strategy/symbol/style combination",x=>{x.policy.approvedPairs=[]});
  no("cross pair","unapproved strategy/symbol/style combination",x=>{const a=x.policy.approvedPairs[0];x.policy.approvedPairs=[{...a,strategy:"B"},{...a,symbol:"OTHER"}]});
  no("duplicate pair","duplicate approved pair",x=>{x.policy.approvedPairs.push(copy(x.policy.approvedPairs[0]))});no("pair outside registry","invalid approved combination",x=>{x.policy.approvedPairs.push({...x.policy.approvedPairs[0],symbol:"NEW"})});
  no("blank strategy","invalid approved combination",x=>{x.policy.approvedPairs[0].strategy=" "});no("blank style","invalid approved combination",x=>{x.policy.approvedPairs[0].style=" "});
  no("registry type","array known symbols",x=>{x.policy.knownSymbols="TEST"});no("empty registry","symbol registry",x=>{x.policy.knownSymbols=[]});no("duplicate registry","symbol registry",x=>{x.policy.knownSymbols.push("TEST")});yes("symbol with a dash",x=>{x.policy.knownSymbols.push("0-B")});no("bad symbol","symbol registry",x=>{x.policy.knownSymbols.push("a b")});
  // Policy bounds
  no("trade cap","crypto profile limit",x=>{x.policy.tradeRisk=3.01});no("total cap","crypto profile limit",x=>{x.policy.totalRisk=3.01});no("funding periods","crypto profile limit",x=>{x.policy.fundingPeriods=0});no("fractional periods","cost policy",x=>{x.policy.fundingPeriods=84.5});no("slippage floor of 2 is the lowest","approved cost floor",x=>{x.policy.approvedPairs[0].minSlipBps=2;x.policy.slipBps=1.9});no("gap flag","cost policy",x=>{x.policy.sizeWithGap="no"});
  no("four positions","number max positions",x=>{x.policy.maxPositions=4});no("fractional positions","position count",x=>{x.policy.maxPositions=2.5});no("drawdown policy","number drawdown",x=>{x.policy.drawdownPct=10.1});no("exposure policy","number exposure",x=>{x.policy.exposurePct=101});no("tolerance above half","number claim tolerance",x=>{x.policy.claimTolerancePct=.51});no("string number","number tradeRisk",x=>{x.policy.tradeRisk="3"});no("negative limit","number dailyLimit",x=>{x.policy.dailyLimit=-1});
  no("fee floor","approved cost floor",x=>{x.policy.feeBps=4.99});no("slippage floor","approved cost floor",x=>{x.policy.slipBps=4.99});no("approved fee floor","approved cost floor",x=>{x.policy.approvedPairs[0].minFeeBps=6});no("funding floor","approved cost floor",x=>{x.policy.fundingPeriods=83});
  no("fee floor below 5","number approved fee floor",x=>{x.policy.approvedPairs[0].minFeeBps=4});no("slippage floor below 2","number approved slippage floor",x=>{x.policy.approvedPairs[0].minSlipBps=1});
  yes("funding floor from 0.0084/84",x=>{x.policy.fundingBps=.0084/84*1e4;claim(x)});
  // Account
  for(const k of ["reconciled","entryEnabled"])no(k,k==="reconciled"?"state unreconciled":"entry disabled",x=>{x.state[k]=false});
  no("cash above equity","account/relative limits",x=>{x.state.cash=301});no("high below equity","account/relative limits",x=>{x.state.high=299});no("loss limit above original","account/relative limits",x=>{x.policy.lossLimit=300});no("loss cap","original loss cap",x=>{x.policy.lossLimit=45.01});
  no("drawdown at 10%","drawdown stop",x=>{x.state.high=x.state.original=300;x.state.equity=x.state.cash=270});no("loss at 45","drawdown stop",x=>{x.state.equity=x.state.cash=x.state.high=255});no("drawdown room","risk limit",x=>{x.state.equity=x.state.cash=271});
  no("same currency","same currency FX",x=>{x.state.quoteCurrency="AED"});no("quote currency","perp currency",x=>{x.state.quoteCurrency="USD"});no("currency code","currency code",x=>{x.state.quoteCurrency=null});no("fx low","AED/USD FX outside paper model",x=>{x.state.fx=3.65});no("fx high","AED/USD FX outside paper model",x=>{x.state.fx=3.695});
  yes("null optional limits",x=>{x.policy.minRR=null;x.policy.dailyLimit=null});yes("daily loss with null limit",x=>{x.policy.dailyLimit=null;x.state.dailyLoss=3});no("3% daily cap","risk limit",x=>{x.policy.dailyLimit=null;x.state.dailyLoss=7.5});
  // Clocks
  for(const [name,set,limit,reason] of [["state",(x,v)=>{x.state.at=v},60000,"stale/future state"],["fx",(x,v)=>{x.state.fxAt=v},60000,"stale/future fx"],["quote",(x,v)=>{x.market.at=v},60000,"stale/future quote"],["news",(x,v)=>{x.news.at=v},900000,"stale/future news"],["correlation",(x,v)=>{hold(x);x.correlations[0].at=v},3600000,"stale/future correlation"]]){
   yes(name+" age limit",x=>set(x,iso(now-limit)));no(name+" stale",reason,x=>set(x,iso(now-limit-1)));no(name+" future",reason,x=>set(x,iso(now+1)))}
  yes("seconds only",x=>{x.market.at="2026-12-27T08:00:00Z"});no("offset stamp","UTC ISO timestamp quote",x=>{x.market.at="2026-12-27T12:00:00+04:00"});no("numeric stamp","UTC ISO timestamp quote",x=>{x.market.at=now});no("local date","UTC ISO timestamp event",x=>{x.news.events=[{at:"05/01/2027 13:30Z",relevant:true}]});no("impossible date","invalid calendar timestamp event",x=>{x.news.events=[{at:"2026-02-30T00:00:00Z",relevant:true}]});
  for(const clock of [NaN,Infinity,"2026-12-27",null,-1])check(audit(d,clock).reason==="invalid audit clock","clock");
  // Market
  no("halted","market status/symbol",x=>{x.market.status="HALT"});no("other symbol","market status/symbol",x=>{x.market.symbol="OTHER"});no("unverified market","unverified market",x=>{x.market.verified=false});no("exemption venue","invalid venue exemption",x=>{x.market.venue=x.policy.approvedPairs[0].venue="OTHER"});no("other venue","venue not approved for this combination",x=>{x.market.venue="OTHER";x.market.reduceOnlyMinNotionalExempt=false});yes("other venue when approved, without the exemption",x=>{x.market.venue=x.policy.approvedPairs[0].venue="OTHER";x.market.reduceOnlyMinNotionalExempt=false});no("venue type","invalid venue exemption",x=>{x.market.venue=5});no("blank approved venue","invalid approved combination",x=>{x.policy.approvedPairs[0].venue=" "});no("blank venue","invalid venue exemption",x=>{x.market.venue=" "});no("crypto session","crypto session must be null",x=>{x.market.session={}});
  no("bid tick","market grid/quantity bounds",x=>{x.market.bid+=.0001});no("ask tick","market grid/quantity bounds",x=>{x.market.ask+=.0001});no("max below min","market grid/quantity bounds",x=>{x.market.maxQty=.05});no("spread limit","spread",x=>{x.policy.spreadBps=9});no("crossed book","spread",x=>{x.market.ask=9.98});no("half spread","half spread exceeds slippage",x=>{x.market.ask=10.01;x.market.bid=9.99});
  // Order
  no("leverage","side/leverage",x=>{x.trade.leverage=2});no("side","side/leverage",x=>{x.trade.side="flat"});no("reduce only","reduce-only exit mode",x=>{x.trade.reduceOnlyExits=false});no("quantity step","quantity/stop grid or bounds",x=>{x.trade.quantity=1.51});no("order above max","quantity/stop grid or bounds",x=>{x.market.maxQty=1.4});no("order below min","quantity/stop grid or bounds",x=>{x.market.minQty=1.6});no("stop tick","quantity/stop grid or bounds",x=>{x.trade.stop+=.0001});
  // Not an exact multiple, even by one floating-point unit.
  no("stop dust","quantity/stop grid or bounds",x=>{x.trade.stop+=2e-15});no("quantity dust","quantity/stop grid or bounds",x=>{x.trade.quantity=1.5000000000000002});no("target dust","target sequence/step/minimum",x=>{x.trade.targets[0].price+=2e-15});no("target quantity dust","target sequence/step/minimum",x=>{x.trade.targets[0].quantity=.5000000000000001});no("bid dust","market grid/quantity bounds",x=>{x.market.bid=9.990000000000002});
  yes("scientific notation",x=>{x.market.qtyStep=x.market.minQty=1e-7});yes("many steps",x=>{x.market.qtyStep=1e-10});no("minimum above by one step","quantity/stop grid or bounds",x=>{x.market.qtyStep=1e-7;x.market.minQty=1.5000001});no("maximum below by one step","quantity/stop grid or bounds",x=>{x.market.qtyStep=1e-7;x.market.maxQty=1.4999999});
  no("joined keys","schema position",x=>{hold(x);const y=x.state.positions[0];delete y.id;delete y.notional;y["id|notional"]=1;y.extra=1});no("stop side","invalid stop",x=>{x.trade.stop=side==="long"?9.99:10});no("stop one tick out","stop not rounded toward entry",x=>{x.trade.stop=side==="long"?9.799:10.201});no("stop one tick in","stop not rounded toward entry",x=>{x.trade.stop=side==="long"?9.801:10.199});no("zero distance","number stop distance",x=>{x.trade.stopDistance=0});
  // Loss and limits
  yes("claim inside tolerance",x=>{x.trade.claimedRisk*=1.0049});no("claim above","claimed risk mismatch",x=>{x.trade.claimedRisk*=1.0051});no("claim below","claimed risk mismatch",x=>{x.trade.claimedRisk*=.9949});
  yes("trade limit equal",x=>{x.policy.tradeRisk=x.trade.claimedRisk=good.plannedRisk});no("trade limit","risk limit",x=>{x.policy.tradeRisk=good.plannedRisk-1e-6});no("tighter tolerance","claimed risk mismatch",x=>{x.policy.claimTolerancePct=.05;x.trade.claimedRisk*=1.0006});yes("tighter tolerance fits",x=>{x.policy.claimTolerancePct=.05;x.trade.claimedRisk*=1.0004});no("larger claim counts","risk limit",x=>{x.policy.tradeRisk=good.plannedRisk*1.0002;x.trade.claimedRisk*=1.0004});no("total limit","risk limit",x=>{hold(x);x.policy.totalRisk=good.plannedRisk+.0999});yes("total limit equal",x=>{hold(x);x.trade.claimedRisk=good.plannedRisk;x.policy.totalRisk=good.plannedRisk+.1});no("daily limit counts open risk","risk limit",x=>{hold(x);x.state.dailyLoss=2.95-good.plannedRisk});no("room above the 45 floor","risk limit",x=>{x.state.equity=x.state.cash=x.state.high=256.5});yes("enough room above the floor",x=>{x.state.equity=x.state.cash=x.state.high=258});yes("no gap stress",x=>{x.policy.gapBps=0},"Zero-cost/stress");no("daily limit","risk limit",x=>{x.state.dailyLoss=3.001-good.plannedRisk});no("1% of equity","risk limit",x=>{for(const k of ["equity","original","high","cash"])x.state[k]*=.4;x.policy.lossLimit=18});no("gap sizing","risk limit",x=>{x.policy.sizeWithGap=true;x.policy.tradeRisk=good.plannedRisk+.01});
  no("cash","cash/exposure/liquidity/minimum",x=>{x.state.cash=good.plannedRisk+55});const gross=1.5*(side==="long"?10*1.0006:9.99*.9994)*3.6725;no("cash without room for the entry fee","cash/exposure/liquidity/minimum",x=>{x.state.cash=gross+x.trade.claimedRisk+.02});yes("cash with the entry fee",x=>{x.state.cash=gross*1.0005+x.trade.claimedRisk+.001});no("drawdown room with an open position","risk limit",x=>{hold(x);x.trade.claimedRisk=good.plannedRisk;x.state.equity=x.state.cash=270+good.plannedRisk+.05});yes("drawdown room fits",x=>{hold(x);x.trade.claimedRisk=good.plannedRisk;x.state.equity=x.state.cash=270+good.plannedRisk+.15});no("loss room with an open position","risk limit",x=>{hold(x);x.trade.claimedRisk=good.plannedRisk;x.state.equity=x.state.cash=x.state.high=255+good.plannedRisk+.05});yes("loss room fits",x=>{hold(x);x.trade.claimedRisk=good.plannedRisk;x.state.equity=x.state.cash=x.state.high=255+good.plannedRisk+.15});
  no("exposure","cash/exposure/liquidity/minimum",x=>hold(x,"short",0,{notional:246}));yes("exposure fits",x=>hold(x,"short",0,{notional:244}));no("best price size","cash/exposure/liquidity/minimum",x=>{x.market[side==="long"?"askQty":"bidQty"]=1.4});yes("best price equal",x=>{x.market[side==="long"?"askQty":"bidQty"]=1.5});yes("maximum equal",x=>{x.market.maxQty=1.5});yes("other side of the book",x=>{x.market[side==="long"?"bidQty":"askQty"]=1.4});no("executable","cash/exposure/liquidity/minimum",x=>{x.market.maxExecutableNotional=14.9});no("entry minimum","cash/exposure/liquidity/minimum",x=>{x.market.minNotional=15.1});
  // Open positions
  no("fourth position","position limit",x=>{x.state.positions=[1,2,3].map(i=>({id:String(i),symbol:"X"+i,profile:"usdt-perp",side,risk:0,notional:1}))});no("same symbol","duplicate symbol",x=>hold(x,side,0,{symbol:"TEST"}));no("two positions in one symbol","duplicate symbol",x=>{hold(x);x.state.positions.push({...x.state.positions[0],id:"B"});x.state.openRisk=.2;x.correlations.push({...x.correlations[0],id:"B"})});yes("spot holding in the same account",x=>hold(x,"long",0,{profile:"spot"}));no("short spot holding","position identity",x=>hold(x,"short",0,{profile:"spot"}));no("position profile","position identity",x=>hold(x,side,0,{profile:"margin"}));
  check(Math.abs(yes("open risk within 1e-7",x=>{hold(x);x.state.openRisk=.09999991}).openRiskDelta+9e-8)<1e-15,"open risk difference reported");no("open risk beyond 1e-7","open risk mismatch",x=>{hold(x);x.state.openRisk=.0999998});no("larger reported open risk counts","risk limit",x=>{hold(x);x.state.openRisk=.10000009;x.trade.claimedRisk=good.plannedRisk;x.policy.totalRisk=good.plannedRisk+.1+5e-8});
  no("unknown symbol","position identity",x=>hold(x,side,0,{symbol:"TYPO"}));no("blank id","position identity",x=>hold(x,side,0,{id:""}));no("bad side","position identity",x=>hold(x,"flat"));no("repeated id","position identity",x=>{hold(x);x.state.positions.push({...x.state.positions[0],symbol:"X1"})});no("open risk sum","open risk mismatch",x=>{x.state.openRisk=1});yes("zero-risk position",x=>hold(x,side,0,{risk:0}),"zero risk");no("position without value","number position notional",x=>hold(x,side,0,{notional:0}));check(!yes("normal position",x=>hold(x)).warnings.some(w=>w.includes("zero risk")),"no false zero-risk warning");
  no("no correlation","missing correlation",x=>{hold(x);x.correlations=[]});no("wrong correlation id","correlation identity",x=>{hold(x);x.correlations[0].id="B"});no("repeated correlation","correlation identity",x=>{hold(x);x.correlations.push(copy(x.correlations[0]))});no("unverified correlation","correlation unverified",x=>{hold(x);x.correlations[0].verified=false});no("correlation range","number correlation",x=>hold(x,side,-1.1));
  no("same way 0.5","correlation limit",x=>hold(x,side,.5));yes("same way 0.4999",x=>hold(x,side,.4999));yes("same way -0.9",x=>hold(x,side,-.9));no("opposite -0.5","correlation limit",x=>hold(x,other,-.5));yes("opposite 0.9",x=>hold(x,other,.9));
  // News
  for(const [offset,ok] of [[14400001,true],[14400000,false],[0,false],[-3600000,false],[-3600001,true]]){const change=x=>{x.news.events=[{at:iso(now+offset),relevant:true}]};ok?yes("event "+offset,change):no("event "+offset,"news blackout",change)}
  yes("ignored event is reported",x=>{x.news.events=[{at:iso(now),relevant:false}]},"marked not relevant");for(const offset of [14400001,-3600001])check(yes("ignored event outside",x=>{x.news.events=[{at:iso(now+offset),relevant:false}]}).ignoredEvents===0,"outside window");for(const offset of [14400000,-3600000])check(yes("ignored event edge",x=>{x.news.events=[{at:iso(now+offset),relevant:false}]}).ignoredEvents===1,"window edge");yes("coverage edges",x=>{x.news.from=iso(now-3600000);x.news.to=iso(now+14400000)});no("event flag","event relevance",x=>{x.news.events=[{at:iso(now),relevant:"no"}]});no("unverified news","news unverified",x=>{x.news.verified=false});no("coverage end","news coverage",x=>{x.news.to=iso(now+14399999)});no("coverage start","news coverage",x=>{x.news.from=iso(now-3599999)});
  // Targets
  no("two targets","three targets",x=>{x.trade.targets.pop()});no("target order","target R multiple mismatch",x=>{x.trade.targets.reverse()});no("target tick","target sequence/step/minimum",x=>{x.trade.targets[0].price+=.0001});no("target step","target sequence/step/minimum",x=>{x.trade.targets[0].quantity=.55});no("target one tick","target R multiple mismatch",x=>{x.trade.targets[1].price=Number((x.trade.targets[1].price+.001).toFixed(3))});no("unequal lots","unequal target lots",x=>{x.trade.targets[0].quantity=.6;x.trade.targets[1].quantity=.4});no("target sum","target sum mismatch",x=>{x.trade.targets.forEach(z=>z.quantity=.4)});no("reward ratio","net reward/risk",x=>{x.policy.minRR=9});
  yes("reduce-only below minimum value",x=>{x.market.minNotional=5.2});no("no exemption","target sequence/step/minimum",x=>{x.market.minNotional=5.2;x.market.reduceOnlyMinNotionalExempt=false});
 }
 // Golden numbers computed outside this file with exact fractions: 1.5 units, 0.05 fee per order, 2% gap.
 for(const [side,risk,stress,reward] of [["long",2.419243547,3.497771184,1.982910076],["short",2.475676577,3.600698078,2.156764896]]){const x=fixture(side);x.d.policy.fixedFee=.05;x.d.policy.gapBps=200;x.d.policy.minRR=null;const r=audit(claim(x.d),x.now);check(Math.abs(r.plannedRisk-risk)<1e-8&&Math.abs(r.stressRisk-stress)<1e-8&&Math.abs(r.netTargetProfit-reward)<1e-8&&Math.abs(r.netRewardRisk-reward/risk)<1e-8,"golden "+side+JSON.stringify(r))}
 // Rounding convention: worked example with a distance that is off the tick grid.
 check(JSON.stringify(levels(10,"long",.2,.1))==='{"stop":9.8,"targets":[10.2,10.6,11]}',"levels already on the grid");
 // Just before, at and just after a tick: never pre-rounded, never one tick too far.
 for(const [ref,side,distance,tick,stop,first] of [[10,"long",.1999999999999,.001,9.801,10.199],[10,"long",.2,.001,9.8,10.2],[10,"long",.2000000000001,.001,9.8,10.2],[10,"short",.1999999999999,.001,10.199,9.801],[10,"short",.2,.001,10.2,9.8],[10,"short",.2000000000001,.001,10.2,9.8],[10,"long",.12,.05,9.9,10.1],[10,"short",.12,.05,10.1,9.9],[10.05,"long",.15,.05,9.9,10.2],[2e-7,"long",3e-8,1e-8,1.7e-7,2.3e-7],[2e-7,"short",2.5e-8,1e-8,2.2e-7,1.8e-7],[1e5,"long",1234.56,.1,98765.5,101234.5],[4000,"long",60,10,3940,4060]]){const r=levels(ref,side,distance,tick);check(r.stop===stop&&r.targets[0]===first,"levels "+[ref,side,distance,tick]+JSON.stringify(r))}
 const refuses=(name,reason,...input)=>{let got="none";try{levels(...input)}catch(e){got=e.message}check(got===reason,"levels "+name+" "+got)};
 refuses("target below zero","a level is not a positive price",10,"short",3,.001);refuses("target at zero","a level is not a positive price",10,"short",2,.001);refuses("stop below zero","a level is not a positive price",10,"long",11,.001);
 refuses("distance under a tick","tick too coarse for this stop distance",10,"long",.0009,.001);refuses("distance under a tick, short","tick too coarse for this stop distance",10,"short",.0009,.001);check(levels(10,"long",.001,.001).stop===9.999,"one tick is enough");
 refuses("not representable","a level cannot be represented exactly",1e12,"long",1e-10,1e-10);check(levels(1e12,"long",1,1e-10).stop===999999999999,"large price, tiny tick");refuses("off the tick","reference price is not on the tick",10.0005,"long",1,.001);refuses("range","invalid levels input",1e13,"long",1,1);
 for(const bad of [[0,"long",1,1],[1,"flat",1,1],[1,"long",NaN,1]]){let threw=false;try{levels(...bad)}catch{threw=true}check(threw,"levels input")}
 // Spot and equity
 for(const profile of ["spot","equity"]){
  const {d:x,now}=fixture("long");x.profile=profile;x.policy.fundingBps=x.policy.fundingPeriods=0;x.policy.approvedPairs[0].minFeeBps=x.policy.approvedPairs[0].minSlipBps=0;x.market.venue=x.policy.approvedPairs[0].venue="TEST";x.market.reduceOnlyMinNotionalExempt=false;x.trade.reduceOnlyExits=false;x.state.quoteCurrency=profile==="equity"?"USD":"USDT";
  if(profile==="equity")x.market.session={verified:true,open:iso(now),close:iso(now+1)};
  const {yes,no}=run(claim(x),now);
  yes(profile);no("short","side/leverage",y=>{y.trade.side="short"});no("funding","non-perp funding",y=>{y.policy.fundingBps=1});no("funding periods","non-perp funding",y=>{y.policy.fundingPeriods=1});no("reduce only","reduce-only exit mode",y=>{y.trade.reduceOnlyExits=true});no("exemption","invalid venue exemption",y=>{y.market.reduceOnlyMinNotionalExempt=true});
  no("fx band","AED/USD FX outside paper model",y=>{y.state.fx=.5});no("half spread","half spread exceeds slippage",y=>{y.market.bid=9.98});no("approved fee floor","approved cost floor",y=>{y.policy.approvedPairs[0].minFeeBps=10});no("exit value at the stop","target sequence/step/minimum",y=>{y.market.minNotional=4.95});yes("exit value fits",y=>{y.market.minNotional=4.9});no("currency number","currency code",y=>{y.state.accountCurrency=123});
  yes("other weights",y=>{y.trade.targets.forEach((z,i)=>z.quantity=[.8,.4,.3][i])});yes("free targets",y=>{y.trade.targets[2].price=11.234});yes("pair without a band",y=>{y.state.quoteCurrency="EUR";y.state.fx=4;claim(y)},"plausibility band");yes("zero cost is reported",y=>{y.policy.feeBps=0;claim(y)},"Zero-cost");
  yes("same currency",y=>{y.state.quoteCurrency="AED";y.state.fx=1;claim(y)});
  if(profile==="equity"){no("closed","closed session",y=>{y.market.session.close=iso(now)});no("not open","closed session",y=>{y.market.session.open=iso(now+1)});no("calendar","calendar unverified",y=>{y.market.session.verified=false});no("no session","schema session",y=>{y.market.session=null})}
 }
 return count;
}
if(typeof module!=="undefined")module.exports={audit,levels,gridIndex,fixture,tests};
if(typeof require!=="undefined"&&require.main===module){if(process.argv[2]==="--test")console.log(tests()+" assertions passed");else if(!process.argv[2]){console.error("usage: node risk_audit.js snapshot.json | --test");process.exitCode=1}else{try{const r=audit(JSON.parse(require("fs").readFileSync(process.argv[2],"utf8").replace(/^\uFEFF/,"")));console.log(JSON.stringify(r,null,2));process.exitCode=r.status==="WAIT"?1:0;}catch(e){console.error("WAIT: "+e.message);process.exitCode=1;}}}
