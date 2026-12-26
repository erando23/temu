import { LocalTimeField, localTimestamp } from '../schedule/TimeField'
import { useEffect, useState, type FormEvent } from 'react'
import { maxBytes, previewDigest, previewLog, type ImportPreview, type Mapping } from '../../../supabase/functions/p208/parse'
import { useAction, type Props } from '../account/account'
import type { Outlet } from '../people/Directory'
import { localDay } from '../schedule/session'

export function stamp(at:string,zone:string) {
  return new Date(at).toLocaleString('id-ID',{dateStyle:'medium',timeStyle:'medium',timeZone:zone})
}

type Machine={id:string,name:string,zone:string,outletId:string}
type Placement={id:string,outletId:string,name:string,nik:string,startsOn:string,endsOn:string|null}
type Setup={
  machines:Machine[],placements:Placement[],mappings:(Mapping & {id:string})[]
}

export default function Preview({client}:Pick<Props,'client'>) {
  const [setup,setSetup]=useState<Setup & {outlets:Outlet[]}>()
  const [selected,select]=useState('')
  const [version,reload]=useState(0)
  const [failed,fail]=useState(false)
  const {run,busy,error}=useAction()
  useEffect(()=>{
    let live=true
    Promise.all([client.rpc('p208_setup'),client.from('outlets').select('id,name').order('name')])
      .then(([data,sites])=>{
        if (!live) return
        if (data.error || sites.error) fail(true)
        else setSetup({...data.data,outlets:sites.data})
      }).catch(()=>{if (live) fail(true)})
    return ()=>{live=false}
  },[client,version])
  if (failed) return <p role="alert">Mesin tidak tersedia. Periksa akses dan koneksi. <a href="/profil/p208">Coba lagi</a></p>
  if (!setup) return <p role="status">Memuat mesin…</p>
  const {machines,placements,mappings,outlets}=setup
  const machine=machines.find(m=>m.id===selected)??machines[0]
  const links=mappings.filter(m=>m.machineId===machine?.id)
  function save(action:string,extra:Record<string,string>={}) {
    return (event:FormEvent<HTMLFormElement>)=>{
      event.preventDefault()
      const fields=Object.fromEntries(new FormData(event.currentTarget))
      run(async()=>{
        const result=await client.rpc(action,{...fields,...extra, ...(fields.exclusive_end===''?{exclusive_end:null}:{})})
        if (result.error) throw result.error.code==='23P01'?'ID lokal sudah digunakan dalam rentang ini. Tutup pemetaan lama dulu.':
          'Gagal menyimpan. Periksa nama mesin, tanggal penempatan, dan hak akses.'
        if (action==='p208_machine') select(result.data)
        setSetup(undefined)
        reload(v=>v+1)
      })
    }
  }
  return <>
    <a href="/">← Beranda</a>
    <h1>Mesin P208</h1>
    <p>Hanya untuk simulasi. Format asli P208 belum divalidasi. Jangan gunakan data karyawan, gambar, atau templat sidik jari.</p>
    <section className="panel team account">
      {!!machines.length&&<label>Mesin dan outlet<select value={machine.id} disabled={busy} onChange={e=>select(e.target.value)}>
        {machines.map(m=><option key={m.id} value={m.id}>{m.name} · {outlets.find(o=>o.id===m.outletId)?.name} · {m.zone}</option>)}
      </select></label>}
      <details open={!machines.length}><summary>Daftarkan mesin</summary>
        <form onSubmit={save('p208_machine')}><fieldset disabled={busy}>
          <label>Nama mesin<input name="label" required maxLength={60}/></label>
          <label>Outlet<select name="site">{outlets.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
          <button className="primary">Tambah mesin</button>
        </fieldset></form>
      </details>
      {machine&&<details key={machine.id} open={!links.length}><summary>Pemetaan ID lokal ({links.length})</summary>
        {links.map(l=><article className="account review" key={l.id}>
          <strong>{l.localId} · {placements.find(p=>p.id===l.placementId)?.name??'Penempatan dibatalkan'}</strong>
          {l.endsAt&&Date.parse(l.endsAt)<=Date.parse(l.startsAt)?<p>Pemetaan dibatalkan</p>:<>
          <p>{new Date(l.startsAt).toLocaleString('id-ID',{timeZone:machine.zone})} – {l.endsAt?new Date(l.endsAt).toLocaleString('id-ID',{timeZone:machine.zone}):'sekarang'}</p>
          <details><summary>Tutup pemetaan</summary>
            <p>Untuk membatalkan pemetaan, masukkan tanggal mulai sebagai batas akhir. Batas akhir hanya dapat dimajukan.</p>
            <form onSubmit={save('p208_end',{link:l.id})}><fieldset disabled={busy}>
              <label>Tidak berlaku mulai<input type="date" name="exclusive_end" min={localDay(new Date(l.startsAt),machine.zone)} required/></label>
              <button className="primary">Simpan batas akhir</button>
            </fieldset></form>
          </details></>}
        </article>)}
        <form onSubmit={save('p208_map',{machine:machine.id})}><fieldset disabled={busy}>
          <label>ID lokal<input name="local_code" inputMode="numeric" pattern="[0-9]{1,16}" required/></label>
          <label>Penempatan<select name="placement" required defaultValue="">
            <option value="" disabled>Pilih karyawan</option>
            {placements.filter(p=>p.outletId===machine.outletId).map(p=><option key={p.id} value={p.id}>
              {p.name} · {p.nik} · {p.startsOn} – {p.endsOn??'aktif'}</option>)}
          </select></label>
          <label>Berlaku mulai<input name="first_day" type="date" required/></label>
          <label>Tidak berlaku mulai (opsional)<input name="exclusive_end" type="date"/></label>
          <button className="primary">Simpan pemetaan</button>
        </fieldset></form>
      </details>}
      {error&&<p role="alert">{error}</p>}
    </section>
    {machine&&<Transactions key={machine.id} client={client} machine={machine} links={links} placements={placements}/>}
  </>
}

type Batch={id:string,uploadedAt:string,first:string,last:string,author:string,added:number,duplicates:number,
  from:string|null,to:string|null,clockOk:boolean,unlinked:{id:string,at:string,localId:string,verification:string}[]}

function Transactions({client,machine,links,placements}:Pick<Props,'client'>&{machine:Machine,links:Mapping[],placements:Placement[]}) {
  const [preview,setPreview]=useState<{bytes:Uint8Array,result:ImportPreview}>()
  const [checked,check]=useState(false)
  const [confirmed,confirm]=useState<{added:number,duplicates:number}>()
  const [history,setHistory]=useState<Batch[]|null>()
  const [full,complete]=useState(false)
  useEffect(()=>{
    let live=true
    void client.rpc('p208_history',{machine:machine.id}).then(({data,error})=>{
      if (live) setHistory(error?null:data)
    })
    return ()=>{live=false}
  },[machine.id,client,confirmed])
  const {run,busy,error}=useAction()
  function clear() {setPreview(undefined); check(false); confirm(undefined); complete(false)}
  const today=localDay(new Date(Date.now()-86400000),machine.zone)
  const local=(at:string)=>stamp(at,machine.zone)
  const example=['TEMU-TEST-1',machine.id,machine.zone].join('\t')+'\n101\t'+(links.at(-1)?.localId??'007')+'\t'+today+'T07:55:00\tFP'
  const result=preview?.result
  return <section className="panel team account">
    <h2>Impor catatan mesin · TEMU-TEST-1</h2>
    <a href={'/profil/rekonsiliasi?outlet='+machine.outletId}>Periksa selisih dan penutupan</a>
    <details><summary>Riwayat impor · {machine.zone}</summary>
      {history===null?<p role="alert">Gagal memuat riwayat.</p>:!history?.length?<p>Belum ada riwayat.</p>:
        history.map(b=><article className="account review" key={b.id}>
          <strong>{local(b.uploadedAt)} · {b.author}</strong>
          <p>{b.from?'Lengkap sesuai konfirmasi':'Sebagian'} · {b.added} baru · {b.duplicates} duplikat</p>
          <p>Transaksi {local(b.first)} hingga {local(b.last)}.</p>
          {b.from&&b.to&&<p>Cakupan mulai {local(b.from)} hingga sebelum {local(b.to)}.</p>}
          <p>{b.clockOk?'Jam sudah diperiksa':'Jam perlu diperiksa'}</p>
          {b.unlinked.map(l=><p key={l.id}>Sesi belum pasti · Catatan {l.id} · ID {l.localId} · {local(l.at)} · {l.verification}. Periksa bersama Captain.</p>)}
        </article>)}
    </details>
    <details><summary>Contoh transaksi uji</summary>
      <label>Isi berkas contoh<textarea style={{width:'100%'}} readOnly rows={5} value={example} onFocus={e=>e.target.select()}/></label>
      <p>Salin contoh ke berkas teks UTF-8. Pertahankan pemisah tab. Sesuaikan ID lokal dan tanggal.</p>
    </details>
    <form onSubmit={e=>{
      e.preventDefault()
      const file=new FormData(e.currentTarget).get('file') as File
      clear()
      run(async()=>{
        if (!file.size||file.size>maxBytes) throw 'Pilih berkas transaksi uji berukuran maksimal 512 KiB.'
        const bytes=new Uint8Array(await file.arrayBuffer())
        try {
          const result=previewLog(machine.id,bytes,links)
          if (result.zone!==machine.zone) throw Error('Zona waktu mesin berbeda.')
          setPreview({bytes,result})
        } catch (e) {throw e instanceof Error&&!(e instanceof TypeError)?e.message:'Gunakan teks UTF-8.'}
      })
    }}><fieldset disabled={busy}>
      <label>Berkas transaksi uji<input type="file" name="file" accept=".txt" required onChange={clear}/></label>
      <button className="primary">Pratinjau catatan mesin</button>
    </fieldset></form>
    {error&&<p role="alert">{error}</p>}
    {result&&<>
      <h2>Pratinjau catatan mesin · {machine.name}</h2>
      <p role="status">{result.rows.length+result.duplicates.length+result.unknown.length+result.invalid.length} baris · {result.rows.length} transaksi yang sudah dipetakan · {result.duplicates.length} duplikat · {result.unknown.length} ID tidak dikenal · {result.invalid.length} baris tidak valid</p>
      {result.range&&<p>Waktu transaksi ({machine.zone})<br/>{local(result.range.from)} hingga {local(result.range.to)}. Kelengkapan data belum dipastikan.</p>}
      {!!result.invalid.length&&<p role="alert">Perbaiki tanggal atau ID yang bentrok di baris {result.invalid.join(', ')}.</p>}
      {!!result.duplicates.length&&<p>Duplikat di baris {result.duplicates.join(', ')}.</p>}
      {result.unknown.map(r=><p key={r.line}>Baris {r.line} · ID {r.localId} belum dipetakan pada {local(r.occurredAt)}.</p>)}
      {result.rows.map(r=><article key={r.line} className="team-row">
        <strong>{placements.find(p=>p.id===r.placementId)?.name} · ID {r.localId}</strong>
        <p>{local(r.occurredAt)} · {r.verification}{r.review?' · Perlu diperiksa':''}</p>
      </article>)}
      {!!result.rows.length&&!result.invalid.length&&!result.unknown.length&&<>
        <form onSubmit={e=>{
          e.preventDefault()
          if (!checked || !preview) return
          const fields=new FormData(e.currentTarget)
          run(async()=>{
            const {bytes}=preview
            let binary=''
            for (let n=0;n<bytes.length;n+=8192) binary+=String.fromCharCode(...bytes.subarray(n,n+8192))
            const {data,error}=await client.functions.invoke('p208',{body:{
              file:btoa(binary),machine:machine.id,digest:await previewDigest(bytes,links),
              clockOk:fields.get('clock')==='ok',from:localTimestamp(fields,'from'),to:localTimestamp(fields,'to'),
            }})
            if (error || !data) throw 'Impor belum dikonfirmasi. Periksa jam, batas cakupan, dan konflik ID. Muat ulang pemetaan. Buka kembali pratinjau.'
            confirm(data)
          })
        }}><fieldset disabled={busy||!!confirmed}>
          <label>Jam mesin<select name="clock" onChange={()=>check(false)}>
            <option value="review">Belum pasti atau meleset</option><option value="ok">Sudah diperiksa</option>
          </select></label>
          <label>Cakupan ekspor<select value={full?'yes':'no'} onChange={e=>{complete(e.target.value==='yes');check(false)}}>
            <option value="no">Sebagian atau belum pasti</option><option value="yes">Lengkap untuk rentang berikut</option>
          </select></label>
          {full&&<>
            <p>Masukkan batas waktu ekspor yang sudah diperiksa. Sertakan waktu sejak absen dibuka hingga sesi terakhir selesai. Zona waktu {machine.zone}.</p>
            <div onChange={()=>check(false)}>
              <LocalTimeField name="from" label="mulai"/>
              <LocalTimeField name="to" label="akhir (tidak termasuk)"/>
            </div>
          </>}
          <label><input type="checkbox" checked={checked} onChange={e=>check(e.target.checked)}/> Saya sudah memeriksa mesin, waktu, cakupan, dan karyawan untuk simulasi ini.</label>
          <button className="primary" disabled={!checked}>Konfirmasi impor uji</button>
        </fieldset></form>
        {confirmed&&<p role="status">Impor uji tersimpan · {confirmed.added} transaksi baru · {confirmed.duplicates} duplikat dalam impor ini.</p>}
      </>}
    </>}
  </section>
}
