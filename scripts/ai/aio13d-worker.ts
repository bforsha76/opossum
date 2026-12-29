import {readFileSync} from "node:fs";
import {workerTick} from "../../src/lib/ai/orchestration/integrated/worker";
import type {WorkerMode} from "../../src/lib/ai/orchestration/integrated/worker";

async function main(){
 const raw=readFileSync(0,"utf8").trim();
 if(raw.length>4096||process.argv.length!==3||process.argv[2]!=="--isolated-fixture-worker")throw Error("invalid");
 const input=JSON.parse(Buffer.from(raw,"base64").toString("utf8")) as Record<string,unknown>;
 if(Object.keys(input).sort().join(",")!=="database,mode,url"||typeof input.database!=="string"||typeof input.url!=="string"||
  !["once","interrupt_after_begin","recover_only"].includes(String(input.mode)))throw Error("invalid");
 // The worker process gets only its restricted connection configuration from
 // harness stdin; no owner, app, provider credentials, or ambient DB URL.
 if(process.env.DATABASE_URL!==undefined||process.env.OPOSSUM_AIO13D_APP_DATABASE_URL!==undefined)throw Error("invalid");
 const result=await workerTick({NODE_ENV:"development",APP_URL:"http://127.0.0.1:3018",OPOSSUM_TEST_MODE:"aio13d-integrated-fixture",
  OPOSSUM_AI_INTEGRATED_EXECUTION:"1",OPOSSUM_AIO13D_DISPOSABLE_DB:input.database,OPOSSUM_AIO13D_WORKER_DATABASE_URL:input.url},input.mode as WorkerMode);
 console.log("AIO13D_WORKER_PASS "+JSON.stringify(result));
}
void main().catch(()=>{console.log("AIO13D_WORKER_STOP");process.exitCode=1;});
