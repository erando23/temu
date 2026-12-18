import { post, respond, rpc } from '../_shared/qr.ts'

const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
post(async ({sessionId,qr,deviceId,location,selfie},authorization)=>{
  if (!authorization?.startsWith('Bearer ')) return respond(401,{error:'login'})
  if (typeof sessionId!=='string' || !uuid.test(sessionId) || typeof deviceId!=='string' || !uuid.test(deviceId) ||
      typeof qr!=='string' || qr.length>256) return respond(400,{error:'invalid_qr'})
  if (selfie!=null && (typeof selfie!=='string'||selfie.length>220000)) return respond(400,{error:'invalid_selfie'})
  const {latitude,longitude,accuracy}=(location??{}) as Record<string,unknown>
  const number=(x:unknown)=>Number.isFinite(x)?x:null
  // Database rechecks live Auth, registration, signature, location and time
  // inside the same transaction that creates the receipt.
  return await rpc('check_in',{slot:sessionId,token:qr,device:deviceId,
    lat:number(latitude),lng:number(longitude),accuracy:number(accuracy),selfie},authorization)
})
