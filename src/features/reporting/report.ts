import {deliveredAt} from '../payroll/cashMath'
import {settleDay,type DayInput} from '../../../supabase/functions/_shared/day'
type Session={person:string,name:string,job:string,site:string,day:string,status:string,late:boolean,start:string,zone:string}
type Slip={person:string,employee:{job:string,name:string},net:number,site:string,lastSite:string,current:boolean,version:number,
  reopened?:string,events:{amount:number,kind?:string}[],days:DayInput[],rates:{meal?:number,salary?:number},joined:string,
  plan:{remaining:number}}
export type Data={sites:{id:string,name:string}[],sessions:Session[],slips?:Slip[],
  audit?:{at:string,actor:string,subject:string,action:string}[]}
type Outlet=Data['sites'][number]&{people:number,sessions:number,late:number,present:number,
  fixed?:number,variable?:number,net?:number,paid?:number,balance?:number}
const unique=(rows:Session[])=>new Set(rows.map(r=>r.person)).size
const present=(r:Session)=>r.status==='Hadir'
const late=(r:Session)=>present(r)&&r.late
export function summarize(data:Data,site='',job='',status=''){
  const sessions=data.sessions.filter(r=>(!job||r.job===job)&&(!site||site===r.site)&&
    (!status||(status==='Terlambat'?late(r):r.status===status)))
  const outlets:Outlet[]=data.sites.filter(o=>!site||site===o.id).map(o=>{
    const rows=sessions.filter(s=>s.site===o.id)
    return {...o,people:unique(rows),sessions:rows.length,present:rows.filter(present).length,late:rows.filter(late).length}
  })
  const result={outlets,sessions,people:unique(sessions),present:sessions.filter(present).length,late:sessions.filter(late).length}
  if(!data.slips)return result as typeof result & {net?:number,proofs?:string[][]}
  const proofs:string[][]=[]
  for(const o of outlets)Object.assign(o,{fixed:0,variable:0,net:0,paid:0,balance:0})
  for(const s of data.slips){
    if(!s.current||job&&s.employee.job!==job||status&&!sessions.some(r=>r.person===s.person))continue
    const home=outlets.find(o=>o.id===s.lastSite)
    const history=data.slips.filter(p=>p.person===s.person)
    const paid=deliveredAt(history)
    for(const o of outlets)o.paid!+=deliveredAt(history,o.id)
    if(home)home.balance!+=s.plan.remaining
    const cash=outlets.find(o=>o.id===s.site)
    if(cash){
      const has=(k:string)=>s.events.some(e=>e.kind===k)
      proofs.push([s.employee.name,cash.name,'v'+s.version,s.reopened?'Revisi terbuka':paid===s.net?'Lunas':paid>s.net?'Lebih bayar':'Belum lunas',
        has('signature')?'Ada':'Belum ada',has('confirm')?'Ada':'Belum ada'])
    }
    let fixed=s.net*100
    for(const day of s.days){
      const d=settleDay({...day,joined:s.joined,salary:s.rates.salary??null,mealRecipient:s.rates.meal===15000})
      const amount=Math.round(100*(d.meal+d.overtime-(d.deduction?d.deduction.numerator/d.deduction.denominator:0)))
      const outlet=outlets.find(o=>o.id===day.outletId)
      if(outlet)outlet.variable!+=amount
      fixed-=amount
    }
    if(home)home.fixed!+=fixed
  }
  let total=0
  for(const o of outlets){
    const cents=o.fixed!+o.variable!
    total+=cents
    o.net=cents/100
    o.fixed=o.fixed!/100
    o.variable=o.variable!/100
  }
  return {...result,net:total/100,proofs}
}

export function workbook(rows:(string|number)[][]){
  const escape=(v:string)=>v.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  return '<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?>'+
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Temu"><Table>'+
    rows.map(row=>'<Row>'+row.map(v=>'<Cell><Data ss:Type="'+(typeof v==='number'?'Number':'String')+'">'+escape(String(v))+'</Data></Cell>').join('')+'</Row>').join('')+
    '</Table></Worksheet></Workbook>'
}
