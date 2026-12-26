import type { Id, Instant } from '../_shared/types.ts'

export type Mapping={
  machineId:Id, outletId:Id, zone:string, localId:string, employeeId:Id,
  placementId:Id, startsAt:Instant, endsAt:Instant|null
}
type Transaction={
  line:number, logId:string, localId:string, occurredAt:Instant,
  verification:'FP'|'PIN'|'CARD'|'UNKNOWN'
}
export type ImportPreview={
  zone:string, rows:(Transaction & {employeeId:Id,outletId:Id,placementId:Id,review:boolean})[],
  duplicates:number[], unknown:Transaction[], invalid:number[], range:{from:Instant,to:Instant}|null
}

// Bind the confirmation to the original bytes and dated assignments, including cancelled links.
export async function previewDigest(bytes:Uint8Array,mappings:Mapping[]) {
  const links=mappings.map(m=>[m.machineId,m.localId,m.outletId,m.zone,m.placementId,m.employeeId,m.startsAt,m.endsAt])
  const suffix=new TextEncoder().encode(JSON.stringify(links))
  const data=new Uint8Array(bytes.length+1+suffix.length)
  data.set(bytes)
  data.set(suffix,bytes.length+1)
  const hash=await crypto.subtle.digest('SHA-256',data)
  return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
}

// Strict synthetic interchange only. The device format awaits an anonymized export.
export const maxBytes=512*1024
const offsets=new Map([['Asia/Jakarta','+07:00'],['Asia/Makassar','+08:00'],['Asia/Jayapura','+09:00']])
const transaction=/^([0-9]{1,20})\t([0-9]{1,16})\t(20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d)\t(FP|PIN|CARD|UNKNOWN|)$/

export function previewLog(machineId:Id,bytes:Uint8Array,mappings:Mapping[]):ImportPreview {
  if (!bytes.length || bytes.length>maxBytes) throw Error('Ukuran berkas tidak sesuai.')
  const [header,...lines]=new TextDecoder('utf-8',{fatal:true}).decode(bytes).split(/\r?\n/)
  if (lines.at(-1)==='') lines.pop()
  const zone=header.split('\t')[2]
  const offset=offsets.get(zone)
  const selected=mappings.filter(m=>m.machineId===machineId)
  if (!offset || header!=='TEMU-TEST-1\t'+machineId+'\t'+zone || selected.some(m=>m.zone!==zone))
    throw Error('Periksa format uji, mesin, dan zona waktu outlet.')
  if (!lines.length || lines.length>5000) throw Error('Gunakan 1–5.000 transaksi uji.')
  const result:ImportPreview={zone,rows:[],duplicates:[],unknown:[],invalid:[],range:null}
  const unique=new Map<string,Transaction>()
  const conflicts=new Set<string>()
  for (const [i,text] of lines.entries()) {
    const line=i+2
    const parsed=transaction.exec(text)
    if (!parsed) throw Error('Berkas tidak berisi transaksi uji. Periksa baris '+line+'.')
    const [,logId,localId,time,method]=parsed
    const utc=Date.parse(time+'Z')
    if (!Number.isFinite(utc) || new Date(utc).toISOString().slice(0,19)!==time) {
      result.invalid.push(line)
      continue
    }
    const previous=unique.get(logId)
    if (previous) {
      if (text===lines[previous.line-2]) result.duplicates.push(line)
      else {
        if (!conflicts.has(logId)) result.invalid.push(previous.line)
        conflicts.add(logId)
        result.invalid.push(line)
      }
    } else unique.set(logId,{line,logId,localId,occurredAt:time+offset,verification:(method||'UNKNOWN') as Transaction['verification']})
  }
  for (const row of unique.values()) {
    const {line,logId,occurredAt,localId,verification}=row
    if (conflicts.has(logId)) continue
    const instant=Date.parse(occurredAt)
    const matches=selected.filter(m=>m.localId===localId && Date.parse(m.startsAt)<=instant &&
      (m.endsAt===null || instant<Date.parse(m.endsAt)))
    if (matches.length>1) { result.invalid.push(line); continue }
    const {from,to}=result.range??{from:occurredAt,to:occurredAt}
    result.range={from:occurredAt<from?occurredAt:from,to:occurredAt>to?occurredAt:to}
    if (!matches.length) result.unknown.push(row)
    else {
      const {employeeId,outletId,placementId}=matches[0]
      result.rows.push({...row,employeeId,outletId,placementId,review:verification!=='FP'})
    }
  }
  return result
}
