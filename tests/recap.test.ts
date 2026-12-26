import { expect, it } from 'vitest'
import type { Month } from '../src/features/import/Reconcile'
import { summarize } from '../src/features/attendance/summary'

type Row=Month['sessions'][number]
const people=[{id:'lina',name:'Lina',position:'Kasir'}]
const day='2032-04-01'
const first:Row={
  id:'am',employeeId:'lina',name:'Lina',workDate:day,zone:'Asia/Jakarta',version:1,theme:'Rimbun',outletId:'outlet',
  start:day+'T08:00:00+07:00',end:day+'T12:00:00+07:00',retired:false,receipt:null,covered:false,status:'verified',
  verifiedAt:day+'T07:59:00+07:00',risk:null,proposals:[],incident:null,
}
const second:Row={...first,id:'pm',start:day+'T16:00:00+07:00',end:day+'T20:00:00+07:00',verifiedAt:day+'T16:05:00+07:00'}
const report=(...rows:Row[])=>summarize(people,rows,[day])[0]

it('dua sesi split yang sah hanya satu hari hadir, telat satu kali',()=>{
  const data=report(first,second)
  expect(data.totals).toEqual({present:1,late:1,absent:0,alfa:0,missing:0,review:0})
  expect(data.days[0]).toMatchObject({state:'late',detail:'2/2'})
})
it('sesi mendatang, tidak ada sesi dan sesi yang diganti tidak menambah jumlah belum tercatat',()=>{
  expect(report().days[0].state).toBe('empty')
  expect(report({...first,retired:true}).totals).toEqual({present:0,late:0,absent:0,alfa:0,missing:0,review:0})
  const partial=report(first,{...second,status:'pending',verifiedAt:null})
  expect(partial.days[0]).toMatchObject({state:'pending',detail:'1/2'})
  expect(partial.totals).toEqual({present:0,late:0,absent:0,alfa:0,missing:0,review:0})
})
it('satu sesi perlu pemeriksaan tidak hilang dari ringkasan harian',()=>{
  const missing:Row={...second,status:'missing',verifiedAt:null}
  expect(report(first,missing).totals).toEqual({present:0,late:0,absent:0,alfa:0,missing:1,review:0})
  expect(report({...first,status:'review',verifiedAt:null},missing).totals).toEqual({present:0,late:0,absent:0,alfa:0,missing:0,review:1})
  expect(report(first,{...missing,retired:true}).days[0]).toMatchObject({state:'present',detail:'07.59'})
})

it('tepat di batas toleransi masih hadir, lewat satu detik dihitung terlambat',()=>{
  const pm={...second,lateAfter:day+'T16:05:00+07:00'}
  expect(report(first,pm).days[0].state).toBe('present')
  expect(report(first,{...pm,verifiedAt:day+'T16:05:01+07:00'}).days[0].state).toBe('late')
})

it('setelah tutup, sesi tanpa bukti masuk Tidak absen dan dapat dikoreksi',()=>{
  const absent:Row={...first,status:'absent',verifiedAt:null}
  expect(report(absent).totals).toMatchObject({absent:1,missing:0,present:0})
  expect(report(first).totals.absent).toBe(0)
  expect(report(absent,second).days[0]).toMatchObject({state:'review',detail:'1/2'})
  expect(report(absent,second).totals.absent).toBe(0)
  expect(report({...absent,retired:true}).totals.absent).toBe(0)
})

it('lupa absen ketiga dihitung terlambat tanpa mengubah jam terverifikasi',()=>{
  expect(report({...first,forgotNumber:2}).days[0].state).toBe('present')
  expect(report({...first,forgotNumber:3}).days[0]).toMatchObject({state:'late',detail:'07.59'})
  expect(report({...first,forgotNumber:4}).totals).toMatchObject({present:1,late:1})
  expect(report({...second,forgotNumber:1}).days[0].state).toBe('late')
})

it('izin sah menghapus tidak absen dan setengah hari tidak terhitung dua kali',()=>{
  const leave:Row={...second,status:'excused',verifiedAt:null,exception:'Izin'}
  expect(report(leave).days[0].state).toBe('excused')
  expect(report(leave).totals.absent).toBe(0)
  expect(report({...first,exception:'Pulang awal 0,5'}).days[0].detail).toBe('Pulang awal 0,5 hari')
  expect(report({...leave,exception:'Izin 0,5'}).days[0].detail).toBe('Izin 0,5 hari')
  expect(report({...first,exception:'Izin 0,5'}, {...leave,exception:'Izin 0,5'}).totals.present).toBe(0.5)
  expect(report({...first,exception:'Pulang awal 0,5'}).totals.present).toBe(0.5)
})

it('Split sementara dan final bernilai setengah, dua sesi kosong hanya satu Alfa',()=>{
  const resolution={dayId:'day',revision:'v1',final:true,canFinalize:true,reason:'OK',outcome:'alfa' as const}
  const absent:Row={...first,status:'absent',verifiedAt:null,resolution}
  expect(report(absent,{...absent,id:'pm'}).totals).toMatchObject({alfa:1,present:0,absent:0})
  const half={...resolution,outcome:'half' as const}
  expect(report({...absent,resolution:{...half,final:false}},second).totals).toMatchObject({present:0.5,review:1,late:1})
  expect(report({...absent,resolution:half},second).totals).toMatchObject({present:0.5,review:0,late:1,alfa:0})
})
