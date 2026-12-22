
// Yalnızca simülatör denemesi: hataları ve telefonun verdiği olanakları yazar
addEventListener('error',e=>console.log('YOKLAMA hata '+e.message))
addEventListener('unhandledrejection',e=>console.log('YOKLAMA hata '+(e.reason?.message??e.reason)))
setTimeout(async()=>{
 let file=new File(['x'],'a.png',{type:'image/png'}),online='yok',top=getComputedStyle(document.querySelector('main')).paddingTop
 try{let {error}=await (await cloud()).rpc('halfy_top',{p_secret:null});online=error?error.message:'tamam'}catch(e){online=e.message}
 console.log('YOKLAMA paylas='+!!navigator.share+' gorsel='+!!navigator.canShare?.({files:[file]})+' pano='+!!navigator.clipboard+' titresim='+navigator.vibrate(1)+' sunucu='+online+' ustbosluk='+top)
 let had=data.max
 data.max=data.lv=7;save();localStorage.removeItem('halfyV1') // sıradaki açılış dosyadan geri almalı
 setTimeout(()=>console.log('YOKLAMA son güvenli='+isSecureContext+' native='+!!window.native+' dil='+lang+' bolum='+had+' silindi='+(localStorage.halfyV1===undefined)),1500)
},4000)
