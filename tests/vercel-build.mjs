import {test} from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'

test('Git build serves the PWA, deep links and protected Vercel functions',async()=>{
 const config=JSON.parse(readFileSync('vercel.json','utf8'))
 assert.equal(config.buildCommand,'node scripts/stage-online.mjs --git')
 const env={...process.env,SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',
   SUPABASE_PUBLISHABLE_KEY:'sb_publishable_example',SUPABASE_SERVICE_ROLE_KEY:'service-only-canary'}
 execFileSync(process.execPath,['scripts/stage-online.mjs','--git'],{env,stdio:'inherit'})
 const html=readFileSync(join(config.outputDirectory,'index.html'),'utf8')
 const asset=html.match(/src="(\/assets\/index-[^"]+\.js)"/)[1]
 const js=readFileSync(join(config.outputDirectory,asset),'utf8')
 assert(js.includes(env.SUPABASE_URL)&&js.includes(env.SUPABASE_PUBLISHABLE_KEY))
 assert(js.includes('/api/')&&!js.includes('service-only-canary')&&!js.includes('127.0.0.1:55321'))
 for(const path of ['masuk','hari-ini','aktivasi','pemulihan','jadwal','profil','layar-qr']){
   assert(config.rewrites.some(r=>r.source==='/'+path+'/:rest*'&&r.destination==='/index.html'))
 }
 assert(existsSync(join(config.outputDirectory,'sw.js')))
 for(const name of ['check-in','issue-qr','team-status','accounts']){
   const {default:handler}=await import('../api/'+name+'.mjs')
   const response=await handler.fetch(new Request('https://example.org/api/'+name,{method:'POST',body:'{}'}))
   assert.equal(response.status,name==='issue-qr'?403:401)
 }
})
