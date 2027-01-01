import {decodeFoundation,decodeMetric,decodeSnapshot,FinanceReadError,uuid,type Overview,type Unavailable} from './contracts';
import {SNAPSHOT_SQL,PROJECT_SQL,PO_SQL,FOUNDATION_SQL} from './queries';

import type { AuthorizedFinanceScope } from "./readContext";
export interface FinanceReadClient {
  query(sql:string,values:unknown[]):Promise<{rows:unknown[]}>;
}
async function single(client:FinanceReadClient,sql:string,values:unknown[]):Promise<unknown> {
  let result: {rows:unknown[]};
  try { result=await client.query(sql,values); }
  catch { throw new FinanceReadError('SOURCE_UNAVAILABLE'); }
  if(!result||!Array.isArray(result.rows)||result.rows.length!==1) throw new FinanceReadError('INVALID_SOURCE_RESULT');
  return result.rows[0];
}
const unavailable:readonly Unavailable[] = [
  {metric:'cashPosition',reason:'NO_AUTHORIZED_SOURCE'},
  {metric:'accountsReceivable',reason:'NO_AUTHORIZED_SOURCE'},
  {metric:'accountsPayable',reason:'NO_AUTHORIZED_SOURCE'},
  {metric:'recognizedRevenue',reason:'NO_AUTHORIZED_SOURCE'},
  {metric:'verifiedBudgets',reason:'NO_AUTHORIZED_SOURCE'},
  {metric:'financialStatements',reason:'NO_AUTHORIZED_SOURCE'},
  {metric:'inventoryValuation',reason:'FINANCE_INACTIVE'},
  {metric:'financialActualCost',reason:'FINANCE_INACTIVE'},
  {metric:'allocatedPurchaseCost',reason:'FINANCE_INACTIVE'},
  {metric:'estimatedProjectProfitability',reason:'NOT_IMPLEMENTED'},
  {metric:'legacyMaterialCost',reason:'NOT_IMPLEMENTED'},
  {metric:'reviewedLaborCost',reason:'NOT_IMPLEMENTED'},
  {metric:'receivedPurchaseValue',reason:'NOT_IMPLEMENTED'}
];
export async function readOverview(client:FinanceReadClient,scope:AuthorizedFinanceScope):Promise<Overview> {
  if(!scope||!uuid(scope.workspaceId)||(scope.role!=='owner'&&scope.role!=='admin')) throw new FinanceReadError('READ_CONTEXT_REQUIRED');
  const workspaceId=scope.workspaceId.toLowerCase();
  const asOf=decodeSnapshot(await single(client,SNAPSHOT_SQL,[]));
  const foundation=decodeFoundation(await single(client,FOUNDATION_SQL,[]));
  const activeProjectValue=decodeMetric('active_project_recorded_value',await single(client,PROJECT_SQL,[workspaceId]));
  const openPurchaseCommitment=decodeMetric('ordered_po_remaining_at_line_price',await single(client,PO_SQL,[workspaceId]));
  return {contractVersion:'1',workspaceId,asOf,mode:'operational_read_only',currency:'USD',foundation,
    metrics:{activeProjectValue,openPurchaseCommitment},unavailable:unavailable.map(x=>({...x}))};
}
