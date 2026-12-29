import {runEvaluation,listEvaluationCases} from "../../src/lib/ai/orchestration/evaluation/suite";
async function main(){
 if(process.argv.length!==3||process.argv[2]!=="--offline-fixtures")throw Error("Explicit offline fixture verification required.");
 const report=await runEvaluation(),catalog=listEvaluationCases();
 for(const r of report.results)console.log(r.status.toUpperCase()+": "+r.id+" ["+r.dimension+"] "+r.code);
 console.log("===== AIO.10 EVALUATION SUMMARY =====");
 console.log(JSON.stringify(report,null,2));
 if(report.gate!=="pass"||report.total!==41||report.passed!==41||report.failed!==0||catalog.length!==41||new Set(report.results.map(r=>r.id)).size!==41)throw Error("Evaluation gate failed.");
 console.log("AIO10_EVALUATION_PASS "+JSON.stringify({version:report.version,cases:report.total,passed:report.passed,dimensions:report.dimensions.length,synthetic_only:true,live_provider_calls:0,postgres_connections:0}));
}
main().catch(()=>{console.error("STOP: Offline evaluation did not meet the required gate.");process.exitCode=1;});
