import {displayText,rp} from '../../app/displayText'
import {useEffect,useRef,useState} from 'react'
import {createPortal,flushSync} from 'react-dom'
import type {Props} from '../account/account'
import {bills,deliveredAt,cashDelta,envelopes,pages,summary} from './cashMath'
import './components.css'
import './cash.css'

const labels={hand:'Penyerahan uang tunai',signature:'Tanda tangan pada lembar cetak',confirm:'Konfirmasi penerimaan',objection:'Keberatan',reopen:'Buka kembali',cancel:'Batalkan revisi'}
type Action=keyof typeof labels
type Event={id:string,kind:Action,actual:string,amount:number,proof:string|null,recorded:string}
type Slip={id:string,person:string,version:number,current:boolean,reopened:string|null,site:string,outlet:string,
  employee:{name:string,job:string,nik:string},events:Event[],net:number,lines:{label:string,value:number}[],
  plan:{cash:number,goods:number,rounding:number}}
type Session=Pick<Props,'client'>&{today:string}
const version=(s:Slip)=>(s.version>1?'Revisi · ':'')+'Versi '+s.version
const sum=(ns:number[])=>ns.reduce((a,b)=>a+b,0)
const due=(period:string)=>new Date(Date.UTC(+period.slice(0,4),+period.slice(5),1)).toISOString().slice(0,10)

function Paper({items,period,receipt}:{items:Slip[],period:string,receipt:boolean}){
  return createPortal(<div className="cash-paper">{pages(items).map((sheet,i)=>
    <div className="cash-sheet" key={i}>{sheet.map(s=>{
      const t=summary(s)
      return <div className="cash-ticket" key={s.id}>
        <header>Temu · {receipt?'Bukti penerimaan':'Slip gaji'} · {period}</header>
        <p>{version(s)} · {s.employee.nik}</p>
        <b>{s.employee.name}</b><p>{s.employee.job} · {s.outlet}</p>
        {!receipt&&<>
          <div>Penghasilan<span>{rp(t.income)}</span></div>
          <div>Potongan lain<span>{rp(t.cuts-s.plan.cash-s.plan.goods)}</span></div>
          <div>Kasbon<span>{rp(s.plan.cash)}</span></div>
          <div>Cicilan barang<span>{rp(s.plan.goods)}</span></div>
          <div>Total potongan<span>{rp(t.cuts)}</span></div>
          <div>Pembulatan<span>{rp(t.rounding)}</span></div>
          <b>Gaji yang diterima · {rp(s.net)}</b>
        </>}
        <footer>Tanggal dan tanda tangan penerima<br/><br/>________________________</footer>
      </div>
    })}</div>)}</div>,document.body)
}

export default function Cash({client,today}:Session){
  const [period,setPeriod]=useState(()=>new Date(Date.UTC(+today.slice(0,4),+today.slice(5,7)-2,1)).toISOString().slice(0,7))
  const [rev,reload]=useState(0)
  return <div className="account payroll cash-list">
    <h1>Kas dan slip gaji</h1>
    <label>Periode<input type="month" value={period} min="2000-01" max="2099-12"
      onChange={e=>{if(e.target.value&&e.target.validity.valid)setPeriod(e.target.value)}}/></label>
    <p>Jadwal penyerahan {due(period)} tetap berlaku pada hari libur. Catat penyerahan setelah uang diterima.</p>
    <button className="plain" onClick={()=>reload(n=>n+1)}>Muat ulang</button>
    <Ledger key={period+':'+rev} {...{client,today,period}}/>
    <a href="/profil/penutupan">Periksa dan kunci revisi</a>
    <a href="/profil/payroll">Ubah komponen asal</a>
  </div>
}

function Ledger({client,today,period}:Session&{period:string}){
  const [rows,setRows]=useState<Slip[]>()
  const [site,filter]=useState('')
  const [selected,select]=useState<string[]>([])
  const [paper,print]=useState<{items:Slip[],receipt:boolean}>()
  const [error,report]=useState('')
  const [busy,setBusy]=useState(false)
  const active=useRef(false)
  async function read(){
    const {data,error}=await client.rpc('cash_board',{month_start:period+'-01'})
    if(error)throw Error()
    return data as Slip[]
  }
  useEffect(()=>{
    active.current=true
    let seq=0
    function refresh(){
      const n=++seq
      if(document.hidden){setRows(undefined);select([]);print(undefined);return}
      read().then(data=>{if(n===seq)setRows(data)}).catch(()=>{
        if(n===seq){setRows(undefined);select([]);print(undefined);report('Akses dibatasi atau koneksi terputus.')}
      })
    }
    refresh()
    const timer=setInterval(refresh,30000)
    document.addEventListener('visibilitychange',refresh)
    return ()=>{active.current=false;seq++;clearInterval(timer);document.removeEventListener('visibilitychange',refresh)}
  },[client,period])
  if(!rows)return error?<p role="alert">{error}</p>:<p>Memuat slip…</p>
  const current=rows.filter(s=>s.current)
  const visible=current.filter(s=>!site||s.site===site)
  const printable=visible.filter(s=>!s.reopened)
  const history=(s:Slip)=>rows.filter(r=>r.person===s.person)
  const paid=(s:Slip)=>deliveredAt(history(s))
  const outstanding=(s:Slip)=>cashDelta(paid(s),s.net)
  const chosen=printable.filter(s=>selected.includes(s.id))
  async function issue(receipt:boolean){
    setBusy(true);report('')
    try{
      const fresh=await read()
      const items=fresh.filter(s=>s.current&&!s.reopened&&chosen.some(c=>c.id===s.id))
      if(!active.current||!items.length||items.length!==chosen.length||document.hidden)throw Error()
      flushSync(()=>print({items,receipt}))
      window.print()
    }catch{select([]);setRows(undefined);report('Periksa pilihan, versi, dan hak akses sebelum mencetak.')}
    finally{print(undefined);setBusy(false)}
  }
  async function save(ref:string,operation:Action,f:FormData,expected:number){
    setBusy(true);report('')
    try{
      const {error}=operation==='cancel'
        ?await client.rpc('cancel_revision',{ref,attempt:f.get('attempt'),reason:f.get('proof')})
        :await client.rpc('cash_action',{ref,operation,actual_date:f.get('date'),evidence:f.get('proof'),expected})
      if(error)throw Error()
      select([]);setRows(await read())
    }catch{select([]);setRows(undefined);report('Belum ada konfirmasi. Muat ulang data. Periksa versi, tanggal, nominal, dan bukti.')}
    finally{setBusy(false)}
  }
  return <>
    {error&&<p role="alert">{error}</p>}
    <fieldset disabled={busy}>
      <section className="panel account">
        <label>Outlet<select value={site} onChange={e=>{filter(e.target.value);select([])}}>
          <option value="">Seluruh usaha</option>
          {[...new Map(rows.map(s=>[s.site,s.outlet]))].map(([id,name])=><option key={id} value={id}>{name}</option>)}
        </select></label>
        <small>Slip mengikuti jadwal terakhir. Uang tunai yang sudah diserahkan tetap tercatat di outlet sesuai versi slip.</small>
        <Preparation key={site} amounts={printable.map(outstanding)} delivered={deliveredAt(rows,site)}/>
      </section>
      <section className="panel account">
        <h2>Cetak slip pribadi · {chosen.length} dipilih</h2>
        <small>Kertas A4 tegak, empat slip per halaman. Pilih “Simpan sebagai PDF” di jendela cetak. Potong slip sebelum menyerahkannya.</small>
        <button className="plain" onClick={()=>select(chosen.length===printable.length?[]:printable.map(s=>s.id))}>
          {chosen.length&&chosen.length===printable.length?'Kosongkan pilihan':'Pilih semua'}</button>
        <button className="primary" disabled={!chosen.length} onClick={()=>issue(false)}>Cetak atau simpan sebagai PDF</button>
        <button className="plain" disabled={!chosen.length} onClick={()=>issue(true)}>Cetak lembar tanda tangan tanpa nominal</button>
      </section>
      {!visible.length&&<p>Belum ada slip terkunci.</p>}
      {visible.map(s=><section className="panel account" key={s.id}>
        <label className="pay-check"><input type="checkbox" disabled={!!s.reopened} checked={chosen.includes(s)}
          onChange={e=>select(e.target.checked?[...selected,s.id]:selected.filter(x=>x!==s.id))}/>
          {s.employee.name} · {s.employee.nik} · {s.outlet}</label>
        <strong>{version(s)} · {rp(s.net)}</strong>
        {s.reopened?<form key={s.events.length} onSubmit={e=>{e.preventDefault();void save(s.id,'cancel',new FormData(e.currentTarget),0)}}>
          <p>Revisi terbuka · {s.reopened}</p>
          <input type="hidden" name="attempt" value={s.events.filter(e=>e.kind==='reopen').at(-1)?.id}/>
          <label>Alasan pembatalan revisi<input name="proof" required maxLength={500}/></label>
          <label className="pay-check"><input type="checkbox" required/>Slip terkunci dan transaksi sebelumnya tetap berlaku. Perubahan komponen asal tetap tersimpan.</label>
          <button>Batalkan revisi</button>
        </form>:
          <Actions key={s.events.length} {...{s,period,today,save}} paid={paid(s)} delta={outstanding(s)} history={history(s)}/>}
        <details><summary>Rincian dan riwayat</summary>
          {history(s).map(v=><div key={v.id}><strong>{version(v)} · {rp(v.net)}</strong>
            <dl>{v.lines.map(l=><div key={l.label}><dt>{displayText(l.label)}</dt><dd>{rp(l.value)}</dd></div>)}
              <div><dt>Kasbon dan cicilan</dt><dd>{rp(-v.plan.cash-v.plan.goods)}</dd></div>
              <div><dt>Pembulatan</dt><dd>{rp(v.plan.rounding)}</dd></div></dl>
            {v.events.map(e=><p key={e.id}>{v.outlet} · {e.actual} · {labels[e.kind]} {e.amount!==0&&rp(e.amount)} · {e.proof}</p>)}
          </div>)}
        </details>
      </section>)}
    </fieldset>
    {paper&&<Paper {...paper} period={period}/>}
  </>
}

function Preparation({amounts,delivered}:{amounts:number[],delivered:number}){
  const [stock,setStock]=useState<Record<number,number>>({})
  const [prepared,setPrepared]=useState('')
  const need=envelopes(amounts)
  const required=sum(amounts.filter(n=>n>0))
  const available=sum(bills.map(b=>b*(stock[b]??0)))
  const shortage=bills.some(b=>(stock[b]??0)<need[b])
  return <>
    <strong>Kas yang masih diperlukan · {rp(required)}</strong>
    <small>Uang tunai bersih yang sudah diserahkan {rp(delivered)} · Perlu dikembalikan {rp(sum(amounts.filter(n=>n<0).map(Math.abs)))}</small>
    <details><summary>Pecahan per amplop dan sisa kas</summary>
      <p>Masukkan jumlah lembar uang yang tersisa. Data sementara ini terhapus saat Anda berganti outlet atau memuat ulang halaman.</p>
      <label>Kas awal yang disiapkan (Rp)
        <input type="number" min="0" step="1" inputMode="numeric" value={prepared}
          onChange={e=>{if(e.target.validity.valid)setPrepared(e.target.value)}}/>
      </label>
      {bills.map(b=><label className="bill" key={b}>{rp(b)} · Perlu {need[b]}
        <input type="number" min="0" step="1" value={stock[b]??''} onChange={e=>{
          if(e.target.validity.valid)setStock({...stock,[b]:Number(e.target.value)})
        }}/></label>)}
      <p>Sisa kas menurut perhitungan {rp(available)} · Setelah semua amplop terisi {rp(available-required)}</p>
      {prepared!==''&&<p role="status">Sisa yang diharapkan {rp(Number(prepared)-delivered)} · Selisih kas fisik {rp(available-(Number(prepared)-delivered))}</p>}
      {shortage&&<p role="alert">Pecahan uang belum cukup untuk semua amplop.</p>}
    </details>
  </>
}

function Actions({s,period,today,paid,delta,history,save}:{s:Slip,period:string,today:string,paid:number,delta:number,
  history:Slip[],save:(ref:string,operation:Action,f:FormData,expected:number)=>Promise<void>}){
  const first=history.flatMap(r=>r.events).find(e=>e.kind==='hand')
  const deadline=first?new Date(Date.parse(first.recorded)+86400000):null
  const has=(k:Action)=>s.events.some(e=>e.kind===k)
  const actions:Action[]=[]
  if(delta)actions.push('hand')
  if(first&&!delta){
    if(!has('signature'))actions.push('signature')
    if(!has('confirm'))actions.push('confirm')
  }
  if(deadline&&+deadline>=Date.now()&&!has('objection'))actions.push('objection')
  actions.push('reopen')
  const [action,choose]=useState(actions[0])
  return <>
    <p>{delta>0?'Sisa yang harus dibayar '+rp(delta):delta<0?'Tinjau kelebihan bayar '+rp(-delta):'Selesai'} · Tunai bersih {rp(paid)}</p>
    {first&&<small>Tanda tangan {has('signature')?'tercatat':'belum ada'} · Konfirmasi {has('confirm')?'tercatat':'belum ada'}</small>}
    <details><summary>Catat atau revisi</summary>
      <form onSubmit={e=>{e.preventDefault();void save(s.id,action,new FormData(e.currentTarget),delta)}}>
        <label>Tindakan<select value={action} onChange={e=>choose(e.target.value as Action)}>
          {actions.map(a=><option key={a} value={a}>{a==='hand'&&delta<0?'Catat pengembalian':labels[a]}</option>)}
        </select></label>
        {action==='hand'&&<>
          <label>Tanggal transaksi<input name="date" type="date" min={due(period)} max={today} defaultValue={today} required/></label>
          <label>Nominal transaksi (Rp)<input type="number" inputMode="numeric" min={Math.abs(delta)} max={Math.abs(delta)} required/></label>
        </>}
        {action==='objection'&&<small>Sebelum {deadline?.toLocaleString('id-ID')}, catat keberatan yang diteruskan melalui Manager.</small>}
        {action==='reopen'&&<small>Versi lama tetap tersimpan. Perbaiki data sumber. Kunci kembali slip di Penutupan periode. Selesaikan selisih bulan ini.</small>}
        <label>{action==='reopen'?'Alasan revisi':action==='objection'?'Isi keberatan':'Referensi bukti'+(action==='hand'&&!first?' (opsional)':'')}
          <textarea key={action} name="proof" maxLength={500} required={action!=='hand'||!!first}/></label>
        <label className="pay-check"><input key={action} type="checkbox" required/>Saya sudah memeriksa tindakan ini.</label>
        <button className="primary">Simpan {labels[action].toLowerCase()}</button>
      </form>
    </details>
  </>
}
