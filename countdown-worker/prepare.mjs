// One upload/poll per cron tick; persisted IDs prevent repeat submissions.
export class CountdownState {
  constructor(ctx, env) { this.ctx=ctx; this.env=env; this.running=false; }
  async fetch() {
    if(this.running) return Response.json({status:"busy"});
    this.running=true;
    try {
      return Response.json(await this.prepare());
    } catch(e) {
      return Response.json({status:"error",message:String(e.message)}, {status:500});
    } finally { this.running=false; }
  }
  async prepare() {
    const {ROBLOX_API_KEY:key,COUNTDOWN_IMAGES:images}=this.env;
    if(!key) throw Error("Missing ROBLOX_API_KEY runtime secret");
    if(!images) throw Error("Missing COUNTDOWN_IMAGES binding");
    const names=["24_HOURS.png","12_HOURS.png","6_HOURS.png","5_HOURS.png","4_HOURS.png","3_HOURS.png","2_HOURS.png","1_HOUR.png","45_MINS.png","30_MINS.png","15_MINS.png","NOW.png"];
    const store=this.ctx.storage;
    const records=await store.list();
    const ids={};
    for(const n of names) {
      const row=records.get(n);
      if(row?.id) ids[n]=row.id;
    }
    const count=Object.keys(ids).length;
    if(count===names.length) return {status:"uploaded",ids,count};
    if(Date.now()>=Date.parse("2026-12-06T19:15:00+01:00")) return {status:"event-ended",count};
    const name=names.find(n=>!ids[n]);
    const state=records.get(name);
    async function api(path,opts={}) {
      const r=await fetch("https://apis.roblox.com/assets/v1/"+path,{...opts,headers:{...opts.headers,"x-api-key":key},redirect:"error",signal:AbortSignal.timeout(15000)});
      if(!r.ok) {
        let detail="";
        try { const data=await r.json(); const raw=data.message??data.error?.message??data.errors?.[0]?.message??""; if(typeof raw==="string") detail=raw.replaceAll(key,"[redacted]").replace(/[A-Za-z0-9_+/=.-]{50,}/g,"[redacted]").slice(0,350); } catch {}
        const err=Error("Roblox HTTP "+r.status+" for "+path+(detail?": "+detail:""));
        err.httpStatus=r.status;throw err;
      }
      return r.json();
    }
    if(state?.uncertain) throw Error("Previous upload outcome unknown for "+name+"; check Creator Dashboard before retrying.");
    if(state?.operation) {
      const op=await api(state.operation);
      if(!op.done) return {status:"operation-pending",name,count};
      if(op.error) throw Error("Upload operation failed for "+name+"; Roblox code "+op.error.code);
      const id=String(op.response?.assetId??"");
      if(!/^[1-9]\d*$/.test(id)) throw Error("Invalid asset ID for "+name);
      await store.put(name,{id});
      ids[name]=id;
      return {status:count===11?"uploaded":"asset-created",name,id,count:count+1,ids};
    }
    // Require all 12 files before creating anything; check read access first.
    if(!records.get("preflight")) {
      for(const n of names) {
        const r=await images.fetch("https://assets.local/"+n,{method:"HEAD"});
        if(!r.ok) return {status:"missing-image",name:n,count};
      }
      await api("assets/134944031090971?readMask=icon");
      await store.put("preflight",true);
    }
    const file=await images.fetch("https://assets.local/"+name);
    if(!file.ok) throw Error("Missing image "+name);
    const blob=await file.blob();
    const png=new Uint8Array(await blob.slice(0,8).arrayBuffer());
    if(png.join(",")!=="137,80,78,71,13,10,26,10" || blob.size>20*1024*1024) throw Error("Invalid PNG "+name);
    const metadata={assetType:"Image",displayName:"TRENDING EMOTES "+name.replace(".png","").replaceAll("_"," "),description:"Event countdown icon",creationContext:{creator:{groupId:"15819510"},assetPrivacy:"OpenUse"}};
    // Match Roblox's curl example: JSON part has no filename.
    const boundary="roblox-"+crypto.randomUUID();
    const form=new Blob([
      "--"+boundary+"\r\nContent-Disposition: form-data; name=\"request\"\r\nContent-Type: application/json\r\n\r\n",
      JSON.stringify(metadata),
      "\r\n--"+boundary+"\r\nContent-Disposition: form-data; name=\"fileContent\"; filename=\""+name+"\"\r\nContent-Type: image/png\r\n\r\n",
      blob,
      "\r\n--"+boundary+"--\r\n"
    ],{type:"multipart/form-data; boundary="+boundary});
    await store.put(name,{uncertain:true});
    let op;
    try {op=await api("assets",{method:"POST",body:form,headers:{"Content-Type":form.type}});}
    catch(e) {
      // Explicit rejection can be retried; unknown network/server outcome cannot.
      if([400,401,403,404,413,415,422,429].includes(e.httpStatus)) await store.delete(name);
      throw e;
    }
    if(!/^operations\/[A-Za-z0-9_-]+$/.test(op.path??"")) throw Error("Invalid operation path for "+name);
    await store.put(name,{operation:op.path});
    return {status:"upload-submitted",name,count};
  }
}
