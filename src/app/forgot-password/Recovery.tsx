"use client";
import Link from "next/link";
import {useEffect,useRef,useState,type FormEvent} from "react";

const field="mt-2 block w-full rounded-lg border border-[#50738e] bg-[#071625] px-4 py-3 text-white";
export default function Recovery({reset}:{reset:boolean}){
  const [busy,setBusy]=useState(false);
  const [done,setDone]=useState(false);
  const [message,setMessage]=useState("");
  const token=useRef("");
  useEffect(()=>{
    if(reset && location.hash){
      token.current=location.hash.slice(1);
      history.replaceState(history.state,"",location.pathname);
    }
  },[reset]);
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy||done)return;
    const form=e.currentTarget;
    const values=new FormData(form);
    if(reset&&!token.current){setMessage("Reopen the full link from your email.");return;}
    if(reset&&values.get("password")!==values.get("confirmation")){
      setMessage("The passwords do not match.");return;
    }
    setBusy(true);
    try{
      const response=await fetch("/api/password-recovery",{method:"POST",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify(reset?{action:"reset",token:token.current,password:values.get("password"),
          confirmation:values.get("confirmation")}:{action:"request",email:values.get("email")})});
      const result=await response.json();
      setMessage(result.message);
      if(response.ok){token.current="";form.reset();setDone(true);}
    }catch{setMessage("Could not reach OPOSSUM. Please try again.");}
    finally{setBusy(false);}
  }
  return <main className="grid min-h-screen place-items-center bg-[#081524] p-5 text-[#edf6ff]">
    <section className="w-full max-w-md space-y-5 rounded-2xl border border-[#325675] bg-[#11273d] p-7">
      <p className="font-bold tracking-widest text-[#85e5cc]">OPOSSUM</p>
      <h1 className="text-2xl font-bold">{reset?"Choose a new password":"Forgot your password?"}</h1>
      {!done&&<form onSubmit={submit} className="space-y-5">
        {reset?<>{["password","confirmation"].map((name,i)=><label key={name} className="block">
          {i?"Confirm new password":"New password (at least 12 characters)"}
          <input className={field} name={name} type="password" autoComplete="new-password" required minLength={12} maxLength={1024}/>
        </label>)}</>:<label className="block">Account email
          <input className={field} name="email" type="email" autoComplete="email" required maxLength={254}/>
        </label>}
        <button className="w-full rounded-lg bg-[#ebd486] p-3 font-bold text-[#081524] disabled:opacity-60" disabled={busy}>
          {busy?"Please wait…":reset?"Update password":"Email me a reset link"}
        </button>
      </form>}
      <p role="status" className={done?"text-[#85e5cc]":"text-[#ffb1a8]"}>{message}</p>
      <div className="flex justify-between text-[#a5d4ff] underline">
        <Link href="/login">Back to login</Link>
        {reset&&!done&&<Link href="/forgot-password">Request a new link</Link>}
      </div>
    </section>
  </main>;
}
