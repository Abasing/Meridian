// timing probe: build flagship LOD geometry headlessly
import * as THREE from 'three';
const t0 = Date.now();
const N = 460, R = 160;
const planWidth = (x) => { const t=(x+2.15)/4.3; const base=0.72+0.14*Math.pow(t,1.35)-0.06*Math.pow(1-Math.abs(t-0.62)*2.4,2); const front=Math.exp(-Math.pow((x-1.34)/0.52,2))*0.055; const rear=Math.exp(-Math.pow((x+1.34)/0.62,2))*0.075; return base+front+rear; };
const topHeight = (x) => { const t=(x+2.15)/4.3; return 0.34+0.2*Math.sin(Math.PI*Math.min(1,t*1.08))*0.72+0.12*Math.pow(t,2.4); };
const bottomHeight = (x) => { const t=(x+2.15)/4.3; return -0.34+0.1*Math.pow(Math.abs(t-0.5)*2,3); };
const cols=N+1, ring=R;
const pos=new Float32Array(cols*ring*3);
const idx=[];
let k=0;
for (let i=0;i<cols;i++){
  const x=-2.15+4.3*(i/N);
  for(let j=0;j<ring;j++){
    const v=j/ring, ang=v*Math.PI*2;
    const s=Math.sin(ang), c=Math.cos(ang);
    const sy=Math.sign(s)*Math.pow(Math.abs(s),0.5);
    const sz=Math.sign(c)*Math.pow(Math.abs(c),0.5);
    const t=topHeight(x), b=bottomHeight(x), w=planWidth(x);
    const flare=1+0.16*Math.exp(-Math.pow((x-1.34)/0.55,2))*(1-Math.abs(sy))+0.2*Math.exp(-Math.pow((x+1.34)/0.62,2))*(1-Math.abs(sy));
    pos[k++]=x; pos[k++]=b+(t-b)*(0.5+0.5*sy); pos[k++]=w*sz*flare;
  }
}
for(let i=0;i<N;i++)for(let j=0;j<ring;j++){const j2=(j+1)%ring;const a=i*ring+j,b=i*ring+j2,c2=(i+1)*ring+j,d=(i+1)*ring+j2;idx.push(a,c2,b,b,c2,d);}
const g=new THREE.BufferGeometry();
g.setAttribute('position', new THREE.BufferAttribute(pos,3));
g.setIndex(idx);
const t1=Date.now();
g.computeVertexNormals();
console.log(JSON.stringify({ loftMs: t1-t0, normalsMs: Date.now()-t1, tris: idx.length/3, verts: cols*ring }));
