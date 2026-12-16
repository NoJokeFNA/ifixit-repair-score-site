(()=>{'use strict';
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)],num=n=>new Intl.NumberFormat('en-GB',{maximumFractionDigits:1}).format(n);
const esc=v=>String(v??'').replace(/[\u2013\u2014]/g,'-').replace(/[\u00b7\u2022]/g,',').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const url=v=>{try{const u=new URL(v);return u.protocol==='https:'?esc(u.href):'#';}catch{return '#';}};
const icon=n=>`<i data-lucide="${n}" aria-hidden="true"></i>`,icons=()=>globalThis.lucide?.createIcons({attrs:{'aria-hidden':'true'}});
let routeReady=false,applyingRoute=false,activeDevice=null;
let data=[],images={},frenchMethod=null,rubric=null,filtered=[],s={query:'',brand:'',scope:'auto',score:null,sort:'score',direction:-1,page:1,pageSize:8,selected:[],view:'explorer',compareMode:'devices',chartSystem:'ifixit',methodSystem:'ifixit'};
const has=d=>typeof d.repairability_score==='number'&&Number.isFinite(d.repairability_score),fr=d=>d.france_repairability?.status==='matched'&&typeof d.france_repairability.score==='number'?d.france_repairability.score:null;
const eprelClasses = ['E', 'D', 'C', 'B', 'A'];
const chartBins = {ifixit: 11, french: 10, eprel: eprelClasses.length};
const scoreColumns = {ifixit: 'score', french: 'france', eprel: 'eprel'};
const eprelSnapshotUrl = $('meta[name="eprel-snapshot-url"]')?.content.trim();
async function loadEprelSnapshot() {
 if (!eprelSnapshotUrl) return null;
 try {
  const endpoint = new URL(eprelSnapshotUrl, location.href);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) throw Error();
  const response = await fetch(endpoint, {cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(4000)});
  if (!response.ok) throw Error();
  const snapshot = await response.json();
  const checkedAt = Date.parse(snapshot.checked_at), expiresAt = Date.parse(snapshot.expires_at);
  if (snapshot.schema_version !== 1 || snapshot.attribution !== 'EPREL, European Commission'
      || !(checkedAt <= Date.now() && expiresAt > Date.now())
      || !snapshot.devices || typeof snapshot.devices !== 'object' || Array.isArray(snapshot.devices)) throw Error();
  return snapshot;
 } catch {
  const status = $('#eprel-freshness');
  status.textContent = 'Current EU repairability data is unavailable.';
  status.hidden = false;
  return null;
 }
}
function applyEprelSnapshot(devices, snapshot) {
 if (!eprelSnapshotUrl) return;
 for (const device of devices) {
  // A configured feed is authoritative, including when a registration disappears.
  delete device.eprel_repairability;
  const ratings = snapshot?.devices;
  if (!ratings || !Object.hasOwn(ratings, device.title)) continue;
  const rating = ratings[device.title];
  if (!rating || !device.brand || rating.brand !== device.brand
      || rating.checked_on !== snapshot.checked_at.slice(0, 10)
      || !['matched', 'ambiguous', 'variant_specific'].includes(rating.status)
      || !Array.isArray(rating.sources) || !rating.sources.length) continue;
  const validSources = rating.sources.every(source => source
   && models(device).includes(source.model_number)
   && Number.isSafeInteger(source.registration_id) && source.registration_id > 0
   && source.source_url === `https://eprel.ec.europa.eu/qr/${source.registration_id}`
   && eprelClasses.includes(source.repairability_class)
   && Number.isFinite(source.index) && source.index >= 1 && source.index <= 5);
  if (!validSources) continue;
  const validRating = rating.status === 'matched'
   ? rating.sources.every(source => source.index === rating.index && source.repairability_class === rating.repairability_class)
   : rating.index === null && rating.repairability_class === null;
  if (validRating) device.eprel_repairability = rating;
 }
}
function eprelRank(device) {
 const rating = device.eprel_repairability;
 const rank = rating?.status === 'matched' ? eprelClasses.indexOf(rating.repairability_class) : -1;
 return rank < 0 ? null : rank;
}
function eprelMarkup(device, showIndex = false) {
 const rank = eprelRank(device);
 const rating = device.eprel_repairability;
 if (rank === null) {
  const message = {variant_specific: 'Varies by model', ambiguous: 'Model match unclear'}[rating?.status] || 'No data';
  return `<span class="missing">${message}</span>`;
 }
 const index = showIndex && Number.isFinite(rating.index) ? `<small> · ${rating.index.toFixed(2)} / 5</small>` : '';
 return `<span class="eprel-rating">Class ${eprelClasses[rank]}${index}</span>`;
}
function eprelEvidence(device) {
 const rating = device.eprel_repairability;
 if (!rating?.sources?.length) return '';
 const entries = rating.sources.map(source => `<div class="eprel-source">
  <a class="source-link" href="${url(source.source_url)}">EPREL ${esc(source.registration_id)} · ${esc(source.model_number)} ↗
   <small>Class ${esc(source.repairability_class)} · ${Number(source.index).toFixed(2)} / 5</small></a>
  ${source.evidence_url ? `<a href="${url(source.evidence_url)}">Manufacturer product information ↗</a>` : ''}
 </div>`).join('');
 return `<div class="detail-section"><h3>EU repairability / Source evidence</h3>
  <p>These ratings apply to the EU model numbers listed below.</p>${entries}
  <p>Source: EPREL, European Commission. Checked ${esc(rating.checked_on)}.</p></div>`;
}
const status=d=>({ambiguous:'Variant unclear',conflicting:'Conflicting sources',not_found:'No data',matched:'Not verified'}[d.france_repairability?.status]||'Not verified');
const grade=v=>v>=8?'good':v>=5?'medium':'bad',models=d=>d.model_identification?.model_numbers||[],find=id=>data.find(d=>d.id===id);
function devicePicture(d,size='small'){const photo=images[d.title];if(!photo?.thumbnail)return `<span class="device-symbol picture-${size}">${icon('smartphone')}</span>`;const src=size==='small'?photo.thumbnail:(photo.detail||photo.thumbnail);return `<button type="button" class="device-photo-button" data-image="${d.id}" aria-label="Enlarge image of ${esc(d.name)}"><span class="device-symbol device-picture picture-${size}"><span class="picture-fallback">${icon('smartphone')}</span><img data-device-photo src="${photo.local?esc(photo.local):url(src)}" alt="" width="40" height="48" loading="lazy" decoding="async" referrerpolicy="no-referrer"></span></button>`;}
document.addEventListener('error',e=>{if(e.target instanceof HTMLImageElement&&e.target.hasAttribute('data-device-photo')){e.target.parentElement.classList.add('photo-unavailable');const button=e.target.closest('.device-photo-button');if(button)button.disabled=true;}},true);
let photoRequest=0,photoQuality=0,photoRatio=1,photoZoom=1,photoX=0,photoY=0;
const photoPointers=new Map();let pinchDistance=0,pinchMid=null,photoDragged=false,photoStartedOnImage=false;
const stage=$('#photo-stage'),photoImage=$('#enlarged-photo'),photoDialog=$('#photo-dialog');
function paintPhoto(){const box=stage.getBoundingClientRect();let width=box.width*.96,height=width/photoRatio;if(height>box.height*.96){height=box.height*.96;width=height*photoRatio;}photoX=Math.max(-Math.max(0,(width*photoZoom-box.width)/2),Math.min(Math.max(0,(width*photoZoom-box.width)/2),photoX));photoY=Math.max(-Math.max(0,(height*photoZoom-box.height)/2),Math.min(Math.max(0,(height*photoZoom-box.height)/2),photoY));photoImage.style.width=width+'px';photoImage.style.height=height+'px';photoImage.style.transform=`translate(calc(-50% + ${photoX}px),calc(-50% + ${photoY}px)) scale(${photoZoom})`;stage.dataset.zoomed=String(photoZoom>1.01);const zoomLevel = $('#photo-zoom-level');
zoomLevel.textContent = Math.round(photoZoom * 100) + '%';
zoomLevel.setAttribute('aria-label', zoomLevel.textContent + ' – Reset zoom');
$$('[data-photo-pan]').forEach(button => button.disabled = photoZoom === 1);$('#photo-zoom-out').disabled=photoZoom<=1;$('#photo-zoom-in').disabled=photoZoom>=6;}
function zoomPhoto(value,x=0,y=0){const next=Math.max(1,Math.min(6,value)),ratio=next/photoZoom;photoX=x-(x-photoX)*ratio;photoY=y-(y-photoY)*ratio;photoZoom=next;if(next===1){photoX=0;photoY=0;}paintPhoto();}
function fitPhoto(){photoZoom=1;photoX=0;photoY=0;paintPhoto();}
function showPhoto(id){const d=find(id),photo=d&&images[d.title];if(!photo)return;const request=++photoRequest;photoQuality=0;photoRatio=1;photoZoom=1;photoX=0;photoY=0;photoPointers.clear();photoImage.hidden=true;photoImage.removeAttribute('src');photoImage.alt=d.name;$('#photo-title').textContent=d.name;$('#photo-loading').textContent='Loading image...';$('#photo-loading').hidden=false;$('#photo-source').href=photo.source||d.link;if(!photoDialog.open)photoDialog.showModal();paintPhoto();
const load=(src,quality)=>{if(!src)return;const pending=new Image();pending.decoding='async';pending.referrerPolicy='no-referrer';pending.onload=async()=>{try{await pending.decode();}catch{}if(request!==photoRequest||!photoDialog.open||quality<photoQuality)return;photoQuality=quality;photoRatio=pending.naturalWidth/pending.naturalHeight;photoImage.src=src;photoImage.hidden=false;$('#photo-loading').hidden=true;paintPhoto();};pending.onerror=()=>{if(request===photoRequest&&photoQuality===0&&quality===1){$('#photo-loading').textContent='Image unavailable.';}};pending.src=src;};
load(photo.local||photo.detail||photo.thumbnail,1);load(photo.zoomLocal||photo.large,2);}
$('#close-photo').addEventListener('click',()=>photoDialog.close());
photoDialog.addEventListener('close',()=>{photoRequest++;photoImage.hidden=true;photoImage.removeAttribute('src');photoPointers.clear();stage.classList.remove('is-dragging');});
$('#photo-zoom-in').addEventListener('click',()=>zoomPhoto(photoZoom*1.4));$('#photo-zoom-out').addEventListener('click',()=>zoomPhoto(photoZoom/1.4));$('#photo-zoom-level').addEventListener('click',fitPhoto);$('#photo-fit').addEventListener('click',fitPhoto);
stage.addEventListener('wheel',e=>{if(e.ctrlKey||e.metaKey)return;e.preventDefault();const box=stage.getBoundingClientRect();zoomPhoto(photoZoom*Math.exp(-e.deltaY*.002),e.clientX-box.left-box.width/2,e.clientY-box.top-box.height/2);},{passive:false});
stage.addEventListener('dblclick',e=>{e.preventDefault();const box=stage.getBoundingClientRect();zoomPhoto(photoZoom>1?1:2.5,e.clientX-box.left-box.width/2,e.clientY-box.top-box.height/2);});
function pinch(){const points=[...photoPointers.values()];return points.length<2?null:{distance:Math.hypot(points[0].x-points[1].x,points[0].y-points[1].y),x:(points[0].x+points[1].x)/2,y:(points[0].y+points[1].y)/2};}
stage.addEventListener('pointerdown',e=>{if(e.button!==0&&e.pointerType==='mouse')return;photoPointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(photoPointers.size===1){photoDragged=false;photoStartedOnImage=e.target===photoImage;}stage.setPointerCapture(e.pointerId);const pair=pinch();if(pair){pinchDistance=pair.distance;pinchMid=pair;photoDragged=true;}stage.classList.add('is-dragging');});
stage.addEventListener('pointermove',e=>{const old=photoPointers.get(e.pointerId);if(!old)return;const dx=e.clientX-old.x,dy=e.clientY-old.y;photoPointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(Math.abs(dx)+Math.abs(dy)>2)photoDragged=true;const pair=pinch();if(pair&&pinchDistance){const box=stage.getBoundingClientRect();if(pinchMid){photoX+=pair.x-pinchMid.x;photoY+=pair.y-pinchMid.y;}zoomPhoto(photoZoom*pair.distance/pinchDistance,pair.x-box.left-box.width/2,pair.y-box.top-box.height/2);pinchDistance=pair.distance;pinchMid=pair;}else if(photoZoom>1){photoX+=dx;photoY+=dy;paintPhoto();}});
function releasePhotoPointer(e){photoPointers.delete(e.pointerId);pinchDistance=0;pinchMid=null;if(!photoPointers.size)stage.classList.remove('is-dragging');}
stage.addEventListener('pointerup',releasePhotoPointer);stage.addEventListener('pointercancel',releasePhotoPointer);
stage.addEventListener('click',e=>{if(e.target===stage&&!photoStartedOnImage&&!photoDragged)photoDialog.close();});
window.addEventListener('resize',()=>{if(photoDialog.open)paintPhoto();});
const panDirections = {Left: [60, 0], Right: [-60, 0], Up: [0, 60], Down: [0, -60]};
function panPhoto(direction) {
 const [x, y] = panDirections[direction];
 photoX += x;
 photoY += y;
 paintPhoto();
}
$$('[data-photo-pan]').forEach(button => button.addEventListener('click', () => panPhoto(button.dataset.photoPan)));
photoDialog.addEventListener('keydown', event => {
 const direction = event.key.startsWith('Arrow') && event.key.slice(5);
 if (photoZoom === 1 || !Object.hasOwn(panDirections, direction) || event.ctrlKey || event.metaKey || event.altKey) return;
 event.preventDefault();
 panPhoto(direction);
});
try{const saved=Number(localStorage.getItem('repair-page-size'));if([8,10,25,50,100].includes(saved))s.pageSize=saved;}catch{}
$('#page-size').value=String(s.pageSize);
$('#page-size').addEventListener('change',e=>{const value=Number(e.target.value);if(![8,10,25,50,100].includes(value))return;s.pageSize=value;s.page=1;try{localStorage.setItem('repair-page-size',String(value));}catch{}render();announcePage();});
function notice(id, message) {
 const status = document.getElementById(id);
 if (status && status.textContent !== message) status.textContent = message;
}
function announcePage() {
 notice('page-status', 'Page ' + $('#page-number').textContent.replace(' / ', ' of ') + '. ' + $('#page-info').textContent + '.');
}
const normalizeSearch = value => value.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const searchIndex = new Map();
function indexDevice(device){
 const name=normalizeSearch(device.name);
 const modelNumbers=models(device).map(normalizeSearch);
 const aliases=(device.model_identification?.variants||[]).map(variant=>normalizeSearch(variant.name||''));
 searchIndex.set(device.id,{name,modelNumbers,terms:[name,...modelNumbers,...aliases]});
}
function listingScope(query){
 return s.scope==='auto'?(query?'all':'scored'):s.scope;
}
function availableDevices(scope){
 return data.filter(d=>(scope==='all'||chartValue(d)!==null)&&
  (!s.brand||(s.brand==='__unknown'?!d.brand:d.brand===s.brand)));
}
function searchRank(device,query){
 if(!query)return 0;
 const {name,modelNumbers}=searchIndex.get(device.id);
 if(modelNumbers.includes(query))return 0;
 return name===query?1:2;
}
function oneEditApart(first,second){
 if(first.length>second.length)return oneEditApart(second,first);
 if(second.length-first.length>1)return false;
 let i=0;
 while(i<first.length&&first[i]===second[i])i++;
 if(first.length!==second.length)return first.slice(i)===second.slice(i+1);
 if(i===first.length)return false;
 if(first.slice(i+1)===second.slice(i+1))return true;
 return first[i]===second[i+1]&&first[i+1]===second[i]&&first.slice(i+2)===second.slice(i+2);
}
function emptyResults(devices,query){
 const message='No matching devices. Try a different search or adjust the filters.';
 if(!query||s.score!==null)return message;
 if(listingScope(query)==='scored'&&availableDevices('all').some(d=>searchIndex.get(d.id).terms.some(term=>term.includes(query)))){
  return 'No matching devices with a score. <button type="button" class="subtle-button" data-scope="all">Search all devices</button>';
 }
 if(query.length<4)return message;
 const names=[...new Set(devices.filter(d=>oneEditApart(query,searchIndex.get(d.id).name)).map(d=>d.name))]
  .sort((a,b)=>a.localeCompare(b,'en',{numeric:true})).slice(0,3);
 return names.length?'No matching devices. Did you mean '+names.map(name=>
  `<button type="button" class="subtle-button" data-search-suggestion="${esc(name)}">${esc(name)}</button>`).join(' '):message;
}
function scoreMarkup(value){return `<span class="score-cell"><span class="score-badge ${grade(value)}">${num(value)}</span><span class="mini-track ${grade(value)}" aria-hidden="true"><span style="width:${Math.max(0,Math.min(100,value*10))}%"></span></span></span>`;}
function score(d){return has(d)?scoreMarkup(d.repairability_score):'<span class="missing">Not scored</span>';}
function variantEvidence(d){const entries=d.france_repairability?.sources||[];const configs=entries.map(source=>{const match=(source.name||'').match(/\(\s*(\d+(?:[.,]\d+)?)\s*GB\s*[,/+|]\s*(\d+(?:[.,]\d+)?)\s*GB\s*\)/i);if(!match)return null;const ram=Number(match[1].replace(',','.')),storage=Number(match[2].replace(',','.'));return ram<=24&&storage>=32?{ram,storage,score:source.score}:null;}).filter(Boolean);const ramDiff=new Set(configs.map(c=>c.ram)).size>1,storageDiff=new Set(configs.map(c=>c.storage)).size>1;let hint='Exact variant unverified',reason='The source information does not identify a single verified model variant for this device.';if(configs.length===entries.length&&configs.length>1&&(ramDiff||storageDiff)){const dimension=ramDiff&&storageDiff?'RAM and storage':ramDiff?'RAM':'storage';hint=ramDiff&&storageDiff?'RAM / storage differ':dimension+' differs';const scoresDiffer=new Set(entries.map(e=>e.score)).size>1;reason=`The sources list different ${dimension} configurations${scoresDiffer?' with different scores':''}. This device entry does not identify which configuration applies, so no single French index is assigned.`;}else if(d.france_repairability?.status==='conflicting'){hint='Source values disagree';reason='The source entries report different scores. Their model information does not establish one unambiguous result.';}if(hint==='Exact variant unverified'){
 const capacities=entries.flatMap(source=>[...(source.name||'').matchAll(/(\d+)\s*(?:GB|Go)\b/gi)].map(match=>Number(match[1]))).filter(value=>value>=32);
 if(new Set(capacities).size>1){hint='Storage capacity differs';reason='The sources list different storage capacities ('+[...new Set(capacities)].sort((a,b)=>a-b).join(' / ')+' GB). The matching configuration is not verified.';}
 else if(/\b5G\b/i.test(d.name)&&entries.length&&entries.every(source=>!/\b5G\b/i.test(source.name||''))){hint='5G variant unverified';reason='This device is a 5G model, but the source names do not confirm the 5G variant. A matching model number is needed to verify the score.';}
 }return{configs,hint,reason};}
function variantExplanation(d){if(!['ambiguous','conflicting'].includes(d.france_repairability?.status))return '';const evidence=variantEvidence(d);return `<div class="variant-explanation"><strong>${esc(evidence.hint)}</strong><p>${esc(evidence.reason)}</p>${evidence.configs.length>1?`<div class="variant-configurations">${evidence.configs.map(c=>`<div><span>${num(c.ram)} GB RAM / ${num(c.storage)} GB storage</span><strong>${num(c.score)} / 10</strong></div>`).join('')}</div>`:''}</div>`;}
function reportedVariantRange(d){if(d.france_repairability?.status!=='ambiguous')return null;const sources=d.france_repairability.sources||[],evidence=variantEvidence(d);if(evidence.configs.length!==sources.length||sources.length<2||sources.some(source=>source.verification==='review_needed'))return null;const values=new Map();for(const config of evidence.configs){if(!Number.isFinite(config.score)||config.score<0||config.score>10)return null;const key=config.ram+'/'+config.storage;if(values.has(key)&&values.get(key)!==config.score)return null;values.set(key,config.score);}if(values.size<2)return null;const scores=[...values.values()],low=Math.min(...scores),high=Math.max(...scores);return low<high?{low,high}:null;}
function france(d,large=false){const range=reportedVariantRange(d);if(range)return `<span class="variant-range">${num(range.low)} - ${num(range.high)}<small>By configuration</small><small class="variant-hint">${esc(variantEvidence(d).hint)}</small></span>`;const v=fr(d);if(v===null)return `<span class="missing ${['ambiguous','conflicting'].includes(d.france_repairability?.status)?'ambiguous':''}">${esc(status(d))}${['ambiguous','conflicting'].includes(d.france_repairability?.status)?`<small class="variant-hint">${esc(variantEvidence(d).hint)}</small>`:''}</span>`;return large?`<span class="large-score">${num(v)}<small> / 10</small></span>`:scoreMarkup(v);}
function chartValue(device) {
 if (s.chartSystem === 'eprel') return eprelRank(device);
 if (s.chartSystem === 'french') return fr(device);
 return has(device) ? device.repairability_score : null;
}
function chartMatch(device, bin) {
 const value = chartValue(device);
 if (value === null) return false;
 if (s.chartSystem !== 'french') return value === bin;
 return value >= bin && (bin === 9 ? value <= 10 : value < bin + 1);
}
function filterLabel(bin) {
 if (s.chartSystem === 'eprel') return `EU repairability class ${eprelClasses[bin]}`;
 if (s.chartSystem === 'french') return `French index ${bin}-${bin+1} (${bin === 9 ? 'both bounds included' : 'lower bound included'})`;
 return `iFixit score ${bin} out of 10`;
}
function chart(rows) {
 const system = s.chartSystem, french = system === 'french', eprel = system === 'eprel';
 const counts = Array.from({length: chartBins[system]}, (_, bin) => rows.filter(device => chartMatch(device, bin)).length);
 const max = Math.max(1, ...counts);
 $('#chart-title').textContent = {ifixit: 'IFIXIT SCORE DISTRIBUTION', french: 'FRENCH INDEX DISTRIBUTION', eprel: 'EU REPAIRABILITY DISTRIBUTION'}[system];
 $('#histogram').dataset.system = system;
 $('#histogram').innerHTML = counts.map((n, i) => {
  const label = eprel ? eprelClasses[i] : french ? `${i}-${i+1}` : String(i);
  const interval = eprel ? `Class ${label}` : french ? `${i} <= score ${i === 9 ? '<= 10' : '< ' + (i+1)}` : `Score ${i}`;
  return `<button class="bar-button" data-score="${i}" aria-label="${n} devices. ${label}. ${interval}. Filter by this ${eprel ? 'class' : french ? 'interval' : 'score'}." aria-pressed="${s.score === i}"><span class="bar-label">${n || ''}</span><span class="bar" style="height:${Math.max(2,n/max*52)}px"></span><span>${label}</span></button>`;
 }).join('');
 $('#chart-reset').hidden = s.score === null;
 $('#chart-hint').hidden = s.score !== null;
 $('#chart-explanation').hidden = !french && !eprel;
 $('#chart-explanation').textContent = eprel ? 'Reviewed EU models with a single published rating.' : 'Single-score matches only. Lower bound included; the 9-10 interval also includes 10.';
 $$('[data-chart-system]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.chartSystem === system)));
}
function sort(rows, query) {
 const value = {score: d => has(d) ? d.repairability_score : null, france: fr, eprel: eprelRank, name: d => d.name}[s.sort];
 return rows.sort((a, b) => {
  const rank = searchRank(a, query) - searchRank(b, query);
  if (rank) return rank;
  const av = value(a), bv = value(b);
  if (av === null && bv !== null) return 1;
  if (bv === null && av !== null) return -1;
  return (typeof av === 'string' ? av.localeCompare(bv, 'en', {numeric: true}) : (av ?? 0) - (bv ?? 0)) * s.direction
   || b.name.localeCompare(a.name, 'en', {numeric: true});
 });
}
function render(historyMode='push'){
 const focused = document.activeElement;
 const replacedControl = focused?.matches('[data-select], [data-score]');
 const query=normalizeSearch(s.query);
 const scope=listingScope(query);
 const devices=availableDevices(scope);
 const rows=query?devices.filter(d=>searchIndex.get(d.id).terms.some(term=>term.includes(query))):devices;
 chart(rows);filtered=sort(rows.filter(d=>s.score===null||chartMatch(d,s.score)),query);const pages=Math.max(1,Math.ceil(filtered.length/s.pageSize));s.page=Math.min(s.page,pages);const start=(s.page-1)*s.pageSize,visible=filtered.slice(start,start+s.pageSize);notice('result-count', num(filtered.length));
$('#device-rows').innerHTML=visible.length?visible.map(d=>`<tr class="${s.selected.includes(d.id)?'selected':''}"><td><label class="compare-toggle"><input type="checkbox" class="row-select" data-select="${d.id}" aria-label="${esc(d.name)} compare" ${s.selected.includes(d.id)?'checked':''}></label></td><td><div class="device-identity">${devicePicture(d)}<div><a class="device-name" href="${esc(deviceHref(d,'explorer'))}" data-detail="${d.id}">${esc(d.name)}</a><div class="device-sub">${esc(models(d).slice(0,2).join(' / ')||'Smartphone')}</div></div></div></td><td class="brand-cell"><span class="manufacturer">${esc(d.brand||'Not identified')}</span></td><td>${score(d)}</td><td><button class="france-value" data-detail="${d.id}"><span class="sr-only">French repairability index for ${esc(d.name)}:</span> ${france(d)} <span class="sr-only">View source evidence</span></button></td><td class="eprel-cell">${d.eprel_repairability ? `<button class="france-value" data-detail="${d.id}"><span class="sr-only">EU repairability for ${esc(d.name)}: </span>${eprelMarkup(d)}</button>` : eprelMarkup(d)}</td><td class="rubric-cell">${d.scorecard_version?`<button class="rubric-link" data-rubric="${esc(d.scorecard_version)}">v${esc(d.scorecard_version)}</button>`:'<span class="missing">-</span>'}</td><td class="action-col"><button class="row-arrow" data-detail="${d.id}" aria-label="Details for ${esc(d.name)}">${icon('arrow-up-right')}</button></td></tr>`).join(''):`<tr><td colspan="8" class="empty-state">${emptyResults(devices,query)}</td></tr>`;
$('#page-info').textContent=filtered.length?`${num(start+1)}-${num(Math.min(start+s.pageSize,filtered.length))} of ${num(filtered.length)} devices`:'0 devices';$('#page-number').textContent=`${s.page} / ${pages}`;$('#previous').disabled=s.page<=1;$('#next').disabled=s.page>=pages;$$('[aria-label="Device listing scope"] [data-scope]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.scope===scope)));$('#active-filter').hidden=s.score===null;$('#active-filter-label').textContent=s.score===null?'':`Active filter: ${filterLabel(s.score)}`;
['name','score','france','eprel'].forEach(k=>{const el=$('#sort-'+k);el.setAttribute('aria-sort',s.sort===k?(s.direction===1?'ascending':'descending'):'none');el.querySelector('button').innerHTML=(k==='name'?'DEVICE':k==='score'?'IFIXIT SCORE':k==='france'?'FRENCH INDEX':'EU REPAIRABILITY')+' '+icon(s.sort===k?(s.direction===1?'arrow-up':'arrow-down'):'arrow-down-up');});
 selection();
 icons();
 if (replacedControl) {
  const selector = focused.matches('[data-select]') ? 'data-select' : 'data-score';
  const value = CSS.escape(focused.getAttribute(selector));
  $(`[${selector}="${value}"]`)?.focus({preventScroll: true});
 }
 writeRoute(historyMode);
}
function selection() {
 const count = s.selected.length;
 const description = count + (count === 1 ? ' device' : ' devices');
 $('#nav-selection').textContent = count;
 $('#selection-bar').hidden = count === 0;
 $('#selected-count').textContent = description;
 $('#selected-names').textContent = s.selected.map(id => find(id)?.name).filter(Boolean).join(', ');
 if (count || $('#comparison-status').textContent) notice('comparison-status', description + ' selected for comparison.');
}
const viewLabels = {explorer: 'Device explorer', comparison: 'Comparison', method: 'Scoring methodology', about: 'About this project'};
function updateTitle() {
 let title = viewLabels[s.view];
 if (s.view === 'comparison' && s.compareMode === 'rubrics') title = 'Compare scoring rubrics';
 if (s.view === 'method' && s.methodSystem === 'french') title = 'French repairability methodology';
 if (s.view === 'method' && s.methodSystem === 'eprel') title = 'EU repairability methodology';
 if (activeDevice) title = data.find(device => device.title === activeDevice)?.name || title;
 document.title = 'Repair Scores - ' + title;
}
function focusView() {
 const heading = $('#' + s.view + '-view h1');
 heading.tabIndex = -1;
 heading.focus();
}
function view(v, resetScroll = true) {
 const changed = s.view !== v;
 s.view = v;
 Object.keys(viewLabels).forEach(name => $('#' + name + '-view').hidden = v !== name);
 $$('[data-view]').forEach(button => {
  const current = button.dataset.view === v;
  button.classList.toggle('active', current);
  if (current) button.setAttribute('aria-current', 'page');
  else button.removeAttribute('aria-current');
 });
 $('#breadcrumb').textContent = viewLabels[v];
 if (v === 'comparison') comparison();
 if (v === 'method') showRubric();
 selection();
 icons();
 updateTitle();
 if (resetScroll) {
  window.scrollTo({top: 0, behavior: 'instant'});
  if (changed) focusView();
 }
 writeRoute();
}
function select(id, checked) {
 if (checked && s.selected.length >= 3 && !s.selected.includes(id)) {
  notice('selection-status', 'You can compare up to three devices.');
  render();
  return;
 }
 notice('selection-status', '');
 s.selected = checked ? [...new Set([...s.selected, id])] : s.selected.filter(item => item !== id);
 render();
 if (s.view === 'comparison') {
  comparison();
  const next = $('[data-remove]');
  if (next) next.focus();
  else focusView();
 }
 writeRoute();
}
function comparison(){updateTitle();const rubricMode=s.compareMode==='rubrics';$('#comparison-view .eyebrow').textContent=rubricMode?'SCORING RUBRIC COMPARISON':'DEVICE COMPARISON';$('#comparison-content').hidden=rubricMode;$('#rubric-comparison').hidden=!rubricMode;$('#comparison-title').textContent=rubricMode?'Compare scoring rubrics.':'Your device comparison.';$('#comparison-description').textContent=rubricMode?'Compare criteria, revision notes and factors not considered.':'Compare up to three devices, with separate scores and original sources.';$('#comparison-view .page-heading [data-explorer]').hidden=rubricMode;$$('[data-compare-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.compareMode===s.compareMode)));if(rubricMode){showRubricComparison();return;}const selected=s.selected.map(find).filter(Boolean);const differing=new Set(selected.filter(has).map(d=>d.scorecard_version||'unknown')).size>1;$('#comparison-content').innerHTML=selected.length?`${comparisonContext(selected)}<div class="compare-grid">${selected.map(d=>`<article class="compare-card"><div class="compare-top">${devicePicture(d,'comparison')}<button data-remove="${d.id}" aria-label="${esc(d.name)} remove from comparison">${icon('x')}</button></div><h2>${esc(d.name)}</h2><p class="device-sub">${esc(d.brand||'Manufacturer not identified')} / ${esc(models(d).join(', ')||'No verified model number')}</p><div class="score-block"><label>IFIXIT SCORE</label><div class="large-score">${has(d)?`${num(d.repairability_score)}<small> / 10</small>`:'-'}</div><p class="small-muted">Rubric ${esc(d.scorecard_version?'v'+d.scorecard_version:'not specified')}</p>${differing&&has(d)?'<p class="rubric-caution">Different rubric versions are used in this comparison.</p>':''}</div><div class="score-block"><label>FRENCH REPAIRABILITY INDEX</label>${france(d,true)}</div><div class="score-block"><label>EU REPAIRABILITY</label>${eprelMarkup(d,true)}</div><div class="score-block"><label>TEARDOWNS</label>${num(d.teardown_urls?.length||0)} linked</div><button class="button" data-detail="${d.id}">Details & sources ${icon('arrow-up-right')}</button></article>`).join('')}</div><button class="button compare-rubric-link" data-rubric-compare>Compare scoring rubrics ${icon('arrow-right')}</button><p class="compare-disclaimer">Check the methods and rubric versions when comparing devices. The scores are not averaged together.</p>`:`<div class="compare-empty">${icon('columns-3')}<h2>Which devices would you like to compare?</h2><p>Use the checkboxes in the explorer to select up to three devices.</p><button class="button primary" data-explorer>Open device explorer ${icon('arrow-right')}</button></div>`;icons();}
function sourceEvidence(source){const checked=source.verification==='sheet_checked';const mismatch=checked&&source.catalogue_score!==undefined&&source.catalogue_score!==source.score;return `<a class="source-link" href="${url(source.url)}">${esc(source.name||source.title||'Original source')} ↗<small>${checked?'Calculation sheet':'Catalogue-reported index'}: ${num(source.score)} / 10${source.last_updated?' / Source date: '+esc(source.last_updated):''}</small></a>${source.verification==='review_needed'?`<div class="source-discrepancy"><strong>Calculation sheet requires review</strong><p>${esc(source.review_reason||'The previously reviewed source changed. No unverified device score is assigned.')}</p></div>`:''}${mismatch?`<div class="source-discrepancy"><strong>Catalogue and calculation sheet disagree</strong><p>The catalogue field reports ${num(source.catalogue_score)} / 10. The attached calculation sheet reports ${num(source.calculation_total)} / 100, rounded to ${num(source.score)} / 10. Both values are retained; the sheet result is shown above.</p><a href="${url(source.calculation_sheet_url)}">View the calculation sheet ↗</a></div>`:''}${checked&&source.criterion_scores?`<details class="device-french-breakdown"><summary>Calculation-sheet criteria</summary>${source.criterion_scores.map((value,i)=>`<div><span>${esc(frenchMethod?.criteria[i]?.name||'Criterion '+(i+1))}</span><strong>${num(value)} / 20</strong></div>`).join('')}<p>Published total: ${num(source.calculation_total)} / 100. Displayed criterion values may be rounded; the published total is used.</p></details>`:''}`;}
function selectMethodSystem(system){s.methodSystem=system;$('#ifixit-rubric-panel').hidden=system!=='ifixit';$('#french-rubric-panel').hidden=system!=='french';$('#eprel-rubric-panel').hidden=system!=='eprel';$$('[data-method-system]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.methodSystem===system)));if(system==='french')renderFrenchMethod();updateTitle();writeRoute();}
function renderFrenchMethod(){if(!frenchMethod)return;$('#french-method-content').innerHTML=`<div class="french-method-heading"><div><h2 id="french-method-title">French smartphone criteria</h2><p>Order of 29 December 2020 / historical score out of 10</p></div><span class="method-edition">Calculation grid ${esc(frenchMethod.grid_version?'V'+frenchMethod.grid_version:'edition not declared')}</span></div><p class="french-method-intro">${frenchMethod.criteria.length} criteria contribute up to ${num(frenchMethod.maximum||100)} points in total. Divide by ${num(frenchMethod.divisor||10)}, then round to one decimal place. Each subcriterion below is scored out of 10 and multiplied by its coefficient.</p>${frenchMethod.grid_source?`<a class="rubric-source" href="${url(frenchMethod.grid_source)}">Download the current calculation grid ↗</a>`:''}<div class="french-criteria-list">${frenchMethod.criteria.map(c=>`<article class="french-criterion"><div class="french-criterion-heading"><h3>${esc(c.id)}. ${esc(c.name)}</h3><span>${c.maximum} points / ${c.weight}%</span></div><p>${esc(c.description||'See the source wording below.')}</p>${c.source_name?`<details class="french-source-wording"><summary>Original source wording</summary><p lang="fr">${esc(c.source_name)}</p>${c.subcriteria.filter(sub => sub.source_name).map(sub => `<p lang="fr">${esc(sub.source_name)}</p>`).join('')}</details>`:''}<div class="french-subcriteria">${c.subcriteria.map(sub=>`<div><span><strong>${esc(sub.id)}</strong> ${esc(sub.name)}</span><span>× ${num(sub.coefficient)}</span></div>`).join('')}</div></article>`).join('')}</div><div class="french-parts-note"><strong>Parts lists</strong><p>List 2 contains the priority parts: battery, display, front and rear cameras, and charger. List 1 covers other essential parts such as connectors, motherboard, buttons, microphone and speaker. The official smartphone text defines the complete lists and scoring thresholds.</p></div><section class="french-history"><h3>Versions and legal history</h3><p>No annual or monthly smartphone-criteria series was identified in the official sources checked. The legal instrument and calculation-workbook edition are recorded separately. Guidance V3.0 is a guidance-document edition, not a device scoring-rubric version.</p>${frenchMethod.history.map(h=>`<div><strong>${esc(h.date)}</strong><p>${esc(h.event)}</p></div>`).join('')}<p class="french-system-note">The newer EU repairability class is not converted into this French score. Imported French records are not assigned a legal edition solely from their publication date.</p></section>${frenchMethod.grid_revisions?.length?`<section class="french-history"><h3>Automatically checked calculation-grid editions</h3><p>Workbook editions and changes to the scoring worksheets are retained as source snapshots. An observation date is not assumed to be a legal effective date or assigned to a device.</p>${frenchMethod.grid_revisions.map(revision=>`<details class="french-source-wording"><summary>${esc(revision.version?'Workbook V'+revision.version:'Unnumbered workbook')} / observed ${esc(revision.observed_on)} / ${esc(revision.sha256.slice(0,10))}</summary><a href="${url(revision.source_url)}">Source calculation grid</a>${revision.criteria.map(c=>`<p>${esc(c.source_name||c.name)}: ${num(c.maximum)} points</p>`).join('')}</details>`).join('')}</section>`:''}<section class="french-method-sources"><h3>Official sources</h3>${frenchMethod.sources.map(source=>`<a href="${url(source.url)}">${esc(source.label)} ↗</a>`).join('')}<p>Methodology snapshot date: ${esc(frenchMethod.checked_on||'unavailable')}. English summaries are provided for readability; the French legal text governs.</p></section>`;}
function detail(id,navigate=true){const d=find(id);if(!d)return;activeDevice=d.title;updateTitle();const sources=d.france_repairability?.sources||[],variants=(d.model_identification?.variants||[]).filter(v=>v.name);$('#detail-content').innerHTML=`<div class="detail-head"><span>DEVICE DETAILS / SOURCES</span><button class="close-button" id="close-detail" aria-label="Close details">${icon('x')}</button></div><div class="detail-body">${devicePicture(d,'detail')}<h2 id="detail-title">${esc(d.name)}</h2><a class="device-permalink" href="${esc(deviceHref(d))}" data-copy-link>Copy device link ${icon('link')}</a><p class="inline-status" id="copy-status" role="status"></p><div class="device-sub">${esc(d.brand||'Manufacturer not identified')}</div><div class="detail-scores"><div><label>IFIXIT SCORE</label><div class="large-score">${has(d)?`${num(d.repairability_score)}<small> / 10</small>`:'-'}</div><p>${has(d)?'Rubric '+esc(d.scorecard_version?'v'+d.scorecard_version:'not specified'):'No score available'}</p></div><div><label>FRENCH REPAIRABILITY INDEX</label>${france(d,true)}<p>Separate assessment method</p></div><div class="eprel-detail-rating"><label>EU REPAIRABILITY</label>${eprelMarkup(d,true)}</div></div><div class="data-note">${icon('info')}<p>Missing data does not indicate poor repairability. Each rating reflects the method used by its source.</p></div>${images[d.title]?`<div class="detail-section image-source"><p>Device image: <a href="${url(d.link)}">iFixit / image credits</a></p></div>`:''}<div class="detail-section"><h3>Model identification</h3><p>${models(d).length?esc(models(d).join(', ')):'No verified model numbers in the dataset.'}</p>${variants.length?`<p style="margin-top:10px">${variants.slice(0,30).map(v=>esc(v.name)).join('<br>')}</p>`:''}</div><div class="detail-section"><h3>French index / Source evidence</h3><p>${fr(d)!==null?'Unambiguous model match; source scores agree.':esc(status(d))+'. No unverified score is displayed.'}</p>${variantExplanation(d)}${sources.map(sourceEvidence).join('')}</div>${eprelEvidence(d)}<div class="detail-section"><h3>Teardowns & guides</h3>${d.teardown_urls?.length?d.teardown_urls.map(t=>`<a class="source-link" href="${url(t.url)}">${esc(t.title)} ↗<small>${esc(t.difficulty||'Difficulty not specified')}</small>${(t.tags||[]).map(tag=>`<span class="tag">${esc({starred:'Featured',user_contributed:'Community',archived:'Archived'}[tag]||tag)}</span>`).join('')}</a>`).join(''):'<p>No teardown links are available in the dataset.</p>'}</div><a class="button primary" href="${url(d.link)}">View device on iFixit ${icon('arrow-up-right')}</a></div>`;icons();if(!$('#detail-dialog').open)$('#detail-dialog').showModal();if(navigate)writeRoute('push',true);$('#close-detail').addEventListener('click',closeDetail);}
function rubricSource(v){return `<a class="rubric-source" href="https://www.ifixit.com/Wiki/Repairability_Scoring_Rubric_v${encodeURIComponent(v)}">Original rubric v${esc(v)} ${icon('arrow-up-right')}</a>`;}
function rubricItems(key,v){return rubric?.[key]?.find(entry=>entry.version===v)?.items||[];}
function readableRubric(text) {
 return esc(text.replace(/\bOEM\b/g, 'original equipment manufacturer (OEM)')
  .replace('Gating function for full credit on service manual, parts availability',
   'Required for full points for the service manual and the availability of spare parts')
  .replace(/\bN\/A\b/g, 'Not applicable'));
}
function sourceList(items,empty){return items.length?`<ul class="rubric-list">${items.map(item=>`<li>${readableRubric(item)}</li>`).join('')}</ul>`:`<p class="rubric-empty">${empty}</p>`;}
function showRubric(){if(!rubric)return;writeRoute();const v=$('#rubric-version').value;$('#rubric-content').innerHTML=rubric.criteria.filter(c=>c.included?.[rubric.versions.indexOf(v)]).map(c=>`<div class="criterion-row"><div><strong>${esc(c.name)}</strong><p>${readableRubric(c.notes?.[v]||'')}</p></div><span>${readableRubric(c.weights?.[v]||'See source')}</span></div>`).join('')+`<section class="rubric-extra"><h3>Revision notes for v${esc(v)}</h3>${sourceList(rubricItems('revisions',v),'No revision notes listed in the source snapshot.')}</section><section class="rubric-extra"><h3>Factors not considered</h3>${sourceList(rubricItems('factors_not_considered',v),'No factors listed in the source snapshot.')}</section>`+rubricSource(v);icons();}
function criterion(c,v){const included=!!c.included?.[rubric.versions.indexOf(v)];return {included,weight:included?(c.weights?.[v]||'See source'):'Not included',note:included?(c.notes?.[v]||''):''};}
function showRubricComparison(){writeRoute();if(!rubric){$('#rubric-diff').innerHTML='<p class="rubric-empty">Rubric data is not available yet.</p>';return;}const a=$('#rubric-left').value,b=$('#rubric-right').value;if(!a||!b)return;const rows=rubric.criteria.map(c=>({name:c.name,a:criterion(c,a),b:criterion(c,b)})).filter(row=>row.a.included||row.b.included);const changed=rows.filter(row=>JSON.stringify(row.a)!==JSON.stringify(row.b)).length;
const same=a===b;const summary=same?'The same version is selected on both sides.':changed?`${changed} ${changed===1?'criterion differs':'criteria differ'} in inclusion, weight or notes. Changed rows are labelled below.`:'Criterion weights and notes are unchanged in this dataset. Check the revision notes below for changes to the scoring method.';
notice('rubric-status', summary);
const revisions=[a,b].map(v=>`<article class="rubric-release"><h3>v${esc(v)}</h3><h4>Revision notes</h4>${sourceList(rubricItems('revisions',v),'No revision notes listed in the source snapshot.')}<h4>Factors not considered</h4>${sourceList(rubricItems('factors_not_considered',v),'No factors listed in the source snapshot.')}${rubricSource(v)}</article>`).join('');
const ai=rubric.versions.indexOf(a),bi=rubric.versions.indexOf(b);const between=rubric.versions.slice(Math.min(ai,bi)+1,Math.max(ai,bi));
$('#rubric-diff').innerHTML=`<p class="rubric-summary">${esc(summary)}</p><div class="rubric-diff-scroll" role="region" aria-label="Rubric comparison table" tabindex="0"><table class="rubric-diff-table"><caption class="sr-only">Rubric criteria for versions ${esc(a)} and ${esc(b)}</caption><thead><tr><th>CRITERION</th><th>v${esc(a)}</th><th>v${esc(b)}</th></tr></thead><tbody>${rows.map(row=>{const diff=JSON.stringify(row.a)!==JSON.stringify(row.b);return `<tr class="${diff?'criterion-changed':''}"><th scope="row">${esc(row.name)}${diff?'<span class="change-label">Changed</span>':''}</th><td><strong>${readableRubric(row.a.weight)}</strong><p>${readableRubric(row.a.note)}</p></td><td><strong>${readableRubric(row.b.weight)}</strong><p>${readableRubric(row.b.note)}</p></td></tr>`;}).join('')}</tbody></table></div><div class="rubric-release-grid">${revisions}</div>${between.length?`<details class="intervening-revisions"><summary>Revision notes for ${between.length} intervening ${between.length===1?'version':'versions'}</summary>${between.map(v=>`<section><h3>v${esc(v)}</h3>${sourceList(rubricItems('revisions',v),'No revision notes listed in the source snapshot.')}</section>`).join('')}</details>`:''}`;icons();}
function compareRubrics(){const versions=[...new Set(s.selected.map(find).map(d=>d?.scorecard_version).filter(v=>rubric?.versions.includes(v)))].sort((a,b)=>rubric.versions.indexOf(a)-rubric.versions.indexOf(b));if(versions.length>1){$('#rubric-left').value=versions[0];$('#rubric-right').value=versions[versions.length-1];}else if(s.view==='method'&&rubric){const current=$('#rubric-version').value;const index=rubric.versions.indexOf(current);$('#rubric-left').value=rubric.versions[Math.max(0,index-1)];$('#rubric-right').value=current;}s.compareMode='rubrics';view('comparison');}
function exportCsv(){const rows=[['Device','Manufacturer','iFixit score','French repairability index','French index status','Rubric','iFixit source','EU repairability class','EU repairability index (out of 5)','EU repairability status','EPREL model numbers','EPREL sources','EPREL attribution'],...filtered.map(d=>[d.name,d.brand||'',has(d)?d.repairability_score:'',fr(d)??'',d.france_repairability?.status||'',d.scorecard_version||'',d.link,
  eprelClasses[eprelRank(d)] || '',
  eprelRank(d) === null ? '' : d.eprel_repairability.index.toFixed(2),
  d.eprel_repairability?.status || 'not_found',
  [...new Set(d.eprel_repairability?.sources?.map(source => source.model_number))].join(' | '),
  d.eprel_repairability?.sources?.map(source => source.source_url).join(' | ') || '',
  d.eprel_repairability ? 'EPREL, European Commission' : ''
 ])];const csv='\uFEFF'+rows.map(row=>row.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(',')).join('\r\n'),href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=href;a.download='repair-scores.csv';a.click();setTimeout(()=>URL.revokeObjectURL(href),1000);notice('export-status', `${num(filtered.length)} devices exported.`);}
document.addEventListener('click',e=>{const copy=e.target.closest('[data-copy-link]');if(copy){e.preventDefault();if(navigator.clipboard)navigator.clipboard.writeText(copy.href).then(()=>notice('copy-status', 'Device link copied.')).catch(()=>notice('copy-status', 'Copy the device link from the address bar.'));else notice('copy-status', 'Copy the device link from the address bar.');return;}
const t=e.target.closest('button,a[data-detail]');if(!t)return;if(t.matches('a[data-detail]')){if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;e.preventDefault();}const wasApplying=applyingRoute;applyingRoute=true;try{if(t.dataset.methodSystem){if(s.view!=='method')view('method');selectMethodSystem(t.dataset.methodSystem);}if(t.dataset.chartSystem){s.chartSystem=t.dataset.chartSystem;s.score=null;s.page=1;if(s.sort!=='name'){s.sort=scoreColumns[s.chartSystem];s.direction=-1;}render();}if(t.dataset.image)showPhoto(t.dataset.image);if(t.dataset.view)view(t.dataset.view);if(t.dataset.compareMode){s.compareMode=t.dataset.compareMode;comparison();writeRoute();}if(t.hasAttribute('data-rubric-compare'))compareRubrics();if(t.hasAttribute('data-explorer'))view('explorer');if(t.hasAttribute('data-method'))view('method');if(t.dataset.detail){
 detailTrigger = t;
 detail(t.dataset.detail);
}if(t.dataset.remove)select(t.dataset.remove,false);if(t.dataset.rubric){view('method');if(rubric?.versions.includes(t.dataset.rubric)){$('#rubric-version').value=t.dataset.rubric;showRubric();}}if(t.dataset.searchSuggestion){
 const search=$('#search');search.value=t.dataset.searchSuggestion;s.query=search.value;s.page=1;render();search.focus();
}if(t.dataset.scope){
 const fromEmptyState=Boolean(t.closest('.empty-state'));
 s.scope=t.dataset.scope;s.page=1;render();
 if(fromEmptyState)$('#search').focus();
}if(t.dataset.score!==undefined){const v=Number(t.dataset.score);s.score=s.score===v?null:v;s.page=1;render();}if(t.dataset.sort){const key=t.dataset.sort;s.direction=s.sort===key?-s.direction:key==='name'?1:-1;s.sort=key;s.page=1;render();}}finally{applyingRoute=wasApplying;}writeRoute('push',Boolean(t.dataset.detail));});
document.addEventListener('change',e=>{if(e.target.matches('[data-select]'))select(e.target.dataset.select,e.target.checked);});$('#search').addEventListener('input',e=>{s.query=e.target.value;s.page=1;render('replace');});$('#brand').addEventListener('change',e=>{s.brand=e.target.value;s.page=1;render();});$('#reset').addEventListener('click',()=>{s.query='';s.brand='';s.score=null;s.scope='auto';s.page=1;$('#search').value='';$('#brand').value='';render();});function clearScoreFilter(){s.score=null;s.page=1;render();}
$('#chart-reset').addEventListener('click', () => {
 clearScoreFilter();
 $('[data-chart-system][aria-pressed="true"]').focus();
});
$('#clear-score-filter').addEventListener('click',()=>{
 clearScoreFilter();
 $('#search').focus();
});function movePage(delta, event) {
 s.page += delta;
 render();
 announcePage();
 if (event.currentTarget.disabled) $(delta > 0 ? '#previous' : '#next').focus();
}
$('#previous').addEventListener('click', event => movePage(-1, event));
$('#next').addEventListener('click', event => movePage(1, event));
$('#clear-selection').addEventListener('click', () => {
 s.selected = [];
 notice('selection-status', '');
 render();
 $('#search').focus();
});$('#open-comparison').addEventListener('click',()=>{s.compareMode='devices';view('comparison');});$('#export').addEventListener('click',exportCsv);$('#rubric-version').addEventListener('change',showRubric);$('#rubric-left').addEventListener('change',showRubricComparison);$('#rubric-right').addEventListener('change',showRubricComparison);
document.addEventListener('keydown', event => {
 if (event.defaultPrevented || !event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey
     || event.key.toLowerCase() !== 'f' || $('#detail-dialog').open || photoDialog.open) return;
 event.preventDefault();
 view('explorer');
 $('#search').focus();
});
function theme(value){document.documentElement.dataset.theme=value;$('#theme').innerHTML=icon(value==='dark'?'sun':'moon');$('#theme').setAttribute('aria-label',value==='dark'?'Switch to light theme':'Switch to dark theme');icons();}try{theme(localStorage.getItem('repair-theme')||'light');}catch{theme('light');}$('#theme').addEventListener('click',()=>{const next=document.documentElement.dataset.theme==='dark'?'light':'dark';theme(next);try{localStorage.setItem('repair-theme',next);}catch{}});
const detailDialog=$('#detail-dialog');
let detailTrigger = null;
detailDialog.addEventListener('close', () => {
 const trigger = detailTrigger;
 detailTrigger = null;
 if (trigger?.isConnected && trigger.getClientRects().length) {
  trigger.focus();
  return;
 }
 if (trigger) {
  const replacement = $$('[data-detail]').find(control =>
   control.dataset.detail === trigger.dataset.detail && control.className === trigger.className
   && control.getClientRects().length);
  if (replacement) {
   replacement.focus();
   return;
  }
 }
 focusView();
});
function routeParams(view=s.view){
 const params=new URLSearchParams();
 const set=(key,value,defaultValue)=>{if(value!==defaultValue&&value!==null&&value!=='')params.set(key,String(value));};
 set('view',view,'explorer');set('q',s.query,'');set('brand',s.brand,'');set('scope',s.scope,'auto');set('system',s.chartSystem,'ifixit');set('score',s.score,null);set('sort',s.sort,'score');set('direction',s.direction,-1);set('page',s.page,1);if(view==='explorer')params.set('size',String(s.pageSize));
 s.selected.map(find).filter(Boolean).forEach(d=>params.append('compare',d.title));
 set('mode',s.compareMode,'devices');set('method',s.methodSystem,'ifixit');
 if(view==='method'&&rubric)set('rubric',$('#rubric-version').value,rubric.versions.at(-1));
 if(view==='comparison'&&s.compareMode==='rubrics'){set('left',$('#rubric-left').value,'');set('right',$('#rubric-right').value,'');}
 if(activeDevice)params.set('device',activeDevice);
 return params;
}
function routeHref(params){return location.pathname+(params.size?'?'+params.toString():'');}
function deviceHref(d,view){const params=routeParams(view);params.set('device',d.title);return routeHref(params);}
function writeRoute(mode='push',deviceEntry=false){
 if(!routeReady||applyingRoute)return;
 const href=routeHref(routeParams());
 if(href===location.pathname+location.search)return;
 history[mode==='replace'?'replaceState':'pushState']({deviceEntry},'',href);
}
function applyRoute(){
 if(!routeReady)return;
 const previousView = s.view;
 const detailWasOpen = detailDialog.open;
 applyingRoute=true;
 try{
  const p=new URLSearchParams(location.search),choice=(key,values,fallback)=>values.includes(p.get(key))?p.get(key):fallback;
  const nextView = choice('view',['explorer','comparison','method','about'],'explorer');
  s.query=(p.get('q')||'').slice(0,300);s.brand=choice('brand',[...$('#brand').options].map(o=>o.value),'');s.scope=choice('scope',['all','scored'],'auto');s.chartSystem=choice('system',Object.keys(chartBins),'ifixit');
  const bin=Number(p.get('score'));s.score=p.has('score')&&Number.isInteger(bin)&&bin>=0&&bin<chartBins[s.chartSystem]?bin:null;
  s.sort=choice('sort',['name',...Object.values(scoreColumns)],'score');s.direction=p.get('direction')==='1'?1:-1;
  const size=Number(p.get('size'));if(nextView==='explorer'&&[8,10,25,50,100].includes(size))s.pageSize=size;
  const page=Number(p.get('page'));s.page=Number.isSafeInteger(page)&&page>0?page:1;
  s.selected=[...new Set(p.getAll('compare'))].map(title=>data.find(d=>d.title===title)?.id).filter(Boolean).slice(0,3);
  s.compareMode=choice('mode',['devices','rubrics'],'devices');s.methodSystem=choice('method',Object.keys(chartBins),'ifixit');
  $('#search').value=s.query;$('#brand').value=s.brand;$('#page-size').value=String(s.pageSize);
  if(rubric){for(const [key,id,fallback] of [['rubric','rubric-version',rubric.versions.at(-1)],['left','rubric-left',rubric.versions.includes('2.3')?'2.3':rubric.versions[Math.max(0,rubric.versions.length-2)]],['right','rubric-right',rubric.versions.includes('2.4')?'2.4':rubric.versions.at(-1)]])$('#'+id).value=rubric.versions.includes(p.get(key))?p.get(key):fallback;}
  render();view(nextView,false);selectMethodSystem(s.methodSystem);
  const device=data.find(d=>d.title===p.get('device'));
  if(device)detail(device.id,false);
  else {
   activeDevice = null;
   updateTitle();
   if (detailWasOpen) detailDialog.close();
   else if (previousView !== s.view) focusView();
  }
 }finally{applyingRoute=false;}
 writeRoute('replace');
}
let detailBackPending=false;
function closeDetail(){
 if(detailBackPending)return;
 if(history.state?.deviceEntry){
  // Keep the list inert until popstate restores it.
  detailBackPending=true;
  history.back();
  return;
 }
 activeDevice=null;
 updateTitle();
 writeRoute('replace');
 detailDialog.close();
}
window.addEventListener('popstate',()=>{
 detailBackPending=false;
 applyRoute();
});
detailDialog.addEventListener('cancel',event=>{
 event.preventDefault();
 closeDetail();
});
detailDialog.addEventListener('click',event=>{
 if(event.target!==detailDialog)return;
 const {left,right,top,bottom}=detailDialog.getBoundingClientRect();
 if(event.clientX<left||event.clientX>right||event.clientY<top||event.clientY>bottom)closeDetail();
});
function comparisonContext(selected){
 const scored=selected.filter(has),versions=[...new Set(scored.map(d=>d.scorecard_version).filter(Boolean))];
 if(scored.length<2)return '';
 const unknown=scored.some(d=>!d.scorecard_version);
 if(versions.length<2&&!unknown)return '';
 const changes=rubric&&versions.length>1?rubric.criteria.filter(c=>new Set(versions.map(v=>JSON.stringify(criterion(c,v)))).size>1):[];
 return `<aside class="comparison-context" aria-label="Score comparability"><strong>${versions.length>1?'These iFixit scores use different rubric versions.':'An iFixit rubric version is missing.'}</strong><p>${versions.length>1?'The same number can reflect different requirements. Compare criteria before ranking these devices.':'Full comparability cannot be established without the rubric version.'}${unknown&&versions.length>1?' At least one device also has no recorded rubric version.':''}</p>${changes.length?`<ul>${changes.slice(0,4).map(c=>`<li><strong>${esc(c.name)}</strong>: ${versions.map(v=>{const value=criterion(c,v);return `v${esc(v)}: ${esc(value.weight)}`;}).join(' / ')}${new Set(versions.map(v=>criterion(c,v).weight)).size===1?' (scoring notes differ)':''}</li>`).join('')}</ul>`:versions.length>1?`<details class="comparison-revisions"><summary>What changed between these versions?</summary>${versions.map(v=>`<h3>v${esc(v)}</h3>${sourceList(rubricItems('revisions',v),'No revision notes are available in this snapshot.')}`).join('')}</details>`:''}<button class="button" data-rubric-compare>Compare scoring rubrics ${icon('arrow-right')}</button></aside>`;
}
async function loadDatasetStatus(){
 const label=$('#dataset-updated'),note=$('#dataset-freshness');
 try{
  const response=await fetch('data-status.json',{cache:'no-cache'});if(!response.ok)throw Error();const meta=await response.json(),date=new Date(meta.updated_at);
  if(!meta.updated_at||!Number.isFinite(date.getTime())||date.getTime()>Date.now()+300000)throw Error();
  label.textContent='Updated '+new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(date);
  label.dateTime=date.toISOString();label.title='Last published dataset change: '+date.toISOString()+' (UTC)';
 }catch{label.textContent='Update date unavailable';note.hidden=false;note.textContent='The last dataset change date could not be verified.';}
}
async function init(){const eprelSnapshot=loadEprelSnapshot();fetch('french-method.json',{cache:'no-cache'}).then(r=>{if(!r.ok)throw Error();return r.json();}).then(value=>{frenchMethod=value;renderFrenchMethod();}).catch(()=>{$('#french-method-content').textContent='French methodology could not be loaded. Please reload the page.';});try{const imageResponse=await fetch('images.json',{cache:'no-cache'});if(imageResponse.ok)images=await imageResponse.json();}catch{}try{const res=await fetch('devices_with_scores.json',{cache:'no-cache'});if(!res.ok)throw Error();const json=await res.json();if(!Array.isArray(json))throw Error();applyEprelSnapshot(json,await eprelSnapshot);data=json.map((d,i)=>({...d,id:'d'+i}));data.forEach(indexDevice);$('#stat-all').textContent=num(data.length);$('#stat-scored').textContent=num(data.filter(has).length);$('#stat-france').textContent=num(data.filter(d=>fr(d)!==null).length);$('#stat-eprel').textContent=num(data.filter(d=>eprelRank(d)!==null).length);$('#nav-count').textContent=num(data.length);const brands=[...new Set(data.map(d=>d.brand).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'en'));$('#brand').innerHTML='<option value="">All manufacturers</option>'+brands.map(b=>`<option value="${esc(b)}">${esc(b)}</option>`).join('')+'<option value="__unknown">Not identified</option>';}catch{$('#device-rows').innerHTML='<tr><td colspan="8" class="empty-state" role="alert">The dataset could not be loaded. Please reload the page.</td></tr>';$('#result-count').textContent='Load error';notice('The dataset could not be loaded.');}try{const res=await fetch('rubric.json',{cache:'no-cache'});if(!res.ok)throw Error();rubric=await res.json();$('#rubric-version').innerHTML=[...rubric.versions].reverse().map(v=>`<option value="${esc(v)}">v${esc(v)}</option>`).join('');const options=[...rubric.versions].reverse().map(v=>`<option value="${esc(v)}">v${esc(v)}</option>`).join('');$('#rubric-left').innerHTML=options;$('#rubric-right').innerHTML=options;$('#rubric-left').value=rubric.versions.includes('2.3')?'2.3':rubric.versions[Math.max(0,rubric.versions.length-2)];$('#rubric-right').value=rubric.versions.includes('2.4')?'2.4':rubric.versions[rubric.versions.length-1];showRubric();if(s.view==='comparison')comparison();}catch{$('#rubric-content').innerHTML='<p>Rubric unavailable. The original methodology is linked above.</p>';}if(data.length){routeReady=true;applyRoute();}loadDatasetStatus();icons();}init();
})();
