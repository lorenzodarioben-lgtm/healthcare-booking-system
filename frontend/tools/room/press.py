# Held pictures and photographs, as AVIF with a WebP beside each.   python press.py [names]
import sys,os;from PIL import Image;from concurrent.futures import ThreadPoolExecutor
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../../src/art/still/')
J={f'{l}-{c}':(f'out/still/{l}-{c}.png',None,58) for l in('early','noon','dusk','night') for c in('wide','tall')}
def one(n):
    p,w,q=J[n];im=Image.open(p).convert('RGB')
    if w and im.width>w:im=im.resize((w,round(im.height*w/im.width)),Image.LANCZOS)
    im.save(OUT+n+'.avif',quality=q,speed=4);im.save(OUT+n+'.webp',quality=78,method=5);return n,im.size,os.path.getsize(OUT+n+'.avif')//1000,os.path.getsize(OUT+n+'.webp')//1000
with ThreadPoolExecutor(4) as x:
    for r in x.map(one,sys.argv[1:] or J):print(*r)
