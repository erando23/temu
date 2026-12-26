import {rp} from '../../app/displayText'
import {useEffect,useState} from 'react'
import type {Props} from '../account/account'
import {display} from '../schedule/pattern'
import {settleDay,type DayInput} from '../../../supabase/functions/_shared/day'
import {healthReport} from '../../../supabase/functions/_shared/health'
import './health.css'

type Person={id:string,name:string,nik:string,joined:string}
type WorkDay=Omit<DayInput,'joined'|'salary'|'mealRecipient'|'overtime'>&{outlet:string}
type Data={people:Person[],days:WorkDay[],drafts:boolean,missing:string[],mixedService:boolean}
const date=(d:string)=>display(d,{dateStyle:'medium'})
const money=(s:string)=>/^\d+$/.test(s)&&Number.isSafeInteger(+s)?+s:null

export default function Health({client,today}:Pick<Props,'client'>&{today:string}){
  const [period,month]=useState(today.slice(0,7))
  const [id,choose]=useState('')
  const [data,set]=useState<Data|null>()
  const [version,reload]=useState(0)
  useEffect(()=>{
    let request=0
    const load=async()=>{
      const token=++request
      try{
        const {data,error}=await client.rpc('work_days',{month_start:period+'-01',person_id:id||null})
        if(token===request)set(error?null:data)
      }catch{if(token===request)set(null)}
    }
    const refresh=()=>{
      set(undefined)
      if(!document.hidden)void load()
      else request++
    }
    refresh()
    document.addEventListener('visibilitychange',refresh)
    const timer=window.setInterval(()=>{if(!document.hidden)void load()},30000)
    return ()=>{request++;clearInterval(timer);document.removeEventListener('visibilitychange',refresh)}
  },[client,period,id,version])
  const person=data?.people.find(p=>p.id===id)
  return <div className="account health">
    <h1>Hari kerja dan bonus kesehatan</h1>
    <p>Simulasi Owner · Semua outlet. Nominal hanya digunakan untuk pratinjau ini dan tidak disimpan.</p>
    <section className="panel account">
      <label>Periode<input type="month" max={today.slice(0,7)} value={period} onChange={e=>{
        if(e.target.value&&e.target.validity.valid&&e.target.value!==period){set(undefined);choose('');month(e.target.value)}
      }}/></label>
      {data&&<label>Karyawan<select value={id} onChange={e=>{if(id!==e.target.value){set(undefined);choose(e.target.value)}}}>
        <option value="">Pilih karyawan</option>
        {data.people.map(p=><option key={p.id} value={p.id}>{p.name} · {p.nik}</option>)}
      </select></label>}
      <button className="plain" onClick={()=>{choose('');reload(n=>n+1)}}>Muat ulang dan hapus nominal</button>
    </section>
    {data===null?<p role="alert">Data tidak tersedia. Periksa akses Owner dan koneksi.</p>:
      !data?<p role="status">Memuat jadwal…</p>:person?<Preview key={period+id} {...{person,period,data}}/>:
      !data.people.length?<p>Tidak ada karyawan dalam periode ini.</p>:null}
  </div>
}

function Preview({person,period,data}:{person:Person,period:string,data:Data}){
  const [amount,bonus]=useState('')
  const [base,salary]=useState('')
  const [mealRecipient,meal]=useState(false)
  const rows=data.days.map(d=>settleDay({...d,joined:person.joined,mealRecipient,salary:money(base)}))
  const report=healthReport(person.id,period,person.joined,rows,money(amount),data.drafts,data.missing,data.mixedService)
  const ratio=report.ratio===null?'—':report.ratio.toLocaleString('id-ID',{style:'percent',maximumFractionDigits:2})
  return <>
    <section className="panel account">
      <h2>{person.name}</h2>
      <small>Masa kerja sejak {date(person.joined)} · Periode bonus kesehatan mulai {date(report.start)}</small>
      <div className="health-counts">
        <span>Terjadwal<strong>{report.days}</strong></span>
        <span>Penuh<strong>{report.full}</strong></span>
        <span>Setengah<strong>{report.half}</strong></span>
      </div>
      <p>Kehadiran {rows.some(d=>!d.attendanceFinal)||data.drafts||data.missing.length||data.mixedService?'sementara ':''}<strong>{ratio}</strong> · Minimal 80%</p>
      <label>Bonus kesehatan per orang (Rp)<input inputMode="numeric" autoComplete="off" value={amount} onChange={e=>bonus(e.target.value)}/></label>
      <div role="status"><strong>{report.bonus==='review'?'Perlu diperiksa':rp(report.bonus)+' · '+report.reason}</strong>
        {report.issues.length>0&&<ul>{report.issues.map(i=><li key={i}>{i}</li>)}</ul>}
      </div>
    </section>
    <section className="panel account">
      <h2>Rincian harian</h2>
      <label>Gaji pokok bulanan (Rp)<input inputMode="numeric" autoComplete="off" value={base} onChange={e=>salary(e.target.value)}/></label>
      <label className="meal-choice"><input type="checkbox" checked={mealRecipient} onChange={e=>meal(e.target.checked)}/> Penerima uang makan</label>
      <small>Gaji pokok diperlukan untuk menghitung potongan harian. Angka ditampilkan dengan maksimal dua angka desimal.</small>
      {rows.map((d,i)=><article key={d.workDate+d.outletId}>
        <strong>{display(d.workDate)} · {data.days[i].outlet}</strong>
        <p>{d.reason}{d.scheduled?' · '+d.weight.toLocaleString('id-ID')+' hari':''}</p>
        {d.scheduled&&d.attendanceFinal&&<small>Potongan {d.deduction?rp(d.deduction.numerator/d.deduction.denominator):'menunggu gaji pokok'} · Uang makan {rp(d.meal)}</small>}
      </article>)}
    </section>
  </>
}
