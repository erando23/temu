export const cashDelta=(paid:number,revised:number)=>revised-paid
// A revision can change the outlet. Cash already handed over stays on its own version.
export function deliveredAt(rows:{site:string,events:{amount:number}[]}[],site=''){
  return rows.reduce((total,row)=>!site||row.site===site
    ?total+row.events.reduce((n,event)=>n+event.amount,0):total,0)
}

export const bills=[100000,50000,20000,10000,5000,2000,1000]
export function envelopes(amounts:number[]){
  const counts:Record<number,number>=Object.fromEntries(bills.map(b=>[b,0]))
  for(let amount of amounts){
    if(amount<=0)continue
    for(const b of bills){
      counts[b]+=Math.floor(amount/b)
      amount%=b
    }
  }
  return counts
}
export function pages<T>(items:T[]){
  const sheets:T[][]=[]
  for(let i=0;i<items.length;i+=4)sheets.push(items.slice(i,i+4))
  return sheets
}
type Total={lines:{value:number}[],plan:{cash:number,goods:number,rounding:number},net:number}
export function summary(s:Total){
  const cents=(n:number)=>Math.round(n*100)/100
  const income=cents(s.lines.reduce((a,l)=>a+Math.max(0,l.value),0))
  const rounding=cents(s.plan.rounding)
  // Balance displayed subtotals after rounding prorated lines to cents.
  return {income,rounding,cuts:cents(income+rounding-s.net)}
}
