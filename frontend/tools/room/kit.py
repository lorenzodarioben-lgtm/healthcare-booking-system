import bpy,os,math,random
from mathutils import Vector,Matrix,Euler
A=os.path.abspath('assets')
D=bpy.data
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    import addon_utils;addon_utils.enable('cycles')
def engine(w,h,spp,denoise=True):
    s=bpy.context.scene;s.render.engine='CYCLES';cp=bpy.context.preferences.addons['cycles'].preferences;cp.compute_device_type='OPTIX';cp.get_devices()
    for d in cp.devices:d.use=d.type=='OPTIX'
    c=s.cycles;c.device='GPU';c.samples=spp;c.use_adaptive_sampling=True;c.adaptive_threshold=.02;c.use_denoising=denoise
    if denoise:c.denoiser='OPENIMAGEDENOISE';c.denoising_use_gpu=True
    c.max_bounces=10;c.diffuse_bounces=6;c.glossy_bounces=4;c.transmission_bounces=8;c.transparent_max_bounces=24;c.sample_clamp_indirect=8;c.caustics_reflective=c.caustics_refractive=False
    s.render.resolution_x,s.render.resolution_y=w,h;s.render.resolution_percentage=100;s.render.use_persistent_data=True
    s.view_settings.view_transform='AgX';s.view_settings.look='AgX - Medium High Contrast';return s
def link(o,col=None):(col or bpy.context.scene.collection).objects.link(o);return o
def mesh(name,v,f,mat=None,smooth=False):
    m=D.meshes.new(name);m.from_pydata(v,[],f);m.update();o=link(D.objects.new(name,m))
    if mat:m.materials.append(mat)
    if smooth:
        for p in m.polygons:p.use_smooth=True
    return o
def box(name,a,b,mat,bevel=0,seg=3):
    x0,y0,z0=a;x1,y1,z1=b;v=[(x,y,z) for z in(z0,z1) for y in(y0,y1) for x in(x0,x1)]
    o=mesh(name,v,[(0,2,3,1),(4,5,7,6),(0,1,5,4),(2,6,7,3),(0,4,6,2),(1,3,7,5)],mat)
    if bevel:
        m=o.modifiers.new('b','BEVEL');m.width=bevel;m.segments=seg;m.limit_method='ANGLE';smooth(o)
    return o
def smooth(o,angle=40):
    for p in o.data.polygons:p.use_smooth=True
    o.data.set_sharp_from_angle(angle=math.radians(angle))
_img={}
def img(p,data=False):
    k=(p,data)
    if k not in _img:
        i=D.images.load(p,check_existing=True);i.colorspace_settings.name='Non-Color' if data else 'sRGB';_img[k]=i
    return _img[k]
def pbr(name,tex=None,scale=1.0,color=(.8,.8,.8),rough=.6,bump=.0,tint=None,rgain=1.0,sheen=0,normal=1.0,coat=0,hue=None,blend=.25,rot=(0,0,0),spec=.5,contrast=0):
    """scale = metres covered by one tile"""
    m=D.materials.new(name);m.use_nodes=True;n=m.node_tree.nodes;l=m.node_tree.links;b=n['Principled BSDF'];b.inputs['Roughness'].default_value=rough;b.inputs['Specular IOR Level'].default_value=spec
    b.inputs['Base Color'].default_value=(*color,1)
    if sheen:b.inputs['Sheen Weight'].default_value=sheen;b.inputs['Sheen Roughness'].default_value=.4
    if coat:b.inputs['Coat Weight'].default_value=coat;b.inputs['Coat Roughness'].default_value=.12
    if tex:
        co=n.new('ShaderNodeTexCoord');mp=n.new('ShaderNodeMapping');mp.inputs['Scale'].default_value=(1/scale,)*3;mp.inputs['Rotation'].default_value=rot;l.new(co.outputs['Object'],mp.inputs[0])
        def t(kind,data):
            for e in('jpg','png'):
                p=f'{A}/{tex}/{kind}.{e}'
                if os.path.exists(p):
                    i=n.new('ShaderNodeTexImage');i.image=img(p,data);i.projection='BOX';i.projection_blend=blend;l.new(mp.outputs[0],i.inputs[0]);return i
        d=t('Diffuse',False);out=d.outputs[0]
        if contrast or hue:
            h=n.new('ShaderNodeHueSaturation');h.inputs['Saturation'].default_value=(hue or(.5,1,1))[1];h.inputs['Hue'].default_value=(hue or(.5,1,1))[0];h.inputs['Value'].default_value=(hue or(.5,1,1))[2];l.new(out,h.inputs['Color']);out=h.outputs[0]
        if tint:
            x=n.new('ShaderNodeMix');x.data_type='RGBA';x.blend_type='MULTIPLY';x.inputs[0].default_value=1;x.inputs[7].default_value=(*tint,1);l.new(out,x.inputs[6]);out=x.outputs[2]
        l.new(out,b.inputs['Base Color'])
        r=t('Rough',True)
        if r:
            q=n.new('ShaderNodeMath');q.operation='MULTIPLY';q.inputs[1].default_value=rgain;l.new(r.outputs[0],q.inputs[0]);l.new(q.outputs[0],b.inputs['Roughness'])
        h=t('Displacement',True)
        if h and normal:
            u=n.new('ShaderNodeBump');u.inputs['Strength'].default_value=normal;u.inputs['Distance'].default_value=bump or .004;l.new(h.outputs[0],u.inputs['Height']);l.new(u.outputs[0],b.inputs['Normal'])
    return m
def append(asset,names):
    with D.libraries.load(f'{A}/{asset}/{asset}.blend') as (a,b): b.objects=[n for n in a.objects if n in names]
    r={}
    for o in b.objects:
        if o: r[o.name.split('.')[0]]=o
    return r
def inst(src,loc,scale=1,rot=0,tilt=(0,0),name=None):
    o=src.copy();link(o);o.location=loc;o.scale=(scale,)*3 if not isinstance(scale,tuple) else scale;o.rotation_euler=(tilt[0],tilt[1],rot)
    if name:o.name=name
    return o
def arch_profile(cx,w,spring,n=48,rise=None):
    """points of an arched opening, left foot to right foot"""
    r=w/2;k=(rise or r)/r;return [(cx-r,0)]+[(cx-r*math.cos(math.pi*i/n),spring+k*r*math.sin(math.pi*i/n)) for i in range(n+1)]+[(cx+r,0)]
def wall_with_arches(name,y0,y1,x0,x1,z1,arches,mat,z0=0,round_=.02):
    """extruded wall, holes cut through as real reveals. arches: list of profiles from arch_profile"""
    cu=D.curves.new(name,'CURVE');cu.dimensions='2D';cu.fill_mode='BOTH'
    pts=[(x0,z0)]
    for a in arches:pts+=[(a[0][0],z0)]+a[1:-1]+[(a[-1][0],z0)]
    pts+=[(x1,z0),(x1,z1),(x0,z1)]
    s=cu.splines.new('POLY');s.points.add(len(pts)-1)
    for p,q in zip(s.points,pts):p.co=(q[0],q[1],0,1)
    s.use_cyclic_u=True;cu.extrude=(y1-y0)/2-round_;cu.bevel_depth=round_;cu.bevel_resolution=3;cu.offset=-round_
    o=link(D.objects.new(name,cu));o.rotation_euler=(math.pi/2,0,0);o.location=(0,(y0+y1)/2,0)
    bpy.context.view_layer.update();dg=bpy.context.evaluated_depsgraph_get();me=D.meshes.new_from_object(o.evaluated_get(dg));me.transform(o.matrix_world);D.objects.remove(o)
    o=link(D.objects.new(name,me));me.materials.clear();me.materials.append(mat);smooth(o,30);return o
def lathe(name,prof,mat,n=96,loc=(0,0,0),wob=0,seed=1):
    rnd=random.Random(seed);ph=[rnd.random()*6.28 for _ in range(6)];v=[];f=[]
    for j,(r,z) in enumerate(prof):
        for i in range(n):
            a=2*math.pi*i/n;q=r*(1+wob*(math.sin(2*a+ph[0]+z*9)*.6+math.sin(3*a+ph[1]-z*14)*.4));v.append((q*math.cos(a),q*math.sin(a),z+wob*.3*r*math.sin(a+ph[2])))
    for j in range(len(prof)-1):
        for i in range(n):f.append((j*n+i,j*n+(i+1)%n,(j+1)*n+(i+1)%n,(j+1)*n+i))
    o=mesh(name,v,f,mat);smooth(o,50);o.location=loc;return o
def camera(eye,zscreen,cx,cz,width,aspect):
    """off-axis camera: looks along +Y, frames exactly width x width/aspect on the plane y=zscreen centred on (cx,cz)"""
    c=D.cameras.new('cam');o=link(D.objects.new('cam',c));o.location=eye;o.rotation_euler=(math.pi/2,0,0);d=zscreen-eye[1]
    c.sensor_width=36;c.sensor_fit='HORIZONTAL';c.lens=36*d/width;c.shift_x=(cx-eye[0])/width;c.shift_y=(cz-eye[2])/width;c.clip_end=20000;c.clip_start=.02;bpy.context.scene.camera=o;return o
def sky(name,strength,rotz,sat=1,tint=(1,1,1),bg=None):
    w=D.worlds.new('w');bpy.context.scene.world=w;w.use_nodes=True;n=w.node_tree.nodes;l=w.node_tree.links;co=n.new('ShaderNodeTexCoord');mp=n.new('ShaderNodeMapping');mp.inputs['Rotation'].default_value=(0,0,rotz);e=n.new('ShaderNodeTexEnvironment');e.image=D.images.load(f'{A}/{name}.hdr');l.new(co.outputs['Generated'],mp.inputs[0]);l.new(mp.outputs[0],e.inputs[0])
    h=n.new('ShaderNodeHueSaturation');h.inputs['Saturation'].default_value=sat;l.new(e.outputs[0],h.inputs['Color']);x=n.new('ShaderNodeMix');x.data_type='RGBA';x.blend_type='MULTIPLY';x.inputs[0].default_value=1;x.inputs[7].default_value=(*tint,1);l.new(h.outputs[0],x.inputs[6]);l.new(x.outputs[2],n['Background'].inputs[0]);n['Background'].inputs[1].default_value=strength;return w
def sun(az,el,power,color,size=.6):
    """az: degrees, direction the light comes from, 0 = the sea (+Y), 90 = right"""
    s=D.lights.new('sun','SUN');s.energy=power;s.color=color;s.angle=math.radians(size);o=link(D.objects.new('sun',s));a,e=math.radians(az),math.radians(el);d=Vector((math.sin(a)*math.cos(e),math.cos(a)*math.cos(e),math.sin(e)));o.rotation_euler=d.to_track_quat('Z','Y').to_euler();return o
def limewash(name,a,b,scale=1.0,bump=.0025):
    """brushed mineral paint: two close tones, cloudy, with cross-hatched brush marks"""
    m=D.materials.new(name);m.use_nodes=True;n=m.node_tree.nodes;l=m.node_tree.links;p=n['Principled BSDF'];p.inputs['Roughness'].default_value=.88;p.inputs['Specular IOR Level'].default_value=.25
    co=n.new('ShaderNodeTexCoord')
    def noise(sc,det,stretch=(1,1,1),rot=(0,0,0),dist=0):
        mp=n.new('ShaderNodeMapping');mp.inputs['Scale'].default_value=stretch;mp.inputs['Rotation'].default_value=rot;l.new(co.outputs['Object'],mp.inputs[0]);t=n.new('ShaderNodeTexNoise');t.inputs['Scale'].default_value=sc*scale;t.inputs['Detail'].default_value=det;t.inputs['Distortion'].default_value=dist;l.new(mp.outputs[0],t.inputs[0]);return t.outputs[0]
    def mix(x,y,f):
        q=n.new('ShaderNodeMix');q.inputs[0].default_value=f;l.new(x,q.inputs[2]);l.new(y,q.inputs[3]);return q.outputs[0]
    big=noise(.9,3,dist=.6);s1=noise(5,5,(1,1,.3),(0,.75,0),.8);s2=noise(5.5,5,(1,1,.3),(0,-.75,0),.8);fine=noise(55,6);grit=noise(210,3)
    c=mix(mix(mix(mix(big,s1,.30),s2,.28),fine,.30),grit,.16)
    r=n.new('ShaderNodeValToRGB');r.color_ramp.elements[0].position=.36;r.color_ramp.elements[1].position=.64;r.color_ramp.elements[0].color=(*a,1);r.color_ramp.elements[1].color=(*b,1);l.new(c,r.inputs[0]);l.new(r.outputs[0],p.inputs['Base Color'])
    u=n.new('ShaderNodeBump');u.inputs['Strength'].default_value=.55;u.inputs['Distance'].default_value=bump;l.new(mix(c,grit,.35),u.inputs['Height']);l.new(u.outputs[0],p.inputs['Normal']);return m
def slabs(name,a,b,w=1.2,h=.8,joint=.004,rough=.38):
    """honed limestone, large slabs, narrow joints, faint cloud and fossil flecks"""
    m=D.materials.new(name);m.use_nodes=True;n=m.node_tree.nodes;l=m.node_tree.links;p=n['Principled BSDF'];co=n.new('ShaderNodeTexCoord');br=n.new('ShaderNodeTexBrick');br.inputs['Scale'].default_value=1;br.inputs['Brick Width'].default_value=w;br.inputs['Row Height'].default_value=h;br.inputs['Mortar Size'].default_value=joint;br.inputs['Mortar Smooth'].default_value=.2;br.offset=.5;br.inputs['Color1'].default_value=(.42,.42,.42,1);br.inputs['Color2'].default_value=(.58,.58,.58,1);br.inputs['Mortar'].default_value=(0,0,0,1);l.new(co.outputs['Object'],br.inputs[0])
    def noise(sc,det,st=(1,1,1),d=0):
        mp=n.new('ShaderNodeMapping');mp.inputs['Scale'].default_value=st;l.new(co.outputs['Object'],mp.inputs[0]);t=n.new('ShaderNodeTexNoise');t.inputs['Scale'].default_value=sc;t.inputs['Detail'].default_value=det;t.inputs['Distortion'].default_value=d;l.new(mp.outputs[0],t.inputs[0]);return t.outputs[0]
    def math_(op,x,y):
        q=n.new('ShaderNodeMath');q.operation=op;l.new(x,q.inputs[0])
        if isinstance(y,float):q.inputs[1].default_value=y
        else:l.new(y,q.inputs[1])
        return q.outputs[0]
    cl=noise(1.6,8,(1,.6,1),1.2);fl=noise(28,8,d=.6);v=math_('ADD',math_('ADD',math_('MULTIPLY',cl,.55),math_('MULTIPLY',fl,.3)),math_('MULTIPLY',br.outputs[0],.32))
    r=n.new('ShaderNodeValToRGB');r.color_ramp.elements[0].position=.36;r.color_ramp.elements[1].position=.76;r.color_ramp.elements[0].color=(*a,1);r.color_ramp.elements[1].color=(*b,1);l.new(v,r.inputs[0])
    x=n.new('ShaderNodeMix');x.data_type='RGBA';x.inputs[7].default_value=(a[0]*.35,a[1]*.35,a[2]*.35,1);l.new(br.outputs[1],x.inputs[0]);l.new(r.outputs[0],x.inputs[6]);l.new(x.outputs[2],p.inputs['Base Color'])
    q=n.new('ShaderNodeMapRange');q.inputs[3].default_value=rough-.08;q.inputs[4].default_value=rough+.14;l.new(fl,q.inputs[0]);l.new(q.outputs[0],p.inputs['Roughness'])
    u=n.new('ShaderNodeBump');u.inputs['Strength'].default_value=.4;u.inputs['Distance'].default_value=.002;u.invert=True;l.new(br.outputs[1],u.inputs['Height']);l.new(u.outputs[0],p.inputs['Normal']);return m
