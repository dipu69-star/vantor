// Anonymous usage analytics + optional Firebase sign-in (same as Android).
// Events -> Firestore veroEvents (project kairox-782bb): app_open,
// install_first, search, tab_open, login. Payload: type, anonymous
// device id, platform "windows", version, timestamp, uid after sign-in.
// Never URLs, titles or personal data. Toggle in Settings > Privacy.
const PROJECT='kairox-782bb';
const API_KEY='AIzaSyCQAwJQsERspchPavEyBE8CG9ASHF-cdcs';
export const VERSION='1.0.2';
export function deviceId(){try{let id=localStorage.getItem('vero-device-id');
  if(!id){id=(crypto.randomUUID?crypto.randomUUID():'dev-'+Math.random().toString(36).slice(2)+Date.now().toString(36));
    localStorage.setItem('vero-device-id',id);}return id;}catch{return 'unknown-device';}}
export function analyticsOn(){try{return localStorage.getItem('vero-analytics')!=='off';}catch{return true;}}
export function setAnalyticsOn(v){try{localStorage.setItem('vero-analytics',v?'on':'off');}catch{}}
export function signedInEmail(){try{return localStorage.getItem('vero-user-email')||'';}catch{return '';}}
export function analyticsEvent(type){
  if(!analyticsOn())return;
  try{
    const fields={type:{stringValue:type},deviceId:{stringValue:deviceId()},
      platform:{stringValue:'windows'},version:{stringValue:VERSION},
      ts:{timestampValue:new Date().toISOString()}};
    const uid=localStorage.getItem('vero-user-uid');
    if(uid)fields.uid={stringValue:uid};
    fetch('https://firestore.googleapis.com/v1/projects/'+PROJECT+
      '/databases/(default)/documents/veroEvents?key='+API_KEY,
      {method:'POST',headers:{'Content-Type':'application/json'},
       body:JSON.stringify({fields})}).catch(()=>{});
  }catch{}
}
export function appOpened(privateMode){
  if(privateMode)return;
  try{if(!localStorage.getItem('vero-installed')){
    localStorage.setItem('vero-installed','1');analyticsEvent('install_first');}}catch{}
  analyticsEvent('app_open');
}
export async function signIn(email,password){
  const r=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key='+API_KEY,
    {method:'POST',headers:{'Content-Type':'application/json'},
     body:JSON.stringify({email,password,returnSecureToken:true})});
  const o=await r.json().catch(()=>({}));
  if(!r.ok||!o.localId)throw new Error(o?.error?.message||'Sign-in failed');
  try{localStorage.setItem('vero-user-uid',o.localId);
      localStorage.setItem('vero-user-email',email);}catch{}
  analyticsEvent('login');
  return o.localId;
}
export function signOut(){try{localStorage.removeItem('vero-user-uid');
  localStorage.removeItem('vero-user-email');}catch{}}
