import {test} from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,readFileSync,readdirSync} from 'node:fs'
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
 const actions=['accounts','check-in','issue-qr','p208','payroll','team-status']
 assert.deepEqual(readdirSync('.temu-build/api').sort(),actions.map(name=>name+'.mjs'))
 for(const name of actions){
   const {default:handler}=await import('../api/'+name+'.mjs')
   const response=await handler.fetch(new Request('https://example.org/api/'+name,{method:'POST',body:'{}'}))
   assert.equal(response.status,name==='issue-qr'?403:401)
 }
})

test('Vercel remembers only validated screens, rechecks rotation and supports disconnect',async t=>{
 const {default:issue}=await import('../api/issue-qr.mjs')
 const credential='a'.repeat(32)
 let valid=true
 const upstream=t.mock.method(globalThis,'fetch',async (_url,init)=>{
   assert.deepEqual(JSON.parse(init.body),{credential})
   return Response.json(valid?{qr:'sample',seconds:30}:null)
 })
 const send=(body,cookie='',site='same-origin')=>issue.fetch(new Request('https://example.org/api/issue-qr',{
   method:'POST',headers:{cookie,'Sec-Fetch-Site':site},body:JSON.stringify(body),
 }))
 const resume={mode:'resume'}
 assert.deepEqual(await (await send(resume)).json(),{connected:false})
 assert.equal((await send({mode:'remember',credential},'','cross-site')).status,403)
 assert.equal(upstream.mock.callCount(),0)
 assert.equal((await send({credential})).headers.has('set-cookie'),false)
 const paired=await send({mode:'remember',credential})
 const header=paired.headers.get('set-cookie')
 assert.match(header,/Path=\/api\/issue-qr; HttpOnly; Secure; SameSite=Strict; Max-Age=7776000/)
 assert(!(await paired.text()).includes(credential))
 const cookie=header.split(';')[0]
 assert.equal((await send(resume,cookie,'same-site')).status,403)
 assert.equal((await send(resume,cookie)).status,200)
 assert.match((await send({mode:'forget'},cookie)).headers.get('set-cookie'),/Max-Age=0/)
 valid=false
 const revoked=await send(resume,cookie)
 assert.equal(revoked.status,403)
 assert.match(revoked.headers.get('set-cookie'),/Max-Age=0/)
 assert.equal((await send({mode:'remember',credential})).headers.has('set-cookie'),false)
})
