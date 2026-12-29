# view transform for baked linear pixels, the same AgX look the renders use
import bpy,numpy as np,os
def tone(a,ev,path,alpha=False):
    s=bpy.context.scene;s.view_settings.view_transform='AgX';s.view_settings.look='AgX - Medium High Contrast';s.view_settings.exposure=ev;s.render.image_settings.file_format='PNG';s.render.image_settings.color_mode='RGBA' if alpha else 'RGB';s.render.image_settings.color_depth='16' if not alpha else '16'
    h,w=a.shape[:2];im=bpy.data.images.new('t',w,h,alpha=True,float_buffer=True);b=a.astype('f4')[::-1].copy()
    if not alpha:b[...,3]=1
    im.pixels.foreach_set(b.reshape(-1));im.save_render(os.path.abspath(path),scene=s);bpy.data.images.remove(im)
