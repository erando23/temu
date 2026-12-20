import { post, respond, rpc } from '../_shared/qr.ts'

const cookie='__Secure-temu-screen'
function setScreen(response:Response, value:string) {
  response.headers.set('Set-Cookie',cookie+'='+value+'; Path=/api/issue-qr; HttpOnly; Secure; SameSite=Strict; Max-Age='+(value?90*86400:0))
  return response
}

post(async ({credential,mode},_auth,request)=>{
  // Only a same-origin browser may pair, resume or disconnect a dedicated display.
  if(mode!==undefined){
    if(request.headers.get('sec-fetch-site')!=='same-origin'||new URL(request.url).pathname!=='/api/issue-qr')
      return respond(403,{error:'screen'})
    if(mode==='forget') return setScreen(respond(200,{connected:false}),'')
    if(mode==='resume'){
      const pair=request.headers.get('cookie')?.split(';').map(s=>s.trim()).find(s=>s.startsWith(cookie+'='))
      if(!pair) return respond(200,{connected:false})
      credential=pair.slice(cookie.length+1)
    }else if(mode!=='remember') return respond(400,{error:'input'})
  }
  if (typeof credential!=='string' || !/^[a-f0-9]{32}$/.test(credential)) return respond(403,{error:'screen'})
  const response=await rpc('issue_qr',{credential})
  if(mode==='remember'&&response.ok) return setScreen(response,credential)
  if(mode==='resume'&&response.status===403) return setScreen(response,'')
  return response
})
