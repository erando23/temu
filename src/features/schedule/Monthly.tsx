import { useState,useEffect } from 'react'
import { useAction,type Props } from '../account/account'
import { TimeField } from './TimeField'
import './schedule.css'

export function monthDates(month:string){
  const [year,num]=month.split('-').map(Number)
  return Array.from({length:new Date(Date.UTC(year,num,0)).getUTCDate()},(_,i)=>month+'-'+String(i+1).padStart(2,'0'))
}
type Slot={start:string,end:string}
type Person={id:string,name:string,role:string,outlet:string,zone:string,days:{day:string,off:boolean|null,locked:boolean,sessions:Slot[]}[]}

export default function Monthly({client,today}:Props & {today:string}){
  const [month,setMonth]=useState(today.slice(0,7))
  const [id,select]=useState('')
  const [people,set]=useState<Person[]|null>()
  const [revision,reload]=useState(0)
  const [message,notify]=useState('')
  useEffect(()=>{
    let live=true
    set(undefined)
    void client.rpc('monthly_schedule',{month_start:month+'-01'}).then(({data,error})=>{if(live)set(error?null:data)})
    return ()=>{live=false}
  },[client,month,revision])
  const who=people?.find(p=>p.id===id)??people?.[0]
  return <section className="account panel monthly">
    <a href="/">← Beranda</a><h1>Jadwal bulanan</h1>
    <label>Bulan<input type="month" value={month} onChange={e=>{if(e.target.value){setMonth(e.target.value);notify('')}}}/></label>
    {message&&<p role="status">{message}</p>}
    {people===null?<button onClick={()=>reload(revision+1)}>Gagal memuat · Coba lagi</button>:!people?<p>Memuat…</p>:!who?<p>Belum ada akun aktif.</p>:<>
      <label>Akun<select value={who.id} onChange={e=>{select(e.target.value);notify('')}}>{people.map(p=><option key={p.id} value={p.id}>{p.name} · {p.role==='admin'?'Manager':'Purchasing'}</option>)}</select></label>
      <Editor key={who.id+month+revision} client={client} who={who} month={month} done={msg=>{notify(msg);reload(revision+1)}}/>
    </>}
  </section>
}

function Editor({client,who,month,done}:Pick<Props,'client'>&{who:Person,month:string,done:(msg:string)=>void}){
  const {busy,error,run}=useAction()
  const [off,change]=useState(who.days.filter(d=>d.off).map(d=>d.day))
  const existing=who.days.find(d=>!d.locked&&d.sessions.length)?.sessions
  const split=who.role==='admin'
  const [slots,set]=useState<Slot[]>(existing&&(!split||existing.length===2)?existing:split?[{start:'08:00',end:'12:00'},{start:'16:00',end:'20:00'}]:[{start:'08:00',end:'16:00'}])
  const dates=monthDates(month)
  return <form onSubmit={e=>{
    e.preventDefault()
    void run(async()=>{
      const result=await client.rpc('save_monthly_schedule',{person:who.id,month_start:dates[0],slots,days_off:off.filter(day=>who.days.some(d=>d.day===day&&!d.locked)),expected:who.days})
      if(result.error) throw 'Periksa urutan jam. Jika jadwal berubah, muat ulang jadwal.'
      done(who.name+' · '+result.data+' hari diperbarui.')
    })
  }}><fieldset disabled={busy}>
    <p>Anda dapat absen di semua outlet. Jam mengikuti waktu di {who.outlet} ({who.zone}).</p>
    {slots.map((slot,i)=><div key={i} className="slot times">
      {(['start','end'] as const).map(k=><TimeField key={k} label={(k==='start'?'Mulai':'Selesai')+' sesi '+(i+1)}
        end={k==='end'} value={slot[k]} change={value=>set(slots.map((s,j)=>i===j?{...s,[k]:value}:s))}/>)}
    </div>)}
    {!split&&<button type="button" className="plain" onClick={()=>set(slots.length===2?slots.slice(0,1):[...slots,{start:'17:00',end:'19:00'}])}>{slots.length===2?'Hapus sesi 2':'Tambah sesi 2'}</button>}
    <h2>Pilih hari libur</h2><p className="muted">Jam ini berlaku untuk semua hari kerja yang dapat diubah. Jadwal pada tanggal yang terkunci tetap sama.</p>
    <div className="month-dates">
      {'Sen Sel Rab Kam Jum Sab Min'.split(' ').map(d=><small key={d}>{d}</small>)}
      {who.days.map((d,i)=><button key={d.day} type="button" disabled={d.locked} aria-label={d.day} aria-pressed={off.includes(d.day)}
        style={{gridColumnStart:i?undefined:(new Date(d.day).getUTCDay()+6)%7+1}}
        className="plain" onClick={()=>change(off.includes(d.day)?off.filter(x=>x!==d.day):[...off,d.day])}>{i+1}</button>)}
    </div>
    <p>{off.length} hari libur</p>
    <button disabled={who.days.every(d=>d.locked)} className="primary">Terbitkan jadwal bulanan</button>
    {error&&<p role="alert">{error}</p>}
  </fieldset></form>
}
