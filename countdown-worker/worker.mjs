export { CountdownState } from "./prepare.mjs";
// TRENDING EMOTES! countdown icon worker
import defaultIds from "./icon-asset-ids.json";
const PLACE_ID = "134944031090971";
const EVENT = Date.parse("2026-12-05T19:00:00+01:00");
const MIN = 60000;
const STAGES = [
  [1440,"24_HOURS.png"],[720,"12_HOURS.png"],[360,"6_HOURS.png"],
  [300,"5_HOURS.png"],[240,"4_HOURS.png"],[180,"3_HOURS.png"],
  [120,"2_HOURS.png"],[60,"1_HOUR.png"],[45,"45_MINS.png"],
  [30,"30_MINS.png"],[15,"15_MINS.png"],[0,"NOW.png"]
];
export function selectStage(now) {
  if (now < EVENT - 1440*MIN || now >= EVENT + 15*MIN) return null;
  return STAGES.filter(([minutes]) => now >= EVENT-minutes*MIN).at(-1)?.[1] ?? null;
}
async function roblox(env, suffix, options = {}) {
  const res = await fetch("https://apis.roblox.com/assets/v1/"+suffix, {
    ...options, redirect:"error",
    headers:{...options.headers,"x-api-key":env.ROBLOX_API_KEY},
    signal:AbortSignal.timeout(15000)
  });
  if (!res.ok) throw new Error("Roblox API HTTP "+res.status);
  return res.status===204 ? {} : await res.json();
}
export async function syncIcon(env, idsOverride) {
  const stage = selectStage(Date.now());
  const ids = idsOverride ?? (typeof env.ICON_ASSET_IDS==="string" ? JSON.parse(env.ICON_ASSET_IDS) : env.ICON_ASSET_IDS ?? defaultIds);
  if (!env.ROBLOX_API_KEY) throw new Error("Missing ROBLOX_API_KEY secret");
  for (const [,name] of STAGES) {
    if (typeof ids?.[name]!=="string" || !/^[1-9]\d*$/.test(ids[name])) throw new Error("Missing or invalid asset ID: "+name);
  }
  if (!stage) return {status:"ready-outside-countdown", configuredIcons: STAGES.length};
  const target="assets/"+ids[stage];
  const current=await roblox(env,"assets/"+PLACE_ID+"?readMask=icon");
  if (current.icon===target) return {status:"unchanged",stage};
  const image=await roblox(env,"assets/"+ids[stage]);
  if (!["Image","ASSET_TYPE_IMAGE"].includes(image.assetType) || String(image.assetId)!==ids[stage]) throw new Error("Unexpected image asset: "+stage);
  if (!["MODERATION_STATE_APPROVED","Approved"].includes(image.moderationResult?.moderationState)) throw new Error("Image approval not confirmed: "+stage);
  if (selectStage(Date.now())!==stage) return {status:"stage-changed",stage};
  const boundary="countdown-"+crypto.randomUUID();
  const body="--"+boundary+"\r\nContent-Disposition: form-data; name=\"request\"\r\nContent-Type: application/json\r\n\r\n"+JSON.stringify({assetId:PLACE_ID,icon:target})+"\r\n--"+boundary+"--\r\n";
  const result=await roblox(env,"assets/"+PLACE_ID+"?updateMask=icon",{
    method:"PATCH",body,headers:{"Content-Type":"multipart/form-data; boundary="+boundary}
  });
  if (result.error) throw new Error("Roblox update returned operation error");
  return {status:"submitted",stage};
}
export default {
  async scheduled(controller,env) {
    try {
      if (!env.ROBLOX_API_KEY) throw Error("Missing ROBLOX_API_KEY runtime secret");
      const configured = typeof env.ICON_ASSET_IDS==="string" ? JSON.parse(env.ICON_ASSET_IDS) : env.ICON_ASSET_IDS ?? defaultIds;
      if (STAGES.every(([,name])=>typeof configured?.[name]==="string"&&/^[1-9]\d*$/.test(configured[name]))) {
        console.log(JSON.stringify(await syncIcon(env,configured))); return;
      }
      if (!env.COUNTDOWN_STATE) throw Error("Missing COUNTDOWN_STATE binding; redeploy the Worker");
      const state=env.COUNTDOWN_STATE.get(env.COUNTDOWN_STATE.idFromName("countdown-2026-12-05"));
      const response=await state.fetch("https://internal/prepare");
      const result=await response.json();
      console.log(JSON.stringify(result));
      if(!response.ok) throw Error(result.message||"Upload preparation failed");
      if(result.status==="uploaded") console.log(JSON.stringify(await syncIcon(env,result.ids)));
    }
    catch (error) { console.error(String(error.message)); throw error; }
  },
  async fetch() { return new Response("Not found",{status:404}); }
};
