import "server-only";
import {AiContextError,parseAiContextIdentity} from "../context/contracts";
import type {AiContextResult} from "../context/contracts";
import type {AiContextClient,AiContextPool} from "../context/postgres";
import {retrieveAiContext} from "../context/retrieval";
import {resolveCommandCenterScope} from "./scope";
import type {CommandCenterRequest} from "./contracts";

export type BoundSession=Readonly<{id:string;userId:string;user:Readonly<{id:string}>}>;
export type CommandCenterDependencies=Readonly<{
 pool:AiContextPool;
 getSessionCookie:()=>Promise<string|null>;
 validateSession:(token:string)=>Promise<BoundSession|null>;
 selectedWorkspace:(userId:string,sessionId:string,client:AiContextClient)=>Promise<string|null>;
 searchIndustry:(query:string,limit:number)=>readonly unknown[]|Promise<readonly unknown[]>;
}>;
/** Existing session cookie -> validated server identity -> selected workspace -> AIO.4
 * read transaction and independent scope resolver. No provider or durable AI writes. */
export async function retrieveCommandCenterContext(command:CommandCenterRequest,deps:CommandCenterDependencies):Promise<AiContextResult>{
 const token=await deps.getSessionCookie();
 if(!token)throw new AiContextError("unauthenticated");
 const session=await deps.validateSession(token);
 if(!session||session.userId!==session.user.id)throw new AiContextError("unauthenticated");
 const identity=parseAiContextIdentity({sessionId:session.id,userId:session.user.id});
 return retrieveAiContext(command.context,{
  pool:deps.pool,identity,
  selectedWorkspace:client=>deps.selectedWorkspace(identity.userId,identity.sessionId,client),
  resolveAuthorizedScope:(access,request,client)=>resolveCommandCenterScope(access,request,client,command.selection),
  searchIndustry:deps.searchIndustry
 });
}
