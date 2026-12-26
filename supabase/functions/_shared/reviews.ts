import type {DateKey,Period} from './types.ts'

export const defaults=['Kualitas','Kecepatan','Kerja sama','Tanggung jawab','Inisiatif','Sikap dan komunikasi']
  .map((name,i)=>({name,weight:[25,20,20,15,10,10][i]}))
export type Band={from:number,to:number,percent:number}

const valid=(n:number)=>Number.isFinite(n)&&n>=0&&n<=100
export function score(values:number[],weights:number[]){
  if(values.length!==weights.length||!values.every(valid)||!weights.every(valid)||
    weights.reduce((a,b)=>a+b,0)!==100) throw new Error('Periksa nilai dan bobot.')
  return Number((values.reduce((sum,n,i)=>sum+n*weights[i],0)/100).toFixed(8))
}
export function performance(value:number,bands:Band[]){
  if(!valid(value)||bands.at(-1)?.to!==80||bands.some((b,i)=>b.from!==(bands[i-1]?.to??0)||
    !valid(b.to)||b.to<=b.from||!valid(b.percent))) throw new Error('Lengkapi rentang 0 sampai 80.')
  return value>80?100:bands.find(b=>value<=b.to)!.percent
}
export function sop(points:number,minimum:number){
  if(!valid(minimum)||!valid(points)) throw new Error('Periksa poin SOP.')
  return points>=minimum?100:points
}
export function monthOf(join:DateKey,period:Period){
  const [y,m]=join.split('-').map(Number),[year,month]=period.split('-').map(Number)
  return (year-y)*12+month-m+1
}
function plus(date:string,months:number,days=0){
  const [y,m,d]=date.split('-').map(Number)
  const last=new Date(Date.UTC(y,m+months,0)).getUTCDate()
  return new Date(Date.UTC(y,m-1+months,Math.min(d,last)+days)).toISOString().slice(0,10)
}
const full=(date:string)=>date.endsWith('-01')?date:plus(date.slice(0,7)+'-01',1)
export function milestones(join:DateKey,position:string,passed?:DateKey){
  const one=plus(join,1),three=plus(join,3)
  return {rotation:/^staff kitchen$/i.test(position.trim())?plus(join,0,14):/^front runner$/i.test(position.trim())?one:null,
    meal:full(one),review:three,bonus:passed?full(passed>three?passed:three):null,health:full(plus(join,9))}
}
