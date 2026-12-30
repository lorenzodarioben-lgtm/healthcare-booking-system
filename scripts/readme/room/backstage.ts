// The clinic seen from places a visitor never stands. The room, its light and every slab of
// garden and coast are the site's own files. From the front this is the front page exactly:
// each slab has only been carried along the lines of sight to a nearer, smaller place, which
// the eye by the desk cannot tell. From anywhere else it is a stage set.
import { EYE, WALL, SEA, place, frameOf } from "../../../frontend/src/room/survey.ts";
import { WEATHER } from "../../../frontend/src/room/scene.ts";

const art = "/frontend/src/art/place/";
const canvas = document.querySelector("canvas")!;
const gl = canvas.getContext("webgl2", { alpha: false, antialias: true, preserveDrawingBuffer: true })!;

/** Real distance from the eye, and where that slab stands on this stage. */
const STAGE: [number, number][] = [[10, 10], [13, 11.1], [15.6, 12], [18.8, 13], [19, 13.1], [112, 14.5], [470, 15.6], [1600, 16.7], [8800, 18.2], [9000, 18.25]];
export function near(real: number, spread: number) {
  let k = 0;
  while (k < STAGE.length - 2 && real > STAGE[k + 1][0]) k += 1;
  const [[a, p], [b, q]] = [STAGE[k], STAGE[k + 1]];
  const t = (Math.log(real) - Math.log(a)) / (Math.log(b) - Math.log(a));
  const at = p + (q - p) * t;
  return 10 + (at - 10) * spread;
}

const HEAD = "#version 300 es\nprecision highp float;";
const LENS = `uniform vec4 lens; uniform vec2 size; uniform vec3 cam; uniform mat3 turnTo;
vec4 clip(vec3 w){ vec3 p=turnTo*(w-cam); float d=p.y; vec2 s=lens.yz*d+vec2(p.x,-p.z)*lens.x; return vec4((s/size*2.-d)*vec2(1.,-1.), d-.1, d); }`;
const MIX = `vec3 lin(vec3 c){return c*c*(c*.305306011+.682171111)+c*.012522878;}
vec3 dis(vec3 c){c=max(c,0.);return max(1.055*pow(c,vec3(.416666667))-.055,0.);}
vec3 blend(vec3 a,vec3 b,float t){return t<=0.?a:t>=1.?b:dis(mix(lin(a),lin(b),t));}`;
const ROOM_V = `${HEAD}${LENS}
layout(location=0) in vec3 at; layout(location=1) in vec2 spot; layout(location=2) in float sway;
uniform vec3 low,span; uniform float wind; out vec2 uv; out vec3 w;
void main(){ vec3 p=low+at*span; uv=spot;
  if(sway>0.){ float k=sway*sway; p.x+=k*(.011*sin(wind*.8+p.z*1.7)+.006*sin(wind*1.9+p.x*9.)); p.y+=k*.008*sin(wind*1.1+p.x*5.); p.z+=k*.003*sin(wind*2.3+p.x*13.+p.y*7.); }
  else if(sway<0.){ float k=sway*sway; p.y+=k*(.05*sin(wind*.55+p.x*2.2)+.022*sin(wind*1.25+p.x*6.+p.z*1.4)); p.x+=k*.018*sin(wind*.6+p.z*1.2); }
  w=p; gl_Position=clip(p); }`;
const ROOM_F = `${HEAD}${MIX}
uniform sampler2D a,b; uniform float turn,edge; uniform vec3 cut; in vec2 uv; in vec3 w; out vec4 ink;
void main(){ // The model stops where no visitor could see, which leaves torn edges. Two clean cuts tidy them.
  if(w.y<5.? w.x<-3.4||w.x>3.42||w.z>3.44||(w.z<.02&&w.y<2.47) : w.x<-1.6||w.x>min(5.6,4.9+(w.y-5.65)*.8)||w.z>3.8) discard;
  vec3 c=texture(a,uv).rgb; if(turn>0.) c=blend(c,texture(b,uv).rgb,turn);
  // Where no visitor could ever see, no light was baked. Those faces are drawn as a section is.
  float dark=1.-smoothstep(.012,.035,max(c.r,max(c.g,c.b))); ink=vec4(mix(c,cut,dark*edge),1.); }`;
const SLAB_V = `${HEAD}${LENS}
layout(location=0) in vec2 corner; uniform vec4 on,cut; uniform float depth; out vec2 uv,rel;
void main(){ vec2 s=mix(on.xy,on.zw,corner); vec3 from=vec3(${EYE.map((n) => n.toFixed(3))}); vec3 p=from+(vec3(s.x,${WALL.toFixed(2)},s.y)-from)*(depth/${WALL.toFixed(2)});
  uv=mix(cut.xy,cut.zw,vec2(corner.x,1.-corner.y)); rel=corner; gl_Position=clip(p); }`;
const SLAB_F = `${HEAD}${MIX}
uniform sampler2D a,b; uniform float turn,wind,edge,glass; uniform vec4 cut; uniform vec3 stir,rim; in vec2 uv,rel; out vec4 ink;
void main(){ vec2 q=uv; if(stir.x>0.){ float k=smoothstep(stir.z,1.,rel.y)*stir.x; q+=k*vec2(sin(wind*.9+rel.x*17.+rel.y*9.)+.5*sin(wind*2.1+rel.x*47.),.5*sin(wind*1.3+rel.x*31.+rel.y*19.)); q=clamp(q,cut.xy,cut.zw);}
  vec4 c=texture(a,q); if(turn>0.){ vec4 d=texture(b,q); float m=mix(c.a,d.a,turn); c=m>.002?vec4(blend(c.rgb/max(c.a,.004),d.rgb/max(d.a,.004),turn)*m,m):vec4(0.);}
  // Behind the scenes, a fine edge shows what each flat is painted on.
  vec2 f=min(rel,1.-rel)/fwidth(rel); float line=clamp(1.9-min(f.x,f.y),0.,1.)*edge;
  c=c+vec4(rim,1.)*glass*edge*(1.-c.a); c=mix(c,vec4(rim,1.),line*.8); ink=c; }`;
const SEA_V = `${HEAD}${LENS}
layout(location=0) in vec2 corner; uniform float near[65]; out vec3 p;
void main(){ float u=corner.y; float y=30.*pow(300.,u); float x0=mix(-.36,2.66,corner.x)/${WALL.toFixed(2)}*y; p=vec3(x0,y,${SEA.toFixed(2)});
  float k=u*64.; int i=int(min(floor(k),63.)); float d=mix(near[i],near[i+1],k-float(i)); vec3 from=vec3(${EYE.map((n) => n.toFixed(3))}); gl_Position=clip(from+(p-from)*(d/y)); }`;
const SEA_F = `${HEAD}${MIX}
uniform sampler2D waves,skyA,skyB,slabA,slabB; uniform float turn,time,fine0; uniform vec4 skyOn,landOn,landCut,pointOn,pointCut;
uniform vec3 sunA,sunB,sunInkA,sunInkB,deepA,deepB,shoalA,shoalB; in vec3 p; out vec4 ink;
const vec3 eye=vec3(${EYE.map((n) => n.toFixed(3))});
vec2 wall(vec3 r){ return vec2(r.x,r.z)/max(r.y,.02)*${WALL.toFixed(2)}+vec2(0.,${EYE[2]}); }
vec3 skyAt(vec3 r,float rough){ vec2 w=(wall(r)-skyOn.xy)/(skyOn.zw-skyOn.xy); vec2 q=clamp(vec2(w.x,1.-w.y),.002,.998); float l=rough*7.; vec3 c=lin(textureLod(skyA,q,l).rgb); return turn>0.?mix(c,lin(textureLod(skyB,q,l).rgb),turn):c; }
vec4 body(vec4 on,vec4 cut,vec3 from,vec3 r,float depth,float l){ vec3 h=from+r*((depth-from.y)/max(r.y,.02)); vec3 v=h-eye; vec2 w=(wall(v)-on.xy)/(on.zw-on.xy); if(w.x<0.||w.x>1.||w.y>1.) return vec4(0.); w.y=max(w.y,.02);
  vec2 q=mix(cut.xy,cut.zw,vec2(w.x,1.-w.y)); vec4 c=textureLod(slabA,q,l); if(turn>0.) c=mix(c,textureLod(slabB,q,l),turn); return vec4(lin(c.rgb/max(c.a,.01))*c.a,c.a); }
void main(){ vec3 v=p-eye; float d=length(v); v/=d;
  vec2 o=p.xy; vec4 s1=texture(waves,o/11.+vec2(.012,-.021)*time)*2.-1.; vec4 s2=texture(waves,o.yx/7.3+vec2(-.017,.013)*time)*2.-1.; vec4 s3=texture(waves,o/83.+vec2(.0021,-.0043)*time)*2.-1.;
  vec2 fine=s1.xy*.11+s2.yx*.085; vec2 swell=vec2(texture(waves,o.yx/61.-vec2(.0031,.0012)*time).z*2.-1.,s3.z)*vec2(.028,.055);
  float hid=1.-1./(1.+p.y*p.y*fine0*2.2); fine*=1.-hid;
  vec2 slope=fine+swell; float far=1.-exp(-d/170.); float rough=mix(.05,.125,max(far,hid*.7));
  vec3 n=normalize(vec3(-slope,1.)); float c=clamp(dot(n,-v),.0,1.); float f=.02+.98*pow(1.-c,5.)/(1.+rough*14.); f=clamp(f,0.,1.);
  vec3 r=reflect(v,n); r.z=abs(r.z)+rough*.32; r=normalize(r); vec3 up=skyAt(r,clamp(rough*2.4,.0,.6));
  vec4 land=body(landOn,landCut,p,r,1600.,2.+far*2.); up=mix(up,land.rgb/max(land.a,.01),land.a*.85); vec4 pt=body(pointOn,pointCut,p,r,112.,1.5); if(p.y<112.) up=mix(up,pt.rgb/max(pt.a,.01),pt.a*.8);
  vec3 deep=mix(deepA,deepB,turn), shoal=mix(shoalA,shoalB,turn); vec3 under=mix(shoal,deep,smoothstep(34.,150.,p.y+slope.x*40.)); under*=.82+1.6*max(0.,slope.y+.05); vec3 col=mix(under,up,f);
  vec3 sun=normalize(mix(sunA,sunB,turn)), si=mix(sunInkA,sunInkB,turn); vec3 h=normalize(sun-v); vec2 need=-h.xy/h.z; float var=mix(.0009,.0075,far); vec2 off=need-slope; float glit=exp(-dot(off,off)/(2.*var))/(6.2832*var); col+=si*glit*(.04+.96*pow(1.-max(dot(h,sun),0.),5.))*.052;
  vec3 air=skyAt(normalize(vec3(v.x,v.y,.012)),.45); col=mix(col,air,1.-exp(-d/5200.));
  col=col/(1.+max(0.,max(col.r,max(col.g,col.b))-.8)*.55); ink=vec4(dis(col),1.); }`;

function program(v: string, f: string) {
  const p = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)!);
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)!);
  const u: Record<string, WebGLUniformLocation> = {};
  for (let k = 0; k < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); k += 1) {
    const { name } = gl.getActiveUniform(p, k)!;
    u[name] = gl.getUniformLocation(p, name)!;
  }
  return { p, u };
}
const SIGN_V = `${HEAD}${LENS}
layout(location=0) in vec2 corner; uniform vec4 on; out vec2 uv; out vec3 w;
void main(){ vec2 s=mix(on.xy,on.zw,corner); uv=vec2(corner.x,1.-corner.y); w=vec3(s.x,${(WALL - 0.004).toFixed(3)},s.y); gl_Position=clip(w); }`;
const SIGN_F = `${HEAD}
uniform sampler2D a; uniform float how; in vec2 uv; in vec3 w; out vec4 ink; void main(){ ink=texture(a,uv)*how; }`;
const LINE_V = `${HEAD}${LENS}
layout(location=0) in vec2 corner; uniform vec3 from,to; uniform float wide; out float along;
void main(){ vec4 a=clip(from),b=clip(to); vec2 p=a.xy/a.w,q=b.xy/b.w; vec2 n=normalize((q-p)*size); n=vec2(-n.y,n.x)/size*wide; vec4 c=mix(a,b,corner.x); c.xy+=n*(corner.y*2.-1.)*c.w; along=corner.x; gl_Position=c; }`;
const LINE_F = `${HEAD}
uniform vec3 tint; uniform float how; in float along; out vec4 ink; void main(){ ink=vec4(tint,1.)*how; }`;
const inks = { sign: program(SIGN_V, SIGN_F), line: program(LINE_V, LINE_F), room: program(ROOM_V, ROOM_F), slab: program(SLAB_V, SLAB_F), sea: program(SEA_V, SEA_F) };

async function hang(name: string, repeat = false) {
  const image = await createImageBitmap(await (await fetch(art + name)).blob(), { colorSpaceConversion: "none", premultiplyAlpha: "premultiply" });
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.generateMipmap(gl.TEXTURE_2D);
  const edge = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, edge);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, edge);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  const soft = gl.getExtension("EXT_texture_filter_anisotropic")!;
  gl.texParameteri(gl.TEXTURE_2D, soft.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  image.close();
  return t;
}
const strip = (data: number[]) => {
  const v = gl.createVertexArray();
  gl.bindVertexArray(v);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  return v;
};
const quad = strip([0, 0, 1, 0, 0, 1, 1, 1]);
const ROWS = 256;
const rows: number[] = [];
for (let r = 0; r < ROWS; r += 1) for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 0], [1, 1], [0, 1]]) rows.push(x, (r + y) / ROWS);
const bay = strip(rows);

const file = await (await fetch(`${art}room.bin`)).arrayBuffer();
const [vertices, count] = new Uint32Array(file, 0, 2);
const mesh = gl.createVertexArray();
gl.bindVertexArray(mesh);
gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(file, 8, vertices * 12), gl.STATIC_DRAW);
gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.UNSIGNED_SHORT, true, 12, 0);
gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.UNSIGNED_SHORT, true, 12, 6);
gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.BYTE, true, 12, 10);
gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(file, 8 + vertices * 12, count), gl.STATIC_DRAW);

const waves = await hang("waves.webp", true);
const lights: Record<string, { room: WebGLTexture; slabs: WebGLTexture; sky: WebGLTexture }> = {};
export async function light(name: string) {
  lights[name] ??= { room: await hang(`${name}-room.webp`), slabs: await hang(`${name}-slabs.webp`), sky: await hang(`${name}-sky.webp`) };
}

export interface View {
  cam: number[];
  yaw: number;
  pitch: number;
  focal: number;
  x: number;
  y: number;
  spread: number;
  edge: number;
  time: number;
  wind: number;
  a: string;
  b: string;
  turn: number;
  back: number[];
  cut: number[];
  rim: number[];
  sight: number;
}
const basis = (yaw: number, pitch: number) => {
  // Rows: right, ahead, up. Yaw turns to the left, pitch looks down.
  const [c, s, k, n] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
  const right = [c, s, 0], ahead = [-s * k, c * k, -n], up = [-s * n, c * n, k];
  return [right, ahead, up];
};
export function draw(v: View) {
  const [w, h] = [canvas.width, canvas.height];
  const m = basis(v.yaw, v.pitch);
  const flat = new Float32Array([m[0][0], m[1][0], m[2][0], m[0][1], m[1][1], m[2][1], m[0][2], m[1][2], m[2][2]]);
  const use = (ink: (typeof inks)[keyof typeof inks]) => {
    gl.useProgram(ink.p);
    gl.uniform4f(ink.u.lens, v.focal, v.x, v.y, 0);
    gl.uniform2f(ink.u.size, w, h);
    gl.uniform3fv(ink.u.cam, v.cam);
    gl.uniformMatrix3fv(ink.u.turnTo, false, flat);
    return ink.u;
  };
  const bind = (unit: number, t: WebGLTexture, at: WebGLUniformLocation) => (gl.activeTexture(gl.TEXTURE0 + unit), gl.bindTexture(gl.TEXTURE_2D, t), gl.uniform1i(at, unit));
  const [now, then] = [lights[v.a], lights[v.b]];
  gl.viewport(0, 0, w, h);
  gl.clearColor(v.back[0], v.back[1], v.back[2], 1);
  gl.depthMask(true);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);
  gl.disable(gl.BLEND);
  gl.depthMask(true);
  let u = use(inks.room);
  gl.uniform3fv(u.low, place.low);
  gl.uniform3fv(u.span, place.span);
  gl.uniform1f(u.wind, v.wind);
  gl.uniform1f(u.turn, v.turn);
  gl.uniform1f(u.edge, Math.min(1, v.edge * 3));
  gl.uniform3fv(u.cut, v.cut);
  bind(0, now.room, u.a);
  bind(1, then.room, u.b);
  gl.bindVertexArray(mesh);
  gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0);

  gl.depthMask(false);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  // Only the side that faces the visitor is painted.
  if (v.cam[1] < WALL)
    for (const [name, how] of [[v.a, 1 - v.turn], [v.b, v.turn]] as const) {
      const sign = signs[name];
      if (!sign || how <= 0) continue;
      u = use(inks.sign);
      gl.uniform4fv(u.on, sign.on);
      gl.uniform1f(u.how, how);
      bind(0, sign.sheet, u.a);
      gl.bindVertexArray(quad);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  const slabs = (a: WebGLTexture, b: WebGLTexture) => {
    u = use(inks.slab);
    bind(0, a, u.a);
    bind(1, b, u.b);
    gl.uniform1f(u.turn, v.turn);
    gl.uniform1f(u.wind, v.wind);
    gl.uniform1f(u.edge, v.edge);
    gl.uniform3fv(u.rim, v.rim);
    gl.bindVertexArray(quad);
  };
  const slab = (name: keyof typeof place.slabs) => {
    const { on, cut, depth, stir } = place.slabs[name];
    gl.uniform4fv(u.on, on);
    gl.uniform4fv(u.cut, cut);
    gl.uniform1f(u.depth, near(depth, v.spread));
    gl.uniform1f(u.glass, 0.035);
    gl.uniform3f(u.stir, stir[0], 0, stir[1]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
  slabs(now.sky, then.sky);
  slab("sky");
  u = use(inks.sea);
  bind(0, waves, u.waves); bind(1, now.sky, u.skyA); bind(2, then.sky, u.skyB); bind(3, now.slabs, u.slabA); bind(4, then.slabs, u.slabB);
  gl.uniform1fv(u["near[0]"], Array.from({ length: 65 }, (_, k) => near(30 * 300 ** (k / 64), v.spread)));
  gl.uniform1f(u.turn, v.turn);
  gl.uniform1f(u.time, v.time);
  // What fwidth would say of the water seen from the front, so its look never depends on the camera.
  gl.uniform1f(u.fine0, 1 / (frameOf(innerWidth, innerHeight).scale * WALL * (h / innerHeight) * (EYE[2] - SEA)));
  const { sky, land, point } = place.slabs;
  gl.uniform4fv(u.skyOn, sky.on); gl.uniform4fv(u.landOn, land.on); gl.uniform4fv(u.landCut, land.cut); gl.uniform4fv(u.pointOn, point.on); gl.uniform4fv(u.pointCut, point.cut);
  const [p, q] = [WEATHER[v.a], WEATHER[v.b]];
  gl.uniform3fv(u.sunA, p.sun); gl.uniform3fv(u.sunB, q.sun); gl.uniform3fv(u.sunInkA, p.shine); gl.uniform3fv(u.sunInkB, q.shine);
  gl.uniform3fv(u.deepA, p.deep); gl.uniform3fv(u.deepB, q.deep); gl.uniform3fv(u.shoalA, p.shoal); gl.uniform3fv(u.shoalB, q.shoal);
  gl.bindVertexArray(bay);
  gl.drawArrays(gl.TRIANGLES, 0, ROWS * 6);
  slabs(now.slabs, then.slabs);
  for (const name of ["land", "sail", "point", "treeR", "treeL", "mid", "near"] as const) slab(name);
  // The lines of sight every flat is hung on: from the eye, past the wall, to the corners of the sky.
  if (v.sight > 0) {
    u = use(inks.line);
    gl.bindVertexArray(quad);
    const d = near(place.slabs.sky.depth, v.spread) / WALL;
    const [l, b, r, t] = place.slabs.sky.on;
    for (const [x, z] of [[l, b], [r, b], [l, t], [r, t]]) {
      gl.uniform3fv(u.from, EYE);
      gl.uniform3f(u.to, x * d, EYE[1] + WALL * d, EYE[2] + (z - EYE[2]) * d);
      gl.uniform3f(u.tint, 0.953, 0.757, 0.184);
      gl.uniform1f(u.how, v.sight);
      gl.uniform1f(u.wide, 1.7 * (w / innerWidth));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }
}
/** Paint on the wall: one sheet for each light, so its ink can turn pale as evening comes. */
const signs: Record<string, { on: number[]; sheet: WebGLTexture }> = {};
export function letter(name: string, on: number[], paint: (pen: CanvasRenderingContext2D, w: number, h: number) => void) {
  const k = 640; // pixels to the metre
  const sheet = Object.assign(document.createElement("canvas"), { width: Math.round((on[2] - on[0]) * k), height: Math.round((on[3] - on[1]) * k) });
  const pen = sheet.getContext("2d")!;
  pen.scale(k, k);
  paint(pen, on[2] - on[0], on[3] - on[1]);
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, sheet);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.getExtension("EXT_texture_filter_anisotropic")!.TEXTURE_MAX_ANISOTROPY_EXT, 16);
  signs[name] = { on, sheet: t };
}
/** Page point of a place in the world, or null when it is behind the camera. */
export function where(v: View, at: number[]) {
  const m = basis(v.yaw, v.pitch);
  const r = at.map((n, k) => n - v.cam[k]);
  const [x, d, z] = m.map((row) => row[0] * r[0] + row[1] * r[1] + row[2] * r[2]);
  return d < 0.1 ? null : { x: v.x + (x / d) * v.focal, y: v.y - (z / d) * v.focal };
}
/** The front page's own view, in the pixels of this canvas. */
export function front(): Pick<View, "cam" | "yaw" | "pitch" | "focal" | "x" | "y"> {
  const k = canvas.width / innerWidth;
  const { scale, at } = frameOf(innerWidth, innerHeight);
  return { cam: [...EYE], yaw: 0, pitch: 0, focal: scale * WALL * k, x: (innerWidth / 2 - at[0] * scale) * k, y: (innerHeight / 2 - (EYE[2] - at[1]) * scale) * k };
}

/** One finished picture from many: each `shot` is drawn a hair apart in time and in place, and
    they are averaged, the way a shutter would. Fine leaves stop shimmering and moves turn soft. */
let pot: { many: WebGLFramebuffer; one: WebGLFramebuffer; oneT: WebGLTexture; sum: WebGLFramebuffer; sumT: WebGLTexture } | null = null;
const add = program(`${HEAD}
layout(location=0) in vec2 corner; out vec2 uv; void main(){ uv=corner; gl_Position=vec4(corner*2.-1.,0.,1.); }`, `${HEAD}
uniform sampler2D a; uniform float how; in vec2 uv; out vec4 ink; void main(){ ink=texture(a,uv)*how; }`);
export function expose(shots: { view: View; how: number }[]) {
  const [w, h] = [canvas.width, canvas.height];
  if (!pot) {
    gl.getExtension("EXT_color_buffer_float");
    gl.getExtension("EXT_float_blend");
    const [many, one, sum] = [gl.createFramebuffer()!, gl.createFramebuffer()!, gl.createFramebuffer()!];
    gl.bindFramebuffer(gl.FRAMEBUFFER, many);
    for (const [format, at] of [[gl.RGBA8, gl.COLOR_ATTACHMENT0], [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]] as const) {
      const r = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, r);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, format, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, r);
    }
    const flat = (into: WebGLFramebuffer, format: number) => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, h);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, into);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      return t;
    };
    pot = { many, one, sum, oneT: flat(one, gl.RGBA8), sumT: flat(sum, gl.RGBA32F) };
  }
  const pour = (from: WebGLTexture, how: number) => {
    gl.useProgram(add.p);
    gl.disable(gl.DEPTH_TEST);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, from);
    gl.uniform1i(add.u.a, 0);
    gl.uniform1f(add.u.how, how);
    gl.bindVertexArray(quad);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
  gl.bindFramebuffer(gl.FRAMEBUFFER, pot.sum);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  for (const { view, how } of shots) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, pot.many);
    draw(view);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, pot.many);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, pot.one);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, pot.sum);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    pour(pot.oneT, how);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.disable(gl.BLEND);
  pour(pot.sumT, 1);
  gl.finish();
}
const density = devicePixelRatio;
canvas.width = innerWidth * density;
canvas.height = innerHeight * density;
Object.assign(window, { stage: { draw, light, front, near, where, letter, expose, place, gl } });
