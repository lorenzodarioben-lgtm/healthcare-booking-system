// Draws the clinic. Light on every surface was path traced beforehand, so a frame here is
// one textured mesh, a few slabs of garden and coast at their real distances, and the bay,
// which is worked out live.
import { SEA, WALL, EYE, place, type Pose } from "./survey.ts";

const MIDDLE = `vec3(${EYE.map((n) => n.toFixed(3)).join()})`;
const HEAD = `#version 300 es
precision highp float;`;
/** World to clip: an off-axis lens looking straight at the sea. */
const LENS = `
uniform vec4 lens; uniform vec2 size; uniform vec3 eye;
vec4 clip(vec3 p){ float d=p.y-eye.y; vec2 s=lens.yz*d+vec2(p.x-eye.x,eye.z-p.z)*lens.x;
  return vec4((s/size*2.-d)*vec2(1.,-1.), d-.1, d); }`;
const MIX = `
vec3 lin(vec3 c){return c*c*(c*.305306011+.682171111)+c*.012522878;}
vec3 dis(vec3 c){c=max(c,0.);return max(1.055*pow(c,vec3(.416666667))-.055,0.);}
vec3 blend(vec3 a,vec3 b,float t){return t<=0.?a:t>=1.?b:dis(mix(lin(a),lin(b),t));}
float grain(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))))-.5;}`;

const ROOM_V = `${HEAD}${LENS}
layout(location=0) in vec3 at; layout(location=1) in vec2 spot; layout(location=2) in float sway;
uniform vec3 low,span; uniform float wind; out vec2 uv;
void main(){ vec3 p=low+at*span; uv=spot;
  if(sway>0.){ float k=sway*sway; p.x+=k*(.011*sin(wind*.8+p.z*1.7)+.006*sin(wind*1.9+p.x*9.)); p.y+=k*.008*sin(wind*1.1+p.x*5.); p.z+=k*.003*sin(wind*2.3+p.x*13.+p.y*7.); }
  else if(sway<0.){ float k=sway*sway; p.y+=k*(.05*sin(wind*.55+p.x*2.2)+.022*sin(wind*1.25+p.x*6.+p.z*1.4)); p.x+=k*.018*sin(wind*.6+p.z*1.2); }
  gl_Position=clip(p); }`;
const ROOM_F = `${HEAD}${MIX}
uniform sampler2D a,b; uniform float turn; in vec2 uv; out vec4 ink;
void main(){ vec3 c=texture(a,uv).rgb; if(turn>0.) c=blend(c,texture(b,uv).rgb,turn); ink=vec4(c+grain(gl_FragCoord.xy)/255.,1.); }`;

// A slab stands where its trees stand. Its picture was taken from the middle of the room.
const SLAB_V = `${HEAD}${LENS}
layout(location=0) in vec2 corner; uniform vec4 on; uniform vec4 cut; uniform float depth; uniform float drift; out vec2 uv; out vec2 rel;
void main(){ vec2 w=mix(on.xy,on.zw,corner); vec3 from=${MIDDLE}; 
  vec3 p=from+(vec3(w.x,${WALL},w.y)-from)*(depth/${WALL}); p.x+=drift; uv=mix(cut.xy,cut.zw,vec2(corner.x,1.-corner.y)); rel=corner; gl_Position=clip(p); }`;
const SLAB_F = `${HEAD}${MIX}
uniform sampler2D a,b; uniform float turn,wind; uniform vec4 cut; uniform vec3 stir; in vec2 uv,rel; out vec4 ink;
vec4 pick(sampler2D s,vec2 q){return texture(s,q);}
void main(){ vec2 q=uv; if(stir.x>0.){ float k=smoothstep(stir.z,1.,rel.y)*stir.x; q+=k*vec2(sin(wind*.9+rel.x*17.+rel.y*9.)+.5*sin(wind*2.1+rel.x*47.),.5*sin(wind*1.3+rel.x*31.+rel.y*19.)); q=clamp(q,cut.xy,cut.zw);}
  vec4 c=pick(a,q); if(turn>0.){ vec4 d=pick(b,q); float m=mix(c.a,d.a,turn); c=m>.002?vec4(blend(c.rgb/max(c.a,.004),d.rgb/max(d.a,.004),turn)*m,m):vec4(0.);} 
  ink=c; }`;

// The bay: small waves resolved near the shore, folded into roughness as they recede.
const SEA_V = `${HEAD}${LENS}
layout(location=0) in vec2 corner; out vec3 p;
void main(){ float y=mix(30.,9000.,corner.y*corner.y*corner.y*corner.y); p=vec3((corner.x*2.-1.)*(y*1.3+20.)+y*.28,y,${SEA}); gl_Position=clip(p); }`;
const SEA_F = `${HEAD}${MIX}
uniform sampler2D waves,skyA,skyB,slabA,slabB; uniform float turn,time; uniform vec3 eye; uniform vec4 skyOn,landOn,landCut,pointOn,pointCut;
uniform vec3 sunA,sunB,sunInkA,sunInkB,deepA,deepB,shoalA,shoalB; in vec3 p; out vec4 ink;
vec2 wall(vec3 r){ return vec2(r.x,r.z)/max(r.y,.02)*${WALL}+vec2(0.,${EYE[2]}); }
vec3 skyAt(vec3 r,float rough){ vec2 w=(wall(r)-skyOn.xy)/(skyOn.zw-skyOn.xy); vec2 q=clamp(vec2(w.x,1.-w.y),.002,.998); float l=rough*7.; vec3 c=lin(textureLod(skyA,q,l).rgb); return turn>0.?mix(c,lin(textureLod(skyB,q,l).rgb),turn):c; }
vec4 body(vec4 on,vec4 cut,vec3 from,vec3 r,float depth,float l){ vec3 h=from+r*((depth-from.y)/max(r.y,.02)); vec3 v=h-${MIDDLE}; vec2 w=(wall(v)-on.xy)/(on.zw-on.xy); if(w.x<0.||w.x>1.||w.y>1.) return vec4(0.); w.y=max(w.y,.02);
  vec2 q=mix(cut.xy,cut.zw,vec2(w.x,1.-w.y)); vec4 c=textureLod(slabA,q,l); if(turn>0.) c=mix(c,textureLod(slabB,q,l),turn); return vec4(lin(c.rgb/max(c.a,.01))*c.a,c.a); }
void main(){ vec3 v=p-eye; float d=length(v); v/=d;
  vec2 o=p.xy; vec4 s1=texture(waves,o/11.+vec2(.012,-.021)*time)*2.-1.; vec4 s2=texture(waves,o.yx/7.3+vec2(-.017,.013)*time)*2.-1.; vec4 s3=texture(waves,o/83.+vec2(.0021,-.0043)*time)*2.-1.;
  vec2 fine=s1.xy*.11+s2.yx*.085; vec2 swell=vec2(texture(waves,o.yx/61.-vec2(.0031,.0012)*time).z*2.-1.,s3.z)*vec2(.028,.055);
  // Ripples smaller than a pixel can't be drawn, only felt: they fade into a softer reflection.
  float hid=1.-1./(1.+fwidth(p.y)*2.2); fine*=1.-hid;
  vec2 slope=fine+swell; float far=1.-exp(-d/170.); float rough=mix(.05,.125,max(far,hid*.7));
  vec3 n=normalize(vec3(-slope,1.)); float c=clamp(dot(n,-v),.0,1.); float f=.02+.98*pow(1.-c,5.)/(1.+rough*14.); f=clamp(f,0.,1.);
  vec3 r=reflect(v,n); r.z=abs(r.z)+rough*.32; r=normalize(r);
  vec3 up=skyAt(r,clamp(rough*2.4,.0,.6));
  vec4 land=body(landOn,landCut,p,r,1600.,2.+far*2.); up=mix(up,land.rgb/max(land.a,.01),land.a*.85); vec4 pt=body(pointOn,pointCut,p,r,112.,1.5); if(p.y<112.) up=mix(up,pt.rgb/max(pt.a,.01),pt.a*.8);
  vec3 deep=mix(deepA,deepB,turn), shoal=mix(shoalA,shoalB,turn); vec3 under=mix(shoal,deep,smoothstep(34.,150.,p.y+slope.x*40.)); under*=.82+1.6*max(0.,slope.y+.05);
  vec3 col=mix(under,up,f);
  // The path of light: how many little mirrors here are tipped towards the sun.
  vec3 sun=normalize(mix(sunA,sunB,turn)), si=mix(sunInkA,sunInkB,turn); vec3 h=normalize(sun-v); vec2 need=-h.xy/h.z; float var=mix(.0009,.0075,far); vec2 off=need-slope; float glit=exp(-dot(off,off)/(2.*var))/(6.2832*var); col+=si*glit*(.04+.96*pow(1.-max(dot(h,sun),0.),5.))*.052;
  vec3 air=skyAt(normalize(vec3(v.x,v.y,.012)),.45); col=mix(col,air,1.-exp(-d/5200.));
  col=col/(1.+max(0.,max(col.r,max(col.g,col.b))-.8)*.55); ink=vec4(dis(col)+grain(gl_FragCoord.xy)/255.,1.); }`;

export interface Weather {
  sun: number[];
  shine: number[];
  deep: number[];
  shoal: number[];
}
const aim = (az: number, el: number) => {
  const [a, e] = [(az * Math.PI) / 180, (el * Math.PI) / 180];
  return [Math.sin(a) * Math.cos(e), Math.cos(a) * Math.cos(e), Math.sin(e)];
};
/** Where the light comes from in each picture, and the colour of the water under it. */
export const WEATHER: Record<string, Weather> = {
  early: { sun: aim(15, 12), shine: [1, 0.86, 0.66], deep: [0.03, 0.105, 0.135], shoal: [0.1, 0.235, 0.235] },
  noon: { sun: aim(112, 30), shine: [0.4, 0.4, 0.38], deep: [0.012, 0.115, 0.185], shoal: [0.055, 0.3, 0.32] },
  dusk: { sun: aim(20, 6), shine: [1, 0.44, 0.2], deep: [0.035, 0.045, 0.085], shoal: [0.1, 0.09, 0.12] },
  night: { sun: aim(17, 17), shine: [0.42, 0.52, 0.66], deep: [0.0025, 0.007, 0.013], shoal: [0.006, 0.014, 0.022] },
};

export interface Picture {
  room: WebGLTexture;
  slabs: WebGLTexture;
  sky: WebGLTexture;
  weather: Weather;
}
export interface Shot extends Pose {
  width: number;
  height: number;
  time: number;
  wind: number;
  /** How far the light has turned from `now` to `next`. */
  turn: number;
}

type Uniforms = Record<string, WebGLUniformLocation | null>;
export function createScene(canvas: HTMLCanvasElement | OffscreenCanvas) {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: true,
    depth: true,
    powerPreference: "high-performance",
    preserveDrawingBuffer: false,
  }) as WebGL2RenderingContext | null;
  if (!gl) return null;
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const renderer = String(
    gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
  );
  const soft = gl.getExtension("EXT_texture_filter_anisotropic");
  const together = gl.getExtension("KHR_parallel_shader_compile");

  // All four programs are handed to the driver before any of them is waited for.
  const build = (vertex: string, fragment: string) => {
    const program = gl.createProgram()!;
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    return { program, uniforms: null as Uniforms | null };
  };
  const roomInk = build(ROOM_V, ROOM_F);
  const slabInk = build(SLAB_V, SLAB_F);
  const seaInk = build(SEA_V, SEA_F);
  const all = [roomInk, slabInk, seaInk];
  const use = (ink: (typeof all)[number]) => {
    if (!ink.uniforms) {
      if (!gl.getProgramParameter(ink.program, gl.LINK_STATUS))
        throw new Error(
          gl.getProgramInfoLog(ink.program) ||
            (gl.getAttachedShaders(ink.program) ?? [])
              .map((shader) => gl.getShaderInfoLog(shader))
              .join("\n"),
        );
      ink.uniforms = {};
      const count = gl.getProgramParameter(ink.program, gl.ACTIVE_UNIFORMS);
      for (let k = 0; k < count; k += 1) {
        const { name } = gl.getActiveUniform(ink.program, k)!;
        ink.uniforms[name] = gl.getUniformLocation(ink.program, name);
      }
    }
    gl.useProgram(ink.program);
    return ink.uniforms;
  };

  const quad = gl.createVertexArray();
  gl.bindVertexArray(quad);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  // The bay needs rows, because its far edge is squeezed into a few pixels.
  const ROWS = 48;
  const bay = gl.createVertexArray();
  gl.bindVertexArray(bay);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  const strip: number[] = [];
  for (let row = 0; row < ROWS; row += 1)
    for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 0], [1, 1], [0, 1]])
      strip.push(x, (row + y) / ROWS);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(strip), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const mesh = gl.createVertexArray();
  let count = 0;
  let waves: WebGLTexture | null = null;

  const texture = (width: number, height: number, repeat = false) => {
    const made = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, made);
    const levels = Math.floor(Math.log2(Math.max(width, height))) + 1;
    gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, width, height);
    const edge = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, edge);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, edge);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    if (soft)
      gl.texParameteri(gl.TEXTURE_2D, soft.TEXTURE_MAX_ANISOTROPY_EXT, repeat ? 8 : 4);
    return made;
  };

  const lens = (u: Uniforms, shot: Shot) => {
    gl.uniform4f(u.lens, shot.focal, shot.x, shot.y, 0);
    gl.uniform2f(u.size, shot.width, shot.height);
    gl.uniform3fv(u.eye, shot.eye);
  };
  const bind = (unit: number, what: WebGLTexture, at: WebGLUniformLocation | null) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, what);
    gl.uniform1i(at, unit);
  };

  return {
    gl,
    renderer,
    /** False while the driver is still compiling, so nobody waits inside a frame. */
    get ready() {
      return (
        !together ||
        all.every((ink) => gl.getProgramParameter(ink.program, together.COMPLETION_STATUS_KHR))
      );
    },
    furnish(file: ArrayBuffer) {
      const head = new Uint32Array(file, 0, 2);
      const [vertices, indices] = head;
      gl.bindVertexArray(mesh);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(file, 8, vertices * 12), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.UNSIGNED_SHORT, true, 12, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 2, gl.UNSIGNED_SHORT, true, 12, 6);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 1, gl.BYTE, true, 12, 10);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(file, 8 + vertices * 12, indices), gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      count = indices;
    },
    /** Opens a texture and returns a function that fills one band of it at a time. */
    hang(image: ImageBitmap, bands = 1, repeat = false) {
      const made = texture(image.width, image.height, repeat);
      let band = 0;
      const each = Math.ceil(image.height / bands);
      return {
        texture: made,
        /** Returns true once the picture is complete. */
        step() {
          gl.bindTexture(gl.TEXTURE_2D, made);
          const top = band * each;
          const rows = Math.min(each, image.height - top);
          gl.pixelStorei(gl.UNPACK_SKIP_ROWS, top);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, top, image.width, rows, gl.RGBA, gl.UNSIGNED_BYTE, image);
          gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
          band += 1;
          if (band * each < image.height) return false;
          gl.generateMipmap(gl.TEXTURE_2D);
          image.close();
          return true;
        },
      };
    },
    ripple(made: WebGLTexture) {
      waves = made;
    },
    drop(...old: (WebGLTexture | null | undefined)[]) {
      old.forEach((item) => item && gl.deleteTexture(item));
    },
    draw(shot: Shot, now: Picture, next: Picture | null) {
      const { turn } = shot;
      const then = next ?? now;
      gl.viewport(0, 0, shot.width, shot.height);
      gl.clearColor(0.6, 0.7, 0.72, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);

      // The room first: it hides most of the world, and what is hidden costs nothing.
      let u = use(roomInk);
      lens(u, shot);
      gl.uniform3fv(u.low, place.low);
      gl.uniform3fv(u.span, place.span);
      gl.uniform1f(u.wind, shot.wind);
      gl.uniform1f(u.turn, turn);
      bind(0, now.room, u.a);
      bind(1, then.room, u.b);
      gl.bindVertexArray(mesh);
      gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0);

      gl.depthMask(false);
      const slab = (name: keyof typeof place.slabs) => {
        const { on, cut, depth, stir } = place.slabs[name];
        gl.uniform4fv(u.on, on);
        gl.uniform4fv(u.cut, cut);
        gl.uniform1f(u.depth, depth);
        gl.uniform1f(u.drift, name === "sail" ? Math.sin(shot.time * 0.006) * 26 : 0);
        gl.uniform3f(u.stir, stir[0], 0, stir[1]);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      };
      const slabs = () => {
        u = use(slabInk);
        lens(u, shot);
        gl.uniform1f(u.turn, turn);
        gl.uniform1f(u.wind, shot.wind);
        gl.bindVertexArray(quad);
      };
      slabs();
      bind(0, now.sky, u.a);
      bind(1, then.sky, u.b);
      slab("sky");

      u = use(seaInk);
      lens(u, shot);
      bind(0, waves!, u.waves);
      bind(1, now.sky, u.skyA);
      bind(2, then.sky, u.skyB);
      bind(3, now.slabs, u.slabA);
      bind(4, then.slabs, u.slabB);
      gl.uniform1f(u.turn, turn);
      gl.uniform1f(u.time, shot.time);
      const { sky, land, point } = place.slabs;
      gl.uniform4fv(u.skyOn, sky.on);
      gl.uniform4fv(u.landOn, land.on);
      gl.uniform4fv(u.landCut, land.cut);
      gl.uniform4fv(u.pointOn, point.on);
      gl.uniform4fv(u.pointCut, point.cut);
      const [p, q] = [now.weather, then.weather];
      gl.uniform3fv(u.sunA, p.sun);
      gl.uniform3fv(u.sunB, q.sun);
      gl.uniform3fv(u.sunInkA, p.shine);
      gl.uniform3fv(u.sunInkB, q.shine);
      gl.uniform3fv(u.deepA, p.deep);
      gl.uniform3fv(u.deepB, q.deep);
      gl.uniform3fv(u.shoalA, p.shoal);
      gl.uniform3fv(u.shoalB, q.shoal);
      gl.bindVertexArray(bay);
      gl.drawArrays(gl.TRIANGLES, 0, ROWS * 6);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      slabs();
      bind(0, now.slabs, u.a);
      bind(1, then.slabs, u.b);
      for (const name of ["land", "sail", "point", "treeR", "treeL", "mid", "near"] as const)
        slab(name);
      gl.depthMask(true);
    },
    dispose() {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
export type Scene = NonNullable<ReturnType<typeof createScene>>;
