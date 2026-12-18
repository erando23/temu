import { expect, it } from 'vitest'
import { lateCategory, match, sessionResult, type Evidence } from '../supabase/functions/p208/match'
import { previewDigest } from '../supabase/functions/p208/parse'

const day='2025-12-31'
const at=(time:string)=>day+'T'+time+'+07:00'
const policy={toleranceSeconds:180}
const proof:Evidence={
  session:{id:'s',start:at('08:00:00'),end:at('12:00:00'),zone:'Asia/Jakarta',workDate:day,
    employeeId:'worker',outletId:'site',theme:'Rimbun',version:1},
  receipt:{id:'r',receivedAt:at('08:14:00'),status:'pending',sessionId:'s'},
  logs:[{occurredAt:at('08:16:00'),verification:'FP',clockOk:true,uploadedAt:'2026-01-06T01:00:00Z'}],
  covered:true,now:'2026-01-07T01:00:00Z',
}
it('beda kategori',()=>expect(match(proof,policy)).toBe('review'))
it.each([['08:15:00',0],['08:15:01',1],['08:30:00',1],['08:30:01',2]] as const)('batas detik %s',(time,category)=>{
  expect(lateCategory(proof.session.start,at(time))).toBe(category)
})
const log={...proof.logs[0],occurredAt:at('08:15:00')}
it('unggah enam hari kemudian memakai tanggal kerja dan jam mesin',()=>{
  expect(sessionResult({...proof,logs:[log]},policy)).toMatchObject({sessionId:'s',status:'verified',workDate:day,verifiedAt:at('08:15:00')})
})
it('tanpa toleransi, jam meleset, selain FP atau banyak log tetap diperiksa',()=>{
  expect(match({...proof,logs:[log]},{toleranceSeconds:null})).toBe('review')
  for (const logs of [[{...log,clockOk:false}],[{...log,verification:'PIN' as const}],[log,log],[{...log,occurredAt:at('08:00:00')}]])
    expect(match({...proof,logs},policy)).toBe('review')
})
it('berkas parsial tidak menyimpulkan QR tunggal atau tidak hadir',()=>{
  expect(match({...proof,logs:[],covered:false},policy)).toBe('pending')
  expect(match({...proof,logs:[]},policy)).toBe('review')
  expect(match({...proof,receipt:null},policy)).toBe('review')
  const blank={...proof,logs:[],receipt:null}
  expect(match(blank,policy)).toBe('missing')
  expect(match({...blank,now:at('07:00:00')},policy)).toBe('pending')
})
it('konfirmasi terikat berkas dan pemetaan',async()=>{
  const bytes=new Uint8Array([65])
  const link={machineId:'m',localId:'1',employeeId:'a',placementId:'p',outletId:'x',zone:'Asia/Jakarta',startsAt:at('00:00:00'),endsAt:null}
  const original=await previewDigest(bytes,[link])
  expect(await previewDigest(bytes,[{...link,employeeId:'b'}])).not.toBe(original)
  expect(await previewDigest(new Uint8Array([66]),[link])).not.toBe(original)
})
