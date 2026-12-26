import { Clock3, ChevronRight, LocateFixed, MapPin, QrCode, X } from 'lucide-react'
import { ScheduleDialog } from '../schedule/ScheduleDialog'
import {temuFetch} from '../../app/temuFetch'
import { useEffect, useState } from 'react'
import { locate } from './location'
import { QRCodeCanvas } from 'qrcode.react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { useAction } from '../account/account'
import './attendance.css'

type Code={qr:string,outlet:string,zone:string,serverTime:string,seconds:number}
const shiftLabels={morning:'Pagi',night:'Malam',long:'Full',split:'Split',kitchen:'DAPUR Produksi'}
type Outlet={restricted?:boolean,id:string,name:string,lat:number|null,lng:number|null,radius:number|null,seconds:number|null,minutes:number,grace:number,windows?:Record<string,number>}

const hosted=import.meta.env.VITE_TEMU_API==='vercel'
type Screen={credential?:string,mode?:'remember'|'resume'|'forget',confirm?:boolean}

function useCode(client?:SupabaseClient,site?:string) {
  const [screen,setScreen]=useState<Screen|undefined>(hosted&&!client?{mode:'resume'}:undefined)
  const [code,setCode]=useState<Code>()
  const [problem,setProblem]=useState('')
  const [attempt,retry]=useState(0)

  useEffect(()=>{
    if (!screen&&!site) return
    let stopped=false
    let next:number
    let expire:number
    let request:AbortController
    const unavailable=()=>{
      setCode(undefined)
      setProblem(screen?.mode==='forget'?'Akses masih aktif. Periksa koneksi internet. Coba lagi.':'Periksa koneksi internet pada layar outlet.')
    }
    async function load() {
      clearTimeout(next)
      request?.abort()
      const current=request=new AbortController()
      const limit=setTimeout(()=>current.abort(),8000)
      const started=Date.now()
      try {
        let qr:Code
        if(client&&site){
          const {data,error}=await client.rpc('manager_qr',{site}).abortSignal(current.signal)
          if(stopped||current!==request) return
          if(error||!data) throw Error()
          qr=data
        }else{
          const result=await temuFetch(import.meta.env.VITE_SUPABASE_URL+'/functions/v1/issue-qr',{
            method:'POST',cache:'no-store',signal:current.signal,
            headers:{apikey:import.meta.env.VITE_SUPABASE_KEY,'Content-Type':'application/json'},
            body:JSON.stringify({mode:screen?.mode,credential:screen?.credential}),
          })
          if (stopped || current!==request) return
          if (result.status===403) {
            if(screen?.mode==='forget') throw Error()
            setScreen(undefined)
            setCode(undefined)
            setProblem('Kode layar tidak berlaku. Minta kode baru kepada Manager.')
            return
          }
          if (!result.ok) throw Error()
          const data=await result.json()
          if(stopped||current!==request) return
          if(data.connected===false){
            setCode(undefined)
            setProblem(screen?.confirm?'Peramban tidak menyimpan akses. Izinkan cookie atau buka layar tanpa mencentang “Ingat layar ini selama 90 hari”.':'')
            setScreen(undefined)
            return
          }
          if(screen?.mode==='remember'){
            // Confirm pairing with a fresh request using only the HttpOnly cookie.
            setScreen({mode:'resume',confirm:true})
            return
          }
          qr=data
        }
        if (stopped || current!==request) return
        const remaining=qr.seconds*1000-(Date.now()-started)
        if (!qr.qr || remaining<=1000 || !navigator.onLine) throw Error()
        setCode(qr)
        setProblem('')
        clearTimeout(expire)
        expire=window.setTimeout(unavailable,remaining)
        next=window.setTimeout(load,Math.max(500,remaining-3000))
      } catch {
        if (stopped || current!==request) return
        unavailable()
        next=window.setTimeout(load,5000)
      } finally { clearTimeout(limit) }
    }
    function resume(){
      if(document.visibilityState==='visible'&&screen?.mode!=='forget'){
        setCode(undefined)
        void load()
      }
    }
    void load()
    document.addEventListener('visibilitychange',resume)
    window.addEventListener('offline',unavailable)
    window.addEventListener('online',load)
    return ()=>{
      stopped=true
      request?.abort()
      clearTimeout(expire)
      clearTimeout(next)
      document.removeEventListener('visibilitychange',resume)
      window.removeEventListener('offline',unavailable)
      window.removeEventListener('online',load)
    }
  },[screen,attempt,client,site])

  return {screen,setScreen,code,setCode,problem,setProblem,retry}
}

function QRImage({code}:{code:Code}){
  return <>
    <QRCodeCanvas value={code.qr} size={512} style={{width:'min(52dvh, 100%)',height:'auto'}} level="M" marginSize={4} role="img" aria-label={'QR absen '+code.outlet}/>
    <p>Buka Temu di HP. Pilih “Pindai QR untuk absen”.</p>
    <p className="muted">Diperbarui otomatis · {new Date(code.serverTime).toLocaleTimeString('id-ID',{timeZone:code.zone,hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',timeZoneName:'short'})}</p>
  </>
}

function ManagerQR({client,site}:{client:SupabaseClient,site:string}){
  const {code,problem,retry}=useCode(client,site)
  return <div className="qr-screen account">
    {problem?<><p role="alert">{problem}</p><button className="plain" onClick={()=>retry(v=>v+1)}>Coba lagi</button></>:
      code?<QRImage code={code}/>:<p role="status">Memuat QR…</p>}
  </div>
}

// Dedicated screens never use an employee session. Only the API can read a remembered pairing.
export function OutletScreen() {
  const {screen,setScreen,code,setCode,problem,setProblem,retry}=useCode()
  const saved=screen?.mode==='resume'
  const forgetting=screen?.mode==='forget'
  return <main className="temu entrance">
    <section className="panel account qr-screen">
      <span className="brand"><img src="/temu.svg" width="36" height="36" alt=""/>Temu</span>
      <h1>{code?.outlet??'Layar QR outlet'}</h1>
      {problem&&<p role="alert">{problem}</p>}
      {!screen?<form className="account" onSubmit={e=>{
        e.preventDefault()
        const fields=new FormData(e.currentTarget)
        setProblem('')
        setScreen({credential:String(fields.get('code')).trim(),mode:fields.has('remember')?'remember':undefined})
      }}>
        <p>Masukkan kode layar dari Manager atau Owner outlet.</p>
        <label>Kode layar<input required autoComplete="off" type="password" name="code" pattern="[a-f0-9]{32}"/></label>
        {hosted&&<label className="remember-screen"><input type="checkbox" name="remember"/>
          <span>Ingat layar ini selama 90 hari<small>Gunakan hanya di perangkat khusus outlet.</small></span>
        </label>}
        <button className="primary">Tampilkan QR</button>
        <a href="/masuk">Masuk sebagai karyawan</a>
      </form>:<>
        {code?<QRImage code={code}/>:problem?<button className="primary" onClick={()=>retry(v=>v+1)}>Coba lagi</button>:
          <p role="status">{forgetting?'Memutus akses layar…':'Memuat QR…'}</p>}
        {saved&&code&&<small className="muted">Peramban ini menyimpan akses layar selama 90 hari.</small>}
        {!forgetting&&(code||problem)&&<button className="plain" onClick={()=>{
          setCode(undefined)
          setProblem('')
          setScreen(screen.mode?{mode:'forget'}:undefined)
        }}>{screen.mode?'Lupakan layar ini':'Tutup layar'}</button>}
      </>}
    </section>
  </main>
}

export function Rules({client,initialSite}:{client:SupabaseClient,initialSite:string}) {
  const [outlets,setOutlets]=useState<Outlet[]>([])
  const [site,setSite]=useState(initialSite)
  const [failed,setFailed]=useState(false)
  const [version,retry]=useState(0)
  useEffect(()=>{
    let stopped=false
    setFailed(false)
    client.rpc('qr_outlets').then(({data,error})=>{
      if(stopped) return
      if(error||!data?.length) return setFailed(true)
      setOutlets(data)
    })
    return ()=>{stopped=true}
  },[client,version])
  const outlet=outlets.find(o=>o.id===site)??outlets[0]
  return <div className="account roster rules">
    <h1>Aturan absensi dan QR</h1>
    {failed?<button className="plain" onClick={()=>retry(v=>v+1)}>Gagal memuat outlet · Coba lagi</button>:outlet?<>
      <section className="panel account">
        <label>Outlet<select value={outlet.id} onChange={e=>setSite(e.target.value)}>
          {outlets.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}
        </select></label>
      </section>
      {outlet.restricted?<p className="panel">Anda perlu izin Owner untuk mengatur absensi dan QR di {outlet.name}.</p>:
        <Settings key={outlet.id} client={client} outlet={outlet}
          update={next=>setOutlets(items=>items.map(o=>o.id===next.id?next:o))}/>}
      <div className="actions">
        <a href={'/profil/kehadiran?outlet='+outlet.id}>Kehadiran tim</a>
        <a href={'/jadwal/jam?outlet='+outlet.id}>Outlet dan jam shift</a>
      </div>
    </>:<p role="status">Memuat outlet…</p>}
  </div>
}

type Panel='location'|'time'|'screen'|'replace'|'code'
const titles={location:'Lokasi dan radius',time:'Waktu absen',screen:'QR absen',replace:'Ganti kode layar',code:'Kode layar baru'}
type SettingsProps={client:SupabaseClient,outlet:Outlet,update:(o:Outlet)=>void}
function Settings({client,outlet,update}:SettingsProps) {
  const [panel,show]=useState<Panel>()
  const [credential,setCredential]=useState('')
  const [notice,setNotice]=useState('')
  const ready=outlet.lat!==null
  function open(next:Panel) {
    setNotice('')
    show(next)
  }
  function close(){
    setCredential('')
    show(undefined)
  }
  function saved(next:Outlet,message:string,code?:string) {
    update(next)
    setNotice(message)
    if(code){
      setCredential(code)
      show('code')
    }else close()
  }
  return <>
    <section className="panel account rule-list" aria-label="Aturan outlet">
      <button onClick={()=>open('location')}><MapPin aria-hidden/>
        <span>Lokasi dan radius<small>{ready?'Radius '+outlet.radius+' m · QR '+outlet.seconds+' detik':'Atur titik GPS dan buat QR'}</small></span>
        <ChevronRight aria-hidden/>
      </button>
      <button onClick={()=>open('time')}><Clock3 aria-hidden/>
        <span>Waktu absen<small>Toleransi {outlet.grace} menit</small>
          <small>Absen dibuka {outlet.minutes} menit sebelum sesi</small></span>
        <ChevronRight aria-hidden/>
      </button>
    </section>
    {notice&&<p className="rule-notice" role="status">{notice}</p>}
    <section className="panel account qr-tools">
      <div className="intro"><h2>QR outlet</h2><span className="season">{ready?'Siap':'Belum diatur'}</span></div>
      {ready?<><button className="primary" onClick={()=>open('screen')}><QrCode aria-hidden/>Tampilkan QR</button>
        <p className="muted">Kode QR berganti otomatis. Gunakan layar khusus jika HP ini akan ditinggal di outlet.</p>
        <div className="actions">
          <a href="/layar-qr" target="_blank" rel="noopener">Buka layar khusus</a>
          <button className="plain" onClick={()=>open('replace')}>Ganti kode layar</button>
        </div>
      </>:<button className="primary" onClick={()=>open('location')}><MapPin aria-hidden/>Siapkan QR</button>}
    </section>
    {panel&&<RuleSheet key={panel} panel={panel} outlet={outlet} client={client} close={close} saved={saved} credential={credential}/>}
  </>
}

function RuleSheet({panel,outlet,client,close,saved,credential}:{
  panel:Panel,outlet:Outlet,client:SupabaseClient,close:()=>void,credential:string,
  saved:(next:Outlet,message:string,code?:string)=>void
}) {
  const {busy,error,run}=useAction()
  const [lat,setLat]=useState(String(outlet.lat??''))
  const [lng,setLng]=useState(String(outlet.lng??''))
  const [accuracy,setAccuracy]=useState<number>()
  const [manual,expand]=useState(false)
  const [copied,setCopied]=useState(false)
  const first=outlet.lat===null
  const site=outlet.id
  return <ScheduleDialog close={()=>{if(!busy)close()}}>
    <div className="account">
      <div className="intro">
        <div><h2 id="sheet-title">{titles[panel]}</h2><p className="muted">{outlet.name}</p></div>
        <button type="button" className="plain" disabled={busy} aria-label="Tutup" onClick={close}><X/></button>
      </div>
      {panel==='time'&&<form className="account" onSubmit={e=>{
        e.preventDefault()
        const fields=new FormData(e.currentTarget)
        const grace=Number(fields.get('grace')),minutes=Number(fields.get('minutes'))
        void run(async()=>{
          const windows=Object.fromEntries(Object.keys(shiftLabels).filter(k=>fields.get(k)).map(k=>[k,Number(fields.get(k))]))
          const {error}=await client.rpc('set_shift_windows',{site,minutes,grace,windows})
          if(error) throw 'Waktu absen belum tersimpan. Periksa isian dan hak akses.'
          saved({...outlet,minutes,grace,windows},'Waktu absen tersimpan.')
        })
      }}>
        <label>Toleransi keterlambatan (menit)<input type="number" name="grace" inputMode="numeric" min="0" max="1440" required defaultValue={outlet.grace}/></label>
        <p className="muted">Berlaku untuk sesi yang belum dimulai, termasuk sesi pada jadwal yang sudah terbit. Setiap sesi Split dihitung terpisah.</p>
        <label>Waktu buka absen sebelum sesi (menit)<input type="number" name="minutes" inputMode="numeric" min="0" max="1440" required defaultValue={outlet.minutes}/></label>
        <p className="muted">Perubahan waktu buka absen hanya berlaku untuk sesi baru. Kosongkan kolom di bawah untuk mengikuti waktu outlet. Untuk Split, pengaturan berlaku bagi kedua sesi.</p>
        {Object.entries(shiftLabels).filter(([k])=>(k==='kitchen')===(outlet.name.trim().toLowerCase()==='dapur produksi')).map(([k,label])=>
          <label key={k}>{label} · Menit sebelum sesi<input type="number" name={k} min="0" max="1440" inputMode="numeric" placeholder="Ikuti outlet" defaultValue={outlet.windows?.[k]}/></label>)}
        <button className="primary" disabled={busy}>Simpan waktu</button>
      </form>}
      {panel==='location'&&<form className="account" onSubmit={e=>{
        e.preventDefault()
        const fields=new FormData(e.currentTarget)
        if(!lat||!lng){expand(true);return}
        const input={site,lat:Number(lat),lng:Number(lng),radius:Number(fields.get('radius')),seconds:Number(fields.get('seconds')),rotate:first}
        void run(async()=>{
          const {data,error}=await client.rpc('configure_qr',input)
          if(error) throw 'Aturan belum tersimpan. Periksa lokasi, radius, dan masa berlaku QR.'
          saved({...outlet,...input},first?'QR siap digunakan.':'Aturan tersimpan. Tunggu QR berikutnya sebelum memindai.',data)
        })
      }}>
        <button type="button" className="gps-button" disabled={busy} onClick={()=>run(async()=>{
          const point=await locate().catch(()=>{expand(true);throw 'Izinkan akses lokasi di peramban atau masukkan koordinat secara manual.'})
          setLat(String(point.latitude))
          setLng(String(point.longitude))
          setAccuracy(Math.ceil(point.accuracy))
        })}><LocateFixed size={18} aria-hidden/>Gunakan lokasi saya</button>
        {accuracy!==undefined?<p role="status">Akurasi GPS sekitar {accuracy} m. Pastikan Anda berada di tengah outlet.</p>:
          <p className="muted">Gunakan GPS saat berada di tengah outlet.</p>}
        <details open={manual} onToggle={e=>expand(e.currentTarget.open)} onInvalidCapture={()=>expand(true)}>
          <summary>{lat&&lng?'Titik '+Number(lat).toFixed(5)+', '+Number(lng).toFixed(5):'Masukkan koordinat secara manual'}</summary>
          <div className="slot times">
            <label>Lintang<input name="lat" type="number" min="-90" max="90" step="any" required value={lat} disabled={busy} onChange={e=>{setLat(e.target.value);setAccuracy(undefined)}}/></label>
            <label>Bujur<input name="lng" type="number" min="-180" max="180" step="any" required value={lng} disabled={busy} onChange={e=>{setLng(e.target.value);setAccuracy(undefined)}}/></label>
          </div>
        </details>
        <div className="slot times">
          <label>Radius (m)<input name="radius" type="number" inputMode="numeric" min="10" max="1000" required defaultValue={outlet.radius??80}/></label>
          <label>Masa berlaku QR (detik)<input name="seconds" type="number" inputMode="numeric" min="10" max="120" required defaultValue={outlet.seconds??30}/></label>
        </div>
        <p className="muted">Radius 10–1.000 meter. Masa berlaku QR 10–120 detik.</p>
        <button disabled={busy} className="primary">{first?'Buat kode layar':'Simpan aturan'}</button>
      </form>}
      {panel==='screen'&&<ManagerQR client={client} site={site}/>}
      {panel==='replace'&&<>
        <p>Layar lama akan berhenti. QR yang tampil tidak akan berlaku lagi. Salin kode baru untuk menghubungkan layar outlet.</p>
        <button className="primary" disabled={busy} onClick={()=>run(async()=>{
          const {data,error}=await client.rpc('rotate_screen',{site})
          if(error||!data) throw 'Kode belum diganti. Periksa koneksi dan hak akses.'
          saved(outlet,'Akses layar lama dicabut.',data)
        })}>Cabut dan ganti kode</button>
        <button className="plain" disabled={busy} onClick={close}>Batalkan</button>
      </>}
      {panel==='code'&&<>
        <p>Kode hanya ditampilkan sekali. Salin untuk perangkat khusus outlet di <a href="/layar-qr" target="_blank" rel="noopener">layar QR</a>.</p>
        <input aria-label="Kode layar baru" readOnly autoComplete="off" onFocus={e=>e.target.select()} value={credential}/>
        <button className="primary" onClick={()=>run(async()=>{
          try {await navigator.clipboard.writeText(credential);setCopied(true)}
          catch {throw 'Ketuk kode untuk memilihnya. Salin kode secara manual.'}
        })}>{copied?'Kode tersalin':'Salin kode'}</button>
        <button className="plain" onClick={close}>Sembunyikan kode</button>
      </>}
      {error&&<p role="alert">{error}</p>}
    </div>
  </ScheduleDialog>
}
