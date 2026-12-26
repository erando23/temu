import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { Page } from '../src/app/routes'
import { Directory } from '../src/features/people/Directory'

const client = createClient('http://127.0.0.1:55321', 'local', {auth: {persistSession:false}})
function context(role:string) {
  const timeZone='Asia/Jakarta'
  const account={
    id:'a',name:'Ayu',nik:'TM-1',role,outlet_id:'site',outlet:'Melati',position:'Kasir',time_zone:timeZone,
    password_changed:true,profile:{address:'Jalan',contact:'Lina',phone:'628111111111'},profile_pending:false,
    registered:true,first_device:false,pending:false,requested:false,documents:[],missing:[],
  }
  return {timeZone,session:{client,account,device:'browser',reload(){},logout(){}},preference:'',choose(){},
    snapshot:{failed:false,retry(){}}}
}
function render(role: string, path = '/', canReadRoster = false) {
  return renderToStaticMarkup(createElement(Page, {url:new URL(path,'http://localhost'),now:new Date(),
    ...context(role),hour:8,theme:'rimbun',management:createElement(Directory,{client,role,canReadRoster})}))
}

test('tautan direktori sesuai peran', () => {
  expect(render('employee')).not.toContain('/profil/tim')
  expect(render('employee','/',true)).not.toContain('/jadwal/tim')
  const home=render('captain')
  expect(home).toContain('Absen saya')
  expect(home).toContain('/profil/kehadiran')
  expect(home).toContain('/jadwal/tim')
  expect(home).not.toMatch(/Kalender mingguan|Kelola outlet|Persetujuan|\/profil\/tim/)
  for (const role of ['owner','admin']) expect(render(role)).toContain('Memuat ringkasan')
  for (const role of ['employee','captain']) expect(render(role)).not.toContain('Rekap absensi')
  expect(render('employee','/profil/rekonsiliasi')).toContain('Akses dibatasi')
  expect(render('captain','/jadwal')).toContain('/jadwal/tim')
  for (const path of ['/jadwal/jam','/jadwal/persetujuan']) {
    expect(render('captain',path)).toContain('Akses dibatasi')
    expect(render('employee',path)).toContain('Akses dibatasi')
  }
  expect(render('captain')).not.toContain('/profil/tim/baru')
  expect(render('admin')).not.toContain('/profil/tim/baru')
  expect(render('admin')).not.toContain('/profil/tim/akses')
  expect(render('owner')).not.toContain('/profil/tim/akses')
})

test('tautan langsung dibatasi untuk pemilik izin', () => {
  expect(render('admin','/profil/tim/akses')).toContain('Hak akses')
  expect(render('purchasing','/profil/tim',true)).toContain('Akses dibatasi')
  expect(render('purchasing','/profil/tim/akses')).toContain('Akses dibatasi')
  expect(render('owner','/profil/tim/akses')).toContain('Hak akses')
  expect(render('captain','/profil/tim/baru')).toContain('Akses dibatasi')
})

test('izin daftar tim hanya membuka daftar baca untuk karyawan', () => {
  expect(render('employee','/',true)).not.toContain('/profil/tim')
  expect(render('employee','/profil',true)).toContain('/profil/tim')
  expect(render('employee','/profil')).not.toContain('/profil/tim')
  expect(render('employee','/profil',true)).not.toContain('/profil/tim/baru')
  expect(render('employee','/profil/tim',true)).toContain('Memuat tim')
  expect(render('employee','/profil/tim')).toContain('Akses dibatasi')
  for (const page of ['akses','detail','baru','status','pindah','outlet']) {
    expect(render('employee','/profil/tim/'+page,true)).toContain('Akses dibatasi')
  }
})

test('Owner membuka tim tanpa instruksi absen', () => {
  const home = renderToStaticMarkup(createElement(Page, {url:new URL('http://localhost/hari-ini'),now:new Date(),
    ...context('owner'),hour:8,theme:'rimbun',owner:true,management:createElement(Directory,{client,role:'owner'})}))
  expect(home).toContain('Muat ulang beranda')
  expect(home).not.toMatch(/Captain|Belum ada jadwal|Shift hari ini/)
})
