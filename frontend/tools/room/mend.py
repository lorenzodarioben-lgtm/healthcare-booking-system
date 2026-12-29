# Which triangle owns each texel, and for every spoiled one the clean texel nearest to it on the real surface.
import numpy as np,bpy,os,time
from scipy.ndimage import distance_transform_edt as edt
from scipy.spatial import cKDTree
R=4096;t0=time.time()
z=np.load('out/layout.npz');P=z['co'][z['vm']].astype('f8');ix=z['ix'];uv=z['uv']*R;uv=np.stack([uv[:,0],R-uv[:,1]],1)
own=np.full((R,R),-1,'i4');T=uv[ix]
for i,(a,b,c) in enumerate(T):
    x0,y0=np.floor(np.minimum(np.minimum(a,b),c)).astype(int);x1,y1=np.ceil(np.maximum(np.maximum(a,b),c)).astype(int);x0,y0=max(x0,0),max(y0,0);x1,y1=min(x1,R),min(y1,R)
    det=(b[0]-a[0])*(c[1]-a[1])-(c[0]-a[0])*(b[1]-a[1])
    if abs(det)<1e-9 or x1<=x0 or y1<=y0:continue
    X=np.arange(x0,x1)+.5-a[0];Y=(np.arange(y0,y1)+.5-a[1])[:,None];u=(X*(c[1]-a[1])-Y*(c[0]-a[0]))/det;v=(Y*(b[0]-a[0])-X*(b[1]-a[1]))/det;q=(u>=-1e-6)&(v>=-1e-6)&(u+v<=1+1e-6);own[y0:y1,x0:x1][q]=i
own0=own>=0;thin=0
for i,(a,b,c) in enumerate(T):
    det=(b[0]-a[0])*(c[1]-a[1])-(c[0]-a[0])*(b[1]-a[1]);e=np.array([b-a,c-b,a-c]);L=np.hypot(e[:,0],e[:,1]).max()
    if abs(det)/max(L,1e-9)>4:continue
    thin+=1;x0,y0=np.floor(T[i].min(0)-1.5).astype(int);x1,y1=np.ceil(T[i].max(0)+1.5).astype(int);x0,y0=max(x0,0),max(y0,0);x1,y1=min(x1,R),min(y1,R)
    if x1<=x0 or y1<=y0:continue
    X=np.arange(x0,x1)+.5;Y=(np.arange(y0,y1)+.5)[:,None];dd=np.full((y1-y0,x1-x0),9e9)
    for p,q in((a,b),(b,c),(c,a)):
        w=q-p;t=np.clip(((X-p[0])*w[0]+(Y-p[1])*w[1])/max(w@w,1e-9),0,1);dd=np.minimum(dd,np.hypot(X-p[0]-t*w[0],Y-p[1]-t*w[1]))
    h=own[y0:y1,x0:x1];h[(dd<1.3)&(h<0)]=i
print('thin',thin)
print('owned',(own>=0).mean(),round(time.time()-t0,1),flush=True)
with bpy.data.libraries.load(os.path.abspath('out/room.blend')) as (a,b):b.objects=['ROOM']
me=b.objects[0].data;sw=np.empty(len(me.vertices),'f');me.attributes['sway'].data.foreach_get('value',sw);plant=np.abs(sw[z['vm']][ix]).max(1)>1e-4
N=np.cross(P[ix[:,1]]-P[ix[:,0]],P[ix[:,2]]-P[ix[:,0]]);A=np.linalg.norm(N,axis=1);N/=A[:,None]+1e-12;print('degenerate',(A<1e-7).sum())
def place(yy,xx):
    o=own[yy,xx];a,b,c=(T[o,k] for k in range(3));det=(b[:,0]-a[:,0])*(c[:,1]-a[:,1])-(c[:,0]-a[:,0])*(b[:,1]-a[:,1]);X=xx+.5-a[:,0];Y=yy+.5-a[:,1];u=(X*(c[:,1]-a[:,1])-Y*(c[:,0]-a[:,0]))/det;v=(Y*(b[:,0]-a[:,0])-X*(b[:,1]-a[:,1]))/det;u=np.nan_to_num(np.clip(u,0,1));v=np.nan_to_num(np.clip(v,0,1));w=np.maximum(u+v,1);u,v=u/w,v/w;q=ix[o];p=P[q[:,0]]*(1-u-v)[:,None]+P[q[:,1]]*u[:,None]+P[q[:,2]]*v[:,None];return np.concatenate([p,N[o]*.15],1).astype('f4')
d=edt(own0).astype('f4');have=own>=0;hard=have&~plant[own]
wall=(np.abs(N[:,1])>.98)&(np.abs(P[ix][:,:,1].mean(1)-4.2)<.03);rim=np.where(wall[own]&have,9,4.5).astype('f4')
bad=hard&(d<=rim);good=hard&(d>rim);yy,xx=np.nonzero(good);keep=(d[yy,xx]<40)|((yy+xx)%2==0);yy,xx=yy[keep],xx[keep];by,bx=np.nonzero(bad);print('bad',len(by),'good',len(yy),flush=True)
# leaves: only their outermost ring is spoiled, and the next one in is the same leaf
leaf=have&plant[own];lg=leaf&(d>1.9);_,(ly,lx)=edt(~lg,return_indices=True);far=np.hypot(ly-np.arange(R)[:,None],lx-np.arange(R));lb=leaf&~lg&(far<4);lto=np.nonzero(lb.reshape(-1))[0].astype('i4');lfr=(ly[lb]*R+lx[lb]).astype('i4');del ly,lx,far;print('leaf',len(lto),'of',leaf.sum())
tree=cKDTree(place(yy,xx),balanced_tree=False,compact_nodes=False);dist,j=tree.query(place(by,bx),k=1,distance_upper_bound=.6,workers=6);ok=np.isfinite(dist)&(wall[own[by,bx]]|(dist<.05));
# the rounded rim of the arch: its slivers caught the dark inside the wall, so where one is far darker than the plaster beside it, the plaster wins
lum=np.load('out/room_early.npy',mmap_mode='r').reshape(-1,4)[:,:3];lum=np.asarray(lum,'f4').mean(1);cy=P[ix][:,:,1].mean(1);cr=np.abs(cy-4.45)<.4;js=np.minimum(j,len(yy)-1);dark=lum[by*R+bx]<.82*lum[yy[js]*R+xx[js]];rimmed=np.isfinite(dist)&cr[own[by,bx]]&dark&(dist<.4)&~ok;print('rim ticks',rimmed.sum());ok|=rimmed;del lum
print('mended',ok.mean(),round(time.time()-t0,1),flush=True)
to=np.concatenate([(by*R+bx)[ok].astype('i4'),lto]);fr=np.concatenate([(yy*R+xx)[j[ok]].astype('i4'),lfr])
# outside every chart, the nearest inside
_,(iy,jx)=edt(own<0,return_indices=True,return_distances=True);out=np.nonzero((own<0).reshape(-1))[0].astype('i4');src=(iy.reshape(-1)[out].astype('i4')*R+jx.reshape(-1)[out]).astype('i4')
np.savez('out/mend.npz',to=to,fr=fr,out=out,src=src);print('done',round(time.time()-t0,1))
