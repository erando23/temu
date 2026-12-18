export const tabs = [
  { path: '/hari-ini', title: 'Beranda' },
  { path: '/jadwal', title: 'Jadwal' },
  { path: '/profil', title: 'Profil' },
] as const

export function employeeTabs(): string[] {
  return tabs.map(tab => tab.title)
}

export function navigate(path: string) {
  history.pushState(null, '', path)
  window.dispatchEvent(new Event('popstate'))
}
