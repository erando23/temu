import { TimeField } from '../schedule/TimeField'
import { ReviewAccount } from '../account/Profile'
import { createContext, useContext, useEffect, useState, type FormEvent } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { CalendarCheck, CalendarDays, Clock3, ClipboardCheck, KeyRound, QrCode, Store, UserRoundPlus, UsersRound } from 'lucide-react'
import { Roles, type Permission } from '../access/Roles'
import { loginEmail } from '../../../supabase/functions/_shared/phone'
import type { DateKey, Id } from '../../../supabase/functions/_shared/types'
import './directory.css'

export const TeamRoute = createContext<URL | null>(null)
const root = '/profil/tim'
const roles = {employee:'Karyawan', captain:'Captain', admin:'Admin', owner:'Owner'}
const titles = { '': 'Karyawan', outlet:'Outlet', detail:'Detail karyawan', baru:'Akun baru',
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
  business: {name: string, nik_prefix: string}
}
const localDay = (zone: string) => new Date().toLocaleDateString('sv-SE', {timeZone:zone})
const to = (page: string, person: Id) => root + '/' + page + '?id=' + person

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
  return <>
    <a href={page ? root : '/'}>← {page ? 'Karyawan' : 'Beranda'}</a>
    <h1>{titles[page]}</h1>
    <Team client={client} role={role} page={page} id={url.searchParams.get('id')}/>
  </>
}

function Team({client,role,page,id}: Props & {page:keyof typeof titles, id:string|null}) {
  const [records, setRecords] = useState<Records>()
  const [version, reload] = useState(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState('')
  const [chosenDate, setChosenDate] = useState<string>()
  const manager = role === 'admin' || role === 'owner'
  useEffect(() => {
    let cancelled = false
    async function load() {
      const [people, outlets, business, grants, account] = await Promise.all([
        manager ? client.rpc('directory') : client.from('employees').select('id,name,position,role'),
        client.from('outlets').select('*').order('name'),
        client.from('businesses').select('name,nik_prefix').single(),
        role==='owner' ? client.from('permissions').select('*') : {data:[],error:null},
        client.rpc('my_account').single<{id:Id,role:string,outlet_id:Id}>(),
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
      setRecords({people:people.data,outlets:outlets.data,business:business.data!,grants:grants.data!,self:account.data.id})
    }
    load().catch(() => { if (!cancelled) setError('Gagal memuat tim. Periksa koneksi.') })
    return () => { cancelled = true }
  }, [client, role, manager, version])

  if (!records) return error ? <p role="alert">{error}</p> : <p role="status">Memuat tim…</p>
  const {people, outlets, business, grants, self} = records
  const person = people.find(p => p.id === id)
  const current = outlets.find(o => o.id === person?.outlet_id)
  const site = outlets.find(o => o.id === selected) ?? outlets[0]
  const editable = person && person.id !== self && person.role !== 'owner' &&
    (role === 'owner' || person.role !== 'admin')
  const starting = page==='baru' || (page==='status' && !person?.active)
  const today = localDay(starting ? site.time_zone : current?.time_zone ?? site.time_zone)
  const dateInput = {value:chosenDate ?? today, onChange:(e:React.ChangeEvent<HTMLInputElement>)=>setChosenDate(e.target.value)}
  const options = outlets.map(o => <option key={o.id} value={o.id}>{o.name}</option>)
  if (!page) return <section className="panel team">
    <div className="intro"><h2>{business.name}</h2>{manager && <a href={root+'/baru'}>+ Akun baru</a>}</div>
    {people.map(p => <div className="team-row" key={p.id}>
      <div>{manager ? <a href={to('detail',p.id)}>{p.name}</a> : <strong>{p.name}</strong>}
        <p className="muted">{p.position} · {outlets.find(o => o.id===p.outlet_id)?.name ?? site.name}</p>
      </div>
      <span>{p.status ?? roles[p.role]}</span>
    </div>)}
  </section>
  if (page === 'detail' && person) return <section className="panel team">
    <h2>{person.name} · {person.nik}</h2>
    <p>{person.position} · {roles[person.role]} · {person.status}</p>
    <p>Penempatan terakhir di {current?.name} mulai {person.starts_on}</p>
    <p>Masa kerja diakui sejak {person.service_from}</p>
    {editable && person.active && person.status === 'Aktif' && <a href={to('pindah',person.id)}>Pindah outlet</a>}
    {editable && (person.active || role==='owner') &&
      <a href={to('status',person.id)}>{person.active ? 'Catat resign' : 'Rekrut ulang'}</a>}
    {editable && person.active && person.status !== 'Terjadwal' && <ReviewAccount client={client} person={person.id}/>}
  </section>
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
    } catch {
      setError('Belum tersimpan. Periksa kembali isian, izin dan koneksi.')
    } finally {
      setBusy(false)
    }
  }
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = Object.fromEntries(new FormData(event.currentTarget)) as Record<string,string>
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
  if (notice && page!=='akses' && page!=='outlet') return <p role="status">{notice} <a href={root}>Lihat karyawan</a></p>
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
      {page==='baru' && <>
        <p className="muted">NIK dibuat otomatis. Sampaikan sandi awal langsung kepada karyawan.</p>
        <label>Nama lengkap<input name="name" required maxLength={80}/></label>
        <label>Nomor HP<input type="tel" name="phone" required autoComplete="off"/></label>
        <label>Sandi awal (minimal 8 karakter)<input type="password" name="password" autoComplete="new-password" required minLength={8} maxLength={72}/></label>
        <label>Jabatan<input name="position" required maxLength={80}/></label>
        <label>Peran<select name="role">
          <option value="employee">Karyawan</option><option value="captain">Captain</option>
          {role==='owner' && <option value="admin">Admin</option>}
        </select></label>
        <label>Outlet<select name="outlet_id" value={site.id} onChange={e=>setSelected(e.target.value)}>{options}</select></label>
        <label>Tanggal mulai<input type="date" name="starts_on" required {...dateInput}/></label>
        <button className="primary">Buat akun</button>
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
