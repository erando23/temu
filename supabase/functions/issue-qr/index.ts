import { post, respond, rpc } from '../_shared/qr.ts'

post(async ({credential})=>{
  if (typeof credential!=='string' || !/^[a-f0-9]{32}$/.test(credential)) return respond(403,{error:'screen'})
  return await rpc('issue_qr',{credential})
})
