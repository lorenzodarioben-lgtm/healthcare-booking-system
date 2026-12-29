# python presslayers.py [name...]   Layers of one photograph, trimmed and stacked in one file, with a small sheet of facts about each.
# The facts are three grey tiles for every layer: nearness, water, and how freely it stirs.
import os,sys,json
import numpy as np
from PIL import Image
from scipy import ndimage
SRC=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','src','')
WIDE=dict(desk=1100,chair=2200,book=900,close=2200,closetall=1000)
ORDER=('out','shell','seat','front','desk','vessel');TILE=256
lens=json.load(open('out/layers.json'));J=SRC+'room/layers.json';made=json.load(open(J)) if os.path.exists(J) else {}
def facts(name,b):
    a=np.load(f'out/facts_{name}_{b}.npz')['arr_0'].astype(np.float32);h,w=a.shape[:2];r=a[...,0];on=a[...,3]>.5
    if b=='out':on=np.ones_like(on)
    if not on.any():return None
    # Beyond its own edge a layer goes on at the same distance, so its soft rim travels with it.
    if not on.all():
        i=ndimage.distance_transform_edt(~on,return_distances=False,return_indices=True);r=r[tuple(i)]
    k=w/TILE;return [ndimage.gaussian_filter(np.minimum(v,2),k*g) for v,g in((r,.8),(a[...,1],.5),(a[...,2],1.1))]
def one(name):
    fact='early-tall' if name.endswith('-tall') else name;L=[b for b in ORDER if os.path.exists(f'out/layer_{name}_{b}.png')];rows=[];tiles=[];W=0
    for b in L:
        im=Image.open(f'out/layer_{name}_{b}.png').convert('RGBA');q=facts(fact,b)
        if WIDE.get(name) and im.width>WIDE[name]:im=im.resize((WIDE[name],round(im.height*WIDE[name]/im.width)),Image.LANCZOS)
        w,h=im.size;box=im.getchannel('A').point(lambda v:255 if v>2 else 0).getbbox()
        if q is None or box is None:continue
        x0,y0,x1,y1=max(0,box[0]-4),max(0,box[1]-4),min(w,box[2]+4),min(h,box[3]+4);rows.append((b,im.crop((x0,y0,x1,y1)),(x0,y0)));tiles.append(q);W=max(W,x1-x0)
    # shelves: tallest first, side by side where they fit
    at={};shelf=[];y=0
    for b,im,_ in sorted(rows,key=lambda r:-r[1].height):
        s=next((s for s in shelf if s[0]+im.width<=max(W,w) and im.height<=s[2]),None)
        if not s:s=[0,y,im.height];shelf.append(s);y+=im.height+4
        at[b]=(s[0],s[1]);s[0]+=im.width+4
    SW=max(at[b][0]+im.width for b,im,_ in rows);sheet=Image.new('RGBA',(SW,y),(0,0,0,0))
    for b,im,_ in rows:sheet.paste(im,at[b])
    n=max(float(np.percentile(t[0],99.9)) for t in tiles);TH=round(TILE*h/w);f=Image.new('L',(TILE*3,TH*len(tiles)))
    for k,t in enumerate(tiles):
        for c,v in enumerate(t):f.paste(Image.fromarray((np.clip(v/(n if c==0 else 1),0,1)*255+.5).astype(np.uint8)).resize((TILE,TH),Image.BOX),(TILE*c,TH*k))
    sheet.save(f'{SRC}art/still/{name}-layers.avif',quality=60,speed=4);sheet.save(f'{SRC}art/still/{name}-layers.webp',quality=80,method=5,alpha_quality=88);f.convert('RGB').save(f'{SRC}art/still/{fact}-facts.webp',quality=90,method=6)
    flat=Image.new('RGBA',(w,h));
    for b,im,o in rows:flat.alpha_composite(im,o)
    flat=flat.convert('RGB');flat.save(f'{SRC}art/still/{name if not name.endswith(("-tall","-wide")) else name+"-in"}.avif',quality=58,speed=4);flat.save(f'{SRC}art/still/{name if not name.endswith(("-tall","-wide")) else name+"-in"}.webp',quality=78,method=5);flat.save(f'out/flat_{name}.png')
    made[name]=dict(size=[w,h],sheet=[SW,y],lens=lens[fact],near=round(n,4),layers=[[*o,im.width,im.height,*at[b]] for b,im,o in rows]);print(name,[r[0] for r in rows],(SW,y),os.path.getsize(f'{SRC}art/still/{name}-layers.avif')//1000,'kB')
def desk():
    """The staff entrance slides three flat pictures, so it needs no graphics card."""
    for n,parts in(('far',('out','shell')),('wall',('front',)),('near',('desk','vessel'))):
        o=None
        for b in parts:
            i=Image.open(f'out/layer_desk_{b}.png').convert('RGBA');o=i if o is None else Image.alpha_composite(o,i)
        o=o.resize((1100,1375),Image.LANCZOS);o=o.convert('RGB') if n=='far' else o
        o.save(f'{SRC}art/still/desk-{n}.avif',quality=58,speed=4);o.save(f'{SRC}art/still/desk-{n}.webp',quality=78,method=5)
for n in sys.argv[1:] or ['desk','chair','book','close','closetall','dusk-wide','early-tall','dusk-tall']:
    one(n)
    if n=='desk':desk()
json.dump(made,open(J,'w'),separators=(',',':'))
