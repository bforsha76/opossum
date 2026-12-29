import "server-only";
import {runOllamaQualification} from "../../src/lib/ai/orchestration/providers/ollama/qualification";
async function main(){
 if(process.argv.length!==4||process.argv[2]!=="--approved-local-ollama-qualification")throw Error("approval required");
 const report=await runOllamaQualification(process.argv[3],true);
 console.log("AIO12B_OLLAMA_RESULT "+JSON.stringify(report));
 if(report.status!=="pass")process.exitCode=1;
}
main().catch(()=>{console.log("STOP: local qualification failed; no automatic retry.");process.exitCode=1;});
