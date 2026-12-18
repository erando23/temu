import {temuFetch} from '../../app/temuFetch'
import { useEffect, useRef, useState } from 'react'
import { CircleCheck, ScanLine } from 'lucide-react'
import type { Id, Instant } from '../../../supabase/functions/_shared/types'
import type { Props } from '../account/account'
import type { Session } from '../schedule/session'
import { timeText } from '../schedule/pattern'
import './attendance.css'

import { locate, type PositionSample } from './location'
export type { PositionSample } from './location'
export type Receipt={id:Id,sessionId:Id,receivedAt:Instant,status:'pending'|'recorded'}

const messages:Record<string,string>={
  selfie_required:'Lokasi berubah jauh dalam waktu singkat. Ambil selfie untuk diperiksa Owner, lalu pindai QR baru.',
  invalid_selfie:'Foto tidak terbaca. Ambil selfie lagi atau hubungi Captain.',
  location_rejected:'QR ditolak karena perubahan lokasi berulang. Temui Captain untuk pemeriksaan manual.',
  network:'Periksa koneksi internet dan bukti di Jadwal sebelum mencoba lagi.',
  camera:'Izinkan kamera di pengaturan peramban. Tutup aplikasi kamera lain lalu coba lagi.',
  location:'Izinkan lokasi dan aktifkan GPS di HP, lalu coba lagi.',
  invalid_location:'Lokasi tidak terbaca. Aktifkan GPS dan coba lagi.',
  weak_location:'Sinyal GPS lemah. Dekati area terbuka lalu coba lagi.',
  outside_radius:'Lokasi di luar radius outlet. Pastikan kamu berada di outlet yang benar.',
  session:'Sesi sudah berubah atau belum dibuka. Periksa Jadwal.',
  device:'Gunakan peramban terdaftar. Periksa Perangkat saya di Profil.',
  wrong_outlet:'QR untuk outlet lain. Pindai QR di outlet tempatmu bertugas.',
  expired_qr:'QR kedaluwarsa. Pindai QR baru di layar outlet.',
  invalid_qr:'QR tidak dikenali. Pindai QR di layar outlet.',
  fresh_qr:'Tunggu QR baru di layar outlet setelah masuk kembali.',
  timeout:'QR belum terbaca. Arahkan kamera ke seluruh kode di layar.',
}

export async function submitQR(sessionId:Id, qr:string, location:PositionSample, deviceId:Id,selfie?:string):Promise<Receipt> {
  const token=JSON.parse(localStorage.getItem('temu.session')??'null')?.access_token
  if (!token) throw 'login'
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),15000)
  try {
    const result=await temuFetch(import.meta.env.VITE_SUPABASE_URL+'/functions/v1/check-in',{
      method:'POST',cache:'no-store',signal:controller.signal,
      headers:{apikey:import.meta.env.VITE_SUPABASE_KEY,authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({sessionId,qr,location,deviceId,selfie}),
    })
    if (result.status===401) throw 'login'
    const data=await result.json()
    if (!result.ok || !data?.id || data.sessionId!==sessionId) throw data?.error??'network'
    return data
  } finally { clearTimeout(timer) }
}

async function openCamera(video:HTMLVideoElement, signal:AbortSignal, facing:'environment'|'user') {
  if (!navigator.mediaDevices?.getUserMedia) throw 'camera'
  const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:facing}},audio:false})
    .catch(()=>{throw 'camera'})
  const stop=()=>stream.getTracks().forEach(track=>track.stop())
  if (signal.aborted) return stop()
  signal.addEventListener('abort',stop,{once:true})
  video.srcObject=stream
  await video.play().catch(()=>{throw 'camera'})
  return stop
}

async function readCamera(video:HTMLVideoElement, signal:AbortSignal) {
  const stop=await openCamera(video,signal,'environment')
  if(!stop||signal.aborted) return
  const {default:decode}=await import('jsqr')
  const canvas=document.createElement('canvas')
  const context=canvas.getContext('2d',{willReadFrequently:true})!
  while (!signal.aborted) {
    if (video.readyState>=2 && video.videoWidth) {
      const scale=Math.min(1,900/Math.max(video.videoWidth,video.videoHeight))
      const w=canvas.width=Math.round(video.videoWidth*scale)
      const h=canvas.height=Math.round(video.videoHeight*scale)
      context.drawImage(video,0,0,w,h)
      const found=decode(context.getImageData(0,0,w,h).data,w,h,{inversionAttempts:'dontInvert'})
      if (found?.data) {
        stop()
        return found.data
      }
    }
    await new Promise(resolve=>setTimeout(resolve,180))
  }
}

const receiptTime=(r:Receipt,s:Session)=>timeText(r.receivedAt,s.zone)

export function Scan({active,session,receipt,refresh,stale,review}:{
  active:Session,session:Props,receipt?:Receipt,refresh:()=>void,stale:boolean,review:boolean
}) {
  const [phase,setPhase]=useState<'ready'|'scan'|'send'|'selfie'>('ready')
  const [problem,setProblem]=useState('')
  const [saved,setSaved]=useState<Receipt>()
  const [challenge,setChallenge]=useState(false)
  const [selfie,setSelfie]=useState<string>()
  const [available,setAvailable]=useState(false)
  const video=useRef<HTMLVideoElement>(null)
  const current=useRef<AbortController|null>(null)
  const proof=receipt??saved
  useEffect(()=>{
    if (phase==='scan'||phase==='selfie') video.current?.parentElement?.scrollIntoView({block:'center'})
  },[phase])
  useEffect(()=>{
    function cancel() {
      current.current?.abort()
      current.current=null
    }
    window.addEventListener('pagehide',cancel)
    return ()=>{cancel();window.removeEventListener('pagehide',cancel)}
  },[proof])

  function cancel(message='') {
    current.current?.abort()
    setProblem(message)
    setPhase('ready')
  }

  async function front() {
    if (!navigator.onLine) return cancel(messages.network)
    const controller=new AbortController()
    current.current=controller
    setAvailable(false)
    setPhase('selfie')
    const timer=setTimeout(()=>{ cancel(messages.camera) },45000)
    controller.signal.addEventListener('abort',()=>clearTimeout(timer),{once:true})
    try {
      await openCamera(video.current!,controller.signal,'user')
      if(!controller.signal.aborted) setAvailable(true)
    } catch {
      if(!controller.signal.aborted) cancel(messages.camera)
    }
  }

  function capture() {
    const v=video.current!
    if(!v.videoWidth || !v.videoHeight || current.current?.signal.aborted) return cancel(messages.camera)
    const canvas=document.createElement('canvas')
    const scale=Math.min(1,480/Math.max(v.videoWidth,v.videoHeight))
    canvas.width=Math.round(v.videoWidth*scale)
    canvas.height=Math.round(v.videoHeight*scale)
    canvas.getContext('2d')!.drawImage(v,0,0,canvas.width,canvas.height)
    setSelfie(canvas.toDataURL('image/jpeg',.72).split(',')[1])
    cancel()
  }

  async function scan() {
    if (!navigator.onLine) return cancel(messages.network)
    const controller=new AbortController()
    current.current=controller
    const {signal}=controller
    const timer=setTimeout(()=>cancel(messages.timeout),45000)
    signal.addEventListener('abort',()=>clearTimeout(timer),{once:true})
    setProblem('')
    setPhase('scan')
    try {
      const [qr,location]=await Promise.all([readCamera(video.current!,signal),locate()])
      if (signal.aborted || !qr) return
      clearTimeout(timer)
      if (!navigator.onLine) return cancel(messages.network)
      setPhase('send')
      const result=await submitQR(active.id,qr,location,session.device,selfie)
      if (signal.aborted) return
      setSelfie(undefined)
      setSaved(result)
      refresh()
    } catch (error) {
      if (signal.aborted) return
      if (error==='login') return session.logout()
      const code=typeof error==='string'?error:'network'
      if(code==='selfie_required'||code==='invalid_selfie'||code==='location_rejected') {
        setChallenge(code!=='location_rejected')
        setSelfie(undefined)
      }
      setProblem(messages[code]??messages.network)
      // A dropped response may hide a successful commit. Read the authoritative
      // schedule before offering another attempt. Never queue an offline scan.
      if (code==='network' || code==='session') refresh()
    } finally {
      if (!signal.aborted) {
        controller.abort()
        setPhase('ready')
      }
    }
  }

  const reload=<button className="primary" onClick={refresh}>Muat ulang jadwal</button>
  if (proof) return <div className="scan">
    <p role="status"><CircleCheck size={18} aria-hidden/> Absen masuk tercatat pukul {receiptTime(proof,active)}</p>
    <p>{review||challenge?'Bukti masuk perlu diperiksa Captain.':'Kamu tidak perlu memindai lagi untuk sesi ini.'}</p>
    {stale?reload:<a className="primary" href={'/jadwal?tanggal='+active.workDate}>Lihat bukti</a>}
  </div>
  if (!session.account.registered) return <a className="primary" href="/profil">Daftarkan peramban untuk absen</a>
  return <div className="scan">
    <video muted playsInline ref={video} hidden={phase!=='scan'&&phase!=='selfie'}
      aria-label={phase==='selfie'?'Kamera selfie':'Kamera pemindai QR'} data-testid={phase==='scan'?'pemindai':undefined}/>
    {phase==='selfie'?<>
      <p>Pastikan wajahmu terlihat. Hanya Owner yang bisa membuka foto ini.</p>
      <button className="primary" disabled={!available} onClick={capture}>Ambil selfie</button>
      <button className="primary" onClick={()=>cancel(messages.selfie_required)}>Batal</button>
    </>:phase==='scan'?<>
      <p role="status">Arahkan kamera ke QR di layar outlet. Lokasi diperiksa sekali.</p>
      <button className="primary" onClick={()=>cancel()}>Batal</button>
    </>:phase==='send'?<p role="status">Memeriksa QR…</p>:<>
      {problem&&<p role="alert">{problem}</p>}
      {selfie&&<p>Selfie siap dikirim bersama QR berikutnya.</p>}
      {stale?reload:challenge&&!selfie?<button className="primary" onClick={front}>Buka kamera depan</button>:
        problem!==messages.location_rejected&&<button className="primary" onClick={scan}><ScanLine aria-hidden size={20}/>{selfie?'Pindai QR baru':problem?'Coba lagi':'Pindai QR untuk absen'}</button>}
      {selfie&&<button className="primary" onClick={()=>{setSelfie(undefined);setProblem(messages.selfie_required)}}>Hapus selfie</button>}
      {problem&&<details><summary>Bantuan Captain</summary>
        <p>Temui Captain dan sebutkan jam kejadian serta kendalanya.</p>
      </details>}
    </>}
  </div>
}
