const cors = {
  'Access-Control-Allow-Origin':'*',
  'Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods':'POST, OPTIONS',
  'Cache-Control':'no-store',
}

export function respond(status:number, body:unknown) {
  return Response.json(body,{status,headers:cors})
}

export function post(handle:(body:Record<string,unknown>,authorization:string|null,request:Request)=>Promise<Response>) {
  Deno.serve(async request=>{
    if (request.method==='OPTIONS') return new Response(null,{headers:cors})
    if (request.method!=='POST') return respond(405,{error:'method'})
    const body=await request.json().catch(()=>null)
    if (!body || typeof body!=='object') return respond(400,{error:'input'})
    try {
      return await handle(body,request.headers.get('Authorization'),request)
    } catch {
      return respond(503,{error:'network'})
    }
  })
}

export async function rpc(name:'issue_qr'|'check_in'|'team_status', args:object, authorization?:string) {
  const apikey=Deno.env.get(name==='issue_qr'?'SUPABASE_SERVICE_ROLE_KEY':'SUPABASE_ANON_KEY')!
  const result=await fetch(Deno.env.get('SUPABASE_URL')+'/rest/v1/rpc/'+name,{
    method:'POST',
    headers:{apikey,authorization:authorization??'Bearer '+apikey,'Content-Type':'application/json'},
    body:JSON.stringify(args),
  })
  if (!result.ok) {
    await result.body?.cancel()
    if (result.status===401 || result.status===403) return respond(401,{error:'login'})
    return respond(503,{error:'network'})
  }
  const data=await result.json()
  if (!data) return respond(403,{error:'screen'})
  return respond(data.error==='login'?401:data.error?422:200,data)
}
