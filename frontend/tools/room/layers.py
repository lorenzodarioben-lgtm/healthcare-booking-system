# python layers.py <colour|facts> [name...]   Photographs in depth: every body rendered alone and whole, still lit and shadowed by all the others,
# so when the eye moves, what comes out from behind a thing was really there.
from scene import *
import json,time
import numpy as np
from depth import S as SHOTS,COVER,flat
S={k:v for k,v in SHOTS.items() if k not in('wide','tall')}
LENS=dict(desk=(2.2,(1.28,2.62,.95)),chair=(4.5,(1.0,7.4,.8)),book=(2.0,(1.83,7.12,.50)),close=(8,(2,9,1)),closetall=(8,(2,9,1)))
S['dusk-wide']=dict(k='dusk',cover='wide',wh=(2200,1280))
for k in('early','dusk'):S[f'{k}-tall']=dict(k=k,cover='tall',wh=(1100,2020))
USE=dict(desk=('out','shell','front','desk','vessel'),chair=('out','shell','seat'),book=('out','shell','seat'),close=('out','shell','seat'),closetall=('out','shell','seat'))
ALL=('out','shell','seat','front','desk','vessel')
def body(o):
    n=o.name.split('.')[0];c=o.users_collection[0].name
    if c in('near','mid','treeL','treeR','sail','point','land','sea'):return 'out'
    if n.startswith(('leftin','right_','ceil_in','beam','farwall','bar','transom','sill','curtain','rail','rug','floor')):return 'shell'
    if n.startswith(('nearwall','ceil_front','front_left','gobo')):return 'front'
    if n.startswith(('modern_','table','catalogue','book')):return 'seat'
    if n.startswith(('vessel','stem','sprig')):return 'vessel'
    if n.startswith('desk') or n.startswith(('top','flute','plinth','front')):return 'desk'
    return 'desk'
def aim(name,soft):
    q=S[name];s=bpy.context.scene;w,h=q['wh'];s.render.resolution_x,s.render.resolution_y=w,h
    if 'cover' in q:x0,z0,x1,z1=COVER[q['cover']];camera((0,0,1.55),4.2,(x0+x1)/2,(z0+z1)/2,x1-x0,w/h);return 4.2/(x1-x0)
    c=D.cameras.new('still');o=link(D.objects.new('still',c));o.location=q['eye'];o.rotation_euler=(Vector(q['eye'])-Vector(q['to'])).to_track_quat('Z','Y').to_euler();c.sensor_width=36;c.sensor_fit='HORIZONTAL' if w>=h else 'VERTICAL';c.lens=q['lens'];s.camera=o
    if soft:f,at=LENS[name];c.dof.use_dof=True;c.dof.aperture_fstop=f;c.dof.focus_distance=(Vector(q['eye'])-Vector(at)).length
    return q['lens']/36*max(w,h)/w
def build(k):
    reset();s=engine(64,64,SPP);M=mats();room(M);furnish(M);exterior.build(LIGHT[k]['hz']);exterior.sea();return s
def layers(s,name):
    things=[o for o in s.collection.all_objects if o.type in('MESH','CURVE')]
    for b in USE.get(name,ALL):
        for o in things:o.visible_camera=body(o)==b
        yield b
if __name__=='__main__':
    mode=sys.argv[1];names=sys.argv[2:] or list(S);SPP=1 if mode=='facts' else 112
    if mode=='facts':
        s=build('early');print(sorted({(body(o),o.name.split('.')[0].rstrip('0123456789')) for o in s.collection.all_objects if body(o)!='out'}));flat()
        w=D.worlds.new('none');w.use_nodes=True;w.node_tree.nodes['Background'].inputs[0].default_value=(0,0,0,1);s.world=w;s.render.film_transparent=True;s.cycles.use_denoising=False
        s.cycles.max_bounces=0;s.cycles.use_adaptive_sampling=False;s.cycles.pixel_filter_type='BOX';s.cycles.filter_width=.01;s.view_settings.view_transform='Raw';s.view_settings.look='None';s.view_settings.exposure=0
        s.render.image_settings.file_format='OPEN_EXR';s.render.image_settings.color_mode='RGBA';s.render.image_settings.color_depth='32';info=json.load(open('out/layers.json')) if os.path.exists('out/layers.json') else {}
        for name in names:
            if name[-5:]=='-tall' and name!='early-tall':continue
            lens=aim(name,False);w,h=s.render.resolution_x,s.render.resolution_y
            for b in layers(s,name):
                f=os.path.abspath(f'out/facts_{name}_{b}.exr');s.render.filepath=f;bpy.ops.render.render(write_still=True)
                i=D.images.load(f);i.colorspace_settings.name='Non-Color';a=np.empty(w*h*4,np.float32);i.pixels.foreach_get(a);D.images.remove(i);np.savez_compressed(f'out/facts_{name}_{b}.npz',a.reshape(h,w,4)[::-1].astype(np.float16));os.remove(f)
            info[name]=round(lens,4);json.dump(info,open('out/layers.json','w'));print('facts',name,flush=True)
    else:
        last=None
        for name in sorted(names,key=lambda n:S[n]['k']):
            k=S[name]['k']
            if k!=last:s=build(k);light(k);s.render.image_settings.color_mode='RGBA';last=k
            aim(name,True)
            for b in layers(s,name):
                f=os.path.abspath(f'out/layer_{name}_{b}.png')
                if os.path.exists(f):continue
                s.render.film_transparent=b!='out';s.render.filepath=f;t=time.time();bpy.ops.render.render(write_still=True);print('layer',name,b,round(time.time()-t),flush=True)
