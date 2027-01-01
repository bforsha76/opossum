"use strict";
// Offline Finance regression runner; uses existing TypeScript only.
// Optional embedded SQL fixtures can be run separately when PGlite is already present.
const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),{spawnSync}=require("node:child_process");
const root=path.resolve(__dirname,"../.."),out=fs.mkdtempSync(path.join(os.tmpdir(),"opsm-finance-read-"));
function run(args,cwd){const r=spawnSync(process.execPath,args,{cwd,encoding:"utf8",stdio:["ignore","pipe","pipe"],maxBuffer:16*1024*1024,windowsHide:true,env:{...process.env,NODE_OPTIONS:"",NODE_PATH:""}});if(r.error)throw r.error;return r}
try{
 const tsc=path.join(root,"node_modules/typescript/bin/tsc");
 const src=["contracts.ts","queries.ts","readOverview.ts","readContext.ts","endpoint.ts","liveClient.ts"].map(n=>path.join(root,"src/lib/finance",n));
 src.push(...["workspaceClient.ts","workspaceSelectionEvents.ts"].map(n=>path.join(root,"src/lib/authorization",n)));
 const c=run([tsc,"--strict","--target","ES2020","--module","commonjs","--lib","ES2020,DOM","--skipLibCheck","--rootDir",path.join(root,"src"),"--outDir",path.join(out,"dist"),...src],out);
 if(c.status!==0){process.stderr.write(c.stdout+c.stderr);throw Error("Finance TS compile failed")}
 fs.mkdirSync(path.join(out,"tests"));
 const names=["overview.test.cjs","authenticated-api.test.cjs","live-client.test.cjs"];
 for(const n of names)fs.copyFileSync(path.join(__dirname,n),path.join(out,"tests",n));
 const t=run(["--test","--test-reporter=tap",...names.map(n=>path.join(out,"tests",n))],out);
 process.stdout.write(t.stdout??"");process.stderr.write(t.stderr??"");
 if(t.status!==0||!/^# tests 227\s*$/m.test(t.stdout)||!/^# pass 227\s*$/m.test(t.stdout)||!/^# fail 0\s*$/m.test(t.stdout)||!/^# skipped 0\s*$/m.test(t.stdout))throw Error("Finance regression failed");
 console.log("PASS: 227/227 Finance read-service, authorization and live-client tests.");
}catch(e){console.error(e.message);process.exitCode=1}
finally{fs.rmSync(out,{recursive:true,force:true,maxRetries:4,retryDelay:250})}
