import { it, expect } from 'vitest'
import type { Receipt } from '../src/features/attendance/Scan'
import type { Session } from '../src/features/schedule/session'
import { localTimestamp } from '../src/features/schedule/TimeField'
import { attendanceStatus, summary, type TeamRow } from '../src/features/attendance/Team'

const split:Session[]=['08','16'].map((hour,i)=>({
  id:hour,employeeId:'Rani',outletId:'Melati',workDate:'2026-12-15',zone:'Asia/Jakarta',
  start:'2026-12-15T'+hour+':00:00+07:00',end:'2026-12-15T'+(Number(hour)+4)+':00:00+07:00',
  theme:i?'Senja':'Rimbun',version:1,
}))
const twoReceipts:Receipt[]=split.map(s=>({id:'QR'+s.id,sessionId:s.id,receivedAt:s.start,status:'pending'}))
it('dua sesi satu orang',()=>expect(summary(twoReceipts,split)).toEqual({people:1,sessions:2}))
it('pagi dan pengulangan tidak mengisi sore',()=>{
  expect(summary([twoReceipts[0],twoReceipts[0]],split)).toEqual({people:1,sessions:1})
  expect(summary([twoReceipts[0]],split.slice(1))).toEqual({people:0,sessions:0})
})

it('jam masuk mengikuti tanggal outlet yang dipilih, termasuk setelah tengah malam',()=>{
  const fields=new FormData()
  fields.set('local_time_day','2026-12-16')
  fields.set('local_time','00.05')
  expect(localTimestamp(fields)).toBe('2026-12-16T00:05')
  fields.set('local_time','17.45.09')
  expect(localTimestamp(fields)).toBe('2026-12-16T17:45:09')
  expect(localTimestamp(fields,'from')).toBeNull()
})

it('status mengikuti jam sah dan toleransi setiap sesi Split, termasuk absen manual',()=>{
  const row:TeamRow={...split[0],name:'Rani',receipt:null,incident:null,state:'verified',
    verifiedAt:'2026-12-15T08:05:00+07:00',lateAfter:'2026-12-15T08:05:00+07:00',
    risk:null,observedAt:null,hasSelfie:false}
  expect(attendanceStatus(row)).toBe('verified')
  expect(attendanceStatus({...row,forgotNumber:2})).toBe('verified')
  expect(attendanceStatus({...row,forgotNumber:3})).toBe('late')
  expect(attendanceStatus({...row,verifiedAt:'2026-12-15T08:05:01+07:00'})).toBe('late')
  expect(attendanceStatus({...row,...split[1],verifiedAt:null,state:'pending'})).toBe('pending')
  expect(attendanceStatus({...row,...split[1],verifiedAt:null,state:'missing'})).toBe('missing')
  expect(attendanceStatus({...row,state:'review',receipt:twoReceipts[0]})).toBe('review')
  expect(attendanceStatus({...row,incident:{id:'1',kind:'camera',happenedAt:row.start,reason:'uji',
    evidence:'',author:'Bayu',approved:null,decision:null,reviewer:null}})).toBe('review')
})
