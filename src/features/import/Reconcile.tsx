import {displayText} from '../../app/displayText'
import { forgotRule, isLate, type Punctuality } from '../attendance/summary'
import { LocalTimeField, localTimestamp } from '../schedule/TimeField'
import { useEffect, useState, type FormEvent } from 'react'
import type { Evidence, SessionResult } from '../../../supabase/functions/p208/match'
import { useAction, type Props } from '../account/account'
import { display, hours } from '../schedule/pattern'
import '../attendance/attendance.css'

type Proposal={canReview?:boolean,forgot?:boolean,id:string,at:string,author:string,reason:string,approved:boolean|null,decision:string,reviewer:string,reviewedAt:string}
type Row=Evidence['session'] & Pick<Evidence,'receipt'|'covered'> & Pick<SessionResult,'verifiedAt'> & Punctuality & {
  resolution?:{dayId:string,revision:string,outcome:'half'|'alfa',final:boolean,reason:string|null,canFinalize:boolean}|null,
  exception?:string,status:SessionResult['status']|'absent'|'excused',appeal?:string|null,
  canReport?:boolean,appealTo?:string,forgotAppeal?:boolean,name:string,retired:boolean,risk:string|null,proposals:Proposal[],
  incident:{kind:string,approved:boolean|null,at:string}|null,
}
export type Month={sessions:Row[],now:string,locks:{employeeId:string,name:string,changed:boolean}[]}
const labels={excused:'Izin disetujui',verified:'Terverifikasi',pending:'Belum dimulai',review:'Perlu diperiksa',missing:'Belum absen',absent:'Tidak absen'}

export default function Reconcile({client,account,url,today,initialDate}:Props&{url:URL,today:string,initialDate?:string}) {
  const personal=url.pathname==='/jadwal/riwayat'
  const fromHome=personal&&url.searchParams.get('dari')==='beranda'
  const daily=!personal&&account.role==='captain'
  const [date,setDate]=useState(initialDate??today)
  const requested=url.searchParams.get('bulan')??''
  const [period,choose]=useState(/^20\d\d-(0[1-9]|1[0-2])$/.test(requested)?requested:today.slice(0,7))
  const month=daily?date.slice(0,7):period
  const site=personal?null:account.outlet_id
  const [data,setData]=useState<Month|null>()
  const [version,update]=useState(0)
  function reload(){update(v=>v+1)}
  useEffect(()=>{
    let live=true
    setData(undefined)
    let timer:number
    async function load(){
      const {data,error,status}=await client.rpc('attendance_month',{site,month_start:month+'-01'})
      if(!live) return
      if(!error) setData(data)
      else if(status===0||status>=500) setData(old=>old??null)
      else {setData(null);return}
      if(error||data?.sessions.some((s:Row)=>!s.retired&&(s.status==='missing'||s.status==='pending'))){
        timer=window.setTimeout(wake,60000)
      }
    }
    function wake(){
      if(document.hidden) timer=window.setTimeout(wake,60000)
      else void load()
    }
    void load()
    return ()=>{live=false;clearTimeout(timer)}
  },[client,month,site,version])
  const loaded=!!data
  useEffect(()=>{
    if(loaded&&personal&&url.hash.startsWith('#session-')) document.getElementById(url.hash.slice(1))?.scrollIntoView({block:'center'})
  },[loaded,personal,url.hash])
  const rows=data?.sessions.filter(s=>!daily||s.workDate===date)
  return <>
    <a href={fromHome?'/hari-ini':personal?'/jadwal':'/profil/kehadiran'+(daily?'?tanggal='+date:'')}>← {fromHome?'Beranda':personal?'Jadwal saya':'Kehadiran tim'}</a>
    <h1>{personal?'Riwayat hadir':'Tinjau kehadiran'}</h1>
    <section className="team account monitor session-history">
      <div className="panel history-filter">
      {!personal&&<strong>{account.outlet}</strong>}
      {daily?<label>Tanggal kerja<input type="date" value={date} onChange={e=>setDate(e.target.value||today)}/></label>:
      <label>Bulan kerja<input type="month" value={month} onChange={e=>{if(e.target.value)choose(e.target.value)}}/></label>}
      <button className="plain" onClick={reload}>Perbarui</button>
      </div>
      {data===null?<p role="alert">Periksa koneksi dan akses outlet.</p>:!data?<p role="status">Memuat bukti…</p>:
        !rows?.length?<p>Tidak ada sesi yang diterbitkan pada {daily?'tanggal':'bulan'} ini.</p>:rows.map(s=>
          <Compare key={s.id} client={client} row={s} reload={reload} now={data.now} personal={personal} role={account.role}/>)}
    </section>
  </>
}

export function Compare({row:s,role,now,client,reload,personal=false}:Pick<Props,'client'|'reload'>&{row:Row,role:string,now:string,personal?:boolean}) {
  const {busy,error,run}=useAction()
  const [forgot,setForgot]=useState(false)
  const category=<>
    <label>Jenis sanggahan<select name="kind" defaultValue="other" onChange={e=>setForgot(e.target.value==='forgot')}>
      <option value="other">Kendala lain</option>
      <option value="forgot">Lupa absen</option>
    </select></label>
    {forgot&&<small>{forgotRule}</small>}
  </>
  function contest(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    const fields=new FormData(event.currentTarget)
    run(async()=>{
      const {error}=await client.rpc('contest_absence',{slot:s.id,forgot:fields.get('kind')==='forgot',reason:String(fields.get('reason')).trim()})
      if(error) throw 'Gagal mengirim sanggahan. Perbarui riwayat. Periksa status sesi.'
      reload()
    })
  }
  const proposal=s.proposals.at(-1)
  const pending=proposal?.approved===null
  const local=(instant:string)=>new Date(instant).toLocaleString('id-ID',{dateStyle:'medium',timeStyle:'medium',timeZone:s.zone,hourCycle:'h23'})
  function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fields=new FormData(e.currentTarget)
    const accept=(e.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='yes'
    run(async()=>{
      const result=pending?await client.rpc('decide_time',{ref:proposal.id,note:fields.get('note'),accept}):
        await client.rpc('propose_time',{site:s.outletId,slot:s.id,forgot:s.forgotAppeal||fields.get('kind')==='forgot',local_time:localTimestamp(fields),reason:String(fields.get('reason')).trim()})
      if (result.error) throw 'Perubahan belum tersimpan. Periksa jam dan hak akses. Jika bukti berubah, perbarui data sebelum menolak usulan lama.'
      reload()
    })
  }
  return <article id={'session-'+s.id} className="panel account review session-card">
    <h2>{s.name} · {display(s.workDate)} · {hours(s)}</h2>
    <p className="muted">{s.zone} · Versi {s.version}{s.retired?' · Sesi yang diganti':''}</p>
    <strong className="status-pill" data-state={s.resolution?.final?'final':s.status}>{s.resolution?.final?(s.resolution.outcome==='half'?'Split · 0,5 hari tanpa uang makan':'Alfa'):s.status==='pending'&&s.receipt?'Bukti tercatat':labels[s.status]}{s.verifiedAt&&' · '+local(s.verifiedAt)}</strong>
    {s.resolution?.final&&<p>Alasan keputusan · {s.resolution.reason}</p>}
    {s.resolution?.outcome==='half'&&!s.resolution.final&&<p>Split sementara · 0,5 hari tanpa uang makan</p>}
    {s.status==='verified'&&isLate(s)&&<p><strong>Terlambat</strong></p>}
    {s.forgotNumber?<p>Lupa absen ke-{s.forgotNumber} bulan ini{s.forgotNumber>=3&&' · Dihitung terlambat'}</p>:
      (s.forgotAppeal||proposal?.forgot||s.incident?.kind==='forgot')&&<p><strong>Lupa absen</strong> · {forgotRule}</p>}
    {s.exception&&<p>{displayText(s.exception)}</p>}
    {s.appeal&&<p role="status"><strong>{personal?'Sanggahan dikirim ke '+s.appealTo:'Sanggahan karyawan'}</strong> · {s.appeal}</p>}
    {personal&&!s.retired&&s.status==='absent'&&!s.appeal&&(
      <details className="review-action"><summary>Ajukan sanggahan kepada {s.appealTo}</summary>
        <form onSubmit={contest}><fieldset disabled={busy}>
          <p className="form-note">Sanggahan ini untuk sesi {display(s.workDate)}, {hours(s)}. {s.appealTo} akan memeriksa keterangan Anda.</p>
          {category}
          <label>Alasan sanggahan<textarea name="reason" required maxLength={500} placeholder="Jelaskan kendala dan sebutkan jam masuk Anda"/></label>
          <button className="primary">Kirim ke {s.appealTo}</button>
        </fieldset></form>
      </details>)}
    {s.status==='review'&&!s.resolution?.final&&<p>{pending||s.incident?.approved===null?'Menunggu keputusan Manager atau Owner.':'Hubungi '+(s.appealTo??'Manager')+' untuk memeriksa jam masuk.'}</p>}
    <p className="muted">QR · {s.receipt?local(s.receipt.receivedAt):'Belum ada'}</p>
    {s.receipt&&<details><summary>ID bukti QR</summary>{s.receipt.id}</details>}
    {s.incident&&<p>{s.incident.kind==='forgot'?'Lupa absen':'Laporan gangguan'} · {local(s.incident.at)} · {s.incident.approved===null?'Menunggu keputusan':s.incident.approved?'Disetujui':'Ditolak'}</p>}
    {s.proposals.map(p=><div key={p.id}>
      <strong>Usulan {p.author} · {local(p.at)}</strong>
      <p>{p.reason}</p>
      {p.reviewedAt&&<p>{p.approved?'Disetujui':'Ditolak'} oleh {p.reviewer} · {local(p.reviewedAt)} · {p.decision}</p>}
    </div>)}
    {!personal&&s.status!=='excused'&&!s.retired&&!pending&&s.incident?.approved!==null&&s.canReport&&Date.parse(now)>=Date.parse(s.end)&&
      <details className="review-action"><summary>Usulkan koreksi jam masuk</summary>
      <form onSubmit={submit}><fieldset disabled={busy}>
        <LocalTimeField label="usulan" day={s.workDate} seconds/>
        {!s.forgotAppeal&&category}
        <label>Alasan usulan<input name="reason" maxLength={500} required/></label>
        <button className="primary">Usulkan jam</button>
      </fieldset></form></details>}
    {!personal&&pending&&proposal.canReview&&<form onSubmit={submit}><fieldset disabled={busy}>
      <label>Alasan keputusan<input name="note" maxLength={500} required/></label>
      <button className="primary" value="yes" disabled={s.retired}>Sahkan usulan</button>
      <button className="plain" value="no">Tolak usulan</button>
    </fieldset></form>}
    {error&&<p role="alert">{error}</p>}
  </article>
}
