import { quantize } from './vendor/gifenc.js';

export function sharedPalette(samples) {
  const pixels=new Uint8Array(samples.reduce((sum,sample)=>sum+sample.length,0));
  let offset=0;
  for(const sample of samples){pixels.set(sample,offset);offset+=sample.length;}
  return quantize(pixels,256);
}

export function paletteMapper(palette) {
  // Every RGB565 bin uses its fixed centre, never the first colour encountered
  // in a frame. Identical source pixels therefore always get identical indices.
  const cache=new Int16Array(65536);cache.fill(-1);
  return rgba=>{
    const indexed=new Uint8Array(rgba.length/4);
    for(let i=0,j=0;i<rgba.length;i+=4,j++) {
      const key=((rgba[i]>>3)<<11)|((rgba[i+1]>>2)<<5)|(rgba[i+2]>>3);
      if(cache[key]<0) {
        const r=((key>>11)&31)*8+4,g=((key>>5)&63)*4+2,b=(key&31)*8+4;
        let best=0,distance=Infinity;
        for(let k=0;k<palette.length;k++) {
          const p=palette[k],d=(p[0]-r)**2+(p[1]-g)**2+(p[2]-b)**2;
          if(d<distance){distance=d;best=k;}
        }
        cache[key]=best;
      }
      indexed[j]=cache[key];
    }
    return indexed;
  };
}
