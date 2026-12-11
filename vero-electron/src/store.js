import {create} from 'zustand';
import {isElectron,vero,guestNavigate,guestBack,guestForward,guestReload,guestStop,guestZoom,guestMute,guestDownload} from './engine.js';
import {analyticsEvent,appOpened,setAnalyticsOn} from './analytics.js';

export const ENGINES=[
 {id:'brave',name:'Brave Search',keyword:'b',url:'https://search.brave.com/search?q=%s'},
 {id:'google',name:'Google',keyword:'g',url:'https://www.google.com/search?q=%s'},
 {id:'ddg',name:'DuckDuckGo',keyword:'ddg',url:'https://duckduckgo.com/?q=%s'},
 {id:'bing',name:'Bing',keyword:'bing',url:'https://www.bing.com/search?q=%s'},
 {id:'startpage',name:'Startpage',keyword:'sp',url:'https://www.startpage.com/sp/search?query=%s'},
 {id:'yt',name:'YouTube',keyword:'yt',url:'https://www.youtube.com/results?search_query=%s'},
];
export const FILTER_LIST=['doubleclick.net','googlesyndication.com','google-analytics.com','googletagmanager.com','facebook.net','connect.facebook.net','scorecardresearch.com','hotjar.com','mixpanel.com','segment.io','amplitude.com','criteo.com','taboola.com','outbrain.com','amazon-adsystem.com','adsrvr.org','moatads.com','quantserve.com','fullstory.com','clarity.ms'];
export const NEWS={
 Technology:[['Chips get smaller, laptops get faster','New silicon promises big efficiency gains.','Tech Daily'],['Open-source browsers gain ground','Privacy-first browsing keeps growing.','Web Journal'],['AI assistants move into the sidebar','Browsers are becoming workspaces.','Future Net']],
 World:[['Cities invest in green transit','Electric buses roll out in more capitals.','World Wire'],['Ocean cleanup hits milestone','Crews report record plastic removal.','Planet Post']],
 Sports:[['Underdogs stun champions in final','A last-minute goal sealed it.','Sport Line'],['Record crowd at weekend match','Fans filled every stand.','Arena News']],
 Culture:[['Classic films return to cinemas','Restored prints draw new audiences.','Culture Beat'],['Street art festival opens','Murals transform the old town.','City Arts']],
};
const uid=()=>Math.random().toString(36).slice(2,10);
export const hostOf=u=>{try{return new URL(u).hostname.replace(/^www\./,'');}catch{return u;}};
export const favicon=u=>{try{const h=new URL(u).hostname;return `https://www.google.com/s2/favicons?domain=${h}&sz=64`;}catch{return '';}};
export function resolveInput(input,settings){
  const t=(input||'').trim();if(!t)return 'brave://newtab';
  if(t.startsWith('brave://')||t.startsWith('vero://'))return t.replace('vero://','brave://');
  const engines=settings.engines?.length?settings.engines:ENGINES;
  const m=t.match(/^(\S+)\s+(.+)$/);
  if(m){const e=engines.find(e=>e.keyword===m[1].toLowerCase());if(e)return e.url.replace('%s',encodeURIComponent(m[2]));}
  if(/^https?:\/\//i.test(t))return t;
  if(/^[\w-]+(\.[\w-]+)+([/?#].*)?$/.test(t)&&!t.includes(' '))return 'https://'+t;
  const def=engines.find(e=>e.id===settings.defaultEngine)||engines[0];
  return def.url.replace('%s',encodeURIComponent(t));
}
const defaultSettings={
 profileName:'Vero User',avatar:'🦁',theme:'system',accent:'#FB542B',bookmarksBar:true,bookmarksBarMode:'always',verticalTabs:false,sidebar:false,
 fontSize:16,defaultZoom:100,hoverCards:true,fullUrls:false,showHome:true,showProfile:true,
 shieldsDefault:{up:true,trackers:'standard',httpsUpgrade:true,blockScripts:false,cookies:'cross-site',fingerprinting:'standard',blockSocial:false},
 social:{facebook:true,twitter:true,linkedin:true,google:true},
 dnt:true,gpc:true,analytics:true,proxy:{enabled:false,type:'http',host:'',port:'',username:'',password:'',bypass:'localhost,127.0.0.1'},webrtc:'default',safeBrowsing:true,clearRange:'all',
 permissions:{location:'ask',camera:'ask',microphone:'ask',notifications:'ask',javascript:'allow',images:'allow',popups:'block'},
 permissionExceptions:[],
 engines:ENGINES,defaultEngine:'brave',privateEngine:'ddg',suggestions:true,
 downloadDir:'~/Downloads',askDownload:false,language:'en',spellcheck:true,accessibility:{largerText:false,reduceMotion:false,focusHighlight:true},
 aiEnabled:false,aiModel:'Vero AI (local mock)',wallet:false,rewards:false,
 newtab:{background:'rotating',solid:'#1a1b26',clock:true,clock24:false,topSites:true,stats:true,news:true,topics:['Technology','World']},
};
const seedBookmarks=[
 {id:uid(),title:'Brave',url:'https://brave.com',folder:'Favorites'},
 {id:uid(),title:'Wikipedia',url:'https://en.wikipedia.org',folder:'Favorites'},
 {id:uid(),title:'GitHub',url:'https://github.com',folder:'Work'},
 {id:uid(),title:'MDN',url:'https://developer.mozilla.org',folder:'Work'},
 {id:uid(),title:'YouTube',url:'https://youtube.com',folder:''},
];
function load(){try{return JSON.parse(localStorage.getItem('vero-shell')||'null');}catch{return null;}}
const saved=load();
const mkTab=(url='brave://newtab',extra={})=>({id:uid(),url,title:url==='brave://newtab'?'New Tab':hostOf(url),favicon:favicon(url),pinned:false,groupId:null,muted:false,audible:false,loading:false,private:false,zoom:100,loadError:null,canGoBack:false,canGoForward:false,stack:[url],index:0,...extra});

export const useStore=create((set,get)=>({
 tabs:saved?.tabs?.length?saved.tabs:[mkTab(),mkTab('https://en.wikipedia.org')],
 activeId:saved?.activeId||null,closedTabs:[],groups:saved?.groups||[{id:'g1',name:'Work',color:'#FB542B'}],
 settings:{...defaultSettings,...(saved?.settings||{}),bookmarksBarMode:saved?.settings?.bookmarksBarMode||(saved?.settings?.bookmarksBar===false?'never':'always'),shieldsDefault:{...defaultSettings.shieldsDefault,...(saved?.settings?.shieldsDefault||{})},newtab:{...defaultSettings.newtab,...(saved?.settings?.newtab||{})},proxy:{...defaultSettings.proxy,...(saved?.settings?.proxy||{})}},
 bookmarks:saved?.bookmarks||seedBookmarks,bookmarkFolders:saved?.bookmarkFolders||[],bookmarkClipboard:null,split:null,mediaByTab:{},mediaDismissed:{},update:{state:'idle',version:null,percent:0,message:''},history:saved?.history||[],downloads:saved?.downloads||[],
 readingList:saved?.readingList||[],topSites:saved?.topSites||[{title:'Brave',url:'https://brave.com'},{title:'Wikipedia',url:'https://en.wikipedia.org'},{title:'GitHub',url:'https://github.com'},{title:'YouTube',url:'https://youtube.com'}],
 shields:saved?.shields||{},blockedLog:saved?.blockedLog||[],stats:saved?.stats||{blocked:0,bandwidth:0,time:0},
 extensions:saved?.extensions||[{id:uid(),name:'Vero Ad Block (built-in)',version:'1.0',enabled:true,desc:'Real EasyList/EasyPrivacy blocking (Electron).'},{id:uid(),name:'Dark Reader (mock)',version:'4.9',enabled:false,desc:'Dark mode for every site.'},{id:uid(),name:'Password Manager (mock)',version:'2.1',enabled:true,desc:'Autofill vault.'}],
 passwords:saved?.passwords||[{id:uid(),site:'github.com',user:'vero-user',pass:'••••••••'}],
 addresses:saved?.addresses||[{id:uid(),name:'Home',line:'1 Main Street',city:'Dhaka'}],
 payments:saved?.payments||[{id:uid(),brand:'Visa',last4:'4242',exp:'12/28'}],
 aiChat:saved?.aiChat||[],readerText:null,privateMode:typeof location!=='undefined'&&new URLSearchParams(location.search).has('private'),tor:false,hovered:'',findOpen:false,devOpen:false,reader:false,
 set:(p)=>set(p),
 active:()=>{const s=get();return s.tabs.find(t=>t.id===s.activeId)||s.tabs[0];},
 addTab:(url='brave://newtab',extra={})=>{const t=mkTab(url,{private:get().privateMode,...extra});set(s=>({tabs:[...s.tabs,t],activeId:t.id}));if(!t.private)analyticsEvent('tab_open');return t;},
 closeTab:(id)=>set(s=>{const t=s.tabs.find(x=>x.id===id);let tabs=s.tabs.filter(x=>x.id!==id);
   if(!tabs.length)tabs=[mkTab()];const activeId=s.activeId===id?tabs[tabs.length-1].id:s.activeId;
   return{tabs,activeId,split:s.split&&(s.split.leftId===id||s.split.rightId===id)?null:s.split,closedTabs:t?[t,...s.closedTabs].slice(0,20):s.closedTabs};}),
 reopenClosed:()=>set(s=>{const[t,...rest]=s.closedTabs;if(!t)return{};return{tabs:[...s.tabs,t],activeId:t.id,closedTabs:rest};}),
 updateTab:(id,patch)=>set(s=>({tabs:s.tabs.map(t=>t.id===id?{...t,...patch}:t)})),
 navigate:(id,input,opts={})=>{const s=get();const url=resolveInput(input,s.settings);const tab=s.tabs.find(t=>t.id===id);if(!tab)return;
   const stack=opts.replace?tab.stack:[...tab.stack.slice(0,tab.index+1),url];
   const index=opts.replace?tab.index:stack.length-1;
   const internal=url.startsWith('brave://');
   const raw=(input||'').trim();
   if(!tab.private&&!internal&&raw&&!/^https?:\/\//i.test(raw)&&!(/^[\w-]+(\.[\w-]+)+([/?#].*)?$/.test(raw)&&!raw.includes(' ')))analyticsEvent('search');
   const title=internal?url.replace('brave://','').replace(/^./,c=>c.toUpperCase())||'New Tab':hostOf(url);
   s.updateTab(id,{url,title,favicon:favicon(url),stack,index,loading:!internal,loadError:null});s.clearTabMedia(id);
   if(!tab.private&&!internal)s.recordHistory(url,title);
   if(isElectron&&!internal)guestNavigate(id,url);
   else if(!internal)s.simulateBlocking(url);
 },
 go:(id,dir)=>{const s=get();const t=s.tabs.find(x=>x.id===id);if(!t)return;
   if(isElectron&&!t.url.startsWith('brave://')){dir<0?guestBack(id):guestForward(id);return;}
   const i=t.index+dir;
   if(i<0||i>=t.stack.length)return;const url=t.stack[i];
   s.updateTab(id,{index:i,url,title:url.startsWith('brave://')?'New Tab':hostOf(url),favicon:favicon(url),loading:!url.startsWith('brave://'),loadError:null});
   if(isElectron&&!url.startsWith('brave://'))guestNavigate(id,url);},
 reload:(id)=>{const s=get();const t=s.tabs.find(x=>x.id===id);if(!t)return;
   if(isElectron&&!t.url.startsWith('brave://')){s.updateTab(id,{loading:true,loadError:null});guestReload(id);}
   else s.navigate(id,t.url,{replace:true});},
 stop:(id)=>{if(isElectron)guestStop(id);get().updateTab(id,{loading:false});},
 setZoom:(id,zoom)=>{get().updateTab(id,{zoom});if(isElectron)guestZoom(id,zoom);},
 setMuted:(id,muted)=>{get().updateTab(id,{muted,audible:true});if(isElectron)guestMute(id,muted);},
 recordHistory:(url,title)=>set(st=>({history:[{id:uid(),url,title,at:Date.now()},
   ...st.history.filter(x=>x.url!==url)].slice(0,500)})),
 recordBlocked:(items)=>set(st=>{const mapped=items.map(x=>({id:uid(),...x}));
   const n=mapped.length;
   return{blockedLog:[...mapped,...st.blockedLog].slice(0,200),
     stats:{blocked:st.stats.blocked+n,bandwidth:st.stats.bandwidth+n*42000,time:st.stats.time+n*7}};}),
 downloadEvent:(d)=>set(st=>({downloads:st.downloads.some(x=>x.id===d.id)
   ?st.downloads.map(x=>x.id===d.id?{...x,...d}:x):[d,...st.downloads]})),
 setTabMedia:(id,list)=>set(st=>{const cur=st.mediaByTab[id]||[];
   const merged=new Map(cur.map(m=>[m.url,m]));
   (list||[]).forEach(m=>{const prev=merged.get(m.url);
     if(!prev||(m.height||0)>(prev.height||0))merged.set(m.url,{...prev,...m});});
   const next=[...merged.values()].sort((a,b)=>(b.height||0)-(a.height||0)).slice(0,12);
   if(JSON.stringify(next)===JSON.stringify(cur))return{};
   return{mediaByTab:{...st.mediaByTab,[id]:next}};}),
 clearTabMedia:(id)=>set(st=>({mediaByTab:{...st.mediaByTab,[id]:[]}})),
 dismissMedia:(id,url)=>set(st=>({mediaDismissed:{...st.mediaDismissed,[id]:url}})),
 guestNavigated:(id,url)=>{const s=get();const t=s.tabs.find(x=>x.id===id);if(!t||url.startsWith('brave://'))return;
   if(t.url!==url){const stack=[...t.stack.slice(0,t.index+1),url];
     s.updateTab(id,{url,stack,index:stack.length-1,favicon:favicon(url),loadError:null});}
   if(!t.private)s.recordHistory(url,t.title&&t.title!==hostOf(t.url)?t.title:hostOf(url));},
 simulateBlocking:(url)=>{const host=hostOf(url);const sh=get().shieldsFor(host);
   if(!sh.up)return;let seed=0;for(const c of host)seed+=c.charCodeAt(0);
   const n=3+(seed%14);const items=Array.from({length:n},(_,i)=>({id:uid(),host,domain:FILTER_LIST[(seed+i*3)%FILTER_LIST.length],type:i%5===0?'script':i%7===0?'fingerprinting':'tracker',at:Date.now()}));
   set(s=>({blockedLog:[...items,...s.blockedLog].slice(0,200),
     stats:{blocked:s.stats.blocked+n,bandwidth:s.stats.bandwidth+n*42000,time:s.stats.time+n*7}}));},
 shieldsFor:(host)=>{const s=get();return{...s.settings.shieldsDefault,...(s.shields[host]||{})};},
 setShields:(host,patch)=>set(s=>({shields:{...s.shields,[host]:{...s.shieldsFor(host),...patch}}})),
 setSettings:(patch)=>set(s=>({settings:{...s.settings,...patch}})),
 toggleBookmark:(url,title)=>set(s=>s.bookmarks.some(b=>b.url===url)
   ?{bookmarks:s.bookmarks.filter(b=>b.url!==url)}
   :{bookmarks:[...s.bookmarks,{id:uid(),url,title:title||hostOf(url),folder:''}]}),
 /* ---- bookmarks: folders / clipboard / split ---- */
 allFolders:()=>{const s=get();return[...new Set([...(s.bookmarkFolders||[]),...s.bookmarks.map(b=>b.folder).filter(Boolean)])];},
 addBookmarkFolder:(name)=>{name=(name||'').trim();if(!name)return;
   set(s=>({bookmarkFolders:[...new Set([...(s.bookmarkFolders||[]),name])]}));},
 renameBookmarkFolder:(oldName,newName)=>{newName=(newName||'').trim();if(!newName||newName===oldName)return;
   set(s=>({bookmarkFolders:[...new Set((s.bookmarkFolders||[]).map(f=>f===oldName?newName:f))],
     bookmarks:s.bookmarks.map(b=>b.folder===oldName?{...b,folder:newName}:b)}));},
 deleteBookmarkFolder:(name)=>set(s=>({bookmarkFolders:(s.bookmarkFolders||[]).filter(f=>f!==name),
   bookmarks:s.bookmarks.filter(b=>b.folder!==name)})),
 copyBookmark:(b,mode='copy')=>{try{navigator.clipboard?.writeText(b.url);}catch{}
   set(s=>({bookmarkClipboard:{kind:'items',mode,items:[{title:b.title,url:b.url}]},
     ...(mode==='cut'?{bookmarks:s.bookmarks.filter(x=>x.id!==b.id)}:{})}));},
 copyBookmarkFolder:(name,mode='copy')=>{const items=get().bookmarks.filter(b=>b.folder===name);
   try{navigator.clipboard?.writeText(items.map(b=>b.url).join('\n'));}catch{}
   set(s=>({bookmarkClipboard:{kind:'folder',mode,folderName:name,items:items.map(b=>({title:b.title,url:b.url}))},
     ...(mode==='cut'?{bookmarks:s.bookmarks.filter(b=>b.folder!==name),
       bookmarkFolders:(s.bookmarkFolders||[]).filter(f=>f!==name)}:{})}));},
 pasteBookmarks:(targetFolder='')=>{const s=get();const clip=s.bookmarkClipboard;if(!clip?.items?.length&&clip?.kind!=='folder')return;
   if(clip.kind==='folder'&&!targetFolder){
     let name=clip.folderName||'Folder';const existing=new Set(s.allFolders());
     if(existing.has(name)){let n=2;while(existing.has(name+' '+n))n++;name=name+' '+n;}
     set(st=>({bookmarkFolders:[...new Set([...(st.bookmarkFolders||[]),name])],
       bookmarks:[...st.bookmarks,...clip.items.map(b=>({id:uid(),title:b.title,url:b.url,folder:name}))],
       bookmarkClipboard:clip.mode==='cut'?null:clip}));
     return;}
   const folder=targetFolder||'';
   set(st=>({bookmarks:[...st.bookmarks,...clip.items.map(b=>({id:uid(),title:b.title,url:b.url,folder}))],
     ...(folder?{bookmarkFolders:[...new Set([...(st.bookmarkFolders||[]),folder])]}:{}),
     bookmarkClipboard:clip.mode==='cut'?null:clip}));},
 openSplit:(url)=>{const s=get();const cur=s.active();
   const t=mkTab(url,{private:s.privateMode});
   set(st=>({tabs:[...st.tabs,t],activeId:t.id,
     split:{leftId:cur&&cur.id!==t.id?cur.id:t.id,rightId:t.id}}));
   if(!t.private)analyticsEvent('tab_open');return t;},
 closeSplit:()=>set({split:null}),
 setBookmarksBarMode:(mode)=>set(s=>({settings:{...s.settings,bookmarksBarMode:mode,bookmarksBar:mode!=='never'}})),
 startDownload:(name='vero-download.zip',size=24000000)=>{if(isElectron){const t=get().active();guestDownload(t.id,t.url);return;}const d={id:uid(),name,size,got:0,status:'downloading',at:Date.now()};
   set(s=>({downloads:[d,...s.downloads]}));
   const iv=setInterval(()=>{const cur=get().downloads.find(x=>x.id===d.id);
     if(!cur||cur.status!=='downloading'){clearInterval(iv);return;}
     const got=Math.min(size,cur.got+size/14);
     set(s=>({downloads:s.downloads.map(x=>x.id===d.id?{...x,got,status:got>=size?'complete':'downloading'}:x)}));
     if(got>=size)clearInterval(iv);},350);},
}));
const persistShape=s=>({tabs:s.tabs.filter(t=>!t.private).map(t=>({...t,loading:false,loadError:null})),
 activeId:s.activeId,groups:s.groups,settings:s.settings,bookmarks:s.bookmarks,bookmarkFolders:s.bookmarkFolders||[],history:s.history,
 downloads:s.downloads.filter(d=>!d.private),readingList:s.readingList,topSites:s.topSites,shields:s.shields,
 blockedLog:s.blockedLog.slice(0,60),stats:s.stats,extensions:s.extensions,passwords:s.passwords,
 addresses:s.addresses,payments:s.payments,aiChat:s.aiChat});
let saveT=null;
useStore.subscribe(s=>{clearTimeout(saveT);saveT=setTimeout(()=>{
  const data=persistShape(s);
  if(isElectron)vero.saveState(data);
  else try{localStorage.setItem('vero-shell',JSON.stringify(data));}catch{}
},300);});
export async function initStore(){
  if(isElectron){
    let disk=await vero.loadState().catch(()=>null);
    if(!disk&&saved)disk=saved; // migrate localStorage shape from web shell
    if(disk){
      const priv=useStore.getState().privateMode;
      useStore.setState({
        tabs:priv?[mkTab('brave://newtab',{private:true})]:(disk.tabs?.length?disk.tabs:[mkTab()]),
        activeId:priv?null:(disk.activeId||null),groups:disk.groups||useStore.getState().groups,
        settings:{...defaultSettings,...(disk.settings||{}),bookmarksBarMode:disk.settings?.bookmarksBarMode||(disk.settings?.bookmarksBar===false?'never':'always'),
          shieldsDefault:{...defaultSettings.shieldsDefault,...(disk.settings?.shieldsDefault||{})},
          newtab:{...defaultSettings.newtab,...(disk.settings?.newtab||{})},proxy:{...defaultSettings.proxy,...(disk.settings?.proxy||{})}},
        bookmarks:disk.bookmarks||seedBookmarks,bookmarkFolders:disk.bookmarkFolders||[],history:disk.history||[],
        downloads:(disk.downloads||[]).map(d=>d.status==='downloading'?{...d,status:'interrupted'}:d),
        readingList:disk.readingList||[],topSites:disk.topSites||useStore.getState().topSites,
        shields:disk.shields||{},blockedLog:disk.blockedLog||[],
        stats:disk.stats||useStore.getState().stats,extensions:disk.extensions||useStore.getState().extensions,
        passwords:disk.passwords||[],addresses:disk.addresses||[],payments:disk.payments||[],aiChat:disk.aiChat||[]});
      const st=useStore.getState();
      if(!st.tabs.some(t=>t.id===st.activeId))useStore.setState({activeId:st.tabs[0].id});
    }
  }
  setAnalyticsOn(useStore.getState().settings.analytics!==false);
  appOpened(useStore.getState().privateMode);
  if(typeof window!=='undefined')window.__veroStore=useStore;
}
if(!useStore.getState().activeId)useStore.setState({activeId:useStore.getState().tabs[0].id});
export {uid,mkTab};
