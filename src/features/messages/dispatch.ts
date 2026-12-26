export type Notice={id:string,kind:string,at:string,title:string,body:string,read:string|null,link:string|null}
export async function dispatch(item:Notice,current:Notice[],attempts:Map<string,number>,send:()=>Promise<void>){
  const count=attempts.get(item.id)??0
  if(count>=3||!current.some(n=>n.id===item.id&&!n.read))return 'skipped'
  attempts.set(item.id,3)
  try{await send();return 'sent'}
  catch{attempts.set(item.id,count+1);return count<2?'retry':'skipped'}
}
