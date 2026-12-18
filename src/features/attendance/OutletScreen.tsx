import {temuFetch} from '../../app/temuFetch'
import { useEffect, useState } from 'react'
import { locate } from './location'
import { QRCodeCanvas } from 'qrcode.react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { useAction } from '../account/account'
import './attendance.css'

type Code={qr:string,outlet:string,zone:string,serverTime:string,seconds:number}
type Outlet={id:string,name:string,lat:number|null,lng:number|null,radius:number|null,seconds:number|null,minutes:number}

// Independent entry point. No employee session, menu or privileged key is
// needed at a kiosk. Keep the display credential in memory only.
export function OutletScreen() {
  const [credential,setCredential]=useState('')
  const [code,setCode]=useState<Code>()
  const [problem,setProblem]=useState('')
  const [attempt,retry]=useState(0)

  useEffect(()=>{
    if (!credential) return
    let stopped=false
    let next:number
    let expire:number
    let request:AbortController
    const unavailable=()=>{
      setCode(undefined)
      setProblem('Periksa koneksi internet layar outlet.')
    }
    async function load() {
      clearTimeout(next)
      request?.abort()
      const current=request=new AbortController()
      const limit=setTimeout(()=>current.abort(),8000)
      const started=Date.now()
      try {
        const result=await temuFetch(import.meta.env.VITE_SUPABASE_URL+'/functions/v1/issue-qr',{
          method:'POST',cache:'no-store',signal:current.signal,
          headers:{apikey:import.meta.env.VITE_SUPABASE_KEY,'Content-Type':'application/json'},
          body:JSON.stringify({credential}),
        })
        if (stopped || current!==request) return
        if (result.status===403) {
          setCredential('')
          setCode(undefined)
          setProblem('Kode layar tidak berlaku. Minta kode baru kepada Admin.')
          return
        }
        if (!result.ok) throw Error()
        const qr:Code=await result.json()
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
    void load()
    window.addEventListener('offline',unavailable)
    window.addEventListener('online',load)
    return ()=>{
      stopped=true
      request?.abort()
      clearTimeout(expire)
      clearTimeout(next)
      window.removeEventListener('offline',unavailable)
      window.removeEventListener('online',load)
    }
  },[credential,attempt])

  return <main className="temu entrance">
    <section className="panel account qr-screen">
      <span className="brand"><img src="/temu.svg" width="36" height="36" alt=""/>Temu</span>
      <h1>{code?.outlet??'Layar QR outlet'}</h1>
      {problem&&<p role="alert">{problem}</p>}
      {!credential?<form className="account" onSubmit={e=>{
        e.preventDefault()
        setProblem('')
        setCredential(String(new FormData(e.currentTarget).get('code')).trim())
      }}>
        <label>Kode layar<input required autoComplete="off" type="password" name="code" pattern="[a-f0-9]{32}"/></label>
        <button className="primary">Tampilkan QR</button>
        <a href="/masuk">Masuk sebagai karyawan</a>
      </form>:<>
        {code?<><QRCodeCanvas value={code.qr} size={512} style={{width:'min(52dvh, 100%)',height:'auto'}} level="M" marginSize={4} role="img" aria-label={'QR absen '+code.outlet}/>
          <p>Di HP, buka Temu dan pilih Pindai QR untuk absen.</p>
          <p className="muted">Diperbarui {new Date(code.serverTime).toLocaleTimeString('id-ID',{timeZone:code.zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZoneName:'short'})}</p>
        </>:problem?<button className="primary" onClick={()=>retry(v=>v+1)}>Coba lagi</button>:<p role="status">Memuat QR…</p>}
        <button className="plain" onClick={()=>{setCredential('');setCode(undefined);setProblem('')}}>Tutup layar</button>
      </>}
    </section>
  </main>
}

export function Rules({client}:{client:SupabaseClient}) {
  const [outlets,setOutlets]=useState<Outlet[]>([])
  const [site,setSite]=useState('')
  const [failed,setFailed]=useState(false)
  useEffect(()=>{
    let stopped=false
    async function load() {
      const {data,error}=await client.rpc('qr_outlets')
      if (stopped) return
      if (error || !data?.length) return setFailed(true)
      setOutlets(data)
      setSite(data[0].id)
    }
    void load()
    return ()=>{stopped=true}
  },[client])

  const outlet=outlets.find(o=>o.id===site)
  return <>
    <h1>Aturan absensi</h1>
    {failed?<p role="alert">Tidak dapat memuat outlet. Periksa akses dan koneksi.</p>:outlet?
      <section className="panel account roster">
        <label>Outlet<select value={site} onChange={e=>setSite(e.target.value)}>
          {outlets.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}
        </select></label>
        <Settings key={site} client={client} outlet={outlet}
          update={next=>setOutlets(items=>items.map(o=>o.id===site?next:o))}/>
      </section>:<p role="status">Memuat outlet…</p>}
  </>
}

function Settings({client,outlet,update}:{client:SupabaseClient,outlet:Outlet,update:(o:Outlet)=>void}) {
  const [credential,setCredential]=useState('')
  const [rotate,setRotate]=useState(false)
  const [saved,setSaved]=useState(false)
  const {busy,error,run}=useAction()
  const [accuracy,setAccuracy]=useState<number>()
  const [lat,setLat]=useState(String(outlet.lat??''))
  const [lng,setLng]=useState(String(outlet.lng??''))
  const first=outlet.lat===null
  return <>
    <p className="muted">Gunakan titik pusat outlet dalam derajat desimal. Atur waktu buka di <a href="/jadwal/tim">Jadwal tim</a> (saat ini {outlet.minutes} menit sebelum sesi).</p>
    <form className="account" onSubmit={e=>{
      e.preventDefault()
      const values=new FormData(e.currentTarget)
      const input={site:outlet.id,lat:Number(values.get('lat')),lng:Number(values.get('lng')),
        radius:Number(values.get('radius')),seconds:Number(values.get('seconds')),rotate:first||rotate}
      void run(async()=>{
        setSaved(false)
        const {data,error}=await client.rpc('configure_qr',input)
        if (error) throw 'Periksa titik outlet, radius, interval QR, dan hak akses.'
        update({...outlet,...input})
        if (data) setCredential(data)
        setRotate(false)
        setSaved(true)
      })
    }}>
      <button type="button" className="plain" disabled={busy} onClick={()=>run(async()=>{
        setSaved(false)
        const point=await locate().catch(()=>{throw 'Izinkan lokasi di peramban atau isi koordinat secara manual.'})
        setLat(String(point.latitude))
        setLng(String(point.longitude))
        setAccuracy(Math.ceil(point.accuracy))
      })}>Gunakan lokasi saya</button>
      {accuracy!==undefined&&<p role="status">Akurasi GPS sekitar {accuracy} m. Periksa titik dan radius sebelum menyimpan.</p>}
      <div className="slot">
        <label>Lintang<input name="lat" type="number" min="-90" max="90" step="any" required value={lat} disabled={busy} onChange={e=>{setLat(e.target.value);setAccuracy(undefined);setSaved(false)}}/></label>
        <label>Bujur<input name="lng" type="number" min="-180" max="180" step="any" required value={lng} disabled={busy} onChange={e=>{setLng(e.target.value);setAccuracy(undefined);setSaved(false)}}/></label>
        <label>Radius (meter)<input name="radius" type="number" min="10" max="1000" required defaultValue={outlet.radius??80}/></label>
        <label>Masa QR (detik)<input name="seconds" type="number" min="10" max="120" required defaultValue={outlet.seconds??30}/></label>
      </div>
      {!first&&<label><input type="checkbox" checked={rotate} onChange={e=>setRotate(e.target.checked)}/> Cabut akses layar lama dan buat kode baru</label>}
      <button disabled={busy} className="primary">{first||rotate?'Buat kode layar':'Simpan aturan'}</button>
      {error&&<p role="alert">{error}</p>}
      {saved&&<p role="status">Aturan disimpan. QR lama tidak berlaku lagi.</p>}
    </form>
    {credential&&<>
      <label>Kode layar baru<input readOnly autoComplete="off" onFocus={e=>e.target.select()} value={credential}/></label>
      <p>Salin sekarang untuk perangkat outlet. Kode tidak bisa dilihat kembali.</p>
      <button className="plain" onClick={()=>setCredential('')}>Sembunyikan kode</button>
    </>}
    <p>Buka <a href="/layar-qr" target="_blank" rel="noopener">{location.origin}/layar-qr</a> pada peramban khusus outlet. Gunakan kode layar tanpa masuk ke akun karyawan.</p>
  </>
}
