import {notifyWorkspaceSelection} from "./workspaceSelectionEvents";

type Workspace = {id:string; name:string; role:string};
export type WorkspaceInfo = {
  userId:string; workspaces:Workspace[]; current:Workspace|null;
  members:{displayName:string;role:string;status:string}[];
  selectionBound:boolean;
};

type Coordinator = <T>(work:()=>Promise<T>, signal?:AbortSignal)=>Promise<T>;
const lockName="opossum-workspace-selection-v1";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
let localQueue:Promise<void>=Promise.resolve();

function browserLocks():LockManager|undefined {
  return typeof navigator==="undefined"?undefined:navigator.locks;
}
async function coordinate<T>(work:()=>Promise<T>,signal?:AbortSignal):Promise<T> {
  const guarded=()=>{signal?.throwIfAborted();return work();};
  const locks=browserLocks();
  if(locks)return await (signal?locks.request(lockName,{signal},guarded):locks.request(lockName,guarded));
  const result=localQueue.then(guarded);
  localQueue=result.then(()=>{},()=>{});
  return result;
}

// Every application-initiated selection shares the same browser lock. Without
// cross-tab coordination, only an unambiguous single workspace is auto-bound.
export function createWorkspaceClient(
  send:typeof fetch,
  run:Coordinator,
  canAutoBindMultiple:()=>boolean
){
  async function read(signal?:AbortSignal):Promise<WorkspaceInfo|null>{
    const response=await send("/api/workspaces",{cache:"no-store",credentials:"same-origin",redirect:"error",signal});
    if(response.status===401)return null;
    const data=await response.json();
    if(!response.ok||!data||!uuid.test(data.userId??"")||!Array.isArray(data.workspaces)||
      !Array.isArray(data.members)||typeof data.selectionBound!=="boolean"||
      !data.workspaces.every((w:Workspace)=>w&&uuid.test(w.id??""))||
      (data.current!==null&&(!data.current||!data.workspaces.some((w:Workspace)=>w.id===data.current.id)))||
      (data.selectionBound&&data.current===null))throw Error(data?.error||"Workspace unavailable.");
    return data as WorkspaceInfo;
  }
  async function post(body:object,signal?:AbortSignal){
    const response=await send("/api/workspaces",{method:"POST",headers:{"Content-Type":"application/json"},
      credentials:"same-origin",redirect:"error",cache:"no-store",body:JSON.stringify(body),signal});
    const data=await response.json();
    if(!response.ok)throw Error(data?.error||"Workspace operation failed.");
    return data;
  }
  async function readWorkspaceInfo(signal?:AbortSignal):Promise<WorkspaceInfo|null>{
    return run(async()=>{
      const info=await read(signal);
      if(!info?.current||info.selectionBound)return info;
      if(info.workspaces.length!==1&&!canAutoBindMultiple())return info;
      signal?.throwIfAborted();
      const id=info.current.id;
      const result=await post({action:"bindCurrent",userId:info.userId,workspaceId:id},signal);
      if(result?.workspaceId!==id)throw Error("Workspace binding response did not match.");
      // Confirm the server actually received the session-bound cookie. Never
      // treat POST success alone or the local preference as authorization.
      const confirmed=await read(signal);
      if(!confirmed||confirmed.userId!==info.userId||confirmed.current?.id!==id||!confirmed.selectionBound)
        throw Error("Workspace binding could not be confirmed. Refresh and try again.");
      return confirmed;
    },signal);
  }
  function action(body:object){
    const kind=(body as {action?:unknown}).action;
    if(kind!=="select"&&kind!=="create")return run(()=>post(body));
    return run(async()=>{
      notifyWorkspaceSelection("changing");
      try{return await post(body);}
      finally{notifyWorkspaceSelection("changed");}
    });
  }
  return {readWorkspaceInfo,action};
}

const browserClient=createWorkspaceClient((...args)=>fetch(...args),coordinate,()=>!!browserLocks());
export const readWorkspaceInfo=browserClient.readWorkspaceInfo;
export const workspaceAction=browserClient.action;
