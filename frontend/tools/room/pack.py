# python pack.py mesh|waves|slabs|room <state...>   Writes src/art/place and src/room/place.json
import sys,os,json,numpy as np
from PIL import Image
F=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../../src/');OUT=F+'art/place/';os.makedirs(OUT,exist_ok=True)
STATES=['early','noon','dusk','night'];FR=(-.36,2.66,.62,2.66)
DEPTH=dict(near=13,mid=19,treeL=15.6,treeR=18.8,sail=470,point=112,land=1600,sky=8800)
STIR=dict(near=(.0011,.35),mid=(.0008,.35),treeL=(.0010,.15),treeR=(.0010,.25))
def mesh():
    import bpy
    with bpy.data.libraries.load(os.path.abspath('out/room.blend')) as (a,b):b.objects=['ROOM']
    me=b.objects[0].data;nv=len(me.vertices);co=np.empty(nv*3,'f');me.vertices.foreach_get('co',co);co=co.reshape(-1,3);sw=np.empty(nv,'f');me.attributes['sway'].data.foreach_get('value',sw)
    z=np.load('out/layout.npz');vm,ix,uv=z['vm'],z['ix'],z['uv'];P=co[vm];S=sw[vm];lo=P.min(0);sp=P.max(0)-lo
    # nearest things first, so the card can skip what they hide
    d=P[ix].mean(1)[:,1];ix=ix[np.argsort(d,kind='stable')]
    a=np.zeros(len(vm),dtype=[('p','<u2',3),('t','<u2',2),('s','i1'),('q','i1')]);a['p']=np.round((P-lo)/sp*65535);a['t']=np.round(np.stack([uv[:,0],1-uv[:,1]],1)*65535);a['s']=np.round(np.clip(S,-1,1)*127)
    order=np.unique(ix.reshape(-1),return_index=True);seq=order[0][np.argsort(order[1])];back=np.zeros(len(vm),'u4');back[seq]=np.arange(len(seq));a=a[seq];ix=back[ix].astype('<u4')
    with open(OUT+'room.bin','wb') as f:f.write(np.array([len(a),ix.size],'<u4').tobytes());f.write(a.tobytes());f.write(ix.tobytes())
    save(low=[round(float(v),5) for v in lo],span=[round(float(v),5) for v in sp]);print('mesh',len(a),ix.size//3,os.path.getsize(OUT+'room.bin'))
def save(**k):
    p=F+'room/place.json';d=json.load(open(p)) if os.path.exists(p) else {};d.update(k);json.dump(d,open(p,'w'),indent=1)
def waves():
    N=512;rng=np.random.default_rng(5)
    def field(L,lo,hi,wind,spread,steep):
        k=np.fft.fftfreq(N,L/N)*2*np.pi;kx,ky=np.meshgrid(k,k);K=np.hypot(kx,ky);K[0,0]=1;lam=2*np.pi/K;D=np.abs((kx*np.cos(wind)+ky*np.sin(wind))/K)**spread+.06
        A=np.where((lam>lo)&(lam<hi),K**-2.0,0)*np.sqrt(D);h=(rng.normal(size=(N,N))+1j*rng.normal(size=(N,N)))*A;sx=np.real(np.fft.ifft2(1j*kx*h));sy=np.real(np.fft.ifft2(1j*ky*h));q=np.stack([sx,sy],-1);q/=q.std()*steep;return q
    a=field(11,.10,2.4,1.25,2,2.6);b=field(83,2.2,24,1.4,4,2.6);im=np.clip(np.concatenate([a,b],-1)*.5+.5,0,1)
    # alpha must not premultiply the slopes away, so the fourth channel is kept above zero and undone by the browser: store as two halves instead
    rgb=(im*255).round().astype('u1');Image.fromarray(np.concatenate([rgb[...,:3]],-1)).save(OUT+'waves.webp',quality=92,method=6);print('waves',os.path.getsize(OUT+'waves.webp'))
def slabs(states):
    names=['near','mid','treeL','treeR','point','land','sail'];ims={(k,n):Image.open(f'out/slab_{k}_{n}.png').convert('RGBA') for k in states for n in names};W,H=ims[states[0],'near'].size;box={}
    for n in names:
        a=np.max([np.asarray(ims[k,n])[...,3] for k in states],0)>4;ys,xs=np.nonzero(a);pad=4;box[n]=[max(0,xs.min()-pad),max(0,ys.min()-pad),min(W,xs.max()+1+pad),min(H,ys.max()+1+pad)]
        if n=='near':box[n][3]=min(box[n][3],int(H*.93))
    A=4096;x=y=row=0;pos={}
    for n in sorted(names,key=lambda n:-(box[n][3]-box[n][1])):
        w,h=box[n][2]-box[n][0],box[n][3]-box[n][1]
        if x+w+8>A:x=0;y+=row+8;row=0
        pos[n]=(x,y);x+=w+8;row=max(row,h)
    AH=(y+row+3)//4*4;print('slab sheet',A,AH);meta={}
    for n in names:
        b=box[n];X,Y=pos[n];on=[FR[0]+(FR[1]-FR[0])*b[0]/W,FR[3]-(FR[3]-FR[2])*b[3]/H,FR[0]+(FR[1]-FR[0])*b[2]/W,FR[3]-(FR[3]-FR[2])*b[1]/H];meta[n]=dict(on=[round(v,5) for v in on],cut=[round(v,6) for v in(X/A,Y/AH,(X+b[2]-b[0])/A,(Y+b[3]-b[1])/AH)],depth=DEPTH[n],stir=list(STIR.get(n,(0,0))))
    meta['sky']=dict(on=[FR[0],FR[2]+ (FR[3]-FR[2])*.40,FR[1],FR[3]],cut=[0,0,1,1],depth=DEPTH['sky'],stir=[0,0]);save(slabs=meta)
    for k in states:
        s=Image.new('RGBA',(A,AH))
        for n in names:s.paste(ims[k,n].crop(box[n]),pos[n])
        s=bleed(s);s.save(OUT+f'{k}-slabs.webp',quality=86,alpha_quality=90,method=5);s.resize((A//2,AH//2),Image.LANCZOS).save(OUT+f'{k}-slabs-s.webp',quality=82,alpha_quality=88,method=5)
        sk=Image.open(f'out/slab_{k}_sky.png').convert('RGB').crop((0,0,W,int(H*.60)));sk.resize((1024,round(1024*sk.height/W)),Image.LANCZOS).save(OUT+f'{k}-sky.webp',quality=88,method=6);print(k,[os.path.getsize(OUT+f'{k}-{q}.webp')//1000 for q in('slabs','slabs-s','sky')])
def bleed(im):
    """push leaf colour out under the transparent edge, so no dark rim appears when it is filtered"""
    a=np.asarray(im).astype('f4');al=a[...,3:]/255;c=a[...,:3]*al;w=al.copy()
    from scipy.ndimage import gaussian_filter
    out=a[...,:3].copy();cc=np.stack([gaussian_filter(c[...,i],3) for i in range(3)],-1);ww=gaussian_filter(w[...,0],3)[...,None];f=cc/np.maximum(ww,1e-3);m=al[...,0]<.5;out[m]=f[m];return Image.fromarray(np.concatenate([out,a[...,3:]],-1).clip(0,255).astype('u1'))
NIGHT=(.05,3.)
EV=dict(early=.9,noon=.8,dusk=1.05,night=1.0)
def room(states):
    from tone import tone
    q=np.load('out/mend.npz')
    for k in states:
        a=np.load(f'out/room_{k}.npy').astype('f4');f=a.reshape(-1,4);f[q['to']]=f[q['fr']];f[q['out']]=f[q['src']]
        if k=='night':
            # Light adds up: a trace of blue sky from the daylight bake fills what the lamp can't reach, and the moon's patch on the floor is held below white.
            d=np.load('out/room_early.npy',mmap_mode='r')
            for y in range(0,a.shape[0],256):
                t=a[y:y+256,:,:3];cool=np.clip((t[...,2]/np.maximum(t[...,0],1e-4)-.7)/.35,0,1);L=t.mean(-1);t*=(1/(1+cool*np.maximum(L-.05,0)*NIGHT[1]))[...,None];t+=np.asarray(d[y:y+256,:,:3],'f4')*np.array([.62,.82,1.],'f4')*NIGHT[0]
            f=a.reshape(-1,4);f[q['to']]=f[q['fr']];f[q['out']]=f[q['src']]
        tone(a,EV[k],f'out/atlas_{k}.png');im=Image.open(f'out/atlas_{k}.png').convert('RGB');s2=im.resize((2048,2048),Image.BOX)
        s2.save(OUT+f'{k}-room-s.webp',quality=92 if k=='night' else 84,method=4);im.save(OUT+f'{k}-room.webp',quality=93 if k=='night' else 86,method=4);print(k,[os.path.getsize(OUT+f'{k}-{q}.webp')//1000 for q in('room','room-s')],flush=True)

if __name__=='__main__':
    c=sys.argv[1];st=sys.argv[2:] or STATES;dict(mesh=mesh,waves=waves,slabs=lambda:slabs(st),room=lambda:room(st))[c]()
