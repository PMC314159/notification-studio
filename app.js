import { GIFEncoder } from './vendor/gifenc.js';
import { sharedPalette, paletteMapper } from './gif-colors.js?v=2';
import { Muxer, ArrayBufferTarget } from './vendor/mp4-muxer.js';

const $ = id => document.getElementById(id);
const preview = $('preview'), ctx = preview.getContext('2d');
const fields = ['ratio','customW','customH','fit','bgColor','zoom','posX','posY','theme','arrival','appName','cardWidth','fontSize','opacity','position','marginX','marginY','interval','slide','hold','loop','credit','creditColor','creditSize','resolution','fps'];
let messages = [{name:'과장님',text:'주무십니까?'},{name:'과장님',text:'지금 퇴근합니다.'},{name:'과장님',text:'붕어빵 사가겠습니다.'}];
let image = null, imageData = '', format = 'gif', playing = false, playStart = 0, raf = 0, busy = false, cancelled = false, downloadURL, savedFile;
const base = document.createElement('canvas');
let baseDirty = true;
const number = id => Number($(id).value);
const settings = () => Object.fromEntries(fields.map(id => [id, $(id).type === 'checkbox' ? $(id).checked : $(id).value]));
const duration = () => .45 + Math.max(0,messages.length-1)*number('interval') + number('slide') + number('hold');
const roundRect = (c,x,y,w,h,r) => { c.beginPath(); c.roundRect(x,y,w,h,Math.min(r,w/2,h/2)); };
const font = (size,weight=400) => `${weight} ${size}px -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans KR", sans-serif`;
function dimensions(longSide=1080) {
  let w,h;
  if ($('ratio').value==='original' && image) {w=image.naturalWidth;h=image.naturalHeight;}
  else if ($('ratio').value==='custom') {w=Math.max(1,Math.min(100,number('customW')||1));h=Math.max(1,Math.min(100,number('customH')||1));}
  else [w,h]=($('ratio').value==='original'?'4:5':$('ratio').value).split(':').map(Number);
  // Even dimensions keep browser video encoders happy.
  return [Math.max(2,Math.round(longSide*w/Math.max(w,h)/2)*2),Math.max(2,Math.round(longSide*h/Math.max(w,h)/2)*2)];
}
function makeBackdrop(w,h) {
  base.width=w;base.height=h;
  const c=base.getContext('2d');c.fillStyle=$('bgColor').value;c.fillRect(0,0,w,h);
  if(image) {
    const scale=($('fit').value==='cover'?Math.max:Math.min)(w/image.naturalWidth,h/image.naturalHeight)*number('zoom')/100;
    const iw=image.naturalWidth*scale,ih=image.naturalHeight*scale;
    c.drawImage(image,(w-iw)*number('posX')/100,(h-ih)*number('posY')/100,iw,ih);
  } else {
    // Local vector sample; uploaded artwork replaces the entire scene.
    const g=c.createLinearGradient(0,0,w*.3,h);g.addColorStop(0,'#a8b1d6');g.addColorStop(.5,'#dbc4dc');g.addColorStop(1,'#f3d4cb');c.fillStyle=g;c.fillRect(0,0,w,h);
    const glow=c.createRadialGradient(w*.76,h*.28,0,w*.76,h*.28,w*.45);glow.addColorStop(0,'#fff4e66e');glow.addColorStop(1,'#fff4e600');c.fillStyle=glow;c.fillRect(0,0,w,h);
    c.fillStyle='#fff1db';c.beginPath();c.arc(w*.75,h*.27,Math.min(w,h)*.065,0,Math.PI*2);c.fill();
    [[.7,'#b3a5c4'],[.82,'#9385ae'],[.94,'#766c96']].forEach(([y,color],i)=>{c.fillStyle=color;c.beginPath();c.moveTo(0,h*y);c.bezierCurveTo(w*.25,h*(y-.2),w*.53,h*(y+.13),w,h*(y-.09));c.lineTo(w,h);c.lineTo(0,h);c.closePath();c.fill();});
    c.fillStyle='#fcf3eb';for(let i=0;i<23;i++){const x=((i*137+41)%997)/997*w,y=((i*73+97)%607)/607*h*.61;c.globalAlpha=.3+(i%4)*.15;c.beginPath();c.arc(x,y,Math.max(1,w*.001),0,Math.PI*2);c.fill();}c.globalAlpha=1;
  }
  baseDirty=false;
}
const segmenter = typeof Intl.Segmenter==='function' ? new Intl.Segmenter('ko',{granularity:'grapheme'}) : null;
const graphemes = text => segmenter ? [...segmenter.segment(text)].map(x=>x.segment) : Array.from(text);
function wrap(c,text,maxWidth) {
  const lines=[];
  for (const paragraph of text.split('\n')) {
    let line='';
    for (const ch of graphemes(paragraph)) {
      if(line && c.measureText(line+ch).width>maxWidth) {lines.push(line);line=ch;} else line+=ch;
    }
    lines.push(line);
  }
  return lines;
}
function layout(c,w,h) {
  const unit=Math.min(w,h), f=unit*.021*number('fontSize')/100, pad=unit*.019, gap=unit*.01;
  // Use the shorter edge so landscape ratios never stretch the notification.
  const cw=unit*number('cardWidth')/100, textWidth=Math.max(12,cw-2*pad);
  const cards=messages.map(m=>{
    c.font=font(f,600);const names=wrap(c,m.name||' ',textWidth);
    c.font=font(f);const lines=wrap(c,m.text||' ',textWidth);
    return {names,lines,height:pad*2+f*.86+f*.55+(names.length+lines.length)*f*1.34};
  });
  const total=cards.reduce((sum,m)=>sum+m.height,0)+gap*Math.max(0,cards.length-1);
  const marginX=w*number('marginX')/100,marginY=h*number('marginY')/100;
  const bottom=$('position').value.startsWith('bottom'),right=$('position').value.endsWith('right');
  const bottomInset=unit*($('credit').value.trim()?.09:.035);
  const y=bottom?h-Math.max(marginY,bottomInset):marginY;
  const availableH=bottom?y-unit*.035:h-y-bottomInset;
  const scale=Math.min(1,availableH/Math.max(1,total),(w-marginX-unit*.025)/cw);
  const x=right?w-marginX-cw*scale:marginX;
  return {cards,f,pad,gap,cw,x,y,scale,bottom};
}
function notificationY(l,i,eased,unit) {
  let target=0;
  if(l.bottom) {
    // Keep older messages at the bottom; new messages arrive just above them.
    for(let j=0;j<=i;j++)target-=l.cards[j].height+(j>0?l.gap:0);
  }else {
    for(let j=i+1;j<l.cards.length;j++)target+=(l.cards[j].height+l.gap)*eased[j];
  }
  // A short local drop, with the starting point inside the image at every corner.
  const distance=Math.min(unit*.035/l.scale,Math.max(0,(l.y/l.scale+target)*.75));
  return target-distance*(1-eased[i]);
}
function draw(c,w,h,t) {
  if(baseDirty || base.width!==w || base.height!==h)makeBackdrop(w,h);
  c.clearRect(0,0,w,h);c.drawImage(base,0,0);
  const l=layout(c,w,h), dark=$('theme').value==='dark', slide=number('slide'), interval=number('interval');
  const progress=l.cards.map((_,i)=>Math.max(0,Math.min(1,(t-.45-i*interval)/slide)));
  const eased=progress.map(p=>1-Math.pow(1-p,3));
  c.save();c.translate(l.x,l.y);c.scale(l.scale,l.scale);
  for(let i=0;i<l.cards.length;i++) {
    if(!progress[i])continue;
    const card=l.cards[i], y=notificationY(l,i,eased,Math.min(w,h));
    const {cw,pad,f}=l, r=Math.min(w,h)*.019;
    c.save();c.globalAlpha=Math.min(1,progress[i]*4);
    roundRect(c,0,y,cw,card.height,r);c.shadowColor='#15102124';c.shadowBlur=14;c.shadowOffsetY=4;c.fillStyle=dark?'#24232c':'#faf8fc';
    // The translucent panel samples the same image used by exports.
    c.save();c.clip();c.filter=`blur(${Math.max(4,Math.min(w,h)*.014)}px)`;
    c.drawImage(base,-l.x/l.scale,-l.y/l.scale,w/l.scale,h/l.scale);c.restore();
    roundRect(c,0,y,cw,card.height,r);c.fillStyle=dark?`rgba(25,25,31,${number('opacity')/100})`:`rgba(250,249,252,${number('opacity')/100})`;c.fill();c.shadowColor='transparent';
    c.strokeStyle=dark?'#ffffff18':'#ffffff70';c.lineWidth=1;c.stroke();
    const icon=f*.97,headY=y+pad;
    roundRect(c,pad,headY,icon,icon,icon*.24);c.fillStyle='#43d44e';c.fill();
    c.fillStyle='#fff';c.beginPath();c.ellipse(pad+icon*.5,headY+icon*.46,icon*.33,icon*.26,0,0,Math.PI*2);c.fill();c.beginPath();c.moveTo(pad+icon*.3,headY+icon*.58);c.lineTo(pad+icon*.25,headY+icon*.8);c.lineTo(pad+icon*.53,headY+icon*.63);c.fill();
    c.textBaseline='top';c.font=font(f*.76);c.fillStyle=dark?'#bbb8c3':'#7c7982';
    const arrival=$('arrival').value,tw=c.measureText(arrival).width;
    c.textAlign='right';c.fillText(arrival,cw-pad,headY+f*.1);c.textAlign='left';
    c.save();c.beginPath();c.rect(pad+icon+f*.32,headY,cw-pad*2-icon-f*.7-tw,icon);c.clip();c.fillText($('appName').value,pad+icon+f*.32,headY+f*.1);c.restore();
    let textY=headY+icon+f*.48;
    c.fillStyle=dark?'#f9f7ff':'#29262e';c.font=font(f,600);
    for(const line of card.names){c.fillText(line,pad,textY);textY+=f*1.34;}
    c.font=font(f);for(const line of card.lines){c.fillText(line,pad,textY);textY+=f*1.34;}
    c.restore();
  }
  c.restore();
  const credit=$('credit').value.trim();
  if(credit) {
    const u=Math.min(w,h),size=u*number('creditSize')/1080;
    c.save();c.font=font(size,500);c.textAlign='right';c.textBaseline='bottom';c.fillStyle=$('creditColor').value;c.shadowColor='#0009';c.shadowBlur=size*.3;c.shadowOffsetY=1;
    const text=`commission by © ${credit}`,maxWidth=w-u*.06;
    if(c.measureText(text).width>maxWidth)c.font=font(size*maxWidth/c.measureText(text).width,500);
    c.fillText(text,w-u*.03,h-u*.025);c.restore();
  }
  return l;
}
function show(t) {
  const l=draw(ctx,preview.width,preview.height,t);
  $('timeline').value=t;
  const clock=s=>`${Math.floor(s/60)}:${String(Math.floor(s%60)).padStart(2,'0')}`;
  $('timeLabel').textContent=`${clock(t)} / ${clock(duration())}`;
  const warn=l.scale<.75;
  $('overflowWarning').hidden=!warn;
  $('overflowWarning').textContent='모든 메시지가 화면에 들어가도록 알림을 축소했습니다. 메시지를 줄이거나 세로 비율을 선택하면 더 크게 보입니다.';
}
function stop() {playing=false;cancelAnimationFrame(raf);$('play').innerHTML='▶ <span>재생</span>';}
function refresh() {
  if(busy)return;
  stop();baseDirty=true;
  const [w,h]=dimensions();if(preview.width!==w||preview.height!==h){preview.width=w;preview.height=h;}
  const [ew,eh]=dimensions(number('resolution'));
  $('sizeLabel').textContent=`${ew} × ${eh}`;
  $('customSize').hidden=$('ratio').value!=='custom';$('timeline').max=duration();show(duration());
  for(const id of ['zoom','cardWidth','fontSize','opacity','marginX','marginY'])$(id+'Out').textContent=$(id).value+'%';
  for(const id of ['interval','slide','hold'])$(id+'Out').textContent=$(id).value+'초';
}
function renderMessages() {
  const list=$('messages');list.replaceChildren();
  messages.forEach((m,i)=>{
    const card=document.createElement('div');card.className='message-card';
    const toolbar=document.createElement('div');toolbar.className='message-toolbar';
    const title=document.createElement('span');title.textContent=`메시지 ${i+1}`;toolbar.append(title);
    for(const [label,fn,disabled] of [ ['위로',()=>{[messages[i-1],messages[i]]=[messages[i],messages[i-1]];},i===0],['아래로',()=>{[messages[i+1],messages[i]]=[messages[i],messages[i+1]];},i===messages.length-1],['삭제',()=>messages.splice(i,1),false]]) {
      const b=document.createElement('button');b.textContent=label;b.type='button';b.disabled=disabled;b.setAttribute('aria-label',`메시지 ${i+1} ${label}`);b.onclick=()=>{fn();renderMessages();refresh();};toolbar.append(b);
    }
    const name=document.createElement('input');name.value=m.name;name.placeholder='보낸 사람 이름';name.maxLength=120;name.setAttribute('aria-label',`메시지 ${i+1} 보낸 사람 이름`);name.oninput=()=>{m.name=name.value;refresh();};
    const text=document.createElement('textarea');text.value=m.text;text.placeholder='메시지 내용';text.maxLength=2000;text.rows=2;text.setAttribute('aria-label',`메시지 ${i+1} 내용`);text.oninput=()=>{m.text=text.value;refresh();};
    card.append(toolbar,name,text);list.append(card);
  });
  $('messageCount').textContent=`${messages.length}개`;
}
function status(text) {$('status').textContent=text;}
async function loadImage(file) {
  if(!file)return;
  try {
    if(!file.type.startsWith('image/'))throw Error('이미지 파일을 선택해 주세요.');
    if(file.size>40*1024*1024)throw Error('40MB 이하의 이미지를 선택해 주세요.');
    const data=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(Error('파일을 읽지 못했습니다.'));r.readAsDataURL(file);});
    await setImage(data,file.name);status('이미지를 적용했습니다.');
  } catch(e){status(e.message);}
  $('imageUpload').value='';
}
async function setImage(data,name='업로드한 이미지') {
  const loaded=new Image();loaded.src=data;await loaded.decode();
  image=loaded;imageData=data;$('imageName').textContent=name;$('previewHint').textContent='재생으로 도착 애니메이션을 확인하세요.';refresh();
}
$('imageUpload').onchange=e=>loadImage(e.target.files[0]);
const upload=document.querySelector('.upload');
upload.ondragover=e=>{e.preventDefault();upload.classList.add('dragover');};upload.ondragleave=()=>upload.classList.remove('dragover');upload.ondrop=e=>{e.preventDefault();upload.classList.remove('dragover');if(!busy)loadImage(e.dataTransfer.files[0]);};
$('removeImage').onclick=()=>{image=null;imageData='';$('imageName').textContent='PNG, JPG, WebP, AVIF';$('previewHint').textContent='이미지를 올리면 바로 미리보기에 적용됩니다.';refresh();};
fields.forEach(id=>$(id).addEventListener('input',refresh));
$('addMessage').onclick=()=>{messages.push({name:'',text:''});renderMessages();refresh();const cards=$('messages').children;cards[cards.length-1].querySelector('input').focus();};
$('play').onclick=()=>{
  if(busy)return;
  if(playing){stop();return;}
  playing=true;playStart=performance.now();$('play').innerHTML='Ⅱ <span>일시정지</span>';
  function tick(now){if(!playing)return;let t=(now-playStart)/1000;if(t>=duration()){if($('loop').checked){playStart=now;t=0;}else{show(duration());stop();return;}}show(t);raf=requestAnimationFrame(tick);}
  raf=requestAnimationFrame(tick);
};
$('timeline').oninput=()=>{if(!busy){stop();show(number('timeline'));}};
$('lastFrame').onclick=()=>{if(!busy){stop();show(duration());}};
function videoType() {
  if(typeof MediaRecorder==='undefined')return null;
  return ['video/mp4;codecs=avc1.42001E','video/mp4','video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm'].find(type=>MediaRecorder.isTypeSupported(type));
}
function setFormat(value) {
  format=value;document.querySelectorAll('[data-format]').forEach(b=>{b.classList.toggle('selected',b.dataset.format===format);b.setAttribute('aria-pressed',String(b.dataset.format===format));});
  $('fpsField').hidden=format!=='gif';
  const type=videoType();
  $('formatHint').textContent=format==='gif'?'선택한 해상도로 반복 GIF를 저장합니다. 1080px 이상을 권장하며, 고해상도는 용량과 변환 시간이 늘어납니다.':format==='png'?'모든 메시지가 표시된 최종 화면을 PNG로 저장합니다.':typeof VideoEncoder!=='undefined'?'MP4 · 30fps로 저장합니다. 미지원 브라우저에서는 실시간 녹화로 전환됩니다.':type?`영상은 ${type.startsWith('video/mp4')?'MP4':'WebM'}로 저장됩니다. 저장 중에는 이 탭을 열어 두세요.`:'이 브라우저는 영상 저장을 지원하지 않습니다. Chrome 또는 Edge를 사용해 주세요.';
  $('export').textContent={gif:'GIF 저장',png:'이미지 저장',video:'영상 저장'}[format];
}
document.querySelectorAll('[data-format]').forEach(b=>b.onclick=()=>setFormat(b.dataset.format));
function download(blob,filename) {
  if(downloadURL)URL.revokeObjectURL(downloadURL);downloadURL=URL.createObjectURL(blob);
  savedFile=new File([blob],filename,{type:blob.type});
  const a=$('downloadAgain');a.href=downloadURL;a.download=filename;
  const open=$('openFile');open.href=downloadURL;open.hidden=!/^(image|video)\//.test(blob.type);
  let canShare=false;
  try{canShare=Boolean(navigator.share && navigator.canShare?.({files:[savedFile]}));}catch{}
  $('shareFile').hidden=!canShare;$('saveResult').hidden=false;
  $('saveHelp').textContent=canShare?'휴대폰은 공유 메뉴에서 이미지 저장, 비디오 저장 또는 파일에 저장을 선택할 수 있습니다.':'다운로드를 눌러 저장하세요. 파일이 열리면 브라우저의 공유·저장 메뉴를 이용하세요.';
  // A real tap after encoding retains user activation on mobile browsers.
  // Keep the result and blob URL available if automatic downloads are blocked.
  if(!matchMedia('(pointer: coarse)').matches)a.click();
}
$('shareFile').onclick=async()=>{
  if(!savedFile)return;
  try{await navigator.share({files:[savedFile]});status('공유 메뉴를 닫았습니다. 저장 여부는 선택한 앱에서 확인해 주세요.');}
  catch(e){if(e.name!=='AbortError')status('공유하지 못했습니다. 다운로드 또는 파일 열기를 이용해 주세요.');}
};
function updateProgress(value,text) {$('exportProgress').querySelector('progress').value=value;$('progressText').textContent=text;}
function checkCancel(){if(cancelled)throw new DOMException('저장을 취소했습니다.','AbortError');}
const yieldUI=()=>new Promise(resolve=>setTimeout(resolve,0));
async function exportGIF(c,w,h) {
  const encoder=GIFEncoder(),fps=number('fps'),count=Math.ceil(duration()*fps)+1;
  const context=c.getContext('2d',{willReadFrequently:true});
  const sample=document.createElement('canvas');
  sample.width=Math.min(512,w);sample.height=Math.max(1,Math.round(h*sample.width/w));
  const sampleContext=sample.getContext('2d',{willReadFrequently:true}),samples=[];
  for(const t of [0,duration()/2,duration()]) {
    checkCancel();draw(context,w,h,t);sampleContext.drawImage(c,0,0,sample.width,sample.height);
    samples.push(sampleContext.getImageData(0,0,sample.width,sample.height).data);
    await yieldUI();
  }
  const color=$('creditColor').value;
  const palette=sharedPalette(samples,[1,3,5].map(i=>parseInt(color.slice(i,i+2),16))),map=paletteMapper(palette);
  let previous;
  for(let i=0;i<count;i++) {
    checkCancel();draw(context,w,h,Math.min(i/fps,duration()));
    const rgba=context.getImageData(0,0,w,h).data;
    const index=map(rgba,w);
    let frame=index;
    if(previous) {
      // Preserve the previous frame and encode only changed pixels. The fixed
      // palette and spatial dither make the background identical frame to frame.
      frame=new Uint8Array(index.length);frame.fill(255);
      for(let j=0;j<index.length;j++)if(index[j]!==previous[j])frame[j]=index[j];
    }
    encoder.writeFrame(frame,w,h,{...(i===0?{palette}:{}),transparent:i>0,transparentIndex:255,dispose:1,delay:Math.round(1000/fps),repeat:0});
    previous=index;
    updateProgress(Math.round((i+1)/count*100),`GIF 변환 ${i+1} / ${count} 프레임`);await yieldUI();
  }
  encoder.finish();return new Blob([encoder.bytes()],{type:'image/gif'});
}
async function exportVideo(c,w,h) {
  if(typeof VideoEncoder!=='undefined' && typeof VideoFrame!=='undefined') {
    const config={codec:'avc1.42002a',width:w,height:h,bitrate:6000000,framerate:30,avc:{format:'avc'}};
    const support=await VideoEncoder.isConfigSupported(config).catch(()=>({supported:false}));
    if(support.supported) {
      const target=new ArrayBufferTarget();
      const muxer=new Muxer({target,video:{codec:'avc',width:w,height:h},fastStart:'in-memory',firstTimestampBehavior:'offset'});
      let encodingError;
      const encoder=new VideoEncoder({output:(chunk,meta)=>{try{muxer.addVideoChunk(chunk,meta);}catch(e){encodingError=e;}},error:e=>{encodingError=e;}});
      const context=c.getContext('2d'),count=Math.ceil(duration()*30)+1;
      try {
        encoder.configure(config);
        for(let i=0;i<count;i++) {
          checkCancel();if(encodingError)throw encodingError;
          draw(context,w,h,Math.min(i/30,duration()));
          const frame=new VideoFrame(c,{timestamp:Math.round(i*1000000/30),duration:Math.round(1000000/30)});
          try{encoder.encode(frame,{keyFrame:i%60===0});}finally{frame.close();}
          if(encoder.encodeQueueSize>8)await encoder.flush();
          updateProgress(Math.round((i+1)/count*100),`MP4 변환 ${i+1} / ${count} 프레임`);
          if(i%3===0)await yieldUI();
        }
        await encoder.flush();if(encodingError)throw encodingError;muxer.finalize();
        return new Blob([target.buffer],{type:'video/mp4'});
      }finally{if(encoder.state!=='closed')encoder.close();}
    }
  }
  return exportRecordedVideo(c,w,h);
}
async function exportRecordedVideo(c,w,h) {
  const type=videoType();if(!type || !c.captureStream)throw Error('영상 저장을 지원하는 Chrome 또는 Edge에서 다시 시도해 주세요.');
  const context=c.getContext('2d');draw(context,w,h,0);
  const stream=c.captureStream(30),chunks=[];
  let recorder;
  try{
    recorder=new MediaRecorder(stream,{mimeType:type,videoBitsPerSecond:8000000});
    return await new Promise((resolve,reject)=>{
      let frame=0,start;const visibility=()=>{if(document.hidden){cancelled=true;}};
      const clean=()=>{cancelAnimationFrame(frame);document.removeEventListener('visibilitychange',visibility);};
      document.addEventListener('visibilitychange',visibility);
      recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
      recorder.onerror=e=>{clean();reject(e.error||Error('영상 인코딩에 실패했습니다.'));};
      recorder.onstop=()=>{clean();cancelled?reject(Error('영상 저장이 취소되었습니다. 저장 중에는 이 탭을 열어 두세요.')):resolve(new Blob(chunks,{type:recorder.mimeType}));};
      recorder.onstart=()=>{
        start=performance.now();
        function tick(now){if(recorder.state!=='recording')return;if(cancelled){recorder.stop();return;}const t=Math.min((now-start)/1000,duration());draw(context,w,h,t);updateProgress(Math.round(t/duration()*100),`영상 저장 ${t.toFixed(1)} / ${duration().toFixed(1)}초`);if(t>=duration()){recorder.stop();return;}frame=requestAnimationFrame(tick);}
        frame=requestAnimationFrame(tick);
      };
      recorder.start(250);
    });
  }finally{if(recorder && recorder.state!=='inactive')recorder.stop();stream.getTracks().forEach(track=>track.stop());}
}
$('cancelExport').onclick=()=>{cancelled=true;};
$('export').onclick=async()=>{
  if(busy)return;
  stop();busy=true;cancelled=false;document.body.classList.add('busy');$('export').disabled=true;$('exportProgress').hidden=false;status('');updateProgress(0,'준비 중');
  try{
    const size=number('resolution');
    const [w,h]=dimensions(size),c=document.createElement('canvas');c.width=w;c.height=h;baseDirty=true;
    await yieldUI();let blob,ext;
    if(format==='png'){draw(c.getContext('2d'),w,h,duration());blob=await new Promise(resolve=>c.toBlob(resolve,'image/png'));ext='png';}
    else if(format==='gif'){blob=await exportGIF(c,w,h);ext='gif';}
    else {blob=await exportVideo(c,w,h);ext=blob.type.startsWith('video/mp4')?'mp4':'webm';}
    checkCancel();if(!blob?.size)throw Error('파일을 만들지 못했습니다. 해상도를 낮춰 다시 시도해 주세요.');
    download(blob,`notification-${Date.now()}.${ext}`);status(`${ext.toUpperCase()} 파일 준비 완료 · ${w} × ${h} · ${(blob.size/1024/1024).toFixed(1)}MB`);
  }catch(e){status(e.message||'저장에 실패했습니다. 다시 시도해 주세요.');}
  finally{busy=false;document.body.classList.remove('busy');$('export').disabled=false;$('exportProgress').hidden=true;refresh();}
};
$('projectSave').onclick=()=>{
  const project={version:1,settings:settings(),messages,image:imageData,imageName:$('imageName').textContent};
  download(new Blob([JSON.stringify(project)],{type:'application/json'}),'notification-project.json');status('프로젝트 파일 준비 완료. 다운로드를 눌러 이미지와 메시지를 함께 보관할 수 있습니다.');
};
$('projectLoad').onchange=async e=>{
  const file=e.target.files[0];if(!file)return;
  try{
    if(file.size>60*1024*1024)throw Error('프로젝트 파일이 너무 큽니다.');
    const p=JSON.parse(await file.text());
    if(p.version!==1||!Array.isArray(p.messages)||p.messages.length>200||!p.settings||p.messages.some(m=>typeof m.name!=='string'||m.name.length>120||typeof m.text!=='string'||m.text.length>2000))throw Error('유효한 알림 스튜디오 프로젝트가 아닙니다.');
    // Validate a candidate before changing the current document.
    let candidate=null;
    if(p.image){if(typeof p.image!=='string'||!/^data:image\/(png|jpeg|webp|avif);base64,/.test(p.image))throw Error('프로젝트 이미지 형식이 올바르지 않습니다.');candidate=new Image();candidate.src=p.image;await candidate.decode();}
    if(p.settings.position===undefined)$('position').value='top-left';
    for(const id of fields){const el=$(id),v=p.settings[id];if(v===undefined)continue;if(el.type==='checkbox')el.checked=v===true;else if(el.tagName==='SELECT'){if([...el.options].some(o=>o.value===v))el.value=v;}else if(el.type==='range'||el.type==='number'){const n=Number(v);if(Number.isFinite(n))el.value=Math.max(Number(el.min),Math.min(Number(el.max),n));}else if(el.type==='color'){if(/^#[\da-f]{6}$/i.test(v))el.value=v;}else el.value=String(v).slice(0,el.maxLength>0?el.maxLength:100);}
    image=candidate;imageData=p.image||'';$('imageName').textContent=image?String(p.imageName||'업로드한 이미지'):'PNG, JPG, WebP, AVIF';messages=p.messages.map(m=>({...m}));renderMessages();refresh();status('프로젝트를 불러왔습니다.');
  }catch(error){status(error.message||'프로젝트를 불러오지 못했습니다.');}
  e.target.value='';
};
renderMessages();refresh();setFormat('gif');
