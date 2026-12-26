import {displayText} from '../../app/displayText'
import {useState} from 'react'
import type {Props} from '../account/account'
import {usePrivateBoard} from '../account/usePrivateBoard'
import type {Notice} from './dispatch'
import {deviceKey} from './DeviceAlerts'
import '../payroll/components.css'

const kinds={schedule:'Jadwal terbit atau diperbarui',before:'Sebelum shift',missing:'Belum absen',split:'Sesi kedua shift Split',
  decision:'Keputusan pengajuan',evaluation:'Evaluasi disahkan',sop:'Catatan SOP',daily:'Laporan Owner'}
type Post={ref:string,title:string,body:string,site:string|null,version:number,seen:number}
type Board={items:Notice[],posts?:Post[],sites:{id:string,name:string}[],enabled:string[],minutes:number,reportTime?:string}

export default function Inbox({client,account}:Pick<Props,'client'|'account'>){
  const {data,refresh}=usePrivateBoard<Board>(client,'inbox',{})
  const [edit,setEdit]=useState<Post>()
  const [busy,lock]=useState(false)
  const [error,warn]=useState('')
  const [saved,notify]=useState('')
  const key=deviceKey(account.id)
  const [alerts,setAlerts]=useState(()=>localStorage.getItem(key)==='on')
  function enable(value:boolean){
    localStorage.setItem(key,value?'on':'off')
    setAlerts(value)
    window.dispatchEvent(new Event('temu-alerts'))
  }
  async function save(name:string,args:Record<string,unknown>){
    lock(true);warn('');notify('')
    try{
      const {error}=await client.rpc(name,args)
      if(error)throw Error()
      setEdit(undefined);refresh()
      notify(name==='set_report_time'?'Jam laporan tersimpan.':name==='publish_bulletin'?'Pengumuman diterbitkan.':
        name==='notice_settings'?'Pengaturan tersimpan.':'Pesan ditandai sudah dibaca.')
    }catch{warn('Perubahan belum tersimpan. Periksa koneksi, izin, dan versi terbaru.');refresh()}
    finally{lock(false)}
  }
  return <div className="account payroll">
    <h1>Pusat pesan</h1>
    <button className="plain" onClick={()=>{setEdit(undefined);refresh()}}>Muat ulang pesan</button>
    {error&&<p role="alert">{error}</p>}
    {!data?data===null?<p role="alert">Periksa akses dan koneksi.</p>:<p>Memuat pesan…</p>:<fieldset disabled={busy}>
      <strong>{data.items.filter(m=>!m.read).length} belum dibaca</strong>
      {saved&&<p role="status">{saved}</p>}
      <details><summary>Saluran pesan</summary>
        <p>Kotak masuk aktif. Pemberitahuan lokal hanya muncul saat Temu terbuka di layar. Telegram dan layanan notifikasi jarak jauh belum terhubung.</p>
        <button className="plain" onClick={async()=>{
          if(alerts){enable(false);return}
          try{if(await Notification.requestPermission()!=='granted')throw Error()
            enable(true);warn('')
          }catch{warn('Pemberitahuan perangkat tidak tersedia. Anda tetap dapat membaca pesan di sini.')}
        }}>{alerts?'Nonaktifkan pemberitahuan lokal':'Aktifkan pemberitahuan lokal'}</button>
      </details>
      {data.posts&&<>
        <details><summary>Pengaturan pengingat</summary>
          {data.reportTime&&<form className="account" onSubmit={e=>{
            e.preventDefault()
            void save('set_report_time',{at_hour:new FormData(e.currentTarget).get('hour')})
          }}>
            <label>Jam laporan harian Owner<input type="time" name="hour" required defaultValue={data.reportTime}/></label>
            <button className="plain">Simpan jam laporan</button>
          </form>}
          <form className="account" onSubmit={e=>{
            e.preventDefault();const f=new FormData(e.currentTarget)
            void save('notice_settings',{enabled:f.getAll('enabled'),minutes:Number(f.get('minutes'))})
          }}>
            {Object.entries(kinds).map(([key,label])=><label className="pay-check" key={key}>
              <input type="checkbox" name="enabled" value={key} defaultChecked={data.enabled.includes(key)}/>{label}</label>)}
            <label>Menit sebelum sesi<input name="minutes" type="number" min="1" max="180" required defaultValue={data.minutes}/></label>
            <button className="primary">Simpan pengingat</button>
          </form>
        </details>
        <details><summary>Kelola pengumuman</summary>
          <form className="panel account" key={edit?.ref??'new'} onSubmit={e=>{
            e.preventDefault();const f=new FormData(e.currentTarget)
            void save('publish_bulletin',{title:f.get('title'),body:f.get('body'),site:edit?.site||f.get('site')||null,
              ref:edit?.ref??null,expected:edit?.version??null})
          }}>
            <label>Penerima<select name="site" disabled={!!edit} defaultValue={edit?.site??''}>
              <option value="">Seluruh usaha</option>{data.sites.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
            <label>Judul<input required name="title" maxLength={100} defaultValue={edit?.title}/></label>
            <label>Isi pengumuman<textarea required name="body" maxLength={1200} defaultValue={edit?.body}/></label>
            <button className="primary">{edit?'Terbitkan versi baru':'Terbitkan pengumuman'}</button>
            {edit&&<button className="plain" type="button" onClick={()=>setEdit(undefined)}>Batal</button>}
          </form>
          {data.posts.map(p=><button className="plain" key={p.ref} onClick={()=>setEdit(p)}>Ubah {p.title} · v{p.version} · {p.seen} pembaca</button>)}
        </details>
      </>}
      {data.items.map(m=><article className="panel account" key={m.id}>
        <small>{new Date(m.at).toLocaleString('id-ID',{timeZone:account.time_zone})} · {m.read?'Dibaca':'Baru'}</small>
        <h2>{m.kind==='bulletin'?m.title:displayText(m.title)}</h2><p style={{whiteSpace:'pre-wrap'}}>{m.kind==='split'||m.kind==='missing'?m.body.replace(/^Sesi kedua Split · /,'Sesi kedua shift Split · '):m.body}</p>
        {m.link&&<a href={m.link}>Buka sumber</a>}
        {!m.read&&<button className="plain" onClick={()=>save('read_notice',{ref:m.id})}>Tandai sudah dibaca</button>}
      </article>)}
      {!data.items.length&&<p>Belum ada pesan.</p>}
    </fieldset>}
  </div>
}
