# The cameras of every photograph, and a paint that says how far off a thing is. Used by layers.py.
# Red: nearness, 1/z against the nearest thing. Green: water. Blue: how freely a leaf moves.
from scene import *
import json,numpy as np
from PIL import Image
from scipy import ndimage
S=dict(
 desk=dict(k='early',eye=(.42,1.55,1.22),to=(1.38,2.95,.93),lens=46,wh=(1280,1600)),
 chair=dict(k='noon',eye=(-.15,5.35,1.28),to=(1.75,8.9,1.18),lens=30,wh=(2200,1375)),
 book=dict(k='early',eye=(1.22,6.38,1.02),to=(1.86,7.22,.50),lens=52,wh=(1280,1280)),
 close=dict(k='night',eye=(-1.15,5.35,1.45),to=(3.95,9.9,1.38),lens=23,wh=(2560,1440)),
 closetall=dict(k='night',eye=(.5,5.0,1.5),to=(2.35,9.9,1.72),lens=24,wh=(1100,1700)),
 wide=dict(k='early',cover='wide',wh=(2552,1485)),tall=dict(k='early',cover='tall',wh=(1220,2240)))
COVER=json.load(open('cover.json'))
def flat():
    """Every surface says only how near it is. Cut-out leaves keep their holes."""
    kinds={}
    for o in bpy.context.scene.objects:
        if o.type not in('MESH','CURVE'):continue
        col=o.users_collection[0].name;n=o.name.split('.')[0]
        what=(1,0) if n=='sea' else (0,1) if n.startswith(('sprig','stem')) else (0,.45) if col in('near','mid') and n!='garden' else (0,.25) if col in('treeL','treeR') else (0,.3) if n=='curtain' else (0,0)
        for s in o.material_slots:
            if s.material:kinds.setdefault(s.material.name,what)
    for name,(water,stir) in kinds.items():
        m=D.materials[name]
        if not m.use_nodes:m.use_nodes=True
        n=m.node_tree.nodes;l=m.node_tree.links;p=next((q for q in n if q.type=='BSDF_PRINCIPLED'),None);hole=p.inputs['Alpha'].links[0].from_socket if p and p.inputs['Alpha'].links else None
        out=next(q for q in n if q.type=='OUTPUT_MATERIAL');c=n.new('ShaderNodeCameraData');d=n.new('ShaderNodeMath');d.operation='DIVIDE';d.inputs[0].default_value=1;l.new(c.outputs['View Z Depth'],d.inputs[1])
        k=n.new('ShaderNodeCombineColor');l.new(d.outputs[0],k.inputs[0]);k.inputs[1].default_value=water;k.inputs[2].default_value=stir;e=n.new('ShaderNodeEmission');l.new(k.outputs[0],e.inputs[0]);end=e.outputs[0]
        if hole:
            t=n.new('ShaderNodeBsdfTransparent');x=n.new('ShaderNodeMixShader');g=n.new('ShaderNodeMath');g.operation='GREATER_THAN';g.inputs[1].default_value=.5;l.new(hole,g.inputs[0]);l.new(g.outputs[0],x.inputs[0]);l.new(t.outputs[0],x.inputs[1]);l.new(end,x.inputs[2]);end=x.outputs[0]
        l.new(end,out.inputs[0])
if __name__=='__main__':
    reset();s=engine(64,64,1,False);M=mats();room(M);furnish(M);exterior.build(LIGHT['early']['hz']);exterior.sea();flat()
    w=D.worlds.new('none');w.use_nodes=True;w.node_tree.nodes['Background'].inputs[0].default_value=(0,0,0,1);s.world=w
    s.cycles.max_bounces=0;s.cycles.transparent_max_bounces=24;s.cycles.use_adaptive_sampling=False;s.cycles.pixel_filter_type='BOX';s.cycles.filter_width=.01;s.view_settings.view_transform='Raw';s.view_settings.look='None';s.view_settings.exposure=0
    s.render.image_settings.file_format='OPEN_EXR';s.render.image_settings.color_depth='32';info=json.load(open('out/depth.json')) if os.path.exists('out/depth.json') else {}
    for name in sys.argv[1:] or S:
        q=S[name];w,h=q['wh'];s.render.resolution_x,s.render.resolution_y=w,h
        if 'cover' in q:
            x0,z0,x1,z1=COVER[q['cover']];camera((0,0,1.55),4.2,(x0+x1)/2,(z0+z1)/2,x1-x0,w/h);px=4.2*w/(x1-x0)
        else:
            c=D.cameras.new('still');o=link(D.objects.new('still',c));o.location=q['eye'];o.rotation_euler=(Vector(q['eye'])-Vector(q['to'])).to_track_quat('Z','Y').to_euler();c.sensor_width=36;c.sensor_height=36;c.sensor_fit='HORIZONTAL' if w>=h else 'VERTICAL';c.lens=q['lens'];s.camera=o;px=q['lens']/36*max(w,h)
        f=os.path.abspath(f'out/depth_{name}.exr');s.render.filepath=f;bpy.ops.render.render(write_still=True)
        i=D.images.load(f);i.colorspace_settings.name='Non-Color';a=np.empty(w*h*4,np.float32);i.pixels.foreach_get(a);a=a.reshape(h,w,4)[::-1,:,:3].copy();D.images.remove(i)
        near=float(np.percentile(a[...,0],99.95));a[...,0]=np.clip(a[...,0]/near,0,1)
        # The nearer thing wins at an edge and carries its soft rim with it.
        r=max(3,round(w/420));a[...,0]=ndimage.maximum_filter(a[...,0],r*2+1);a[...,2]=ndimage.maximum_filter(a[...,2],r*2+1);a[...,1]=ndimage.minimum_filter(a[...,1],r*2+1)
        a[...,0]=ndimage.gaussian_filter(a[...,0],r*.45);a[...,1]=ndimage.gaussian_filter(a[...,1],r);a[...,2]=ndimage.gaussian_filter(a[...,2],r)
        W=min(900,w//2) if w>=h else 620;Image.fromarray((a*255+.5).astype(np.uint8)).resize((W,round(h*W/w)),Image.LANCZOS).save(f'out/depth_{name}.png')
        info[name]=dict(lens=round(px/w,4),near=round(near,4));json.dump(info,open('out/depth.json','w'));print('depth',name,info[name],flush=True)
