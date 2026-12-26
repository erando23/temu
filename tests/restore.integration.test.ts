import {expect,it} from 'vitest'
import {compareRestore} from '../scripts/check-restore'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
const original={objects:{'slips/Rani.pdf':'a'},versions:2,debt:'250000',cash:'2500000',tables:{employees:'a'}}
it('menemukan berkas hilang, perubahan jurnal dan saldo',()=>{
  expect(compareRestore(original,structuredClone(original))).toEqual([])
  expect(compareRestore(original,{...original,objects:{},debt:'0',cash:'0',versions:1,tables:{employees:'b'}}))
    .toEqual(['cash','debt','employees','slips/Rani.pdf','versions'])
})
it('service worker tidak menyimpan kueri, objek privat atau permintaan dengan otorisasi',()=>{
  const handlers:Record<string,(e:unknown)=>void>={}
  vm.runInNewContext(readFileSync('public/sw.js','utf8'),{URL,self:{location:{origin:'http://localhost'},addEventListener:(name:string,fn:(e:unknown)=>void)=>handlers[name]=fn}})
  for(const path of ['/rest/v1/rpc/period_report','/storage/v1/object/dokumen/a','/profil/kas','/temu.svg']){
    handlers.fetch({request:{url:'http://localhost'+path,method:'GET',headers:new Headers(path==='/temu.svg'?{authorization:'test'}:{})},
      respondWith(){throw Error('private cache')}})
  }
})
