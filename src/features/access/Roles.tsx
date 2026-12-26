import { useEffect, useState } from 'react'
import { Check, ChevronRight, LockKeyhole, RefreshCw, X } from 'lucide-react'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Person, Outlet } from '../people/Directory'
import { useAction } from '../account/account'
import { ScheduleDialog } from '../schedule/ScheduleDialog'

type Grant={employee_id:string,outlet_id:string,custom_role:string,action:'team_roster'|'team_pay'}
const permissions={
  hours:['Outlet dan jam shift','Ubah pengaturan outlet dan jam kerja per jabatan.'],
  approval:['Persetujuan jadwal','Terbitkan, setujui, tolak, atau batalkan draf.'],
  attendance:['Aturan absensi dan QR','Atur waktu, lokasi, radius, dan layar QR.'],
  planning:['Susun jadwal tim','Buat dan terbitkan jadwal sesuai batas wewenang Captain.'],
  split:['Shift Split','Izinkan Captain ini bekerja dua sesi dalam sehari.']
}
type Right=keyof typeof permissions
const rightKeys=Object.keys(permissions) as Right[]
export type Rights=Partial<Record<Right,boolean>>
type Access={person:string,site:string,rights:Rights}
type Editor={person:Person,access:Access}
type Props={client:SupabaseClient,people:Person[],outlets:Outlet[],initialSite:string}

export function Roles({client,people,outlets,initialSite}:Props) {
  const [site,select]=useState(initialSite)
  const [records,setRecords]=useState<{access:Access[],grants:Grant[]}>()
  const [failed,fail]=useState(false)
  const [version,reload]=useState(0)
  const [editor,edit]=useState<Editor>()
  const [notice,notify]=useState('')
  const outlet=outlets.find(o=>o.id===site)??outlets[0]
  useEffect(()=>{
    let live=true
    fail(false)
    setRecords(undefined)
    Promise.all([client.rpc('outlet_access'),client.from('permissions').select('*')])
      .then(([access,grants])=>{
        if(!live) return
        if(access.error||grants.error) fail(true)
        else setRecords({access:access.data,grants:grants.data})
      })
    return ()=>{live=false}
  },[client,version])
  const refresh=(message='')=>{edit(undefined);notify(message);reload(v=>v+1)}
  if(failed) return <button className="plain" onClick={()=>refresh()}>Gagal memuat izin · Coba lagi</button>
  if(!records) return <p role="status">Memuat izin…</p>
  const active=records.access.filter(a=>a.site===outlet.id)
  const team=people.filter(p=>p.active&&p.outlet_id===outlet.id)
  return <div className="team access-page">
    <div className="panel access-picker">
      <label>Outlet<select value={outlet.id} onChange={e=>{select(e.target.value);notify('')}}>
        {outlets.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}
      </select></label>
      <button className="plain" aria-label="Muat ulang izin" onClick={()=>refresh()}><RefreshCw size={19}/></button>
    </div>
    {notice&&<p className="access-note" role="status">{notice}</p>}
    {(['admin','captain'] as const).map(role=>{
      const members=people.filter(p=>p.role===role&&active.some(a=>a.person===p.id))
      if(role==='admin') return <p key={role}>Manager dapat mengakses semua outlet. Untuk mencatat transaksi gaji tertentu, Manager perlu izin Owner.</p>
      const name='Captain'
      return <section key={role} className="panel access-group" aria-label={name}>
        <h2>{name} <span>{members.length}</span></h2>

        {!members.length&&<p className="muted">Tidak ada {name} yang dapat Anda atur di outlet ini.</p>}
        {members.map(p=>{
          const access=active.find(a=>a.person===p.id)!
          const rights=rightKeys.filter(k=>k in access.rights)
          const enabled=rights.filter(k=>access.rights[k])
          const count=enabled.length
          const summary=count===rights.length?'Semua izin aktif':count===0?'Tidak ada izin aktif':
            enabled.map(k=>permissions[k][0]).join(' · ')
          return <button key={p.id} className="access-person" onClick={()=>{notify('');edit({person:p,access})}}>
            <span><strong>{p.name}</strong><small>{p.nik} · {p.position}</small><small>{summary}</small></span>
            <span className="access-count" data-all={count===rights.length}>{count}/{rights.length} izin</span>
            <ChevronRight size={17} aria-hidden/>
          </button>
        })}
      </section>
    })}
    <p className="access-note"><LockKeyhole size={16} aria-hidden/> Hanya Owner yang mengelola penggajian dan slip gaji. Manager dapat mencatat transaksi yang diizinkan Owner.</p>
    <RosterGrants key={outlet.id} client={client} site={outlet.id} people={people} team={team}
      grants={records.grants.filter(g=>g.outlet_id===outlet.id)} refresh={refresh}/>
    {editor&&<EditRights client={client} editor={editor} outlet={outlet} close={()=>edit(undefined)} refresh={()=>refresh()}
      save={rights=>{
        setRecords({...records,access:records.access.map(a=>a===editor.access?{...a,rights}:a)})
        notify('Izin '+editor.person.name+' di '+outlet.name+' tersimpan.')
        edit(undefined)
      }}/>}
  </div>
}

function EditRights({client,editor,outlet,close,save,refresh}:{
  client:SupabaseClient,editor:Editor,outlet:Outlet,close:()=>void,save:(rights:Rights)=>void,refresh:()=>void
}){
  const {person,access}=editor
  const [rights,setRights]=useState(access.rights)
  const [stale,setStale]=useState(false)
  const {busy,error,run}=useAction()
  const keys=rightKeys.filter(k=>k in rights)
  const changed=keys.some(k=>rights[k]!==access.rights[k])
  return <ScheduleDialog close={()=>{if(!busy)close()}}>
    <form className="account access-form" onSubmit={e=>{
      e.preventDefault()
      if(!changed||stale) return
      void run(async()=>{
        const {error}=await client.rpc('set_outlet_access',{person:person.id,site:outlet.id,expected:access.rights,rights})
        if(error?.code==='40001'){setStale(true);return}
        if(error) throw 'Izin belum tersimpan. Periksa penempatan dan koneksi.'
        save(rights)
      })
    }}>
      <div className="intro">
        <div><h2 id="sheet-title">{person.name}</h2>
          <p className="muted">{person.role==='admin'?'Manager':'Captain'} · {person.nik}</p></div>
        <button type="button" className="plain" aria-label="Tutup" disabled={busy} onClick={close}><X/></button>
      </div>
      <p className="access-note">Hanya untuk outlet <strong>{outlet.name}</strong></p>
      {keys.map(k=><label key={k} className="access-toggle">
        <span>{permissions[k][0]}<small>{permissions[k][1]}</small></span>
        <input type="checkbox" role="switch" aria-label={permissions[k][0]} disabled={busy||stale}
          checked={!!rights[k]} onChange={e=>setRights({...rights,[k]:e.target.checked})}/>
      </label>)}
      {error&&<p role="alert">{error}</p>}
      {stale?<><p role="alert">Izin berubah. Muat ulang izin sebelum mengubahnya.</p>
        <button type="button" className="primary" onClick={refresh}>Muat ulang izin</button></>:
        <button className="primary" disabled={busy||!changed}><Check size={18} aria-hidden/>Simpan izin</button>}
      <button type="button" className="plain" disabled={busy} onClick={close}>Batal</button>
    </form>
  </ScheduleDialog>
}

function RosterGrants({client,site,people,team,grants,refresh}:{
  client:SupabaseClient,site:string,people:Person[],team:Person[],grants:Grant[],refresh:(message:string)=>void
}){
  const {busy,error,run}=useAction()
  function change(g:Grant,enabled:boolean){
    void run(async()=>{
      const {error}=await client.rpc('set_permission',{person:g.employee_id,site,
        label:g.custom_role,capability:g.action,enabled})
      if(error) throw 'Izin belum berubah. Periksa penempatan karyawan. Coba lagi.'
      refresh(enabled?'Akses daftar tim diberikan.':'Izin tambahan dicabut.')
    })
  }
  const eligible=team.filter(p=>p.role==='employee'&&p.status!=='Terjadwal'&&
    !grants.some(g=>g.employee_id===p.id&&g.action==='team_roster'))
  return <details className="panel roster-grants">
    <summary>Akses tambahan karyawan</summary>
    {grants.map(g=><div className="team-row" key={JSON.stringify(g)}>
      <span>{people.find(p=>p.id===g.employee_id)?.name} · {g.custom_role}<br/>
        <small>{g.action==='team_pay'?'Izin lama · tidak berlaku':'Daftar tim'}</small></span>
      <button type="button" disabled={busy} onClick={()=>change(g,false)}>Cabut</button>
    </div>)}
    {eligible.length>0?<form className="team" onSubmit={e=>{
      e.preventDefault()
      const fields=new FormData(e.currentTarget)
      change({employee_id:String(fields.get('person')),outlet_id:site,action:'team_roster',
        custom_role:String(fields.get('label')).trim()||'Daftar tim'},true)
    }}>
      <label>Karyawan<select name="person" required defaultValue="">
        <option value="" disabled>Pilih karyawan</option>
        {eligible.map(p=><option key={p.id} value={p.id}>{p.name} · {p.nik}</option>)}
      </select></label>
      <label>Nama peran (opsional)<input name="label" maxLength={48} placeholder="Daftar tim"/></label>
      <button className="primary" disabled={busy}>Izinkan akses ke daftar tim</button>
    </form>:<p className="muted">Tidak ada karyawan lain yang dapat diberi izin.</p>}
    {error&&<p role="alert">{error}</p>}
  </details>
}
