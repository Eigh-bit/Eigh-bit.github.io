import { parts, type Memory } from '../lib/memory';
import { download } from './memory-files';

export const STAR = '星标';
export function topic(item: Memory) {
  return item.tags.find(t => t !== STAR) ?? '未分类';
}

export function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  return el;
}

// Coordinates measured against the two clean paintings. All titles, dates,
// controls and journal content are separate, accessible HTML.
const coast = [
  {a:330,b:500,x:212,y:411},
  {a:500,b:672,x:240,y:584},
  {a:672,b:844,x:212,y:749}
];
const lagoon = [
  {a:556,b:794,x:127,y:682},
  {a:794,b:1022,x:128,y:910},
  {a:1022,b:1248,x:127,y:1131}
];
// The painted leaf is the only surface. Both states share the same box.
// Text is live SVG and links are native HTML. No background slices change on click.
const safeInk=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const units=(c:string)=>/[WwMm@%]/.test(c)?1.15:/[A-Z]/.test(c)?.86:c.codePointAt(0)!<128?.65:1;
function shorten(s:string,budget:number){
  const a=Array.from(s);
  let size=0;
  for(let i=0;i<a.length;i++){
    size+=units(a[i]);
    if(size>budget){
      let last=i;
      size-=units(a[i]);
      while(last>0&&size+1>budget)size-=units(a[--last]);
      return a.slice(0,last).join('')+'…';
    }
  }
  return s;
}
const serif="MemorySerif, Noto Serif SC, Source Han Serif SC, Songti SC, SimSun, serif";
function label(x:number,y:number,size:number,str:string,fill='#fff9e9',family=serif,anchor='start',weight=600){
  return `<text x="${x}" y="${y}" fill="${fill}" font-family="${family}" font-weight="${weight}" font-size="${size}" text-anchor="${anchor}">${safeInk(str)}</text>`;
}
function openMark(x:number,y:number,size:number){
  return `<path transform="translate(${x} ${y}) scale(${size/20})" d="M-7 7 7 -7 M-5 -7H7V5" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>`;
}
function summary(item:Memory){
  const bits=parts(item.body);
  const url=bits.find(p=>p.href)?.href;
  let host='';
  if(url)host=new URL(url).hostname;
  const note=bits.filter(p=>!p.href).map(p=>p.text).join(' ').replace(/\s+/g,' ').trim();
  const service=host==='pan.quark.cn'?'打开网盘':host.endsWith('pkupuzzle.art')?'打开谜题':'打开链接';
  return {note,url,service};
}
function inkCard(item:Memory,slot:number,mobile:boolean){
  const g=(mobile?lagoon:coast)[slot];
  const w=mobile?941:1585,h=g.b-g.a;
  const y=(mobile?[690,916,1139]:[414,585,756])[slot]-g.a;
  const dateX=mobile?229:g.x+110;
  const divide=mobile?314:g.x+214;
  const titleX=mobile?350:g.x+253;
  const tone=item.tags.includes('星标')?'#ffdb93':'#fff9ed';
  const note=summary(item).note;
  const tag=shorten(topic(item),mobile?6:5);
  const name=shorten(item.title,mobile?10.8:13.25);
  const approx=Array.from(name).reduce((n,c)=>n+units(c),0);
  const arrowX=mobile?874:1304;
  const titleSz=mobile?43:41;
  const tagX=mobile?titleX:Math.min(1118,titleX+Math.ceil(approx*titleSz)+42);
  const tagY=mobile?y+48:y+8;
  const tagWidth=Array.from(tag).reduce((n,c)=>n+units(c),0)*(mobile?32:24);
  const clipX=Math.min(1210,tagX+tagWidth+(mobile?30:26));
  const count=item.attachments?.length||0;
  const digit='Georgia, Times New Roman, serif';
  let detail='';
  if(count && (mobile||clipX<1180))detail=`<g transform="translate(${clipX} ${tagY-(mobile?23:16)}) scale(${mobile?1.15:.83})" fill="none" stroke="#d6e8da" stroke-width="1.55" stroke-linecap="round"><path d="m20 11-9 9a6 6 0 0 1-8.5-8.5L12 2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8L14 6"/></g>`+label(clipX+(mobile?32:23),tagY,mobile?27:17,String(count),'#d7e2cf',digit,'start',400);
  const copy=mobile?'':note?label(titleX,y+37,23,caption(item),'#d9ebe4',serif,'start',500):'';
  const route=(mobile?['M16 162 Q54 104 127 126','M10 166 Q55 93 128 116','M12 149 Q52 84 127 109']:['M83 161 C106 99 154 68 212 81','M62 146 C110 81 170 73 240 84','M108 133 C111 101 146 58 212 77'])[slot];
  const light=(r:number)=>`<circle class="sap" opacity="0" r="${r}" fill="#fffbd8" style="offset-path:path('${route}')"/>`;
  const flag=item.tags.includes('星标')?label(mobile?174:g.x+41,y-18,mobile?24:18,'✦','#ffe49b','Georgia,serif','middle',400):'';
  return `<svg xmlns="http://www.w3.org/2000/svg" class="inscription ${mobile?'small':'wide'}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
    ${light(mobile?4:3)}${light(mobile?2.4:1.6)}
    ${flag}${label(dateX,y-1,mobile?59:50,item.date.slice(8),tone,digit,'middle',400)}
    ${label(dateX,y+(mobile?35:32),mobile?31:24,item.date.slice(0,7).replace('-','.'),'#e0eee6',digit,'middle',400)}
    <path d="M${divide} ${y-37}v74" stroke="#c6ede2" stroke-opacity=".45" stroke-width="1.1"/>
    <g class="rest">${label(titleX,y+(mobile?-1:14),titleSz,name,tone)}${label(tagX,tagY,mobile?32:24,tag,'#ccdfd8')}${detail}</g>
    <g class="awake">${label(titleX,y-(mobile?8:5),mobile?41:35,name,'#fff5db')}${copy}</g>
    <g transform="translate(${arrowX} ${y})"><g class="toggle-tip"><path d="M-10 -5 0 5 10 -5" stroke="#f4fbef" fill="none" stroke-width="${mobile?3.2:2.3}" stroke-linejoin="round" stroke-linecap="round"/></g></g>
    </svg>`;
}
function caption(item:Memory){
  const {note,url}=summary(item);
  const short=shorten(note,url&&item.attachments?.length?10:14);
  return short.endsWith('…')?short.replace(/([，。；、,;])[^，。；、,;]{0,3}…$/u,'…'):short;
}
function actionLayout(item:Memory,slot:number,mobile:boolean){
  const {note,url,service}=summary(item);
  const g=(mobile?lagoon:coast)[slot];
  const w=mobile?941:1585,h=g.b-g.a;
  const y=(mobile?[690,916,1139]:[414,585,756])[slot]-g.a+(mobile?39:29);
  const actionCount=1+Number(!!url)+Number(!!item.attachments?.length);
  const size=mobile?39:25;
  let x=mobile?350:g.x+253+(note?Array.from(caption(item)).reduce((n,c)=>n+units(c),0)*23+34:0);
  const specs:{name:string,x:number,y:number,w:number,h:number,svg:string}[]=[];
  function add(name:string,type:string){
    const width=size*(name.length+(type==='link'?1.16:type==='file'?1.18:.98));
    const ht=mobile?68:43;
    const color=type==='more'?'#b2e0db':'#ffe3a1';
    let icon='';
    if(type==='link')icon=openMark(width-size*.55,ht/2,size*.82);
    if(type==='file')icon=`<path transform="translate(1 ${ht/2-size*.4}) scale(${size/24})" d="M11 1v13m-5-5 5 5 5-5M3 15v4h16v-4" stroke="currentColor" fill="none" stroke-linecap="round" stroke-width="1.7"/>`;
    if(type==='more')icon=`<path transform="translate(${width-size*.57} ${ht/2}) scale(${size/20})" d="M-6 0 H6 M1 -5 6 0 1 5" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"/>`;
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" class="action-ink ${mobile?'small':'wide'}" aria-hidden="true" viewBox="0 0 ${width} ${ht}" preserveAspectRatio="none" color="${color}">${icon}${label(type==='file'?size*1.12:0,ht/2+size*.34,size,name,'currentColor')}</svg>`;
    specs.push({name,x:x/w,y:(y-ht/2)/h,w:width/w,h:ht/h,svg});
    x+=width+(mobile?(actionCount>2?23:35):31);
  }
  if(url)add(mobile?service.slice(2):service,'link');
  if(item.attachments?.length)add(mobile?'附件':item.attachments.length>1?'全部附件':'下载附件','file');
  add(mobile?'全文':'查看全文','more');
  return specs;
}
export function growLeaf(row:HTMLElement,id:string){
  let n=0;for(const ch of id)n=(n*31+ch.charCodeAt(0))>>>0;
  row.style.setProperty('--delay',-(n%55)/10+'s');
  row.dataset.key=id;
}
function letterpress(row:HTMLElement,slot:number,item:Memory){
  const key=row.querySelector<HTMLElement>('.mem-card')!;
  key.innerHTML=inkCard(item,slot,false)+inkCard(item,slot,true);
  key.setAttribute('aria-label',[item.title,topic(item),item.date,item.attachments?.length?item.attachments.length+' 个附件':''].join(' '));
  if(shorten(item.title,10.8)!==item.title)key.title=item.title;
  const fold=row.querySelector<HTMLElement>('.mem-fold')!;
  const {url}=summary(item);
  const tools:HTMLElement[]=[];
  if(url){
    const external=node('a','quick-link');external.href=url;external.target='_blank';external.rel='noopener noreferrer';external.title=url;
    tools.push(external);
  }
  if(item.attachments?.length){
    const files=item.attachments;
    if(files.length===1){
      const downloadLink=node('button','quick-file');
      downloadLink.title=files[0].name;
      downloadLink.onclick=async e=>{
        e.stopPropagation();downloadLink.disabled=true;
        try{await download(files[0]);}catch{location.hash=item.id;}
        finally{downloadLink.disabled=false;}
      };
      tools.push(downloadLink);
    }else{
      const seeAll=node('a','mem-full');seeAll.href='#'+item.id;tools.push(seeAll);
    }
  }
  const full=node('a','mem-full');full.href='#'+item.id;
  tools.push(full);
  const desk=actionLayout(item,slot,false),phone=actionLayout(item,slot,true);
  tools.forEach((a,i)=>{
    a.classList.add('ink-link');
    for(const [prefix,s] of [['d',desk[i]],['m',phone[i]]] as const){
      for(const field of ['x','y','w','h'] as const)a.style.setProperty('--'+prefix+field,s[field]*100+'%');
    }
    a.innerHTML=desk[i].svg+phone[i].svg;
    a.setAttribute('aria-label',desk[i].name+' · '+item.title);
    fold.append(a);
  });
}

// Some fallback fonts are wider than the type used to lay out the page.
// Refit with the actual glyph metrics. Read all measurements before writing.
function fitInscriptions(view:HTMLElement){
  const small=matchMedia('(max-width:760px)').matches;
  const changes:Array<[SVGTextElement,number]>=[];
  for(const svg of view.querySelectorAll<SVGSVGElement>(small?'.inscription.small':'.inscription.wide')){
    const [name,tag]=Array.from(svg.querySelectorAll<SVGTextElement>('.rest text'));
    const [open,note]=Array.from(svg.querySelectorAll<SVGTextElement>('.awake text'));
    const start=Number(name.getAttribute('x'));
    const boundary=small?837:1255;
    const edge=small?boundary:Number(tag.getAttribute('x'))-32;
    const fit=(label:SVGTextElement,end:number)=>{
      const width=label.getComputedTextLength();
      const size=Number(label.getAttribute('font-size'));
      const available=end-Number(label.getAttribute('x'));
      if(width>available&&available>0)changes.push([label,size*available/width]);
    };
    fit(name,edge);fit(open,boundary);fit(tag,boundary);
    if(note){
      const first=svg.closest('.mem-row')?.querySelector<HTMLElement>('.ink-link');
      if(first)fit(note,Math.max(start+20,parseFloat(first.style.getPropertyValue('--dx'))*15.85-24));
    }
  }
  for(const [element,size] of changes)element.setAttribute('font-size',size.toFixed(2));
}
export function memoryTree(view:HTMLElement){
  let prev:HTMLElement|null=null;
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  let frame=0;
  const typeset=()=>{
    if(typeof requestAnimationFrame==='undefined')return;
    cancelAnimationFrame(frame);
    frame=requestAnimationFrame(()=>fitInscriptions(view));
  };
  document.fonts?.ready.then(typeset);
  document.fonts?.addEventListener('loadingdone',typeset);
  matchMedia('(max-width:760px)').addEventListener?.('change',typeset);
  function leave(){
    prev?.classList.remove('sensing');prev?.classList.remove('lit');
    prev=null;
  }
  view.addEventListener('pointerleave',leave);
  view.addEventListener('pointermove',e=>{
    if(motion.matches||e.pointerType==='touch')return;
    const row=(e.target as Element).closest<HTMLElement>('.mem-row');
    if(prev!==row)leave();
    if(!row)return;
    const box=row.getBoundingClientRect();
    const x=e.clientX-box.left,y=e.clientY-box.top;
    const inside=x<box.width*(box.width>760?.86:.995)&&y>=box.height*.07&&y<=box.height*.95;
    row.style.setProperty('--px',x+'px');
    row.style.setProperty('--py',y+'px');
    row.classList.toggle('sensing',inside&&x<box.width*.21);
    row.classList.toggle('lit',inside);
    prev=row;
  },{passive:true});
  const inView=new IntersectionObserver(entries=>{
    for(const e of entries)e.target.classList.toggle('alive',e.isIntersecting);
  },{rootMargin:'30px'});
  const nearCenter=new IntersectionObserver(entries=>{
    for(const e of entries)e.target.classList.toggle('centered',e.isIntersecting);
  },{rootMargin:'-34% 0px -34% 0px'});
  return function paint(items:Memory[],filtered=false){
    leave();inView.disconnect();nearCenter.disconnect();
    const rows=Array.from(view.querySelectorAll<HTMLElement>('.mem-row'));
    view.classList.toggle('no-tree',!rows.length);
    const byKey=new Map(items.map(item=>[item.id,item]));
    rows.forEach((row,i)=>{
      // Dormant shoots surround a single result. Long journals repeat
      // an aligned middle bough, retaining the last fork leading to the roots.
      const slot=rows.length===1?1:i===0?0:rows.length===2?1:i===rows.length-1?2:1;
      if(i>0&&i<rows.length-2)row.classList.add('extension');
      row.dataset.slot=String(slot);
      const l=coast[slot],s=lagoon[slot];
      const art=document.createElement('div');
      art.className='botany paint';
      art.setAttribute('aria-hidden','true');
      function coords(key:string,g:typeof l,w:number,h:number){
        const set=(k:string,v:string)=>row.style.setProperty('--'+key+k,v);
        set('slice',h/(g.b-g.a)*100+'%');
        set('pos',g.a/(h-(g.b-g.a))*100+'%');
        set('x',g.x/w*100+'%');set('y',(g.y-g.a)/(g.b-g.a)*100+'%');
        set('h',String(g.b-g.a));
      }
      coords('d',l,1585,992);coords('m',s,941,1672);
      art.innerHTML='<span class="glaze paint"></span><span class="reflection"></span><span class="halo"></span><span class="bud"></span><span class="swash"></span>';
      row.prepend(art);
      if(filtered)row.classList.add('found');
      const data=byKey.get(row.dataset.key!);
      if(data)letterpress(row,slot,data);
      inView.observe(row);nearCenter.observe(row);
    });
    view.dataset.leaves=String(rows.length);typeset();
  };
}
export function water(){
  document.querySelector('.site-footer')?.classList.add('paint');
  const back=document.querySelector('.tide-tree');
  if(!back)return;
  const rays=document.createElement('div');
  rays.className='shaft';back.append(rays);
  for(let i=0;i<35;i++){
    const star=document.createElement('b');
    star.style.cssText=`left:${(i*37.16+4)%100}%;top:${(i*53.26+3)%100}%;width:${1+i%4*.62}px;animation-duration:${11+i%13}s;animation-delay:-${(i*7)%19}s`;
    back.append(star);
  }
}
