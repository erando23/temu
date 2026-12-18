import { useState } from 'react'

export function TimeField({label,value,change,end=false,name}:{
  label:string,value:string,change?:(value:string)=>void,end?:boolean,name?:string
}) {
  const [typed,setTyped]=useState(value)
  return <label>{label}<input required name={name} type="text" inputMode="numeric" maxLength={5}
    placeholder={end?'24.00':'00.00'} title={end?'00.00 sampai 24.00':'00.00 sampai 23.59'}
    pattern={end?'(([01][0-9]|2[0-3])[.][0-5][0-9]|24[.]00)':'([01][0-9]|2[0-3])[.][0-5][0-9]'}
    value={(change?value:typed).replace(':','.')} onFocus={e=>e.currentTarget.select()}
    onChange={e=>{
      const digits=e.target.value.replace(/\D/g,'').slice(0,4)
      const time=digits.length>2?digits.slice(0,2)+':'+digits.slice(2):digits
      if(change) change(time)
      else setTyped(time)
    }}/></label>
}
