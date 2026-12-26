import { Clock3, Moon, Pencil, Split, Sun, X } from 'lucide-react'
import { ScheduleDialog } from './ScheduleDialog'
import type { Outlet } from '../people/Directory'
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
export function slotsFor(templates:Template[],job:string,choice:Choice,production=false):Shift['sessions']|undefined {
  if(choice==='off') return []
  if(production) return choice==='long'?[{start:'08:30',end:'15:30',theme:'Rimbun'}]:undefined
  return (templates.find(t=>t.choice===choice&&t.job===job)??templates.find(t=>t.choice===choice&&!t.job))?.slots
}
export const ranges=(slots:Shift['sessions'])=>slots.map(s=>
  (s.start+'–'+s.end).replaceAll(':','.')+(s.end<s.start?' (hari berikutnya)':'')
).join(' · ')

const zones:Record<string,string>={'Asia/Jakarta':'WIB','Asia/Makassar':'WITA','Asia/Jayapura':'WIT'}
const hour=(value:string)=>value.slice(0,5).replace(':','.')

function OutletFields({site}:{site?:Outlet}) {
  return <>
    <label>Nama outlet<input name="label" required defaultValue={site?.name} maxLength={80}/></label>
    <label>Zona waktu<select name="zone" defaultValue={site?.time_zone??'Asia/Jakarta'}>
      {Object.entries(zones).map(([id,label])=><option key={id} value={id}>{label}</option>)}
    </select></label>
    <div className="slot times">
      <TimeField name="opening" label="Buka" value={site?hour(site.opens_at):''}/>
      <TimeField name="closing" label="Tutup" value={site?hour(site.closes_at):''} end/>
    </div>
  </>
}

function outletData(form:HTMLFormElement) {
  const fields=Object.fromEntries(new FormData(form)) as Record<string,string>
  return {...fields,opening:fields.opening.replace('.',':'),closing:fields.closing.replace('.',':')} as Record<string,string>
}

export function AddOutlet({client,created}:{client:Props['client'],created:(id:string)=>void}) {
  const [open,show]=useState(false)
  return <>
    <button className="plain" onClick={()=>show(true)}>Tambah outlet</button>
    {open&&<NewOutlet client={client} close={()=>show(false)} created={created}/>}
  </>
}

function NewOutlet({client,created,close}:{client:Props['client'],created:(id:string)=>void,close:()=>void}) {
  const {busy,error,run}=useAction()
  return <ScheduleDialog close={()=>{if(!busy)close()}}>
    <form className="account" onSubmit={e=>{
      e.preventDefault()
      const fields=outletData(e.currentTarget)
      void run(async()=>{
        if(!fields.label.trim()) throw 'Isi nama outlet.'
        const {data,error}=await client.rpc('create_outlet',fields)
        if(error) throw error.code==='P0001'?error.message:'Data outlet belum tersimpan. Periksa hak akses dan koneksi.'
        created(data)
        close()
      })
    }}>
      <div className="intro"><h2 id="sheet-title">Tambah outlet</h2>
        <button className="plain" type="button" aria-label="Tutup formulir" disabled={busy} onClick={close}><X/></button>
      </div>
      <OutletFields/>
      <p className="muted">Jam shift belum diatur. Atur jam shift setelah menyimpan outlet.</p>
      {error&&<p role="alert">{error}</p>}
      <button className="primary" disabled={busy}>Simpan outlet</button>
    </form>
  </ScheduleDialog>
}

export function OutletSettings({site,client,refresh}:{site:Outlet,client:Props['client'],refresh:()=>void}) {
  const [loading,setLoading]=useState(false)
  const [business,setBusiness]=useState<{name:string,nik_prefix:string}>()
  const [notice,setNotice]=useState('')
  const {busy,error,run}=useAction()
  const close=()=>{if(!busy)setBusiness(undefined)}
  function open() {
    setNotice('')
    setLoading(true)
    void run(async()=>{
      const {data,error}=await client.from('businesses').select('name,nik_prefix').single()
      if(error) throw 'Gagal memuat data bisnis. Coba lagi.'
      setBusiness(data)
    }).finally(()=>setLoading(false))
  }
  const start=hour(site.opens_at),end=hour(site.closes_at)
  return <>
    <div className="outlet-hours">
      <div><small>Jam operasional</small>
        <strong>{start}–{end} · {zones[site.time_zone]}{end<start?' (hari berikutnya)':''}</strong>
      </div>
      <button className="plain" disabled={busy} onClick={open}><Pencil size={15} aria-hidden/>Ubah data outlet</button>
    </div>
    {notice&&<p role="status">{notice}</p>}
    {!business&&!loading&&error&&<p role="alert">{error}</p>}
    {business&&<ScheduleDialog close={close}>
      <form className="account" onSubmit={e=>{
        e.preventDefault()
        const fields=outletData(e.currentTarget)
        void run(async()=>{
          if(!fields.label.trim()||!fields.business_name.trim()) throw 'Isi nama outlet dan nama bisnis.'
          const {error}=await client.rpc('configure_outlet',{...fields,site:site.id})
          if(error) throw 'Data outlet belum tersimpan. Periksa nama, zona waktu, dan koneksi.'
          setBusiness(undefined)
          setNotice('Data outlet tersimpan. Acuan jam shift tidak berubah.')
          refresh()
        })
      }}>
        <div className="intro"><h2 id="sheet-title">Ubah data outlet</h2>
          <button className="plain" type="button" aria-label="Tutup formulir" disabled={busy} onClick={close}><X/></button>
        </div>
        <OutletFields site={site}/>
        <p className="muted">Jam operasional terpisah dari jam shift.</p>
        <details className="repeat-days" onInvalidCapture={e=>{e.currentTarget.open=true}}>
          <summary>Data bisnis · semua outlet</summary>
          <div className="account">
            <label>Nama bisnis<input name="business_name" required defaultValue={business.name} maxLength={80}/></label>
            <label>Awalan NIK berikutnya<input name="prefix" required defaultValue={business.nik_prefix} pattern="[A-Za-z0-9]{1,8}"/></label>
          </div>
        </details>
        {error&&<p role="alert">{error}</p>}
        <button className="primary" disabled={busy}>Simpan outlet</button>
      </form>
    </ScheduleDialog>}
  </>
}

type Settings={site:Outlet,templates:Template[],members:Member[],session:Props,reload:()=>void,refreshing:boolean}
export function ShiftHours({site,templates,members,session,reload,refreshing}:Settings) {
  const [job,selectJob]=useState('')
  const [choice,selectChoice]=useState<Choice>()
  const [notice,setNotice]=useState('')
  const jobs=new Map(members.map(m=>[m.job,m.position]))
  // Set hours before the first person in a standard position joins the outlet.
  for(const title of ['Captain','Kasir','Front Runner','Staff Kitchen','Kitchen SPV']) jobs.set(title.toLowerCase(),title)
  for(const t of templates) if(t.job&&!jobs.has(t.job)) jobs.set(t.job,t.job)
  const options:Choice[]=job==='kitchen spv'?['long']:job&&job!=='captain'?['regular','night','long']:['regular','night','long','split']
  const own=(id:Choice)=>templates.some(t=>t.job===job&&t.choice===id)
  const name=jobs.get(job)??'Acuan outlet'
  return <section className="panel account job-hours">
    <label>Jabatan<select value={job} onChange={e=>{selectJob(e.target.value);setNotice('')}}>
      <option value="">Semua jabatan · acuan outlet</option>
      {[...jobs].sort((a,b)=>a[1].localeCompare(b[1],'id')).map(([id,title])=><option key={id} value={id}>{title}</option>)}
    </select></label>
    {notice&&<p role="status">{notice}</p>}
    <div className="template-list">{options.map(id=>{
      const slots=slotsFor(templates,job,id)
      const Icon=icons[id]
      return <button type="button" key={id} disabled={refreshing} onClick={()=>{selectChoice(id);setNotice('')}}>
        <span className="kind-icon"><Icon size={18} aria-hidden/></span>
        <span><strong>{labels[id]}</strong>
          {job&&own(id)?<small className="custom-hours">Khusus</small>:job&&slots?<small>Ikuti jam outlet</small>:id==='split'&&!job&&<small>Captain</small>}
        </span>
        <span className="hour-value">{slots?slots.map((s,i)=><span key={i}>{ranges([s])}</span>):'Belum diatur'}</span>
        <Pencil size={15} aria-hidden/>
      </button>
    })}</div>
    <p className="muted">{job?'Jam khusus hanya berlaku untuk jabatan ini.':'Jabatan tanpa jam khusus mengikuti jam acuan outlet.'}</p>
    {choice&&<HourEditor site={site} client={session.client} job={job} choice={choice} title={name}
      current={slotsFor(templates,job,choice)} custom={!!job&&own(choice)}
      base={slotsFor(templates,'',choice)} close={()=>selectChoice(undefined)}
      saved={message=>{setNotice(message);selectChoice(undefined);reload()}}/>}
  </section>
}

const icons={regular:Sun,night:Moon,long:Clock3,split:Split,off:Moon}
function HourEditor({site,client,job,choice,title,current,custom,base,close,saved}:{
  site:Outlet,client:Props['client'],job:string,choice:Choice,title:string,
  current?:Shift['sessions'],custom:boolean,base?:Shift['sessions'],close:()=>void,saved:(message:string)=>void
}) {
  const {busy,error,run}=useAction()
  function save(slots:{start:string,end:string}[]|null) {
    void run(async()=>{
      const {error}=await client.rpc('set_shift_hours',{site:site.id,job,choice,slots})
      if(error) throw error.code==='P0001'?error.message:'Perubahan belum tersimpan. Periksa hak akses dan koneksi.'
      saved(slots?labels[choice]+' tersimpan. Jadwal yang sudah terbit tetap berlaku.':base?'Kembali mengikuti jam acuan outlet.':'Jam khusus dihapus. Acuan outlet belum diatur.')
    })
  }
  return <ScheduleDialog close={()=>{if(!busy)close()}}>
    <form className="account" onSubmit={e=>{
      e.preventDefault()
      const fields=new FormData(e.currentTarget)
      const time=(key:string)=>String(fields.get(key)).replace('.',':')
      save(Array.from({length:choice==='split'?2:1},(_,i)=>({start:time('start'+i),end:time('end'+i)})))
    }}>
      <div className="intro">
        <div><h2 id="sheet-title">{labels[choice]} · {title}</h2>
          <p className="muted">{site.name} · {zones[site.time_zone]}</p></div>
        <button type="button" className="plain" aria-label="Tutup formulir" disabled={busy} onClick={close}><X/></button>
      </div>
      {job&&<p className="base-hours">Acuan outlet · {base?ranges(base):'Belum diatur'}</p>}
      {choice==='split'&&<p className="muted">Dua sesi untuk Captain dengan izin Split.</p>}
      {Array.from({length:choice==='split'?2:1},(_,i)=><div className="slot times" key={i}>
        <TimeField label={'Mulai sesi '+(i+1)} name={'start'+i} value={current?.[i].start??''}/>
        <TimeField label={'Selesai sesi '+(i+1)} name={'end'+i} value={current?.[i].end??''} end/>
      </div>)}
      <p className="muted">Ketik 0830 untuk pukul 08.30. Jika jam selesai lebih awal dari jam mulai, sesi berakhir keesokan harinya.</p>
      {error&&<p role="alert">{error}</p>}
      <button className="primary" disabled={busy}>Simpan jam</button>
      {custom&&<button className="plain" type="button" disabled={busy} onClick={()=>{
        if(base||confirm('Acuan outlet belum diatur. Hapus jam khusus ini?')) save(null)
      }}>{base?'Ikuti jam outlet':'Hapus jam khusus'}</button>}
    </form>
  </ScheduleDialog>
}
