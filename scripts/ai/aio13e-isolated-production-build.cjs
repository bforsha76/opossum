"use strict";
const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),crypto=require("node:crypto"),cp=require("node:child_process"),net=require("node:net"),assert=require("node:assert/strict");
const root=process.cwd(),sha=b=>crypto.createHash("sha256").update(b).digest("hex"),hash=f=>sha(fs.readFileSync(f));
const read=f=>JSON.parse(fs.readFileSync(f,"utf8"));
const report=(title,data)=>console.log("\n===== "+title+" =====\n"+JSON.stringify(data,null,2));
const requireSafe=(v,msg)=>{if(!v)throw new Error(msg);};
const versions={next:"16.5.3","eslint-config-next":"16.5.3","cross-spawn":"7.1.2",eslint:"9.39.5",react:"19.3.0","react-dom":"19.3.0",typescript:"5.9.3","typescript-eslint":"8.79.0"};
let scratch=null,active=null,stage="preflight",safeCleanup=true;
const allowedDirs=new Set(["src","app","components","lib","types","tests","scripts","database","docs","public"]);


const rootFiles=/^(?:AGENTS\.md|README\.md|package(?:-lock)?\.json|[\w-]+\.d\.ts|(?:middleware|proxy|instrumentation|instrumentation-client)\.(?:ts|js)|\.browserslistrc|\.gitignore|\.eslintignore|components\.json|(?:next|eslint|postcss|tailwind|playwright)\.config\.[a-z]+|tsconfig(?:\.[\w-]+)?\.json)$/i;
const forbidden=/(?:^|\/)(?:\.env[^/]*|\.npmrc|\.git|\.next|node_modules|.*\.(?:pem|pfx|key|p12|dump|backup|sqlite|sqlite3))(?=\/|$)/i;
const safeRel=p=>typeof p==="string"&&p.length>0&&!path.isAbsolute(p)&&!p.includes("\\")&&!p.includes(":")&&!p.split("/").some(s=>s===""||s===".."||s===".")&&!/[\x00-\x1f]/.test(p);
function git(args){return cp.execFileSync("git",["--no-optional-locks","-c","core.fsmonitor=false",...args],{cwd:root,maxBuffer:128*1024*1024,windowsHide:true});}
function pathsFromGit(){return [...new Set(git(["ls-files","-z","--cached","--others","--exclude-standard"]).toString("utf8").split("\0").filter(Boolean))].sort();}
function snapshot(){
 const entries={};
 for(const p of pathsFromGit()){requireSafe(safeRel(p),"Unexpected repository path");const f=path.join(root,p),s=fs.lstatSync(f,{throwIfNoEntry:false});entries[p]=!s?"missing":s.isSymbolicLink()?"link:"+sha(fs.readlinkSync(f)):s.isFile()?hash(f):"other";}
 return {branch:git(["branch","--show-current"]).toString().trim(),head:git(["rev-parse","HEAD"]).toString().trim(),index:sha(git(["diff","--cached","--no-ext-diff","--binary"])),entries};
}
function fileCopyList(entries){
 return Object.entries(entries).filter(([p,h])=>h!=="missing"&&!h.startsWith("link:")&&h!=="other"&&safeRel(p)&&!forbidden.test(p)&&(allowedDirs.has(p.split("/")[0])||rootFiles.test(p))).map(([p])=>p);
}
function copyFiles(entries,dest){
 const files=fileCopyList(entries);
 requireSafe(files.includes("package.json")&&files.includes("package-lock.json")&&files.includes("next.config.ts"),"Required staged configuration missing");
 for(const p of files){
  const from=path.join(root,p),to=path.join(dest,p);
  // Never follow symlink/reparse-point directory components in selected source paths.
  let cursor=root;for(const part of p.split("/")){cursor=path.join(cursor,part);requireSafe(!fs.lstatSync(cursor).isSymbolicLink(),"Unexpected source symlink: "+p);}
  fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(from,to,fs.constants.COPYFILE_EXCL);
  requireSafe(hash(to)===entries[p],"Copy verification failed: "+p);
 }
 const skipped=Object.keys(entries).filter(p=>entries[p]!=="missing"&&!files.includes(p));
 report("STAGED WORKING TREE",{files:files.length,excluded_count:skipped.length,excluded_paths:skipped,note:"No .env files, Git metadata, ignored content, private-key files, or existing .next copied."});
 return files;
}
function robocopyModules(dest){
 requireSafe(process.platform==="win32","This installer is intended for Windows");
 const s=cp.spawnSync("robocopy.exe",[path.join(root,"node_modules"),path.join(dest,"node_modules"),"/E","/XJ","/R:1","/W:1","/NFL","/NDL","/NJH","/NJS","/NP"],{encoding:"utf8",windowsHide:true,timeout:900000,maxBuffer:8*1024*1024});
 requireSafe(!s.error&&s.status>=0&&s.status<=7,"Dependency copy failed (robocopy status "+s.status+"). No npm install attempted.");
 for(const [n,v] of Object.entries(versions))requireSafe(read(path.join(dest,"node_modules",n,"package.json")).version===v,"Copied dependency mismatch: "+n);
 console.log("PASS: Existing reviewed node_modules copied; no npm install or package hooks executed.");
}
// Node-only network guard: no outbound TCP, TLS (via Socket.connect) or UDP.
// Internal Windows named pipes remain permissible for process IPC. This is
// defense in depth, not a complete sandbox for native add-ons or arbitrary OS programs.
const networkGuard=String.raw`"use strict";
const net=require("node:net"),dgram=require("node:dgram"),path=require("node:path");
const connect=net.Socket.prototype.connect;
const slash=String.fromCharCode(92);
function normalize(p){return p.replace(/\\/g,"/").toLowerCase();}
const buildRoot=normalize(path.resolve(__dirname,".next","build"))+"/";
net.Socket.prototype.connect=function(...args){
 let a=args[0];if(Array.isArray(a))a=a[0];
 const p=typeof a==="string"?a:a&&typeof a==="object"?a.path:null;
 if(typeof p==="string"&&[slash+slash+"."+slash+"pipe"+slash,slash+slash+"?"+slash+"pipe"+slash].some(prefix=>p.toLowerCase().startsWith(prefix)))return connect.apply(this,args);
 // Only the inspected Turbopack worker callback: loopback, ephemeral TCP,
 // matching worker command-line port, generated build entry and createIpc stack.
 const port=a&&typeof a==="object"?Number(a.port):NaN;
 const entry=normalize(path.resolve(process.argv[1]||"."));
 const stack=normalize(new Error().stack||"");
 const ipc=process.env.OPSM_AIO13E_BUILD_IPC==="1"&&a&&a.host==="127.0.0.1"&&
   Number.isInteger(port)&&port>=49152&&port<=65535&&process.argv.slice(2).includes(String(port))&&
   entry.startsWith(buildRoot)&&stack.includes("at createipc (")&&stack.includes(buildRoot+"chunks/[root-of-the-server]");
 if(ipc)return connect.apply(this,args);
 if(process.env.OPSM_AIO13E_BUILD_IPC==="1"&&stack.includes("at createipc ("))console.log("Turbopack IPC safeguard denied: "+JSON.stringify({loopback:a?.host==="127.0.0.1",port,port_arg_match:process.argv.slice(2).includes(String(port)),entry_under_build:entry.startsWith(buildRoot),generated_stack:stack.includes(buildRoot+"chunks/[root-of-the-server]")}));
 const e=new Error("OPSM-AIO.13E outbound socket blocked");e.code="OPSM_AIO13E_NETWORK_BLOCKED";throw e;
};
for(const k of ["connect","send"]){dgram.Socket.prototype[k]=function(){const e=new Error("OPSM-AIO.13E outbound UDP blocked");e.code="OPSM_AIO13E_NETWORK_BLOCKED";throw e;};}
`;
function childEnv(guard,production=false){
 const permitted=new Set(["path","systemroot","windir","comspec","pathext","temp","tmp","tmpdir","userprofile","localappdata","appdata","homedrive","homepath","home","processor_architecture","processor_architew6432","number_of_processors","os","systemdrive","programfiles","programfiles(x86)","programdata","username","userdomain","lang","lc_all"]);
 const env=Object.fromEntries(Object.entries(process.env).filter(([k,v])=>permitted.has(k.toLowerCase())&&typeof v==="string"));
 return {...env,NODE_OPTIONS:'--require="'+guard.replace(/\\/g,"/")+'"',NEXT_TELEMETRY_DISABLED:"1",CI:"true",OPSM_AIO13E_BUILD_IPC:production?"1":"0",NODE_ENV:production?"production":"test",APP_URL:"http://127.0.0.1:3018",DATABASE_URL:"postgresql://aio13e_invalid:aio13e_invalid@127.0.0.1:1/opossum_aio13e_blocked"};
}
function verifyBuildCommands(m,cwd){
 const s=m.scripts??{};
 requireSafe(!s.prebuild,"Unexpected prebuild hook; inspect before running");
 requireSafe(typeof s.build==="string"&&/^next build(?: --(?:webpack|turbopack))?$/.test(s.build.trim()),"Unexpected build script; manual review required");
 let post=null;
 if(s.postbuild){
  const mat=/^node\s+(?:\.\/)?(scripts\/[A-Za-z0-9_./-]+\.(?:cjs|mjs|js))$/.exec(s.postbuild.trim());
  requireSafe(mat&&safeRel(mat[1]),"Unexpected postbuild hook; manual review required");
  post=mat[1];const text=fs.readFileSync(path.join(cwd,post),"utf8");
  requireSafe(!/(?:DATABASE_URL|PGPASSWORD|\bnew\s+(?:Pool|Client)\s*\(|node:child_process|process\.env\.(?:OPENAI|RESEND|AWS|VENDOR)|\bfetch\s*\(|run-migrations)/i.test(text),"Postbuild hook has additional side-effect indicators; manual review required");
 }
 return {buildArgs:s.build.trim().split(/\s+/).slice(1),post};
}
function verifyArtifacts(cwd,files){
 const expected=files.filter(p=>/^src\/app\/api\/.+\/route\.(?:ts|js)$/.test(p)).map(p=>"/"+p.replace(/^src\/app\//,"").replace(/\.(?:ts|js)$/,"")).sort();
 requireSafe(expected.includes("/api/ai/orchestration/integrated-execution/route")&&expected.includes("/api/ai/orchestration/activation-readiness/route"),"Expected AI route sources missing");
 const base=path.join(cwd,".next"),standalone=path.join(base,"standalone");
 const manifestPaths=[path.join(base,"server","app-paths-manifest.json"),path.join(standalone,".next","server","app-paths-manifest.json")];
 const compiled=[];
 for(const f of manifestPaths){
  requireSafe(fs.existsSync(f),"Compiled route manifest absent: "+path.relative(cwd,f));
  const routes=read(f),missing=expected.filter(route=>typeof routes[route]!=="string"||!fs.existsSync(path.join(path.dirname(f),routes[route])));
  compiled.push({manifest:path.relative(cwd,f),expected:expected.length,manifest_entries:Object.keys(routes).length,missing});
 }
 report("COMPILED ROUTE VERIFICATION",compiled);
 requireSafe(compiled.every(x=>x.missing.length===0),"One or more source API routes absent in compiled manifest or on disk");
 requireSafe(fs.existsSync(path.join(standalone,"server.js")),"Standalone server entry missing");
 requireSafe(fs.existsSync(path.join(standalone,".next","static"))&&fs.readdirSync(path.join(standalone,".next","static")).length>0,"Standalone static assets absent");
 if(files.some(p=>p.startsWith("public/")))requireSafe(fs.existsSync(path.join(standalone,"public")),"Standalone public assets absent");
 console.log("PASS: Standalone server, static/public assets, and both compiled API route manifests verified.");
 return {expected:expected.length,standalone};
}

function verifyDependencies(cwd){
 const manifest=read(path.join(cwd,"package.json")),lock=read(path.join(cwd,"package-lock.json"));
 requireSafe(hash(path.join(cwd,"package.json"))==="aab0bfa1ddc299646c184065be3332522d086f3ddd6bf4fe1139d844818ab951","Manifest baseline differs");
 requireSafe(hash(path.join(cwd,"package-lock.json"))==="02274a06da15d8187f879324098dc0dbf3a75a7e299b9f4bf773e74a7422d203","Lockfile baseline differs");
 const names=[...new Set([...Object.keys(manifest.dependencies||{}),...Object.keys(manifest.devDependencies||{}),...Object.keys(versions)])].sort();
 for(const name of names){
  requireSafe(/^(?:@[a-z0-9_-]+\/)?[a-z0-9_.-]+$/i.test(name),"Unexpected dependency name");
  const installed=read(path.join(cwd,"node_modules",name,"package.json")).version,locked=lock.packages["node_modules/"+name]?.version;
  requireSafe(installed===locked&&(!versions[name]||installed===versions[name]),"Dependency version differs: "+name);
 }
 console.log("PASS: Manifest and lockfile match accepted dependency checkpoint; "+names.length+" installed direct and reviewed package versions match lock.");
 return manifest;
}
function killOwned(p){
 if(!p||p.exitCode!==null||p.signalCode!==null||!p.pid)return;
 if(process.platform==="win32"){
  const r=cp.spawnSync("taskkill.exe",["/PID",String(p.pid),"/T","/F"],{windowsHide:true,stdio:"ignore",timeout:15000});
  if(r.error)safeCleanup=false;
 }else{try{process.kill(-p.pid,"SIGTERM");}catch{}}
}
async function run(label,args,cwd,env,timeout=300000){
 stage=label;console.log("\n===== "+label+" =====");
 await new Promise((resolve,reject)=>{
  const p=cp.spawn(process.execPath,args,{cwd,env,windowsHide:true,detached:process.platform!=="win32",stdio:["ignore","pipe","pipe"]});active=p;
  let expired=false,spawnError=false,abort;
  p.stdout.on("data",b=>process.stdout.write(b));p.stderr.on("data",b=>process.stdout.write(b));p.once("error",()=>{spawnError=true;});
  const timer=setTimeout(()=>{expired=true;killOwned(p);abort=setTimeout(()=>{safeCleanup=false;reject(Error("Owned process cleanup timed out"));},30000);},timeout);
  p.once("close",code=>{clearTimeout(timer);clearTimeout(abort);active=null;code===0&&!expired&&!spawnError?resolve():reject(Error("Verification process failed: "+label));});
 });
 console.log("PASS: "+label);
}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function choosePort(){
 return new Promise((resolve,reject)=>{const s=net.createServer();s.once("error",reject);s.listen(0,"127.0.0.1",()=>{const n=s.address().port;s.close(e=>e?reject(e):resolve(n));});});
}
async function productionSmoke(standalone,guard){
 stage="compiled standalone default-deny HTTP smoke";
 const port=await choosePort(),origin="http://127.0.0.1:"+port;
 const env={...childEnv(guard,true),OPSM_AIO13E_BUILD_IPC:"0",HOSTNAME:"127.0.0.1",PORT:String(port),
  OPOSSUM_AI_INTEGRATED_EXECUTION:"1",OPOSSUM_AI_ACTIVATION_READINESS:"1",OPOSSUM_TEST_MODE:"aio13d-integrated-fixture"};
 // Deliberate spoofed opt-in flags; no fixture credentials, valid database
 // or external provider keys. Production and normal URL gates still deny.
 // Ordinary db.ts rejects unknown test mode, so don't configure a test mode
 // for the compiled application. The real production gate is exercised.
 delete env.OPOSSUM_TEST_MODE;
 const p=cp.spawn(process.execPath,["server.js"],{cwd:standalone,env,windowsHide:true,detached:process.platform!=="win32",stdio:["ignore","pipe","pipe"]});
 active=p;let closed=false,ready=false,err=false;
 const done=new Promise(r=>p.once("close",()=>{closed=true;active=null;r(0);}));
 p.once("error",()=>{err=true;});
 let log="";const capture=b=>{log=(log+b.toString()).slice(-16000);if(/Ready in|Ready on|started server/i.test(log))ready=true;};
 p.stdout.on("data",capture);p.stderr.on("data",capture);
 try{
  const until=Date.now()+90000;
  while(!ready&&!closed&&!err&&Date.now()<until)await pause(250);
  requireSafe(ready&&!closed&&!err,"Owned standalone server did not become ready");
  for(const [route,body] of [["integrated-execution",JSON.stringify({version:1,action:"meter"})],["activation-readiness",undefined]]){
   const headers={Origin:origin};if(body!==undefined)headers["Content-Type"]="application/json";
   const response=await fetch(origin+"/api/ai/orchestration/"+route,{method:"POST",headers,body,redirect:"manual",signal:AbortSignal.timeout(30000)});
   const r=await response.json();
   requireSafe(response.status===404&&r.version===1&&r.error?.code==="disabled"&&!closed,"Compiled route did not fail closed: "+route);
   requireSafe(response.headers.get("cache-control")==="private, no-store, max-age=0","Compiled route cache guard failed");
  }
  console.log("PASS: Actual standalone production HTTP routes deny execution and readiness even with spoofed opt-in flags.");
 }finally{
  killOwned(p);
  let timer;try{await Promise.race([done,new Promise((_,reject)=>{timer=setTimeout(()=>{safeCleanup=false;reject(Error("Standalone process cleanup not confirmed"));},30000);})]);}finally{clearTimeout(timer);}
 }
}
async function main(){
 requireSafe(process.platform==="win32"&&process.argv.length===3&&process.argv[2]==="--approved-isolated-production-build","Explicit Windows isolated build approval required");
 const original=snapshot();const manifest=verifyDependencies(root);
 try{
  stage="temporary build copy";scratch=fs.mkdtempSync(path.join(os.tmpdir(),"opossum-aio13e-build-"));
  const files=copyFiles(original.entries,scratch);robocopyModules(scratch);verifyDependencies(scratch);
  const guard=path.join(scratch,"aio13e-network-guard.cjs");fs.writeFileSync(guard,networkGuard,{flag:"wx"});
  const buildEnv=childEnv(guard,true);
  await run("Credential-free Node outbound TCP and UDP guard smoke",["-e","const net=require('node:net'),dgram=require('node:dgram');let n=0;try{net.connect({host:'127.0.0.1',port:1})}catch(e){if(e.code==='OPSM_AIO13E_NETWORK_BLOCKED')n++}const s=dgram.createSocket('udp4');try{s.send(Buffer.from('x'),1,'127.0.0.1')}catch(e){if(e.code==='OPSM_AIO13E_NETWORK_BLOCKED')n++}s.close();if(n!==2||process.env.DATABASE_URL!=='postgresql://aio13e_invalid:aio13e_invalid@127.0.0.1:1/opossum_aio13e_blocked')process.exitCode=1;"],scratch,childEnv(guard),30000);
  const build=verifyBuildCommands(manifest,scratch);
  requireSafe(build.post==="scripts/package-standalone.mjs","Packaging hook differs");
  await run("Clean isolated Next.js production build",["node_modules/next/dist/bin/next",...build.buildArgs],scratch,buildEnv,900000);
  await run("Reviewed standalone packaging hook",[build.post],scratch,buildEnv,180000);
  await run("Full TypeScript no-emit check",["node_modules/typescript/bin/tsc","--noEmit","--incremental","false","--pretty","false"],scratch,buildEnv,300000);
  stage="compiled artifacts";const result=verifyArtifacts(scratch,files);
  await productionSmoke(result.standalone,guard);
  stage="repository integrity";requireSafe(JSON.stringify(snapshot())===JSON.stringify(original),"Original source/index/HEAD changed");
  verifyDependencies(root);
  stage="owned scratch cleanup";
  requireSafe(!active&&safeCleanup,"Cannot verify process cleanup");
  fs.rmSync(scratch,{recursive:true,force:false,maxRetries:8,retryDelay:500});requireSafe(!fs.existsSync(scratch),"Build copy still exists");scratch=null;
  console.log("AIO13E_BUILD_PASS "+JSON.stringify({production_build:true,full_typecheck:true,compiled_api_routes:result.expected,standalone_packaged:true,production_default_deny:true,
   source_unchanged:true,build_copy_removed:true,app_cleanup:true,node_network_guard:true,full_os_sandbox:false,dependency_checkpoint_verified:true,
   fresh_registry_audit:false,real_database_credentials:false,live_provider_calls:0,production_activation:false}));
 }finally{
  if(active){killOwned(active);safeCleanup=false;}
  if(scratch&&safeCleanup&&!active){fs.rmSync(scratch,{recursive:true,force:false,maxRetries:8,retryDelay:500});scratch=null;}
  if(scratch)console.log("STOP: Owned temporary build directory preserved for review.");
 }
}
main().catch(()=>{console.log("STOP: "+stage+"; verification failed. Preserve report; do not retry blindly.");process.exitCode=1;});
