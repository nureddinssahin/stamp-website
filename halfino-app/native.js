'use strict'
// Yalnızca iPhone uygulamasına girer (hazirla.mjs ekler), web sitesi bu dosyayı yüklemez
{
 const [App,Haptics,SystemBars]=['App','Haptics','SystemBars'].map(name=>Capacitor.registerPlugin(name))
 // Kayıt ayrıca uygulamanın kendi dosyasına yazılır: iOS yer açarken web kaydını silebilir (GameView.swift geri koyar)
 window.native={save:json=>webkit.messageHandlers.save.postMessage(json),bars:dark=>SystemBars.setStyle({style:dark?'DARK':'LIGHT'})} // koyu temada saat ve pil açık renk
 navigator.vibrate=()=>{Haptics.impact({style:'LIGHT'});return true} // iPhone'da web titreşimi yok
 App.addListener('appUrlOpen',({url})=>{let {hash}=new URL(url);if(/^#(oda|kes|dost)=/.test(hash))location.hash=hash}) // oyun hashchange'i dinliyor
}
