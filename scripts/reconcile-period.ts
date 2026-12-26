import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
export type Comparison={employeeId:string,component:string,legacy:number,temu:number,reason?:string,approvedBy?:string}
export function unexplained(rows:Comparison[]){
  if(!Array.isArray(rows)||!rows.length)throw Error('Rekap kosong')
  const keys=new Set<string>(),open=new Set<string>()
  for(const row of rows){
    if(!row.employeeId?.trim()||!row.component?.trim()||![row.legacy,row.temu].every(Number.isFinite))
      throw Error('Data per orang dan komponen wajib lengkap')
    const key=JSON.stringify([row.employeeId.trim(),row.component.trim()])
    if(keys.has(key))throw Error('Komponen ganda')
    keys.add(key)
    if(row.legacy!==row.temu&&(!row.reason?.trim()||!row.approvedBy?.trim()))open.add(row.employeeId)
  }
  return [...open]
}
export type Pilot={period:string,outlet:string,roster:string[],components:string[],rows:Comparison[],
  rightsReviewed:boolean,deductionsReviewed:boolean,restorePassed:boolean,ownerApproval:string}
export function reconcile(p:Pilot){
  const open=unexplained(p.rows)
  if(!/^20\d\d-(0[1-9]|1[0-2])$/.test(p.period)||!p.outlet?.trim()||!p.roster?.length||!p.components?.length)
    throw Error('Periode, outlet, daftar orang dan komponen wajib diisi')
  const missing=p.roster.filter(id=>p.components.some(c=>!p.rows.some(r=>r.employeeId===id&&r.component===c)))
  const extra=p.rows.filter(r=>!p.roster.includes(r.employeeId)||!p.components.includes(r.component))
  const ready=!open.length&&!missing.length&&!extra.length&&p.rightsReviewed===true&&p.deductionsReviewed===true&&
    p.restorePassed===true&&!!p.ownerApproval?.trim()
  return {open,missing,extra:extra.length,ready}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const result=reconcile(JSON.parse(readFileSync(process.argv[2],'utf8')))
  console.log(JSON.stringify(result))
  if(!result.ready)process.exitCode=1
}
