import { useEffect, useState, type ReactNode } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Bell, BookOpenCheck, ChevronDown, ChevronRight, ContactRound, Download, FileLock2, LockKeyhole, LogOut, Pencil, Settings2, Smartphone, type LucideIcon } from 'lucide-react'
import { approver, ContactForm, Device, Password } from './Activation'
import { labels, useAction, type Props, type Contact, type Documents, type DocumentKind } from './account'

function ContactDetails({data}:{data:Contact}) {
  return <div className="contact-info">
    <div><small>Alamat tempat tinggal</small><p>{data.address}</p></div>
    <div><small>Kontak darurat</small><p>{data.contact}</p><p>+{data.phone}</p></div>
  </div>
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

function ProfileSection({icon:Icon,title,hint,attention,expanded,onClose,children}:{
  icon:LucideIcon,title:string,hint:string,attention?:boolean,expanded?:boolean,onClose?:()=>void,children:ReactNode
}){
  return <details className="panel profile-section" open={expanded} onToggle={event=>{if(!event.currentTarget.open) onClose?.()}}>
    <summary>
      <Icon size={21} aria-hidden/>
      <span><strong>{title}</strong><small data-attention={attention}>{hint}</small></span>
      <ChevronDown size={19} aria-hidden/>
    </summary>
    <div className="account profile-content">{children}</div>
  </details>
}

export function Profile({session,preference,choose,children}:{
  session:Props,preference:string,choose:(value:string)=>void,children?:ReactNode
}) {
  const {account:a,logout,client,reload}=session
  const [editing,edit]=useState(false)
  const [password,setPassword]=useState<'closed'|'editing'|'saved'>('closed')
  const owner=a.role==='owner'
  const reviewer=approver(a.role)
  const initials=a.name.trim().split(/\s+/).slice(0,2).map(n=>n[0]).join('').toUpperCase()
  const role=a.role==='admin'?'Manager':a.role==='employee'?'Karyawan':a.role[0].toUpperCase()+a.role.slice(1)
  const deviceStatus=a.requested?'Menunggu persetujuan '+reviewer:
    a.registered?(a.pending?'Aktif · Ada pengajuan penggantian HP':'Aktif di peramban ini'):
    a.first_device?'Belum didaftarkan':'Perlu ganti perangkat'
  const automatic=owner?'Otomatis sesuai waktu':'Ikuti shift'
  return <div className="my-profile">
    <h1>Profil saya</h1>
    <div className="profile-identity">
      <span aria-hidden>{initials}</span>
      <div><strong>{a.name}</strong>
        <p>{[a.position||role,a.outlet].filter(Boolean).join(' · ')}</p>
      </div>
    </div>
    <div className="profile-links">
      <a className="panel install-link" href="/profil/pesan"><Bell size={18} aria-hidden/>Pusat pesan<ChevronRight size={18} aria-hidden/></a>
      <a className="panel install-link" href="/profil/evaluasi"><BookOpenCheck size={18} aria-hidden/>{owner?'Evaluasi tim':'Evaluasi saya'} dan SOP<ChevronRight size={18} aria-hidden/></a>
    </div>
    <ProfileSection icon={ContactRound} title="Data pribadi" attention={a.profile_pending}
      hint={a.profile_pending?'Menunggu persetujuan '+reviewer:'Alamat, kontak darurat, dan dokumen'}>
      <p className="muted">{role} · NIK {a.nik}</p>
      {a.profile_pending?<p role="status">Perubahan profil menunggu persetujuan {reviewer}.</p>:null}
      {editing&&!owner&&!a.profile_pending?<ContactForm {...session} cancel={()=>edit(false)} onSent={()=>edit(false)}/>:<>
        {a.profile&&<ContactDetails data={a.profile}/>}
        {a.profile_pending?<button className="plain" onClick={reload}>Periksa status profil</button>:
          !owner&&<button className="plain profile-action" onClick={()=>edit(true)}><Pencil size={17} aria-hidden/>Ajukan perubahan profil</button>}
      </>}
      <div className="account profile-documents">
        <h2><FileLock2 aria-hidden size={18}/>Dokumen pribadi</h2>
        <Downloads client={client} id={a.id} data={a}/>
      </div>
    </ProfileSection>
    {!owner&&<ProfileSection icon={Smartphone} title="Perangkat absen" hint={deviceStatus}
      attention={!a.registered||a.pending} expanded={!a.registered||a.pending}>
      {!['employee','purchasing'].includes(a.role)&&!a.registered&&<p className="muted">Pendaftaran hanya diperlukan untuk absen pribadi. Anda tetap dapat mengelola tim.</p>}
      <Device {...session}/>
    </ProfileSection>}
    <ProfileSection icon={Settings2} title="Pengaturan akun" hint={'Kata sandi · Tema '+(preference||automatic)}
      onClose={()=>setPassword('closed')}>
      <label>Tema aplikasi
        <select value={preference} onChange={e=>choose(e.target.value)}>
          <option value="">{automatic}</option><option>Rimbun</option><option>Senja</option>
        </select>
      </label>
      {password==='editing'?<Password {...session} cancel={()=>setPassword('closed')} onSaved={()=>setPassword('saved')}/>:<>
        {password==='saved'&&<p role="status">Kata sandi sudah diubah.</p>}
        <button className="plain profile-action" onClick={()=>setPassword('editing')}><LockKeyhole size={18} aria-hidden/>Ganti kata sandi</button>
      </>}
      <a className="install-link" href="/profil/pasang"><Download size={18} aria-hidden/>Pasang Temu<ChevronRight size={18} aria-hidden/></a>
      {children}
    </ProfileSection>
    <button className="plain profile-logout" onClick={logout}><LogOut size={18} aria-hidden/>Keluar</button>
  </div>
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
      if (error) setNotice('Gagal memuat data aktivasi.')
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
      {data.profile_request&&data.profile&&<strong>Data saat ini</strong>}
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
        <p>Pastikan pemohon adalah pemilik akun. Jika disetujui, peramban lama akan kehilangan akses absen.</p>
        <div className="actions"><button className="primary" disabled={busy} onClick={()=>review('device',true)}>Setujui perangkat</button>
          <button className="plain" disabled={busy} onClick={()=>review('device',false)}>Tolak perangkat</button></div>
      </>}
      {data.active && <button className="plain" disabled={busy} onClick={()=>{
        if (confirm('Cabut akses absen dan batalkan pengajuan perangkat?')) save('revoke_device',{},'Akses perangkat dicabut.')
      }}>Cabut akses perangkat</button>}
      </details>
      <details><summary>Dokumen pribadi</summary>
      <Downloads client={client} id={person} data={data}/>
      <form className="account" onSubmit={e=>{
        e.preventDefault()
        save('set_documents',{required:new FormData(e.currentTarget).getAll('required')},'Persyaratan tersimpan.')
      }}>
        <p className="muted">Pilih hanya dokumen yang wajib diunggah. Karyawan perlu melengkapinya sebelum membuka Beranda.</p>
        {(Object.keys(labels) as DocumentKind[]).map(k=><label key={k}>
          <input type="checkbox" name="required" value={k} defaultChecked={data.documents.includes(k)}/> {labels[k]}
        </label>)}
        <button className="primary" disabled={busy}>Simpan persyaratan</button>
      </form>
      </details>
    </>}
  </div>
}
