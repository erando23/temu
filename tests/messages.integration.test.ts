import {expect,it,vi} from 'vitest'
import {dispatch} from '../src/features/messages/dispatch'
const n={id:'schedule:a:2',kind:'schedule',at:'',read:null,title:'',body:'',link:null}
it('versi lama dan yang sudah dibaca tidak dikirim',async()=>{
  const send=vi.fn()
  for(const current of [[],[{...n,id:'schedule:a:3'}],[{...n,read:'now'}]])
    expect(await dispatch(n,current,new Map(),send)).toBe('skipped')
  expect(send).not.toHaveBeenCalled()
})
it('gagal maksimal tiga kali, sukses sekali termasuk serentak',async()=>{
  const send=vi.fn().mockRejectedValue(Error())
  const m=new Map()
  for(let i=0;i<6;i++)await dispatch(n,[n],m,send)
  expect(send).toHaveBeenCalledTimes(3)
  m.clear();send.mockResolvedValue(undefined)
  await Promise.all([dispatch(n,[n],m,send),dispatch(n,[n],m,send)])
  expect(send).toHaveBeenCalledTimes(4)
})
