import { post, respond, rpc } from '../_shared/qr.ts'

post(async ({site,day},authorization)=>{
  if (!authorization?.startsWith('Bearer ')) return respond(401,{error:'login'})
  if (typeof site!=='string'||!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(site)||
      typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day)) return respond(400,{error:'input'})
  return await rpc('team_status',{site,work_day:day},authorization)
})
