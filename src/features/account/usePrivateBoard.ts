import {useEffect,useRef,useState} from 'react'
import type {Props} from './account'

// Sensitive pages drop their contents on blur to another tab or loss of access.
export function usePrivateBoard<T>(client:Props['client'],rpc:string,args:Record<string,unknown>){
  const key=JSON.stringify(args)
  const [state,set]=useState<{key:string,data:T|null}>()
  const [rev,reload]=useState(0)
  const seq=useRef(0)
  useEffect(()=>{
    async function read(){
      const n=++seq.current
      if(document.hidden){set(undefined);return}
      try{
        const {data,error}=await client.rpc(rpc,JSON.parse(key))
        if(n===seq.current)set({key,data:error?null:data})
      }catch{if(n===seq.current)set({key,data:null})}
    }
    void read()
    const timer=setInterval(read,30000)
    document.addEventListener('visibilitychange',read)
    return ()=>{seq.current++;clearInterval(timer);document.removeEventListener('visibilitychange',read)}
  },[client,rpc,key,rev])
  return {data:state?.key===key?state.data:undefined,refresh:()=>{seq.current++;set(undefined);reload(n=>n+1)}}
}
