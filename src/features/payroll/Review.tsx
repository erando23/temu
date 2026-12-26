import {displayText,rp} from '../../app/displayText'
import {useState} from 'react'
import type {Props} from '../account/account'
import {prepare,type Closing} from '../../../supabase/functions/payroll/review'

type Slip=NonNullable<ReturnType<typeof prepare>['result']>&{
  id:string,version:number,lockedAt:string,snapshot:Closing
}
export type CloseBoard={locked:string[],source?:Closing,slip?:Slip}

export default function Review({client,period,id,data,refresh}:Pick<Props,'client'>&{
  period:string,id:string,data:CloseBoard,refresh:()=>void
}){
  const [limit,setLimit]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,report]=useState('')
  const [confirmed,confirm]=useState(false)
  const [key]=useState(()=>crypto.randomUUID())
  const {slip,source}=data
  const src=slip?.snapshot??source!
  const capacity=limit===''?null:Number(limit)
  const preview=source?prepare(period,id,source,capacity):null
  const result=slip??preview?.result
  async function lock(){
    if(!source||busy||!confirmed||!result)return
    setBusy(true)
    try{
      const {data,error}=await client.functions.invoke('payroll',{body:{
        month_start:period+'-01',person_id:id,sourceVersion:source.sourceVersion,key,capacity}})
      if(error||!data?.id)throw Error()
      refresh()
    }catch{
      report('Status penguncian slip belum pasti. Muat ulang data. Periksa perubahan data sumber, transaksi pinjaman berikutnya, atau koneksi.')
      setBusy(false)
    }
  }
  return <section className="panel account">
    <h2>{slip?'Slip terkunci · Versi '+slip.version:'Periksa slip'}</h2>
    {slip&&<p>Dikunci {new Date(slip.lockedAt).toLocaleString('id-ID')} · <a href="/profil/kas">Periksa pembayaran</a></p>}
    {src.revision&&<p>Dasar revisi · {src.revision}</p>}
    <small>Jadwal terbit untuk {src.days.length} tanggal · Aturan {src.rules} · Sumber {src.sourceVersion.slice(0,12)}</small>
    {src.month.reason&&<p>Dasar komponen bulanan · {src.month.reason}</p>}
    {!slip&&!!src.debts.length&&<label>Batas potongan yang sudah diperiksa (Rp)
      <input disabled={busy} type="number" min="0" step="1" value={limit}
        onChange={e=>{setLimit(e.target.value);confirm(false)}}/>
      <small>Isi 0 jika gaji tidak dapat dipotong. Kasbon terlama dipotong lebih dulu.</small>
    </label>}
    {preview&&!!preview.blockers.length&&<div role="status"><strong>Slip belum dapat dikunci</strong>
      <ul>{preview.blockers.map(b=><li key={b}>{b}</li>)}</ul>
      <a href="/profil/payroll">Periksa komponen gaji</a></div>}
    {result&&<>
      <p>{result.days} hari kerja · Pembagi {result.calendar} hari kalender</p>
      <dl>
        {result.lines.map(l=><div key={l.label}><dt>{displayText(l.label)}</dt><dd>{rp(l.value)}</dd></div>)}
        {result.plan.rows.map(r=><div key={r.id}><dt>{r.kind==='cash'?'Kasbon':'Cicilan'} · {src.debts.find(d=>d.id===r.id)?.description}</dt><dd>{rp(-r.cut)}</dd></div>)}
        <div><dt>Sebelum pembulatan</dt><dd>{rp(result.plan.net)}</dd></div>
        <div><dt>Pembulatan</dt><dd>{rp(result.plan.rounding)}</dd></div>
        <div><dt>Gaji bersih</dt><dd>{rp(result.net)}</dd></div>
      </dl>
      {!!src.debts.length&&<small>{src.finalMonth?'Sisa piutang ':'Sisa pinjaman '}{rp(result.plan.remaining)}</small>}
      {(src.person.values.employer!=null||result.employer>0)&&<small>Iuran BPJS pemberi kerja sebesar {rp(result.employer)} tidak termasuk dalam gaji bersih.</small>}
      {!slip&&<fieldset disabled={busy||!!error}>
        <label className="pay-check"><input type="checkbox" checked={confirmed} onChange={e=>confirm(e.target.checked)}/>
          Saya sudah memeriksa semua jadwal, absensi, nominal, dan potongan. Saat slip dikunci, Temu mencatat potongan utang tanpa membayar gaji.</label>
        <button className="primary" disabled={!confirmed} onClick={lock}>{busy?'Mengunci…':'Kunci slip'}</button>
      </fieldset>}
    </>}
    {error&&<p role="alert">{error}</p>}
  </section>
}
