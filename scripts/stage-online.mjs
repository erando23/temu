// Stage only the production build and four existing HTTP handlers; never copy the project root.
import {stripTypeScriptTypes} from 'node:module'
import {mkdirSync, readFileSync, writeFileSync, readdirSync} from 'node:fs'
import {join} from 'node:path'
import {build} from 'vite'

const site='.superpowers/online/site'
const url=process.env.VITE_SUPABASE_URL
const key=process.env.VITE_SUPABASE_KEY
if(!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url)||!key?.startsWith('sb_publishable_'))throw Error('Proyek online dan kunci publik wajib tersedia.')
mkdirSync(site,{recursive:true})
for(const name of readdirSync(site))if(!['.gitignore','.vercel','api','public','vercel.json'].includes(name))throw Error('Periksa folder deploy.')
process.env.VITE_TEMU_API='vercel'
await build({build:{outDir:join(site,'public'),emptyOutDir:true}})

const actions=['check-in','issue-qr','team-status','accounts']
const read=f=>readFileSync('supabase/functions/'+f+'.ts','utf8')
const api=join(site,'api')
mkdirSync(api,{recursive:true})
for(const name of readdirSync(api))if(!actions.some(a=>a+'.mjs'===name))throw Error('Endpoint tak dikenal.')
for(const action of actions){
 const index=read(action+'/index')
 const shared=action==='accounts'?'phone':'qr'
 const handler=(read('_shared/'+shared)+'\n'+index.replace(/^import .*\r?\n/,''))
   .replaceAll('Deno.env.get(', 'getEnv(')
   .replace('Deno.serve(', 'serve(')
 if(!handler.includes('serve(')||handler.includes('Deno.'))throw Error('Periksa adapter fungsi '+action)
 const bridge=`let serveHandler
const serve=fn=>{serveHandler=fn}
const getEnv=name=>process.env[name]
export default {fetch:request=>serveHandler(request)}
`
 writeFileSync(join(api,action+'.mjs'),bridge+stripTypeScriptTypes(handler))
}
const paths=['masuk','hari-ini','aktivasi','pemulihan','jadwal','profil','layar-qr']
writeFileSync(join(site,'vercel.json'),JSON.stringify({
 framework:null,regions:['sin1'],
 rewrites:[{source:'/cek-hp',destination:'/cek-hp.html'},
  ...paths.map(path=>({source:'/'+path+'/:rest*',destination:'/index.html'}))],
 headers:[{source:'/(.*)',headers:[
  {key:'X-Content-Type-Options',value:'nosniff'},{key:'X-Frame-Options',value:'DENY'},
  {key:'Permissions-Policy',value:'camera=(self), geolocation=(self), microphone=()'},
  {key:'Referrer-Policy',value:'no-referrer'}
 ]},{source:'/sw.js',headers:[{key:'Cache-Control',value:'no-cache'}]}]
},null,2))
