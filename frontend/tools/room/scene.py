from kit import *
from props import *
import sys
def mats():
    return dict(
     plaster=limewash('plaster',(.235,.315,.30),(.36,.45,.425)),
     plaster2=limewash('plaster2',(.60,.55,.475),(.76,.71,.63)),
     floor=slabs('floor',(.41,.355,.28),(.67,.60,.50)),
     oakv=pbr('oakv','oak_veneer_01',.9,rgain=.72,bump=.0008,normal=.4,rot=(0,math.pi/2,0),tint=(1,.93,.84)),
     trav=slabs('trav',(.33,.275,.21),(.60,.53,.43),w=9,h=9,rough=.30),
     oak=pbr('oak','oak_veneer_01',1.1,rgain=.8,bump=.001,normal=.4),
     stone=pbr('stone','stone_tiles_02',3,bump=.002,normal=.3),
     bronze=pbr('bronze',None,color=(.055,.045,.036),rough=.42),
     boucle=pbr('boucle',None,color=(.70,.63,.52),rough=.95,sheen=.6),
     clay=pbr('clay','white_plaster_rough_01',.6,bump=.0016,normal=.6,rgain=.8,tint=(.30,.27,.235)),
     linen=pbr('linen','rough_linen',.5,bump=.001,normal=.4,sheen=.3))
def room(M):
    W=dict(near=(4.2,4.85),far=(9.6,10.1))
    n=wall_with_arches('nearwall',*W['near'],-6,6,5.2,[arch_profile(1.22,2.9,1.62)],M['plaster'],round_=.025)
    f=wall_with_arches('farwall',*W['far'],-4,8,5.2,[arch_profile(2.7,5.0,1.3,rise=2.1)],M['plaster2'],round_=.025)
    box('floor',(-6,-1,-.1),(8,10.1,0),M['floor'])
    box('leftin',(-2.4,4.85,0),(-2.2,9.6,5.2),M['plaster2']);
    # right wall of the inner room has a tall side opening the sun can use
    box('right_a',(6.0,4.85,0),(6.2,5.6,5.2),M['plaster2']);box('right_b',(6.0,8.3,0),(6.2,9.6,5.2),M['plaster2']);box('right_c',(6.0,5.6,3.0),(6.2,8.3,5.2),M['plaster2'])
    box('ceil_in',(-2.4,4.8,3.75),(6.2,9.7,3.95),M['plaster2'])
    for i in range(9):box(f'beam{i}',(-2.2,5.1+i*.52,3.58),(6.0,5.2+i*.52,3.75),M['oak'],.006)
    box('ceil_front',(-6,-1.5,5.2),(6,4.9,5.4),M['plaster']);box('front_left',(-6.2,-1.5,0),(-6,4.3,5.3),M['plaster'])
    g=wall_with_arches('gobo',5.6,6.0,-9,9,7,[arch_profile(-1.9,2.5,3.0),arch_profile(1.3,2.5,3.0)],M['plaster']);g.rotation_euler=(0,0,-math.pi/2)
    # glazing bars
    p=arch_profile(2.7,5.0,1.3,rise=2.1)
    for x in(1.72,3.68):
        r=2.5;zz=1.3+2.1*math.sqrt(max(0,1-((x-2.7)/r)**2));box('bar',(x-.017,9.8,0),(x+.017,9.86,zz),M['bronze'],.004)
    box('transom',(.38,9.795,2.28),(5.02,9.865,2.32),M['bronze'],.004)
    box('sill',(.2,9.78,0),(5.2,9.88,.05),M['bronze'],.004)
def furnish(M):
    c=append('modern_arm_chair_01',['modern_arm_chair_01'])['modern_arm_chair_01'];o=inst(c,(1.0,7.5,.012),1.0,math.radians(206));
    for i,m in enumerate(o.data.materials):
        if 'pillow' in m.name:o.data.materials[i]=M['boucle']
    lathe('table',[(0,.0),(.17,0),(.18,.01),(.15,.05),(.06,.12),(.045,.3),(.06,.42),(.24,.455),(.25,.46),(.25,.485),(.245,.49),(0,.49)],M['oak'],loc=(1.9,7.2,.012))
    lp=append('modern_ceiling_lamp_01',['modern_ceiling_lamp_01'])['modern_ceiling_lamp_01'];inst(lp,(2.35,7.4,2.7),1.15)
    desk(M,.70,3.6,2.50,3.14,.78)
    vessel(M,VESSEL);arrangement(VESSEL,.45)
    curtain(M,-.35,.62,9.42,3.5);rug(M,1.35,7.35,2.3,3.0,math.radians(12))
    bk=append('decorative_book_set_01',['catalogue_hardcover_01_cover55','book_hardcover_01_cover37','catalogue_softcover_01_cover26'])
    z=.49
    for i,(n,t) in enumerate((('catalogue_hardcover_01_cover55',.022),('catalogue_softcover_01_cover26',.012))):
        o=bk[n].copy();link(o);o.rotation_euler=(0,math.pi/2,.5+i*.35);o.location=(1.83,7.2,z+t);z+=t+.002
import exterior
VESSEL=(1.40,2.82,.78);LAMP=(2.35,7.4,2.42)
# ev: interior exposure. ext: exposure of the view, a little under, as a photographer would balance it
LIGHT=dict(
 early=dict(sky=('belfast_sunset_puresky',1.25,math.radians(-104),.95,(.93,1,1.12)),sun=(15,12,13,(1,.68,.38),.7),hz=(.62,.60,.62),fill=[((-1,-3,3),(0,4,1.6),4,190,(.90,.95,1)),((2,9.3,2.6),(1.5,5,1),3,70,(1,.84,.7))],ev=.9,ext=.15),
 noon=dict(sky=('kloofendal_48d_partly_cloudy_puresky',.8,math.radians(150),1.1),sun=(112,24,9,(1,.84,.66),.7),hz=(.40,.56,.72),fill=[((-1,-3,3),(0,4,1.6),4,230,(.90,.95,1)),((2,9.3,2.6),(1.5,5,1),3,120,(.95,.97,1))],ev=.8,ext=.35),
 dusk=dict(sky=('belfast_sunset_puresky',.62,math.radians(-122),1.35,(1.05,.92,1.05)),sun=(24,5.5,5.2,(1,.36,.12),1.0),hz=(.34,.24,.27),fill=[((-1,-3,3),(0,4,1.6),4,72,(.80,.82,1)),((2,9.3,2.6),(1.5,5,1),3,30,(1,.62,.45))],lamp=26,ev=1.05,ext=.55),
 night=dict(sky=('qwantani_moonrise_puresky',.030,math.radians(-104),1.0,(.8,.95,1.15)),sun=(17,20,.55,(.60,.76,1),.6),hz=(.012,.020,.034),fill=[((-1,-3,3),(0,4,1.6),4,30,(.55,.72,1))],lamp=46,ev=1.0,ext=1.3))
def area(loc,look,size,power,color):
    a=D.lights.new('a','AREA');a.energy=power;a.color=color;a.size=size;a.shape='SQUARE';o=link(D.objects.new('a',a));o.location=loc;o.rotation_euler=(Vector(loc)-Vector(look)).to_track_quat('Z','Y').to_euler();o.visible_camera=False;o.visible_glossy=False
def light(k):
    L=LIGHT[k]
    if k=='noon':
        t=append('island_tree_02',['island_tree_02_LOD1'])['island_tree_02_LOD1'];o=inst(t,(8.6,.2,1.7),1.35,.6);o.visible_camera=False
   
    for a in L['fill']:area(*a)
    if L.get('lamp'):
        b=D.lights.new('bulb','POINT');b.energy=L['lamp'];b.color=(1,.66,.36);b.shadow_soft_size=.23;o=link(D.objects.new('bulb',b));o.location=LAMP;o.visible_camera=False;o.visible_glossy=False
    for m in D.materials:
        if m.name.startswith(('modern_ceiling_lamp_01_glass','modern_ceiling_globe')):
            p=next((x for x in m.node_tree.nodes if x.type=='BSDF_PRINCIPLED'),None)
            if p:p.inputs['Emission Color'].default_value=(1,.70,.42,1);p.inputs['Emission Strength'].default_value=L.get('lamp',0)*.055
    sky(*L['sky']);sun(*L['sun']);bpy.context.scene.view_settings.exposure=L['ev']
def shoot(out,w,h,crop=None,eye=(0,0,1.55),frame=(0,1.62,5.56)):
    s=bpy.context.scene;camera(eye,4.2,frame[0],frame[1],frame[2],w/h)
    if crop:s.render.use_border=s.render.use_crop_to_border=True;s.render.border_min_x,s.render.border_max_x,s.render.border_min_y,s.render.border_max_y=crop
    s.render.filepath=os.path.abspath(out);bpy.ops.render.render(write_still=True)
if __name__=='__main__':
    k,w,h,spp,out=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]),int(sys.argv[4]),sys.argv[5]
    reset();s=engine(w,h,spp);M=mats();room(M);furnish(M);exterior.build(LIGHT[k]['hz']);exterior.sea();light(k)
    shoot(out,w,h)
    if len(sys.argv)>6:s.render.resolution_x=w;shoot(out.replace('.png','_x.png'),w*3,h*3,(.55,.86,.26,.72))
