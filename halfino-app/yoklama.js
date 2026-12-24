
// Deneme açılışları yönetici panelindeki sayılara karışmasın
{const f=window.fetch;window.fetch=(u,o)=>/halfy_stat$/.test(u)?Promise.resolve(new Response()):f(u,o)}
// Yalnızca simülatör denemesi: hataları ve telefonun verdiği olanakları yazar
addEventListener('error',e=>console.log('YOKLAMA hata '+e.message))
addEventListener('unhandledrejection',e=>console.log('YOKLAMA hata '+(e.reason?.message??e.reason)))
// Üst boşluk çentik kadar olmalı: geç mi geliyor, hiç mi gelmiyor
let bosluk=()=>parseFloat(getComputedStyle(document.querySelector('main')).paddingTop)
// Kare yalnızca ekrana çizilirken sayılır: boşluksuz kare çoksa oyuncu kaymayı görür
let kare=0,ilk=0,bak=now=>{ilk||=now;if(bosluk()>40)console.log('YOKLAMA bosluk geldi: '+kare+' kare boşluksuz, ilk kareden '+Math.round(now-ilk)+' ms sonra, ilk kare '+Math.round(ilk)+' ms, '+document.visibilityState);else{kare++;requestAnimationFrame(bak)}}
requestAnimationFrame(bak)
setTimeout(async()=>{
 let file=new File(['x'],'a.png',{type:'image/png'}),online='yok'
 try{let {error}=await (await cloud()).rpc('halfy_top',{p_secret:null});online=error?error.message:'tamam'}catch(e){online=e.message}
 console.log('YOKLAMA paylas='+!!navigator.share+' gorsel='+!!navigator.canShare?.({files:[file]})+' pano='+!!navigator.clipboard+' titresim='+navigator.vibrate(1)+' sunucu='+online)
 let had=data.max
 // Arkadaş linki: pencere açılmalı, bu telefonun arkadaş anahtarı üretilmeli. Yalnız 2. açılışta: istek kaydı yeniden yazdırır, 1. açılış kaydın silinmiş kalmasına bakar
 if(had===7){
 location.hash='#dost=0123456789ab';await new Promise(ok=>setTimeout(ok,2500))
 console.log('YOKLAMA dost='+(J.pal?.d&&J.cid&&document.querySelector('#palWait')?'tamam':'yok')+' tasma='+(document.documentElement.scrollWidth>innerWidth))
 modal.close()
 }
 data.max=data.lv=7;save();localStorage.removeItem('halfyV1') // sıradaki açılış dosyadan geri almalı
 setTimeout(()=>console.log('YOKLAMA son güvenli='+isSecureContext+' native='+!!window.native+' dil='+lang+' bolum='+had+' silindi='+(localStorage.halfyV1===undefined)+' bosluk='+(bosluk()>40?'tamam':'yok')),9000)
},4000)
