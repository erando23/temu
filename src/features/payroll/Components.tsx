import {displayText,rp} from '../../app/displayText'
import {useEffect,useState} from 'react'
import {useAction,type Props} from '../account/account'
import {display} from '../schedule/pattern'
import {bpjs,fixed,monthly} from '../../../supabase/functions/payroll/calculate'
import {review,type Source} from '../../../supabase/functions/payroll/review'
import Review,{type CloseBoard} from './Review'
import './components.css'

type Person={id:string,name:string,job:string,nik:string,role:string}
type Scope='job'|'person'|'month'|'access'
type Values=Record<string,number|null|boolean>
type Version={id:string|null,values:Values,since?:string,reason?:string,approved?:boolean}
type Board=Record<Scope,Version>&Source&CloseBoard&{
  people:Person[],allowed:Record<string,boolean>
}
const tabs={preview:'Simulasi',job:'Standar jabatan',person:'Gaji dan tunjangan',month:'Komponen bulanan',access:'Aturan penggajian'}
const labels:Record<string,string>=Object.fromEntries(
  Object.entries({...fixed,...monthly,...bpjs}).map(([key,label])=>[key,displayText(label)]))
const date=(value:string)=>display(value,{dateStyle:'medium'})
type Save=(scope:Scope,amounts:Values,reason:string)=>Promise<void>

export default function Components({client,account,today,closing=false}:Props&{today:string,closing?:boolean}){
  const owner=account.role==='owner'
  const [period,month]=useState(today.slice(0,7))
  const [id,choose]=useState('')
  const [data,show]=useState<Board|null>()
  const [tab,open]=useState<keyof typeof tabs>(owner?'preview':'month')
  const [rev,reload]=useState(0)
  const [notice,report]=useState('')
  const person=data?.people.find(p=>p.id===id)
  const readSlip=owner&&(closing||tab==='preview')
  useEffect(()=>{
    let seq=0
    const load=async()=>{
      const token=++seq
      try{
        const {data,error}=await client.rpc(readSlip?'close_board':'payroll_board',{month_start:period+'-01',person_id:id||null})
        if(token===seq)show(error?null:{...data,...data.source})
      }catch{if(token===seq)show(null)}
    }
    const refresh=()=>{
      if(document.hidden){seq++;show(undefined)}
      else void load()
    }
    refresh()
    const timer=window.setInterval(()=>{if(!document.hidden)void load()},30000)
    document.addEventListener('visibilitychange',refresh)
    return ()=>{seq++;clearInterval(timer);document.removeEventListener('visibilitychange',refresh)}
  },[client,account.id,period,id,rev,readSlip])
  function reset(next:string){
    show(undefined);report('');choose(next);reload(v=>v+1)
  }
  const save:Save=async(category,amounts,reason)=>{
    if(!reason.trim())throw 'Isi alasan perubahan.'
    const {error}=await client.rpc('save_pay_input',{person_id:id,month_start:period+'-01',category,
      amounts,reason,expected:data![category].id,job_name:person!.job})
    if(error){
      if(error.code==='42501'){show(null);return}
      throw error.code==='55000'?'Versi berubah. Muat ulang data. Periksa kembali.':'Periksa nominal, periode, dan hak akses.'
    }
    show(undefined);reload(v=>v+1)
    report(owner?'Versi baru tersimpan.':'Transaksi tersimpan untuk diperiksa Owner.')
  }
  return <div className="account payroll">
    <h1>{closing?'Penutupan periode':owner?'Simulasi gaji':'Catat transaksi bulanan'}</h1>
    <p>{closing?'Periksa absensi dan potongan sebelum mengunci satu slip. Anda dapat mengunci slip lain nanti.':owner?'Khusus Owner · Simulasi ini tidak membayar gaji atau mengunci slip.':'Anda hanya dapat mencatat transaksi yang diizinkan Owner. Perubahan perlu disahkan.'}</p>
    {closing&&data&&<strong role="status">{data.people.length>0&&data.people.every(p=>data.locked.includes(p.id))?'Periode ditutup · ':''}
      {data.locked.length} dari {data.people.length} slip terkunci</strong>}
    <section className="panel account">
      <label>Periode<input type="month" min="2000-01" max="2099-12" value={period} onChange={e=>{
        if(e.target.value&&e.target.value!==period&&e.target.validity.valid){month(e.target.value);reset('')}
      }}/></label>
      {data&&<label>Karyawan<select value={id} onChange={e=>{if(id!==e.target.value)reset(e.target.value)}}>
        <option value="">Pilih karyawan</option>
        {data.people.map(p=><option key={p.id} value={p.id}>{p.name} · {p.nik} · {p.job}{closing&&data.locked.includes(p.id)?' · Terkunci':''}</option>)}
      </select></label>}
      <button className="plain" onClick={()=>reset(id)}>Muat ulang</button>
    </section>
    {notice&&<p role="status">{notice}</p>}
    {!data?data===null?<p role="alert">Akses dibatasi atau data tidak tersedia.</p>:<p>Memuat data…</p>:
      !person?<p>{data.people.length?'Pilih karyawan untuk memulai.':'Tidak ada karyawan pada periode ini.'}</p>:
      closing?<Review key={data.source?.sourceVersion??data.slip?.id} {...{client,period,id,data}} refresh={()=>reset(id)}/>:<>
      {owner&&<div className="pay-tabs" role="group" aria-label="Bagian penggajian">
        {(Object.keys(tabs) as (keyof typeof tabs)[]).map(k=><button type="button" key={k} aria-pressed={k===tab}
          className={tab===k?'primary':'plain'} onClick={()=>{
            if((k==='preview')!==readSlip)show(undefined)
            open(k);report('')
          }}>{tabs[k]}</button>)}
      </div>}
      {owner&&tab==='preview'&&data.slip?<Review key={data.slip.id} {...{client,period,id,data}} refresh={()=>reset(id)}/>:
        owner&&tab==='preview'?<Preview key={data.sourceVersion} {...{period,person,data}}/>:
        tab!=='preview'&&<Editor key={[id,period,tab,data[tab].id,JSON.stringify(data.allowed)].join('/')}
          scope={tab} {...{owner,period,person,data,save}}/>}
    </>}
  </div>
}

function Editor({scope,owner,period,person,data,save}:{scope:Scope,owner:boolean,period:string,person:Person,data:Board,save:Save}){
  const {error,busy,run}=useAction()
  const version=data[scope]
  const [values,set]=useState<Record<string,string>>(()=>Object.fromEntries(Object.entries(version.values)
    .map(([k,v])=>[k,v===null?'none':String(v)])))
  const access=scope==='access',manual=scope==='month',personal=scope==='person'
  const keys=Object.keys(access||manual?monthly:fixed).filter(k=>{
    if(!owner)return data.allowed[k]
    if(access)return k!=='adjustment'
    return scope!=='job'||k!=='health'
  })
  const change=(key:string,value:string)=>set(old=>({...old,[key]:value}))
  if(access&&person.role!=='admin')return <section className="panel account">
    <h2>Aturan penggajian</h2>
    <p>Pilih akun Manager di atas untuk mengatur izin pencatatan transaksi. Izin langsung berlaku di seluruh usaha.</p>
    <p>Gaji harian dihitung berdasarkan jumlah hari kalender. Perhitungan prorata memakai hari kerja aktif yang terjadwal. Setelah penyesuaian, gaji dibulatkan ke atas satu kali ke kelipatan Rp 1.000.</p>
  </section>
  return <form className="panel account" onSubmit={event=>{
    event.preventDefault()
    const fields=new FormData(event.currentTarget)
    void run(async()=>{
      const amounts:Values={}
      for(const key of keys){
        if(access){if(fields.has(key))amounts[key]=true;continue}
        const v=values[key]
        if(!v)continue
        if(v==='none'){amounts[key]=null;continue}
        if(!/^-?\d+$/.test(v)||Math.abs(+v)>1e12||(+v<0&&key!=='adjustment'))throw 'Periksa '+labels[key]+'. Masukkan jumlah dalam rupiah bulat.'
        amounts[key]=+v
      }
      if(personal)for(const [k,label] of Object.entries(bpjs)){
        const v=values[k]
        if(v==null||v==='none')amounts[k]=null
        else if(!/^\d+$/.test(v)||+v>1e12)throw 'Masukkan iuran '+label+' dalam rupiah bulat.'
        else amounts[k]=+v
      }
      if(scope==='job'&&amounts.salary==null)throw 'Isi gaji pokok jabatan.'
      await save(scope,amounts,String(fields.get('reason')))
    })
  }}>
    <h2>{access?'Izin pencatatan transaksi untuk Manager':manual?'Komponen bulanan':personal?'Penyesuaian pribadi':'Standar jabatan'} · {scope==='job'?person.job:person.name}</h2>
    {access?<p>Centang transaksi yang boleh dicatat Manager ini untuk staf di seluruh usaha. Hapus semua centang untuk mencabut izin. Perubahan langsung berlaku.</p>:
      manual?<><p>Hanya untuk {display(period+'-01',{month:'long',year:'numeric'})}. Masukkan jumlah yang disetujui dalam rupiah. Sertakan lembur manual jika ada.</p>
        {owner&&version.id&&<p>{version.approved?'Disahkan':'Menunggu pengesahan'} · {version.reason}</p>}</>:
      <p>Berlaku mulai {date(period+'-01')} hingga diganti. {personal?'Kolom kosong mengikuti standar jabatan. Atur bonus kesehatan dan BPJS untuk setiap karyawan.':'Berlaku untuk semua karyawan dengan jabatan ini.'}
        {version.since&&' Versi aktif sejak '+date(version.since)+'.'}</p>}
    {!access&&<small>Nilai 0 berbeda dari kolom kosong. Kolom kosong berarti belum diisi. Pilih “Tidak berlaku” jika komponen tidak digunakan.</small>}
    <fieldset disabled={busy}>
      {keys.map(k=>{
        const v=values[k]??''
        const inherited=personal&&data.job.values[k]
        return access?<label className="pay-check" key={k}><input type="checkbox" name={k} defaultChecked={version.values[k]===true}/>{labels[k]}</label>:
          <div key={k} className="pay-field">
            {k==='meal'?<label>Uang makan<select value={v} onChange={e=>change(k,e.target.value)}>
              <option value="">{personal?'Ikuti standar jabatan':'Belum diisi'}</option><option value="15000">Rp 15.000 per hari yang memenuhi syarat</option><option value="none">Tidak berlaku</option>
            </select></label>:<><label>{labels[k]} (Rp)
              <input inputMode={k==='adjustment'?'text':'numeric'} autoComplete="off" value={v==='none'?'':v} disabled={v==='none'}
                placeholder={typeof inherited==='number'?'Standar '+rp(inherited):'Rupiah bulat'} onChange={e=>change(k,e.target.value)}/>
            </label>
            {k!=='salary'&&<label className="pay-check"><input type="checkbox" checked={v==='none'}
              aria-label={labels[k]+' tidak berlaku'} onChange={e=>change(k,e.target.checked?'none':'')}/>Tidak berlaku</label>}</>}
          </div>
      })}
      {personal&&<fieldset>
        <legend>BPJS · {person.name}</legend>
        <small>Aktifkan BPJS sesuai kriteria outlet. Iuran karyawan mengurangi gaji bersih. Iuran pemberi kerja dicatat terpisah.</small>
        {Object.entries(bpjs).map(([k,label])=>{
          const active=values[k]!=null&&values[k]!=='none'
          return <div className="pay-field" key={k}>
            <label className="pay-check"><input type="checkbox" checked={active}
              onChange={e=>change(k,e.target.checked?'':'none')}/>Aktifkan iuran {label}</label>
            {active&&<label>{labels[k]} (Rp)<input required inputMode="numeric" autoComplete="off"
              value={values[k]} onChange={e=>change(k,e.target.value)}/></label>}
          </div>
        })}
      </fieldset>}
      {!access&&<button type="button" className="plain" onClick={()=>set(old=>({...old,...Object.fromEntries(keys
        .filter(k=>k!=='salary'&&!old[k]&&(!personal||k==='health')).map(k=>[k,'none']))}))}>Tandai kolom kosong yang tidak mengikuti standar jabatan sebagai “Tidak berlaku”</button>}
      {manual&&owner&&<small>Nilai positif menambah jumlah akhir. Nilai negatif menguranginya. Tulis alasannya di bawah.</small>}
      <label>Alasan perubahan<textarea name="reason" rows={2} required maxLength={500}/></label>
      {error&&<p role="alert">{error}</p>}
      <button className="primary">{busy?'Menyimpan…':access?'Simpan izin':owner?'Sahkan dan simpan':'Kirim ke Owner'}</button>
    </fieldset>
  </form>
}

function Preview({period,person,data}:{period:string,person:Person,data:Board}){
  const [limit,change]=useState('')
  const [verified,confirmLimit]=useState(false)
  const {draft,terms,plan}=review(period,person.id,data,verified&&limit!==''?Number(limit):null)
  return <>
    <section className="panel account">
      <h2>{person.name} · {display(period+'-01',{month:'long',year:'numeric'})}</h2>
      <p>{person.job} · {draft.days} hari kerja terjadwal · Pembagi {draft.calendar} hari kalender</p>
      <small>Masuk {date(terms.joined)} · {terms.partial?'Prorata':'Bulan penuh'} · {terms.passed?'Lulus '+date(terms.passed):'Belum ada kelulusan'}</small>
      {!!data.debts.length&&<>
        <strong>{data.finalMonth?'Penggajian terakhir · Periksa semua saldo':'Kasbon dan cicilan'}</strong>
        <small>Potong kasbon terlama lebih dulu. Potongan tidak boleh melebihi gaji yang tersedia. Masukkan 0 jika gaji tidak dapat dipotong.</small>
        <label>Batas potongan (Rp)<input type="number" inputMode="numeric" min="0" value={limit}
          onChange={e=>{change(e.target.value);confirmLimit(false)}}/></label>
        <label className="pay-check"><input type="checkbox" checked={verified}
          disabled={!limit||!Number.isSafeInteger(+limit)||+limit<0}
          onChange={e=>confirmLimit(e.target.checked)}/>Saya sudah memeriksa batas potongan</label>
      </>}
      {draft.rounded===null?<div role="status"><strong>Simulasi belum dapat dilanjutkan</strong>
        <ul>{draft.blockers.map(b=><li key={b}>{b}</li>)}</ul></div>:
        !plan?<p role="status">Periksa batas potongan dan saldo untuk melihat hasil.</p>:
        <div role="status"><small>Simulasi gaji yang diterima</small><strong className="pay-total">{rp(plan.rounded)}</strong></div>}
      {!!data.debts.length&&<a href="/profil/pinjaman">Periksa riwayat pinjaman</a>}
      <a href="/profil/bonus-kesehatan">Periksa hari kerja dan bonus kesehatan</a>
    </section>
    <section className="panel account">
      <h2>Rincian komponen</h2>
      {draft.rounded===null&&<small>Hasil masih sementara. Lengkapi data sebelum menggunakan hasilnya.</small>}
      <dl>{draft.lines.map(line=><div key={line.label}><dt>{displayText(line.label)}</dt><dd>{rp(line.value)}</dd></div>)}
        {draft.preDebt!==null&&!!data.debts.length&&<div><dt>Sebelum potongan utang</dt><dd>{rp(draft.preDebt)}</dd></div>}
        {plan?.rows.map(r=><div key={r.id}><dt>{r.kind==='cash'?'Kasbon':'Cicilan'} · {data.debts.find(d=>d.id===r.id)?.description}
          <small> · Jatuh tempo {rp(r.due)}</small></dt><dd>{rp(-r.cut)}</dd></div>)}
        {plan&&<><div><dt>Sebelum pembulatan</dt><dd>{rp(plan.net)}</dd></div>
          <div><dt>Pembulatan</dt><dd>{rp(plan.rounding)}</dd></div></>}
      </dl>
      {plan&&!!data.debts.length&&<p>{data.finalMonth?'Sisa piutang '+rp(plan.receivable):
        'Sisa saldo '+rp(plan.remaining)+' · Tunggakan yang diteruskan '+rp(plan.carry)}. Saldo sebenarnya belum berubah.</p>}
      {terms.rates.employer!=null&&<small>Iuran BPJS pemberi kerja {rp(draft.employer)} dicatat terpisah dari gaji karyawan.</small>}
      <small>Versi sumber {draft.sourceVersion.slice(0,12)} · Simulasi ini tidak mencatat transaksi.</small>
    </section>
  </>
}
