// A half-hour of cast glass. The slab is a real rounded solid: a small mesh gives it a
// clean silhouette, and each pixel on it follows its own ray through the inside of the
// same shape, bending, bouncing and losing light on the way. The pools of light on the
// plinth are not painted either. When the glass is made, a few million rays are
// sent through it from the two lamps, and where they land is kept in one small texture.
import { CORNER, lens, THICK, type View } from "./camera.ts";

export interface Light {
  /** What the replay asks of the glass. Everything is between 0 and 1 unless said. */
  view: View;
  /** Two points of light on their way through: x, y, z and strength. */
  a: [number, number, number, number];
  b: [number, number, number, number];
  /** Colour of the second light: 0 mint, 1 amber. */
  warmth: number;
  /** A visit is held inside. */
  held: number;
  /** The mark of the visit itself, so the same one can be recognised later. */
  seal: number;
  /** The seal of that visit answering when it is asked for again. */
  answer: number;
  /** A second half-hour standing beside the first. */
  second: number;
  /** The room goes quiet while two requests wait. */
  hush: number;
  /** A sheet of light standing in the glass: which way it faces (x, z), how far along that
      way it is, and how bright. Whatever it passes through is lit where it cuts. */
  cut: [number, number, number, number];
  /** Constrained, slow response to a fine pointer: -1 to 1. */
  lean: [number, number];
}

const COMMON = `
#define T ${THICK.toFixed(3)}
#define R ${CORNER.toFixed(3)}
#define B 0.042
/* The corner tightens gradually, as a hand-finished one does. A plain quarter circle
   starts all at once, and every reflection breaks where it does. */
float flat2(vec2 p){ vec2 q=abs(p)-(1.-R); vec2 m=max(q,1e-5); return pow(pow(m.x,2.6)+pow(m.y,2.6),1./2.6)+min(max(q.x,q.y),0.)-R; }
float slab(vec3 p){ vec2 w=vec2(flat2(p.xz),abs(p.y-T*.5)-T*.5)+B; return min(max(w.x,w.y),0.)+length(max(w,0.))-B; }
vec3 face(vec3 p){ const vec2 e=vec2(1.,-1.)*.0012; return normalize(e.xyy*slab(p+e.xyy)+e.yyx*slab(p+e.yyx)+e.yxy*slab(p+e.yxy)+e.xxx*slab(p+e.xxx)); }
float inside(inout vec3 p, vec3 d){ float s=0.; for(int i=0;i<26;i++){ float h=-slab(p); if(h<.0006&&i>1) break; h=max(h,.0025); p+=d*h; s+=h; } return s; }
float fresnel(float c,float n1,float n2){ float r=(n1-n2)/(n1+n2); r*=r; return r+(1.-r)*pow(clamp(1.-c,0.,1.),5.); }
const vec3 MINT=vec3(.42,.93,.70), AMBER=vec3(1.,.60,.22);
const vec3 LAMP_A=normalize(vec3(.80,-.27,-.16)), LAMP_B=normalize(vec3(-.20,-.29,.80));
/* Cast glass is never quite flat. The unevenness is what gathers light into threads. */
vec3 wave(vec3 p){ return vec3(sin(p.z*4.1+p.y*5.+1.3)+.55*sin(p.z*9.7-p.y*6.+.4),.9*sin(p.x*3.7+p.z*4.6)+.5*sin(p.y*9.+p.x*3.+p.z*7.),sin(p.x*4.3-p.y*5.+.6)+.55*sin(p.x*10.3+p.y*6.)); }
`;

const CAUSTIC_VERT = `#version 300 es
precision highp float;
uniform int uSide; uniform float uLamp; out vec3 vLight;
${COMMON}
float hash(float n){ return fract(sin(n)*43758.5453); }
void main(){
  int i=gl_VertexID; vec2 g=(vec2(float(i%uSide),float(i/uSide))+vec2(hash(float(i)),hash(float(i)+.5)))/float(uSide)*2.-1.;
  vec3 d=uLamp<.5?LAMP_A:LAMP_B; vec3 u=normalize(cross(d,vec3(0,1,0))), v=cross(u,d);
  vec3 p=vec3(0,T*.5,0)-d*4.+u*g.x*1.6+v*g.y*1.05;
  gl_Position=vec4(9.,9.,0.,1.); gl_PointSize=1.; vLight=vec3(0.);
  bool met=false;
  for(int k=0;k<40;k++){ float h=slab(p); if(h<.0008){ met=true; break; } p+=d*h; if(dot(p,d)>4.) break; }
  if(!met) return;
  vec3 n=normalize(face(p)+wave(p)*.062); float f=fresnel(max(-dot(d,n),0.),1.,1.5); vec3 r=refract(d,n,1./1.5); float through=1.-f, far=0.;
  for(int b=0;b<5;b++){
    p-=face(p)*.002; far+=inside(p,r); n=normalize(face(p)+wave(p*1.13+2.)*.062); vec3 o=refract(r,-n,1.5);
    if(o!=vec3(0.)){
      through*=1.-fresnel(dot(r,n),1.5,1.);
      if(p.y<.012&&n.y<-.6) return;
      if(o.y>-.03) return;
      p+=o*(p.y/-o.y);
      vec3 tint=exp(-far*(uLamp<.5?vec3(.22,.34,.75):vec3(1.35,.26,.62)));
      vLight=(uLamp<.5?vec3(1.,.56,.17):vec3(.30,.95,.52))*tint*through;
      gl_Position=vec4(p.xz/3.6,0.,1.); return;
    }
    r=reflect(r,-n);
  }
}`;
const CAUSTIC_FRAG = `#version 300 es
precision highp float; in vec3 vLight; out vec4 o; uniform float uPower; void main(){ o=vec4(vLight*uPower,1.); }`;

const SCENE = `
uniform sampler2D uCaustic; uniform vec4 uA,uB; uniform float uWarm,uHeld,uSeal,uAnswer,uSecond,uHush; uniform vec2 uLean; uniform vec3 uEye; uniform vec4 uCut;
float cutAt(vec3 p){ return dot(p.xz,uCut.xy)-uCut.z; }
const vec3 SHEET=vec3(.80,1.,.86);
const vec3 NIGHT=vec3(.00091,.0116,.0091); /* #031c18, the page itself */
vec3 tone(float w){ return mix(MINT,AMBER,w); }
float leaf(vec2 p, vec2 c, float a, float l, float w){ p-=c; p=mat2(cos(a),-sin(a),sin(a),cos(a))*p; p.x/=l; p.y/=w*(1.-.32*p.x); return length(p); }
/* A spray of eucalyptus stands between the warm lamp and the glass. */
float spray(vec2 p,float soft){
  float s=0.; vec2 q=p; float stem=abs(q.y-.10*sin(q.x*2.1+.4)-.05); float d=1.;
  for(int i=0;i<15;i++){ float t=float(i); float x=-.80+t*.122; float y=.10*sin(x*2.1+.4)+.05; float side=mod(t,2.)<.5?1.:-1.; float big=mix(.040,.112,smoothstep(0.,9.,t))*(.86+.22*sin(t*2.3+.5));
    d=min(d,leaf(q,vec2(x+.03,y+side*(big*.95)),side*1.0+.25*sin(t*3.),big*1.06,big*.94)); }
  s=1.-smoothstep(1.-soft,1.+soft,d*1.);
  return max(s,(1.-smoothstep(.004,.004+soft*.03,stem))*step(-.80,q.x)*step(q.x,.95));
}
float pane(float x,float y,float w,float h,float soft){ return smoothstep(w+soft,w-soft,abs(x))*smoothstep(h+soft,h-soft,abs(y)); }
/* Cool on the window’s side of the glass, warm on the sun’s. */
vec3 grade(vec3 p){ return mix(vec3(.17,.86,.50),vec3(1.,.47,.10),smoothstep(-.35,.95,p.x-p.z)); }
vec3 lamp(vec3 d, vec3 tint){
  // A dark room. A tall cool window behind to the left, a low sun to the right, and two
  // narrow strips that only the rounded edges ever find.
  float az=atan(d.x,-d.z), el=d.y; float lean=uLean.x*.10;
  vec3 c=vec3(.0012,.0125,.0085)*(1.+1.4*max(el,0.));
  float bars=(.12+.88*smoothstep(.02,.07,abs(abs(az+1.02-lean)-.16)))*(.35+.65*smoothstep(-.02,.46,el));
  c+=tint*(4.4*pane(az+1.02-lean,el-.30,.32,.20,.16)*bars+4.2*pane(az+.10-lean,el-.30,.42,.15,.22)+30.*pane(az-.98-lean,el-.44,.36,.15,.09)
    +14.*pane(az+2.52-lean,el-.44,.42,.13,.09));
  return c;
}
/* Only the creases, where many rays cross, are bright enough to see in this room, and
   they fade within a hand of the glass. */
vec3 pool(vec2 p, float d){ vec2 uv=p/7.2+.5; vec3 fine=textureLod(uCaustic,uv,.6).rgb, wide=textureLod(uCaustic,uv,2.6).rgb;
  float most=max(fine.r,max(fine.g,fine.b)), round=max(wide.r,max(wide.g,wide.b)); float crease=smoothstep(.10,.9,most)*smoothstep(.95,1.7,most/(round+.05));
  return (fine*(crease*1.7+.16*smoothstep(.05,.5,most))+wide*.16)*exp(-max(d,0.)*1.7)*smoothstep(1.5,.5,d); }
vec3 plinth(vec3 p, bool under){
  vec2 q=p.xz; float r=length(q);
  vec3 c=NIGHT*(1.+.75*exp(-r*r*.30));
  float d=flat2(q); float d2=flat2(q-vec2(2.,0.)); 
  if(!under){
    float shade=1.-.86*exp(-max(d,0.)*5.5); c*=mix(1.,shade,.9); c*=mix(1.,1.-.86*exp(-max(d2,0.)*5.5),uSecond);
    vec3 k=pool(q,d)*(1.-uSecond*smoothstep(.0,.1,q.x-.9)); vec2 other=q-vec2(2.,0.); k+=uSecond*pool(vec2(-other.x,other.y),d2)*smoothstep(.0,.1,q.x-1.1);
    c+=k*.60*(1.-.35*uHush)*smoothstep(0.,.03,d+.02);
    c+=SHEET*uCut.w*.20*exp(-abs(cutAt(p))*70.)*exp(-max(d,0.)*2.1)*smoothstep(0.,.05,d+.02);
    float glow=exp(-max(d,0.)*3.2)*.05; c+=MINT*glow*uHeld*vec3(.55,1.,.8);
  } else {
    // Light that came in from the side lies along the far edge, with the leaves in it.
    vec2 s=vec2(q.x,-q.y); 
    float spill=smoothstep(-.75,.45,q.x)*smoothstep(-.28,-.86,q.y)+.75*smoothstep(.42,1.02,q.x)*smoothstep(.75,-.75,q.y);
    vec2 l=vec2((q.x-.20+uLean.x*.012),-(q.y+.50+uLean.y*.01)); l=mat2(.93,.37,-.37,.93)*l; 
    float leafs=spray(l*.92+vec2(0.,.01),.15); mat2 twig=mat2(.80,-.60,.60,.80); leafs=max(leafs,.92*spray(twig*(l-vec2(.10,-.20))*1.45,.20));
    c=vec3(.0008,.0118,.0056)+vec3(1.,.56,.09)*(.02+.72*pow(clamp(max(q.x,-q.y)*.5+.5,0.,1.),7.))*spill*(1.-.97*leafs)*(1.-.4*uHush);
    // Light gathers just inside the foot of the wall, thicker in some places than others.
    float along=atan(q.y,q.x); float bands=.18+.82*pow(.5+.5*sin(along*9.+1.7*sin(along*4.+.6)),4.);
    c+=grade(vec3(q.x,0.,q.y))*(exp(-abs(d+.035)*46.)*.95+exp(-abs(d+.10)*18.)*.16)*bands;
    c+=vec3(.05,.42,.24)*.035*smoothstep(.1,-1.,q.x)*smoothstep(1.1,-.6,q.y);
  }
  return c;
}
vec3 spark(vec3 a, vec3 b, vec4 l, vec3 c){ if(l.w<.002) return vec3(0.); vec3 d=b-a; float len=length(d); d/=len; float t=clamp(dot(l.xyz-a,d),0.,len); vec3 m=a+d*t-l.xyz; float q=dot(m,m); return c*l.w*(.0034/(q+.0022)+.05*exp(-q*14.)); }
vec3 away(vec3 p, vec3 d){ if(d.y<-.012){ vec3 g=p+d*(max(p.y,0.)/-d.y); if(dot(g.xz,g.xz)<60.) return plinth(g,false); } return lamp(d,grade(p)); }
/* The visit that is held: a low sun and its horizon, set into the floor of the glass. */
float sealAt(vec2 q){ q=vec2(q.x-q.y,q.x+q.y)*.7071; q.y-=.47; float r=length(q); float up=step(q.y,0.); float w=.007; float grown=smoothstep(.27*uSeal+.006,.27*uSeal-.02,q.y<0.?r:abs(q.x)*1.15)*step(.001,uSeal);
  float a=(1.-smoothstep(w,w+.006,abs(r-.155)))*up+(1.-smoothstep(w,w+.006,abs(r-.205)))*up+(1.-smoothstep(.100,.108,r))*up;
  a+=(1.-smoothstep(w,w+.006,abs(q.y-.028)))*step(abs(q.x),.215)+(1.-smoothstep(w,w+.006,abs(q.y-.066)))*step(abs(q.x),.12); return min(a,1.)*grown; }
`;

const GROUND_VERT = `#version 300 es
precision highp float; out vec2 v; void main(){ v=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2))*2.-1.; gl_Position=vec4(v,.999,1.); }`;
const GROUND_FRAG = `#version 300 es
precision highp float; in vec2 v; out vec4 o; uniform vec3 uRight,uUp,uOut; uniform vec2 uLens;
${COMMON}${SCENE}
void main(){ vec3 d=normalize(uRight*v.x/uLens.x+uUp*v.y/uLens.y-uOut); vec3 c=NIGHT; if(d.y<-.01){ vec3 p=uEye+d*(uEye.y/-d.y); c=plinth(p,false); c+=spark(uEye,p,uA,MINT)*.5+spark(uEye,p,uB,tone(uWarm))*.5; }
  c=c/(1.+c*.32); c=pow(c,vec3(1./2.2)); vec2 e=abs(v); float edge=smoothstep(1.,.80,max(e.x,e.y))*smoothstep(1.16,.66,length(v)); o=vec4(c*edge,edge); }`;

const SLAB_VERT = `#version 300 es
precision highp float; layout(location=0) in vec3 aP; uniform mat4 uM; uniform float uShift; out vec3 vP; void main(){ vP=aP; gl_Position=uM*vec4(aP+vec3(uShift,0,0),1.); }`;
const SLAB_FRAG = `#version 300 es
precision highp float; in vec3 vP; out vec4 o; uniform float uShift,uPresence; uniform int uTaps;
${COMMON}${SCENE}
/* No casting has perfectly flat walls. Seen from inside, that is what breaks a window
   into streaks instead of one even band. */
vec3 uneven(vec3 p, vec3 m){ float wall=1.-smoothstep(.2,.7,abs(m.y)); return normalize(m+wave(p*vec3(1.6,.5,1.6))*.05*wall); }
vec3 through(vec3 p){
  vec3 off=vec3(uShift,0,0); vec3 eye=uEye-off, at=p, d=normalize(p-eye), n=face(p); float first=1.-step(.5,uShift);
  vec4 la=uA, lb=uB; la.xyz-=off; lb.xyz-=off;
  float f=fresnel(max(-dot(d,n),0.),1.,1.5); vec3 up=reflect(d,n); vec3 c=lamp(up,grade(at))*f;
  // The polished top gives back a little of the window, broken by the same leaves.
  float wall=(1.-smoothstep(.12,.45,abs(n.y)))*smoothstep(0.,.05,p.y)*smoothstep(T,T-.05,p.y);
  float run=p.x*1.7-p.z*2.1; float streak=pow(.5+.5*sin(run*3.7+.9*sin(run*2.3+1.)),22.)+.35*pow(.5+.5*sin(run*8.1+1.4),30.);
  c+=grade(p)*wall*streak*.30*(.45+.55*p.y/T)*(1.-.3*uHush);
  float line=abs(cutAt(p+off)); c+=SHEET*uCut.w*(.75*exp(-line*170.)+.10*exp(-line*24.));
  vec3 r=refract(d,n,1./1.5), left=vec3(1.-f); float held=uHeld;
  for(int b=0;b<5;b++){
    vec3 from=p; p-=n*(b==0?.003:0.); float s=inside(p,r); vec3 m=uneven(p,face(p));
    left*=exp(-s*vec3(.95,.24,.55));
    c+=left*(spark(from,p,la,MINT)*first+spark(from,p,lb,tone(uWarm))*first);
    // Where this ray goes through the sheet, the glass itself is lit: brightest along the
    // top and the foot, and around any request that is crossing at the time.
    float ca=cutAt(from+off), cb=cutAt(p+off);
    if(uCut.w>.002&&ca*cb<0.){ vec3 x=mix(from,p,ca/(ca-cb)); float along=dot(x.xz,vec2(-uCut.y,uCut.x));
      vec3 q=x-la.xyz, k=x-lb.xyz;
      c+=left*uCut.w*(SHEET*(.055+.30*exp(-x.y*26.)+.05*sin(along*9.+sin(along*4.))*.5)+MINT*la.w*1.5*exp(-dot(q.xz,q.xz)*22.)+tone(uWarm)*lb.w*1.5*exp(-dot(k.xz,k.xz)*22.)); }
    vec3 mid=(from+p)*.5; c+=left*MINT*vec3(.35,1.,.62)*held*s*(.018+.075*exp(-dot(mid.xz,mid.xz)*1.7));
    if(m.y<-.75){
      vec3 g=plinth(vec3(p.x,0.,p.z)+off*0.,true);
      float seal=sealAt(p.xz)*first; g+=mix(vec3(.30,.95,.62),vec3(1.,.95,.75),uAnswer)*seal*(.42+1.25*uAnswer);
      float ring=uAnswer*(1.-uAnswer)*4.; vec2 q=vec2(p.x-p.z,p.x+p.z)*.7071-vec2(0.,.47); g+=MINT*ring*.5*exp(-abs(length(q)-.25-uAnswer*.20)*26.)*first;
      c+=left*g; left*=.10; r=reflect(r,-m);
    } else {
      vec3 e=refract(r,-m,1.5); float g=e==vec3(0.)?1.:fresnel(dot(r,m),1.5,1.);
      if(g<1.) c+=left*(1.-g)*away(p,e)*vec3(.80,1.,.90)*(b==0?mix(.05,1.,pow(clamp(p.y/T,0.,1.),3.)):.8*smoothstep(.02,.36,-flat2(p.xz)));
      left*=g; r=reflect(r,-m);
    }
    if(max(left.r,max(left.g,left.b))<.012) break;
    n=m; p-=m*.003;
  }
  c+=left*vec3(.003,.018,.012);
  // Where the warm lamp first touches the edge there is one bright point.
  vec3 h=vec3(1.0-B*.6,T-B*.5,-.30-.10*uLean.x); float q=length(at-h); c+=AMBER*(.0021/(q*q*3.+.0009)*exp(-q*1.5)+.10*exp(-q*16.))*(1.-.45*uHush)*(1.-uSecond*(1.-step(.5,uShift)));
  c=c*(c+.0004)/(c+.0052); c=c/(1.+c*.30); return pow(c,vec3(1./2.2));
}
const vec2 TAP[4]=vec2[4](vec2(-.125,-.375),vec2(.125,.375),vec2(.375,-.125),vec2(-.375,.125));
void main(){
  vec3 sx=dFdx(vP), sy=dFdy(vP), c=vec3(0.);
  for(int i=0;i<uTaps;i++){ vec3 p=vP+sx*TAP[i].x+sy*TAP[i].y; p-=face(p)*slab(p); c+=through(p); }
  o=vec4(c/float(uTaps),1.)*uPresence;
}`;

function mesh() {
  // The rounded outline, swept through a rounded edge at the top and the bottom.
  const outline: [number, number, number, number][] = [];
  const arc = 20;
  for (let quarter = 0; quarter < 4; quarter += 1)
    for (let step = 0; step <= arc; step += 1) {
      const angle = ((quarter + step / arc) * Math.PI) / 2;
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      const soft = (Math.abs(cos) ** 2.6 + Math.abs(sin) ** 2.6) ** (-1 / 2.6);
      const [x, z] = [cos * soft, sin * soft];
      const sx = quarter === 0 || quarter === 3 ? 1 : -1;
      const sz = quarter < 2 ? 1 : -1;
      outline.push([
        sx * (1 - CORNER) + x * CORNER,
        sz * (1 - CORNER) + z * CORNER,
        x,
        z,
      ]);
    }
  const bevel = 0.042;
  const rings: [number, number][] = [];
  for (let step = 0; step <= 7; step += 1) {
    const angle = (step / 7) * (Math.PI / 2);
    rings.push([
      -bevel + bevel * Math.sin(angle),
      bevel - bevel * Math.cos(angle),
    ]);
  }
  for (let step = 7; step >= 0; step -= 1) {
    const angle = (step / 7) * (Math.PI / 2);
    rings.push([
      -bevel + bevel * Math.sin(angle),
      THICK - bevel + bevel * Math.cos(angle),
    ]);
  }
  const points: number[] = [];
  for (const [push, y] of rings)
    for (const [x, z, nx, nz] of outline)
      points.push(x + nx * push, y, z + nz * push);
  const n = outline.length;
  const index: number[] = [];
  for (let ring = 0; ring < rings.length - 1; ring += 1)
    for (let at = 0; at < n; at += 1) {
      const next = (at + 1) % n;
      const [a, b, c, d] = [
        ring * n + at,
        ring * n + next,
        (ring + 1) * n + at,
        (ring + 1) * n + next,
      ];
      index.push(a, c, b, b, c, d);
    }
  const top = points.length / 3;
  points.push(0, THICK, 0);
  const last = (rings.length - 1) * n;
  for (let at = 0; at < n; at += 1)
    index.push(top, last + ((at + 1) % n), last + at);
  return { points: new Float32Array(points), index: new Uint16Array(index) };
}

export class GlassError extends Error {}

export function createGlass(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    antialias: true,
    premultipliedAlpha: true,
    powerPreference: "high-performance",
  });
  if (!gl) throw new GlassError("No WebGL 2 here");
  const made: {
    programs: WebGLProgram[];
    textures: WebGLTexture[];
    buffers: WebGLBuffer[];
    arrays: WebGLVertexArrayObject[];
  } = { programs: [], textures: [], buffers: [], arrays: [] };
  const program = (vertex: string, fragment: string) => {
    const linked = gl.createProgram()!;
    const shaders = (
      [
        [gl.VERTEX_SHADER, vertex],
        [gl.FRAGMENT_SHADER, fragment],
      ] as const
    ).map(([kind, source]) => {
      const shader = gl.createShader(kind)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(linked, shader);
      return shader;
    });
    gl.linkProgram(linked);
    made.programs.push(linked);
    const names = new Map<string, WebGLUniformLocation | null>();
    return {
      linked,
      check() {
        if (!gl.getProgramParameter(linked, gl.LINK_STATUS))
          throw new GlassError(
            shaders.map((shader) => gl.getShaderInfoLog(shader)).join("\n") ||
              gl.getProgramInfoLog(linked) ||
              "The glass didn’t set",
          );
        shaders.forEach((shader) => gl.deleteShader(shader));
      },
      at(name: string) {
        if (!names.has(name))
          names.set(name, gl.getUniformLocation(linked, name));
        return names.get(name)!;
      },
    };
  };
  const rays = program(CAUSTIC_VERT, CAUSTIC_FRAG);
  const ground = program(GROUND_VERT, GROUND_FRAG);
  const body = program(SLAB_VERT, SLAB_FRAG);
  const empty = gl.createVertexArray()!;
  const solid = gl.createVertexArray()!;
  made.arrays.push(empty, solid);
  const shape = mesh();
  gl.bindVertexArray(solid);
  for (const [target, data] of [
    [gl.ARRAY_BUFFER, shape.points],
    [gl.ELEMENT_ARRAY_BUFFER, shape.index],
  ] as const) {
    const buffer = gl.createBuffer()!;
    made.buffers.push(buffer);
    gl.bindBuffer(target, buffer);
    gl.bufferData(target, data, gl.STATIC_DRAW);
  }
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  const caustic = gl.createTexture()!;
  made.textures.push(caustic);

  /** Send the lamps’ rays through the slab once. */
  function cast() {
    const size = 1024;
    const float =
      gl!.getExtension("EXT_color_buffer_float") ??
      gl!.getExtension("EXT_color_buffer_half_float");
    gl!.bindTexture(gl!.TEXTURE_2D, caustic);
    if (float)
      gl!.texImage2D(
        gl!.TEXTURE_2D,
        0,
        gl!.RGBA16F,
        size,
        size,
        0,
        gl!.RGBA,
        gl!.HALF_FLOAT,
        null,
      );
    else
      gl!.texImage2D(
        gl!.TEXTURE_2D,
        0,
        gl!.RGBA8,
        size,
        size,
        0,
        gl!.RGBA,
        gl!.UNSIGNED_BYTE,
        null,
      );
    gl!.texParameteri(
      gl!.TEXTURE_2D,
      gl!.TEXTURE_MIN_FILTER,
      gl!.LINEAR_MIPMAP_LINEAR,
    );
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_S, gl!.CLAMP_TO_EDGE);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE);
    const target = gl!.createFramebuffer();
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, target);
    gl!.framebufferTexture2D(
      gl!.FRAMEBUFFER,
      gl!.COLOR_ATTACHMENT0,
      gl!.TEXTURE_2D,
      caustic,
      0,
    );
    gl!.viewport(0, 0, size, size);
    gl!.clearColor(0, 0, 0, 1);
    gl!.clear(gl!.COLOR_BUFFER_BIT);
    if (
      float &&
      gl!.checkFramebufferStatus(gl!.FRAMEBUFFER) === gl!.FRAMEBUFFER_COMPLETE
    ) {
      const side = 1500;
      gl!.useProgram(rays.linked);
      gl!.bindVertexArray(empty);
      gl!.disable(gl!.DEPTH_TEST);
      gl!.enable(gl!.BLEND);
      gl!.blendFunc(gl!.ONE, gl!.ONE);
      gl!.uniform1i(rays.at("uSide"), side);
      for (const lamp of [0, 1]) {
        gl!.uniform1f(rays.at("uLamp"), lamp);
        gl!.uniform1f(rays.at("uPower"), lamp ? 0.036 : 0.084);
        gl!.drawArrays(gl!.POINTS, 0, side * side);
      }
      gl!.disable(gl!.BLEND);
    }
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, null);
    gl!.deleteFramebuffer(target);
    gl!.bindTexture(gl!.TEXTURE_2D, caustic);
    gl!.generateMipmap(gl!.TEXTURE_2D);
  }

  let ready = false;
  const begin = () => {
    [rays, ground, body].forEach((item) => item.check());
    cast();
    ready = true;
  };
  return {
    /** Compile without holding up the page where the browser allows it. */
    async prepare(): Promise<void> {
      const parallel = gl.getExtension("KHR_parallel_shader_compile");
      if (parallel)
        for (let turn = 0; turn < 600; turn += 1) {
          if (gl.isContextLost()) throw new GlassError("The context was lost");
          if (
            [rays, ground, body].every((item) =>
              gl.getProgramParameter(
                item.linked,
                parallel.COMPLETION_STATUS_KHR,
              ),
            )
          )
            break;
          await new Promise((done) => setTimeout(done, 16));
        }
      if (!ready) begin();
    },
    draw(light: Light, width: number, height: number, density: number) {
      if (!ready || gl.isContextLost()) return;
      const [w, h] = [
        Math.max(1, Math.round(width * density)),
        Math.max(1, Math.round(height * density)),
      ];
      if (canvas.width !== w || canvas.height !== h)
        [canvas.width, canvas.height] = [w, h];
      const seen = lens(light.view, width, height);
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.bindTexture(gl.TEXTURE_2D, caustic);
      const shared = (item: typeof ground) => {
        gl.useProgram(item.linked);
        gl.uniform3fv(item.at("uEye"), seen.eye);
        gl.uniform4fv(item.at("uA"), light.a);
        gl.uniform4fv(item.at("uB"), light.b);
        gl.uniform1f(item.at("uWarm"), light.warmth);
        gl.uniform1f(item.at("uHeld"), light.held);
        gl.uniform1f(item.at("uSeal"), light.seal);
        gl.uniform1f(item.at("uAnswer"), light.answer);
        gl.uniform1f(item.at("uSecond"), light.second);
        gl.uniform1f(item.at("uHush"), light.hush);
        gl.uniform2fv(item.at("uLean"), light.lean);
        gl.uniform4fv(item.at("uCut"), light.cut);
      };
      shared(ground);
      gl.uniform3fv(ground.at("uRight"), seen.right);
      gl.uniform3fv(ground.at("uUp"), seen.up);
      gl.uniform3fv(ground.at("uOut"), seen.out);
      gl.uniform2f(ground.at("uLens"), seen.fx, seen.fy);
      gl.bindVertexArray(empty);
      gl.disable(gl.BLEND);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      shared(body);
      gl.uniformMatrix4fv(body.at("uM"), false, seen.matrix);
      gl.uniform1i(body.at("uTaps"), density > 1.4 ? 2 : 4);
      gl.bindVertexArray(solid);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      for (const [shift, presence] of [
        [0, 1],
        [2, light.second],
      ]) {
        if (presence < 0.004) continue;
        gl.uniform1f(body.at("uShift"), shift);
        gl.uniform1f(body.at("uPresence"), presence);
        gl.drawElements(gl.TRIANGLES, shape.index.length, gl.UNSIGNED_SHORT, 0);
      }
      gl.disable(gl.BLEND);
    },
    dispose() {
      made.programs.forEach((item) => gl.deleteProgram(item));
      made.textures.forEach((item) => gl.deleteTexture(item));
      made.buffers.forEach((item) => gl.deleteBuffer(item));
      made.arrays.forEach((item) => gl.deleteVertexArray(item));
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
export type Glass = ReturnType<typeof createGlass>;
