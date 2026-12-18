import { useState } from 'react'
import { normalizePhone } from '../../../supabase/functions/_shared/phone'
import { labels, useAction, type Props } from './account'

export function ContactForm({client,account,reload}:Props) {
  const {error,busy,run}=useAction()
  const current=account.profile
  return <form className="account" onSubmit={event=>{
    event.preventDefault()
    const fields = Object.fromEntries(new FormData(event.currentTarget)) as Record<string,string>
    void run(async()=>{
      const phone = normalizePhone(fields.phone)
      if (!phone) throw 'Periksa nomor HP darurat.'
      const {error}=await client.rpc('submit_profile',{...fields,phone})
      if (error) throw error
      reload()
    })
  }}>
    <label>Alamat tinggal<input name="address" required maxLength={240} autoComplete="street-address" defaultValue={current?.address}/></label>
    <label>Nama kontak darurat<input name="contact" required maxLength={80} defaultValue={current?.contact}/></label>
    <label>Nomor HP darurat<input name="phone" type="tel" required defaultValue={current?.phone}/></label>
    {error && <p role="alert">{error}</p>}
    <button disabled={busy} className="primary">{current?'Kirim perubahan':'Simpan profil'}</button>
  </form>
}

export const approver = (role:string) => role==='admin' ? 'Owner' : 'Admin'

export function Device({account,client,device,reload}:Props) {
  const {error,busy,run}=useAction()
  const first=account.first_device
  const reviewer=approver(account.role)
  if (account.registered) return <p>Peramban ini terdaftar untuk absen. Untuk berganti perangkat, masuk di HP baru dan minta persetujuan {reviewer}.</p>
  if (account.requested) return <>
    <p>Menunggu persetujuan {reviewer}. Peramban lama akan dinonaktifkan setelah disetujui.</p>
    <button className="primary" onClick={reload}>Periksa status</button>
  </>
  return <>
    <p>{first?'Gunakan peramban di HP yang kamu pakai untuk absen.':
      `Peramban ini belum terdaftar. Minta persetujuan ${reviewer} untuk mengganti perangkat absen.`}</p>
    <p className="muted">{account.pending?'Pengajuan ini akan menggantikan permintaan sebelumnya.':
      `Jika data peramban dihapus atau kamu berganti HP, kamu perlu persetujuan ${reviewer} untuk mendaftar ulang.`}</p>
    {error && <p role="alert">{error}</p>}
    <button disabled={busy} className="primary" onClick={()=>run(async()=>{
      const {error}=await client.rpc(first?'register_device':'request_device',{device})
      if (error) throw error
      reload()
    })}>{first?'Daftarkan peramban ini':'Ajukan ganti perangkat'}</button>
  </>
}

function Password({client,reload}:Props) {
  const {error,busy,run}=useAction()
  return <form className="account" onSubmit={event=>{
    event.preventDefault()
    const fields=new FormData(event.currentTarget)
    void run(async()=>{
      const password=String(fields.get('password'))
      if(password!==fields.get('confirm'))throw 'Kedua kata sandi harus sama.'
      const {error}=await client.auth.updateUser({password})
      if(error) throw 'Gunakan kata sandi baru yang berbeda dari sandi awal. Periksa koneksi dan coba lagi.'
      reload()
    })
  }}>
    <p className="muted">Gunakan minimal 8 karakter dan pilih sandi yang berbeda dari sandi awal.</p>
    <label>Kata sandi baru<input name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={72}/></label>
    <label>Ulangi kata sandi<input name="confirm" type="password" autoComplete="new-password" required minLength={8} maxLength={72}/></label>
    {error && <p role="alert">{error}</p>}
    <button disabled={busy} className="primary">Simpan kata sandi</button>
  </form>
}

function Upload({account,client,reload}:Props) {
  const {error,busy,run}=useAction()
  const [file,choose]=useState<File>()
  const kind=account.missing[0]
  return <div className="account">
    <p className="muted">Diperlukan oleh {approver(account.role)}. Unggah berkas PDF, JPG, atau PNG hingga 5 MB. Dokumen disimpan privat.</p>
    <label>{labels[kind]}<input type="file" accept="image/jpeg,image/png,application/pdf" onChange={e=>choose(e.target.files?.[0])}/></label>
    {error && <p role="alert">{error}</p>}
    <button disabled={busy||!file} className="primary" onClick={()=>run(async()=>{
      if (!file || !file.size || file.size>5242880) throw 'Periksa ukuran berkas.'
      const {error}=await client.storage.from('dokumen').upload(account.id+'/'+kind,file,{cacheControl:'0'})
      if (error) throw error
      reload()
    })}>Unggah</button>
  </div>
}

export function Activation(props:Props) {
  const {account:a,logout}=props
  const steps = [
    {title:'Ganti kata sandi awal',done:a.password_changed,form:<Password {...props}/>},
    {title:'Lengkapi profil',done:!!a.profile,form:<ContactForm {...props}/>},
    ...(a.documents.length?[{title:'Dokumen pribadi',done:!a.missing.length,form:<Upload key={a.missing[0]} {...props}/>}]:[]),
    ...(a.role==='employee'?[{title:a.first_device?'Perangkat saya':'Ganti perangkat',done:a.registered,form:<Device {...props}/>}]:[]),
  ]
  const index=steps.findIndex(step=>!step.done)
  if (index===-1) return <a href="/hari-ini">Buka Beranda</a>
  return <>
    <div>
      <p className="muted">{a.name} · Langkah {index+1} dari {steps.length}</p>
      <progress value={index+1} max={steps.length}/>
      <h1>{steps[index].title}</h1>
    </div>
    {steps[index].form}
    <button className="plain" onClick={logout}>Keluar</button>
  </>
}
