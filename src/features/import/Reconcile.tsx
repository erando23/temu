import { LocalTimeField, localTimestamp } from '../schedule/TimeField'
import { useEffect, useState, type FormEvent } from 'react'
import type { Evidence, SessionResult } from '../../../supabase/functions/p208/match'
import { useAction, type Props } from '../account/account'
import { display, hours } from '../schedule/pattern'
import '../attendance/attendance.css'

type Proposal={id:string,at:string,author:string,reason:string,approved:boolean|null,decision:string,reviewer:string,reviewedAt:string}
type Row=Evidence['session'] & Pick<Evidence,'receipt'|'covered'> & Pick<SessionResult,'status'|'verifiedAt'> & {
  name:string,retired:boolean,risk:string|null,proposals:Proposal[],
  incident:{kind:string,approved:boolean|null,at:string}|null,
}
export type Month={sessions:Row[],now:string,locks:{employeeId:string,name:string,changed:boolean}[]}
const labels={verified:'Terverifikasi',pending:'Belum dimulai',review:'Perlu diperiksa',missing:'Belum ada data'}

export default function Reconcile({client,account,url,today,initialDate}:Props&{url:URL,today:string,initialDate?:string}) {
  const personal=url.pathname==='/jadwal/riwayat'
  const [sites,setSites]=useState<{id:string,name:string}[]>([])
  const daily=!personal&&account.role==='captain'
  const [date,setDate]=useState(initialDate??today)
  const requested=url.searchParams.get('bulan')??''
  const [period,choose]=useState(/^20\d\d-(0[1-9]|1[0-2])$/.test(requested)?requested:today.slice(0,7))
  const month=daily?date.slice(0,7):period
  const [site,select]=useState(personal?null:account.role==='captain'?account.outlet_id:url.searchParams.get('outlet')||account.outlet_id)
  const [data,setData]=useState<Month|null>()
  const [version,update]=useState(0)
  function reload(){update(v=>v+1)}
  useEffect(()=>{
    if (!personal && account.role!=='captain') void client.from('outlets').select('id,name').order('name')
      .then(({data})=>setSites(data??[]))
  },[account.role,personal,client])
  useEffect(()=>{
    let live=true
    setData(undefined)
    void client.rpc('attendance_month',{site,month_start:month+'-01'}).then(({data,error})=>{
      if(live) setData(error?null:data)
    })
    return ()=>{live=false}
  },[client,month,site,version])
  const rows=data?.sessions.filter(s=>!daily||s.workDate===date)
  return <>
    <a href={personal?'/jadwal':'/profil/kehadiran'+(daily?'?tanggal='+date:'')}>← {personal?'Jadwal saya':'Kehadiran tim'}</a>
    <h1>{personal?'Riwayat hadir':'Tinjau kehadiran'}</h1>
    <section className="panel team account monitor">
      {!personal&&(sites.length?<label>Outlet<select value={site??''} onChange={e=>select(e.target.value)}>
        {sites.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
      </select></label>:<strong>{account.outlet}</strong>)}
      {daily?<label>Tanggal kerja<input type="date" value={date} onChange={e=>setDate(e.target.value||today)}/></label>:
      <label>Bulan kerja<input type="month" value={month} onChange={e=>{if(e.target.value)choose(e.target.value)}}/></label>}
      <button className="plain" onClick={reload}>Perbarui</button>
      {data===null?<p role="alert">Periksa koneksi dan akses outlet.</p>:!data?<p role="status">Memuat bukti…</p>:
        !rows?.length?<p>Tidak ada sesi terbit pada {daily?'tanggal':'bulan'} ini.</p>:rows.map(s=>
          <Compare key={s.id} client={client} row={s} reload={reload} now={data.now} role={personal?'employee':account.role}/>)}
    </section>
  </>
}

function Compare({row:s,role,now,client,reload}:Pick<Props,'client'|'reload'>&{row:Row,role:string,now:string}) {
  const {busy,error,run}=useAction()
  const proposal=s.proposals.at(-1)
  const pending=proposal?.approved===null
  const local=(instant:string)=>new Date(instant).toLocaleString('id-ID',{dateStyle:'medium',timeStyle:'medium',timeZone:s.zone})
  function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fields=new FormData(e.currentTarget)
    const accept=(e.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='yes'
    run(async()=>{
      const result=pending?await client.rpc('decide_time',{ref:proposal.id,note:fields.get('note'),accept}):
        await client.rpc('propose_time',{site:s.outletId,slot:s.id,local_time:localTimestamp(fields),reason:fields.get('reason')})
      if (result.error) throw 'Belum tersimpan. Periksa jam dan akses. Jika bukti berubah, perbarui lalu tolak usulan lama.'
      reload()
    })
  }
  return <article className="account review">
    <h2>{s.name} · {display(s.workDate)} · {hours(s)}</h2>
    <p>{s.zone} · Versi {s.version}{s.retired?' · Sesi yang diganti':''}</p>
    <strong>{s.status==='pending'&&s.receipt?'Bukti tercatat':labels[s.status]}{s.verifiedAt&&' · '+local(s.verifiedAt)}</strong>
    {s.status==='review'&&<p>{pending||s.incident?.approved===null?'Menunggu keputusan Owner.':'Hubungi Captain untuk memeriksa jam masuk.'}</p>}
    <p>QR · {s.receipt?local(s.receipt.receivedAt):'Belum ada'}</p>
    {s.receipt&&<details><summary>ID bukti QR</summary>{s.receipt.id}</details>}
    {s.incident&&<p>Laporan gangguan · {local(s.incident.at)} · {s.incident.approved===null?'Menunggu keputusan':s.incident.approved?'Disetujui':'Ditolak'}</p>}
    {s.proposals.map(p=><div key={p.id}>
      <strong>Usulan {p.author} · {local(p.at)}</strong>
      <p>{p.reason}</p>
      {p.reviewedAt&&<p>{p.approved?'Disetujui':'Ditolak'} oleh {p.reviewer} · {local(p.reviewedAt)} · {p.decision}</p>}
    </div>)}
    {!s.retired&&!pending&&s.incident?.approved!==null&&role==='captain'&&Date.parse(now)>=Date.parse(s.end)&&
      <details><summary>Usulkan koreksi jam</summary>
      <form onSubmit={submit}><fieldset disabled={busy}>
        <LocalTimeField label="usulan" day={s.workDate} seconds/>
        <label>Alasan usulan<input name="reason" maxLength={500} required/></label>
        <button className="primary">Usulkan jam</button>
      </fieldset></form></details>}
    {pending&&role==='owner'&&<form onSubmit={submit}><fieldset disabled={busy}>
      <label>Alasan keputusan<input name="note" maxLength={500} required/></label>
      <button className="primary" value="yes" disabled={s.retired}>Sahkan usulan</button>
      <button className="plain" value="no">Tolak usulan</button>
    </fieldset></form>}
    {error&&<p role="alert">{error}</p>}
  </article>
}
