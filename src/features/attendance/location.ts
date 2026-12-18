export type PositionSample={latitude:number,longitude:number,accuracy:number}

export function locate() {
  return new Promise<PositionSample>((resolve,reject)=>{
    if (!navigator.geolocation) return reject('location')
    navigator.geolocation.getCurrentPosition(({coords:{latitude,longitude,accuracy}})=>{
      resolve({latitude,longitude,accuracy})
    },()=>reject('location'),{enableHighAccuracy:true,maximumAge:0,timeout:12000})
  })
}
