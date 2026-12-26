import {rp as money} from '../../app/displayText'
import {useEffect,useState,type ReactNode} from 'react'
import {useAction,type Props} from '../account/account'
import {display} from '../schedule/pattern'
import '../payroll/components.css'

type Person={id:string,name:string,nik:string,active:boolean,balance:number}
const states={pending:'Menunggu keputusan',approved:'Disetujui',rejected:'Ditolak',active:'Berjalan'}
const actions={issue:'Pencairan atau serah terima',opening:'Saldo awal',payment:'Pembayaran',correction:'Koreksi',undo:'Pembalikan',payroll:'Potongan pada slip gaji'}
type Entry={id:string,action:keyof typeof actions,amount:number,date:string,period:string,note:string,reversal:string|null}
function entryNote(e:Entry) {
  if(e.action==='payroll') return e.note.replace(/^Potongan slip /,'Potongan pada slip gaji ')
  if(e.action==='undo') return e.note.replace(/^Revisi slip v(\d+)$/,'Revisi slip versi $1')
  return e.note
}
type Loan={id:string,kind:'cash'|'goods',description:string,principal:number,installment:number|null,
  requested:string,state:keyof typeof states,decision:string|null,issued:string|null,firstDue:string|null,version:number,entries:Entry[]}
type Board={people:Person[],loans:Loan[]}
type Save=(rpc:string,args:Record<string,unknown>)=>Promise<void>
const date=(d:string)=>display(d,{dateStyle:'medium'})
const period=(d:string)=>display(d,{month:'long',year:'numeric'})
function number(value:FormDataEntryValue|null){
  const n=Number(value)
  if(!Number.isSafeInteger(n)||n===0)throw 'Masukkan jumlah dalam rupiah bulat. Nilai tidak boleh 0.'
  return n
}

function Form({children,label,submit}:{children:ReactNode,label:string,submit:(f:FormData)=>Promise<void>}){
  const {busy,error,run}=useAction()
  return <form onSubmit={e=>{
    e.preventDefault()
    const fields=new FormData(e.currentTarget)
    void run(()=>submit(fields))
  }}><fieldset disabled={busy}>
    {children}
    {error&&<p role="alert">{error}</p>}
    <button className="primary">{busy?'Menyimpan…':label}</button>
  </fieldset></form>
}

export default function Loans({client,today}:Pick<Props,'client'>&{today:string}){
  const [id,choose]=useState('')
  const [board,set]=useState<Board|null>()
  const [revision,reload]=useState(0)
  const [notice,message]=useState('')
  useEffect(()=>{
    let request=0
    async function load(){
      const token=++request
      try{
        const {data,error}=await client.rpc('loan_board',{person_id:id||null})
        if(request===token)set(error?null:data)
      }catch{if(request===token)set(null)}
    }
    const refresh=()=>{
      if(document.hidden){request++;set(undefined)}
      else void load()
    }
    refresh()
    const timer=setInterval(()=>{if(!document.hidden)void load()},30000)
    document.addEventListener('visibilitychange',refresh)
    return ()=>{request++;clearInterval(timer);document.removeEventListener('visibilitychange',refresh)}
  },[client,id,revision])
  const person=board?.people.find(p=>p.id===id)
  const save:Save=async(rpc,args)=>{
    const {error}=await client.rpc(rpc,args)
    if(error){
      if(error.code==='42501'){set(null);return}
      throw error.code==='55000'||error.code==='23505'?'Transaksi berubah atau sudah tercatat. Muat ulang sebelum melanjutkan.':
        'Belum tersimpan. Periksa tanggal, nominal, bukti, dan sisa saldo.'
    }
    set(undefined);message('Tersimpan.');reload(v=>v+1)
  }
  return <div className="account payroll loans">
    <h1>Kasbon dan cicilan</h1>
    <p>Khusus Owner · Pinjaman tanpa bunga. Catat transaksi yang sudah terjadi. Temu tidak mengirim uang.</p>
    <a href="/profil/payroll">Buka simulasi gaji</a>
    {notice&&<p role="status">{notice}</p>}
    {board&&<label>Karyawan<select value={id} onChange={e=>{
      if(id!==e.target.value){choose(e.target.value);message('');set(undefined)}
    }}>
      <option value="">Pilih karyawan</option>
      {board.people.map(p=><option key={p.id} value={p.id}>{p.name} · {p.nik}{p.active?'':' · Nonaktif'} · {money(p.balance)}</option>)}
    </select></label>}
    <button className="plain" onClick={()=>{set(undefined);reload(v=>v+1);message('')}}>Muat ulang</button>
    {!board?board===null?<p role="alert">Periksa akses Owner dan koneksi.</p>:<p>Memuat transaksi…</p>:
      !person?<p>Pilih karyawan untuk melihat saldo dan riwayat.</p>:<>
      <section className="panel account">
        <h2>{person.name}</h2>
        <strong>{person.active?'Saldo pinjaman':'Sisa piutang'} · {money(person.balance)}</strong>
        <small>Pengajuan dan persetujuan belum menambah saldo. Simulasi potongan belum mengurangi saldo.</small>
        <NewLoan key={id+revision} {...{person,today,save}}/>
      </section>
      <h2>Riwayat pinjaman</h2>
      {!board.loans.length&&<p>Belum ada transaksi.</p>}
      {board.loans.map(loan=><LoanCard key={loan.id+loan.version} active={person.active} {...{loan,today,save}}/>)}
    </>}
  </div>
}

function NewLoan({person,today,save}:{person:Person,today:string,save:Save}){
  const [ref]=useState(()=>crypto.randomUUID())
  const [goods,change]=useState(false)
  const [opening,set]=useState(!person.active)
  return <details><summary>Catat pengajuan atau saldo awal</summary>
    <Form label={opening?'Simpan saldo awal':'Simpan pengajuan'} submit={f=>save('create_loan',{
      person_id:person.id,ref,kind:goods?'goods':'cash',principal:number(f.get('principal')),
      installment:goods?number(f.get('installment')):null,description:f.get('description'),actual_date:f.get('date'),opening
    })}>
      <label>Jenis pinjaman<select value={goods?'goods':'cash'} onChange={e=>change(e.target.value==='goods')}>
        <option value="cash">Kasbon tunai</option><option value="goods">Cicilan barang</option>
      </select></label>
      <label className="pay-check"><input type="checkbox" disabled={!person.active} checked={opening} onChange={e=>set(e.target.checked)}/>Saldo awal yang sudah terutang</label>
      {opening&&<small>Saldo langsung bertambah. Gunakan hanya untuk sisa pinjaman sebelum Anda mulai mencatat di Temu.</small>}
      <label>{goods?'Nama barang dan keterangan':'Keperluan kasbon'}<input name="description" required maxLength={300}/></label>
      <label>{opening?'Sisa saldo':'Nominal pengajuan'} (Rp)<input name="principal" type="number" min="1" required inputMode="numeric"/></label>
      {goods&&<label>Angsuran bulanan (Rp)<input name="installment" type="number" min="1" required inputMode="numeric"/></label>}
      <label>{opening?'Tanggal saldo awal':'Tanggal pengajuan'}<input type="date" name="date" defaultValue={today} max={today} required/></label>
    </Form>
  </details>
}

function LoanCard({loan:l,active,today,save}:{loan:Loan,active:boolean,today:string,save:Save}){
  const cash=l.kind==='cash'
  const balance=l.entries.reduce((sum,e)=>sum+e.amount,0)
  const [action,select]=useState(l.state==='pending'?'':l.state==='approved'?'issue':'payment')
  const pending=l.state==='pending'
  const issued=l.state==='active'
  const undoable=l.entries.filter(e=>['payment','correction'].includes(e.action)&&!l.entries.some(t=>t.reversal===e.id))
  const min=l.entries.at(-1)?.date??l.requested
  return <article className="panel account">
    <h3>{cash?'Kasbon':'Barang'} · {l.description}</h3>
    <strong>{issued&&!balance?'Lunas':states[l.state]} · {money(l.principal)}</strong>
    <small>{date(l.requested)}{l.installment?' · '+money(l.installment)+' per bulan':''}</small>
    {l.decision&&<p>Keputusan · {l.decision}</p>}
    {issued&&<><b>Sisa {money(balance)}</b><small>Mulai penagihan {period(l.firstDue!)}</small></>}
    {l.entries.map(e=><div key={e.id} className="loan-entry">
      <strong>{actions[e.action]} · {money(e.amount)}</strong>
      <small>{date(e.date)} · Periode {period(e.period)}</small>
      <span>{entryNote(e)}</span>
    </div>)}
    {l.state!=='rejected'&&(issued||active||pending)&&<details>
      <summary>{pending?'Periksa pengajuan':issued?'Pembayaran atau koreksi':cash?'Konfirmasi pencairan':'Konfirmasi serah terima'}</summary>
      <Form label={pending?'Simpan keputusan':issued?'Catat transaksi':cash?'Uang sudah dicairkan':'Barang sudah diserahkan'}
        submit={f=>save('loan_action',{ref:l.id,expected:l.version,action,note:f.get('note'),actual_date:f.get('date'),
          amount:f.has('amount')?number(f.get('amount')):null,undo_id:f.get('undo')})}>
        {pending&&<label>Keputusan<select required value={action} onChange={e=>select(e.target.value)}>
          <option value="">Pilih keputusan</option>{active&&<option value="approve">Setujui</option>}<option value="reject">Tolak</option>
        </select></label>}
        {issued&&<label>Transaksi<select value={action} onChange={e=>select(e.target.value)}>
          <option value="payment">Pembayaran di luar penggajian</option><option value="correction">Koreksi saldo</option>
          {!!undoable.length&&<option value="undo">Balikkan transaksi</option>}
        </select></label>}
        {issued&&action!=='undo'&&<label>{action==='correction'?'Koreksi saldo (nilai positif menambah saldo, nilai negatif menguranginya)':'Pembayaran'} (Rp)
          <input key={action} name="amount" type="number" required min={action==='payment'?1:undefined} max={action==='payment'?balance:undefined}/>
        </label>}
        {action==='undo'&&<label>Transaksi asal<select name="undo" required><option value="">Pilih transaksi</option>
          {undoable.map(e=><option key={e.id} value={e.id}>{date(e.date)} · {money(e.amount)} · {entryNote(e)}</option>)}
        </select></label>}
        {!pending&&<label>Tanggal transaksi<input name="date" type="date" min={min} max={today} defaultValue={today} required/></label>}
        <label>{pending?'Alasan keputusan':'Referensi bukti dan alasan'}<textarea name="note" rows={2} required maxLength={500}/></label>
      </Form>
    </details>}
  </article>
}
