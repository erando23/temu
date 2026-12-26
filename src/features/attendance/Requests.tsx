import { useEffect,useState } from 'react'
import { useAction,type Props } from '../account/account'
import { LocalTimeField,localTimestamp } from '../schedule/TimeField'
import { display } from '../schedule/pattern'
import { ClipboardPenLine, History, RefreshCw } from 'lucide-react'
import './attendance.css'

const kinds={leave:'Izin',half:'Izin setengah hari',sick:'Sakit',early:'Pulang awal'}
const statuses={pending:'Menunggu',approved:'Disetujui',cancelled:'Dibatalkan',rejected:'Ditolak'}
type Person={id:string,name:string,outlet:string,site:string}
type Item={id:string,person:string,name:string,outlet:string,category:keyof typeof kinds,first:string,last:string,
  reason:string,departure?:string,previous?:string,proof:boolean,status:keyof typeof statuses,created:string,reviewed?:string,
  reviewer:string,decision:string,author:string,mine:boolean,canReview:boolean,canRevise:boolean}
type Board={people:Person[],requests:Item[]}
type Client=Pick<Props,'client'>

async function photo(file:File){
  if(!file.size) return null
  if(file.size>12000000||!file.type.startsWith('image/')) throw 'Pilih foto surat berukuran maksimal 12 MB.'
  const image=await createImageBitmap(file)
  const canvas=document.createElement('canvas')
  const scale=Math.min(1,1600/Math.max(image.width,image.height))
  canvas.width=image.width*scale
  canvas.height=image.height*scale
  const ctx=canvas.getContext('2d')!
  ctx.fillStyle='white'
  ctx.fillRect(0,0,canvas.width,canvas.height)
  ctx.drawImage(image,0,0,canvas.width,canvas.height)
  image.close()
  return canvas.toDataURL('image/jpeg',0.82)
}

export default function Requests({client,today,account}:Props & {today:string}){
  const [board,set]=useState<Board|null>()
  const [rev,refresh]=useState(0)
  const [prior,revise]=useState<Item>()
  const [message,notify]=useState('')
  useEffect(()=>{
    let live=true
    void client.rpc('request_board').then(({data,error})=>{if(live)set(error?null:data)})
    return ()=>{live=false}
  },[client,rev])
  function done(message:string){
    revise(undefined)
    notify(message)
    refresh(v=>v+1)
  }
  return <div className="account requests">
    <a href="/">← Beranda</a><h1>Izin, sakit, dan pulang awal</h1>
    {message&&<p role="status">{message}</p>}
    {board===null?<button onClick={()=>refresh(rev+1)}>Gagal memuat data. Coba lagi.</button>:!board?<p>Memuat…</p>:<>
      {account.role==='employee'&&<p className="form-note">Laporkan kepada Captain atau Manager melalui WhatsApp. Pantau hasilnya di sini.</p>}
      {!!board.people.length&&<p className="form-note">Manager atau Owner lain akan meninjau pengajuan. Cek hasilnya di Riwayat. Jika ditolak, pilih Revisi untuk memperbaiki dan mengirim ulang.</p>}
      {!!board.people.length&&!!board.requests.length&&<a className="history-jump" href="#riwayat">
        <History size={18} aria-hidden/>Lihat riwayat pengajuan ({board.requests.length})
      </a>}
      <div className="request-layout">
        {!!board.people.length&&<Entry key={prior?.id??rev} client={client} today={today} people={board.people}
          prior={prior} cancel={()=>revise(undefined)} done={()=>done('Pengajuan terkirim. Pantau statusnya di Riwayat.')}/>}
        <section id="riwayat" tabIndex={-1} className="account request-history" aria-label="Riwayat pengajuan">
          <div className="intro"><h2><History size={19} aria-hidden/>Riwayat</h2><button className="plain" onClick={()=>refresh(rev+1)}><RefreshCw size={16} aria-hidden/>Muat ulang</button></div>
          {!board.requests.length&&<p className="form-note">Belum ada pengajuan.</p>}
          {board.requests.map(item=><RecordCard key={item.id+item.status} client={client} item={item} done={()=>done('Status pengajuan diperbarui.')}
            revise={()=>{revise(item);notify('');window.scrollTo(0,0)}}/>)}
        </section>
      </div>
    </>}
  </div>
}

function Entry({client,today,people,prior,cancel,done}:Client & {today:string,people:Person[],prior?:Item,cancel:()=>void,done:()=>void}){
  const [kind,choose]=useState<keyof typeof kinds>(prior?.category??'leave')
  const [first,start]=useState(prior?.first??today)
  const [last,end]=useState(prior?.last??today)
  const {run,error,busy}=useAction()
  const range=kind==='leave'||kind==='sick'
  return <form className="panel" onSubmit={e=>{
    e.preventDefault()
    const fields=new FormData(e.currentTarget)
    void run(async()=>{
      const person=people.find(p=>p.id===fields.get('person'))!
      const {error}=await client.rpc('record_request',{site:person.site,person:person.id,first_day:first,last_day:range?last:first,
        category:kind,reason:fields.get('reason'),previous:prior?.id??null,departure:kind==='early'?localTimestamp(fields):null,
        certificate:kind==='sick'?await photo(fields.get('photo') as File):null})
      if(error?.message==='sick_certificate_required')throw 'Lampirkan surat dokter jika sakit setidaknya dua hari berturut-turut.'
      if(error) throw error.code==='23505'?'Ada pengajuan aktif untuk tanggal tersebut.':'Periksa jadwal yang sudah terbit, tanggal, jam, dan kelengkapan bukti.'
      done()
      window.scrollTo(0,0)
    })
  }}><fieldset disabled={busy}>
    <h2><ClipboardPenLine size={20} aria-hidden/>{prior?'Revisi pengajuan':'Catat laporan'}</h2>
    <label>Karyawan<select name="person" defaultValue={prior?.person} required>
      {people.filter(p=>!prior||p.id===prior.person).map(p=><option key={p.id} value={p.id}>{p.name} · {p.outlet}</option>)}
    </select></label>
    <label>Jenis<select value={kind} onChange={e=>choose(e.target.value as keyof typeof kinds)}>
      {Object.entries(kinds).map(([k,v])=><option key={k} value={k}>{v}</option>)}
    </select></label>
    <div className="request-dates">
      <label>Tanggal mulai<input type="date" required value={first} onChange={e=>{start(e.target.value);end(e.target.value)}}/></label>
      {range&&<label>Sampai tanggal<input type="date" required min={first} value={last} onChange={e=>end(e.target.value)}/></label>}
    </div>
    {kind==='sick'&&<>
      <p>Surat dokter wajib jika Anda sakit setidaknya dua hari berturut-turut, meski pengajuan terpisah. Sakit satu hari tanpa surat dokter dicatat sebagai izin tidak dibayar.</p>
      <label>Foto surat dokter<input type="file" accept="image/jpeg,image/png" name="photo" required={last!==first} aria-describedby="photo-format"/></label>
      <small id="photo-format" className="muted">JPG atau PNG, maksimal 12 MB.</small>
    </>}
    {kind==='half'&&<p>Izin dihitung 0,5 hari. Untuk Split, izin berlaku pada sesi kedua.</p>}
    {kind==='early'&&<><p>Bukti masuk yang sah diperlukan. Jika disetujui, pulang awal dihitung 0,5 hari.</p>
      <LocalTimeField key={first} label="pulang" day={first}/></>}
    <label>Keterangan<textarea rows={3} placeholder="Tuliskan alasan pengajuan" required maxLength={500} name="reason" defaultValue={prior?.reason}/></label>
    <button className="primary">{busy?'Mengirim…':'Ajukan'}</button>
    {prior&&<button type="button" className="plain" onClick={cancel}>Batalkan revisi</button>}
    {error&&<p role="alert">{error}</p>}
  </fieldset></form>
}

function RecordCard({client,item:r,done,revise}:Client & {item:Item,done:()=>void,revise:()=>void}){
  const {busy,run,error}=useAction()
  const [src,show]=useState('')
  return <article className="panel">
    <div className="intro"><strong>{r.name} · {r.outlet}</strong>
      <span className="status-pill" data-state={r.status}>{statuses[r.status]}</span>
    </div>
    <p>{r.previous&&'Revisi · '}{r.category==='sick'?(r.proof?'Sakit dibayar penuh':'Sakit tanpa surat · Izin tidak dibayar'):kinds[r.category]}</p>
    <p className="muted">{display(r.first,{dateStyle:'medium'})}{r.first!==r.last&&' – '+display(r.last,{dateStyle:'medium'})}{r.departure&&' · '+r.departure.slice(11,16)}</p>
    <p className="form-note">{r.reason}</p><small>{r.author} · {new Date(r.created).toLocaleString('id-ID')}</small>
    {r.proof&&(src?<><img src={src} alt="Surat dokter"/><button className="plain" onClick={()=>show('')}>Tutup surat</button></>:
      <button className="plain" disabled={busy} onClick={()=>run(async()=>{
        const {data,error}=await client.rpc('request_proof',{ref:r.id})
        if(!data||error) throw 'Surat tidak tersedia.'
        show('data:image/jpeg;base64,'+data)
      })}>Lihat surat dokter</button>)}
    {r.decision&&<p>{r.reviewer} · {r.decision} · {r.reviewed&&new Date(r.reviewed).toLocaleString('id-ID')}</p>}
    {r.canRevise&&<button onClick={revise} className="plain">Revisi</button>}
    {r.status==='pending'&&(r.mine||r.canReview)&&<form onSubmit={e=>{
      e.preventDefault()
      const outcome=(e.nativeEvent as SubmitEvent).submitter?.getAttribute('value')
      const note=new FormData(e.currentTarget).get('note')
      void run(async()=>{
        const {error}=await client.rpc('resolve_request',{ref:r.id,outcome,note})
        if(error) throw 'Periksa versi jadwal, bukti, dan status terbaru sebelum mengambil keputusan.'
        done()
      })
    }}><fieldset disabled={busy}>
      <label>{r.mine?'Alasan pembatalan':'Catatan keputusan'}<input name="note" required maxLength={500}
        placeholder={r.mine?'Tulis alasan pembatalan':'Tulis alasan keputusan'}/></label>
      {r.mine?<button value="cancelled" className="plain">Batalkan</button>:<>
        <button className="primary" value="approved">Setujui</button><button className="plain" value="rejected">Tolak</button>
      </>}
    </fieldset></form>}
    {error&&<p role="alert">{error}</p>}
  </article>
}
