import { Client } from "pg";
import { AI_CONTEXT_AUTH_SQL, AI_CONTEXT_KNOWLEDGE_SQL, AI_CONTEXT_PROJECTS_SQL } from "../../src/lib/ai/orchestration/context/postgres";

async function main(){
  let client:Client|undefined;
  let stage="target configuration";
  let began=false;
  try{
    const raw=process.env.DATABASE_URL;
    if(!raw) throw new Error("missing target");
    const url=new URL(raw);
    if(!["postgres:","postgresql:"].includes(url.protocol)||!["127.0.0.1","localhost"].includes(url.hostname)||
        (url.port||"5432")!=="5432"||url.pathname!=="/opossum_dev"||url.search||url.hash||!url.username)
      throw new Error("unexpected target");
    // Explicit connection fields prevent other URL options from redirecting the connection.
    client=new Client({host:"127.0.0.1",port:5432,database:"opossum_dev",user:decodeURIComponent(url.username),
      password:decodeURIComponent(url.password),ssl:false,connectionTimeoutMillis:5000});
    stage="connect";await client.connect();
    stage="begin";await client.query("BEGIN ISOLATION LEVEL READ COMMITTED READ ONLY");began=true;
    await client.query("SET LOCAL statement_timeout = '10s'");
    await client.query("SET LOCAL lock_timeout = '2s'");
    stage="target guard";
    const target=await client.query("SELECT current_database() AS database,host(inet_server_addr()) AS server,inet_server_port() AS port,current_setting('transaction_read_only') AS read_only");
    const row=target.rows[0];
    if(target.rows.length!==1||row.database!=="opossum_dev"||row.server!=="127.0.0.1"||Number(row.port)!==5432||row.read_only!=="on") throw new Error("unexpected database");
    console.log("PASS: Primary local database target and enforced read-only transaction.");
    // Nil UUID is intentionally not a real request ID. Empty authorized arrays make domain reads empty.
    const nil="00000000-0000-0000-0000-000000000000";
    for(const [label,sql,values] of [
      ["session and workspace authorization",AI_CONTEXT_AUTH_SQL,[nil,nil,nil]],
      ["scoped knowledge keyword search",AI_CONTEXT_KNOWLEDGE_SQL,[nil,[],["fixture"],2]],
      ["scoped project headers",AI_CONTEXT_PROJECTS_SQL,[nil,[],2]]
    ] as const){
      stage=label;
      const result=await client.query(sql,[...values]);
      if(result.rows.length!==0) throw new Error("unexpected rows");
      console.log("PASS: PostgreSQL executed "+label+" with zero returned records.");
    }
    stage="rollback";await client.query("ROLLBACK");began=false;
    console.log("PASS: Read-only SQL preflight closed. No customer records returned.");
  }catch(error){
    const code=error&&typeof error==="object"&&"code" in error&&typeof error.code==="string"&&/^[A-Z0-9_]{1,32}$/.test(error.code)?error.code:"unavailable";
    console.error("FAIL: AIO.4 PostgreSQL preflight stage="+stage+" code="+code);
    process.exitCode=1;
  }finally{
    if(client){
      if(began){try{await client.query("ROLLBACK");}catch{process.exitCode=1;}}
      try{await client.end();}catch{process.exitCode=1;}
    }
  }
}
void main();
