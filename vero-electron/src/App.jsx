import React,{useEffect,useMemo,useRef,useState} from 'react';
import QRCode from 'qrcode';
import {ArrowLeft,ArrowRight,RotateCw,X,Plus,Home,Lock,Shield,ShieldOff,Star,Menu,Search,Bookmark,History,Download,Settings,User,Volume2,VolumeX,Pin,Copy,Printer,Maximize,Code,BookOpen,Trash2,Folder,ChevronRight,ChevronDown,Globe,Clock,Trash,ExternalLink,RefreshCw,Info,List,PanelLeft,Sparkles,Wallet,Gift,KeyRound,CreditCard,MapPin,Globe2,Accessibility,RotateCcw,DownloadCloud,Upload,Check,Eye,EyeOff} from 'lucide-react';
import {useStore,hostOf,favicon,ENGINES,NEWS,uid} from './store.js';
import {isElectron,vero,registerGuest,guest,guestFind,guestStopFind,guestPrint,guestDevTools,guestReaderText,guestZoom,guestDownload,guestMediaScan,tabIdForWc,isDownloadableMedia,mediaQualityLabel} from './engine.js';
import {VERO_LOGO} from './logo.js';
import {analyticsEvent,setAnalyticsOn,signIn,signOut,signedInEmail} from './analytics.js';
import {Minus,Square} from 'lucide-react';

const ACCENT='#FB542B';
export function Modal({title,children,onClose}){return(<div className="fixed inset-0 z-[90] bg-black/45 flex items-center justify-center p-4" role="dialog" aria-label={title} onClick={onClose}>
 <div className="card bg-white dark:bg-[#24262e] text-zinc-900 dark:text-zinc-100 w-full max-w-md max-h-[86vh] overflow-auto p-5 fadein" onClick={e=>e.stopPropagation()}>
 <div className="flex items-center justify-between mb-3"><h2 className="font-bold">{title}</h2><button className="iconbtn" aria-label="Close" onClick={onClose}><X size={17}/></button></div>{children}</div></div>);}
export function ContextMenu({x,y,items,onClose}){const[sub,setSub]=useState(-1);
 useEffect(()=>{const f=()=>onClose();window.addEventListener('click',f);return()=>window.removeEventListener('click',f);},[]);
 const left=Math.min(x,innerWidth-240),flip=left>innerWidth-480;
 return(<div className="fixed z-[95] card bg-[#1f2026] text-zinc-100 p-1.5 min-w-60 shadow-2xl fadein" style={{left,top:Math.max(4,Math.min(y,innerHeight-items.length*34-16))}} role="menu" onClick={e=>e.stopPropagation()}>
 {items.map((it,i)=>it==='-'?<div key={i} className="h-px bg-white/12 my-1.5"/>:
  <div key={i} className="relative" onMouseEnter={()=>setSub(it.submenu?i:-1)}>
  <button className="menuitem !text-zinc-100 hover:!bg-white/10 disabled:opacity-35" disabled={it.disabled}
    onClick={()=>{if(it.submenu)return;it.fn?.();onClose();}}>{it.icon}<span className="flex-1 text-left">{it.label}</span>
    {it.hint&&<span className="text-xs opacity-50">{it.hint}</span>}
    {it.submenu&&<ChevronRight size={14} className="opacity-60"/>}</button>
  {it.submenu&&sub===i&&<div className={`absolute top-0 z-[96] card bg-[#1f2026] text-zinc-100 p-1.5 min-w-52 shadow-2xl ${flip?'right-full mr-1':'left-full ml-1'}`} role="menu">
    {it.submenu.map((si,j)=>si==='-'?<div key={j} className="h-px bg-white/12 my-1.5"/>:
     <button key={j} className="menuitem !text-zinc-100 hover:!bg-white/10 disabled:opacity-35" disabled={si.disabled}
       onClick={()=>{si.fn?.();onClose();}}>{si.icon}<span className="flex-1 text-left">{si.label}</span>
       {si.hint&&<span className="text-xs opacity-70">{si.hint}</span>}</button>)}
   </div>}
  </div>)}</div>);}
const Toggle=({v,onChange,label})=>(<button role="switch" aria-checked={v} aria-label={label} onClick={()=>onChange(!v)}
 className={`w-11 h-6 rounded-full flex-none transition ${v?'bg-[#FB542B]':'bg-zinc-400/50'}`}><span className={`block w-5 h-5 bg-white rounded-full shadow transition ${v?'translate-x-[22px]':'translate-x-0.5'}`}/></button>);
const Row=({title,sub,children})=>(<div className="flex items-center gap-3 py-3 border-b border-zinc-500/10"><div className="flex-1 min-w-0"><div className="text-sm font-medium">{title}</div>{sub&&<div className="text-xs opacity-60">{sub}</div>}</div>{children}</div>);
const Sel=({v,onChange,opts})=>(<select className="input !w-auto" value={v} onChange={e=>onChange(e.target.value)}>{opts.map(o=><option key={o[0]} value={o[0]}>{o[1]}</option>)}</select>);

/* ---------------- Tab strip ---------------- */
export function TabStrip({onMenu}){
 const s=useStore();const[ctx,setCtx]=useState(null);const dragId=useRef(null);
 const vertical=s.settings.verticalTabs;
 const tabMenu=(e,t)=>{e.preventDefault();setCtx({x:e.clientX,y:e.clientY,tab:t});};
 const items=t=>[
  {label:'New tab',icon:<Plus size={15}/>,fn:()=>s.addTab()},
  {label:'Duplicate tab',icon:<Copy size={15}/>,fn:()=>s.addTab(t.url)},
  {label:t.pinned?'Unpin tab':'Pin tab',icon:<Pin size={15}/>,fn:()=>s.updateTab(t.id,{pinned:!t.pinned})},
  {label:t.muted?'Unmute tab':'Mute tab',icon:t.muted?<Volume2 size={15}/>:<VolumeX size={15}/>,fn:()=>s.setMuted(t.id,!t.muted)},
  ...s.groups.map(g=>({label:`Add to group “${g.name}”`,icon:<span className="w-3 h-3 rounded-full" style={{background:g.color}}/>,fn:()=>s.updateTab(t.id,{groupId:g.id})})),
  {label:'New group from tab',icon:<Folder size={15}/>,fn:()=>{const name=prompt('Group name','Group');if(name){const g={id:uid(),name,color:['#FB542B','#3b82f6','#22c55e','#a855f7'][s.groups.length%4]};s.set({groups:[...s.groups,g]});s.updateTab(t.id,{groupId:g.id});}}},
  '-',
  {label:'Close tab',icon:<X size={15}/>,hint:'Ctrl+W',fn:()=>s.closeTab(t.id)},
  {label:'Close other tabs',fn:()=>s.set({tabs:s.tabs.filter(x=>x.id===t.id||x.pinned),activeId:t.id})},
  {label:'Close tabs to the right',fn:()=>{const i=s.tabs.findIndex(x=>x.id===t.id);s.set({tabs:s.tabs.filter((x,j)=>j<=i||x.pinned)});}},
  {label:'Reopen closed tab',hint:'Ctrl+Shift+T',disabled:!s.closedTabs.length,fn:()=>s.reopenClosed()},
 ];
 const ordered=[...s.tabs.filter(t=>t.pinned),...s.tabs.filter(t=>!t.pinned)];
 return(<div className={vertical?'flex flex-col gap-1 p-2 w-56 flex-none overflow-y-auto':'flex items-end gap-1 px-2 pt-2 overflow-x-auto flex-none'}
   role="tablist" aria-label="Tabs">
  {ordered.map(t=>{const g=s.groups.find(g=>g.id===t.groupId);const active=t.id===s.activeId;
   return(<div key={t.id} role="tab" aria-selected={active} tabIndex={0} draggable
    onDragStart={()=>dragId.current=t.id}
    onDragOver={e=>e.preventDefault()}
    onDrop={()=>{const from=s.tabs.findIndex(x=>x.id===dragId.current),to=s.tabs.findIndex(x=>x.id===t.id);
      if(from<0||from===to)return;const tabs=[...s.tabs];const[m]=tabs.splice(from,1);tabs.splice(to,0,m);s.set({tabs});}}
    onClick={()=>s.set({activeId:t.id})}
    onMouseDown={e=>{if(e.button===1){e.preventDefault();s.closeTab(t.id);}}}
    onContextMenu={e=>tabMenu(e,t)}
    title={s.settings.hoverCards?t.title+'\n'+t.url:t.title}
    className={`group flex items-center gap-2 cursor-pointer select-none ${vertical?'rounded-[10px] px-2.5 py-2':'rounded-t-[10px] px-3 py-2 min-w-0'} ${t.pinned&&!vertical?'w-11 justify-center':vertical?'w-full':'w-48'} ${active?'bg-white dark:bg-[#2b2d36] shadow':'bg-zinc-500/10 hover:bg-zinc-500/20'}`}
    style={g?{boxShadow:`inset 0 -3px 0 ${g.color}`}:{}}>
    {t.loading?<RotateCw size={14} className="spin flex-none text-[#FB542B]"/>:
     t.url.startsWith('brave://')?<Globe size={14} className="flex-none opacity-70"/>:
     <img src={t.favicon||favicon(t.url)} alt="" className="w-4 h-4 flex-none" onError={e=>e.target.style.display='none'}/>}
    {(!t.pinned||vertical)&&<span className="flex-1 truncate text-[13px]">{t.title}</span>}
    {g&&(!t.pinned||vertical)&&<span className="text-[10px] px-1.5 py-0.5 rounded-full text-white flex-none" style={{background:g.color}}>{g.name}</span>}
    {t.audible&&<button aria-label={t.muted?'Unmute':'Mute'} className="flex-none opacity-70 hover:opacity-100"
      onClick={e=>{e.stopPropagation();s.setMuted(t.id,!t.muted);}}>{t.muted?<VolumeX size={13}/>:<Volume2 size={13}/>}</button>}
    {(!t.pinned||vertical)&&<button aria-label="Close tab" className="flex-none rounded-md p-0.5 opacity-0 group-hover:opacity-80 hover:bg-zinc-500/25"
      onClick={e=>{e.stopPropagation();s.closeTab(t.id);}}><X size={13}/></button>}
   </div>);})}
  <button className="iconbtn mb-0.5" aria-label="New tab" title="New tab (Ctrl+T)" onClick={()=>s.addTab()}><Plus size={17}/></button>
  {ctx&&<ContextMenu x={ctx.x} y={ctx.y} items={items(ctx.tab)} onClose={()=>setCtx(null)}/>}
 </div>);
}

/* ---------------- Omnibox ---------------- */
export function Omnibox(){
 const s=useStore();const tab=s.active();const[focus,setFocus]=useState(false);const[val,setVal]=useState('');const[sel,setSel]=useState(0);const[qr,setQr]=useState('');
 useEffect(()=>{if(!focus)setVal('');},[tab?.id,focus]);
 if(!tab)return null;
 const internal=tab.url.startsWith('brave://');const secure=tab.url.startsWith('https://');
 const display=focus?val:(s.settings.fullUrls||internal?tab.url:hostOf(tab.url));
 const q=val.trim().toLowerCase();
 const suggestions=!focus||!q?[]:[
  ...s.tabs.filter(t=>t.id!==tab.id&&(t.title+' '+t.url).toLowerCase().includes(q)).map(t=>({kind:'tab',label:t.title,sub:'Switch to tab · '+t.url,fn:()=>s.set({activeId:t.id})})),
  ...s.bookmarks.filter(b=>(b.title+' '+b.url).toLowerCase().includes(q)).map(b=>({kind:'bookmark',label:b.title,sub:b.url,fn:()=>s.navigate(tab.id,b.url)})),
  ...s.history.filter(h=>(h.title+' '+h.url).toLowerCase().includes(q)).slice(0,4).map(h=>({kind:'history',label:h.title,sub:h.url,fn:()=>s.navigate(tab.id,h.url)})),
  ...(s.settings.suggestions?['official site','login','download','news','tutorial'].map(x=>({kind:'search',label:`${val} ${x}`,sub:'Search suggestion',fn:()=>s.navigate(tab.id,`${val} ${x}`)})):[]),
 ].slice(0,8);
 const submit=()=>{if(suggestions[sel])suggestions[sel].fn();else s.navigate(tab.id,val);setFocus(false);};
 return(<div className="relative flex-1 min-w-0">
  <div className={`flex items-center gap-2 rounded-full px-3.5 h-10 bg-zinc-500/12 dark:bg-white/8 border ${focus?'border-[#FB542B]':'border-transparent'}`}>
   {internal?<Info size={15} className="opacity-60 flex-none"/>:secure?<Lock size={14} className="text-emerald-500 flex-none"/>:<ShieldOff size={15} className="text-amber-500 flex-none"/>}
   <input id="omnibox" aria-label="Address and search bar" className="flex-1 bg-transparent outline-none text-sm min-w-0"
    value={display} placeholder="Search or type a URL"
    onFocus={e=>{setFocus(true);setVal(tab.url==='brave://newtab'?'':tab.url);setSel(0);requestAnimationFrame(()=>e.target.select());}}
    onBlur={()=>setTimeout(()=>setFocus(false),150)}
    onChange={e=>{setVal(e.target.value);setSel(0);}}
    onKeyDown={e=>{if(e.key==='Enter')submit();else if(e.key==='Escape'){setFocus(false);e.target.blur();}
      else if(e.key==='ArrowDown'){e.preventDefault();setSel(Math.min(sel+1,suggestions.length-1));}
      else if(e.key==='ArrowUp'){e.preventDefault();setSel(Math.max(sel-1,0));}}}/>
   {!internal&&<><button className="opacity-60 hover:opacity-100 flex-none" aria-label="Copy link" title="Copy link"
     onClick={()=>navigator.clipboard?.writeText(tab.url)}><Copy size={14}/></button>
   <button className="text-xs font-semibold opacity-60 hover:opacity-100 flex-none" aria-label="QR code share" title="QR code"
     onClick={async()=>setQr(await QRCode.toDataURL(tab.url,{width:220}))}>QR</button></>}
  </div>
  {focus&&suggestions.length>0&&<div className="absolute left-0 right-0 top-11 z-50 card bg-white dark:bg-[#2a2c35] p-1.5 fadein" role="listbox">
   {suggestions.map((it,i)=><button key={i} role="option" aria-selected={i===sel} onMouseDown={e=>{e.preventDefault();it.fn();setFocus(false);}}
     className={`menuitem ${i===sel?'bg-zinc-500/15':''}`}>
     {it.kind==='tab'?<List size={14}/>:it.kind==='bookmark'?<Star size={14}/>:it.kind==='history'?<History size={14}/>:<Search size={14}/>}
     <span className="truncate">{it.label}</span><span className="ml-auto text-xs opacity-50 truncate max-w-[45%]">{it.sub}</span></button>)}
  </div>}
  {qr&&<Modal title="Share with QR code" onClose={()=>setQr('')}><div className="text-center">
   <img src={qr} alt="QR code for current page" className="mx-auto rounded-xl bg-white p-2"/>
   <p className="text-xs opacity-60 mt-3 break-all">{tab.url}</p>
   <button className="btn bg-[#FB542B] text-white mt-3" onClick={()=>navigator.clipboard?.writeText(tab.url)}>Copy link</button></div></Modal>}
 </div>);
}

/* ---------------- Shields ---------------- */
export function ShieldsPanel({onClose}){
 const s=useStore();const tab=s.active();const host=hostOf(tab.url);const sh=s.shieldsFor(host);
 const log=s.blockedLog.filter(x=>x.host===host);
 const counts={tracker:log.filter(x=>x.type==='tracker').length,script:log.filter(x=>x.type==='script').length,
  fingerprinting:log.filter(x=>x.type==='fingerprinting').length,cookies:sh.cookies==='allow'?0:log.length};
 const set=p=>s.setShields(host,p);
 return(<div className="absolute right-3 top-14 z-[70] w-[340px] max-w-[92vw] card bg-white dark:bg-[#262832] p-4 fadein max-h-[82vh] overflow-auto" role="dialog" aria-label="Shields">
  <div className="flex items-center gap-2"><Shield size={20} className="text-[#FB542B]"/>
   <div className="flex-1 min-w-0"><div className="font-bold truncate">{host}</div><div className="text-xs opacity-60">Shields {sh.up?'up':'down'} for this site</div></div>
   <Toggle v={sh.up} onChange={v=>set({up:v})} label="Shields up"/><button className="iconbtn" aria-label="Close shields" onClick={onClose}><X size={16}/></button></div>
  <div className="grid grid-cols-4 gap-2 my-4 text-center">
   {[['Trackers & ads',counts.tracker],['Scripts',counts.script],['Fingerprinting',counts.fingerprinting],['Cookies',counts.cookies]].map(([l,n])=>
    <div key={l} className="rounded-[10px] bg-zinc-500/10 py-2.5"><div className="font-extrabold text-lg">{sh.up?n:0}</div><div className="text-[10px] opacity-60 leading-tight px-1">{l}</div></div>)}
  </div>
  <div className="text-xs font-bold tracking-wide opacity-50 mt-2">ADVANCED CONTROLS</div>
  <Row title="Trackers & ads"><Sel v={sh.trackers} onChange={v=>set({trackers:v})} opts={[['standard','Standard'],['aggressive','Aggressive'],['allow','Allow']]}/></Row>
  <Row title="Upgrade connections to HTTPS"><Toggle v={sh.httpsUpgrade} onChange={v=>set({httpsUpgrade:v})} label="HTTPS upgrade"/></Row>
  <Row title="Block scripts"><Toggle v={sh.blockScripts} onChange={v=>set({blockScripts:v})} label="Block scripts"/></Row>
  <Row title="Cookies"><Sel v={sh.cookies} onChange={v=>set({cookies:v})} opts={[['cross-site','Block cross-site'],['all','Block all'],['allow','Allow all']]}/></Row>
  <Row title="Fingerprinting"><Sel v={sh.fingerprinting} onChange={v=>set({fingerprinting:v})} opts={[['standard','Standard'],['strict','Strict'],['allow','Allow']]}/></Row>
  <Row title="Block social login buttons"><Toggle v={sh.blockSocial} onChange={v=>set({blockSocial:v})} label="Block social"/></Row>
  <div className="text-xs font-bold tracking-wide opacity-50 mt-4 mb-1">BLOCKED ON THIS SITE</div>
  {log.length?log.slice(0,12).map(x=><div key={x.id} className="flex gap-2 text-xs py-1.5 border-b border-zinc-500/10">
    <Shield size={13} className="text-[#FB542B] flex-none mt-0.5"/><span className="flex-1 truncate">{x.domain}</span><span className="opacity-50">{x.type}</span></div>)
   :<p className="text-xs opacity-60 py-2">Nothing blocked yet on this site.</p>}
  <button className="btn w-full mt-3 bg-zinc-500/12" onClick={()=>{s.reload(tab.id);onClose();}}>Reload page</button>
 </div>);
}

/* ---------------- Toolbar ---------------- */
export function Toolbar({onMenu}){
 const s=useStore();const tab=s.active();const[shields,setShields]=useState(false);
 if(!tab)return null;
 const host=hostOf(tab.url);const blocked=s.blockedLog.filter(x=>x.host===host).length;
 const bookmarked=s.bookmarks.some(b=>b.url===tab.url);
 return(<div className="relative flex items-center gap-1 px-2 py-1.5 flex-none">
  <button className="iconbtn" aria-label="Back" disabled={isElectron?!tab.canGoBack&&tab.index<=0:tab.index<=0} onClick={()=>s.go(tab.id,-1)}><ArrowLeft size={17}/></button>
  <button className="iconbtn" aria-label="Forward" disabled={isElectron?!tab.canGoForward&&tab.index>=tab.stack.length-1:tab.index>=tab.stack.length-1} onClick={()=>s.go(tab.id,1)}><ArrowRight size={17}/></button>
  <button className="iconbtn" aria-label={tab.loading?'Stop':'Reload'} onClick={()=>tab.loading?s.stop(tab.id):s.reload(tab.id)}>
   {tab.loading?<X size={16}/>:<RotateCw size={15}/>}</button>
  {s.settings.showHome&&<button className="iconbtn" aria-label="Home" onClick={()=>s.navigate(tab.id,'brave://newtab')}><Home size={16}/></button>}
  <Omnibox/>
  <button className="iconbtn relative" aria-label="Shields" title="Shields" onClick={()=>setShields(!shields)}>
   <Shield size={17} className="text-[#FB542B]"/>
   {blocked>0&&<span className="absolute -top-0.5 -right-0.5 bg-[#FB542B] text-white text-[9px] font-bold rounded-full px-1">{blocked}</span>}</button>
  <button className="iconbtn" aria-label="Bookmark this page" title="Bookmark (Ctrl+D)" onClick={()=>s.toggleBookmark(tab.url,tab.title)}>
   <Star size={16} className={bookmarked?'fill-[#FB542B] text-[#FB542B]':''}/></button>
  {s.settings.showProfile&&<button className="iconbtn text-base" aria-label="Profile" title={s.settings.profileName}
   onClick={()=>s.navigate(tab.id,'brave://settings')}>{s.settings.avatar}</button>}
  <button className="iconbtn" aria-label="Menu" onClick={onMenu}><Menu size={18}/></button>
  {shields&&<ShieldsPanel onClose={()=>setShields(false)}/>}
 </div>);
}
/* ---- bookmark context menus (Brave-style, see Md's screenshots) ---- */
const barModeSubmenu=s=>({label:'Show bookmark bar',submenu:[
 ['always','Always'],['newtab','Only on new tab'],['never','Never']].map(([mode,label])=>(
  {label,hint:s.settings.bookmarksBarMode===mode?'✓':'',fn:()=>s.setBookmarksBarMode(mode)}))});
const addPage=(s,folder)=>{const title=prompt('Name');if(!title)return;
 const url=prompt('URL','https://');if(!url)return;
 s.set({bookmarks:[...s.bookmarks,{id:uid(),title,url,folder:folder||''}]});
 if(folder)s.addBookmarkFolder(folder);};
const addFolder=s=>{const name=prompt('Folder name');if(name)s.addBookmarkFolder(name);};
const openInWindow=(urls,priv)=>{if(isElectron)vero.newWindow(priv,urls);
 else urls.forEach(u=>window.open(u,'_blank'));};
export function bookmarkMenuItems(s,b){
 const clip=s.bookmarkClipboard;
 return [
  {label:'Open in new tab',fn:()=>s.addTab(b.url)},
  {label:'Open in new window',fn:()=>openInWindow([b.url],false)},
  {label:'Open in split view',fn:()=>s.openSplit(b.url)},
  {label:'Open in Private window',fn:()=>{if(isElectron)openInWindow([b.url],true);
     else s.addTab(b.url,{private:true});}},
  '-',
  {label:'Edit…',fn:()=>{const title=prompt('Name',b.title);if(title===null)return;
     const url=prompt('URL',b.url);if(!url)return;const folder=prompt('Folder',b.folder||'')||'';
     s.set({bookmarks:s.bookmarks.map(x=>x.id===b.id?{...x,title,url,folder}:x)});
     if(folder)s.addBookmarkFolder(folder);}},
  '-',
  {label:'Cut',fn:()=>s.copyBookmark(b,'cut')},
  {label:'Copy',fn:()=>s.copyBookmark(b,'copy')},
  {label:'Paste',disabled:!clip,fn:()=>s.pasteBookmarks(b.folder||'')},
  '-',
  {label:'Delete',fn:()=>s.set({bookmarks:s.bookmarks.filter(x=>x.id!==b.id)})},
  '-',
  {label:'Add page…',fn:()=>addPage(s,b.folder||'')},
  {label:'Add folder…',fn:()=>addFolder(s)},
  '-',
  {label:'Open bookmarks manager',fn:()=>s.navigate(s.active().id,'brave://bookmarks')},
  barModeSubmenu(s),
 ];}
export function folderMenuItems(s,name){
 const items=s.bookmarks.filter(b=>b.folder===name);const n=items.length;
 const clip=s.bookmarkClipboard;
 const openAll=priv=>{if(!n)return;
   if(priv&&!isElectron){items.forEach(b=>s.addTab(b.url,{private:true}));return;}
   items.forEach(b=>s.addTab(b.url));};
 return [
  {label:`Open all (${n})`,disabled:!n,fn:()=>openAll(false)},
  {label:`Open all (${n}) in new window`,disabled:!n,fn:()=>openInWindow(items.map(b=>b.url),false)},
  {label:`Open all (${n}) in Private window`,disabled:!n,fn:()=>isElectron?openInWindow(items.map(b=>b.url),true):openAll(true)},
  {label:`Open all (${n}) in new tab group`,disabled:!n,fn:()=>{
     const g={id:uid(),name,color:['#FB542B','#3b82f6','#22c55e','#a855f7'][s.groups.length%4]};
     s.set({groups:[...s.groups,g]});
     items.forEach(b=>{const t=s.addTab(b.url);s.updateTab(t.id,{groupId:g.id});});}},
  '-',
  {label:'Rename…',fn:()=>{const nn=prompt('Folder name',name);if(nn)s.renameBookmarkFolder(name,nn);}},
  '-',
  {label:'Cut',fn:()=>s.copyBookmarkFolder(name,'cut')},
  {label:'Copy',fn:()=>s.copyBookmarkFolder(name,'copy')},
  {label:'Paste',disabled:!clip,fn:()=>s.pasteBookmarks(name)},
  '-',
  {label:'Delete',fn:()=>{if(confirm(`Delete folder “${name}” and its ${n} bookmark(s)?`))s.deleteBookmarkFolder(name);}},
  '-',
  {label:'Add page…',fn:()=>addPage(s,name)},
  {label:'Add folder…',fn:()=>addFolder(s)},
  '-',
  {label:'Open bookmarks manager',fn:()=>s.navigate(s.active().id,'brave://bookmarks')},
  barModeSubmenu(s),
 ];}
export function BookmarksBar(){
 const s=useStore();const tab=s.active();const drag=useRef(null);
 const[ctx,setCtx]=useState(null);const[openFolder,setOpenFolder]=useState(null);
 const mode=s.settings.bookmarksBarMode||'always';
 if(mode==='never'||(mode==='newtab'&&tab.url!=='brave://newtab'))return null;
 const folders=s.allFolders();
 const item=b=>(<button key={b.id} draggable onDragStart={()=>drag.current=b.id}
   onDragOver={e=>e.preventDefault()}
   onDrop={()=>{const from=s.bookmarks.findIndex(x=>x.id===drag.current),to=s.bookmarks.findIndex(x=>x.id===b.id);
     if(from<0)return;const arr=[...s.bookmarks];const[m]=arr.splice(from,1);arr.splice(to,0,m);s.set({bookmarks:arr});}}
   className="btn !py-1 !px-2 max-w-40 flex-none" title={b.url}
   onClick={()=>{s.navigate(tab.id,b.url);setOpenFolder(null);}}
   onContextMenu={e=>{e.preventDefault();setCtx({x:e.clientX,y:e.clientY,items:bookmarkMenuItems(s,b)});}}>
   <img src={favicon(b.url)} alt="" className="w-3.5 h-3.5"/><span className="truncate">{b.title}</span></button>);
 return(<div className="relative flex items-center gap-1 px-3 pb-1.5 flex-none text-sm" aria-label="Bookmarks bar"
   onContextMenu={e=>{if(e.target===e.currentTarget){e.preventDefault();
     setCtx({x:e.clientX,y:e.clientY,items:[
       {label:'Add page…',fn:()=>addPage(s,'')},{label:'Add folder…',fn:()=>addFolder(s)},
       {label:'Paste',disabled:!s.bookmarkClipboard,fn:()=>s.pasteBookmarks('')},'-',
       {label:'Open bookmarks manager',fn:()=>s.navigate(tab.id,'brave://bookmarks')},
       barModeSubmenu(s)]});}}}>
  <div className="flex items-center gap-1 overflow-x-auto min-w-0">
  {folders.map(f=>(<span key={f} className="flex-none">
   <button className="btn !py-1 !px-2" title={f}
     onClick={()=>setOpenFolder(openFolder===f?null:f)}
     onContextMenu={e=>{e.preventDefault();setCtx({x:e.clientX,y:e.clientY,items:folderMenuItems(s,f)});}}>
     <Folder size={14} className="opacity-70"/><span className="truncate max-w-32">{f}</span>
     <ChevronDown size={12} className="opacity-50"/></button>
  </span>))}
  {s.bookmarks.filter(b=>!b.folder).map(item)}
  <button className="btn !py-1 text-xs opacity-60 flex-none" onClick={()=>s.navigate(tab.id,'brave://bookmarks')}>All bookmarks</button>
  </div>
  {openFolder&&<div className="absolute left-3 top-full z-[85] card bg-white dark:bg-[#2a2c35] text-zinc-900 dark:text-zinc-100 p-1.5 w-72 max-h-[70vh] overflow-auto fadein" role="menu" aria-label={openFolder}>
   {s.bookmarks.filter(b=>b.folder===openFolder).length
     ?s.bookmarks.filter(b=>b.folder===openFolder).map(b=>
       <button key={b.id} className="menuitem" title={b.url}
         onClick={()=>{s.navigate(tab.id,b.url);setOpenFolder(null);}}
         onContextMenu={e=>{e.preventDefault();setCtx({x:e.clientX,y:e.clientY,items:bookmarkMenuItems(s,b)});}}>
         <img src={favicon(b.url)} alt="" className="w-4 h-4 flex-none"/><span className="truncate">{b.title}</span></button>)
     :<p className="text-xs opacity-55 p-2">Empty folder — right-click it to add a page.</p>}
  </div>}
  {ctx&&<ContextMenu x={ctx.x} y={ctx.y} items={ctx.items} onClose={()=>setCtx(null)}/>}
 </div>);
}

/* ---------------- New Tab Page ---------------- */
const BGS=[
 ['https://images.unsplash.com/photo-1506905925346-21bda4d32df4?w=1800','Mountain light · Unsplash'],
 ['https://images.unsplash.com/photo-1469474968028-56623f02e42e?w=1800','Valley sun · Unsplash'],
 ['https://images.unsplash.com/photo-1441974231531-c6227db76b6e?w=1800','Forest path · Unsplash'],
 ['https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?w=1800','Foggy hills · Unsplash'],
];
export function NewTabPage(){
 const s=useStore();const tab=s.active();const nt=s.settings.newtab;
 const[now,setNow]=useState(new Date());const[q,setQ]=useState('');const[engine,setEngine]=useState(s.settings.defaultEngine);
 const[custom,setCustom]=useState(false);const[bgIdx,setBgIdx]=useState(()=>new Date().getDate()%BGS.length);
 useEffect(()=>{const iv=setInterval(()=>setNow(new Date()),1000);return()=>clearInterval(iv);},[]);
 useEffect(()=>{if(nt.background!=='rotating')return;const iv=setInterval(()=>setBgIdx(i=>(i+1)%BGS.length),30000);return()=>clearInterval(iv);},[nt.background]);
 const time=now.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',hour12:!nt.clock24});
 const setNt=p=>s.setSettings({newtab:{...nt,...p}});
 const fmt=n=>n>=1e9?(n/1e9).toFixed(1)+' GB':n>=1e6?(n/1e6).toFixed(1)+' MB':Math.round(n/1e3)+' KB';
 return(<div className="relative h-full overflow-y-auto text-white"
   style={nt.background==='solid'?{background:nt.solid}:nt.background==='upload'&&nt.upload?{background:`url(${nt.upload}) center/cover`}:{background:`url(${BGS[bgIdx][0]}) center/cover`}}>
  <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-black/20 to-black/60"/>
  <div className="relative max-w-3xl mx-auto px-5 pt-14 pb-16 flex flex-col items-center">
   {s.privateMode&&<div className="card bg-purple-900/80 px-5 py-4 mb-6 w-full text-sm">
     <b>Private window.</b> Pages you view here won't appear in history. Downloads and bookmarks you save will stay.
     <label className="flex items-center gap-2 mt-2"><input type="checkbox" checked={s.tor} onChange={e=>s.set({tor:e.target.checked})}/> Private window with Tor <span className="opacity-60">(visual only in this shell)</span></label></div>}
   <img src={VERO_LOGO} alt="Vero" className="w-24 h-24 mb-4 drop-shadow-xl"/>
   {nt.clock&&<><div className="text-7xl font-extrabold drop-shadow" aria-label="Clock">{time}</div>
    <div className="opacity-90 mb-8">{now.toLocaleDateString([],{weekday:'long',month:'long',day:'numeric'})}</div></>}
   <form className="w-full flex items-center gap-2 bg-white text-zinc-900 rounded-full p-1.5 shadow-xl"
     onSubmit={e=>{e.preventDefault();const en=s.settings.engines.find(x=>x.id===engine)||s.settings.engines[0];
       analyticsEvent('search');s.navigate(tab.id,en.url.replace('%s',encodeURIComponent(q)));}}>
    <select aria-label="Search engine" className="bg-transparent text-sm font-semibold outline-none pl-3 max-w-28" value={engine} onChange={e=>setEngine(e.target.value)}>
     {s.settings.engines.map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select>
    <input className="flex-1 outline-none text-[15px] min-w-0" placeholder="Search the web" aria-label="Search the web" value={q} onChange={e=>setQ(e.target.value)}/>
    <button className="iconbtn bg-[#FB542B] text-white !rounded-full" aria-label="Search"><Search size={17}/></button>
   </form>
   {nt.stats&&<div className="grid grid-cols-3 gap-3 w-full mt-8 text-center">
    {[[s.stats.blocked.toLocaleString(),'Trackers & ads blocked'],[fmt(s.stats.bandwidth),'Bandwidth saved'],[Math.floor(s.stats.time/60)+' min','Time saved']].map(([n,l])=>
     <div key={l} className="card bg-black/35 backdrop-blur px-3 py-4"><div className="text-2xl font-extrabold">{n}</div><div className="text-xs opacity-85">{l}</div></div>)}
   </div>}
   {nt.topSites&&<div className="flex flex-wrap justify-center gap-3 mt-8">
    {s.topSites.map((t,i)=><div key={i} className="relative group">
     <button className="card bg-white/92 text-zinc-900 w-24 py-4 flex flex-col items-center gap-2 hover:-translate-y-0.5 transition"
       onClick={()=>s.navigate(tab.id,t.url)}>
      <img src={favicon(t.url)} alt="" className="w-8 h-8"/><span className="text-xs font-semibold truncate max-w-20">{t.title}</span></button>
     <button aria-label={`Edit ${t.title}`} className="absolute -top-2 -right-2 bg-zinc-800 text-white rounded-full p-1 opacity-0 group-hover:opacity-100"
       onClick={()=>{const title=prompt('Name',t.title);if(title===null)return;const url=prompt('URL',t.url);if(!url)return;
         s.set({topSites:s.topSites.map((x,j)=>j===i?{title,url}:x)});}}><Settings size={11}/></button>
     <button aria-label={`Remove ${t.title}`} className="absolute -top-2 -left-2 bg-zinc-800 text-white rounded-full p-1 opacity-0 group-hover:opacity-100"
       onClick={()=>s.set({topSites:s.topSites.filter((_,j)=>j!==i)})}><X size={11}/></button></div>)}
    <button className="card bg-white/25 backdrop-blur w-24 py-4 flex flex-col items-center gap-2" aria-label="Add top site"
      onClick={()=>{const title=prompt('Site name');if(!title)return;const url=prompt('URL','https://');if(url)s.set({topSites:[...s.topSites,{title,url}]});}}>
      <Plus size={26}/><span className="text-xs font-semibold">Add site</span></button>
   </div>}
   {nt.news&&<div className="w-full mt-10">
    <div className="flex flex-wrap gap-2 mb-3">{Object.keys(NEWS).map(topic=>
     <button key={topic} onClick={()=>setNt({topics:nt.topics.includes(topic)?nt.topics.filter(t=>t!==topic):[...nt.topics,topic]})}
      className={`btn !rounded-full ${nt.topics.includes(topic)?'bg-[#FB542B] text-white':'bg-white/25 backdrop-blur'}`}>{topic}</button>)}</div>
    <div className="grid sm:grid-cols-2 gap-3">
     {nt.topics.flatMap(topic=>(NEWS[topic]||[]).map(([title,desc,src])=>({topic,title,desc,src}))).map((n,i)=>
      <button key={i} className="card bg-white/94 text-zinc-900 text-left p-4 hover:-translate-y-0.5 transition"
       onClick={()=>s.navigate(tab.id,n.title)}>
       <div className="text-[11px] font-bold text-[#FB542B] uppercase tracking-wide">{n.topic} · {n.src}</div>
       <div className="font-bold mt-1">{n.title}</div><div className="text-sm opacity-70 mt-1">{n.desc}</div></button>)}
    </div></div>}
  </div>
  <button className="absolute bottom-4 right-4 btn bg-black/45 backdrop-blur text-white" onClick={()=>setCustom(true)}><Settings size={14}/> Customize</button>
  <div className="absolute bottom-4 left-4 text-xs opacity-85">{nt.background==='rotating'?BGS[bgIdx][1]:''}</div>
  {custom&&<Modal title="Customize new tab" onClose={()=>setCustom(false)}>
   <Row title="Background"><Sel v={nt.background} onChange={v=>setNt({background:v})} opts={[['rotating','Rotating photos'],['solid','Solid colour'],['upload','Uploaded image']]}/></Row>
   {nt.background==='solid'&&<Row title="Colour"><input type="color" value={nt.solid} onChange={e=>setNt({solid:e.target.value})}/></Row>}
   {nt.background==='upload'&&<Row title="Image"><input type="file" accept="image/*" className="text-xs" onChange={e=>{const f=e.target.files[0];if(!f)return;
     const r=new FileReader();r.onload=()=>setNt({upload:r.result});r.readAsDataURL(f);}}/></Row>}
   <Row title="Clock"><Toggle v={nt.clock} onChange={v=>setNt({clock:v})} label="Clock"/></Row>
   <Row title="24-hour clock"><Toggle v={nt.clock24} onChange={v=>setNt({clock24:v})} label="24 hour"/></Row>
   <Row title="Top sites"><Toggle v={nt.topSites} onChange={v=>setNt({topSites:v})} label="Top sites"/></Row>
   <Row title="Privacy stats"><Toggle v={nt.stats} onChange={v=>setNt({stats:v})} label="Stats"/></Row>
   <Row title="News feed"><Toggle v={nt.news} onChange={v=>setNt({news:v})} label="News"/></Row>
  </Modal>}
 </div>);
}

/* ---------------- Internal pages ---------------- */
const Page=({title,children})=>(<div className="h-full overflow-y-auto"><div className="max-w-3xl mx-auto px-5 py-8">
 <h1 className="text-2xl font-extrabold mb-5">{title}</h1>{children}</div></div>);
export function HistoryPage(){const s=useStore();const tab=s.active();const[q,setQ]=useState('');
 const items=s.history.filter(h=>(h.title+' '+h.url).toLowerCase().includes(q.toLowerCase()));
 const groups={};items.forEach(h=>{const d=new Date(h.at).toLocaleDateString([],{weekday:'long',month:'long',day:'numeric'});
   (groups[d]=groups[d]||[]).push(h);});
 return(<Page title="History">
  <div className="flex gap-2 mb-4"><input className="input" placeholder="Search history" aria-label="Search history" value={q} onChange={e=>setQ(e.target.value)}/>
   <button className="btn bg-[#FB542B] text-white flex-none" onClick={()=>confirm('Clear all history?')&&s.set({history:[]})}>Clear all</button></div>
  {!items.length&&<p className="opacity-60 text-sm">No history yet. Private windows never record history.</p>}
  {Object.entries(groups).map(([day,list])=><div key={day} className="mb-5"><h2 className="font-bold text-sm opacity-60 mb-1">{day}</h2>
   {list.map(h=><div key={h.id} className="flex items-center gap-3 py-2 border-b border-zinc-500/10">
    <img src={favicon(h.url)} alt="" className="w-4 h-4"/>
    <button className="flex-1 text-left min-w-0" onClick={()=>s.navigate(tab.id,h.url)}>
     <span className="block truncate text-sm font-medium">{h.title}</span><span className="block truncate text-xs opacity-55">{h.url}</span></button>
    <span className="text-xs opacity-50">{new Date(h.at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</span>
    <button className="iconbtn" aria-label="Delete history item" onClick={()=>s.set({history:s.history.filter(x=>x.id!==h.id)})}><Trash2 size={15}/></button>
   </div>)}</div>)}
 </Page>);}
export function BookmarksPage(){const s=useStore();const tab=s.active();const[q,setQ]=useState('');const drag=useRef(null);const[ctx,setCtx]=useState(null);
 const items=s.bookmarks.filter(b=>(b.title+' '+b.url+' '+b.folder).toLowerCase().includes(q.toLowerCase()));
 return(<Page title="Bookmarks">
  <div className="flex gap-2 mb-4"><input className="input" placeholder="Search bookmarks" aria-label="Search bookmarks" value={q} onChange={e=>setQ(e.target.value)}/>
   <button className="btn bg-[#FB542B] text-white flex-none" onClick={()=>{const title=prompt('Name');if(!title)return;const url=prompt('URL','https://');if(!url)return;
     const folder=prompt('Folder (optional)','')||'';s.set({bookmarks:[...s.bookmarks,{id:uid(),title,url,folder}]});}}>Add bookmark</button></div>
  {!q&&s.allFolders().map(f=><div key={'f-'+f} className="flex items-center gap-3 py-2.5 border-b border-zinc-500/10"
    onContextMenu={e=>{e.preventDefault();setCtx({x:e.clientX,y:e.clientY,items:folderMenuItems(s,f)});}}>
   <Folder size={16} className="opacity-70"/><span className="flex-1 text-sm font-semibold">{f}</span>
   <span className="text-xs opacity-50">{s.bookmarks.filter(b=>b.folder===f).length} bookmark(s) · right-click for options</span></div>)}
  {items.map(b=><div key={b.id} draggable onDragStart={()=>drag.current=b.id} onDragOver={e=>e.preventDefault()}
    onDrop={()=>{const from=s.bookmarks.findIndex(x=>x.id===drag.current),to=s.bookmarks.findIndex(x=>x.id===b.id);
      if(from<0)return;const arr=[...s.bookmarks];const[m]=arr.splice(from,1);arr.splice(to,0,m);s.set({bookmarks:arr});}}
    className="flex items-center gap-3 py-2.5 border-b border-zinc-500/10"
    onContextMenu={e=>{e.preventDefault();setCtx({x:e.clientX,y:e.clientY,items:bookmarkMenuItems(s,b)});}}>
   <img src={favicon(b.url)} alt="" className="w-4 h-4"/>
   <button className="flex-1 text-left min-w-0" onClick={()=>s.navigate(tab.id,b.url)}>
    <span className="block truncate text-sm font-medium">{b.title}</span><span className="block truncate text-xs opacity-55">{b.url}</span></button>
   {b.folder&&<span className="text-xs px-2 py-0.5 rounded-full bg-zinc-500/15 flex items-center gap-1"><Folder size={11}/>{b.folder}</span>}
   <button className="iconbtn" aria-label="Edit bookmark" onClick={()=>{const title=prompt('Name',b.title);if(title===null)return;
     const url=prompt('URL',b.url);if(!url)return;const folder=prompt('Folder',b.folder)||'';
     s.set({bookmarks:s.bookmarks.map(x=>x.id===b.id?{...x,title,url,folder}:x)});}}><Settings size={14}/></button>
   <button className="iconbtn" aria-label="Delete bookmark" onClick={()=>s.set({bookmarks:s.bookmarks.filter(x=>x.id!==b.id)})}><Trash2 size={15}/></button>
  </div>)}
  {!items.length&&<p className="opacity-60 text-sm">No bookmarks match.</p>}
  {ctx&&<ContextMenu x={ctx.x} y={ctx.y} items={ctx.items} onClose={()=>setCtx(null)}/>}
 </Page>);}
export function DownloadsPage(){const s=useStore();
 const fmt=n=>n?(n/1e6).toFixed(1)+' MB':'—';
 return(<Page title="Downloads">
  {!isElectron&&<button className="btn bg-[#FB542B] text-white mb-4" onClick={()=>s.startDownload('vero-sample-'+Math.floor(Math.random()*900+100)+'.zip')}>
   <DownloadCloud size={15}/> Simulate a download</button>}
  {!s.downloads.length&&<p className="opacity-60 text-sm">No downloads yet.</p>}
  {s.downloads.map(d=><div key={d.id} className="py-3 border-b border-zinc-500/10">
   <div className="flex items-center gap-3"><Download size={18} className="text-[#FB542B]"/>
    <div className="flex-1 min-w-0"><div className="text-sm font-semibold truncate">{d.name}</div>
     <div className="text-xs opacity-60">{fmt(d.got)} of {fmt(d.size)} · {d.status}</div></div>
    {d.status==='downloading'&&<button className="btn bg-zinc-500/12" onClick={()=>isElectron?vero.downloadAction(d.id,'pause'):s.set({downloads:s.downloads.map(x=>x.id===d.id?{...x,status:'paused'}:x)})}>Pause</button>}
    {(d.status==='downloading'||d.status==='paused')&&isElectron&&<button className="btn bg-zinc-500/12" onClick={()=>vero.downloadAction(d.id,'cancel')}>Cancel</button>}
    {d.status==='paused'&&<button className="btn bg-zinc-500/12" onClick={()=>{if(isElectron){vero.downloadAction(d.id,'resume');return;}s.set({downloads:s.downloads.map(x=>x.id===d.id?{...x,status:'downloading'}:x)});
      const iv=setInterval(()=>{const cur=useStore.getState().downloads.find(x=>x.id===d.id);
        if(!cur||cur.status!=='downloading'){clearInterval(iv);return;}
        const got=Math.min(cur.size,cur.got+cur.size/14);
        useStore.setState(st=>({downloads:st.downloads.map(x=>x.id===d.id?{...x,got,status:got>=cur.size?'complete':'downloading'}:x)}));
        if(got>=cur.size)clearInterval(iv);},350);}}>Resume</button>}
    {d.status==='complete'&&<><button className="btn bg-zinc-500/12" onClick={()=>isElectron?vero.downloadAction(d.id,'open',d.path):alert('Opening '+d.name+' (simulated)')}>Open</button>
    {isElectron&&d.path&&<button className="btn bg-zinc-500/12" onClick={()=>vero.downloadAction(d.id,'show',d.path)}>Show in folder</button>}</>}
    {d.path&&<div className="text-[11px] opacity-45 truncate">{d.path}</div>}
    <button className="iconbtn" aria-label="Remove download" onClick={()=>s.set({downloads:s.downloads.filter(x=>x.id!==d.id)})}><Trash2 size={15}/></button></div>
   <div className="h-1.5 rounded-full bg-zinc-500/20 mt-2 overflow-hidden"><div className="h-full bg-[#FB542B] transition-all" style={{width:(d.size?d.got/d.size*100:0)+'%'}}/></div>
  </div>)}
 </Page>);}
export function ShieldsPage(){const s=useStore();
 return(<Page title="Shields">
  <p className="text-sm opacity-70 mb-4">{isElectron?'Real network blocking with EasyList + EasyPrivacy (@ghostery/adblocker-electron), cached on disk. Per-site settings persist.':'Simulated blocking in the web shell; the Electron app blocks for real with EasyList + EasyPrivacy.'}</p>
  <div className="grid grid-cols-3 gap-3 mb-6 text-center">
   {[[s.stats.blocked.toLocaleString(),'Blocked total'],[s.blockedLog.length,'In recent log'],[Object.keys(s.shields).length,'Sites customised']].map(([n,l])=>
    <div key={l} className="card bg-zinc-500/10 py-4"><div className="text-xl font-extrabold">{n}</div><div className="text-xs opacity-60">{l}</div></div>)}
  </div>
  {s.blockedLog.slice(0,40).map(x=><div key={x.id} className="flex gap-2 text-sm py-2 border-b border-zinc-500/10">
   <Shield size={15} className="text-[#FB542B] mt-0.5"/><span className="flex-1 truncate">{x.domain}</span>
   <span className="opacity-50 text-xs">{x.type} on {x.host}</span></div>)}
 </Page>);}
export function AboutPage(){const s=useStore();const u=s.update||{state:'idle'};
 const check=async()=>{if(!isElectron){s.set({update:{state:'dev',message:'Updates work in the installed Windows app.'}});return;}
   s.set({update:{...u,state:'checking',message:'Checking for updates…'}});
   try{const r=await vero.checkForUpdates();if(r)s.set({update:r});}catch(e){
     s.set({update:{state:'error',message:'Update check failed.'}});}};
 return(<Page title="About Vero">
 <div className="card bg-zinc-500/10 p-6 text-center">
  <img src={VERO_LOGO} alt="Vero" className="w-24 h-24 mx-auto mb-2"/><div className="text-xl font-extrabold">Vero</div>
  <p className="text-sm opacity-65 mt-1">Version 1.0.3 · {isElectron?'Real Electron desktop browser':'Brave-inspired web shell (React + Vite)'}</p>
  <p className="text-xs opacity-55 mt-1">Updates download and install inside Vero — no need to leave the browser.</p>
  {u.state==='ready'
    ?<button className="btn bg-[#FB542B] text-white mt-4" onClick={()=>isElectron&&vero.installUpdate()}>
       <RefreshCw size={15}/> Restart &amp; install{u.version?' '+u.version:''}</button>
    :<button className="btn bg-[#FB542B] text-white mt-4" disabled={u.state==='checking'||u.state==='downloading'} onClick={check}>
       {u.state==='checking'?'Checking…':u.state==='downloading'?`Downloading… ${u.percent||0}%`:'Check for updates'}</button>}
  {u.state==='downloading'&&<div className="h-2 rounded-full bg-zinc-500/20 mt-4 overflow-hidden" role="progressbar"
     aria-valuenow={u.percent||0} aria-valuemin="0" aria-valuemax="100">
     <div className="h-full bg-[#FB542B] transition-all" style={{width:(u.percent||0)+'%'}}/></div>}
  {u.message&&<p className="text-sm mt-3">{u.message}</p>}
 </div></Page>);}

/* ---------------- Settings ---------------- */
export function SettingsPage(){
 const s=useStore();const st=s.settings;const[section,setSection]=useState('Get started');const[q,setQ]=useState('');const[loginEmail,setLoginEmail]=useState(signedInEmail());const[loginPass,setLoginPass]=useState('');const[loginMsg,setLoginMsg]=useState('');const[proxyMsg,setProxyMsg]=useState('');const[proxyBusy,setProxyBusy]=useState(false);
 const set=p=>s.setSettings(p);
 const sections=['Get started','Appearance','Shields','Social media blocking','Privacy and security','Search engines','Extensions','Autofill','Languages','Downloads','Accessibility','System','Reset settings','Web3 / Wallet','Rewards','AI assistant','About'];
 const shown=sections.filter(x=>x.toLowerCase().includes(q.toLowerCase()));
 const shieldRow=(key,label,sub)=>(<Row title={label} sub={sub}><Toggle v={st.shieldsDefault[key]} label={label}
   onChange={v=>set({shieldsDefault:{...st.shieldsDefault,[key]:v}})}/></Row>);
 const shieldSel=(key,label,opts)=>(<Row title={label}><Sel v={st.shieldsDefault[key]} opts={opts}
   onChange={v=>set({shieldsDefault:{...st.shieldsDefault,[key]:v}})}/></Row>);
 const exportBookmarks=()=>{const blob=new Blob([s.bookmarks.map(b=>`<DT><A HREF="${b.url}">${b.title}</A>`).join('\n')],{type:'text/html'});
   const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='vero-bookmarks.html';a.click();};
 const importBookmarks=e=>{const f=e.target.files[0];if(!f)return;f.text().then(txt=>{
   const found=[...txt.matchAll(/href="([^"]+)"[^>]*>([^<]+)</gi)].map(m=>({id:uid(),url:m[1],title:m[2],folder:'Imported'}));
   if(found.length)s.set({bookmarks:[...s.bookmarks,...found]});alert(found.length+' bookmarks imported.');});};
 const clearData=()=>{const ranges={hour:36e5,day:864e5,week:6048e5,month:2592e6,all:Infinity};
   const cut=Date.now()-ranges[st.clearRange];
   s.set({history:s.history.filter(h=>h.at>cut),blockedLog:st.clearRange==='all'?[]:s.blockedLog});
   alert('Browsing data cleared for the selected range.');};
 const body=()=>{
  switch(section){
  case 'Get started':return(<>
   <Row title="Profile name"><input className="input !w-52" value={st.profileName} onChange={e=>set({profileName:e.target.value})}/></Row>
   <Row title="Avatar">{['🦁','🦊','🐼','🦉','🐺'].map(a=><button key={a} aria-label={'Avatar '+a}
     className={`text-2xl p-1.5 rounded-[10px] ${st.avatar===a?'bg-[#FB542B]/20 ring-2 ring-[#FB542B]':''}`} onClick={()=>set({avatar:a})}>{a}</button>)}</Row>
   <Row title="Vero account" sub={signedInEmail()?'Signed in as '+signedInEmail():'Optional — guest browsing works without sign-in'}>
     {signedInEmail()
       ?<button className="btn bg-zinc-500/12" onClick={()=>{signOut();setLoginEmail('');setLoginMsg('Signed out.');}}>Sign out</button>
       :<span className="flex flex-wrap gap-2 justify-end">
          <input className="input !w-48" type="email" placeholder="Email" aria-label="Email" value={loginEmail} onChange={e=>setLoginEmail(e.target.value)}/>
          <input className="input !w-36" type="password" placeholder="Password" aria-label="Password" value={loginPass} onChange={e=>setLoginPass(e.target.value)}/>
          <button className="btn bg-[#FB542B] text-white" onClick={async()=>{setLoginMsg('Signing in…');
            try{await signIn(loginEmail.trim(),loginPass);setLoginPass('');setLoginMsg('Signed in.');}
            catch(err){setLoginMsg('Sign-in failed. Check email and password.');}}}>Sign in</button>
        </span>}</Row>
   {loginMsg&&<p className="text-sm opacity-70 pb-2">{loginMsg}</p>}
   <Row title="Import bookmarks" sub="From an HTML bookmarks file"><label className="btn bg-zinc-500/12 cursor-pointer"><Upload size={14}/> Import
     <input type="file" accept=".html" className="hidden" onChange={importBookmarks}/></label></Row>
   <Row title="Export bookmarks"><button className="btn bg-zinc-500/12" onClick={exportBookmarks}><Download size={14}/> Export</button></Row></>);
  case 'Appearance':return(<>
   <Row title="Theme"><Sel v={st.theme} onChange={v=>set({theme:v})} opts={[['light','Light'],['dark','Dark'],['system','System']]}/></Row>
   <Row title="Show bookmark bar"><Sel v={st.bookmarksBarMode||'always'} onChange={v=>s.setBookmarksBarMode(v)}
     opts={[['always','Always'],['newtab','Only on new tab'],['never','Never']]}/></Row>
   <Row title="Vertical tabs"><Toggle v={st.verticalTabs} onChange={v=>set({verticalTabs:v})} label="Vertical tabs"/></Row>
   <Row title="Sidebar"><Toggle v={st.sidebar} onChange={v=>set({sidebar:v})} label="Sidebar"/></Row>
   <Row title="Home button"><Toggle v={st.showHome} onChange={v=>set({showHome:v})} label="Home button"/></Row>
   <Row title="Profile button"><Toggle v={st.showProfile} onChange={v=>set({showProfile:v})} label="Profile button"/></Row>
   <Row title="Tab hover cards"><Toggle v={st.hoverCards} onChange={v=>set({hoverCards:v})} label="Hover cards"/></Row>
   <Row title="Show full URLs"><Toggle v={st.fullUrls} onChange={v=>set({fullUrls:v})} label="Full URLs"/></Row>
   <Row title="Font size" sub={st.fontSize+'px'}><input type="range" min="12" max="22" value={st.fontSize} onChange={e=>set({fontSize:+e.target.value})}/></Row>
   <Row title="Default zoom"><Sel v={String(st.defaultZoom)} onChange={v=>set({defaultZoom:+v})} opts={[['75','75%'],['90','90%'],['100','100%'],['125','125%'],['150','150%']]}/></Row></>);
  case 'Shields':return(<>
   {shieldRow('up','Shields up by default')}
   {shieldSel('trackers','Trackers & ads',[['standard','Standard'],['aggressive','Aggressive'],['allow','Allow']])}
   {shieldRow('httpsUpgrade','Upgrade connections to HTTPS')}
   {shieldRow('blockScripts','Block scripts')}
   {shieldSel('cookies','Cookies',[['cross-site','Block cross-site'],['all','Block all'],['allow','Allow all']])}
   {shieldSel('fingerprinting','Fingerprinting',[['standard','Standard'],['strict','Strict'],['allow','Allow']])}
   {shieldRow('blockSocial','Block social login buttons')}</>);
  case 'Social media blocking':return(<>{Object.keys(st.social).map(k=>
   <Row key={k} title={'Block '+k+' embeds & buttons'}><Toggle v={st.social[k]} label={k}
     onChange={v=>set({social:{...st.social,[k]:v}})}/></Row>)}</>);
  case 'Privacy and security':return(<>
   <Row title="Clear browsing data"><span className="flex gap-2"><Sel v={st.clearRange} onChange={v=>set({clearRange:v})}
     opts={[['hour','Last hour'],['day','Last 24 hours'],['week','Last 7 days'],['month','Last 4 weeks'],['all','All time']]}/>
     <button className="btn bg-[#FB542B] text-white" onClick={clearData}>Clear data</button></span></Row>
   <Row title="Share anonymous usage stats" sub="App opens, searches and tab counts only — never URLs or personal data"><Toggle v={st.analytics!==false} onChange={v=>{set({analytics:v});setAnalyticsOn(v);}} label="Anonymous usage stats"/></Row>
   <Row title="Send a Do Not Track request"><Toggle v={st.dnt} onChange={v=>set({dnt:v})} label="DNT"/></Row>
   <Row title="Global Privacy Control"><Toggle v={st.gpc} onChange={v=>set({gpc:v})} label="GPC"/></Row>
   <Row title="WebRTC IP handling"><Sel v={st.webrtc} onChange={v=>set({webrtc:v})}
     opts={[['default','Default'],['public','Public interface only'],['disable','Disable non-proxied UDP']]}/></Row>
   <Row title="Safe Browsing"><Toggle v={st.safeBrowsing} onChange={v=>set({safeBrowsing:v})} label="Safe Browsing"/></Row>
   <h3 className="font-bold mt-6 mb-1">VPN / Proxy</h3>
   <p className="text-xs opacity-60 pb-1">Use your own proxy server — Vero does not include free VPN servers.
     Traffic (including private windows) goes through the proxy you enter here.
     The password is stored in Vero's local settings file on this computer.</p>
   <Row title="Use proxy" sub={st.proxy?.enabled?'On — traffic routes through your proxy':'Off — direct connection'}>
     <Toggle v={!!st.proxy?.enabled} label="Use proxy" onChange={async v=>{
       const px={...st.proxy,enabled:v};set({proxy:px});
       if(isElectron){const r=await vero.applyProxy(px);
         setProxyMsg(r.ok?(v?'Proxy on.':'Proxy off — direct connection.'):'⚠ '+r.error);}}}/></Row>
   <Row title="Type"><Sel v={st.proxy?.type||'http'} onChange={v=>set({proxy:{...st.proxy,type:v}})}
     opts={[['http','HTTP'],['https','HTTPS'],['socks5','SOCKS5'],['socks4','SOCKS4']]}/></Row>
   <Row title="Host"><input className="input !w-56" placeholder="proxy.example.com" aria-label="Proxy host"
     value={st.proxy?.host||''} onChange={e=>set({proxy:{...st.proxy,host:e.target.value.trim()}})}/></Row>
   <Row title="Port"><input className="input !w-28" placeholder="8080" inputMode="numeric" aria-label="Proxy port"
     value={st.proxy?.port||''} onChange={e=>set({proxy:{...st.proxy,port:e.target.value.replace(/[^0-9]/g,'')}})}/></Row>
   <Row title="Username (if required)"><input className="input !w-56" autoComplete="off" aria-label="Proxy username"
     value={st.proxy?.username||''} onChange={e=>set({proxy:{...st.proxy,username:e.target.value}})}/></Row>
   <Row title="Password (if required)"><input className="input !w-56" type="password" autoComplete="off" aria-label="Proxy password"
     value={st.proxy?.password||''} onChange={e=>set({proxy:{...st.proxy,password:e.target.value}})}/></Row>
   <Row title="Bypass for" sub="Comma-separated hosts that skip the proxy">
     <input className="input !w-56" aria-label="Proxy bypass" value={st.proxy?.bypass||''}
       onChange={e=>set({proxy:{...st.proxy,bypass:e.target.value}})}/></Row>
   <Row title="Test connection" sub="Shows your exit IP as websites see it">
     <button className="btn bg-[#FB542B] text-white" disabled={proxyBusy} onClick={async()=>{
       if(!isElectron){setProxyMsg('Proxy works in the installed Windows app.');return;}
       setProxyBusy(true);setProxyMsg('Testing…');
       try{const r=await vero.testProxy(st.proxy);
         setProxyMsg(r.ok?('✓ Connected — exit IP: '+r.ip+(r.enabled?' (via your proxy)':' (direct, proxy off)'))
                          :'⚠ '+r.error);}
       catch(e){setProxyMsg('⚠ Test failed.');}
       setProxyBusy(false);}}>{proxyBusy?'Testing…':'Test connection'}</button></Row>
   {proxyMsg&&<p className="text-sm pb-2" role="status">{proxyMsg}</p>}
   <h3 className="font-bold mt-5 mb-1">Site permissions</h3>
   {Object.keys(st.permissions).map(k=><Row key={k} title={k[0].toUpperCase()+k.slice(1)}>
     <Sel v={st.permissions[k]} onChange={v=>set({permissions:{...st.permissions,[k]:v}})}
      opts={[['allow','Allow'],['block','Block'],['ask','Ask']]}/></Row>)}
   <Row title="Permission exceptions" sub={st.permissionExceptions.length?st.permissionExceptions.join(', '):'None'}>
     <button className="btn bg-zinc-500/12" onClick={()=>{const site=prompt('Site exception, e.g. example.com — camera: allow');
       if(site)set({permissionExceptions:[...st.permissionExceptions,site]});}}>Add exception</button></Row></>);
  case 'Search engines':return(<>
   <Row title="Default search engine"><Sel v={st.defaultEngine} onChange={v=>set({defaultEngine:v})}
     opts={st.engines.map(e=>[e.id,e.name])}/></Row>
   <Row title="Private window engine"><Sel v={st.privateEngine} onChange={v=>set({privateEngine:v})}
     opts={st.engines.map(e=>[e.id,e.name])}/></Row>
   <Row title="Search suggestions"><Toggle v={st.suggestions} onChange={v=>set({suggestions:v})} label="Suggestions"/></Row>
   {st.engines.map(e=><div key={e.id} className="flex items-center gap-2 py-2 border-b border-zinc-500/10 text-sm">
     <span className="font-semibold w-32 truncate">{e.name}</span><span className="opacity-55 w-14">{e.keyword}</span>
     <span className="flex-1 truncate opacity-55 text-xs">{e.url}</span>
     <button className="btn !py-1 bg-zinc-500/12" onClick={()=>{const url=prompt('URL template with %s',e.url);if(url)
       set({engines:st.engines.map(x=>x.id===e.id?{...x,url}:x)});}}>Edit</button>
     <button className="iconbtn" aria-label={'Remove '+e.name} onClick={()=>set({engines:st.engines.filter(x=>x.id!==e.id)})}><Trash2 size={14}/></button></div>)}
   <button className="btn bg-[#FB542B] text-white mt-3" onClick={()=>{const name=prompt('Engine name');if(!name)return;
     const keyword=prompt('Keyword shortcut');if(!keyword)return;const url=prompt('URL template with %s');if(!url)return;
     set({engines:[...st.engines,{id:uid(),name,keyword,url}]});}}>Add search engine</button></>);
  case 'Extensions':return(<>{s.extensions.map(x=><Row key={x.id} title={`${x.name} · v${x.version}`} sub={x.desc}>
    <span className="flex items-center gap-2"><button className="btn !py-1 bg-zinc-500/12"
      onClick={()=>alert(x.name+'\nVersion '+x.version+'\n'+x.desc+'\n(Mock extension details)')}>Details</button>
    <Toggle v={x.enabled} label={x.name} onChange={v=>s.set({extensions:s.extensions.map(e=>e.id===x.id?{...e,enabled:v}:e)})}/></span></Row>)}
   <p className="text-xs opacity-55 mt-3">Mock extensions for this shell — toggles persist.</p></>);
  case 'Autofill':return(<>
   <h3 className="font-bold mb-1">Passwords</h3>
   {s.passwords.map(p=><Row key={p.id} title={p.site} sub={p.user+' · '+p.pass}>
     <span className="flex gap-1"><button className="btn !py-1 bg-zinc-500/12" onClick={()=>{const user=prompt('Username',p.user);if(user)
       s.set({passwords:s.passwords.map(x=>x.id===p.id?{...x,user}:x)});}}>Edit</button>
     <button className="iconbtn" aria-label="Delete password" onClick={()=>s.set({passwords:s.passwords.filter(x=>x.id!==p.id)})}><Trash2 size={14}/></button></span></Row>)}
   <button className="btn bg-zinc-500/12 mt-2" onClick={()=>{const site=prompt('Site');if(!site)return;const user=prompt('Username');if(!user)return;
     s.set({passwords:[...s.passwords,{id:uid(),site,user,pass:'••••••••'}]});}}>Add password</button>
   <h3 className="font-bold mt-6 mb-1">Payment methods (mock)</h3>
   {s.payments.map(p=><Row key={p.id} title={`${p.brand} •••• ${p.last4}`} sub={'Expires '+p.exp}>
     <button className="iconbtn" aria-label="Delete payment" onClick={()=>s.set({payments:s.payments.filter(x=>x.id!==p.id)})}><Trash2 size={14}/></button></Row>)}
   <button className="btn bg-zinc-500/12 mt-2" onClick={()=>{const last4=prompt('Last 4 digits (mock only)');if(last4)
     s.set({payments:[...s.payments,{id:uid(),brand:'Card',last4,exp:'12/30'}]});}}>Add payment method</button>
   <h3 className="font-bold mt-6 mb-1">Addresses</h3>
   {s.addresses.map(a=><Row key={a.id} title={a.name} sub={a.line+', '+a.city}>
     <button className="iconbtn" aria-label="Delete address" onClick={()=>s.set({addresses:s.addresses.filter(x=>x.id!==a.id)})}><Trash2 size={14}/></button></Row>)}
   <button className="btn bg-zinc-500/12 mt-2" onClick={()=>{const name=prompt('Label');if(!name)return;const line=prompt('Address');if(!line)return;
     const city=prompt('City')||'';s.set({addresses:[...s.addresses,{id:uid(),name,line,city}]});}}>Add address</button></>);
  case 'Languages':return(<>
   <Row title="Browser language"><Sel v={st.language} onChange={v=>set({language:v})}
     opts={[['en','English'],['bn','বাংলা'],['hi','हिन्दी'],['es','Español'],['fr','Français']]}/></Row>
   <Row title="Spell check"><Toggle v={st.spellcheck} onChange={v=>set({spellcheck:v})} label="Spellcheck"/></Row></>);
  case 'Downloads':return(<>
   <Row title="Download location"><span className="flex gap-2"><input className="input !w-56" value={st.downloadDir} onChange={e=>set({downloadDir:e.target.value})}/>
     {isElectron&&<button className="btn bg-zinc-500/12" onClick={async()=>{const d=await vero.pickDownloadDir();if(d)set({downloadDir:d});}}>Browse…</button>}</span></Row>
   <Row title="Ask where to save each file"><Toggle v={st.askDownload} onChange={v=>set({askDownload:v})} label="Ask download"/></Row></>);
  case 'Accessibility':return(<>
   <Row title="Larger text"><Toggle v={st.accessibility.largerText} label="Larger text"
     onChange={v=>set({accessibility:{...st.accessibility,largerText:v},fontSize:v?18:16})}/></Row>
   <Row title="Reduce motion"><Toggle v={st.accessibility.reduceMotion} label="Reduce motion"
     onChange={v=>set({accessibility:{...st.accessibility,reduceMotion:v}})}/></Row>
   <Row title="Highlight focus"><Toggle v={st.accessibility.focusHighlight} label="Focus highlight"
     onChange={v=>set({accessibility:{...st.accessibility,focusHighlight:v}})}/></Row></>);
  case 'System':return(<>
   <Row title="Engine" sub={isElectron?'Electron (Chromium) with real webview tabs':'Web shell (iframe fallback)'}>
     <span className="text-xs opacity-60">{isElectron?vero.platform:''}</span></Row>
   <Row title="Shields engine" sub="EasyList + EasyPrivacy via @ghostery/adblocker-electron">
     <button className="btn bg-zinc-500/12" onClick={async()=>alert(isElectron?'Filter lists: '+(await vero.shieldsStatus()):'Simulated in web shell')}>Status</button></Row>
   <Row title="State storage" sub={isElectron?'JSON file in the app data folder':'localStorage'}><span/></Row></>);
  case 'Reset settings':return(<>
   <p className="text-sm opacity-70 mb-3">Restore default settings. Bookmarks and history are kept.</p>
   <button className="btn bg-[#FB542B] text-white" onClick={async()=>{if(confirm('Reset all settings?')){
     if(isElectron)await vero.saveState(null);localStorage.removeItem('vero-shell');location.reload();}}}>Reset settings</button></>);
  case 'Web3 / Wallet':return(<div className="card bg-zinc-500/10 p-5 text-center">
    <Wallet className="mx-auto mb-2 text-[#FB542B]"/><b>Vero Wallet</b>
    <p className="text-sm opacity-65 mt-1">Visual placeholder only — no real wallet, keys or funds in this shell.</p>
    <button className="btn bg-zinc-500/15 mt-3" onClick={()=>set({wallet:!st.wallet})}>{st.wallet?'Hide wallet panel':'Show wallet panel (mock)'}</button>
    {st.wallet&&<p className="text-sm mt-3">Balance: 0.000 ETH (mock)</p>}</div>);
  case 'Rewards':return(<div className="card bg-zinc-500/10 p-5 text-center">
    <Gift className="mx-auto mb-2 text-[#FB542B]"/><b>Vero Rewards</b>
    <p className="text-sm opacity-65 mt-1">Visual placeholder only — no real rewards or tokens.</p>
    <button className="btn bg-zinc-500/15 mt-3" onClick={()=>set({rewards:!st.rewards})}>{st.rewards?'Turn off (mock)':'Turn on (mock)'}</button>
    {st.rewards&&<p className="text-sm mt-3">0.0 BAT earned this month (mock)</p>}</div>);
  case 'AI assistant':return(<>
   <Row title="Enable AI assistant"><Toggle v={st.aiEnabled} onChange={v=>set({aiEnabled:v})} label="AI"/></Row>
   <Row title="Model"><Sel v={st.aiModel} onChange={v=>set({aiModel:v})}
     opts={[['Vero AI (local mock)','Vero AI (local mock)'],['Fast (mock)','Fast (mock)'],['Deep (mock)','Deep (mock)']]}/></Row>
   <Row title="Summarize this page"><button className="btn bg-zinc-500/12" onClick={()=>{
     const t=s.active();s.set({aiChat:[...s.aiChat,{role:'ai',text:`Summary of ${t.title}: this is a mock summary generated locally in the shell.`}],sidebar:true});}}>Summarize</button></Row>
   <Row title="Clear AI chat history"><button className="btn bg-zinc-500/12" onClick={()=>s.set({aiChat:[]})}>Clear</button></Row></>);
  case 'About':return(<AboutPage/>);
  default:return null;}};
 return(<div className="flex h-full min-h-0">
  <aside className="w-56 flex-none border-r border-zinc-500/15 p-3 overflow-y-auto hidden sm:block" aria-label="Settings sections">
   <input className="input mb-3" placeholder="Search settings" aria-label="Search settings" value={q} onChange={e=>setQ(e.target.value)}/>
   {shown.map(x=><button key={x} onClick={()=>setSection(x)}
     className={`menuitem ${section===x?'bg-[#FB542B]/15 font-semibold':''}`}>{x}</button>)}
  </aside>
  <div className="flex-1 overflow-y-auto"><div className="max-w-2xl mx-auto px-5 py-7">
   <select className="input sm:hidden mb-4" value={section} onChange={e=>setSection(e.target.value)} aria-label="Settings section">
    {sections.map(x=><option key={x}>{x}</option>)}</select>
   <h1 className="text-2xl font-extrabold mb-4">{section}</h1>{body()}
  </div></div></div>);
}

/* ---------------- Sidebar ---------------- */
export function Sidebar(){
 const s=useStore();const tab=s.active();const[view,setView]=useState('bookmarks');const[msg,setMsg]=useState('');
 if(!s.settings.sidebar)return null;
 const list=(items,empty)=>items.length?items.map((b,i)=><button key={i} className="menuitem" onClick={()=>s.navigate(tab.id,b.url)}>
   <img src={favicon(b.url)} alt="" className="w-4 h-4"/><span className="truncate">{b.title}</span></button>):<p className="text-xs opacity-55 p-2">{empty}</p>;
 return(<aside className="w-64 flex-none border-r border-zinc-500/15 flex flex-col min-h-0" aria-label="Sidebar">
  <div className="flex gap-1 p-2">
   {[['bookmarks',Bookmark],['reading',BookOpen],['history',History],['ai',Sparkles]].map(([v,Icon])=>
    <button key={v} aria-label={v} className={`iconbtn flex-1 ${view===v?'bg-[#FB542B]/18 text-[#FB542B]':''}`} onClick={()=>setView(v)}><Icon size={16}/></button>)}
  </div>
  <div className="flex-1 overflow-y-auto p-2 pt-0">
   {view==='bookmarks'&&list(s.bookmarks,'No bookmarks')}
   {view==='history'&&list(s.history.slice(0,30),'No history')}
   {view==='reading'&&<>{list(s.readingList,'Reading list is empty')}
     <button className="btn bg-zinc-500/12 w-full mt-2" onClick={()=>s.set({readingList:[{title:tab.title,url:tab.url},...s.readingList]})}>Add current page</button></>}
   {view==='ai'&&<div className="flex flex-col h-full">
     {!s.settings.aiEnabled?<p className="text-xs opacity-60 p-2">AI assistant is off in Settings.</p>:<>
     <div className="flex-1 space-y-2">{s.aiChat.map((m,i)=><div key={i}
       className={`text-[13px] rounded-[10px] px-3 py-2 ${m.role==='user'?'bg-[#FB542B] text-white ml-6':'bg-zinc-500/12 mr-4'}`}>{m.text}</div>)}
       {!s.aiChat.length&&<p className="text-xs opacity-55 p-2">Ask anything, or summarize this page.</p>}</div>
     <button className="btn bg-zinc-500/12 w-full mt-2" onClick={()=>s.set({aiChat:[...s.aiChat,
       {role:'ai',text:`Summary of ${tab.title}: mock summary from ${s.settings.aiModel}.`}]})}>Summarize this page</button>
     <form className="flex gap-1 mt-2" onSubmit={e=>{e.preventDefault();if(!msg.trim())return;
       s.set({aiChat:[...s.aiChat,{role:'user',text:msg},{role:'ai',text:'(Mock AI) Here is a helpful answer about “'+msg+'”.'}]});setMsg('');}}>
       <input className="input" placeholder="Ask AI…" aria-label="Ask AI" value={msg} onChange={e=>setMsg(e.target.value)}/>
       <button className="btn bg-[#FB542B] text-white" aria-label="Send">➤</button></form></>}
   </div>}
  </div></aside>);
}

/* ---------------- Video download (direct media files only) ---------------- */
export function VideoDownloadButton(){
 const s=useStore();const tab=s.active();const[open,setOpen]=useState(false);
 if(!isElectron||!tab||tab.url.startsWith('brave://'))return null;
 const media=(s.mediaByTab[tab.id]||[]).filter(m=>isDownloadableMedia(m.url,tab.url));
 if(!media.length||s.mediaDismissed[tab.id]===tab.url)return null;
 const best=media[0];
 const download=m=>{guestDownload(tab.id,m.url);setOpen(false);
   s.set({hovered:'Downloading video… see Downloads (Ctrl+J)'});};
 const fmt=m=>{const ext=(m.url.match(/\.(mp4|webm|mov|m4v|ogv|mkv|avi)/i)||[])[1]||'';
   return [mediaQualityLabel(m),ext.toUpperCase(),hostOf(m.url)].filter(Boolean).join(' · ');};
 return(<div className="absolute bottom-4 right-4 z-[68] flex flex-col items-end gap-2">
  {open&&media.length>1&&<div className="card bg-[#1f2026] text-zinc-100 p-1.5 w-72 shadow-2xl fadein" role="menu" aria-label="Choose quality">
   <div className="px-2.5 py-1.5 text-xs font-bold opacity-60">CHOOSE QUALITY</div>
   {media.map(m=><button key={m.url} className="menuitem !text-zinc-100 hover:!bg-white/10" onClick={()=>download(m)}>
     <Download size={14}/><span className="flex-1 text-left truncate">{fmt(m)}</span>
     {(m.height||0)>=720&&<span className="text-[10px] font-bold bg-[#FB542B] rounded px-1.5 py-0.5">HD</span>}</button>)}
  </div>}
  <div className="flex items-center gap-1">
   <button className="btn bg-[#FB542B] text-white shadow-2xl !rounded-full !px-4 !py-2.5 font-semibold"
     aria-label="Download this video" title={fmt(best)}
     onClick={()=>media.length>1?setOpen(!open):download(best)}>
     <Download size={16}/> Download this video
     {(best.height||0)>=720&&<span className="text-[10px] font-bold bg-white/25 rounded px-1.5 py-0.5">HD</span>}
     {media.length>1&&<ChevronDown size={14}/>}</button>
   <button className="iconbtn bg-[#1f2026]/80 text-white shadow-xl" aria-label="Dismiss video download"
     onClick={()=>s.dismissMedia(tab.id,tab.url)}><X size={14}/></button>
  </div>
 </div>);
}

/* ---------------- Page view ---------------- */
function ErrorPage({tab}){
 const s=useStore();
 return(<div className="h-full flex items-center justify-center p-6">
  <div className="max-w-md text-center fadein">
   <div className="text-6xl mb-4">🦁</div>
   <h1 className="text-xl font-extrabold">This page couldn't load</h1>
   <p className="text-sm opacity-65 mt-2 break-all">{tab.url}</p>
   <p className="text-sm opacity-65 mt-2">{tab.loadError||'Check your connection and try again.'}</p>
   <div className="flex flex-wrap justify-center gap-2 mt-5">
    <button className="btn bg-[#FB542B] text-white" onClick={()=>s.reload(tab.id)}><RefreshCw size={13}/> Retry</button>
    {isElectron&&<button className="btn bg-zinc-500/15" onClick={()=>vero.openExternal(tab.url)}>Open in system browser <ExternalLink size={13}/></button>}
   </div>
  </div></div>);
}

/* Real Electron guest for one tab; stays mounted so tab state survives switching. */
function GuestView({tab,active,style}){
 const ref=useRef(null);const initialSrc=useRef(tab.url);
 useEffect(()=>{
  const el=ref.current; if(!el)return;
  registerGuest(tab.id,el);
  const st=()=>useStore.getState();
  const syncNav=()=>{try{st().updateTab(tab.id,{canGoBack:el.canGoBack(),canGoForward:el.canGoForward()});}catch{}};
  const onNav=e=>{st().guestNavigated(tab.id,e.url);syncNav();};
  const onStart=()=>st().updateTab(tab.id,{loading:true});
  const onStop=()=>{st().updateTab(tab.id,{loading:false});syncNav();};
  const onTitle=e=>st().updateTab(tab.id,{title:e.title});
  const onFav=e=>{if(e.favicons?.[0])st().updateTab(tab.id,{favicon:e.favicons[0]});};
  const onFail=e=>{if(e.errorCode===-3||!e.isMainFrame)return;
    st().updateTab(tab.id,{loading:false,loadError:`${e.errorDescription||'Load failed'} (${e.errorCode})`});};
  const onTarget=e=>st().set({hovered:e.url||''});
  const onMedia=()=>st().updateTab(tab.id,{audible:true});
  const onMediaPause=()=>st().updateTab(tab.id,{audible:false});
  const onReady=()=>{try{el.setZoomFactor((st().tabs.find(t=>t.id===tab.id)?.zoom||100)/100);
    el.setAudioMuted(!!st().tabs.find(t=>t.id===tab.id)?.muted);}catch{} syncNav();};
  const ev={'did-navigate':onNav,'did-navigate-in-page':onNav,'did-start-loading':onStart,
    'did-stop-loading':onStop,'page-title-updated':onTitle,'page-favicon-updated':onFav,
    'did-fail-load':onFail,'update-target-url':onTarget,'media-started-playing':onMedia,
    'media-paused':onMediaPause,'dom-ready':onReady};
  Object.entries(ev).forEach(([k,f])=>el.addEventListener(k,f));
  return()=>{Object.entries(ev).forEach(([k,f])=>el.removeEventListener(k,f));registerGuest(tab.id,null);};
 },[tab.id]);
 return(<webview ref={ref} src={initialSrc.current} partition={tab.private?'vero-private':'persist:vero'}
   allowpopups="true" className="absolute top-0 h-full bg-white"
   onFocus={()=>useStore.getState().set({activeId:tab.id})}
   style={{visibility:active?'visible':'hidden',left:0,width:'100%',...style}}/>);
}

export function PageView(){
 const s=useStore();const tab=s.active();const[find,setFind]=useState('');const[found,setFound]=useState('');
 const frameRef=useRef(null);
 useEffect(()=>{if(!isElectron||!s.findOpen)return;
   const el=guest(tab.id);if(!el)return;
   const h=e=>setFound(e.result?.matches?`${e.result.activeMatchOrdinal}/${e.result.matches}`:'Not found');
   el.addEventListener('found-in-page',h);return()=>el.removeEventListener('found-in-page',h);
 },[s.findOpen,tab?.id]);
 useEffect(()=>{if(isElectron)return;const t=setTimeout(()=>{if(tab?.loading)s.updateTab(tab.id,{loading:false});},9000);return()=>clearTimeout(t);},[tab?.id,tab?.url,tab?.loading]);
 if(!tab)return null;
 const internal=tab.url.startsWith('brave://');
 let body=null;
 if(tab.url==='brave://newtab')body=<NewTabPage/>;
 else if(tab.url==='brave://settings')body=<SettingsPage/>;
 else if(tab.url==='brave://history')body=<HistoryPage/>;
 else if(tab.url==='brave://bookmarks')body=<BookmarksPage/>;
 else if(tab.url==='brave://downloads')body=<DownloadsPage/>;
 else if(tab.url==='brave://shields')body=<ShieldsPage/>;
 else if(tab.url==='brave://about')body=<AboutPage/>;
 else if(internal)body=<Page title="Page not found"><p className="opacity-65 text-sm">Unknown internal page: {tab.url}</p></Page>;
 else if(s.reader)body=(<div className="h-full overflow-y-auto"><article className="max-w-2xl mx-auto px-6 py-12" style={{fontSize:s.settings.fontSize+2,lineHeight:1.75}}>
   <h1 className="text-3xl font-extrabold mb-3">{s.readerText?.title||tab.title}</h1><p className="opacity-55 text-sm mb-6">{tab.url}</p>
   {s.readerText?.text
     ?s.readerText.text.split('\n\n').map((para,i)=><p key={i} className="mb-4">{para}</p>)
     :<p>{isElectron?'Extracting article text…':'Reader mode is simulated in the web shell; the Electron app extracts real page text.'}</p>}
   <button className="btn bg-[#FB542B] text-white mt-6" onClick={()=>s.set({reader:false,readerText:null})}>Exit reader mode</button></article></div>);
 else if(tab.loadError)body=<ErrorPage tab={tab}/>;
 const showGuests=isElectron&&!internal&&!s.reader&&!tab.loadError;
 const split=s.split&&s.tabs.some(t=>t.id===s.split.leftId)&&s.tabs.some(t=>t.id===s.split.rightId)
   &&s.split.leftId!==s.split.rightId?s.split:null;
 const splitSide=id=>!split?null:id===split.leftId?'left':id===split.rightId?'right':null;
 return(<div className="relative flex-1 min-h-0 flex flex-col">
  {s.findOpen&&<div className="absolute top-2 right-3 z-[60] card bg-white dark:bg-[#2a2c35] flex items-center gap-1 p-1.5 fadein">
   <input autoFocus className="input !w-48" placeholder="Find in page" aria-label="Find in page" value={find}
     onChange={e=>{setFind(e.target.value);
       if(isElectron){guestFind(tab.id,e.target.value);if(!e.target.value)setFound('');}
       else try{const ok=frameRef.current?.contentWindow?.find?.(e.target.value);setFound(e.target.value?(ok?'Found':'Not found / cross-origin'):'');}
       catch{setFound('Cross-origin page');}}}
     onKeyDown={e=>{if(e.key==='Enter'&&isElectron)guestFind(tab.id,find,!e.shiftKey);
       if(e.key==='Escape'){if(isElectron)guestStopFind(tab.id);s.set({findOpen:false});}}}/>
   <span className="text-xs opacity-60 px-1">{found}</span>
   <button className="iconbtn" aria-label="Close find" onClick={()=>{if(isElectron)guestStopFind(tab.id);s.set({findOpen:false});}}><X size={15}/></button></div>}
  {s.devOpen&&<div className="flex-none h-44 border-t border-zinc-500/20 bg-zinc-950 text-zinc-200 text-xs font-mono p-3 overflow-auto" aria-label="Dev panel">
   <div className="flex justify-between"><b>Console / Page info</b>
    <span className="flex gap-2">{isElectron&&<button className="underline" onClick={()=>guestDevTools(tab.id)}>Open DevTools</button>}
    <button aria-label="Close dev panel" onClick={()=>s.set({devOpen:false})}><X size={14}/></button></span></div>
   <div className="mt-2 space-y-1 opacity-90">
    <div>URL: {tab.url}</div><div>Host: {hostOf(tab.url)} · Zoom: {tab.zoom}% · Engine: {isElectron?'Electron webview':'iframe'}</div>
    <div>Blocked here: {s.blockedLog.filter(x=>x.host===hostOf(tab.url)).length}</div>
    <div className="text-emerald-400">[vero] shell ready · shields {s.shieldsFor(hostOf(tab.url)).up?'up':'down'}</div>
   </div></div>}
  <div className="relative flex-1 min-h-0">
   {tab.loading&&!internal&&<div className="absolute top-0 left-0 right-0 h-0.5 z-10 overflow-hidden"><div className="h-full w-1/3 bg-[#FB542B] animate-pulse"/></div>}
   {isElectron
     ?<>{s.tabs.filter(t=>!t.url.startsWith('brave://')).map(t=>{const side=splitSide(t.id);
         return(<GuestView key={t.id} tab={t}
           active={side?true:(showGuests&&t.id===tab.id)}
           style={side?{left:side==='left'?'0':'50%',width:'50%',
             boxShadow:side==='right'?'inset 2px 0 0 rgb(127 127 127/.35)':'none',
             outline:t.id===tab.id?'2px solid #FB542B':'none',outlineOffset:'-2px'}:undefined}/>);})}
       {body&&<div className="absolute top-0 h-full overflow-hidden"
         style={split?{left:splitSide(tab.id)==='left'?'0':'50%',width:'50%'}:{left:0,width:'100%'}}>{body}</div>}
       {split&&<button className="absolute top-2 left-1/2 -translate-x-1/2 z-[65] btn !py-1 !px-2.5 text-xs bg-[#1f2026] text-white shadow-xl"
         aria-label="Close split view" title="Close split view"
         onClick={()=>s.closeSplit()}><X size={13}/> Split view</button>}</>
     :split?(<div className="flex h-full">
        {[split.leftId,split.rightId].map(id=>{const t=s.tabs.find(x=>x.id===id);if(!t)return null;
         return(<div key={id} className="relative w-1/2 h-full overflow-hidden border-l border-zinc-500/30 first:border-l-0"
           onMouseDown={()=>s.set({activeId:id})}>
          {t.url.startsWith('brave://')
            ?<div className="h-full flex items-center justify-center text-sm opacity-60 p-4 text-center">{t.title}<br/>{t.url}</div>
            :<iframe title={t.title} src={t.url}
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads"
              className="w-full h-full border-0 bg-white"
              onLoad={()=>s.updateTab(t.id,{loading:false})}/>}</div>);})}
        <button className="absolute top-2 left-1/2 -translate-x-1/2 z-[65] btn !py-1 !px-2.5 text-xs bg-[#1f2026] text-white shadow-xl"
          aria-label="Close split view" onClick={()=>s.closeSplit()}><X size={13}/> Split view</button>
       </div>)
     :body||(<iframe key={tab.id+tab.url} ref={frameRef} title={tab.title} src={tab.url}
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads"
        className="w-full h-full border-0 bg-white"
        style={{transform:`scale(${tab.zoom/100})`,transformOrigin:'top left',width:`${10000/tab.zoom}%`,height:`${10000/tab.zoom}%`}}
        onLoad={()=>s.updateTab(tab.id,{loading:false})}
        onMouseOver={()=>s.set({hovered:tab.url})} onMouseOut={()=>s.set({hovered:''})}/>)}
   {!internal&&!s.reader&&!tab.loadError&&<VideoDownloadButton/>}
  </div>
 </div>);
}

/* ---------------- App root ---------------- */
export function WindowControls(){
 const[maximized,setMaximized]=useState(false);
 useEffect(()=>isElectron?vero.onWindowState(d=>setMaximized(d.maximized)):undefined,[]);
 if(!isElectron)return null;
 return(<div className="flex items-center gap-0.5 px-1.5 pt-1.5 flex-none" style={{WebkitAppRegion:'no-drag'}}>
  <button className="iconbtn" aria-label="Minimize" onClick={()=>vero.windowAction('minimize')}><Minus size={15}/></button>
  <button className="iconbtn" aria-label={maximized?'Restore':'Maximize'} onClick={()=>vero.windowAction('maximize')}><Square size={12}/></button>
  <button className="iconbtn hover:!bg-red-500 hover:text-white" aria-label="Close window" onClick={()=>vero.windowAction('close')}><X size={16}/></button>
 </div>);
}
export default function App(){
 const s=useStore();const tab=s.active();const[menu,setMenu]=useState(false);
 useEffect(()=>{if(!isElectron)return;
   const offs=[vero.onBlocked(items=>useStore.getState().recordBlocked(items)),
     vero.onDownload(d=>useStore.getState().downloadEvent(d)),
     vero.onMedia&&vero.onMedia(m=>{const st=useStore.getState();
       const id=tabIdForWc(m.webContentsId)||st.active()?.id;
       if(id&&isDownloadableMedia(m.url,m.pageUrl))st.setTabMedia(id,[m]);}),
     vero.onOpenTab(url=>useStore.getState().addTab(url)),
     vero.onUpdateStatus&&vero.onUpdateStatus(u=>useStore.getState().set({update:u}))];
   return()=>offs.forEach(f=>f&&f());
 },[]);
 useEffect(()=>{if(!isElectron)return;
   const scan=async()=>{const st=useStore.getState();
     const ids=new Set([st.active()?.id,st.split?.leftId,st.split?.rightId].filter(Boolean));
     for(const id of ids){const t=st.tabs.find(x=>x.id===id);
       if(!t||t.url.startsWith('brave://'))continue;
       const found=await guestMediaScan(id);
       if(found.length)useStore.getState().setTabMedia(id,found);}};
   scan();const iv=setInterval(scan,2500);return()=>clearInterval(iv);
 },[tab?.id,tab?.url,s.split]);
 useEffect(()=>{if(!isElectron)return;
   vero.sendConfig({shieldsDefault:s.settings.shieldsDefault,shields:s.shields,social:s.settings.social,
     permissions:s.settings.permissions,downloadDir:s.settings.downloadDir,askDownload:s.settings.askDownload,
     dnt:s.settings.dnt,gpc:s.settings.gpc,proxy:s.settings.proxy});
 },[s.settings.shieldsDefault,s.shields,s.settings.social,s.settings.permissions,
    s.settings.downloadDir,s.settings.askDownload,s.settings.dnt,s.settings.gpc,s.settings.proxy]);
 const dark=s.settings.theme==='dark'||(s.settings.theme==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);
 useEffect(()=>{document.documentElement.classList.toggle('dark',dark||s.privateMode);},[dark,s.privateMode]);
 useEffect(()=>{const h=e=>{const mod=e.ctrlKey||e.metaKey;const t=useStore.getState().active();const st=useStore.getState();
   const k=e.key.toLowerCase();
   if(mod&&k==='t'&&!e.shiftKey){e.preventDefault();st.addTab();}
   else if(mod&&e.shiftKey&&k==='t'){e.preventDefault();st.reopenClosed();}
   else if(mod&&k==='w'){e.preventDefault();st.closeTab(t.id);}
   else if(mod&&k==='l'){e.preventDefault();document.getElementById('omnibox')?.focus();}
   else if((mod&&k==='r')||e.key==='F5'){e.preventDefault();st.reload(t.id);}
   else if(mod&&k==='d'){e.preventDefault();st.toggleBookmark(t.url,t.title);}
   else if(mod&&k==='h'){e.preventDefault();st.addTab('brave://history');}
   else if(mod&&k==='j'){e.preventDefault();st.addTab('brave://downloads');}
   else if(mod&&k==='f'){e.preventDefault();st.set({findOpen:true});}
   else if(mod&&(k==='='||k==='+')){e.preventDefault();st.setZoom(t.id,Math.min(200,t.zoom+10));}
   else if(mod&&k==='-'){e.preventDefault();st.setZoom(t.id,Math.max(50,t.zoom-10));}
   else if(mod&&k==='0'){e.preventDefault();st.setZoom(t.id,100);}
   else if(mod&&k==='tab'){e.preventDefault();const i=st.tabs.findIndex(x=>x.id===t.id);
     const n=st.tabs[(i+(e.shiftKey?-1:1)+st.tabs.length)%st.tabs.length];st.set({activeId:n.id});}
   else if(mod&&/^[1-9]$/.test(k)){e.preventDefault();const n=st.tabs[+k-1];if(n)st.set({activeId:n.id});}
   else if(e.altKey&&e.key==='ArrowLeft'){e.preventDefault();st.go(t.id,-1);}
   else if(e.altKey&&e.key==='ArrowRight'){e.preventDefault();st.go(t.id,1);}
   else if(e.key==='F11'){e.preventDefault();if(isElectron)vero.windowAction('fullscreen');
     else document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen?.();}
  };window.addEventListener('keydown',h);return()=>window.removeEventListener('keydown',h);},[]);
 if(!tab)return null;
 const nav=url=>{s.navigate(tab.id,url);setMenu(false);};
 const menuItems=[
  {label:'New tab',icon:<Plus size={15}/>,hint:'Ctrl+T',fn:()=>s.addTab()},
  {label:'New window',icon:<Globe size={15}/>,fn:()=>isElectron?vero.newWindow(false):window.open(location.href,'_blank')},
  {label:'New private window',icon:<EyeOff size={15}/>,fn:()=>{if(isElectron)vero.newWindow(true);
      else{s.set({privateMode:true});s.addTab('brave://newtab',{private:true});}}},
  '-',
  {label:'History',icon:<History size={15}/>,hint:'Ctrl+H',fn:()=>nav('brave://history')},
  {label:'Downloads',icon:<Download size={15}/>,hint:'Ctrl+J',fn:()=>nav('brave://downloads')},
  {label:'Bookmarks',icon:<Bookmark size={15}/>,fn:()=>nav('brave://bookmarks')},
  {label:'Shields',icon:<Shield size={15}/>,fn:()=>nav('brave://shields')},
  '-',
  {label:`Zoom ${tab.zoom}%  (+ / −)`,icon:<Search size={15}/>,fn:()=>s.setZoom(tab.id,tab.zoom>=200?100:tab.zoom+10)},
  {label:'Print',icon:<Printer size={15}/>,fn:()=>isElectron&&!tab.url.startsWith('brave://')?guestPrint(tab.id):window.print()},
  {label:'Find in page',icon:<Search size={15}/>,hint:'Ctrl+F',fn:()=>s.set({findOpen:true})},
  {label:'Reader mode',icon:<BookOpen size={15}/>,fn:async()=>{const on=!s.reader;s.set({reader:on,readerText:null});
      if(on&&isElectron)s.set({readerText:await guestReaderText(tab.id)});}},
  {label:'View source',icon:<Code size={15}/>,fn:()=>s.addTab('view-source:'+tab.url)},
  {label:'Developer tools',icon:<Code size={15}/>,fn:()=>isElectron&&!tab.url.startsWith('brave://')?guestDevTools(tab.id):s.set({devOpen:!s.devOpen})},
  {label:'Full screen',icon:<Maximize size={15}/>,hint:'F11',fn:()=>isElectron?vero.windowAction('fullscreen')
      :(document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen?.())},
  {label:'Add to reading list',icon:<BookOpen size={15}/>,fn:()=>s.set({readingList:[{title:tab.title,url:tab.url},...s.readingList],settings:{...s.settings,sidebar:true}})},
  {label:'Download this page',icon:<DownloadCloud size={15}/>,fn:()=>s.startDownload(hostOf(tab.url)+'.zip')},
  ...((s.mediaByTab[tab.id]||[]).length&&isElectron
    ?[{label:'Download video'+(((s.mediaByTab[tab.id][0].height||0)>=720)?' (HD)':''),
       icon:<Download size={15}/>,fn:()=>guestDownload(tab.id,s.mediaByTab[tab.id][0].url)}]:[]),
  '-',
  {label:'Settings',icon:<Settings size={15}/>,fn:()=>nav('brave://settings')},
  {label:'Help / About',icon:<Info size={15}/>,fn:()=>nav('brave://about')},
 ];
 const vertical=s.settings.verticalTabs;
 return(<div className={`h-full flex flex-col transition-colors ${s.privateMode?'bg-[#2a1a3e] text-purple-50':dark?'bg-[#1c1e26] text-zinc-100':'bg-[#eef0f4] text-zinc-900'}`}
   style={{fontSize:s.settings.fontSize}}>
  <div className="flex flex-1 min-h-0">
   {vertical&&<TabStrip/>}
   <div className="flex-1 min-w-0 flex flex-col min-h-0">
    <div className="flex items-start flex-none" data-drag={isElectron?'':undefined}>
     <div className="flex-1 min-w-0">{!vertical&&<TabStrip/>}</div>
     <WindowControls/>
    </div>
    <div className={`relative flex-none ${s.privateMode?'bg-purple-950/60':dark?'bg-[#2b2d36]':'bg-white'} shadow-sm`}>
     <Toolbar onMenu={()=>setMenu(!menu)}/>
     <BookmarksBar/>
     {menu&&<div className="absolute right-3 top-12 z-[80] card bg-white dark:bg-[#2a2c35] text-zinc-900 dark:text-zinc-100 p-1.5 w-72 max-h-[80vh] overflow-auto fadein" role="menu">
       {menuItems.map((it,i)=>it==='-'?<div key={i} className="h-px bg-zinc-500/20 my-1"/>:
        <button key={i} className="menuitem" onClick={()=>{it.fn();setMenu(false);}}>{it.icon}{it.label}
         {it.hint&&<span className="ml-auto text-xs opacity-50">{it.hint}</span>}</button>)}
      </div>}
    </div>
    <div className="flex flex-1 min-h-0">
     <Sidebar/>
     <div className={`flex-1 min-w-0 flex flex-col min-h-0 ${s.privateMode?'bg-[#241536]':dark?'bg-[#24262e]':'bg-white'}`}>
      <PageView/>
     </div>
    </div>
   </div>
  </div>
  {(s.update?.state==='ready'||s.update?.state==='downloading')&&
   <div className="fixed bottom-9 right-4 z-[99] card bg-[#1f2026] text-white px-4 py-3 flex items-center gap-3 shadow-2xl fadein max-w-sm" role="status">
    <RefreshCw size={17} className={`text-[#FB542B] flex-none ${s.update.state==='downloading'?'spin':''}`}/>
    <div className="text-sm flex-1">{s.update.state==='ready'
      ?<>Vero {s.update.version} is ready.</>
      :<>Downloading update… {s.update.percent||0}%</>}
     {s.update.state==='downloading'&&<div className="h-1.5 rounded-full bg-white/15 mt-1.5 overflow-hidden">
       <div className="h-full bg-[#FB542B] transition-all" style={{width:(s.update.percent||0)+'%'}}/></div>}
    </div>
    {s.update.state==='ready'&&<button className="btn bg-[#FB542B] text-white flex-none"
      onClick={()=>isElectron&&vero.installUpdate()}>Restart &amp; install</button>}
    <button className="iconbtn flex-none" aria-label="Dismiss update notice"
      onClick={()=>s.set({update:{...s.update,state:'idle'}})}><X size={15}/></button>
   </div>}
  <div className={`flex-none h-6 px-3 flex items-center gap-3 text-[11px] ${s.privateMode?'bg-purple-950 text-purple-200':dark?'bg-[#171922] text-zinc-400':'bg-[#e4e7ee] text-zinc-600'}`} aria-label="Status bar">
   <span className="truncate flex-1">{s.hovered||(s.privateMode?'Private window — history is off':'Ready')}</span>
   <span>{s.stats.blocked.toLocaleString()} blocked</span><span>{tab.zoom}%</span>
  </div>
 </div>);
}
