export type Row={itemId:string;name:string;unit:string;issued:string;returned:string;scrap:string;used:string;hint:string|null;receiptCents?:string};
export type TimeReport={reviewedHours:string;knownCost:string;unpricedHours:string;openPunches:number;unreviewedPunches:number};
export function timeDefaults(t?:TimeReport){
 const usable=t&&!t.openPunches&&!t.unreviewedPunches&&Number(t.reviewedHours)>0;
 return {hours:usable?t.reviewedHours:"",labor:usable&&Number(t.unpricedHours)===0?t.knownCost:""};
}
export function laborChanged(t:TimeReport|undefined,a:Actual){
 const v=timeDefaults(t);
 return !!v.hours&&(v.hours!==a.hours||!v.labor||v.labor!==a.labor);
}
export type Review={award?:string;changes?:{num:number;scope:string;price:string;state:string;hours:string;cost:string}[];restore?:{value:string;revision:string;estimate:string}|null;time?:TimeReport;name:string;ref:string;projectId:string;contract:string;budget:string;original:string;hours:number;rows:Row[];blocks:string[];version:string};
export type Actual={laborReason?:string;hours:string;labor:string;other:string;overhead:string;rates:Record<string,string>;notes:string};
function scaled(s:string,places:number){
 if(typeof s!=="string"||!/^\d{1,10}(\.\d{1,6})?$/.test(s))throw Error("Enter nonnegative numbers in all cost and hour fields.");
 const [a,b=""]=s.split(".");
 if(b.slice(places).match(/[1-9]/))throw Error("Use cents for costs and up to six decimals for unit rates.");
 return BigInt(a+b.slice(0,places).padEnd(places,"0"));
}

export type IssuePrice={item:string;net:string;rate:string|null};
export function receiptRate(row:Pick<Row,"itemId"|"issued"|"returned">,issues:IssuePrice[]){
 const net=scaled(row.issued,6)-scaled(row.returned,6);
 let covered=BigInt(0),sum=BigInt(0);
 for(const i of issues){
  if(i.item!==row.itemId)continue;
  const qty=scaled(i.net,6);
  if(!qty)continue;
  if(i.rate==null)return {hint:null};
  covered+=qty;sum+=qty*scaled(i.rate,2);
 }
 if(!net||covered!==net)return {hint:null};
 const rate=((sum*BigInt(10000)+net/BigInt(2))/net).toString().padStart(7,"0");
 const hint=rate.slice(0,-6)+"."+rate.slice(-6,-4)+rate.slice(-4).replace(/0+$/,"");
 return {hint,receiptCents:((sum+BigInt(500000))/BigInt(1000000)).toString()};
}
export function atReceipt(row:Row,rate:string){
 try{return row.receiptCents!=null&&row.hint!=null&&scaled(rate,6)===scaled(row.hint,6)}catch{return false}
}
export function initialRates(rows:Row[]):Record<string,string>{
 return Object.fromEntries(rows.filter(r=>r.hint!=null&&r.receiptCents!=null).map(r=>[r.itemId,String(r.hint)]));
}

export function totals(d:Review,a:Actual){
 const hours=scaled(a.hours,6);
 const labor=scaled(a.labor,2),other=scaled(a.other,2),overhead=scaled(a.overhead,2);
 if(hours===BigInt(0))throw Error("Confirm actual labor hours above zero.");
 let materials=BigInt(0);
 for(const row of d.rows){
  const net=scaled(row.issued,6)-scaled(row.returned,6);
  if(net<BigInt(0)||net!==scaled(row.used,6)+scaled(row.scrap,6))throw Error("Check material reconciliation.");
  if(net>BigInt(0))materials+=atReceipt(row,a.rates[row.itemId])?BigInt(row.receiptCents!):(net*scaled(a.rates[row.itemId],6)+BigInt("5000000000"))/BigInt("10000000000");
 }
 const total=materials+labor+other+overhead,contract=scaled(d.contract,2),profit=contract-total;
 if(total>BigInt("99999999999999"))throw Error("Cost exceeds supported range.");
 const dollars=(v:bigint)=>Number(v)/100;
 return {materials:dollars(materials),total:dollars(total),profit:dollars(profit),
  margin:contract>BigInt(0)?Number((Number(profit)*100/Number(contract)).toFixed(2)):null,
  hourDelta:Number((Number(a.hours)-d.hours).toFixed(4)),costDelta:dollars(total-scaled(d.budget,2))};
}

// OPOSSUM production closeout 066

// OPOSSUM receipt rates v1

// OPOSSUM reviewed time closeout v1

// OPOSSUM verified award reconciliation v1

// OPOSSUM customer change orders 068
