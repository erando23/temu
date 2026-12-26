import {useEffect,useRef,useState} from 'react'
import type {Props} from '../account/account'
import {usePrivateBoard} from '../account/usePrivateBoard'
import {dispatch,type Notice} from './dispatch'

export const deviceKey=(id:string)=>'temu.notifications.'+id
export function DeviceAlerts({account,client}:Pick<Props,'account'|'client'>){
  const [enabled,set]=useState(false)
  useEffect(()=>{
    function read(){set(localStorage.getItem(deviceKey(account.id))==='on')}
    read()
    window.addEventListener('temu-alerts',read)
    window.addEventListener('storage',read)
    return ()=>{window.removeEventListener('temu-alerts',read);window.removeEventListener('storage',read)}
  },[account.id])
  return enabled?<Delivery key={account.id} client={client} user={account.id}/>:null
}
function Delivery({client,user}:Pick<Props,'client'>&{user:string}){
  const {data}=usePrivateBoard<{items:Notice[]}>(client,'inbox',{})
  const attempts=useRef(new Map<string,number>())
  useEffect(()=>{
    if(!data||document.hidden||!('Notification' in window)||Notification.permission!=='granted')return
    let active=true
    const key=deviceKey(user)+'.last'
    const item=data.items.find(n=>!n.read&&n.at&&Date.now()-Date.parse(n.at)<120000)
    if(!item||sessionStorage.getItem(key)===item.id)return
    void dispatch(item,data.items,attempts.current,async()=>{
      const worker=await navigator.serviceWorker?.getRegistration()
      if(!active||document.hidden)throw Error()
      const options={body:'Buka Pusat pesan untuk melihat pembaruan.',tag:'temu-update'}
      if(worker)await worker.showNotification('Temu',options)
      else new Notification('Temu',options)
      sessionStorage.setItem(key,item.id)
    })
    return ()=>{active=false}
  },[data,user])
  return null
}
