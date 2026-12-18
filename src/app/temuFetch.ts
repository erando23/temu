// Local Supabase hosts its own Edge Functions. The hosted demo uses the same handlers on Vercel.
const base=import.meta.env.VITE_SUPABASE_URL+'/functions/v1/'
export function temuFetch(input:RequestInfo|URL,init?:RequestInit){
  if(import.meta.env.VITE_TEMU_API==='vercel'){
    const url=input instanceof Request?input.url:String(input)
    if(url.startsWith(base)){
      const path='/api/'+url.slice(base.length)
      return fetch(input instanceof Request?new Request(path,input):path,init)
    }
  }
  return fetch(input,init)
}
