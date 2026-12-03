import { quantize } from './vendor/gifenc.js';

export function sharedPalette(samples,creditColor=[255,255,255]) {
  const pixels=new Uint8Array(samples.reduce((sum,sample)=>sum+sample.length,0));
  let offset=0;
  for(const sample of samples){pixels.set(sample,offset);offset+=sample.length;}
  // Keep small lettering and the message icon crisp even over a detailed photo.
  // Reserve index 255 for unchanged pixels in later frames.
  const palette=quantize(pixels,247).concat([
    [67,212,78],[41,38,46],[124,121,130],[255,255,255],
    [249,247,255],[25,25,31],[250,249,252],creditColor
  ]);
  while(palette.length<255)palette.push([0,0,0]);
  return palette;
}

export function paletteMapper(palette) {
  // Fixed RGB666 bins improve precision over RGB565. The ordered pattern is
  // anchored to canvas coordinates, so it cannot shimmer between frames.
  const cache=new Int16Array(262144);cache.fill(-1);
  const bayer=[0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5];
  return (rgba,width)=>{
    const indexed=new Uint8Array(rgba.length/4);
    for(let i=0,j=0,x=0,y=0;i<rgba.length;i+=4,j++) {
      const noise=(bayer[((y&3)<<2)|(x&3)]-7.5)*.65;
      const rr=Math.max(0,Math.min(255,rgba[i]+noise));
      const gg=Math.max(0,Math.min(255,rgba[i+1]+noise));
      const bb=Math.max(0,Math.min(255,rgba[i+2]+noise));
      const key=((rr>>2)<<12)|((gg>>2)<<6)|(bb>>2);
      if(cache[key]<0) {
        const r=((key>>12)&63)*4+2,g=((key>>6)&63)*4+2,b=(key&63)*4+2;
        let best=0,distance=Infinity;
        for(let k=0;k<palette.length;k++) {
          const p=palette[k],d=(p[0]-r)**2+(p[1]-g)**2+(p[2]-b)**2;
          if(d<distance){distance=d;best=k;}
        }
        cache[key]=best;
      }
      indexed[j]=cache[key];
      if(++x===width){x=0;y++;}
    }
    return indexed;
  };
}
