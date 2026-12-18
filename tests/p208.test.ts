import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { previewLog, type Mapping } from '../supabase/functions/p208/parse'

const machine='10000000-0000-4000-8000-000000000001'
const sample=readFileSync('tests/fixtures/p208/transactions.txt')
const [header,first,second]=sample.toString().split(/\r?\n/)
const file=(...lines:string[])=>Buffer.from([header,...lines].join('\n'))
const base={machineId:machine,zone:'Asia/Jakarta',outletId:'melati',localId:'007'}
const mappings:Mapping[]=[
  {...base,employeeId:'old',placementId:'a',startsAt:'2026-01-01T00:00:00+07:00',endsAt:'2026-12-31T17:00:00Z'},
  {...base,employeeId:'new',placementId:'b',startsAt:'2026-12-31T17:00:00Z',endsAt:null},
]
it('ID dipakai ulang tepat tengah malam di zona outlet',()=>{
  const result=previewLog(machine,sample,mappings)
  expect(result.rows.map(r=>r.employeeId)).toEqual(['old','new'])
  expect(result.range).toEqual({from:'2026-12-31T23:59:59+07:00',to:'2027-01-01T00:00:00+07:00'})
})
it('mengisolasi log ganda, ID tidak dikenal dan tanggal tidak sah',()=>{
  const result=previewLog(machine,file(second,first,second,first.replace('101\t007','103\t7'),first.replace('12-31','02-30')),mappings)
  expect(result.duplicates).toEqual([4])
  expect(result.unknown).toMatchObject([{line:5,localId:'7'}])
  expect(result.invalid).toEqual([6])
  expect(result.rows.map(r=>r.logId)).toEqual(['102','101'])
  expect(result.range?.from).toBe('2026-12-31T23:59:59+07:00')
})
it('menahan kedua transaksi berbeda dengan ID log sama',()=>{
  const result=previewLog(machine,file(first,second.replace('102','101')),mappings)
  expect(result.invalid).toEqual([2,3])
  expect(result.rows).toEqual([])
})
it('menolak pemetaan ambigu dan mengabaikan mesin atau interval lain',()=>{
  expect(previewLog(machine,sample,[...mappings,mappings[0]]).invalid).toEqual([2])
  expect(previewLog(machine,sample,[mappings[0],{...mappings[1],machineId:'other'}]).unknown).toMatchObject([{line:3}])
})
it.each(['PIN','CARD','UNKNOWN',''])('memerlukan pemeriksaan untuk %s',method=>{
  const result=previewLog(machine,file(first.replace('FP',method),second),mappings)
  expect(result.rows.map(r=>r.review)).toEqual([true,false])
})
it.each([Buffer.from(''),Buffer.from([0xff]),file(first,'REGISTER\t123'),file(first,second+'\tTEMPLATE'),
  file(first,second.replace('FP','IMAGE')),Buffer.from(header),Buffer.from(sample.toString().replace('Jakarta','Makassar')),
  Buffer.from(sample.toString().replace(machine,'other'))])('menolak format asing atau salah mesin %#',bytes=>{
  expect(()=>previewLog(machine,bytes,mappings)).toThrow()
})
it('mempertahankan jam lokal WITA walau datang sebelum pergantian ID di UTC',()=>{
  const bytes=Buffer.from(sample.toString().replace('Jakarta','Makassar'))
  const result=previewLog(machine,bytes,mappings.map(m=>({...m,zone:'Asia/Makassar'})))
  expect(result.rows.map(r=>r.employeeId)).toEqual(['old','old'])
  expect(result.range?.to).toBe('2027-01-01T00:00:00+08:00')
})
it('menolak berkas terlalu besar atau terlalu banyak baris',()=>{
  expect(()=>previewLog(machine,Buffer.alloc(512*1024+1),mappings)).toThrow(/Ukuran/)
  expect(()=>previewLog(machine,file(...Array(5001).fill(first)),mappings)).toThrow()
})
it('transfer WIB ke WITA baru sah pukul 01.00, pemetaan batal tidak menutupi pemegang baru',()=>{
  const bytes=Buffer.from(file(first.replace('23:59:59','00:59:59'),second.replace('2027-01-01T00:00','2026-12-31T01:00')).toString().replace('Jakarta','Makassar'))
  const active={...mappings[1],zone:'Asia/Makassar',startsAt:'2026-12-30T17:00:00Z'}
  const result=previewLog(machine,bytes,[active,{...active,employeeId:'old',endsAt:active.startsAt}])
  expect(result.unknown.map(r=>r.logId)).toEqual(['101'])
  expect(result.rows.map(r=>[r.logId,r.employeeId])).toEqual([['102','new']])
})
