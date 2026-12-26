import {prepare} from './review.ts'

const headers={
  'Access-Control-Allow-Origin':'*',
  'Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods':'POST, OPTIONS',
  'Cache-Control':'no-store',
}
const reply=(status:number,data:unknown)=>Response.json(data,{status,headers})
const url=Deno.env.get('SUPABASE_URL')!+'/rest/v1/rpc/'
function rpc(name:string,apikey:string,authorization:string,args:unknown){
  return fetch(url+name,{method:'POST',headers:{apikey,authorization,'Content-Type':'application/json'},body:JSON.stringify(args)})
}

Deno.serve(async req=>{
  if(req.method==='OPTIONS')return new Response(null,{headers})
  const token=req.headers.get('Authorization')
  if(req.method!=='POST'||!token?.startsWith('Bearer '))return reply(401,null)
  try{
    const {month_start,person_id,sourceVersion,key,capacity}=await req.json()
    if(!/^20\d\d-(0[1-9]|1[0-2])-01$/.test(month_start)||typeof person_id!=='string'||
       typeof key!=='string'||typeof sourceVersion!=='string'||
       capacity!==null&&(!Number.isSafeInteger(capacity)||capacity<0))return reply(400,null)
    // PostgREST validates the JWT and close_board checks the live Owner session.
    const read=await rpc('close_board',Deno.env.get('SUPABASE_ANON_KEY')!,token,{month_start,person_id})
    if(!read.ok)return reply(403,null)
    const {source,slip,actor,login}=await read.json()
    if(slip)return slip.key===key&&slip.snapshot.sourceVersion===sourceVersion&&slip.capacity===capacity?
      reply(200,slip):reply(409,null)
    if(source.sourceVersion!==sourceVersion)return reply(409,null)
    const {result}=prepare(month_start.slice(0,7),person_id,source,capacity)
    if(!result)return reply(422,null)
    const secret=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const saved=await rpc('post_payslip',secret,'Bearer '+secret,{caller:actor,login,month_start,person_id,
      expected:sourceVersion,request_id:key,computed:result})
    if(!saved.ok)return reply(409,null)
    return reply(200,await saved.json())
  }catch{return reply(400,null)}
})
