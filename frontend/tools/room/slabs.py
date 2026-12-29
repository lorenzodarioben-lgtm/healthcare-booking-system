# python slabs.py <state> <px per metre on the wall plane> <samples> [names]  Exterior in depth: each body rendered alone, still lit and shadowed by all the others.
from scene import *
import exterior,json,time
FR=(-.36,2.66,.62,2.66) # window on the wall plane that any eye position can look through
ALL=['near','mid','treeL','treeR','sail','point','land','sky']
if __name__=='__main__':
    k,ppm,spp=sys.argv[1],float(sys.argv[2]),int(sys.argv[3]);names=sys.argv[4].split(',') if len(sys.argv)>4 else ALL
    reset();w,h=round((FR[1]-FR[0])*ppm),round((FR[3]-FR[2])*ppm);s=engine(w,h,spp);M=mats();room(M);exterior.build(LIGHT[k]['hz']);exterior.sea();light(k);s.view_settings.exposure=LIGHT[k]['ext'];s.render.film_transparent=True;s.render.image_settings.color_mode='RGBA';s.render.image_settings.color_depth='8'
    c=camera((0,0,1.55),4.2,(FR[0]+FR[1])/2,(FR[2]+FR[3])/2,FR[1]-FR[0],w/h)
    for o in s.collection.objects:o.visible_camera=False
    for n in names:
        s.render.film_transparent=n!='sky'
        for q in ALL[:-1]+['sea']:
            for o in D.collections[q].objects:
                o.visible_camera=q==n or (q=='sea' and n in('point','land','sail'));o.is_holdout=q=='sea'
                if n=='sky' and q=='sea':o.visible_camera=False
        s.render.filepath=os.path.abspath(f'out/slab_{k}_{n}.png');t=time.time();bpy.ops.render.render(write_still=True);print(n,round(time.time()-t,1),flush=True)
