import ccxt from "ccxt";

const EXCHANGES = ["binance", "mexc", "bitget", "okx", "weex"];
const CAPITAL = Math.min(1000, Math.max(5, Number(process.env.START_CAPITAL || 100)));
const DEFAULT_MIN = Math.max(0, Number(process.env.MIN_NET_PROFIT || 0.50));
const MAX_CYCLES = 45;
const MAX_BOOKS = 14;
const START_ASSETS = new Set(["USDT", "USDC", "USD"]);

function feeRate(m, id) {
  const f = Number(m?.taker);
  if (Number.isFinite(f) && f >= 0 && f < 0.02) return f;
  return 0.001;
}
function cyclesFor(markets) {
  const edges = new Map();
  const add = (from,to,symbol) => {
    if (!edges.has(from)) edges.set(from,[]);
    edges.get(from).push({from,to,symbol});
  };
  for (const m of markets) {
    if (m.active === false || !m.spot || !m.base || !m.quote) continue;
    add(m.quote,m.base,m.symbol);
    add(m.base,m.quote,m.symbol);
  }
  const out=[];
  for (const a of START_ASSETS) for (const e1 of edges.get(a)||[]) {
    for (const e2 of edges.get(e1.to)||[]) {
      if (e2.to===a || e2.to===e1.to || e2.symbol===e1.symbol) continue;
      for (const e3 of edges.get(e2.to)||[]) {
        if (e3.to!==a || e3.symbol===e1.symbol || e3.symbol===e2.symbol) continue;
        out.push({start:a,legs:[e1,e2,e3]});
        if(out.length>=MAX_CYCLES) return out;
      }
    }
  }
  return out;
}
function bookConvert(input, levels, buy) {
  let left=input, out=0;
  for(const [pp,qq] of levels||[]) {
    const p=Number(pp), q=Number(qq);
    if(!(p>0&&q>0)) continue;
    if(buy) {
      const spend=Math.min(left,p*q); out+=spend/p; left-=spend;
    } else {
      const qty=Math.min(left,q); out+=qty*p; left-=qty;
    }
    if(left<=1e-9) break;
  }
  return left<=Math.max(1e-7,input*1e-6)?out:null;
}
async function scanOne(id,minProfit) {
  const C=ccxt[id];
  if(!C) return {exchange:id,status:"unsupported",reason:"Not supported by installed CCXT",opportunities:[]};
  const ex=new C({enableRateLimit:true,timeout:7000});
  try {
    const all=await ex.loadMarkets();
    const markets=Object.values(all).filter(m=>m.active!==false&&m.spot&&m.base&&m.quote);
    const cycles=cyclesFor(markets);
    const selected=cycles.slice(0,MAX_CYCLES);
    const symbols=[...new Set(selected.flatMap(c=>c.legs.map(l=>l.symbol)))].slice(0,MAX_BOOKS);
    const books={};
    // Bounded concurrency: avoid flooding public exchange APIs.
    let cursor=0;
    const workers=Array.from({length:3},async()=>{
      while(cursor<symbols.length){
        const s=symbols[cursor++];
        try{books[s]=await ex.fetchOrderBook(s,10);}catch{}
      }
    });
    await Promise.all(workers);
    const map=Object.fromEntries(markets.map(m=>[m.symbol,m]));
    const found=[];
    for(const c of selected){
      if(!c.legs.every(l=>books[l.symbol])) continue;
      let amount=CAPITAL, steps=[], ok=true;
      for(const leg of c.legs){
        const m=map[leg.symbol], b=books[leg.symbol];
        const buy=leg.from===m.quote&&leg.to===m.base;
        const raw=bookConvert(amount,buy?b.asks:b.bids,buy);
        if(raw===null){ok=false;break;}
        amount=raw*(1-feeRate(m,id));
        steps.push({pair:leg.symbol,action:buy?"BUY":"SELL",output:amount});
      }
      const profit=amount-CAPITAL;
      if(ok&&profit>=minProfit) found.push({
        exchange:id.toUpperCase(),route:[c.start,...c.legs.map(l=>l.to)].join(" → "),
        pairs:c.legs.map(l=>l.symbol),profitUsd:profit,profitPct:profit/CAPITAL*100,
        startingAmount:CAPITAL,finalAmount:amount,steps
      });
    }
    found.sort((a,b)=>b.profitUsd-a.profitUsd);
    return {exchange:id,status:"ok",markets:markets.length,cyclesFound:cycles.length,
      booksLoaded:Object.keys(books).length,opportunities:found.slice(0,20)};
  } catch(e) {
    return {exchange:id,status:"error",reason:String(e.message||e).slice(0,180),opportunities:[]};
  } finally {try{await ex.close();}catch{}}
}
export default async function handler(req,res){
  res.setHeader("Cache-Control","no-store");
  res.setHeader("Access-Control-Allow-Origin","*");
  if(req.method==="OPTIONS") return res.status(204).end();
  if(req.method!=="GET") return res.status(405).json({error:"GET only"});
  const q=req.query?.exchange;
  const min=Number(req.query?.min);
  const minProfit=Number.isFinite(min)&&min>=0?min:DEFAULT_MIN;
  const ids=EXCHANGES.includes(q)?[q]:EXCHANGES;
  // The UI requests exchanges one at a time to keep each serverless invocation short.
  const results=[];
  for(const id of ids) results.push(await scanOne(id,minProfit));
  const opportunities=results.flatMap(x=>x.opportunities||[]).sort((a,b)=>b.profitUsd-a.profitUsd);
  return res.status(200).json({generatedAt:new Date().toISOString(),capitalUsd:CAPITAL,
    minNetProfitUsd:minProfit,exchanges:results,opportunities,
    note:"Limited live order-book sample. Public fee metadata is an estimate; verify account fees, precision, minimum sizes and fills."});
}
