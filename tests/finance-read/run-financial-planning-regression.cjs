'use strict';
const endpoint='src/lib/finance/financialPlanningEndpoint.ts',route='src/app/api/finance/planning/route.ts',context='src/lib/finance/readContext.ts',service='src/lib/finance/financialPlanningService.ts',name='src/lib/finance/financialPlanning.ts',deps=['src/lib/finance/projectPerformance.ts','src/lib/finance/projectPerformanceClient.ts'],legacy=['overview.test.cjs','authenticated-api.test.cjs','live-client.test.cjs'],runner='tests/finance-read/run-project-performance-regression.cjs';
const SOURCES=["src/app/api/finance/projects/route.ts", "src/app/api/finance/projects/detail/route.ts", "src/lib/authorization/workspaceSelectionEvents.ts", "src/lib/authorization/workspaceClient.ts", "src/lib/finance/liveClient.ts", "src/lib/finance/projectPerformanceEndpoint.ts", "src/lib/finance/endpoint.ts", "src/lib/finance/readContext.ts", "src/lib/finance/readOverview.ts", "src/lib/finance/queries.ts", "src/lib/finance/contracts.ts", "src/lib/finance/readProjectPerformance.ts", "src/lib/finance/projectPerformanceQueries.ts", "src/lib/finance/projectPerformance.ts", "src/lib/finance/projectPerformanceClient.ts"],TESTS=["projectPerformance.test.cjs", "readProjectPerformance.test.cjs", "projectPerformanceApi.test.cjs", "projectPerformanceClient.test.cjs"];
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),os=require('node:os'),net=require('node:net'),{createRequire}=require('node:module'),{execFileSync,spawnSync,spawn}=require('node:child_process');
const ok=(x,m)=>{if(!x)throw Error(m)},sha=b=>crypto.createHash('sha256').update(b).digest('hex'),norm=b=>Buffer.from(b.toString('utf8').replace(/\r\n/g,'\n')),split=b=>b.toString('utf8').split('\0').filter(Boolean);
function env(extra={}){const e={};for(const [k,v] of Object.entries(process.env))if(/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|SYSTEMDRIVE|COMSPEC|TEMP|TMP|TMPDIR|USERPROFILE|HOME|HOMEDRIVE|HOMEPATH|LOCALAPPDATA|APPDATA|PROGRAMFILES(?:\(X86\))?|PROGRAMDATA|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|OS|USERNAME)$/i.test(k))e[k]=v;return {...e,...extra}}
function run(cwd,file,bin,args,extra={},timeout=180000){const r=spawnSync(bin,args,{cwd,env:env(extra),encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024,timeout});fs.writeFileSync(file,(r.stdout||'')+(r.stderr||''),{flag:'wx'});process.stdout.write(r.stdout||'');process.stderr.write(r.stderr||'');ok(!r.error&&r.status===0,path.basename(file)+' failed; inspect local log');return r.stdout||''}
function count(log,n){for(const [k,v] of Object.entries({tests:n,pass:n,fail:0,skipped:0,cancelled:0,todo:0}))ok(Number(log.match(new RegExp('^# '+k+' (\\d+)$','m'))?.[1]??-1)===v,'new test count mismatch '+k)}

const root=path.resolve(__dirname,'../..'),client='src/lib/finance/financialPlanningClient.ts',testNames=['financialPlanning.test.cjs','financialPlanningService.test.cjs','financialPlanningApi.test.cjs','financialPlanningClient.test.cjs'];
let temp;
try {
 ok(Number(process.versions.node.split('.')[0])>=24,'Node 24+ required');
 temp=fs.mkdtempSync(path.join(os.tmpdir(),'OPSM-FIN5-REGRESSION-'));
 const dir=path.join(temp,'candidate');fs.mkdirSync(dir);
 const copy=(src,dest)=>{fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(src,dest,fs.constants.COPYFILE_EXCL)};
 const src=[name,service,endpoint,client,...SOURCES.filter(n=>n.startsWith('src/lib/'))];
 for(const n of new Set([...src,...SOURCES,route,'src/app/finance/page.tsx','src/components/finance/FinancialPlanningPanel.tsx']))copy(path.join(root,n),path.join(dir,n));
 for(const n of [...legacy,...TESTS,...testNames])copy(path.join(__dirname,n),path.join(dir,'tests',n));
 const dist=path.join(dir,'dist'),lib=path.join(dist,'lib','finance');
 const report={};const out=temp;
 run(dir,path.join(out,'compile.log'),process.execPath,[path.join(root,'node_modules','typescript','lib','tsc.js'),'--strict','--target','ES2022','--module','CommonJS','--lib','ES2022,DOM','--skipLibCheck','--pretty','false','--rootDir',path.join(dir,'src'),'--outDir',dist,...src.map(n=>path.join(dir,n))]);
 report.strictTypeScript=true;
 const groups=[
 ['finance3',227,legacy,{}],
 ['projectContracts',72,['projectPerformance.test.cjs'],{FIN4B_COMPILED:path.join(lib,'projectPerformance.js')}],
 ['projectServices',61,['readProjectPerformance.test.cjs'],{FIN4C_DIST:lib}],
 ['projectApi',86,['projectPerformanceApi.test.cjs'],{FIN4D_DIST:lib,FIN4D_SOURCE:path.join(dir,'src')}],
 ['projectClient',40,['projectPerformanceClient.test.cjs'],{FIN4F_DIST:lib}],
 ['planningContracts',92,['financialPlanning.test.cjs'],{}],
 ['planningServices',59,['financialPlanningService.test.cjs'],{}],
 ['planningApi',107,['financialPlanningApi.test.cjs'],{}],
 ['planningClient',52,['financialPlanningClient.test.cjs'],{}]
 ];
 report.tests={total:0,passed:0,failed:0};
 for(const [group,n,files,extra] of groups){count(run(dir,path.join(out,group+'-regression.log'),process.execPath,['--test','--test-reporter=tap',...files.map(x=>path.join(dir,'tests',x))],extra),n);report.tests[group]=n;report.tests.total+=n;report.tests.passed+=n}
 ok(report.tests.total===796&&report.tests.passed===796,'combined count mismatch');console.log('PASS: 796/796 consolidated Finance offline tests from freshly compiled candidate.');

 console.log('PASS_FIN5_PLANNING_REGRESSION_796');
}catch(e){console.error('STOP: '+e.message);process.exitCode=1}
finally{if(temp)try{fs.rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:400})}catch{console.error('STOP: temporary regression directory needs cleanup: '+temp);process.exitCode=1}}
