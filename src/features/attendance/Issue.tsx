import { forgotRule } from './summary'
import { LocalTimeField, localTimestamp } from '../schedule/TimeField'
import { useState, type FormEvent } from 'react'
import { useAction, type Props } from '../account/account'
import { timeText } from '../schedule/pattern'
import { localDay } from '../schedule/session'
import type { TeamRow } from './Team'

const kinds={forgot:'Lupa absen',camera:'Kamera',internet:'Internet',qr:'Layar QR',gps:'GPS'}
export type Incident={
  id:string,kind:keyof typeof kinds,happenedAt:string,reason:string,evidence:string,author:string,
  approved:boolean|null,decision:string|null,reviewer:string|null
}

export function Issue({client,account,row,reload,retired}:Pick<Props,'client'|'account'|'reload'>&{row:TeamRow,retired:boolean}) {
  const {error,busy,run}=useAction()
  const [forgot,setForgot]=useState(false)
  const [photo,setPhoto]=useState('')
  const {incident:i,zone}=row
  const review=i?.approved===null && row.canReview
  function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fields=new FormData(e.currentTarget)
    const accept=(e.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='yes'
    void run(async()=>{
      const {error}=i?await client.rpc('decide_incident',{ref:i.id,accept,note:fields.get('note')})
        :await client.rpc('report_incident',{site:row.outletId,slot:row.id,kind:fields.get('kind'),
          local_time:localTimestamp(fields),reason:fields.get('reason'),evidence:fields.get('evidence')})
      if(error?.code==='55000') throw 'Tunggu keputusan pemeriksa tentang usulan jam masuk sesi ini.'
      if(error) throw error.code==='22023'?'Periksa tanggal dan jam masuk. Gunakan waktu setempat di outlet sesuai rentang waktu sesi.':error
      reload()
    })
  }
  return <>
    {row.hasSelfie && (photo?<div>
      <img style={{maxWidth:'100%'}} src={'data:image/jpeg;base64,'+photo} alt={'Swafoto '+row.name}/>
      <button className="plain" onClick={()=>setPhoto('')}>Tutup swafoto</button>
    </div>:<button className="plain" disabled={busy} onClick={()=>run(async()=>{
      const {data,error}=await client.rpc('view_selfie',{slot:row.id})
      if (error) throw error
      setPhoto(data)
    })}>Lihat swafoto pribadi</button>)}
    {i?<div>
      <strong>{kinds[i.kind]??'Gangguan perangkat'} · {i.author}</strong>
      <p>Masuk {localDay(new Date(i.happenedAt),zone)} · {timeText(i.happenedAt,zone)}</p>
      {i.kind==='forgot'&&i.approved===null&&<p className="muted">{forgotRule}</p>}
      <p>{i.reason}</p>
      {i.evidence&&<p>Bukti · {i.evidence}</p>}
      <strong>{i.approved===null?'Diajukan untuk persetujuan':i.approved?(row.state==='review'?'Disahkan sebelumnya':'Disahkan'):'Ditolak'}</strong>
      {i.decision&&<p>{i.reviewer} · {i.decision}</p>}
    </div>:!retired&&row.state!=='excused'&&row.canReport&&<div className="manual-entry">
      <strong>Absen manual</strong>
      <p className="muted">Waktu setempat di outlet · {zone}</p>
      <form onSubmit={submit}><fieldset disabled={busy}>
        <LocalTimeField label="masuk" day={localDay(new Date(row.start),zone)}/>
        <label>Gangguan atau lupa absen<select name="kind" onChange={e=>setForgot(e.target.value==='forgot')} defaultValue="" required><option value="" disabled>Pilih penyebab</option>{Object.entries(kinds).map(([key,label])=>
          <option key={key} value={key}>{label}</option>)}</select></label>
        {forgot&&<small>{forgotRule}</small>}
        <label>Alasan<input name="reason" placeholder="Misalnya, kamera HP rusak" required maxLength={500}/></label>
        <details><summary>Tambah bukti (opsional)</summary>
          <label>Bukti<input name="evidence" maxLength={500}/></label>
        </details>
        <button className="primary">Kirim ke {account.role==='admin'?'Owner':'Manager'}</button>
      </fieldset></form>
    </div>}
    {review&&<form onSubmit={submit}><fieldset disabled={busy}>
      <label>Alasan keputusan<input name="note" required maxLength={500}/></label>
      <button className="primary" value="yes" disabled={retired}>Sahkan jam masuk</button>
      <button className="plain" value="no">Tolak catatan</button>
    </fieldset></form>}
    {error&&<p role="alert">{error}</p>}
  </>
}
