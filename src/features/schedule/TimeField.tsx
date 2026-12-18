import { useState } from 'react'

export function TimeField({label,value,change,end=false,name,seconds=false}:{
  label:string,value:string,change?:(value:string)=>void,end?:boolean,name?:string,seconds?:boolean
}) {
  const [typed,setTyped]=useState(value)
  return <label>{label}<input required name={name} type="text" inputMode="numeric" maxLength={seconds?8:5}
    placeholder={seconds?'00.00.00':end?'24.00':'00.00'} title={end?'00.00 sampai 24.00':'00.00 sampai 23.59'}
    pattern={end?'(([01][0-9]|2[0-3])[.][0-5][0-9]|24[.]00)':'([01][0-9]|2[0-3])[.][0-5][0-9]'+(seconds?'([.][0-5][0-9])?':'')}
    value={(change?value:typed).replaceAll(':','.')} onFocus={e=>e.currentTarget.select()}
    onChange={e=>{
      const digits=e.target.value.replace(/\D/g,'').slice(0,seconds?6:4)
      const time=digits.match(/.{1,2}/g)?.join(':')??''
      if(change) change(time)
      else setTyped(time)
    }}/></label>
}

export function LocalTimeField({label,day,name='local_time',seconds=false}:{
  label:string,day?:string,name?:string,seconds?:boolean
}) {
  return <div className="slot local-time">
    <label>Tanggal {label}<input name={name+'_day'} type="date" defaultValue={day} required/></label>
    <TimeField name={name} label={'Jam '+label} value="" seconds={seconds}/>
  </div>
}

export function localTimestamp(fields:FormData,name='local_time') {
  const day=fields.get(name+'_day'),time=fields.get(name)
  return day&&time?day+'T'+String(time).replaceAll('.',':'):null
}
