import type {Rp,Id,DateKey} from '../_shared/types.ts'

export type Due={id:Id,kind:'cash'|'goods',issued:DateKey,balance:Rp,due:Rp}
const valid=(n:number)=>Number.isSafeInteger(n)&&n>=0

export function allocate(capacity:Rp,cashDue:Rp,goodsDue:Rp){
  if(![capacity,cashDue,goodsDue,cashDue+goodsDue].every(valid))throw new RangeError('Periksa nominal utang')
  const cash=Math.min(capacity,cashDue)
  const goods=Math.min(capacity-cash,goodsDue)
  return {cash,goods,carry:cashDue+goodsDue-cash-goods}
}

// Pure preview: a zero limit is an explicit decision, null has not been verified.
export function planDebt(preDebt:number|null,capacity:Rp|null,loans:Due[],final:boolean){
  if(preDebt===null||!Number.isFinite(preDebt)||!valid(Math.floor(preDebt))||
    (capacity!==null&&!valid(capacity))||new Set(loans.map(l=>l.id)).size!==loans.length)return null
  const due={cash:0,goods:0}
  let balance=0
  for(const loan of loans){
    if(!valid(loan.balance)||!valid(loan.due)||loan.due>loan.balance)return null
    balance+=loan.balance
    due[loan.kind]+=final?loan.balance:loan.due
  }
  if(!valid(balance)||capacity===null&&due.cash+due.goods>0)return null
  const limits=allocate(Math.min(capacity??0,Math.floor(preDebt)),due.cash,due.goods)
  const available={...limits}
  const rows=[...loans].sort((a,b)=>a.kind.localeCompare(b.kind)||a.issued.localeCompare(b.issued)||a.id.localeCompare(b.id))
    .map(l=>{
      const amount=final?l.balance:l.due
      const cut=Math.min(amount,available[l.kind])
      available[l.kind]-=cut
      return {...l,due:amount,cut}
    })
  const deducted=limits.cash+limits.goods
  const remaining=balance-deducted
  const net=preDebt-deducted
  const rounded=Math.ceil(net/1000)*1000
  return {rows,...limits,carry:final?0:limits.carry,remaining,receivable:final?remaining:0,net,rounded,rounding:rounded-net}
}
