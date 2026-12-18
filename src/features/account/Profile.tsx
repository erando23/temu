import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ContactRound, FileLock2, Smartphone, LogOut } from 'lucide-react'
import { approver, ContactForm, Device } from './Activation'
import { labels, useAction, type Props, type Contact, type Documents, type DocumentKind } from './account'

function ContactDetails({data}:{data:Contact}) {
  return <div><p>{data.address}</p><p className="muted">Darurat · {data.contact} · +{data.phone}</p></div>
}

function Downloads({client,id,data}:{client:SupabaseClient,id:string,data:Documents}) {
  const {busy,error,run}=useAction()
  return <>
    {!data.documents.length && <p className="muted">Tidak ada dokumen wajib.</p>}
    {data.documents.map(kind=>data.missing.includes(kind) ?
      <p key={kind}>{labels[kind]} · Belum diunggah</p> :
      <button key={kind} disabled={busy} className="plain" onClick={()=>run(async()=>{
        const result=await client.storage.from('dokumen').download(id+'/'+kind)
        if (result.error) throw result.error
        const link=document.createElement('a')
        link.href=URL.createObjectURL(result.data)
        const ext=result.data.type==='application/pdf'?'pdf':result.data.type==='image/png'?'png':'jpg'
        link.download=labels[kind]+'.'+ext
        link.click()
        window.setTimeout(()=>URL.revokeObjectURL(link.href),1000)
      })}>Unduh {labels[kind]}</button>)}
    {error && <p role="alert">{error}</p>}
  </>
}

export function Profile(props:Props) {
  const {account:a,logout,client}=props
  return <>
    <div className="intro"><div><h1>Profil saya</h1>
      <p>{a.name} · {a.nik}</p><p className="muted">{a.position} · {a.outlet}</p></div>
      <button className="plain" onClick={logout}><LogOut size={17}/> Keluar</button>
    </div>
    <div className="profile-grid">
      <section className="panel account">
        <h2><ContactRound/>Data diri</h2>
        {a.profile && <ContactDetails data={a.profile}/>}
        {a.profile_pending?<p role="status">Perubahan profil menunggu persetujuan {approver(a.role)}.</p>:
          a.role!=='owner' && <details><summary>Ajukan perubahan profil</summary><ContactForm {...props}/></details>}
      </section>
      {a.role!=='owner' && <section className="panel account">
        <h2><Smartphone/>Perangkat saya</h2>
        {a.role!=='employee' && !a.registered && <p className="muted">Akses tim tetap tersedia. Pendaftaran ini khusus untuk absen pribadi.</p>}
        <Device {...props}/>
      </section>}
      <section className="panel account"><h2><FileLock2/>Dokumen pribadi</h2>
        <Downloads client={client} id={a.id} data={a}/>
      </section>
    </div>
  </>
}

type Review = Documents & {
  profile:Contact|null, pending_profile:Contact|null, profile_request:string|null, device_request:string|null, active:boolean
}

export function ReviewAccount({client,person}:{client:SupabaseClient,person:string}) {
  const [data,setData]=useState<Review>()
  const [notice,setNotice]=useState('')
  const {busy,error,run}=useAction()
  useEffect(()=>{
    let cancelled=false
    client.rpc('review_status',{person}).then(({data,error})=>{
      if (cancelled) return
      if (error) setNotice('Tidak dapat memuat data aktivasi.')
      else setData(data)
    })
    return ()=>{cancelled=true}
  },[client,person])
  function save(rpc:string,args:Record<string,unknown>,message:string) {
    setNotice('')
    void run(async()=>{
      const {error}=await client.rpc(rpc,{person,...args})
      if (error) throw error
      const result=await client.rpc('review_status',{person})
      if (result.error) throw result.error
      setData(result.data)
      setNotice(message)
    })
  }
  function review(kind:'device'|'profile',approve:boolean) {
    const request_id=kind==='device'?data?.device_request:data?.profile_request
    save('review_registration',{kind,approve,request_id},(kind==='device'?'Perangkat':'Profil')+(approve?' disetujui.':' ditolak.'))
  }
  return <div className="account review">
    {!data&&!notice&&<p className="muted">Memuat data akun…</p>}
    {notice && <p role="status">{notice}</p>}{error && <p role="alert">{error}</p>}
    {data && <>
      <details open={!!data.profile_request}><summary>Data diri</summary>
      {data.profile?<ContactDetails data={data.profile}/>:<p className="muted">Belum dilengkapi.</p>}
      {data.profile_request && data.pending_profile && <>
        <strong>Usulan perubahan</strong><ContactDetails data={data.pending_profile}/>
        <div className="actions"><button className="primary" disabled={busy} onClick={()=>review('profile',true)}>Setujui profil</button>
          <button className="plain" disabled={busy} onClick={()=>review('profile',false)}>Tolak profil</button></div>
      </>}
      </details>
      <details open={!!data.device_request}><summary>Perangkat absen</summary>
      <p>{data.active?'Ada peramban terdaftar.':'Belum ada peramban aktif.'}</p>
      {data.device_request && <>
        <p>Pastikan pemohon adalah pemilik akun. Persetujuan akan mencabut akses absen peramban lama.</p>
        <div className="actions"><button className="primary" disabled={busy} onClick={()=>review('device',true)}>Setujui perangkat</button>
          <button className="plain" disabled={busy} onClick={()=>review('device',false)}>Tolak perangkat</button></div>
      </>}
      {data.active && <button className="plain" disabled={busy} onClick={()=>{
        if (confirm('Cabut akses absen dan batalkan pengajuan perangkat?')) save('revoke_device',{},'Perangkat dicabut.')
      }}>Cabut akses perangkat</button>}
      </details>
      <details><summary>Dokumen pribadi</summary>
      <Downloads client={client} id={person} data={data}/>
      <form className="account" onSubmit={e=>{
        e.preventDefault()
        save('set_documents',{required:new FormData(e.currentTarget).getAll('required')},'Persyaratan tersimpan.')
      }}>
        <p className="muted">Pilih hanya dokumen wajib. Karyawan perlu melengkapinya sebelum masuk ke Beranda.</p>
        {(Object.keys(labels) as DocumentKind[]).map(k=><label key={k}>
          <input type="checkbox" name="required" value={k} defaultChecked={data.documents.includes(k)}/> {labels[k]}
        </label>)}
        <button className="primary" disabled={busy}>Simpan persyaratan</button>
      </form>
      </details>
    </>}
  </div>
}
