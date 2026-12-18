import { useState, type FormEvent } from 'react'
import { useAction, type Props } from '../account/account'
import { timeText } from '../schedule/pattern'
import { localDay } from '../schedule/session'
import type { TeamRow } from './Team'

const kinds={camera:'Kamera',internet:'Internet',qr:'Layar QR',gps:'GPS'}
export type Incident={
  id:string,kind:keyof typeof kinds,happenedAt:string,reason:string,evidence:string,author:string,
  approved:boolean|null,decision:string|null,reviewer:string|null
}

export function Issue({client,account,row,reload,retired}:Pick<Props,'client'|'account'|'reload'>&{row:TeamRow,retired:boolean}) {
  const {error,busy,run}=useAction()
  const [photo,setPhoto]=useState('')
  const {incident:i,zone}=row
  const review=i?.approved===null && account.role==='owner'
  function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fields=Object.fromEntries(new FormData(e.currentTarget))
    const accept=(e.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='yes'
    void run(async()=>{
      const {error}=i?await client.rpc('decide_incident',{ref:i.id,accept,note:fields.note})
        :await client.rpc('report_incident',{site:row.outletId,slot:row.id,...fields})
      if(error?.code==='55000') throw 'Tunggu keputusan Owner atas usulan jam masuk sesi ini.'
      if(error) throw error.code==='22023'?'Periksa tanggal dan jam masuk. Gunakan waktu outlet dalam jendela sesi.':error
      reload()
    })
  }
  return <>
    {row.hasSelfie && (photo?<div>
      <img style={{maxWidth:'100%'}} src={'data:image/jpeg;base64,'+photo} alt={'Selfie '+row.name}/>
      <button className="plain" onClick={()=>setPhoto('')}>Tutup selfie</button>
    </div>:<button className="plain" disabled={busy} onClick={()=>run(async()=>{
      const {data,error}=await client.rpc('view_selfie',{slot:row.id})
      if (error) throw error
      setPhoto(data)
    })}>Lihat selfie privat</button>)}
    {i?<div>
      <strong>{kinds[i.kind]??'Gangguan perangkat'} · {i.author}</strong>
      <p>Masuk {localDay(new Date(i.happenedAt),zone)} · {timeText(i.happenedAt,zone)}</p>
      <p>{i.reason}</p>
      {i.evidence&&<p>Bukti · {i.evidence}</p>}
      <strong>{i.approved===null?'Menunggu Owner':i.approved?(row.state==='review'?'Disahkan sebelumnya':'Disahkan'):'Ditolak'}</strong>
      {i.decision&&<p>{i.reviewer} · {i.decision}</p>}
    </div>:!retired&&account.role==='captain'&&<details>
      <summary>Catat kehadiran</summary>
      <form onSubmit={submit}><fieldset disabled={busy}>
        <label>Gangguan<select name="kind">{Object.entries(kinds).map(([key,label])=>
          <option key={key} value={key}>{label}</option>)}</select></label>
        <label>Waktu masuk saat kejadian · {zone}<input name="local_time" type="datetime-local" required/></label>
        <label>Alasan<input name="reason" required maxLength={500}/></label>
        <label>Bukti yang tersedia (opsional)<input name="evidence" maxLength={500}/></label>
        <button className="primary">Kirim ke Owner</button>
      </fieldset></form>
    </details>}
    {review&&<form onSubmit={submit}><fieldset disabled={busy}>
      <label>Alasan keputusan<input name="note" required maxLength={500}/></label>
      <button className="primary" value="yes">Sahkan jam masuk</button>
      <button className="plain" value="no">Tolak catatan</button>
    </fieldset></form>}
    {error&&<p role="alert">{error}</p>}
  </>
}
