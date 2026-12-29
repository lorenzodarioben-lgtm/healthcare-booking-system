# python bake.py <state> <samples> [res]  Path-traced light on the laid-out room, plus the exterior slabs and sky.
from scene import *
import numpy as np,time,json
import exterior
def frame_light(k):
    exterior.build(LIGHT[k]['hz']);exterior.sea();light(k)
def load_room():
    with D.libraries.load(os.path.abspath('out/room.blend')) as (a,b):b.objects=['ROOM']
    r=link(b.objects[0]);return r
def shell(M):
    """the parts nobody sees that still shape the light"""
    box('ceil_front',(-6,-1.5,5.2),(6,4.9,5.4),M['plaster']);box('front_left',(-6.2,-1.5,0),(-6,4.3,5.3),M['plaster']);g=wall_with_arches('gobo',5.6,6.0,-9,9,7,[arch_profile(-1.9,2.5,3.0),arch_profile(1.3,2.5,3.0)],M['plaster']);g.rotation_euler=(0,0,-math.pi/2)
PAD=64
def bake_room(r,res,spp,t0,only=None,n=2):
    """in n x n overlapping tiles: denoising 16 million pixels in one piece needs more memory than this machine has"""
    s=bpy.context.scene;T=res//n;W=T+2*PAD;out=np.zeros((res,res,4),'f2');lay=r.data.uv_layers['bake'];cnt=len(lay.data)*2;uv=np.empty(cnt,'f');lay.data.foreach_get('uv',uv);uv=uv.reshape(-1,2).copy()
    r.data.uv_layers['UVMap'].active_render=True;r.data.uv_layers.active=lay
    s.render.bake.use_pass_direct=s.render.bake.use_pass_indirect=True;s.render.bake.view_from='ACTIVE_CAMERA';s.render.bake.margin=3;s.render.bake.margin_type='EXTEND';s.render.bake.use_clear=True;s.cycles.samples=spp
    bpy.ops.object.select_all(action='DESELECT');r.select_set(True);bpy.context.view_layer.objects.active=r
    for j in range(n):
        for i in range(n):
            if only is not None and (j*n+i) not in only:continue
            im=D.images.new('bake',W,W,alpha=True,float_buffer=True);im.generated_color=(0,0,0,0)
            for m in r.data.materials:
                q=m.node_tree.nodes;t=q.get('BAKE') or q.new('ShaderNodeTexImage');t.name='BAKE';t.image=im
                for x in q:x.select=False
                t.select=True;q.active=t
            k=(uv*res-np.array([i*T-PAD,j*T-PAD]))/W;k[uv[:,0]<0]=-9;lay.data.foreach_set('uv',k.astype('f').reshape(-1));r.data.update()
            bpy.ops.object.bake(type='COMBINED');a=np.empty(W*W*4,'f');im.pixels.foreach_get(a);a=a.reshape(W,W,4)[PAD:PAD+T,PAD:PAD+T];out[j*T:(j+1)*T,i*T:(i+1)*T]=a;D.images.remove(im);print('tile',i,j,round(time.time()-t0,1),flush=True)
    return out[::-1]
if __name__=='__main__':
    k,spp=sys.argv[1],int(sys.argv[2]);only=[int(v) for v in sys.argv[3].split(',')] if len(sys.argv)>3 else None;t0=time.time();reset();s=engine(1200,750,spp);r=load_room();shell(mats());frame_light(k);camera((0,0,1.55),4.2,0,1.62,5.56,1.6);print('ready',round(time.time()-t0,1),flush=True)
    a=bake_room(r,4096,spp,t0,only);np.save(f'out/room_{k}.npy' if only is None else f'out/test_{k}.npy',a);print('baked',a[...,:3].astype('f4').mean(),(a[...,3]>0).mean(),round(time.time()-t0,1),flush=True)
