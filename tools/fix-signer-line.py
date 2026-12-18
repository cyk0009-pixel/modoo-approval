"""직접 만든 공문 양식(아래 결재자 줄이 '직위1 서명1    직위2 서명2 …' 처럼 한 줄인 양식)을
결재자 4칸(담당-팀장-사무국장-관장)으로 줄이고, 네 칸이 줄 폭을 4등분한 자리에서 시작하도록 탭으로 맞춘다.
'사회복지사'처럼 긴 직위도 잘리지 않는다. 로고·문구 등 나머지는 그대로 둔다.

  python tools/fix-signer-line.py 내양식.hwpx 내양식-4칸.hwpx

바꾼 파일은 [관리 > 공문 양식]에서 그 양식을 고르고 '파일 바꾸기'로 올린다.
(기본 양식은 이미 4칸이므로 이 도구가 필요 없다.)"""
import re, sys, zipfile
src, dst = sys.argv[1], sys.argv[2]
z = zipfile.ZipFile(src)
files = {i.filename: z.read(i.filename) for i in z.infolist()}
infos = z.infolist()
sec = files['Contents/section0.xml'].decode('utf-8')
hdr = files['Contents/header.xml'].decode('utf-8')

# 결재자 줄 문단
i = sec.find('name="직위1"')
ps = sec.rfind('<hp:p ', 0, i); pe = sec.find('</hp:p>', i) + 7
p = sec[ps:pe]
assert 'name="서명1"' in p and 'name="직위4"' in p, 'signer paragraph not found'
# 문단이 든 칸의 글자 폭
ce = sec.find('<hp:cellSz', pe)
cw = int(re.search(r'<hp:cellSz width="(\d+)"', sec[ce:]).group(1))
mg = re.search(r'<hp:cellMargin left="(\d+)" right="(\d+)"', sec[ce:])
inner = cw - int(mg.group(1)) - int(mg.group(2))

# 5번째 칸 지우기: '직위5' 누름틀 앞 공백부터 '서명5' 누름틀 끝까지
def cut_field(p, name):
    b = p.find(f'name="{name}"'); bs = p.rfind('<hp:ctrl>', 0, b)
    fid = re.search(r'<hp:fieldBegin id="(\d+)"', p[bs:]).group(1)
    ee = p.find(f'beginIDRef="{fid}"', b); ee = p.find('</hp:ctrl>', ee) + 10
    return p[:bs] + p[ee:]
for n in ['직위5', '서명5']:
    if f'name="{n}"' in p: p = cut_field(p, n)
# 칸 사이 공백 → 탭
p = re.sub(r'<hp:t>\s{2,}</hp:t>', '<hp:t><hp:tab width="0" leader="0" type="1"/></hp:t>', p)
p = re.sub(r'<hp:t>\s{2,}(?=</hp:t>|<)', '<hp:t><hp:tab width="0" leader="0" type="1"/>', p)
# 지운 5번째 칸 앞에 남은 탭·공백 정리
p = re.sub(r'(<hp:t><hp:tab [^>]*/></hp:t>)?(<hp:t>\s*</hp:t>)?</hp:run>(<hp:run charPrIDRef="\d+"></hp:run>)?(?=(<hp:linesegarray>.*?</hp:linesegarray>)?</hp:p>$)', '</hp:run>', p, flags=re.S)
# 탭 위치: 칸 폭을 4등분
tid = int(re.search(r'<hh:tabProperties itemCnt="(\d+)"', hdr).group(1))
# HWPX 의 탭 위치는 HWPUNIT 의 2배로 적는다 (한글·rhwp 공통)
items = ''.join(f'<hh:tabItem pos="{inner * k // 4 * 2}" type="LEFT" leader="NONE"/>' for k in (1, 2, 3))
hdr = re.sub(r'<hh:tabProperties itemCnt="\d+">', f'<hh:tabProperties itemCnt="{tid + 1}">', hdr)
hdr = hdr.replace('</hh:tabProperties>', f'<hh:tabPr id="{tid}" autoTabLeft="0" autoTabRight="0">{items}</hh:tabPr></hh:tabProperties>')
# 문단 모양 복사 + 탭 지정
pid = re.search(r'paraPrIDRef="(\d+)"', p).group(1)
pp = re.search(rf'<hh:paraPr id="{pid}".*?</hh:paraPr>', hdr, re.S).group(0)
nid = int(re.search(r'<hh:paraProperties itemCnt="(\d+)"', hdr).group(1))
npp = re.sub(r'id="\d+"', f'id="{nid}"', pp, 1)
npp = re.sub(r'tabPrIDRef="\d+"', f'tabPrIDRef="{tid}"', npp)
npp = npp.replace('horizontal="JUSTIFY"', 'horizontal="LEFT"')
hdr = re.sub(r'<hh:paraProperties itemCnt="\d+">', f'<hh:paraProperties itemCnt="{nid + 1}">', hdr)
hdr = hdr.replace('</hh:paraProperties>', npp + '</hh:paraProperties>')
p = re.sub(r'paraPrIDRef="\d+"', f'paraPrIDRef="{nid}"', p, 1)
sec = sec[:ps] + p + sec[pe:]
files['Contents/section0.xml'] = sec.encode('utf-8'); files['Contents/header.xml'] = hdr.encode('utf-8')
with zipfile.ZipFile(dst, 'w') as o:
    for inf in infos:
        o.writestr(inf, files[inf.filename], compress_type=zipfile.ZIP_STORED if inf.filename in ('mimetype', 'version.xml') else zipfile.ZIP_DEFLATED)
print('ok inner', inner)
