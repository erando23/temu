import { useEffect, useId, useRef, useState } from 'react'
import { Eye, EyeOff, LockKeyhole, Smartphone, CloudUpload } from 'lucide-react'
import { normalizePhone } from '../../../supabase/functions/_shared/phone'
import { labels, useAction, type Props } from './account'

export function PasswordField({label,name,login=false}:{label:string,name:'password'|'confirm',login?:boolean}) {
  const [visible,show]=useState(false)
  const id=useId()
  const description=name==='confirm'?'konfirmasi kata sandi':label.toLowerCase()
  return <div className="secret-field">
    <label htmlFor={id}>{label}</label>
    <span className="input-line">
      <LockKeyhole aria-hidden/>
      <input id={id} name={name} type={visible?'text':'password'} required
        autoComplete={login?'current-password':'new-password'} autoCapitalize="none" spellCheck={false}
        placeholder={login?'Kata sandi':name==='confirm'?'Ketik ulang kata sandi':'Minimal 8 karakter'}
        minLength={login?undefined:8} maxLength={login?undefined:72}
        enterKeyHint={login||name==='confirm'?'go':'next'}/>
      <button type="button" className="plain" aria-controls={id}
        aria-label={(visible?'Sembunyikan ':'Tampilkan ')+description} onClick={()=>show(!visible)}>
        {visible?<EyeOff aria-hidden/>:<Eye aria-hidden/>}
      </button>
    </span>
  </div>
}

export function ContactForm({client,account,reload,cancel,onSent}:Props&{cancel?:()=>void,onSent?:()=>void}) {
  const {error,busy,run}=useAction()
  const current=account.profile
  return <form className="account" onSubmit={event=>{
    event.preventDefault()
    const fields = Object.fromEntries(new FormData(event.currentTarget)) as Record<string,string>
    void run(async()=>{
      if(!fields.address.trim()||!fields.contact.trim()) throw 'Lengkapi alamat dan nama kontak darurat.'
      const phone = normalizePhone(fields.phone)
      if (!phone) throw 'Periksa nomor HP kontak darurat. Gunakan awalan 08 atau +62.'
      const {error}=await client.rpc('submit_profile',{...fields,phone})
      if (error) throw error
      onSent?.()
      reload()
    })
  }}>
    <p className="form-note">{current?'Perubahan berlaku setelah disetujui '+approver(account.role)+'.':
      'Isi alamat Anda dan data kontak darurat.'}</p>
    <label>Alamat tempat tinggal<input name="address" required enterKeyHint="next" placeholder="Jalan, nomor rumah, kota" maxLength={240} autoComplete="street-address" defaultValue={current?.address}/></label>
    <label>Nama kontak darurat<input name="contact" autoComplete="off" enterKeyHint="next" placeholder="Nama anggota keluarga atau kerabat" required maxLength={80} defaultValue={current?.contact}/></label>
    <label>Nomor HP kontak darurat<input name="phone" type="tel" inputMode="tel" enterKeyHint="done" autoComplete="off" placeholder="08xx xxxx xxxx" required defaultValue={current?.phone}/></label>
    {error && <p role="alert">{error}</p>}
    <button disabled={busy} className="primary">{busy?'Menyimpan…':current?'Kirim perubahan':'Simpan profil'}</button>
    {cancel&&<button type="button" className="plain" disabled={busy} onClick={cancel}>Batal</button>}
  </form>
}

export const approver = (role:string) => role==='admin' ? 'Owner' : 'Manager'

export function Device({account,client,device,reload}:Props) {
  const {error,busy,run}=useAction()
  const first=account.first_device
  const reviewer=approver(account.role)
  if (account.registered) return account.pending?<>
    <p>Permintaan ganti perangkat menunggu persetujuan {reviewer}. Peramban ini tetap aktif sampai permintaan disetujui.</p>
    <p className="muted">Jika Anda tidak mengajukan permintaan ini, segera hubungi {reviewer}.</p>
    <button className="plain" onClick={reload}>Periksa status perangkat</button>
  </>:<p>Peramban ini terdaftar untuk absen. Untuk berganti perangkat, masuk di HP baru. Minta persetujuan {reviewer}.</p>
  if (account.requested) return <div className="account">
    <p role="status" className="access-note">Menunggu persetujuan {reviewer}. Setelah disetujui, Anda dapat absen dari perangkat ini.</p>
    {['employee','purchasing'].includes(account.role)&&<p className="muted">Status diperbarui otomatis selama halaman ini terbuka.</p>}
    <button className="primary" onClick={reload}>Periksa status</button>
  </div>
  return <div className="account">
    <div className="access-note device-note">
      <Smartphone size={22} aria-hidden/>
      <div><strong>{first?'Gunakan HP yang Anda pakai untuk absen':'Masuk dari HP atau peramban baru?'}</strong>
        <p>{first?'Setelah mendaftar, gunakan peramban yang sama setiap kali absen.':
          `Penggantian perangkat perlu persetujuan ${reviewer}. Setelah disetujui, Anda tidak dapat lagi absen melalui peramban lama.`}</p>
      </div>
    </div>
    {first&&<p className="muted">Jika Anda berganti HP atau menghapus data peramban, Anda perlu persetujuan {reviewer} untuk mendaftar ulang.</p>}
    {account.pending&&<p className="muted">Pengajuan ini akan menggantikan pengajuan sebelumnya.</p>}
    {error&&<p role="alert">{error}</p>}
    <button disabled={busy} className="primary" onClick={()=>run(async()=>{
      const {error}=await client.rpc(first?'register_device':'request_device',{device})
      if(error) throw error
      reload()
    })}>{busy?'Memproses…':first?'Daftarkan perangkat ini':'Ajukan penggantian perangkat'}</button>
  </div>
}

export function Password({client,reload,cancel,onSaved}:Props&{cancel?:()=>void,onSaved?:()=>void}) {
  const {error,busy,run}=useAction()
  return <form className="account" onSubmit={event=>{
    event.preventDefault()
    const fields=new FormData(event.currentTarget)
    void run(async()=>{
      const password=String(fields.get('password'))
      if(password!==fields.get('confirm'))throw 'Kedua kata sandi harus sama.'
      const {error}=await client.auth.updateUser({password})
      if(error) throw 'Pilih kata sandi yang berbeda dari kata sandi sebelumnya. Periksa koneksi. Coba lagi.'
      if(onSaved) onSaved()
      else reload()
    })
  }}>
    <p className="muted">{onSaved?'Gunakan minimal 8 karakter. Pilih kata sandi yang berbeda dari kata sandi sebelumnya.':'Ganti kata sandi awal atau sementara dengan kata sandi pribadi minimal 8 karakter.'}</p>
    <PasswordField label="Kata sandi baru" name="password"/>
    <PasswordField label="Ulangi kata sandi" name="confirm"/>
    {error && <p role="alert">{error}</p>}
    <button disabled={busy} className="primary">{busy?'Menyimpan…':'Simpan kata sandi'}</button>
    {cancel&&<button type="button" className="plain" disabled={busy} onClick={cancel}>Batal</button>}
  </form>
}

function Upload({account,client,reload}:Props) {
  const {error,busy,run}=useAction()
  const [file,choose]=useState<File>()
  const kind=account.missing[0]
  const invalid=file&&(!file.size||file.size>5242880?'Pilih berkas yang tidak kosong dan berukuran maksimal 5 MB.':
    file.type&&!['image/jpeg','image/png','application/pdf'].includes(file.type)?'Gunakan berkas PDF, JPG, atau PNG.':'')
  const id=useId()
  return <div className="account">
    <p className="muted">Unggah dokumen yang diminta dalam format PDF, JPG, atau PNG. Ukuran maksimal 5 MB per berkas.</p>
    <div className="file-picker">
      <label htmlFor={id}>{labels[kind]}</label>
      <input id={id} type="file" accept="image/jpeg,image/png,application/pdf" disabled={busy}
        onChange={e=>choose(e.target.files?.[0])}/>
      <label className="file-choice" aria-hidden="true" htmlFor={id}>
        <CloudUpload size={20} aria-hidden/>
        <span>{file?file.name:'Pilih foto atau berkas'}</span>
      </label>
    </div>
    {account.missing.length>1&&<p className="muted">Setelah ini, masih ada {account.missing.length-1} dokumen yang perlu diunggah.</p>}
    {(invalid||error)&&<p role="alert">{invalid||error}</p>}
    <button disabled={busy||!file||!!invalid} className="primary" onClick={()=>run(async()=>{
      if(!file||invalid) return
      const {error}=await client.storage.from('dokumen').upload(account.id+'/'+kind,file,{cacheControl:'0'})
      if(error) throw error
      reload()
    })}>{busy?'Mengunggah…':'Unggah'}</button>
  </div>
}

export function Activation(props:Props) {
  const {account:a,logout,reload}=props
  const [submitted,setSubmitted]=useState<Props['account']>()
  const title=useRef<HTMLHeadingElement>(null)
  const saving=submitted===a
  const stepProps={...props,reload:()=>{
    setSubmitted(a)
    reload()
  }}
  const steps=[
    {title:'Buat kata sandi',done:a.password_changed,form:<Password {...stepProps}/>},
    {title:'Lengkapi data diri',done:!!a.profile,form:<ContactForm {...stepProps}/>},
    ...(a.documents.length?[{title:'Dokumen pribadi',done:!a.missing.length,form:<Upload key={a.missing[0]} {...stepProps}/>}]:[]),
    ...(['employee','purchasing'].includes(a.role)&&!a.registered?[{title:a.first_device?'Perangkat absen':a.requested?'Pengajuan terkirim':'Ganti perangkat absen',
      done:a.registered,form:<Device {...stepProps}/>}]:[]),
  ]
  const index=steps.findIndex(step=>!step.done)
  const current=steps[index]
  const replacement=['employee','purchasing'].includes(a.role)&&!a.first_device&&index===steps.length-1
  useEffect(()=>{
    title.current?.focus({preventScroll:true})
    window.scrollTo(0,0)
  },[index,current?.title,a.missing[0]])
  if(!current) return <a href="/hari-ini">Buka Beranda</a>
  return <div className="activation">
    <div className="activation-person">
      <div><strong>{a.name}</strong><p className="muted">{a.outlet}</p></div>
      <button className="plain" onClick={logout}>Keluar</button>
    </div>
    {!replacement&&<div className="activation-progress">
      <span>Aktivasi akun</span><strong>Langkah {index+1} dari {steps.length}</strong>
      <progress aria-label="Aktivasi akun" value={index+1} max={steps.length}/>
    </div>}
    <h1 tabIndex={-1} ref={title}>{current.title}</h1>
    {saving?<p role="status">Memeriksa status akun…</p>:current.form}
  </div>
}
