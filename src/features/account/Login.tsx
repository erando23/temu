import {temuFetch} from '../../app/temuFetch'
import { OutletScreen } from '../../app/routes'
import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { ArrowRight, Phone } from 'lucide-react'
import { loginEmail, normalizePhone } from '../../../supabase/functions/_shared/phone'
import { Brand, Shell } from '../../app/Shell'
import { Landscape } from '../../app/Landscape'
import { Directory } from '../people/Directory'
import { landing } from './landing'
import { Activation, PasswordField } from './Activation'
import { useAction, type Account } from './account'
import './account.css'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_KEY
const sessionKey = 'temu.session'
// dispose() stops future notifications, but requests already in flight can
// still call storage.setItem. Retire their storage before replacing the SDK.
function connect() {
  let retired = false
  const storage = {
    getItem(name:string) { return retired ? null : localStorage.getItem(name) },
    setItem(name:string,value:string) { if (!retired) localStorage.setItem(name,value) },
    removeItem(name:string) { if (!retired) localStorage.removeItem(name) },
  }
  const client = createClient(url,key,{
    auth:{storageKey:sessionKey,storage,detectSessionInUrl:false},
    global:{fetch:(request,options)=>temuFetch(request,{...options,cache:'no-store'})},
  })
  return {client, retire() {
    retired = true
    void client.auth.dispose()
  }}
}
const screen = ['/layar-qr','/layar-qr/'].includes(location.pathname)
const initial = !screen && url && key?.startsWith('sb_publishable_') ? connect() : null

export function App() {
  const [connection,setConnection] = useState(initial)
  if (screen) return <Suspense fallback={<p>Memuat layar…</p>}><OutletScreen/></Suspense>
  if (!connection) return <Frame><h1>Temu belum terhubung</h1><p>Periksa pengaturan Supabase lokal.</p></Frame>
  function replace() {
    connection!.retire()
    setConnection(connect())
  }
  return <Gate client={connection.client} replace={replace}/>
}

function Frame({children}:{children:ReactNode}) {
  const theme = new Date().getHours()<15 ? 'rimbun' : 'senja'
  return <main className="temu entrance" data-theme={theme}>
    <section className="door">
      <div className="vista"><Landscape/><Brand/></div>
      <div className="access">{children}</div>
    </section>
  </main>
}

function Login({client,notice}:{client:SupabaseClient,notice:string}) {
  const [help,setHelp]=useState(location.pathname==='/pemulihan')
  const [phone,setPhone]=useState('')
  useEffect(()=>{
    document.title=help?'Pemulihan akun · Temu':'Masuk · Temu'
  },[help])
  function switchPage(recovery:boolean) {
    history.replaceState(null,'',recovery?'/pemulihan':'/masuk')
    setHelp(recovery)
  }
  return <Frame>
    {help?<Recovery client={client} phone={phone} back={value=>{setPhone(value);switchPage(false)}}/>:<LoginForm client={client} notice={notice} phone={phone} help={value=>{
      setPhone(value)
      switchPage(true)
    }}/>}
  </Frame>
}

function Recovery({client,phone,back}:{client:SupabaseClient,phone:string,back:(value:string)=>void}){
  const {run,busy,error}=useAction()
  const [sent,finish]=useState(false)
  const [number,change]=useState(phone)
  return <div className="account recovery">
    <h1>Lupa kata sandi?</h1>
    {sent?<>
      <p role="status">Jika data cocok, pengajuan Anda akan muncul di Persetujuan akun selama 24 jam.</p>
      <p>Temui Manager untuk verifikasi. Jika Anda Manager, hubungi Owner. Gunakan kata sandi sementara dalam 15 menit setelah persetujuan. Lalu buat kata sandi pribadi.</p>
    </>:<>
      <p>Masukkan NIK karyawan dan nomor HP untuk masuk. Manager akan memeriksa identitas Anda. Jika Anda Manager, Owner akan memeriksa pengajuan Anda.</p>
      <form className="account" onSubmit={e=>{
        e.preventDefault()
        const nik=String(new FormData(e.currentTarget).get('nik')).trim()
        void run(async()=>{
          const phone=normalizePhone(number)
          if(!nik||!phone) throw 'Periksa NIK dan nomor HP. Gunakan awalan 08 atau +62.'
          const {error}=await client.rpc('request_password_reset',{employee_nik:nik,phone})
          if(error) throw 'Pengajuan belum terkirim. Periksa koneksi. Coba lagi.'
          finish(true)
        })
      }}>
        <label>NIK karyawan<input name="nik" required maxLength={80} placeholder="NIK dari Temu" autoComplete="off"/></label>
        <label>Nomor HP<input type="tel" required maxLength={24} autoComplete="tel" placeholder="08xx xxxx xxxx"
          value={number} onChange={e=>change(e.target.value)}/></label>
        {error&&<p role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy?'Mengirim…':'Ajukan pengaturan ulang kata sandi'}</button>
      </form>
    </>}
    <button className="plain" disabled={busy} onClick={()=>back(number)}>Kembali ke halaman masuk</button>
  </div>
}

function LoginForm({client,notice,phone,help}:{
  client:SupabaseClient,notice:string,phone:string,help:(value:string)=>void
}) {
  const {busy,error,run}=useAction()
  const number=useRef<HTMLInputElement>(null)
  return <>
    <div className="access-title">
      <h1>Masuk ke Temu</h1>
      <p className="muted">Pertama kali masuk? Gunakan kata sandi awal dari Manager.</p>
    </div>
    <form className="account sign-in" aria-busy={busy} onSubmit={e=>{
      e.preventDefault()
      const values=new FormData(e.currentTarget)
      void run(async()=>{
        const email=loginEmail(String(values.get('phone')))
        if(!email){
          number.current?.focus()
          throw 'Periksa nomor HP. Gunakan awalan 08 atau +62.'
        }
        const {error}=await client.auth.signInWithPassword({email,password:String(values.get('password'))})
        if(error) throw error.status===400||error.status===401?'Nomor HP atau kata sandi salah.':'Gagal masuk. Periksa koneksi. Jika kata sandi sementara sudah digunakan atau kedaluwarsa, ajukan kembali pengaturan ulang kata sandi.'
      })
    }}>
      <label>Nomor HP<span className="input-line"><Phone aria-hidden/>
        <input name="phone" type="tel" inputMode="tel" ref={number} defaultValue={phone} enterKeyHint="next"
          required placeholder="08xx xxxx xxxx" autoComplete="username"/>
      </span></label>
      <PasswordField label="Kata sandi" name="password" login/>
      {(error||notice)&&<p role="alert">{error||notice}</p>}
      <button disabled={busy} className="primary">{busy?'Memeriksa…':'Masuk'}<ArrowRight size={18} aria-hidden/></button>
      <button className="plain" type="button" disabled={busy} onClick={()=>help(number.current?.value??'')}>Lupa kata sandi?</button>
    </form>
  </>
}

function Gate({client,replace}:{client:SupabaseClient,replace:()=>void}) {
  const [user,setUser] = useState<string|null>()
  const [account,setAccount] = useState<Account>()
  const [roster,setRoster] = useState(false)
  const [version,refresh] = useState(0)
  const [notice,setNotice] = useState('')
  const [failed,setFailed] = useState(false)
  const [device] = useState(()=>{
    const token = localStorage.getItem('temu.browser') || crypto.randomUUID()
    localStorage.setItem('temu.browser',token)
    return token
  })
  const target = useRef(location.pathname+location.search)
  const reload = ()=>refresh(v=>v+1)
  function clear() {
    target.current='/hari-ini'
    history.replaceState(null,'','/masuk')
    setUser(null)
    setAccount(undefined)
    setFailed(false)
  }
  function logout() {
    clear()
    setNotice('')
    // Clear immediately even if the API is unavailable. Keep the browser token
    // separate so a logout never implicitly changes attendance registration.
    const token = JSON.parse(localStorage.getItem(sessionKey) || 'null')?.access_token
    localStorage.removeItem(sessionKey)
    replace()
    if (token && navigator.onLine) void client.auth.admin.signOut(token,'local').catch(()=>{})
  }

  useEffect(()=>{
    const {data} = client.auth.onAuthStateChange((event,session)=>{
      if (event==='SIGNED_OUT') clear()
      else if (session) {
        if (session.access_token!==JSON.parse(localStorage.getItem(sessionKey) || 'null')?.access_token) return
        setUser(session.user.id)
        if (event==='TOKEN_REFRESHED') reload()
      } else {
        if (location.pathname!=='/pemulihan') history.replaceState(null,'','/masuk')
        setUser(null)
      }
    })
    function onStorage(e:StorageEvent) {
      if (e.key===sessionKey && !e.newValue) {
        clear()
        replace()
      }
    }
    function hide() { document.documentElement.style.visibility='hidden' }
    function show(e:PageTransitionEvent) { if (e.persisted) location.reload() }
    function back() { if (!localStorage.getItem(sessionKey)) clear() }
    window.addEventListener('storage',onStorage)
    window.addEventListener('pagehide',hide)
    window.addEventListener('pageshow',show)
    window.addEventListener('popstate',back)
    return ()=>{
      data.subscription.unsubscribe()
      window.removeEventListener('storage',onStorage)
      window.removeEventListener('pagehide',hide)
      window.removeEventListener('pageshow',show)
      window.removeEventListener('popstate',back)
    }
  },[client])

  useEffect(()=>{
    if(failed||!account?.requested||account.registered||!['employee','purchasing'].includes(account.role)||!account.password_changed||!account.profile||account.missing.length) return
    const check=()=>{if(!document.hidden&&navigator.onLine) refresh(v=>v+1)}
    const timer=setInterval(check,30000)
    document.addEventListener('visibilitychange',check)
    window.addEventListener('online',check)
    return ()=>{
      clearInterval(timer)
      document.removeEventListener('visibilitychange',check)
      window.removeEventListener('online',check)
    }
  },[account,failed])

  useEffect(()=>{
    if (!user) return
    let cancelled=false
    async function load() {
      const {data,error} = await client.rpc('registration_status',{device})
      const me:Account|null = data
      if (cancelled) return
      if (error) throw error
      if (!me || me.id!==user) {
        logout()
        setNotice('Akun belum aktif. Hubungi Manager di outlet.')
        return
      }
      const complete = me.password_changed && !!me.profile && !me.missing.length
      const destination = landing(true,complete,!['employee','purchasing'].includes(me.role)||me.registered)
      const canRead = destination==='/hari-ini' && me.role==='employee' && (await client.rpc('can_access',{
        action:'team_roster',outlet_id:me.outlet_id,subject_id:me.id,
      })).data===true
      if (cancelled) return
      if (destination==='/aktivasi') {
        document.title='Aktivasi · Temu'
        history.replaceState(null,'',destination)
      } else if (['/','/masuk','/pemulihan','/aktivasi'].includes(location.pathname)) {
        const path=target.current
        history.replaceState(null,'',/^\/(jadwal|profil)(?:\/|\?|$)/.test(path)?path:destination)
      }
      setRoster(canRead)
      setAccount(me)
      setFailed(false)
    }
    load().catch(()=>{if(!cancelled)setFailed(true)})
    return ()=>{cancelled=true}
  },[client,user,version,device])

  if (user===null) return <Login client={client} notice={notice}/>
  if (failed) return <Frame><p role="alert">Gagal memuat data akun. Periksa koneksi.</p>
    <button className="primary" onClick={reload}>Coba lagi</button><button className="plain" onClick={logout}>Keluar</button></Frame>
  if (!account || account.id!==user) return <Frame><p role="status">Memeriksa sesi…</p></Frame>
  const props = {account,client,device,reload,logout}
  if (!account.password_changed || !account.profile || account.missing.length || (['employee','purchasing'].includes(account.role) && !account.registered)) return <Frame><Activation {...props}/></Frame>
  return <Shell key={account.id} session={props} owner={account.role==='owner'} name={account.name} timeZone={account.time_zone}
    management={<Directory client={client} role={account.role} canReadRoster={roster}/>}/>
}
