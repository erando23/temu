export function landing(active:boolean, complete:boolean, registered:boolean): '/masuk'|'/aktivasi'|'/hari-ini' {
  if (!active) return '/masuk'
  return complete && registered ? '/hari-ini' : '/aktivasi'
}
