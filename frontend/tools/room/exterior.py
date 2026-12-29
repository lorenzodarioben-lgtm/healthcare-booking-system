from kit import *
from mathutils import noise
SEA=-5.2
def coll(n):
    c=D.collections.get(n) or D.collections.new(n)
    if c.name not in bpy.context.scene.collection.children:bpy.context.scene.collection.children.link(c)
    return c
def into(o,n):
    for c in list(o.users_collection):c.objects.unlink(o)
    coll(n).objects.link(o);return o
def tame(o,sat,val,hue=.5):
    """pull a scanned plant towards the greyer greens of a salt-wind garden"""
    for m in o.data.materials:
        if not m or m.get('tamed'):continue
        m['tamed']=1;n=m.node_tree.nodes;l=m.node_tree.links;p=next((x for x in n if x.type=='BSDF_PRINCIPLED'),None)
        if not p or not p.inputs['Base Color'].links:continue
        s=p.inputs['Base Color'].links[0].from_socket;h=n.new('ShaderNodeHueSaturation');h.inputs['Saturation'].default_value=sat;h.inputs['Value'].default_value=val;h.inputs['Hue'].default_value=hue;l.new(s,h.inputs['Color']);l.new(h.outputs[0],p.inputs['Base Color'])
def haze_mat(name,a,b,rock,d0,hz,scale=.01,bump=8):
    """ground cover that greys into the air with distance"""
    m=D.materials.new(name);m.use_nodes=True;n=m.node_tree.nodes;l=m.node_tree.links;p=n['Principled BSDF'];p.inputs['Roughness'].default_value=.95;p.inputs['Specular IOR Level'].default_value=.1
    co=n.new('ShaderNodeTexCoord');t=n.new('ShaderNodeTexNoise');t.inputs['Scale'].default_value=scale;t.inputs['Detail'].default_value=12;t.inputs['Roughness'].default_value=.68;l.new(co.outputs['Object'],t.inputs[0]);r=n.new('ShaderNodeValToRGB');r.color_ramp.elements[0].position=.40;r.color_ramp.elements[1].position=.62;r.color_ramp.elements[0].color=(*a,1);r.color_ramp.elements[1].color=(*b,1);l.new(t.outputs[0],r.inputs[0])
    g=n.new('ShaderNodeNewGeometry');s=n.new('ShaderNodeSeparateXYZ');l.new(g.outputs['Normal'],s.inputs[0]);mr=n.new('ShaderNodeMapRange');mr.inputs[1].default_value=.80;mr.inputs[2].default_value=.62;l.new(s.outputs[2],mr.inputs[0]);x=n.new('ShaderNodeMix');x.data_type='RGBA';l.new(mr.outputs[0],x.inputs[0]);l.new(r.outputs[0],x.inputs[6]);x.inputs[7].default_value=(*rock,1);l.new(x.outputs[2],p.inputs['Base Color'])
    u=n.new('ShaderNodeBump');u.inputs['Distance'].default_value=bump;u.inputs['Strength'].default_value=1;l.new(t.outputs[0],u.inputs['Height']);l.new(u.outputs[0],p.inputs['Normal'])
    c=n.new('ShaderNodeCameraData');q=n.new('ShaderNodeMath');q.operation='DIVIDE';l.new(c.outputs['View Distance'],q.inputs[0]);q.inputs[1].default_value=-d0;e=n.new('ShaderNodeMath');e.operation='EXPONENT';l.new(q.outputs[0],e.inputs[0]);em=n.new('ShaderNodeEmission');em.name='haze';em.inputs[0].default_value=(*hz,1);y=n.new('ShaderNodeMixShader');l.new(e.outputs[0],y.inputs[0]);l.new(em.outputs[0],y.inputs[1]);l.new(p.outputs[0],y.inputs[2]);l.new(y.outputs[0],n['Material Output'].inputs[0]);return m
def ridge(x,y,s,o=7,seed=0):
    v=0;a=.5;f=1
    for i in range(o):v+=a*(1-abs(noise.noise((x*s*f+seed,y*s*f,seed*3.1+i))*2))**2 if i<4 else a*(.5+noise.noise((x*s*f,y*s*f,seed+i)));a*=.5;f*=2.05
    return v
def hills(name,cx,cy,w,d,h,seed,mat,nx=420,ny=90,sc=.0016,shape=None):
    v=[];f=[]
    for j in range(ny):
        for i in range(nx):
            u=i/(nx-1);t=j/(ny-1);x=cx+(u-.5)*w;y=cy+t*d;e=(math.sin(math.pi*u)**.7 if not shape else shape(u));fall=min(1,t*3.2)**.75;z=SEA-3+h*e*fall*(.35+.85*ridge(x,y,sc,7,seed));v.append((x,y,z))
    for j in range(ny-1):
        for i in range(nx-1):f.append((j*nx+i,j*nx+i+1,(j+1)*nx+i+1,(j+1)*nx+i))
    return into(mesh(name,v,f,mat,True),'land')
def build(hz):
    random.seed(11)
    # ---- terrace edge and garden
    v=[];f=[];nx,ny=90,70
    def gz(x,y):
        t=max(0,(y-10.1)/26);return -.10-5.6*min(1,max(0,(t-.10)/.75))**1.25+noise.noise((x*.22,y*.22,0))*.5*min(1,t*5)
    for j in range(ny):
        for i in range(nx):x=-26+58*i/(nx-1);y=10.1+27*(j/(ny-1))**1.3;v.append((x,y,gz(x,y)))
    for j in range(ny-1):
        for i in range(nx-1):f.append((j*nx+i,j*nx+i+1,(j+1)*nx+i+1,(j+1)*nx+i))
    soil=pbr('soil',None,color=(.23,.19,.125),rough=1);into(mesh('garden',v,f,soil,True),'near')
    t=append('island_tree_02',['island_tree_02_LOD0'])['island_tree_02_LOD0'];tame(t,.62,.74,.515)
    into(inst(t,(-2.1,15.6,gz(-2.1,15.6)-.15),1.75,math.radians(200)),'treeL');into(inst(t,(10.6,18.8,gz(10.6,18.8)-.1),2.05,math.radians(196)),'treeR')
    s=append('searsia_lucida',[f'searsia_lucida_{k}_LOD1' for k in'abcde']);o=append('othonna_cerarioides',[f'othonna_cerarioides_{k}_LOD1' for k in'bcde'])
    for q in s.values():tame(q,.60,.82,.51)
    for q in o.values():tame(q,.55,.95,.505)
    S=list(s.values());O=list(o.values())
    # planted in drifts, low in the middle where the water is, taller at the sides
    for i in range(120):
        y=11.6+random.random()**.8*13;x=2.6+(random.random()-.5)*2*(5.6+y*.32);m=abs(x-(2.2+.07*y))/(y*.33);top=.42+1.15*min(1,m)**1.5
        c=noise.noise((x*.33,y*.33,5));src=random.choice(O if c>.02 else S);H=src.dimensions.z;k=min(1.25,max(.32,top*random.uniform(.75,1.2)*(1.2 if y>15 else .92)/H))
        if noise.noise((x*.6,y*.6,9))<-.22:continue
        into(inst(src,(x,y,gz(x,y)-.06),k,random.random()*6.28,(random.uniform(-.1,.1),random.uniform(-.1,.1))),'near' if y<15 else 'mid')
    g=append('grass_medium_02',[f'grass_medium_02_{k}' for k in'abcde'])
    for q in g.values():tame(q,.7,1.5,.49)
    G=list(g.values())
    for i in range(2600):
        y=10.55+random.random()**1.5*13;x=2.6+(random.random()-.5)*2*(5+y*.34);into(inst(random.choice(G),(x,y,gz(x,y)-.02),random.uniform(.8,1.9),random.random()*6.28),'near' if y<15 else 'mid')
    b=append('namaqualand_boulders_01',['namaqualand_boulders_01_a_LOD1','namaqualand_boulders_01_b_LOD1']);B=list(b.values())
    for x,y,k in((1.3,11.5,1.3),(1.9,11.9,.8),(4.6,12.2,1.7),(5.3,11.8,1.0),(-.6,12.6,1.5),(3.3,13.9,1.9)):into(inst(random.choice(B),(x,y,gz(x,y)-.05),k,random.random()*6),'near')
    # ---- a rocky point with a small beach, 90 to 190 m out on the right
    pm=haze_mat('pointground',(.075,.085,.040),(.20,.175,.095),(.36,.29,.205),1300,hz,scale=.12,bump=.5);nx,ny=300,110;v=[];f=[]
    def pz(x,y):
        u=(x-30)/95;t=(y-105)/95;e=min(1,max(0,u*1.55))**.8*max(0,math.sin(math.pi*min(1,max(0,t*.92+.04))))**.8;return SEA-1.2+9.5*e*(.45+.62*ridge(x,y,.030,6,4))+1.4*max(0,1-abs(u-.02)*9)*max(0,1-abs(t-.3)*3)
    for j in range(ny):
        for i in range(nx):x=10+120*i/(nx-1);y=100+105*j/(ny-1);v.append((x,y,pz(x,y)))
    for j in range(ny-1):
        for i in range(nx-1):f.append((j*nx+i,j*nx+i+1,(j+1)*nx+i+1,(j+1)*nx+i))
    into(mesh('point',v,f,pm,True),'point')
    r=append('coast_rocks_05',['coast_rocks_05_LOD3'])['coast_rocks_05_LOD3']
    for i in range(46):
        x=27+random.random()**1.2*80;y=104+random.random()*13+max(0,38-x)*.8
        into(inst(r,(x,y,SEA-.5+random.uniform(-.3,.5)),random.uniform(1.0,3.0),random.random()*6.28,(random.uniform(-.2,.2),random.uniform(-.2,.2))),'point')
    t1=append('island_tree_02',['island_tree_02_LOD1'])['island_tree_02_LOD1']
    for i in range(330):
        x=34+random.random()**.85*82;y=110+random.random()*70;z=pz(x,y)
        if z>SEA+1.7:into(inst(t1,(x,y,z-.3),random.uniform(.55,1.25),random.random()*6.28),'point')
    sail()
    # ---- far land: two bodies in the haze
    hills('land1',760,1500,2300,900,150,3,haze_mat('l1',(.075,.095,.05),(.19,.18,.105),(.33,.29,.23),2600,hz,scale=.011,bump=14),shape=lambda u:min(1,u*2.1)**1.1*(1-max(0,u-.8)*2))
    hills('land2',-700,3600,5200,1800,330,8,haze_mat('l2',(.09,.11,.075),(.17,.17,.12),(.3,.27,.23),2600,hz,scale=.005,bump=30),sc=.0009,shape=lambda u:math.sin(math.pi*u)**.9)
def sail():
    x,y=78,470;white=pbr('sailcloth',None,color=(.86,.84,.78),rough=.8);hull=pbr('hull',None,color=(.05,.09,.11),rough=.4);h=11.5
    def sheet(n,foot,luff,head,belly,s):
        v=[];f=[];N=14
        for j in range(N+1):
            for i in range(N+1):
                a,b=i/N,j/N;p=Vector(foot[0]).lerp(Vector(foot[1]),a).lerp(Vector(head),b);p.y+=belly*math.sin(math.pi*a)*(1-b)**.6*s;v.append((x+p.x,y+p.y,SEA+p.z))
        for j in range(N):
            for i in range(N):f.append((j*(N+1)+i,j*(N+1)+i+1,(j+1)*(N+1)+i+1,(j+1)*(N+1)+i))
        into(mesh(n,v,f,white,True),'sail')
    sheet('main',((.15,0,1.7),(3.9,.6,1.8)),0,(.25,0,h),.75,1);sheet('jib',((-3.3,0,1.0),(-.1,.3,1.5)),0,(.0,0,h*.86),.6,1)
    into(tube_('mast',[(x,y,SEA+.6),(x+.05,y,SEA+h+.4)],.09,pbr('mast',None,color=(.3,.24,.18))),'sail')
    v=[];f=[];N=24
    for i in range(N+1):
        u=i/N;w=1.35*math.sin(math.pi*min(1,.12+u*.8))**.7*(1 if u<.97 else .8);zz=.95+.35*(1-u)**2
        for q,z in((-w,zz),(-w*.7,.15),(0,-.3),(w*.7,.15),(w,zz)):v.append((x-4+8*u,y+q,SEA+z))
        if i:
            for k in range(4):f.append(((i-1)*5+k,(i-1)*5+k+1,i*5+k+1,i*5+k))
            f.append(((i-1)*5,i*5,i*5+4,(i-1)*5+4))
    into(mesh('hull',v,f,hull,True),'sail')
def tube_(n,p,r,m):
    from props import tube;return tube(n,[Vector(q) for q in p],r,r*.6,m)
def sea(kind=None):
    w=D.materials.new('sea');w.use_nodes=True;n=w.node_tree.nodes;l=w.node_tree.links;p=n['Principled BSDF'];p.inputs['Base Color'].default_value=(.010,.060,.075,1);p.inputs['Roughness'].default_value=.07;p.inputs['IOR'].default_value=1.33;co=n.new('ShaderNodeTexCoord');bb=None
    for sc,st in((.30,.5),(1.3,.4),(.05,.7)):
        q=n.new('ShaderNodeTexNoise');q.inputs['Scale'].default_value=sc;q.inputs['Detail'].default_value=5;mp=n.new('ShaderNodeMapping');mp.inputs['Scale'].default_value=(.4,1,1);l.new(co.outputs['Object'],mp.inputs[0]);l.new(mp.outputs[0],q.inputs[0]);u=n.new('ShaderNodeBump');u.inputs['Strength'].default_value=st;u.inputs['Distance'].default_value=.25;l.new(q.outputs[0],u.inputs['Height'])
        if bb:l.new(bb.outputs[0],u.inputs['Normal'])
        bb=u
    l.new(bb.outputs[0],p.inputs['Normal']);into(mesh('sea',[(-9000,30,SEA),(9000,30,SEA),(9000,15000,SEA),(-9000,15000,SEA)],[(0,1,2,3)],w),'sea')
