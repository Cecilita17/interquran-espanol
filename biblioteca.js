const library = { tab:'favorites', filter:'all', query:'', data:new Map(), pending:new Set(), failed:new Set(), expanded:new Set() };
const reference = /^([1-9]\d{0,2})(?::([1-9]\d{0,2}))?$/;
const validKey = k => {
  const m = typeof k === 'string' && k.match(reference);
  return m && +m[1] <= 114 && (!m[2] || !libraryNames[m[1]] || +m[2] <= libraryNames[m[1]].aleyas) ? m : null;
};
const favoriteKeys = () => [...new Set(state.saved.filter(k=>validKey(k)?.[2]))];
const noteEntries = () => Object.entries(leerNotas()).filter(([k,v])=>validKey(k)&&typeof v?.t==='string'&&v.t.trim());
function syncLibrary(){
  $('favoriteCount').textContent=favoriteKeys().length;
  $('noteCount').textContent=noteEntries().length;
  if(!$('personalLibrary').classList.contains('hide')) renderLibrary();
}
function loadLibraryFavorites(){
  const edition=state.trans;
  for(const n of new Set(favoriteKeys().map(k=>k.split(':')[0]))){
    const id=n+':'+edition;
    if(library.pending.has(id)||library.failed.has(id)||library.data.has(id))continue;
    library.pending.add(id);
    Promise.allSettled([chapterText(n,'quran-uthmani'),chapterText(n,edition)]).then(([ar,es])=>{
      library.pending.delete(id);
      library.data.set(id,{ar:ar.value?.ayahs,es:es.value?.ayahs});
      if(ar.status==='rejected'||es.status==='rejected')library.failed.add(id);
      if(!$('personalLibrary').classList.contains('hide')&&library.tab==='favorites')renderLibrary();
    });
  }
}
function libraryAction(action, key, label, extra=''){
  return '<button type="button" data-action="'+action+'" data-key="'+esc(key)+'" '+extra+'>'+label+'</button>';
}
const noteDate=new Intl.DateTimeFormat('es',{dateStyle:'medium',timeStyle:'short'});
let favoritePlayback = null;

function stopFavoriteAudio(){
  const current=favoritePlayback;
  favoritePlayback=null;
  current?.request.abort();
  current?.audio.pause();
}
addEventListener('pagehide',stopFavoriteAudio);

function updateFavoriteAudio(current,status){
  if(favoritePlayback!==current)return;
  current.status=status;
  renderLibrary();
}

async function listenToFavorite(key){
  let current=favoritePlayback;
  if(current?.key===key&&current.status==='playing'){
    current.audio.pause();
    updateFavoriteAudio(current,'paused');
    return;
  }
  if(current?.key!==key||current.status==='error'){
    stopFavoriteAudio();
    current={key,audio:new Audio(),request:new AbortController(),status:'loading'};
    favoritePlayback=current;
    const media=current.audio;
    media.addEventListener('ended',()=>updateFavoriteAudio(current,'ready'));
    media.addEventListener('error',()=>updateFavoriteAudio(current,'error'));
    updateFavoriteAudio(current,'loading');
    try{
      const url=API+'/ayah/'+key+'/'+state.reciter;
      const response=await fetch(url,{signal:current.request.signal});
      if(!response.ok)throw new Error('Audio no disponible');
      const result=await response.json();
      if(favoritePlayback!==current)return;
      if(!result.data?.audio)throw new Error('Audio no disponible');
      media.src=result.data.audio;
    }catch(e){
      updateFavoriteAudio(current,'error');
      return;
    }
  }else if(current.status==='loading')return;
  try{
    updateFavoriteAudio(current,'loading');
    await current.audio.play();
    if(favoritePlayback!==current){current.audio.pause();return;}
    updateFavoriteAudio(current,current.audio.ended?'ready':'playing');
  }catch(e){
    updateFavoriteAudio(current,e.name==='NotAllowedError'?'ready':'error');
  }
}

function favoriteAudioButton(key){
  const status=favoritePlayback?.key===key?favoritePlayback.status:null;
  const label={playing:'Pausar',paused:'Continuar audio',loading:'Cargando audio…',error:'Reintentar audio'}[status]||'Escuchar';
  const icon=status==='playing'?'pause':'play';
  return libraryAction('listen',key,'<svg class="ui-icon" aria-hidden="true" focusable="false"><use href="/icons/ui.svg#'+icon+'"/></svg> '+label,status==='loading'?'aria-busy="true"':'')+
    (status==='error'?'<span class="library-audio-error error" role="status">Audio no disponible.</span>':'');
}

function renderLibrary(){
  const notes=library.tab==='notes', query=normSearch(library.query), list=$('libraryResults');
  const focus=list.contains(document.activeElement)?document.activeElement.dataset:null;
  $('libraryFilters').classList.toggle('hide',!notes);
  $('librarySearch').placeholder=notes?'Buscar en tus notas o por sura…':'Buscar aleya o sura…';
  $('librarySearch').setAttribute('aria-label',notes?'Buscar notas':'Buscar aleyas favoritas');
  $('libraryTabs').querySelectorAll('[data-tab]').forEach(b=>{
    b.setAttribute('aria-selected',String(b.dataset.tab===library.tab));
    b.tabIndex=b.dataset.tab===library.tab?0:-1;
  });
  list.setAttribute('aria-labelledby',notes?'libraryNotesTab':'libraryFavoritesTab');
  const entries=notes?noteEntries().sort((a,b)=>(+b[1].u||0)-(+a[1].u||0)):favoriteKeys().map(k=>[k,null]);
  let shown=0, hasErrors=false, loading=false;
  const cards=entries.map(([key,note])=>{
    const [n,v]=key.split(':');
    if(notes&&((library.filter==='surahs'&&v)||(library.filter==='verses'&&!v)))return '';
    const name=chapterLabel(+n), id=n+':'+state.trans, payload=library.data.get(id);
    const ar=payload?.ar?.[+v-1]?.text, es=payload?.es?.[+v-1]?.text;
    if(!notes){hasErrors||=library.failed.has(id);loading||=library.pending.has(id);}
    const search=[name,SURA_ES[n],state.chapters.find(c=>c.number===+n)?.name,key,notes?note.t:[ar,es].join(' ')].join(' ');
    if(query&&!normSearch(search).includes(query))return '';
    shown++;
    const heading='<div><h3>'+esc(name)+'</h3><div class="library-meta">'+(v?'Aleya '+key:'Sura '+n)+(notes?(v?' · Nota de aleya':' · Nota de sura'):'')+'</div></div>';
    if(!notes)return '<article class="library-card"><div class="library-card-head">'+heading+
      libraryAction('remove',key,'<svg class="ui-icon" aria-hidden="true" focusable="false"><use href="/icons/ui.svg#heart"/></svg>','class="library-heart" aria-label="Quitar '+key+' de favoritas"')+'</div>'+
      (ar?'<p class="library-ar" lang="ar" dir="rtl">'+esc(textoSinNumeroAleya(ar))+' '+numeroAleya(+v)+'</p>':'<p class="library-meta">'+(payload?'Texto árabe no disponible.':'Cargando texto…')+'</p>')+
      (es?'<p class="library-translation" lang="es">'+esc(es)+'</p>':payload?'<p class="library-meta">Traducción seleccionada no disponible.</p>':'')+
      '<div class="library-actions">'+libraryAction('open',key,'<svg class="ui-icon" aria-hidden="true" focusable="false"><use href="/icons/ui.svg#book"/></svg> Ir a la aleya')+favoriteAudioButton(key)+'</div></article>';
    const expanded=library.expanded.has(key), long=note.t.length>240||note.t.split('\n').length>5;
    const preview=long&&!expanded?note.t.split('\n').slice(0,5).join('\n').slice(0,240):note.t;
    const date=new Date(Number(note.u));
    return '<article class="library-card library-note">'+heading+'<p class="library-note-text">'+esc(preview)+(long&&!expanded?'…':'')+'</p>'+
      (long?libraryAction('expand',key,expanded?'Ver menos':'Leer completa','class="library-expand" aria-expanded="'+expanded+'"'):'')+
      (note.u&&Number.isFinite(date.getTime())?'<time class="library-meta" datetime="'+date.toISOString()+'">'+noteDate.format(date)+'</time>':'')+
      '<div class="library-actions">'+libraryAction('edit',key,'Editar')+libraryAction('open',key,v?'Ir a la aleya':'Ir a la sura')+libraryAction('delete',key,'Eliminar')+'</div></article>';
  }).join('');
  $('libraryResultCount').textContent=shown+' '+(notes?(shown===1?'nota':'notas'):(shown===1?'aleya':'aleyas'));
  $('libraryResultTitle').textContent=notes?'Tu diario personal':'Tus aleyas guardadas';
  $('libraryRetry').classList.toggle('hide',notes||!hasErrors);
  list.innerHTML=cards||'<p class="library-empty">'+(loading?'Cargando tus aleyas…':query?'No hay coincidencias.':entries.length?'No hay notas en este filtro.':notes?'Tus notas del lector aparecerán aquí.':'Tocá el corazón de una aleya para guardarla aquí.')+'</p>';
  if(focus)Array.from(list.querySelectorAll('button')).find(b=>b.dataset.action===focus.action&&b.dataset.key===focus.key)?.focus({preventScroll:true});
}
function selectLibraryTab(tab){
  if(tab!=='favorites')stopFavoriteAudio();
  library.tab=tab;library.query='';$('librarySearch').value='';
  if(tab==='favorites')loadLibraryFavorites();
  renderLibrary();
}
function showPersonalLibrary(){
  closeReader();
  $('library').classList.add('hide');
  $('personalLibrary').classList.remove('hide');
  $('home').classList.add('hide');
  $('navQuran').removeAttribute('aria-current');
  $('navLibrary').setAttribute('aria-current','page');
  if(library.tab==='favorites')loadLibraryFavorites();
  syncLibrary();
}
$('navLibrary').onclick=()=>{
  if(history.state?.personalLibrary)return;
  history.pushState({personalLibrary:true},'');
  showPersonalLibrary();$('libraryTitle').focus({preventScroll:true});
};
$('navQuran').onclick=()=>{if(history.state?.personalLibrary)history.back();};
$('libraryTabs').onclick=e=>{const tab=e.target.closest('[data-tab]');if(tab)selectLibraryTab(tab.dataset.tab);};
$('libraryTabs').onkeydown=e=>{
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
  e.preventDefault();
  selectLibraryTab(e.key==='Home'?'favorites':e.key==='End'?'notes':library.tab==='notes'?'favorites':'notes');
  $('libraryTabs').querySelector('[aria-selected="true"]').focus();
};
$('libraryFilters').onclick=e=>{
  const filter=e.target.closest('[data-filter]');
  if(!filter)return;
  library.filter=filter.dataset.filter;
  $('libraryFilters').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b===filter)));
  renderLibrary();
};
$('librarySearch').oninput=e=>{library.query=e.target.value;renderLibrary();};
$('libraryRetry').onclick=()=>{
  library.failed.forEach(id=>library.data.delete(id));
  library.failed.clear();loadLibraryFavorites();renderLibrary();
};
$('libraryResults').onclick=async e=>{
  const b=e.target.closest('[data-action]');
  if(!b)return;
  const {action,key}=b.dataset, [n,v]=key.split(':').map(Number);
  if(action==='remove'){
    if(favoritePlayback?.key===key)stopFavoriteAudio();
    toggleFavorite(key);
  }
  if(action==='edit')abrirNotas(key);
  if(action==='delete'&&confirm('¿Eliminar esta nota?'))guardarNota(key,'');
  if(action==='expand'){
    if(library.expanded.has(key))library.expanded.delete(key);else library.expanded.add(key);
    renderLibrary();
  }
  if(action==='open')await openChapter(n,v?v-1:0);
  if(action==='listen')await listenToFavorite(key);
};
datosPersonales.alCambiar(()=>{
  if(favoritePlayback&&!state.saved.includes(favoritePlayback.key))stopFavoriteAudio();
  if(!$('personalLibrary').classList.contains('hide')&&library.tab==='favorites')loadLibraryFavorites();
  syncLibrary();
});
get('/data/suras.json').then(d=>{libraryNames=d;syncLibrary();}).catch(()=>{});
syncLibrary();
if(history.state?.personalLibrary)showPersonalLibrary();
if(history.state?.note){const {note,...entry}=history.state;history.replaceState(entry,'');}
