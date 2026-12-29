from kit import *
from mathutils import noise
def catmull(p,k=14):
    p=[Vector(q) for q in p];p=[2*p[0]-p[1]]+p+[2*p[-1]-p[-2]];o=[]
    for i in range(1,len(p)-2):
        a,b,c,d=p[i-1:i+3]
        for j in range(k):
            t=j/k;o.append(.5*((2*b)+(c-a)*t+(2*a-5*b+4*c-d)*t*t+(3*b-a-3*c+d)*t**3))
    return o+[p[-2]]
def tube(name,pts,r0,r1,mat,n=9,knots=0,seed=0):
    rnd=random.Random(seed);v=[];f=[];up=Vector((.3,.1,1)).normalized()
    for i,p in enumerate(pts):
        t=(pts[min(i+1,len(pts)-1)]-pts[max(i-1,0)]).normalized();a=t.cross(up).normalized();b=t.cross(a);u=i/(len(pts)-1);r=r0+(r1-r0)*u**.8;r*=1+knots*max(0,noise.noise((i*.55,seed,0)))
        for k in range(n):v.append(p+a*r*math.cos(6.2832*k/n)+b*r*math.sin(6.2832*k/n))
        if i:
            for k in range(n):f.append(((i-1)*n+k,(i-1)*n+(k+1)%n,i*n+(k+1)%n,i*n+k))
    f.append(tuple(range((len(pts)-1)*n,len(pts)*n)));o=mesh(name,v,f,mat,True);return o
STEMS=[ # points from the mouth, radius, sprigs as (position along, which, size, turn, lean)
 ([(.02,0,-.34),(-.03,0,0),(-.10,-.02,.34),(-.30,-.05,.70),(-.62,-.08,.93),(-1.00,-.10,.98)],.0085,[(.42,'b',1.25,2.6,.7),(.56,'c',1.35,-.5,.75),(.68,'a',1.5,2.4,.7),(.78,'d',1.35,-.7,.6),(.88,'c',1.25,2.2,.55),(1,'d',1.45,.2,.05)]),
 ([(-.02,.01,-.34),(.03,.02,0),(.08,.05,.42),(.06,.07,.85),(.14,.05,1.18)],.0075,[(.5,'c',1.2,.3,.65),(.64,'a',1.55,2.9,.75),(.78,'d',1.3,.6,.55),(1,'c',1.5,1.4,.05)]),
 ([(-.03,0,-.34),(.05,-.03,0),(.17,-.07,.25),(.37,-.10,.42),(.60,-.12,.46)],.006,[(.6,'b',1.35,-1.0,.7),(.8,'a',1.45,1.5,.7),(1,'d',1.2,.5,.05)]),
 ([(.03,-.01,-.34),(-.04,.04,0),(-.15,.09,.36),(-.20,.13,.72),(-.36,.15,1.0)],.0065,[(.55,'a',1.5,2.5,.75),(.7,'b',1.45,.2,.7),(.84,'c',1.15,2.8,.6),(1,'d',1.2,1.0,.05)])]
def arrangement(at,rim):
    src=append('shrub_04',[f'shrub_04_{k}_LOD2' for k in'abcd']);bark=pbr('stem',None,color=(.105,.058,.042),rough=.62);out=[]
    for si,(p,r,sp) in enumerate(STEMS):
        c=catmull([Vector(q)+Vector(at)+Vector((0,0,rim)) for q in p]);out.append(tube(f'stem{si}',c,r,r*.34,bark,knots=.35,seed=si*7+2))
        for u,k,sc,turn,lean in sp:
            i=min(len(c)-1,int(u*(len(c)-1)));t=(c[min(i+1,len(c)-1)]-c[max(i-1,0)]).normalized();side=(Matrix.Rotation(turn,3,t)@t.cross(Vector((0,.35,1))).normalized());d=(t*(1-lean*.55)+side*lean+Vector((0,0,.22*lean))).normalized()
            o=src[f'shrub_04_{k}_LOD2'].copy();link(o);q=d.to_track_quat('Z','X');o.matrix_world=Matrix.Translation(c[i]-d*.012*sc)@q.to_matrix().to_4x4()@Matrix.Rotation(turn*1.7+si,4,'Z')@Matrix.Scale(sc,4);o.name=f'sprig{si}_{k}';out.append(o)
    return out
def vessel(M,at):
    prof=[(0,.012),(.066,.0),(.098,.004),(.112,.016),(.137,.06),(.165,.135),(.179,.215),(.171,.29),(.137,.352),(.100,.385),(.086,.402),(.085,.414),(.094,.430),(.103,.439),(.105,.446),(.101,.452),(.094,.451),(.087,.442),(.078,.424),(.073,.402),(.082,.38),(.112,.35),(.152,.28),(.163,.2),(.142,.1),(.08,.04),(0,.035)]
    v=[];P=[Vector((r,0,z)) for r,z in prof];c=catmull(P,5);return lathe('vessel',[(max(0,q.x),q.z) for q in c],M['clay'],n=112,loc=at,wob=.013,seed=4)
def desk(M,x0,x1,y0,y1,h):
    """rounded reception desk: honed top with a softened edge over a fluted oak front"""
    r=(y1-y0)/2;cy=(y0+y1)/2;L=x1-x0-r;p=.036
    def path(off,step):
        o=[];R=r+off;s=0;tot=L+math.pi*R+L;n=int(tot/step)
        for i in range(n+1):
            s=tot*i/n
            if s<L:o.append((x1-s,y0-off,0,-1))
            elif s<L+math.pi*R:
                a=-math.pi/2-(s-L)/R;o.append((x0+r+R*math.cos(a),cy+R*math.sin(a),math.cos(a),math.sin(a)))
            else:o.append((x0+r+(s-L-math.pi*R),y1+off,0,1))
        return o
    q=path(-.03,p/8);v=[];f=[]
    for i,(x,y,nx,ny) in enumerate(q):
        d=.0135*abs(math.sin(math.pi*i/8))**.6
        for z in(.07,h-.045):v.append((x+nx*d,y+ny*d,z))
        if i:f.append((2*i-2,2*i-1,2*i+1,2*i))
    o=mesh('deskfront',v,f,M['oakv']);smooth(o,50)
    k=path(-.05,.03);v=[(x,y,z) for x,y,_,_ in k for z in(0,.075)];mesh('kick',v,[(2*i,2*i+1,2*i+3,2*i+2) for i in range(len(k)-1)],M['bronze'])
    e=[];
    for a in range(7):t=math.pi*a/6;e.append((.018*math.sin(t),-.0225*math.cos(t)))
    k=path(0,.02);v=[];f=[];n=len(e)
    for x,y,nx,ny in k:
        for d,z in e:v.append((x+nx*(d-.018),y+ny*(d-.018),h-.0225+z))
    for i in range(len(k)-1):
        for a in range(n-1):f.append((i*n+a,i*n+a+1,(i+1)*n+a+1,(i+1)*n+a))
    f.append(tuple(i*n+n-1 for i in range(len(k)))[::-1]);f.append(tuple(i*n for i in range(len(k))));o=mesh('desktop',v,f,M['trav']);smooth(o,40)
def curtain(M,x0,x1,y,h,seed=1):
    """sheer linen on a rail, gathered folds that relax towards the hem"""
    v=[];f=[];nx=150;nz=26
    for j in range(nz+1):
        z=.015+(h-.015)*j/nz;t=j/nz
        for i in range(nx+1):
            u=i/nx;s=u*9.5+.5*noise.noise((u*5,seed,0));a=(.034+.028*(1-t));x=x0+(x1-x0)*(u*(1+.10*(1-t))-.03*(1-t))+.012*math.sin(s*6.283*.5);v.append((x,y+a*math.sin(s*6.283)+.05*(1-t)**2*noise.noise((u*3,t*2,seed)),z))
    for j in range(nz):
        for i in range(nx):f.append((j*(nx+1)+i,j*(nx+1)+i+1,(j+1)*(nx+1)+i+1,(j+1)*(nx+1)+i))
    m=D.materials.new('sheer');m.use_nodes=True;n=m.node_tree.nodes;l=m.node_tree.links;n.clear();o=n.new('ShaderNodeOutputMaterial');d=n.new('ShaderNodeBsdfDiffuse');d.inputs[0].default_value=(.86,.83,.77,1);t=n.new('ShaderNodeBsdfTranslucent');t.inputs[0].default_value=(.88,.84,.76,1);q=n.new('ShaderNodeMixShader');q.inputs[0].default_value=.5;l.new(d.outputs[0],q.inputs[1]);l.new(t.outputs[0],q.inputs[2]);tr=n.new('ShaderNodeBsdfTransparent');w=n.new('ShaderNodeMixShader');w.inputs[0].default_value=.78;l.new(tr.outputs[0],w.inputs[1]);l.new(q.outputs[0],w.inputs[2]);l.new(w.outputs[0],o.inputs[0])
    c=mesh('curtain',v,f,m,True);tube('rail',[Vector((x0-.12,y,h+.03)),Vector((x0+.8,y,h+.03)),Vector((x1+3.6,y,h+.03))],.011,.011,M['bronze'],n=10);return c
def rug(M,cx,cy,w,l,rot):
    m=D.materials.new('rug');m.use_nodes=True;n=m.node_tree.nodes;k=m.node_tree.links;p=n['Principled BSDF'];p.inputs['Roughness'].default_value=.95;p.inputs['Sheen Weight'].default_value=.3
    uv=n.new('ShaderNodeUVMap');uv.uv_map='UVMap';s=n.new('ShaderNodeSeparateXYZ');k.new(uv.outputs[0],s.inputs[0])
    wv=n.new('ShaderNodeTexWave');wv.inputs['Scale'].default_value=70;wv.bands_direction='Y';wv.inputs['Distortion'].default_value=1.5;k.new(uv.outputs[0],wv.inputs[0])
    r=n.new('ShaderNodeValToRGB');e=r.color_ramp;e.interpolation='CONSTANT';e.elements[0].color=(.50,.42,.31,1);e.elements[1].position=.055;e.elements[1].color=(.045,.085,.10,1)
    for pos,c in((.085,(.50,.42,.31,1)),(.105,(.045,.085,.10,1)),(.113,(.50,.42,.31,1)),(.887,(.045,.085,.10,1)),(.895,(.50,.42,.31,1)),(.915,(.045,.085,.10,1)),(.945,(.50,.42,.31,1))):x=e.elements.new(pos);x.color=c
    k.new(s.outputs[0],r.inputs[0]);x=n.new('ShaderNodeMix');x.data_type='RGBA';x.blend_type='MULTIPLY';x.inputs[0].default_value=.35;k.new(r.outputs[0],x.inputs[6]);k.new(wv.outputs[0],x.inputs[7]);k.new(x.outputs[2],p.inputs['Base Color']);u=n.new('ShaderNodeBump');u.inputs['Distance'].default_value=.004;k.new(wv.outputs[1],u.inputs['Height']);k.new(u.outputs[0],p.inputs['Normal'])
    N=40;v=[];f=[];uvs=[]
    for j in range(N+1):
        for i in range(N+1):
            a,b=i/N-.5,j/N-.5;edge=min(1,min(.5-abs(a),.5-abs(b))*40);v.append((a*w,b*l,.002+.011*edge+.002*noise.noise((a*7,b*7,1))));uvs.append((i/N,j/N))
    for j in range(N):
        for i in range(N):f.append((j*(N+1)+i,j*(N+1)+i+1,(j+1)*(N+1)+i+1,(j+1)*(N+1)+i))
    o=mesh('rug',v,f,m,True);L=o.data.uv_layers.new(name='UVMap')
    for q in o.data.loops:L.data[q.index].uv=uvs[q.vertex_index]
    o.location=(cx,cy,0);o.rotation_euler=(0,0,rot);return o
