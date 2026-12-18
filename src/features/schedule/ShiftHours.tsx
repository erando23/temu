import { TimeField } from './TimeField'
import { useState } from 'react'
import type { Shift } from './pattern'
import { useAction, type Props } from '../account/account'

export const labels={regular:'Pagi',night:'Malam',long:'Full',split:'Split',off:'Libur'}
export type Choice=keyof typeof labels
export type Template={job:string,choice:Choice,slots:Shift['sessions']}
export type Member={id:string,name:string,position:string,captain:boolean,job:string,kinds:Shift['kind'][]}
export function choiceOf(s:Shift):Choice {
  if(s.kind==='regular'&&s.sessions[0]?.theme==='Senja') return 'night'
  return s.kind==='leave'?'off':s.kind
}
export function slotsFor(templates:Template[],job:string,choice:Choice) {
  if(choice==='off') return []
  return (templates.find(t=>t.choice===choice&&t.job===job)??templates.find(t=>t.choice===choice&&!t.job))?.slots
}
export const ranges=(slots:Shift['sessions'])=>slots.map(s=>
  (s.start+'–'+s.end).replaceAll(':','.')+(s.end<s.start?' (+1 hari)':'')
).join(' · ')

type Settings={site:string,templates:Template[],members:Member[],session:Props,reload:()=>void}
export function ShiftHours({site,templates,members,session,reload}:Settings) {
  const [job,selectJob]=useState('')
  const [choice,selectChoice]=useState<Choice>('regular')
  const [notice,setNotice]=useState('')
  const {busy,error,run}=useAction()
  const jobs=new Map(members.map(m=>[m.job,m.captain?'Captain':m.job==='staff kitchen'?'Staff Kitchen':m.position]))
  for(const t of templates) if(t.job&&!jobs.has(t.job)) jobs.set(t.job,t.job)
  const options:Choice[]=job==='kitchen spv'?['long']:job&&job!=='captain'?['regular','night','long']:['regular','night','long','split']
  const own=(id:Choice)=>templates.some(t=>t.job===job&&t.choice===id)
  const current=slotsFor(templates,job,choice)
  function save(slots:{start:string,end:string}[]|null) {
    setNotice('')
    void run(async()=>{
      const {error}=await session.client.rpc('set_shift_hours',{site,job,choice,slots})
      if(error) throw error.code==='P0001'?error.message:'Belum tersimpan. Periksa akses dan koneksi.'
      setNotice(slots?'Jam shift tersimpan. Jadwal terbit tetap berlaku.':'Kembali mengikuti jam outlet.')
      reload()
    })
  }
  return <div className="roster-grid">
    <section className="panel account">
      <h2>Acuan jam kerja</h2>
      <label>Berlaku untuk<select disabled={busy} value={job} onChange={e=>{
        selectJob(e.target.value)
        selectChoice(e.target.value==='kitchen spv'?'long':'regular')
        setNotice('')
      }}>
        <option value="">Semua jabatan di outlet</option>
        {[...jobs].map(([id,name])=><option key={id} value={id}>{name}</option>)}
      </select></label>
      <div className="template-list">{options.map(id=>{
        const slots=slotsFor(templates,job,id)
        return <button type="button" key={id} disabled={busy} aria-pressed={id===choice} onClick={()=>{selectChoice(id);setNotice('')}}>
          <strong>{labels[id]}</strong><span>{slots?ranges(slots):'Belum diatur'}
            <small>{job&&own(id)?'Khusus jabatan':'Acuan outlet'}</small></span>
        </button>
      })}</div>
      <p className="muted">Jam khusus jabatan berlaku lebih dulu. Split hanya untuk Captain yang sudah mendapat izin.</p>
    </section>
    <form className="panel account" onSubmit={e=>{
      e.preventDefault()
      const fields=new FormData(e.currentTarget)
      const time=(key:string)=>String(fields.get(key)).replace('.',':')
      save(Array.from({length:choice==='split'?2:1},(_,i)=>({start:time('start'+i),end:time('end'+i)})))
    }}>
      <h2>{labels[choice]} · {jobs.get(job)??'Semua jabatan'}</h2>
      <label>Jenis shift<select disabled={busy} value={choice} onChange={e=>{selectChoice(e.target.value as Choice);setNotice('')}}>
        {options.map(id=><option key={id} value={id}>{labels[id]}</option>)}
      </select></label>
      <div className="account" key={job+choice+JSON.stringify(current)}>
        {Array.from({length:choice==='split'?2:1},(_,i)=><div className="slot times" key={i}>
          <TimeField label={'Mulai sesi '+(i+1)} name={'start'+i} value={current?.[i].start??''}/>
          <TimeField label={'Selesai sesi '+(i+1)} name={'end'+i} value={current?.[i].end??''} end/>
        </div>)}
      </div>
      <p className="muted">Ketik 0830 untuk 08.30. Gunakan 24.00 untuk akhir hari. Jam selesai lebih awal berarti selesai esok hari.</p>
      {error&&<p role="alert">{error}</p>}
      {notice&&<p role="status">{notice}</p>}
      <button className="primary" disabled={busy}>Simpan jam</button>
      {job&&own(choice)&&<button className="plain" type="button" disabled={busy} onClick={()=>save(null)}>Ikuti jam outlet</button>}
    </form>
  </div>
}
