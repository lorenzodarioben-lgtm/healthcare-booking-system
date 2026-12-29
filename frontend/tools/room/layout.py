# Joins the interior into one mesh, drops what no eye position can see, and lays out texture space by apparent size.
from scene import *
import bmesh,numpy as np,xatlas,time,json
from mathutils.bvhtree import BVHTree
RES=4096;DEN=float(sys.argv[1]) if len(sys.argv)>1 else 520 # texels per metre on the plaster wall (259 = one pixel at 1440)
EYES=[(x,y,z) for y,xs,zs in((0,(-.27,-.13,0,.13,.27),(1.45,1.55,1.66)),(1.0,(.1,.5),(1.5,)),(1.9,(.5,.9),(1.5,))) for x in xs for z in zs]
def interior():
    M=mats();room(M);furnish(M)
SKIP=('gobo','ceil_front','front_left')
def collect():
    dg=bpy.context.evaluated_depsgraph_get();obs=[o for o in bpy.context.scene.objects if o.type in('MESH','CURVE') and not o.name.startswith(SKIP)];new=[]
    for o in obs:
        me=D.meshes.new_from_object(o.evaluated_get(dg),preserve_all_data_layers=True,depsgraph=dg);me.transform(o.matrix_world)
        if o.matrix_world.determinant()<0:me.flip_normals()
        bm=bmesh.new();bm.from_mesh(me)
        big=max(o.dimensions)>1.5 and len(bm.faces)<4000
        if big and not o.name.startswith(('desk','rug','curtain','stem')):
            for ax in range(3):
                lo=min(v.co[ax] for v in bm.verts);hi=max(v.co[ax] for v in bm.verts);st=.45;k=math.ceil(lo/st)*st
                while k<hi:
                    n=[0,0,0];n[ax]=1;p=[0,0,0];p[ax]=k;bmesh.ops.bisect_plane(bm,geom=bm.verts[:]+bm.edges[:]+bm.faces[:],plane_co=p,plane_no=n,dist=1e-5);k+=st
        bmesh.ops.triangulate(bm,faces=bm.faces[:])
        thin=o.name.startswith(('sprig','curtain'))
        w_=.62 if o.name=='nearwall' else 1.22 if o.name.startswith(('sprig','stem','vessel')) else 1.0;ww=bm.verts.layers.float.new('dens')
        for v in bm.verts:v[ww]=w_
        L=bm.faces.layers.int.new('thin');sw=bm.verts.layers.float.new('sway')
        for f in bm.faces:f[L]=int(thin)
        for v in bm.verts:v[sw]=0
        if o.name.startswith(('sprig','stem')):
            for v in bm.verts:v[sw]=max(0,min(1,(v.co.z-1.23)/1.2))
        if o.name.startswith('curtain'):
            for v in bm.verts:v[sw]=-max(0,min(1,(3.3-v.co.z)/3.3))
        if o.name.startswith('modern_ceiling_lamp'):pass
        bm.to_mesh(me);bm.free()
        for i,u in enumerate(me.uv_layers):
            if i==0:u.name='UVMap'
        while len(me.uv_layers)>1:me.uv_layers.remove(me.uv_layers[-1])
        if not me.uv_layers:me.uv_layers.new(name='UVMap')
        q=link(D.objects.new('R_'+o.name,me));new.append(q)
    for o in obs:D.objects.remove(o)
    bpy.ops.object.select_all(action='DESELECT')
    for o in new:o.select_set(True)
    bpy.context.view_layer.objects.active=new[0];bpy.ops.object.join();r=bpy.context.view_layer.objects.active;r.name='ROOM';r.data.name='ROOM';return r
if __name__=='__main__':
    t0=time.time();reset();interior();r=collect();me=r.data;nv,nf=len(me.vertices),len(me.polygons);print('joined',nv,nf,round(time.time()-t0,1))
    co=np.empty(nv*3,'f');me.vertices.foreach_get('co',co);co=co.reshape(-1,3);tri=np.empty(nf*3,'i');me.polygons.foreach_get('vertices',tri);tri=tri.reshape(-1,3)
    thin=np.empty(nf,'i');me.attributes['thin'].data.foreach_get('value',thin)
    a,b,c=co[tri[:,0]],co[tri[:,1]],co[tri[:,2]];ce=(a+b+c)/3;no=np.cross(b-a,c-a)
    # leaves and cloth are single sheets: turn every face to look at the middle eye position
    away=((np.array([0,0,1.55])-ce)*no).sum(1)<0;flip=(thin==1)&away
    bm=bmesh.new();bm.from_mesh(me);bm.faces.ensure_lookup_table();bmesh.ops.reverse_faces(bm,faces=[bm.faces[i] for i in np.nonzero(flip)[0]]);bm.to_mesh(me);bm.free();me.polygons.foreach_get('vertices',tri.reshape(-1));tri=tri.reshape(-1,3)
    a,b,c=co[tri[:,0]],co[tri[:,1]],co[tri[:,2]];no=np.cross(b-a,c-a);seen=np.zeros(nf,bool);bvh=BVHTree.FromPolygons([Vector(v) for v in co],[tuple(t) for t in tri])
    P=np.stack([ce,.8*a+.1*b+.1*c,.1*a+.8*b+.1*c,.1*a+.1*b+.8*c],1)
    for e in EYES:
        E=np.array(e);front=((E-ce)*no).sum(1)>0;V=Vector(e)
        # frame is generous: ultrawide and tall portrait
        s=(ce-E);d=np.maximum(s[:,1],.05);sx=s[:,0]*4.2/d+E[0];sz=s[:,2]*4.2/d+E[2];inside=(np.abs(sx)<5.6)&(sz>-1.7)&(sz<5.0)&(s[:,1]>.1)
        for i in np.nonzero(front&inside&~seen)[0]:
            for p in P[i]:
                w=Vector(p)-V;L=w.length;h=bvh.ray_cast(V,w/L,L+.01)
                if h[0] is None or h[2]==i or h[3]>L-.004:seen[i]=True;break
    thick=thin==0
    for _ in range(2):
        hit=np.zeros(nv,bool);hit[tri[seen&thick].reshape(-1)]=True;fr=np.zeros(nf,bool)
        for e in EYES:fr|=((np.array(e)-ce)*no).sum(1)>0
        big=np.linalg.norm(no,axis=1)>0
        seen|=thick&hit[tri].any(1)&fr&(ce[:,1]>.6)&(np.abs(ce[:,0]*4.2/np.maximum(ce[:,1],.05))<5.6)
    print('seen',seen.sum(),'of',nf,round(time.time()-t0,1))
    # texture space measured on screen, with some credit for depth so grazing planes keep detail
    d=co[:,1].clip(.6);sx=co[:,0]*4.2/d;sz=(co[:,2]-1.55)*4.2/d+1.55
    def sq(v,lo,hi,k):return np.where(v>hi,hi+(v-hi)*k,np.where(v<lo,lo+(v-lo)*k,v))
    W=np.stack([sq(sx,-2.95,2.9,.22),sq(sz,-.3,3.5,.45),.55*4.2*np.log(d)],1).astype('f')
    dens=np.empty(nv,'f');me.attributes['dens'].data.foreach_get('value',dens);W*=dens[:,None]
    ids=np.nonzero(seen)[0];T=tri[ids];used,inv=np.unique(T,return_inverse=True)
    while True:
        at=xatlas.Atlas();at.add_mesh(W[used],inv.reshape(-1,3).astype('uint32'));co_=xatlas.ChartOptions();co_.max_cost=3.2;co_.normal_deviation_weight=1.2;co_.max_iterations=2
        po=xatlas.PackOptions();po.resolution=RES;po.padding=3;po.texels_per_unit=DEN;po.bilinear=True;po.rotate_charts=True;po.create_image=False;at.generate(co_,po)
        if at.atlas_count==1:break
        DEN*=.96
    print('density',DEN)
    print('atlas',at.width,at.height,'pages',at.atlas_count,'charts',at.chart_count,'use',round(at.utilization,2) if hasattr(at,'utilization') else '',round(time.time()-t0,1))
    vm,ix,uv=at[0];uv=np.asarray(uv);uv=uv if uv.max()>1.5 else uv*np.array([at.width,at.height]);uv=uv/RES
    L=me.uv_layers.new(name='bake');lu=np.full((nf*3,2),-1.0,'f')
    # xatlas keeps triangle order and corner order
    ok=np.array_equal(used[vm[ix.reshape(-1)]],T.reshape(-1));print('order kept',ok)
    loops=np.empty(nf,'i');me.polygons.foreach_get('loop_start',loops);lu[(loops[ids][:,None]+np.arange(3)).reshape(-1)]=uv[ix.reshape(-1)];L.data.foreach_set('uv',lu.reshape(-1));me.uv_layers.active=L
    A=me.attributes.new('seen','INT','FACE');A.data.foreach_set('value',seen.astype('i'))
    np.savez('out/layout.npz',vm=used[vm],ix=ix,uv=uv,co=co)
    bpy.data.libraries.write(os.path.abspath('out/room.blend'),{r},fake_user=True);print('done',round(time.time()-t0,1))
