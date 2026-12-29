# python fetch.py name[:res] ...  Poly Haven, CC0. Models as .blend, textures as jpg maps, HDRIs as .hdr
import sys,json,os,urllib.request,time
from concurrent.futures import ThreadPoolExecutor
H={'User-Agent':'asset-fetch/1.0'}
def j(u): return json.load(urllib.request.urlopen(urllib.request.Request(u,headers=H),timeout=60))
def dl(u,p):
    if os.path.exists(p) and os.path.getsize(p): return
    os.makedirs(os.path.dirname(p),exist_ok=True)
    for k in range(3):
        try:
            d=urllib.request.urlopen(urllib.request.Request(u,headers=H),timeout=120).read();open(p,'wb').write(d);return
        except Exception as e: err=e;time.sleep(1)
    print('failed',u,err)
kinds={t:j(f'https://api.polyhaven.com/assets?type={t}') for t in('models','textures','hdris')}
jobs=[];log=json.load(open('assets/log.json')) if os.path.exists('assets/log.json') else {}
for a in sys.argv[1:]:
    n,_,r=a.partition(':');f=j(f'https://api.polyhaven.com/files/{n}')
    t=next(t for t in kinds if n in kinds[t]);log[n]={'type':t,'authors':list(kinds[t][n]['authors']),'licence':'CC0-1.0','url':f'https://polyhaven.com/a/{n}'}
    if t=='models':
        b=f['blend'][r or '1k']['blend'];d=f'assets/{n}/';jobs.append((b['url'],d+n+'.blend'))
        jobs+= [(v['url'],d+k) for k,v in b.get('include',{}).items()]
    elif t=='hdris': jobs.append((f['hdri'][r or '4k']['hdr']['url'],f'assets/{n}.hdr'))
    else:
        for m in('Diffuse','Rough','nor_gl','Displacement','AO'):
            if m in f:
                x=f[m][r or '2k'];x=x.get('jpg') or x.get('png');jobs.append((x['url'],f'assets/{n}/{m}.'+x['url'].rsplit('.',1)[1]))
os.makedirs('assets',exist_ok=True)
with ThreadPoolExecutor(12) as e: list(e.map(lambda x:dl(*x),jobs))
json.dump(log,open('assets/log.json','w'),indent=1);print(len(jobs),'files')
