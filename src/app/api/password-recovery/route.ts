import {after,NextResponse} from "next/server";
import {Resend} from "resend";
import {issue,redeem} from "@/lib/auth/recovery";
import {getConfiguredAppOrigin,hasConfiguredRequestOrigin} from "@/lib/localRequestOrigin";

function reply(message:string,status=200){
  return NextResponse.json({message},{status,headers:{"Cache-Control":"no-store"}});
}
export async function POST(req:Request){
  try{
    const configuredOrigin=getConfiguredAppOrigin();
    if(!configuredOrigin)throw new Error("APP_URL is not configured correctly.");
    const origin=new URL(configuredOrigin);
    const local=["localhost","127.0.0.1"].includes(origin.hostname);
    if((origin.protocol!=="https:" && !(local&&origin.protocol==="http:")) ||
        !hasConfiguredRequestOrigin(req.headers.get("origin")))return reply("Invalid origin.",403);
    if(!req.headers.get("content-type")?.startsWith("application/json") ||
      Number(req.headers.get("content-length"))>16384)return reply("Invalid request.",400);
    const body=await req.json().catch(()=>null);
    if(body?.action==="request"){
      const email=typeof body.email==="string"?body.email.trim().toLowerCase():"";
      if(email.length>254||!/^\S+@[^@\s]+\.[^@\s]+$/.test(email))return reply("Enter a valid email address.",400);
      const {RESEND_API_KEY:key,EMAIL_FROM:from,LOGIN_RATE_LIMIT_SECRET:secret}=process.env;
      if(!key||!from||!secret)return reply("Recovery email is unavailable.",503);
      after(async()=>{
        try{
          const reset=await issue(email,secret);
          if(!reset)return;
          const link=origin.origin+"/reset-password#"+reset.token;
          const sent=await new Resend(key).emails.send({from,to:reset.email,
            subject:"Reset your OPSM password",
            text:"Open this link on the device running OPSM if you are testing locally. It expires in 15 minutes.\n\n"+link+"\n\nIf you did not request a reset, ignore this email."});
          if(sent.error)console.error("OPOSSUM recovery email rejected by provider.");
        }catch{console.error("OPOSSUM recovery request failed. Check migration 071 and email configuration.");}
      });
      return reply("If a verified account matches, check your inbox and spam folder for a link valid for 15 minutes.");
    }
    if(body?.action==="reset"){
      const {token,password,confirmation}=body;
      if(typeof password!=="string"||password.length<12||password.length>1024||password!==confirmation)
        return reply("Enter matching passwords of 12 to 1024 characters.",400);
      if(typeof token!=="string"||!/^[a-f0-9]{64}$/.test(token)||!await redeem(token,password))
        return reply("This link is invalid or expired. Request a new link.",400);
      return reply("Password updated. Sign in with your new password.");
    }
    return reply("Invalid request.",400);
  }catch{return reply("Recovery unavailable. Check your password requirements or try again later.",503);}
}
