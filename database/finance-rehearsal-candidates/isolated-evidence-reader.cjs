"use strict";
// FIN.2D.4: read-only source evidence adapter for a future disposable FIN.2E snapshot.
// No connection creation, writes, authentication, runtime integration or activation.
// Use only with an exclusively owned client in an already established READ ONLY
// REPEATABLE READ/SERIALIZABLE transaction. No primary database is accepted.
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const ok=(v,m)=>{if(!v)throw new Error(m)};
const targetPattern=/^opossum_fin_rehearsal_[0-9a-f]{12}$/;
const Q=Object.freeze({
 identity:`SELECT current_database() AS database, pg_catalog.host(pg_catalog.inet_server_addr()) AS host,
 pg_catalog.inet_server_port() AS port,current_user AS role,r.rolsuper AS superuser,r.rolbypassrls AS bypass_rls,
 pg_catalog.current_setting('transaction_read_only') AS read_only,
 pg_catalog.current_setting('transaction_isolation') AS isolation, pg_catalog.pg_backend_pid() AS backend_pid,
 pg_catalog.to_char(pg_catalog.transaction_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS transaction_start
 FROM pg_catalog.pg_roles r WHERE r.rolname=current_user`,
 registry:`SELECT workspace_id,request_id,operation_type,operation_id FROM public.inventory_request_registry WHERE workspace_id=$1::uuid AND request_id=$2::uuid LIMIT 2`,
 movement:`SELECT workspace_id,id,request_id,balance_id,item_id,unit_id,location_id,kind,quantity_before::text,quantity_after::text,quantity_change::text,
 purchase_unit_cost::text,purchase_currency_code,actor_user_id,
 pg_catalog.to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
 pg_catalog.to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_exact
 FROM public.inventory_stock_movements WHERE workspace_id=$1::uuid AND id=$2::uuid LIMIT 2`,
 balance:`SELECT workspace_id,id,item_id,unit_id,location_id,lot_id FROM public.inventory_stock_balances WHERE workspace_id=$1::uuid AND id=$2::uuid LIMIT 2`,
 transfer:`SELECT workspace_id,id,request_id,item_id,unit_id,lot_id,source_location_id,destination_location_id,quantity::text,outgoing_movement_id,incoming_movement_id,actor_user_id,
 pg_catalog.to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
 pg_catalog.to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_exact
 FROM public.inventory_stock_transfers WHERE workspace_id=$1::uuid AND id=$2::uuid LIMIT 2`,
 issues:`SELECT workspace_id,id,reservation_id,movement_id,quantity::text FROM public.project_material_issues WHERE workspace_id=$1::uuid AND movement_id=$2::uuid ORDER BY id LIMIT 2`,
 issue:`SELECT workspace_id,id,reservation_id,movement_id,quantity::text FROM public.project_material_issues WHERE workspace_id=$1::uuid AND id=$2::uuid LIMIT 2`,
 returns:`SELECT workspace_id,id,issue_id,movement_id,quantity::text,restock_reservation_id FROM public.project_material_returns WHERE workspace_id=$1::uuid AND movement_id=$2::uuid ORDER BY id LIMIT 2`,
 receipts:`SELECT workspace_id,id,order_id,item_id,location_id,movement_id,quantity::text,received_by,project_reservation_id FROM public.purchase_order_receipts WHERE workspace_id=$1::uuid AND movement_id=$2::uuid ORDER BY id LIMIT 2`,
 registrations:`SELECT workspace_id,id,opening_movement_id FROM public.inventory_item_registrations WHERE workspace_id=$1::uuid AND opening_movement_id=$2::uuid ORDER BY id LIMIT 2`,
 transferLinks:`SELECT workspace_id,id,outgoing_movement_id,incoming_movement_id FROM public.inventory_stock_transfers WHERE workspace_id=$1::uuid AND (outgoing_movement_id=$2::uuid OR incoming_movement_id=$2::uuid) ORDER BY id LIMIT 2`,
 reversalLinks:`SELECT workspace_id,id,reversal_movement_id,reversal_outgoing_movement_id,reversal_incoming_movement_id FROM public.inventory_stock_reversals WHERE workspace_id=$1::uuid AND (reversal_movement_id=$2::uuid OR reversal_outgoing_movement_id=$2::uuid OR reversal_incoming_movement_id=$2::uuid) ORDER BY id LIMIT 2`,
 // Reservation location and quantity are source facts; do not include mutable issued/released state.
 reservation:`SELECT workspace_id,id,project_id,item_id,location_id,quantity::text FROM public.project_material_reservations WHERE workspace_id=$1::uuid AND id=$2::uuid LIMIT 2`,
 order:`SELECT workspace_id,id,project_id,status FROM public.purchase_orders WHERE workspace_id=$1::uuid AND id=$2::uuid LIMIT 2`,
 line:`SELECT workspace_id,order_id,item_id,unit_id,ordered_quantity::text,received_quantity::text,unit_cost::text FROM public.purchase_order_lines WHERE workspace_id=$1::uuid AND order_id=$2::uuid AND item_id=$3::uuid LIMIT 2`
});
async function identity(client,expected){
 ok(targetPattern.test(expected||""),"explicit disposable Finance rehearsal database required");
 ok(client&&typeof client.query==="function","existing isolated transaction client required");
 const r=await client.query(Q.identity,[]);
 ok(r?.rows?.length===1,"unexpected database identity result");
 const x=r.rows[0];ok(x.database===expected&&x.host==="127.0.0.1"&&Number(x.port)===5432,"disposable database identity mismatch");
 ok(x.superuser===false&&x.bypass_rls===false,"privileged role not permitted");
 ok(x.read_only==="on"&&["repeatable read","serializable"].includes(x.isolation),"READ ONLY repeatable snapshot required");
 ok(Number.isSafeInteger(x.backend_pid)&&typeof x.transaction_start==="string"&&x.transaction_start.length===27,"transaction identity unavailable");
 return {database:x.database,host:x.host,port:Number(x.port),role:x.role,readOnly:x.read_only,isolation:x.isolation,backendPid:x.backend_pid,transactionStart:x.transaction_start};
}
async function readOperation({client,expectedDatabase,workspaceId:w,requestId}){
 ok(uuid(w)&&uuid(requestId),"canonical workspace/request UUID required");
 const before=await identity(client,expectedDatabase);
 async function rows(k,...args){
  ok(Object.hasOwn(Q,k)&&k!=="identity"&&args.every(uuid),"invalid evidence query arguments");
  const r=await client.query(Q[k],[w,...args]);
  ok(Array.isArray(r?.rows)&&r.rows.length<=1,"ambiguous or missing bounded result: "+k);
  for(const row of r.rows)ok(row.workspace_id===w,"cross-workspace result: "+k);
  return structuredClone(r.rows);
 }
 async function one(k,...a){const r=await rows(k,...a);ok(r.length===1,"missing source: "+k);return r[0]}
 async function byId(k,id){const r=await one(k,id);ok(r.id===id,"source ID mismatch: "+k);return r}
 async function movement(id){const m=await byId("movement",id);return {movement:m,balance:await byId("balance",m.balance_id)}}
 async function links(m,parentTransferId){
  const found=[];for(const k of ["issues","returns","receipts","registrations","transferLinks","reversalLinks"])found.push(await rows(k,m.id));
  const [issues,returns,receipts,registrations,transfers,reversals]=found;
  // A direct stock receipt/issue must not silently be an internal transfer or reversal leg.
  ok(reversals.length===0,"reversal movement not supported");
  ok(parentTransferId===null?transfers.length===0:transfers.length===1&&transfers[0].id===parentTransferId,"transfer parent mismatch");
  ok(issues.length+returns.length+receipts.length+registrations.length<=1,"ambiguous source association");
  ok(registrations.length===0,"registration opening unsupported");
  const out={issues:[],returns:[],receipts:[],registrations};
  if(issues.length){const i=issues[0];ok(i.movement_id===m.id,"issue link mismatch");out.issues.push({issue:i,reservation:await byId("reservation",i.reservation_id)})}
  if(returns.length){const t=returns[0],i=await byId("issue",t.issue_id),a=await movement(i.movement_id);ok(t.movement_id===m.id,"return link mismatch");
   out.returns.push({return:t,originalIssue:i,originalReservation:await byId("reservation",i.reservation_id),originalMovement:a.movement,originalBalance:a.balance,restockReservation:t.restock_reservation_id===null?null:await byId("reservation",t.restock_reservation_id)});
  }
  if(receipts.length){const r=receipts[0];ok(r.movement_id===m.id,"receipt link mismatch");
   out.receipts.push({receipt:r,order:await byId("order",r.order_id),line:await one("line",r.order_id,r.item_id),reservation:r.project_reservation_id===null?null:await byId("reservation",r.project_reservation_id)});
  }
  return out;
 }
 const registry=await one("registry",requestId);ok(registry.request_id===requestId,"registry request mismatch");
 let result;
 if(registry.operation_type==="stock_movement"){
  const a=await movement(registry.operation_id);result={registry,...a,links:await links(a.movement,null)};
 }else if(registry.operation_type==="stock_transfer"){
  const transfer=await byId("transfer",registry.operation_id),a=await movement(transfer.outgoing_movement_id),b=await movement(transfer.incoming_movement_id);
  result={registry,...a,transfer,incomingMovement:b.movement,destinationBalance:b.balance,links:await links(a.movement,transfer.id),incomingLinks:await links(b.movement,transfer.id)};
 }else throw new Error("unsupported registry type; activation blocked");
 const after=await identity(client,expectedDatabase);
 ok(JSON.stringify(after)===JSON.stringify(before),"transaction identity changed");
 return {state:"isolated-evidence-only",scope:before,source:result};
}
module.exports=Object.freeze({readOperation,queries:Q});
// No runtime write method. Caller is responsible for opening/rolling back snapshot.
