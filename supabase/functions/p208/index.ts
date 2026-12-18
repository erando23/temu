import { post, respond } from '../_shared/qr.ts'
import { maxBytes, previewDigest, previewLog, type Mapping } from './parse.ts'

post(async ({machine,file,digest,clockOk,from,to},authorization)=>{
  if (!authorization) return respond(401,{error:'login'})
  if (typeof machine!=='string' || typeof file!=='string' || file.length>4*Math.ceil(maxBytes/3)
    || typeof clockOk!=='boolean' || typeof digest!=='string'
    || !((from===null && to===null) || [from,to].every(t=>typeof t==='string' && /^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(t))))
    return respond(400,{error:'input'})

  const url=Deno.env.get('SUPABASE_URL')+'/rest/v1/rpc/'
  const auth=await fetch(url+'p208_context',{method:'POST',headers:{
    authorization,apikey:Deno.env.get('SUPABASE_ANON_KEY')!,'Content-Type':'application/json'},body:'{}'})
  if (!auth.ok) return respond(403,{error:'access'})
  const {machines,mappings,actor,login}=await auth.json()
  const selected=machines.find((m:{id:string})=>m.id===machine)
  if (!selected) return respond(403,{error:'access'})
  const links=mappings.filter((m:Mapping)=>m.machineId===machine)
  let preview
  try {
    const bytes=Uint8Array.from(atob(file),c=>c.charCodeAt(0))
    preview=previewLog(machine,bytes,links)
    if (selected.zone!==preview.zone || preview.unknown.length || preview.invalid.length || !preview.rows.length)
      return respond(422,{error:'file'})
    if (await previewDigest(bytes,links)!==digest) return respond(409,{error:'stale'})
  } catch {return respond(422,{error:'file'})}

  // The privileged RPC accepts only reparsed rows and rechecks the live user's rights under lock.
  const key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const result=await fetch(url+'p208_import',{method:'POST',
    headers:{apikey:key,authorization:'Bearer '+key,'Content-Type':'application/json'},
    body:JSON.stringify({actor,login,machine,links,items:preview.rows,source:digest,
      clock_ok:clockOk,first_time:from,last_time:to,duplicates:preview.duplicates.length})})
  if (!result.ok) return respond(409,{error:'conflict'})
  return respond(200,await result.json())
})
