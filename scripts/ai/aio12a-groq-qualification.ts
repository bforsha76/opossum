import "server-only";
import {readFileSync} from "node:fs";
import {runGroqQualification} from "../../src/lib/ai/orchestration/providers/groq/qualification";
async function main(){
 if(process.argv.length!==3||process.argv[2]!=="--approved-synthetic-groq-qualification")throw Error("approval required");
 const encoded=readFileSync(0,"utf8").trim();
 if(encoded.length>512||!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))throw Error("invalid credential input");
 const key=Buffer.from(encoded,"base64").toString("utf8");
 const report=await runGroqQualification(key,true);
 console.log("AIO12A_GROQ_RESULT "+JSON.stringify(report));
 if(report.status!=="pass")process.exitCode=1;
}
main().catch(()=>{console.log("STOP: qualification failed; outcome may be ambiguous. No automatic retry.");process.exitCode=1;});
