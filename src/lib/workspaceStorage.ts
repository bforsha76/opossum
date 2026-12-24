// Browser-only bench inventory and custom profiles are not shared stock.
// Old unscoped keys are intentionally not read, imported, overwritten or deleted.
export function workspaceStorageKey(base:string, workspaceId:string, userId:string):string {
  return base + "." + workspaceId + "." + userId;
}
