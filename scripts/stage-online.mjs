// Stage only the production build and four existing HTTP handlers; never copy the project root.
import {stripTypeScriptTypes} from 'node:module'
import {mkdirSync, readFileSync, writeFileSync, readdirSync} from 'node:fs'
import {join} from 'node:path'
import {build} from 'vite'

// The Git integration detects api/*.mjs before the build. Each wrapper imports
// the corresponding generated handler. The isolated CLI package stays standalone.
const gitBuild=process.argv.includes('--git')
const site=gitBuild?'.temu-build':'.superpowers/online/site'
if(gitBuild){
  process.env.VITE_SUPABASE_URL=process.env.SUPABASE_URL??''
  process.env.VITE_SUPABASE_KEY=process.env.SUPABASE_PUBLISHABLE_KEY??''
}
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
const config=JSON.parse(readFileSync('vercel.json','utf8'))
if(gitBuild){
  if(config.outputDirectory!==site+'/public')throw Error('Direktori build tidak sesuai.')
  for(const name of readdirSync('api')){
    if(!actions.some(action=>name===action+'.mjs'))throw Error('Endpoint tak dikenal.')
  }
  for(const action of actions){
    const {default:handler}=await import('../api/'+action+'.mjs')
    const result=await handler.fetch(new Request('https://example.org/api/'+action,{method:'POST',body:'{}'}))
    if(result.status!==(action==='issue-qr'?403:401))throw Error('Periksa akses API '+action)
  }
}else{
  const {framework,regions,rewrites,headers}=config
  writeFileSync(join(site,'vercel.json'),JSON.stringify({framework,regions,rewrites,headers},null,2))
}
