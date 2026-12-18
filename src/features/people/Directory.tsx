import { display } from '../schedule/pattern'
import { TimeField } from '../schedule/TimeField'
import { ReviewAccount } from '../account/Profile'
import { createContext, useContext, useEffect, useState, type FormEvent } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ChevronRight, Eye, EyeOff, Pencil, Search, CalendarCheck, CalendarDays, Clock3, ClipboardCheck, KeyRound, QrCode, Store, UserRoundPlus, UsersRound } from 'lucide-react'
import { Roles, type Permission } from '../access/Roles'
import { loginEmail } from '../../../supabase/functions/_shared/phone'
import type { DateKey, Id } from '../../../supabase/functions/_shared/types'
import './directory.css'

export const TeamRoute = createContext<URL | null>(null)
const root = '/profil/tim'
const roles = {employee:'Karyawan', captain:'Captain', admin:'Admin', owner:'Owner'}
const titles = { '': 'Karyawan', outlet:'Outlet', detail:'Detail karyawan', edit:'Edit karyawan', baru:'Tambah karyawan',
  pindah:'Pindah outlet', status:'Resign dan rekrut ulang', akses:'Hak akses' }

export type Person = {
  id: Id, name: string, position: string, role: keyof typeof roles, active: boolean, nik: string,
  status: string, outlet_id: Id, service_from: DateKey, starts_on: DateKey
}
export type Outlet = {
  id: Id, name: string, time_zone: string, opens_at: string, closes_at: string
}
type Props = {client: SupabaseClient, role: string, canReadRoster?: boolean}
type Records = {
  people: Person[], outlets: Outlet[], grants: Permission[], self: Id,
  home:string, pending:{person:string,profile:boolean,device:boolean}[]
  business: {name: string, nik_prefix: string}
}
const localDay = (zone: string) => new Date().toLocaleDateString('sv-SE', {timeZone:zone})
const to = (page: string, person: Id) => root + '/' + page + '?id=' + person

const canEdit=(p:Person,self:string,role:string)=>p.id!==self&&p.role!=='owner'&&
  (role==='owner'||role==='admin'&&p.role!=='admin')
const initials=(name:string)=>name.trim().split(/\s+/).map(w=>w[0]).join('').slice(0,2).toUpperCase()

export function Directory({client,role,canReadRoster}: Props) {
  const url = useContext(TeamRoute)
  const manager = role === 'owner' || role === 'admin'
  const page = url?.pathname.slice(root.length+1) as keyof typeof titles
  if (!manager && role !== 'captain' && !(role === 'employee' && canReadRoster)) return url ? <h1>Akses dibatasi</h1> : null
  if (!url) return <section className="panel team-links">
    <h2><UsersRound size={21} aria-hidden/> Tim</h2>
    {(manager || role==='captain')&&<a href="/profil/kehadiran">{role==='owner'&&<QrCode aria-hidden/>}Kehadiran tim</a>}
    {manager&&<a href="/profil/rekonsiliasi">{role==='owner'&&<CalendarCheck aria-hidden/>}Rekap absensi</a>}
    <a href={root}>{role==='owner' && <UsersRound aria-hidden/>}Karyawan</a>
    {(manager || role==='captain')&&<a href="/jadwal/tim">{role==='owner'&&<CalendarDays aria-hidden/>}Jadwal tim</a>}
    {manager && <><a href={root + '/baru'}>{role==='owner' && <UserRoundPlus aria-hidden/>}Akun baru</a><a href={root + '/outlet'}>{role==='owner' && <Store aria-hidden/>}Outlet</a></>}
    {manager&&<><a href="/jadwal/jam"><Clock3 aria-hidden/>Jam shift</a>
      <a href="/jadwal/persetujuan"><ClipboardCheck aria-hidden/>Persetujuan jadwal</a></>}
    {manager&&<a href="/profil/aturan-absensi">{role==='owner'&&<QrCode aria-hidden/>}Aturan absensi</a>}
    {role === 'owner' && <a href={root + '/akses'}><KeyRound aria-hidden/>Hak akses</a>}
  </section>
  if ((!manager && page) || (page === 'akses' && role !== 'owner')) return <h1>Akses dibatasi</h1>
  const origin=url.searchParams.get('outlet')??''
  const resigned=url.searchParams.get('resign')==='1'
  const back=origin?'?outlet='+encodeURIComponent(origin)+(resigned?'&resign=1':''):''
  return <>
    <a href={page ? root+back : '/'}>← {page ? 'Karyawan' : 'Beranda'}</a>
    <h1>{titles[page]}</h1>
    <Team client={client} role={role} page={page} id={url.searchParams.get('id')} origin={origin} resigned={resigned}/>
  </>
}

function PeopleList({records,role,initialSite,resigned}:{
  records:Records,role:string,initialSite:string,resigned:boolean
}) {
  const {outlets,people,self,pending}=records
  const [site,select]=useState(initialSite==='all'?'all':outlets.find(o=>o.id===initialSite)?.id??records.home)
  const [active,setActive]=useState(!resigned)
  const [search,find]=useState('')
  const scoped=people.filter(p=>site==='all'||p.outlet_id===site)
  const count=scoped.filter(p=>p.active).length
  const needle=search.trim().toLocaleLowerCase('id')
  const rows=scoped.filter(p=>p.active===active&&[p.name,p.position,p.nik,roles[p.role]].some(v=>v.toLocaleLowerCase('id').includes(needle)))
  const context='&outlet='+site+(active?'':'&resign=1')
  return <section className="panel team people" aria-label="Daftar karyawan">
    <div className="people-toolbar">
      <label>Outlet<select value={site} onChange={e=>{select(e.target.value);find('')}}>
        <option value="all">Semua outlet</option>
        {outlets.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}
      </select></label>
      <a className="primary" href={root+'/baru?outlet='+site} aria-label="Tambah karyawan"><UserRoundPlus size={17} aria-hidden/>Tambah</a>
    </div>
    <label className="people-search"><Search size={18} aria-hidden/>
      <input type="search" aria-label="Cari karyawan" value={search} onChange={e=>find(e.target.value)} placeholder="Nama, NIK, atau jabatan"/>
    </label>
    <div className="people-tabs" role="group" aria-label="Status karyawan">
      <button aria-pressed={active} onClick={()=>setActive(true)}>Aktif · {count}</button>
      <button aria-pressed={!active} onClick={()=>setActive(false)}>Resign · {scoped.length-count}</button>
    </div>
    {!rows.length&&<p className="muted">{needle?'Tidak ada hasil pencarian.':'Tidak ada karyawan dengan status ini.'}</p>}
    <div>
      {rows.map(p=>{
        const review=pending.find(r=>r.person===p.id)
        return <div className="people-row" key={p.id}>
          <a className="person-link" aria-label={p.name} aria-describedby={'job-'+p.id} href={to('detail',p.id)+context}>
            <span className="monogram" aria-hidden>{initials(p.name)}</span>
            <span><strong>{p.name}</strong>
              <small id={'job-'+p.id}>{p.position} · {p.nik}</small>
              {site==='all'&&<small>{outlets.find(o=>o.id===p.outlet_id)?.name}</small>}
              {p.role!=='employee'&&<em>{roles[p.role]}</em>}
              {p.active&&p.status!=='Aktif'&&<em>{p.status}</em>}
              {review&&<em>Periksa {[review.profile&&'profil',review.device&&'perangkat'].filter(Boolean).join(' & ')}</em>}
            </span>
          </a>
          {p.active&&canEdit(p,self,role)?
            <a className="person-pencil" href={to('edit',p.id)+context} aria-label={'Edit '+p.name} aria-describedby={'job-'+p.id}><Pencil size={17} aria-hidden/></a>:
            <ChevronRight className="row-arrow" size={17} aria-hidden/>}
        </div>
      })}
    </div>
  </section>
}

function Team({client,role,page,id,origin,resigned}: Props & {page:keyof typeof titles, id:string|null,origin:string,resigned:boolean}) {
  const [records, setRecords] = useState<Records>()
  const [version, reload] = useState(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [visible,showPassword]=useState(false)
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState(page==='baru'?origin:'')
  const [chosenDate, setChosenDate] = useState<string>()
  const manager = role === 'admin' || role === 'owner'
  useEffect(() => {
    let cancelled = false
    async function load() {
      const [people, outlets, business, grants, account, inbox] = await Promise.all([
        manager ? client.rpc('directory') : client.from('employees').select('id,name,position,role'),
        client.from('outlets').select('*').order('name'),
        client.from('businesses').select('name,nik_prefix').single(),
        page==='akses'&&role==='owner' ? client.from('permissions').select('*') : {data:[],error:null},
        client.rpc('my_account').single<{id:Id,role:string,outlet_id:Id}>(),
        manager&&!page?client.rpc('account_inbox'):{data:[]},
      ])
      if (cancelled) return
      if (people.error || outlets.error || business.error || grants.error || account.error ||
        !outlets.data?.length || account.data?.role !== role) {
        setError('Data tim belum tersedia. Periksa koneksi atau masuk kembali.')
        return
      }
      if (role==='employee') {
        const {data} = await client.rpc('can_access', {
          action:'team_roster', outlet_id:account.data.outlet_id, subject_id:account.data.id,
        })
        if (cancelled) return
        if (data !== true) {
          setError('Akses dibatasi.')
          return
        }
      }
      setRecords({people:people.data,outlets:outlets.data,business:business.data!,grants:grants.data!,self:account.data.id,
        home:account.data.outlet_id,pending:inbox.data??[]})
    }
    load().catch(() => { if (!cancelled) setError('Gagal memuat tim. Periksa koneksi.') })
    return () => { cancelled = true }
  }, [client, role, manager, version, page])

  if (!records) return error ? <p role="alert">{error}</p> : <p role="status">Memuat tim…</p>
  const {people, outlets, business, grants, self} = records
  const person = people.find(p => p.id === id)
  const current = outlets.find(o => o.id === person?.outlet_id)
  const site = outlets.find(o=>o.id===selected)??outlets.find(o=>o.id===records.home)??outlets[0]
  const editable = person&&canEdit(person,self,role)
  const context='&outlet='+encodeURIComponent(origin||current?.id||site.id)+(resigned?'&resign=1':'')
  if(manager&&!page) return <PeopleList records={records} role={role} initialSite={origin} resigned={resigned}/>
  const starting = page==='baru' || (page==='status' && !person?.active)
  const today = localDay(starting ? site.time_zone : current?.time_zone ?? site.time_zone)
  const dateInput = {value:chosenDate ?? today, onChange:(e:React.ChangeEvent<HTMLInputElement>)=>setChosenDate(e.target.value)}
  const options = outlets.map(o => <option key={o.id} value={o.id}>{o.name}</option>)
  if (!page) return <section className="panel team">
    <h2>{business.name}</h2>
    {people.map(p=><div className="team-row" key={p.id}>
      <div><strong>{p.name}</strong><p className="muted">{p.position} · {site.name}</p></div>
      <span>{roles[p.role]}</span>
    </div>)}
  </section>
  if (page==='detail'&&person) return <section className="panel team employee-card">
    <div className="identity">
      <span className="monogram" aria-hidden>{initials(person.name)}</span>
      <div><h2>{person.name}</h2><p className="muted">{person.nik} · {person.status}</p></div>
    </div>
    <dl>
      <div><dt>Outlet</dt><dd>{current?.name}</dd></div>
      <div><dt>Jabatan</dt><dd>{person.position}</dd></div>
      <div><dt>Peran akun</dt><dd>{roles[person.role]}</dd></div>
      <div><dt>Di outlet sejak</dt><dd>{display(person.starts_on,{dateStyle:'medium'})}</dd></div>
      <div><dt>Masa kerja sejak</dt><dd>{display(person.service_from,{dateStyle:'medium'})}</dd></div>
    </dl>
    {editable&&person.active&&<div className="person-actions">
      <a className="primary" href={to('edit',person.id)+context}><Pencil size={16} aria-hidden/>Edit data</a>
      {person.status==='Aktif'&&<a href={to('pindah',person.id)+context}>Pindah outlet</a>}
    </div>}
    {editable&&person.active&&person.status!=='Terjadwal'&&<ReviewAccount client={client} person={person.id}/>}
    {editable&&(person.active||role==='owner')&&
      <a className="employment-link" href={to('status',person.id)+context}>{person.active?'Catat resign':'Rekrut ulang'}</a>}
  </section>
  if(page==='edit'&&(!person?.active||!editable)) return <p>Akses dibatasi</p>
  if ((page==='detail' || page==='pindah' || page==='status') &&
    (!editable || (page==='pindah' && person?.status!=='Aktif') || (!person?.active && role !== 'owner'))) {
    return <p>Akses dibatasi</p>
  }

  async function save(request: () => PromiseLike<{error: unknown}>, success:string) {
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await request()
      if (result.error) throw result.error
      setNotice(success)
      if (page==='akses' || page==='outlet') reload(v=>v+1)
    } catch (failure) {
      const code=(failure as {code?:string})?.code
      if(code==='40001') return setError('Data sudah berubah. Muat ulang sebelum mengedit kembali.')
      if(code==='42501') return setError('Akses dibatasi. Periksa izin dan status karyawan.')
      if(page==='baru') return setError('Akun belum dibuat. Periksa nomor HP, outlet, tanggal mulai dan koneksi.')
      setError('Belum tersimpan. Periksa kembali isian, izin dan koneksi.')
    } finally {
      setBusy(false)
    }
  }
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = Object.fromEntries(new FormData(event.currentTarget)) as Record<string,string>
    if(page==='edit'||page==='baru'){
      fields.name=fields.name.trim()
      fields.position=fields.position.trim()
      if(!fields.name||!fields.position) return setError('Lengkapi nama dan jabatan.')
    }
    if(page==='edit'&&person&&editable) return save(()=>client.rpc('edit_employee',{
      person:person.id,expected_name:person.name,expected_position:person.position,full_name:fields.name,job:fields.position
    }),'Perubahan tersimpan.')
    if (page==='baru') {
      if (!loginEmail(fields.phone)) return setError('Masukkan nomor HP Indonesia yang valid.')
      return save(() => client.functions.invoke('accounts',{body:fields}), 'Akun dibuat. Sampaikan sandi awal secara pribadi.')
    }
    if (page==='outlet') return save(() => client.rpc('configure_outlet',{...fields,opening:fields.opening.replace('.',':'),closing:fields.closing.replace('.',':'),site:site.id}),'Outlet dan bisnis diperbarui.')
    if (page==='akses') return save(() => client.rpc('set_permission',{...fields,enabled:true}),'Izin diberikan.')
    const operation = page==='pindah' ? 'transfer' : person?.active ? 'resign' : 'rehire'
    void save(() => client.rpc('change_employment',{person:id,operation,effective:today,...fields}), 'Perubahan status tersimpan.')
  }
  function revoke(g:Permission) {
    void save(() => client.rpc('set_permission',{person:g.employee_id,site:g.outlet_id,label:g.custom_role,
      capability:g.action,enabled:false}), 'Izin dicabut.')
  }
  if(notice&&page!=='akses'&&page!=='outlet'){
    const outlet=page==='baru'||page==='status'&&!person?.active?site.id:origin||current?.id||site.id
    return <section className="panel team">
      <p role="status">{notice}</p>
      <a className="primary" href={root+'?outlet='+encodeURIComponent(outlet)+(page==='status'&&person?.active?'&resign=1':'')}>Lihat karyawan</a>
      {page==='baru'&&<a href={root+'/baru?outlet='+site.id}>Tambah karyawan lagi</a>}
    </section>
  }
  const jobs=[...new Set(people.filter(p=>p.role!=='owner').map(p=>p.position))].sort()

  return <form className="panel team" onSubmit={submit}>
    <fieldset disabled={busy} key={page==='outlet' ? site.id : page}>
      {page==='outlet' && <>
        <label>Nama bisnis<input name="business_name" required defaultValue={business.name} maxLength={80}/></label>
        <label>Awalan NIK berikutnya<input name="prefix" required defaultValue={business.nik_prefix} pattern="[A-Za-z0-9]{1,8}"/></label>
        <label>Outlet<select value={site.id} onChange={e => setSelected(e.target.value)}>{options}</select></label>
        <label>Nama outlet<input name="label" required defaultValue={site.name} maxLength={80}/></label>
        <label>Zona waktu<select name="zone" defaultValue={site.time_zone}>
          <option value="Asia/Jakarta">WIB</option><option value="Asia/Makassar">WITA</option>
          <option value="Asia/Jayapura">WIT</option>
        </select></label>
        <TimeField name="opening" label="Buka" value={site.opens_at.slice(0,5)}/>
        <TimeField name="closing" label="Tutup" value={site.closes_at.slice(0,5)} end/>
        <button className="primary">Simpan pengaturan</button>
      </>}
      {(page==='baru'||page==='edit')&&<>
        {page==='baru'?<label>Outlet<select name="outlet_id" value={site.id} onChange={e=>setSelected(e.target.value)}>{options}</select></label>:
          <p className="muted">{current?.name} · {person?.nik} · {person&&roles[person.role]}</p>}
        <label>Nama lengkap<input name="name" required maxLength={80} defaultValue={person?.name}/></label>
        <label>Jabatan<input name="position" required maxLength={80} list="jobs" defaultValue={person?.position}/></label>
        <datalist id="jobs">{jobs.map(job=><option key={job} value={job}/>)}</datalist>
        {page==='edit'?<>
          <p className="muted">Jabatan menentukan pilihan shift. Peran akun dan jadwal yang sudah terbit tetap sama.</p>
          <button className="primary">Simpan perubahan</button>
        </>:<>
          <label>Tanggal mulai<input type="date" name="starts_on" required {...dateInput}/></label>
          <label>Peran akun<select name="role">
            <option value="employee">Karyawan</option><option value="captain">Captain</option>
            {role==='owner'&&<option value="admin">Admin</option>}
          </select></label>
          <h2>Akses masuk</h2>
          <label>Nomor HP<input type="tel" name="phone" required autoComplete="off" placeholder="08…"/></label>
          <div className="password-field">
            <label>Sandi awal (minimal 8 karakter)<input type={visible?'text':'password'} name="password" autoComplete="new-password" required minLength={8} maxLength={72}/></label>
            <button type="button" className="plain" aria-label={visible?'Sembunyikan sandi':'Tampilkan sandi'} onClick={()=>showPassword(!visible)}>
              {visible?<EyeOff size={19}/>:<Eye size={19}/>}
            </button>
          </div>
          <p className="muted">NIK dibuat otomatis. Sampaikan sandi awal langsung kepada karyawan.</p>
          <button className="primary">Buat akun</button>
        </>}
      </>}
      {page==='akses' && <Roles people={people} grants={grants} outlets={outlets} revoke={revoke}/>}
      {(page==='pindah' || page==='status') && person && <>
        <h2>{person.name} · {person.nik}</h2>
        <p>{current?.name} · {person.status}</p>
        {page==='status' && person.active ? <>
          <label><input type="checkbox" required/> Saya setuju menutup akses dan mencabut izin tambahan hari ini.</label>
          <button className="primary">Catat resign</button>
        </> : <>
          <label>Outlet tujuan<select name="site" required value={selected} onChange={e=>setSelected(e.target.value)}>
            <option value="" disabled>Pilih outlet</option>
            {options.filter(o => page==='status' || o.key!==current?.id)}
          </select></label>
          <label>Tanggal efektif<input type="date" name="effective" required min={today} {...dateInput}/></label>
          {page==='status' && <label>Masa kerja diakui sejak<input type="date" name="credited_from" required defaultValue={person.service_from}/></label>}
          <button className="primary">{page==='pindah' ? 'Setujui perpindahan' : 'Rekrut ulang'}</button>
        </>}
      </>}
    </fieldset>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
  </form>
}
