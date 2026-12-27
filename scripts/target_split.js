"use strict";
// Paper-only three-target lot allocation.
// Same exact decimal arithmetic as risk_audit.js, repeated so that each script runs alone.
function decimalParts(v){const [m,e="0"]=String(v).split("e"),[whole,part=""]=m.split(".");return {digits:BigInt(whole+part),scale:part.length-Number(e)}}
function gridIndex(value,step){const [v,s]=[value,step].map(decimalParts),scale=Math.max(0,v.scale,s.scale),a=v.digits*10n**BigInt(scale-v.scale),b=s.digits*10n**BigInt(scale-s.scale);return a%b===0n?a/b:null}
function splitTargets(input){
 try{
 const want="entry maxQty minNotional minQty prices profile quantity tickSize reduceOnlyExits reduceOnlyMinNotionalExempt step stop venue weights".split(" ");
 if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).length!==want.length||!want.every(x=>Object.prototype.hasOwnProperty.call(input,x)))throw Error("invalid split schema");
 const {quantity,step,tickSize,minQty,maxQty,minNotional,prices,stop,weights,entry,profile,venue,reduceOnlyExits,reduceOnlyMinNotionalExempt}=input;
 const perp=profile==="usdt-perp";
 if(!["usdt-perp","spot","equity"].includes(profile)||typeof venue!=="string"||!venue.trim()||typeof reduceOnlyExits!=="boolean"||typeof reduceOnlyMinNotionalExempt!=="boolean"||reduceOnlyExits!==perp||(reduceOnlyMinNotionalExempt&&(!perp||venue!=="BINANCE_USDM")))throw Error("invalid profile/exemption");
 const exempt=perp&&reduceOnlyExits&&reduceOnlyMinNotionalExempt;
 const positive=(x)=>typeof x==="number"&&Number.isFinite(x)&&x>0;
 if(![quantity,step,tickSize,minQty,maxQty,minNotional,stop,entry].every(positive)||!Array.isArray(prices)||!Array.isArray(weights)||prices.length!==3||weights.length!==3||![...prices,...weights].every(positive))throw Error("invalid split input");
 const tick=decimalParts(step),onGrid=(v,s)=>gridIndex(v,s)!==null;
 if(maxQty<minQty||quantity>maxQty||!onGrid(quantity,step)||![entry,stop,...prices].every(v=>onGrid(v,tickSize)))throw Error("price/quantity grid or bounds");
 const N=Number(gridIndex(quantity,step));
 if(N>1e9)throw Error("more than one billion steps");
 if(quantity*entry<minNotional)throw Error("entry below minimum");
 if(perp&&N%3!==0)throw Error("perpetual quantity must divide into exact thirds");
 if(perp&&!weights.every(w=>w===weights[0]))throw Error("perp requires equal target weights");
 // The same comparisons as risk_audit.js, so an accepted split never fails the audit on its minimums.
 const quantityOf=n=>Number(BigInt(n)*tick.digits+"e"+-tick.scale),fits=(q,p)=>q>=minQty&&(exempt||(q*p>=minNotional&&q*stop>=minNotional));
 const minimum=prices.map(p=>{let n=Math.max(1,Math.floor((exempt?minQty:Math.max(minQty,minNotional/p,minNotional/stop))/step));while(n<=N&&!fits(quantityOf(n),p))n++;return n});
 if(minimum.reduce((a,b)=>a+b,0)>N)throw Error("three minimum orders exceed total size");
 const sum=weights.reduce((a,b)=>a+b,0);
 if(!Number.isFinite(sum))throw Error("invalid weight sum");
 // Allocate integer lots, enforcing the minimums, then distribute leftover lots.
 let counts=minimum.slice(),remaining=N-counts.reduce((a,b)=>a+b,0);
 const desired=weights.map(w=>w/sum*N);
 while(remaining>0){
   const deficits=desired.map((d,i)=>Math.max(0,d-counts[i]));
   const total=deficits.reduce((a,b)=>a+b,0);
   if(total<=0){counts[0]+=remaining;break}
   const ideal=deficits.map(d=>d/total*remaining);
   const add=ideal.map(Math.floor);const allocated=add.reduce((a,b)=>a+b,0);
   if(allocated===0){const i=ideal.indexOf(Math.max(...ideal));counts[i]++;remaining--;continue}
   counts=counts.map((c,i)=>c+add[i]);remaining-=allocated;
 }
 if(perp&&Math.max(...counts)!==Math.min(...counts))throw Error("cannot split equally within minimums");
 const targets=prices.map((price,i)=>({price,quantity:quantityOf(counts[i])}));
 if(counts.reduce((a,b)=>a+b,0)!==N||targets.some(t=>!onGrid(t.quantity,step)||t.quantity>maxQty||!fits(t.quantity,t.price)))throw Error("split not reconciled");
 return {status:"PAPER_SPLIT_ONLY",targets,warning:"Hypothetical allocation only; separately audit target ordering, risk, fees, price ticks and venue rules."};
 }catch(e){return {status:"WAIT",reason:String(e.message||e)}}
}
function splitTests(){
 let n=0;const check=(x)=>{if(!x)throw Error("split test failed");n++};
 const base={profile:"spot",venue:"TEST",reduceOnlyExits:false,reduceOnlyMinNotionalExempt:false,entry:10,quantity:1.5,step:.1,tickSize:.001,minQty:.1,maxQty:100,minNotional:1,prices:[10.5,11,11.5],stop:9.8,weights:[1,1,1]};
 for(let i=3;i<=50;i++){
  const r=splitTargets({...base,quantity:Number((i*.1).toFixed(1)),minNotional:.1});
  check(r.status==="PAPER_SPLIT_ONLY");check(Math.abs(r.targets.reduce((s,t)=>s+t.quantity,0)-i*.1)<1e-8);
 }
 for(const x of [{quantity:.2},{quantity:1.51},{weights:[0,1,1]},{step:0},{minNotional:100},{prices:[0,11,12]}])check(splitTargets({...base,...x}).status==="WAIT");
 const unequal=splitTargets({...base,weights:[1,2,3]});check(unequal.status==="PAPER_SPLIT_ONLY"&&unequal.targets[2].quantity>unequal.targets[0].quantity);
 const perp={...base,profile:"usdt-perp",venue:"BINANCE_USDM",reduceOnlyExits:true,reduceOnlyMinNotionalExempt:true,quantity:3,step:1,minQty:1,minNotional:5,entry:4.6,stop:4.8,prices:[4.4,4,3.6]};
 check(splitTargets(perp).status==="PAPER_SPLIT_ONLY");
 check(splitTargets({...perp,reduceOnlyMinNotionalExempt:false}).status==="WAIT");
 check(splitTargets({...perp,quantity:1}).status==="WAIT");
 check(splitTargets({...perp,weights:[1,2,3]}).status==="WAIT");
 check(splitTargets({...perp,venue:"OTHER"}).status==="WAIT");
 check(splitTargets({...perp,extra:true}).status==="WAIT");
 for(let i=3;i<=50;i++){const q=splitTargets({...perp,quantity:i});check(i%3===0?q.status==="PAPER_SPLIT_ONLY"&&q.targets.every(t=>t.quantity===i/3):q.status==="WAIT")}
 
 check(splitTargets({...perp,prices:[4.3501,4.052,3.754]}).status==="WAIT");
 check(splitTargets({...perp,maxQty:2}).status==="WAIT");
 check(splitTargets({...perp,stop:4.6481}).status==="WAIT");
 check(splitTargets({...base,quantity:.9,minNotional:.1}).targets.every(t=>t.quantity===.3));
 check(splitTargets({...base,quantity:.0000009,step:.0000001,minQty:.0000001,minNotional:.00000001}).targets.every(t=>t.quantity===.0000003));
 // Refusal reasons, so that one check cannot hide the loss of another.
 const why=(input,reason)=>{const q=splitTargets(input);check(q.status==="WAIT"&&q.reason===reason)};
 for(const bad of [null,[],"x",{}])why(bad,"invalid split schema");
 for(const x of [{profile:"margin"},{venue:" "},{venue:1},{reduceOnlyExits:"no"},{reduceOnlyExits:true},{reduceOnlyMinNotionalExempt:0},{reduceOnlyMinNotionalExempt:true}])why({...base,...x},"invalid profile/exemption");
 why({...perp,venue:"OTHER"},"invalid profile/exemption");
 for(const x of [{prices:"abc"},{weights:"abc"},{prices:[1,2]},{weights:[1,1]},{stop:-1},{entry:Infinity},{maxQty:"9"}])why({...base,...x},"invalid split input");
 for(const x of [{quantity:1.51},{maxQty:1.4},{minQty:101},{entry:10.0001},{stop:9.8001},{prices:[10.5,11.0001,11.5]}])why({...base,...x},"price/quantity grid or bounds");
 check(splitTargets({...base,maxQty:1.5}).status==="PAPER_SPLIT_ONLY");
 why({...base,quantity:1.5000000000000002},"price/quantity grid or bounds");why({...base,stop:9.800000000000002},"price/quantity grid or bounds");why({...base,prices:[10.500000000000002,11,11.5]},"price/quantity grid or bounds");
 why({...base,quantity:.3,minQty:.10000000001},"three minimum orders exceed total size");why({...base,quantity:.3,minNotional:.98000000001},"three minimum orders exceed total size");check(splitTargets({...base,quantity:.3,minNotional:.98}).targets.every(t=>t.quantity===.1));check(splitTargets({...base,quantity:.9,minQty:.3,minNotional:.1}).targets.every(t=>t.quantity===.3));
 why({...base,step:1e-10,quantity:1.5},"more than one billion steps");check(splitTargets({...base,step:1e-7,minQty:1e-7}).targets.every(t=>t.quantity===.5));
 why({...base,minNotional:15.1},"entry below minimum");
 why({...perp,quantity:4},"perpetual quantity must divide into exact thirds");
 why({...perp,weights:[1,1,2]},"perp requires equal target weights");
 why({...base,quantity:.2},"three minimum orders exceed total size");
 why({...base,minQty:.6},"three minimum orders exceed total size");
 why({...base,weights:[1e308,1e308,1e308]},"invalid weight sum");
 // Minimum value at the stop binds, not only at the target price; the boundary itself is allowed.
 check(splitTargets({...base,quantity:.6,minNotional:1.96}).status==="PAPER_SPLIT_ONLY");
 why({...base,quantity:.6,minNotional:1.97},"three minimum orders exceed total size");
 // Small weights are lifted to the minimum and the total is kept.
 const lifted=splitTargets({...base,minNotional:.1,weights:[1,1,100]}).targets.map(t=>t.quantity);check(lifted.join()===".1,.1,1.3".replace(/(^|,)\./g,"$10."));
 check(splitTargets({...base,minNotional:.1,weights:[1,2,3]}).targets.map(t=>t.quantity).join()==="0.3,0.5,0.7");
 return n;
}
if(typeof module!=="undefined")module.exports={splitTargets,splitTests};
if(typeof require!=="undefined"&&require.main===module){if(process.argv[2]==="--test")console.log(splitTests()+" assertions passed");else if(!process.argv[2]){console.error("usage: node target_split.js split-input.json | --test");process.exitCode=1}else{try{const r=splitTargets(JSON.parse(require("fs").readFileSync(process.argv[2],"utf8").replace(/^\uFEFF/,"")));console.log(JSON.stringify(r,null,2));process.exitCode=r.status==="WAIT"?1:0;}catch(e){console.error("WAIT: "+e.message);process.exitCode=1;}}}
