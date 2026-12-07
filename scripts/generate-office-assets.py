"""Original Tkila Dots pixel assets; stdlib only. MIT, same license as repository."""
import struct, zlib, pathlib, math
OUT=pathlib.Path('public/virtual-office'); OUT.mkdir(parents=True,exist_ok=True)
def png(name,w,h,p):
 def chunk(t,d): return struct.pack('!I',len(d))+t+d+struct.pack('!I',zlib.crc32(t+d)&0xffffffff)
 raw=b''.join(b'\0'+bytes(p[y*w*4:(y+1)*w*4]) for y in range(h))
 (OUT/name).write_bytes(b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('!2I5B',w,h,8,6,0,0,0))+chunk(b'IDAT',zlib.compress(raw))+chunk(b'IEND',b''))
class Canvas:
 def __init__(self,w,h): self.w=w;self.h=h;self.p=[0]*(w*h*4)
 def rect(self,x,y,w,h,c):
  c=tuple(bytes.fromhex(c))+ (255,)
  for j in range(max(0,y),min(self.h,y+h)):
   for i in range(max(0,x),min(self.w,x+w)): self.p[(j*self.w+i)*4:(j*self.w+i)*4+4]=c
 def poly(self,pts,c):
  for y in range(self.h):
   for x in range(self.w):
    inside=False
    for i,(a,b) in enumerate(pts):
     d,e=pts[i-1]
     if (b>y)!=(e>y) and x<(d-a)*(y-b)/(e-b)+a: inside=not inside
    if inside:self.rect(x,y,1,1,c)
names=['yevra','lobo','tesla','albert','curie','edison']
for n,name in enumerate(names):
 c=Canvas(32*10,48*4)
 for direction in range(4):
  for f in range(10):
   x=f*32;y=direction*48; bob=1 if f in [2,4,8] else 0; seated=f in [5,6,7]; y+=bob+(3 if seated else 0)
   skin='a87960' if n==0 else '303846' if n==1 else 'e8bd96'
   hair=['302b30','151b26','292632','e3e4e4','312833','a9aeb4'][n];coat=['252735','1c2232','363344','85756d','e3ece9','4b4653'][n]
   c.rect(x+9,y+35,6,7,'171c2a');c.rect(x+18,y+35-(f%2 if f<5 else 0),6,7,'171c2a')
   c.rect(x+8,y+24,17,13,'151c29');c.rect(x+10,y+25,13,11,coat);c.rect(x+15,y+25,2,9,'a7adb8')
   c.rect(x+5,y+7,23,19,'161b29');c.rect(x+7,y+9,19,15,skin)
   c.rect(x+7,y+6,19,5,hair)
   if n==1:
    c.poly([(x+5,y+12),(x+6,y+1),(x+13,y+7)],hair);c.poly([(x+20,y+7),(x+26,y+1),(x+28,y+13)],hair)
   if n==3:
    for dx,dy in [(3,8),(0,13),(23,8),(25,14),(10,1)]:c.rect(x+dx,y+dy,7,6,hair)
   if n==4:c.rect(x+23,y+9,7,9,hair)
   if direction!=2:
    c.rect(x+11,y+15,2,2,'69baff' if n==1 else '76543d');c.rect(x+21,y+15,2,2,'69baff' if n==1 else '76543d')
    if n in [0,2,3,5]:c.rect(x+12,y+20,10,3,hair)
   else:c.rect(x+7,y+10,19,12,hair)
   c.rect(x+5,y+27,4,8,skin);c.rect(x+24,y+26-(2 if f in [7,8] else 0),4,8,skin)
 png(name+'.png',c.w,c.h,c.p)
# Isometric tile and richly layered furniture, painted on an integer pixel grid.
for name in ['tile','desk','plant','board','shelf','lab','sofa','chair']:
 c=Canvas(64,80)
 if name=='tile':
  c.poly([(0,16),(32,0),(64,16),(32,32)],'777b91');c.poly([(2,16),(32,2),(62,16),(32,30)],'b7b5c3');c.poly([(5,16),(32,4),(58,16),(32,27)],'c9c7d0');c.rect(31,5,1,22,'b3b1bf')
 elif name in ['desk','lab']:
  c.rect(12,48,4,23,'443c4f');c.rect(49,44,4,23,'443c4f');c.poly([(3,40),(30,26),(62,42),(34,58)],'4e3d50');c.poly([(3,36),(30,22),(62,38),(34,54)],'b48368' if name=='desk' else 'b7d5db');c.poly([(6,36),(30,25),(58,38),(34,50)],'dbac86' if name=='desk' else 'deeff0');c.rect(25,12,24,22,'242b42');c.rect(27,14,20,16,'68b9c3');c.rect(30,17,12,2,'baf2de');c.rect(32,34,6,5,'49455e');c.rect(19,41,18,3,'e1d9d4');c.rect(44,34,5,8,'f5dbc5')
 elif name=='chair':
  c.rect(23,30,21,23,'343346');c.rect(25,32,17,19,'82718c');c.poly([(18,54),(32,47),(48,55),(33,64)],'62536f');c.rect(31,61,3,11,'373444');c.rect(23,71,22,3,'373444')
 elif name=='plant':
  c.poly([(20,51),(43,51),(40,70),(24,70)],'b07865');c.rect(18,48,27,5,'e1a27e');c.rect(30,17,3,34,'547866')
  for x,y in [(18,29),(30,21),(12,15),(33,8),(21,4)]:c.poly([(x,y+7),(x+3,y),(x+16,y+3),(x+12,y+13)],'4d937d');c.rect(x+5,y+5,7,2,'7abd8c')
 elif name=='board':
  c.rect(10,9,46,37,'6c5367');c.rect(13,12,40,31,'e3e8df');c.rect(16,17,20,2,'719c9d');c.rect(16,23,31,2,'8792a9');c.rect(22,29,16,2,'bc8f99');c.rect(16,46,3,24,'51455a');c.rect(48,46,3,24,'51455a')
 elif name=='shelf':
  c.rect(8,7,46,63,'54445b')
  for y in [12,31,50]:
   c.rect(12,y,38,15,'2e3045')
   for x in range(14,48,6):c.rect(x,y+2,4,13,['a87883','719c9d','c6ab80'][x%3])
 else:
  c.rect(7,30,49,29,'605377');c.rect(12,24,38,25,'a392b5');c.rect(6,43,51,15,'8c7c9e');c.rect(10,58,4,9,'393447');c.rect(49,58,4,9,'393447')
 png(name+'.png',c.w,c.h,c.p)
# Render preview PNGs from the exact furniture distribution used by world.ts.
def load(name):
 data=(OUT/(name+'.png')).read_bytes();w,h=struct.unpack('!II',data[16:24]);pos=8;raw=b''
 while pos<len(data):
  size=struct.unpack('!I',data[pos:pos+4])[0];kind=data[pos+4:pos+8]
  if kind==b'IDAT':raw+=data[pos+8:pos+8+size]
  pos+=12+size
 raw=zlib.decompress(raw);return w,h,b''.join(raw[y*(w*4+1)+1:(y+1)*(w*4+1)] for y in range(h))
def stamp(dst,name,x,y):
 w,h,p=load(name)
 for j in range(h):
  for i in range(w):
   a=(j*w+i)*4;dx=x+i;dy=y+j
   if p[a+3] and 0<=dx<dst.w and 0<=dy<dst.h:dst.p[(dy*dst.w+dx)*4:(dy*dst.w+dx)*4+4]=p[a:a+4]
(OUT/'previews').mkdir(exist_ok=True)
for k,name in enumerate(['classic','cyber','science','engineering','executive','creative']):
 c=Canvas(800,460)
 for y in range(12):
  for x in range(12):stamp(c,'tile',368+(x-y)*32,24+(x+y)*16)
 items=[]
 for i in range(6):
  x=2+(i%3)*3;y=3+(i//3)*4;x=10-x if k%2 else x;y+=1 if k==4 else 0;items.append((x,y,'lab' if k in [2,3] else 'desk'))
 items += [(1,1,'plant'),(10,1,'plant'),(4+k%3,0,'board'),(8,0,'shelf'),(1 if k%2 else 10,10,'sofa'),(2 if k%2 else 9,10,'lab' if k>1 else 'plant')]
 for x,y,kind in sorted(items,key=lambda v:v[0]+v[1]):stamp(c,kind,368+(x-y)*32,24+(x+y)*16+16-80)
 png('previews/'+name+'.png',c.w,c.h,c.p)
