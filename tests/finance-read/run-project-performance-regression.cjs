'use strict';
const SOURCES=["src/app/api/finance/projects/route.ts", "src/app/api/finance/projects/detail/route.ts", "src/lib/authorization/workspaceSelectionEvents.ts", "src/lib/authorization/workspaceClient.ts", "src/lib/finance/liveClient.ts", "src/lib/finance/projectPerformanceEndpoint.ts", "src/lib/finance/endpoint.ts", "src/lib/finance/readContext.ts", "src/lib/finance/readOverview.ts", "src/lib/finance/queries.ts", "src/lib/finance/contracts.ts", "src/lib/finance/readProjectPerformance.ts", "src/lib/finance/projectPerformanceQueries.ts", "src/lib/finance/projectPerformance.ts", "src/lib/finance/projectPerformanceClient.ts"];
const TESTS=["projectPerformance.test.cjs", "readProjectPerformance.test.cjs", "projectPerformanceApi.test.cjs", "projectPerformanceClient.test.cjs"];
const LEGACY=["overview.test.cjs", "authenticated-api.test.cjs", "live-client.test.cjs"];
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..');
const ok=(v,m)=>{if(!v)throw Error(m)};
function env(extra={}){const e={};for(const [k,v] of Object.entries(process.env))if(/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|SYSTEMDRIVE|COMSPEC|TEMP|TMP|TMPDIR|USERPROFILE|HOME|HOMEDRIVE|HOMEPATH|LOCALAPPDATA|APPDATA|PROGRAMFILES(?:\(X86\))?|PROGRAMDATA|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|OS|USERNAME)$/i.test(k))e[k]=v;return {...e,...extra}}
function run(cwd,args,extra={}){const r=spawnSync(process.execPath,args,{cwd,env:env(extra),encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024,timeout:180000});process.stdout.write(r.stdout||'');process.stderr.write(r.stderr||'');ok(!r.error&&r.status===0,'regression subprocess failed');return r.stdout||''}
function count(log,n){const c=k=>Number(log.match(new RegExp('^# '+k+' (\\d+)$','m'))?.[1]??-1);ok(c('tests')===n&&c('pass')===n&&c('fail')===0&&c('skipped')===0&&c('cancelled')===0,'expected '+n+' passing tests')}
function copy(from,to){fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(from,to,fs.constants.COPYFILE_EXCL)}
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'OPSM-FIN4-REGRESSION-'));
try{
 for(const n of SOURCES)copy(path.join(root,n),path.join(temp,n));
 for(const n of [...LEGACY,...TESTS])copy(path.join(__dirname,n),path.join(temp,'tests',n));
 const dist=path.join(temp,'dist'),lib=path.join(dist,'lib','finance');
 run(temp,[path.join(root,'node_modules','typescript','lib','tsc.js'),'--strict','--target','ES2022','--module','CommonJS','--lib','ES2022,DOM','--skipLibCheck','--pretty','false','--rootDir',path.join(temp,'src'),'--outDir',dist,...SOURCES.filter(n=>n.startsWith('src/lib/')&&n.endsWith('.ts')).map(n=>path.join(temp,n))]);
 for(const [names,n,extra] of [[LEGACY,227,{}],[['projectPerformance.test.cjs'],72,{FIN4B_COMPILED:path.join(lib,'projectPerformance.js')}],[['readProjectPerformance.test.cjs'],61,{FIN4C_DIST:lib}],[['projectPerformanceApi.test.cjs'],86,{FIN4D_DIST:lib,FIN4D_SOURCE:path.join(temp,'src')}],[['projectPerformanceClient.test.cjs'],40,{FIN4F_DIST:lib}]])count(run(temp,['--test','--test-reporter=tap',...names.map(x=>path.join(temp,'tests',x))],extra),n);
 console.log('PASS_FIN4_PROJECT_REGRESSION_486');
}catch(e){console.error('STOP: '+e.message);process.exitCode=1}finally{fs.rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:300})}
