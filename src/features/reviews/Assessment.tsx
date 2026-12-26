import {useEffect,useState,type ReactNode} from 'react'
import {useAction,type Props} from '../account/account'
import {defaults,milestones,monthOf,performance,score,sop,type Band} from '../../../supabase/functions/_shared/reviews'
import './assessment.css'

type Person={id:string,name:string,position:string,role:string,site:string}
type Rules={id:string,indicators:typeof defaults,bands:Band[],minimum:number,effective:string}
type Category={id:string,label:string,points:number|null}
const stages={intern:'Magang',probation:'Masa percobaan',hold:'Belum lulus',passed:'Lulus'}
const titles={sop:'Pelanggaran SOP',reverse:'Pembalikan poin',note:'Catatan kinerja',recommend:'Rekomendasi',score:'Kinerja bulanan',status:'Keputusan masa kerja'}
type Entry={id:string,kind:keyof typeof titles,note:string,at:string,label?:string,points?:number,reversal?:string,
  stage:keyof typeof stages,effective:string,result:number,approved:boolean|null,decision:string,author:string,
  canDecide:boolean,percent:number|null,indicators?:typeof defaults,marks?:number[]}
type Board={people:Person[],id:string,joined:string,rules?:Rules,types:Category[],history:Entry[]}
type Save=(rpc:string,args:Record<string,unknown>)=>Promise<void>
const date=(s:string)=>new Date(s+'T00:00:00Z').toLocaleDateString('id-ID',{timeZone:'UTC',dateStyle:'medium'})
const num=(n:number)=>n.toLocaleString('id-ID',{maximumFractionDigits:6})

function Form({children,submit,label}:{children:ReactNode,submit:(fields:FormData)=>Promise<void>,label:string}){
  const {run,busy,error}=useAction()
  return <form onSubmit={e=>{
    e.preventDefault()
    const fields=new FormData(e.currentTarget)
    void run(()=>submit(fields))
  }}>
    <fieldset disabled={busy}>{children}
      <button className="primary">{busy?'Menyimpan…':label}</button>
      {error&&<p role="alert">{error}</p>}
    </fieldset>
  </form>
}
const note=(title:string)=><label>{title}<textarea required maxLength={500} name="note" rows={2}/></label>

export default function Assessment({client,account,today,team}:Props&{today:string,team:boolean}){
  const [month,setMonth]=useState(today.slice(0,7))
  const [id,select]=useState<string|null>(team||account.role==='owner'?null:account.id)
  const [board,set]=useState<Board|null>()
  const [revision,reload]=useState(0)
  const [notice,message]=useState('')
  const month_start=month+'-01'
  useEffect(()=>{
    let live=true
    const load=async()=>{
      const {data,error}=await client.rpc('review_board',{month_start,person_id:id})
      if(!live)return
      const other=team&&!id&&data?.id===account.id&&data.people.find((p:Person)=>p.id!==account.id)
      if(other){select(other.id);return}
      set(error?null:data)
    }
    void load().catch(()=>{if(live)set(null)})
    const check=()=>{if(!document.hidden)void load().catch(()=>{if(live)set(null)})}
    document.addEventListener('visibilitychange',check)
    return ()=>{live=false;document.removeEventListener('visibilitychange',check)}
  },[client,id,month_start,revision,team,account.id])
  const person=board?.people.find(p=>p.id===board.id)
  const manager=['owner','admin'].includes(account.role)
  const save:Save=async(rpc,args)=>{
    const {error}=await client.rpc(rpc,args)
    if(error) throw error.code==='23505'?'Sudah tercatat. Periksa riwayat atau pilih periode baru.':
      error.code==='42501'?'Akses dibatasi atau keputusan sudah berubah. Muat ulang evaluasi.':
      error.code==='55000'?'Aturan sudah digunakan. Pilih periode berikutnya.':'Perubahan belum tersimpan. Periksa isian, periode, dan versi aturan.'
    set(undefined);select(board!.id);reload(v=>v+1);message('Tersimpan.')
  }
  return <div className="account assessment">
    <h1>Evaluasi dan SOP</h1>
    <div className="panel account">
      <label>Periode<input type="month" max={today.slice(0,7)} required value={month} onChange={e=>{
        if(e.target.value!==month&&e.target.value&&e.target.validity.valid){set(undefined);message('');setMonth(e.target.value)}
      }}/></label>
      {board&&board.people.length>1&&<label>Karyawan<select value={board.id} onChange={e=>{
        if(e.target.value!==id){set(undefined);message('');select(e.target.value)}
      }}>{board.people.map(p=><option key={p.id} value={p.id}>{p.name} · {p.position} · {p.site}</option>)}</select></label>}
    </div>
    {notice&&<p role="status">{notice}</p>}
    {board===null?<p role="alert">Gagal memuat evaluasi. <button className="plain" onClick={()=>{select(null);reload(v=>v+1)}}>Muat ulang</button></p>:
     !board?<p>Memuat evaluasi…</p>:!person?<p>Belum ada karyawan aktif.</p>:
     <Review key={person.id+month+revision} {...{board,person,manager,month,month_start,save,today}} owner={account.role==='owner'} personal={person.id===account.id}/>}
  </div>
}

function Review({board,person,manager,month,month_start,save,today,personal,owner}:{
  board:Board,person:Person,manager:boolean,month:string,month_start:string,save:Save,today:string,personal:boolean,owner:boolean
}){
  const {history,types,rules,joined}=board
  const status=history.find(r=>r.kind==='status')
  const current=history.find(r=>r.kind==='score'&&r.approved!==false)
  const points=Math.max(0,100-history.reduce((n,r)=>n+(r.points??0),0))
  const dates=milestones(joined,person.position,status?.stage==='passed'?status.effective:undefined)
  const months=monthOf(joined,month)
  const record=(action:string,f:FormData,extra={})=>save('record_review',{person_id:person.id,month_start,action,note:f.get('note'),...extra})
  if(months<1)return <p>Periode ini mendahului tanggal masuk {date(joined)}.</p>
  return <>
    <section className="panel account">
      <h2>{person.name}</h2><small>{person.position} · {person.site}</small>
      <div className="review-stats">
        <div>SOP<strong>{points}/100</strong></div>
        <div>Kinerja<strong>{current?num(current.result):'—'}</strong></div>
        <div>Bulan ke<strong>{months}</strong></div>
      </div>
      {current&&!current.approved&&<p>Nilai belum disahkan.</p>}
      {rules&&<small>Persentase SOP {sop(points,rules.minimum)}% · Ambang {rules.minimum} poin{current?.percent!=null?' · Kinerja '+num(current.percent)+'%':''}</small>}
      <strong>{status?stages[status.stage]+' sejak '+date(status.effective):'Status masa kerja belum ditetapkan'}</strong>
      <small>Masuk {date(joined)} · Genap tiga bulan {date(dates.review)}</small>
      {dates.rotation&&<small>Mulai rotasi libur {date(dates.rotation)}</small>}
      {!personal&&status?.stage!=='intern'&&<small>Uang makan mulai {date(dates.meal)} · Bonus {dates.bonus?date(dates.bonus):'menunggu kelulusan'} · Syarat masa kerja untuk bonus kesehatan {date(dates.health)}</small>}
    </section>
    {!personal&&<>
      <details className="panel"><summary>Catat pelanggaran SOP</summary>
        {types.some(t=>t.points!==null)?<Form label="Catat pelanggaran" submit={f=>record('sop',f,{ref:f.get('type')})}>
          <label>Jenis SOP<select required name="type"><option value="">Pilih jenis</option>
            {types.filter(t=>t.points!==null).map(t=><option key={t.id} value={t.id}>{t.label} · −{t.points} poin</option>)}
          </select></label>{note('Kejadian dan tanggal')}
        </Form>:<p>Belum ada jenis SOP yang disetujui.</p>}
        <Categories {...{manager,types,save}}/>
      </details>
      <details className="panel"><summary>Kinerja bulanan</summary>
        <Form label="Simpan catatan" submit={f=>record('note',f)}>{note('Catatan internal')}</Form>
        {current?<p>{current.approved?'Sudah disahkan.':'Menunggu pemeriksaan. Lihat riwayat.'}</p>:
         !rules?<p>Manager atau Owner perlu menetapkan indikator dan rentang nilai untuk jabatan ini.</p>:
         <Grading key={rules.id} rules={rules} direct={owner||manager&&person.role==='captain'} submit={(f,marks)=>record('score',f,{marks,ref:rules.id})}/>}
      </details>
      <details className="panel"><summary>Evaluasi masa kerja</summary>
        <Form label="Simpan rekomendasi" submit={f=>record('recommend',f)}>{note('Rekomendasi internal')}</Form>
        {manager&&status?.stage!=='passed'&&<Form label="Tetapkan status" submit={f=>record('status',f,{stage:f.get('stage'),effective:f.get('effective')})}>
          <label>Status<select name="stage" required><option value="">Pilih status</option>
            {Object.entries(stages).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
          <label>Tanggal berlaku<input type="date" name="effective" required min={joined>month_start?joined:month_start}
            max={month===today.slice(0,7)?today:new Date(Date.UTC(+month.slice(0,4),+month.slice(5),0)).toISOString().slice(0,10)}/></label>
          <small>Keputusan lulus atau belum lulus dapat dibuat mulai {date(dates.review)}. Kelulusan tidak otomatis.</small>
          {note('Alasan keputusan')}
        </Form>}
      </details>
      {manager&&<Settings {...{rules,save,month_start}} job={person.position}/>}
    </>}
    <h2>Riwayat evaluasi</h2>
    {!history.length&&<p>Belum ada catatan untuk periode ini.</p>}
    {history.map(r=><article className="panel account" key={r.id}>
      <strong>{titles[r.kind]}{r.label?' · '+r.label:''}{r.stage?' · '+stages[r.stage]:''}</strong>
      <small>{r.author&&r.author+' · '}{r.effective?date(r.effective):new Date(r.at).toLocaleDateString('id-ID',{dateStyle:'medium'})}</small>
      {r.points!=null&&<b>{r.points>0?'−':'+'}{Math.abs(r.points)} poin</b>}
      {r.kind==='score'&&<><b>{num(r.result)} · {r.approved===null?'Menunggu':r.approved?'Disahkan':'Ditolak'}</b>
        {r.indicators?.map((d,i)=><small key={i}>{d.name} ({d.weight}%) · {r.marks?.[i]}</small>)}</>}
      <p>{r.note}</p>{r.decision&&<p>Keputusan · {r.decision}</p>}
      {r.canDecide&&<Form label="Simpan keputusan" submit={f=>save('decide_review',{ref:r.id,accept:f.get('accept')==='yes',reason:f.get('note')})}>
        <label>Keputusan<select name="accept" required><option value="">Pilih keputusan</option><option value="yes">Sahkan</option><option value="no">Tolak</option></select></label>
        {note('Alasan pemeriksa')}
      </Form>}
      {r.kind==='sop'&&(history.some(v=>v.reversal===r.id)?<small>Dibatalkan</small>:!personal&&manager&&<details>
        <summary>Batalkan pelanggaran</summary><Form label="Balikkan poin" submit={f=>record('reverse',f,{ref:r.id})}>{note('Alasan pembatalan')}</Form>
      </details>)}
    </article>)}
  </>
}

function Categories({types,manager,save}:{types:Category[],manager:boolean,save:Save}){
  const points=<label>Pengurangan poin<input type="number" name="points" min="1" max="100" required/></label>
  return <>
    <Form label={manager?'Tambah jenis SOP':'Ajukan jenis SOP'} submit={f=>save('sop_category',{label:f.get('label'),points:manager?Number(f.get('points')):null})}>
      <label>Jenis baru<input name="label" required maxLength={100}/></label>{manager&&points}
    </Form>
    {types.filter(t=>t.points===null).map(t=><div key={t.id}>
      <p>Usulan · {t.label}</p>
      {manager&&<>
        <Form label="Setujui jenis" submit={f=>save('sop_category',{label:t.label,points:Number(f.get('points')),proposal:t.id})}>{points}</Form>
        <Form label="Tolak usulan" submit={()=>save('sop_category',{label:t.label,proposal:t.id,reject:true})}>{null}</Form>
      </>}
    </div>)}
  </>
}

function Grading({rules,direct,submit}:{rules:Rules,direct:boolean,submit:(f:FormData,marks:number[])=>Promise<void>}){
  const [values,set]=useState(rules.indicators.map(()=>''))
  const total=values.every(v=>v!=='')&&values.every(v=>+v>=0&&+v<=100)?score(values.map(Number),rules.indicators.map(i=>i.weight)):null
  return <Form label={direct?'Sahkan nilai':'Ajukan nilai'} submit={f=>submit(f,values.map(Number))}>
    <strong>Nilai akhir · 0–100</strong>
    {rules.indicators.map((item,i)=><label key={item.name}>{item.name} · {item.weight}%
      <input required type="number" min="0" max="100" step="0.01" value={values[i]}
        onChange={e=>set(values.map((v,j)=>i===j?e.target.value:v))}/>
    </label>)}
    {total!==null&&<output>Skor {num(total)} · Persentase {num(performance(total,rules.bands))}%</output>}
    {note('Umpan balik untuk karyawan')}
  </Form>
}

function Settings({rules,save,month_start,job}:{rules?:Rules,save:Save,month_start:string,job:string}){
  const [items,change]=useState(rules?.indicators??defaults)
  const [bands,edit]=useState(rules?.bands.map(b=>({to:String(b.to),percent:String(b.percent)}))??[{to:'80',percent:''}])
  const sum=items.reduce((n,i)=>n+i.weight,0)
  return <details className="panel">
    <summary>Aturan penilaian · {job}</summary>
    {rules&&<p>Versi berlaku sejak {date(rules.effective)}.</p>}
    <Form label="Simpan versi baru" submit={async f=>{
      const ranges=bands.map((b,i)=>({from:i?Number(bands[i-1].to):0,to:+b.to,percent:+b.percent}))
      if(sum!==100) throw 'Total bobot harus 100%.'
      try{performance(80,ranges)}catch{throw 'Urutkan batas dari yang terkecil hingga terbesar. Tetapkan 80 sebagai batas terakhir.'}
      await save('review_settings',{job_name:job,starts:month_start,minimum:Number(f.get('minimum')),indicators:items,bands:ranges})
    }}>
      <p>Mulai {date(month_start)}. Pilih periode baru untuk mengubah versi yang sudah berlaku.</p>
      <label>Ambang SOP<input type="number" name="minimum" min="0" max="100" required defaultValue={rules?.minimum??80}/></label>
      <strong>Indikator · Total {sum}%</strong>
      {items.map((item,i)=><div key={i} className="rule-pair">
        <label>Indikator {i+1}<input required maxLength={80} value={item.name} onChange={e=>change(items.map((d,j)=>i===j?{...d,name:e.target.value}:d))}/></label>
        <label>Bobot (%)<input type="number" min="0" max="100" required value={item.weight} onChange={e=>change(items.map((d,j)=>i===j?{...d,weight:+e.target.value}:d))}/></label>
        <button className="plain" type="button" aria-label={'Hapus indikator '+(i+1)} disabled={items.length===1} onClick={()=>change(items.filter((_,j)=>i!==j))}>×</button>
      </div>)}
      <button className="plain" type="button" disabled={items.length>=20} onClick={()=>change([...items,{name:'',weight:0}])}>Tambah indikator</button>
      <strong>Rentang kinerja</strong>
      <small>Mulai dari 0. Tiap rentang mencakup batas atasnya. Nilai di atas 80 selalu mendapat 100%.</small>
      {bands.map((b,i)=><div className="rule-pair" key={i}>
        <label>Batas atas<input type="number" required min="0.01" max="80" step="0.01" value={b.to}
          onChange={e=>edit(bands.map((d,j)=>i===j?{...d,to:e.target.value}:d))}/></label>
        <label>Persen<input type="number" required min="0" max="100" step="0.01" value={b.percent}
          onChange={e=>edit(bands.map((d,j)=>i===j?{...d,percent:e.target.value}:d))}/></label>
        <button className="plain" type="button" aria-label={'Hapus rentang '+(i+1)} disabled={bands.length===1} onClick={()=>edit(bands.filter((_,j)=>i!==j))}>×</button>
      </div>)}
      <button className="plain" type="button" disabled={bands.length>=80} onClick={()=>edit([...bands,{to:'80',percent:''}])}>Tambah rentang</button>
    </Form>
  </details>
}
