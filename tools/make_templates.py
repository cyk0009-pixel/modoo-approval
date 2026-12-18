"""기본 양식(HWPX) 생성기. 특정 기관 정보 없이 누름틀만 있는 표준 양식을 만든다.

  python tools/make_templates.py   → public/templates/
      main-external.hwpx  외부공문 (본 기관)      sub-external.hwpx  외부공문 (부설 기관)
      main-internal.hwpx  내부기안 (본 기관)      sub-internal.hwpx  내부기안 (부설 기관)
      leave.hwpx          휴가신청서              notice.hwpx        업무협조
      form.hwpx           별도서식 (일반)

기관명·발신명의·주소·전화 등은 문서를 쓸 때 프로그램이 [관리 > 기관 설정] 값으로 채운다.
양식의 값 칸은 모두 '누름틀'이다. 관리자가 한글에서 자기 기관 양식을 만들 때도 같은 이름의 누름틀을 넣으면 된다.

  공통     기관명 발신명의 문서번호 기안일자 시행일자 기안자 제목 본문 수신
           직위1~N 서명1~N(도장 그림 또는 이름) 일자1~N(결재일)
  공문     시행기관 우편번호 주소 홈페이지 전화번호 팩스 이메일 공개구분 직인(발신명의 끝)
  별도서식 서식명
  휴가     신청인 신청일 소속 직책 휴가종류 휴가기간 휴가일수 사유 비상연락처
  업무협조 수신 협조기한
"""
import os
import sys
import zipfile
from xml.sax.saxutils import escape

BASE = os.path.join(os.path.dirname(__file__), "hwpx-base")

# hwpx-base/Contents/header-kopub.xml 에 정의된 스타일 번호 (KoPubWorld돋움체)
CH_SMALL, CH_BODY, CH_HEAD, CH_TITLE = 24, 18, 6, 27       # 10pt / 12pt / 16pt 굵게 / 20pt 굵게
PA_CENTER, PA_BODY, PA_RIGHT, PA_TIGHT = 0, 15, 16, 6       # 가운데 / 양쪽160% / 오른쪽 / 양쪽100%
BF_SOLID, BF_NONE = 3, 1
TEXT_WIDTH = 48190                                          # A4 본문 폭 (HWPUNIT)
APPROVAL_COLUMNS = 4                                        # 결재란 칸 수 (기안자 포함): 담당 - 팀장 - 사무국장 - 관장

_ids = iter(range(1_600_000_000, 1_700_000_000))


def field(name, guide="", char=CH_BODY):
    fid, fieldid = next(_ids), next(_ids)
    inner = f"Direction:wstring:{len(guide)}:{guide} HelpState:wstring:0: "
    cmd = f"Clickhere:set:{len(inner)}:{inner} "
    return (
        f'<hp:run charPrIDRef="{char}"><hp:ctrl><hp:fieldBegin id="{fid}" type="CLICK_HERE" '
        f'name="{escape(name)}" editable="1" dirty="0" zorder="-1" fieldid="{fieldid}">'
        f'<hp:parameters cnt="3" name=""><hp:integerParam name="Prop">9</hp:integerParam>'
        f'<hp:stringParam name="Command" xml:space="preserve">{escape(cmd)}</hp:stringParam>'
        f'<hp:stringParam name="Direction">{escape(guide)}</hp:stringParam></hp:parameters>'
        f'</hp:fieldBegin></hp:ctrl></hp:run>'
        f'<hp:run charPrIDRef="{char}"><hp:ctrl><hp:fieldEnd beginIDRef="{fid}" fieldid="{fieldid}"/>'
        f'</hp:ctrl><hp:t/></hp:run>'
    )


def text(t, char=CH_BODY):
    return f'<hp:run charPrIDRef="{char}"><hp:t>{escape(t)}</hp:t></hp:run>'


def para(runs="", pa=PA_BODY, char=CH_BODY):
    return (f'<hp:p id="2147483648" paraPrIDRef="{pa}" styleIDRef="0" pageBreak="0" '
            f'columnBreak="0" merged="0">{runs or text("", char)}</hp:p>')


def cell(col, row, w, h, runs, pa=PA_CENTER, colspan=1, rowspan=1, bf=BF_SOLID):
    paras = runs if isinstance(runs, list) else [runs]
    return (
        f'<hp:tc name="" header="0" hasMargin="0" protect="0" editable="0" dirty="0" borderFillIDRef="{bf}">'
        f'<hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="CENTER" '
        f'linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">'
        f'{"".join(para(r, pa) for r in paras)}</hp:subList>'
        f'<hp:cellAddr colAddr="{col}" rowAddr="{row}"/><hp:cellSpan colSpan="{colspan}" rowSpan="{rowspan}"/>'
        f'<hp:cellSz width="{w}" height="{h}"/><hp:cellMargin left="141" right="141" top="141" bottom="141"/></hp:tc>'
    )


def table(rows, col_widths, row_heights, align="LEFT", bf=BF_SOLID):
    w, h = sum(col_widths), sum(row_heights)
    trs = "".join(f"<hp:tr>{''.join(r)}</hp:tr>" for r in rows)
    tbl = (
        f'<hp:tbl id="{next(_ids)}" zOrder="0" numberingType="TABLE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" '
        f'lock="0" dropcapstyle="None" pageBreak="CELL" repeatHeader="0" rowCnt="{len(rows)}" '
        f'colCnt="{len(col_widths)}" cellSpacing="0" borderFillIDRef="{bf}" noAdjust="0">'
        f'<hp:sz width="{w}" widthRelTo="ABSOLUTE" height="{h}" heightRelTo="ABSOLUTE" protect="0"/>'
        f'<hp:pos treatAsChar="0" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" '
        f'vertRelTo="PARA" horzRelTo="COLUMN" vertAlign="TOP" horzAlign="{align}" vertOffset="0" horzOffset="0"/>'
        f'<hp:outMargin left="0" right="0" top="0" bottom="283"/>'
        f'<hp:inMargin left="141" right="141" top="141" bottom="141"/>{trs}</hp:tbl>'
    )
    return para(f'<hp:run charPrIDRef="{CH_BODY}">{tbl}<hp:t/></hp:run>', PA_TIGHT)


def approval_box():
    """결재란: [결재] + N칸 (직위 / 서명 / 일자)"""
    lw, sw = 2200, 7400                                     # 칸 폭 약 26mm: '사회복지사'(5자)도 한 줄에 들어간다
    rows = [
        [cell(0, 0, lw, 6600, text("결재", CH_SMALL), rowspan=2)]
        + [cell(i + 1, 0, sw, 1800, field(f"직위{i+1}", "", CH_SMALL)) for i in range(APPROVAL_COLUMNS)],
        [cell(i + 1, 1, sw, 4800, [field(f"서명{i+1}", "", CH_BODY), field(f"일자{i+1}", "", CH_SMALL)])
         for i in range(APPROVAL_COLUMNS)],
    ]
    return table(rows, [lw] + [sw] * APPROVAL_COLUMNS, [1800, 4800], align="RIGHT")


def info_table(rows_spec):
    """[(라벨, 필드, 안내, 라벨, 필드, 안내) 또는 (라벨, 필드, 안내)] → 4열 표"""
    a, b = 7000, (TEXT_WIDTH - 14000) // 2
    rows, heights = [], []
    for r, spec in enumerate(rows_spec):
        h = 2400 if spec[1] in ("제목",) else 2000
        heights.append(h)
        if len(spec) == 6:
            rows.append([cell(0, r, a, h, text(spec[0], CH_SMALL)), cell(1, r, b, h, field(spec[1], spec[2], CH_SMALL), PA_TIGHT),
                         cell(2, r, a, h, text(spec[3], CH_SMALL)), cell(3, r, b, h, field(spec[4], spec[5], CH_SMALL), PA_TIGHT)])
        else:
            char = CH_BODY if spec[1] == "제목" else CH_SMALL
            rows.append([cell(0, r, a, h, text(spec[0], CH_SMALL)),
                         cell(1, r, a + 2 * b, h, field(spec[1], spec[2], char), PA_TIGHT, colspan=3)])
    return table(rows, [a, b, a, b], heights)


def first_para(secpr, runs):
    return (f'<hp:p id="0" paraPrIDRef="{PA_CENTER}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">'
            f'<hp:run charPrIDRef="{CH_TITLE}">{secpr}</hp:run>{runs}</hp:p>')


def body_form(secpr):
    """일반 별도서식: 서식 제목, 결재란, 기본 정보, 본문 (번호는 서식2026-001)"""
    info = [("문서번호", "문서번호", "결재 완료 시 자동 부여", "기안일자", "기안일자", ""),
            ("기안자", "기안자", "", "시행일자", "시행일자", ""),
            ("제목", "제목", "제목")]
    return [
        first_para(secpr, field("서식명", "서식 이름 (예: 지출결의서)", CH_TITLE)),
        para("", PA_CENTER),
        approval_box(),
        info_table(info),
        para(""),
        para(field("본문", "내용을 입력하거나, 한글 문서에서 복사해 붙여넣으세요", CH_BODY)),
        para(""), para(""),
        para(field("기관명", "기관명", CH_HEAD), PA_CENTER),
    ]


def gongmun(secpr, external):
    """행정 공문 모양: 기관명 / 수신·(경유)·제목 / 본문 / 발신명의(직인) / 아래 결재자·시행·주소 줄"""
    W = TEXT_WIDTH
    head = [("수신", "수신", "수신기관 (예: ○○시장)" if external else "내부결재")]
    if external:
        head.append(("(경유)", "경유", ""))
    head.append(("제목", "제목", "제목"))
    a = 5200
    head_rows = [[cell(0, r, a, 1700, text(l, CH_BODY), PA_TIGHT, bf=BF_NONE),
                  cell(1, r, W - a, 1700, field(f, g, CH_BODY), PA_TIGHT, bf=BF_NONE)] for r, (l, f, g) in enumerate(head)]
    # 발신명의 + 직인 자리 (직인은 결재가 끝날 때 그림으로 찍는다)
    sender = table([[cell(0, 0, W, 3000, field("발신명의", "발신명의", CH_TITLE) + field("직인", "", CH_TITLE), PA_CENTER, bf=BF_NONE)]],
                   [W], [3000], align="CENTER", bf=BF_NONE)
    # 아래 결재자 줄: 폭을 똑같이 나눈 칸마다 '직위 이름' (결재하면 이름과 작은 도장이 들어간다)
    n = APPROVAL_COLUMNS
    cw = [W // n] * (n - 1) + [W - W // n * (n - 1)]
    signers = [cell(i, 0, cw[i], 1500, field(f"직위{i+1}", "", CH_SMALL) + text(" ", CH_SMALL) + field(f"서명{i+1}", "", CH_SMALL),
                    PA_TIGHT, bf=BF_NONE) for i in range(n)]
    foot_rows = [
        signers,
        [cell(0, 1, W, 1300, text("협조자 ", CH_SMALL) + field("협조1", "", CH_SMALL), PA_TIGHT, colspan=n, bf=BF_NONE)],
        [cell(0, 2, W, 1300, text("시행 ", CH_SMALL) + field("시행기관", "", CH_SMALL) + text(" ", CH_SMALL) + field("문서번호", "", CH_SMALL)
              + field("시행일자", "", CH_SMALL) + text("    접수 ", CH_SMALL), PA_TIGHT, colspan=n, bf=BF_NONE)],
        [cell(0, 3, W, 1300, text("우 ", CH_SMALL) + field("우편번호", "", CH_SMALL) + text(" ", CH_SMALL) + field("주소", "", CH_SMALL)
              + text("  / ", CH_SMALL) + field("홈페이지", "", CH_SMALL), PA_TIGHT, colspan=n, bf=BF_NONE)],
        [cell(0, 4, W, 1300, text("전화 ", CH_SMALL) + field("전화번호", "", CH_SMALL) + text("  전송 ", CH_SMALL) + field("팩스", "", CH_SMALL)
              + text("  / ", CH_SMALL) + field("이메일", "", CH_SMALL) + text("  / ", CH_SMALL) + field("공개구분", "", CH_SMALL), PA_TIGHT, colspan=n, bf=BF_NONE)],
    ]
    return [
        first_para(secpr, field("기관명", "기관명", CH_TITLE)),
        para("", PA_CENTER),
        table(head_rows, [a, W - a], [1700] * len(head_rows), bf=BF_NONE),
        para(""),
        para(field("본문", "본문을 입력하거나, PC의 한글 문서에서 복사해 붙여넣으세요", CH_BODY)),
        para(text("끝.", CH_BODY)),
        para(""), para(""),
        sender,
        para(""),
        table(foot_rows, cw, [1500, 1300, 1300, 1300, 1300], bf=BF_NONE),
    ]


def body_notice(secpr):
    """업무협조: 부서·직원 사이 협조 요청 (결재 후 상대에게 공람)"""
    info = [("문서번호", "문서번호", "결재 완료 시 자동 부여", "기안일자", "기안일자", ""),
            ("기안자", "기안자", "", "협조기한", "협조기한", "예: 2027. 1. 10.까지"),
            ("수신", "수신", "협조받을 부서·담당자"),
            ("제목", "제목", "제목")]
    return [
        first_para(secpr, text("업 무 협 조", CH_TITLE)),
        para("", PA_CENTER),
        approval_box(),
        info_table(info),
        para(""),
        para(field("본문", "협조 요청 내용 (배경·요청 사항·기한·담당자)", CH_BODY)),
        para(""), para(""),
        para(field("기관명", "기관명", CH_HEAD), PA_CENTER),
    ]


def body_leave(secpr):
    a, b = 7000, TEXT_WIDTH - 7000
    spec = [("성명", "신청인"), ("소속", "소속"), ("직위", "직책"), ("휴가 종류", "휴가종류", "연차 / 반차 / 병가 / 경조사 등"),
            ("기간", "휴가기간", "2027. 1. 2.(월) ~ 2027. 1. 3.(화)"), ("일수", "휴가일수", "2일"),
            ("사유", "사유", "사유"), ("비상연락처", "비상연락처", "010-0000-0000")]
    rows = [[cell(0, r, a, 2600, text(s[0], CH_BODY)), cell(1, r, b, 2600, field(s[1], s[2] if len(s) > 2 else "", CH_BODY), PA_TIGHT)]
            for r, s in enumerate(spec)]
    return [
        first_para(secpr, text("휴 가 신 청 서", CH_TITLE)),
        para("", PA_CENTER),
        approval_box(),
        info_table([("문서번호", "문서번호", "결재 완료 시 자동 부여", "신청일자", "기안일자", ""), ("제목", "제목", "제목")]),
        para(""),
        table(rows, [a, b], [2600] * len(spec)),
        para(""),
        para(text("위와 같이 휴가를 신청합니다.", CH_BODY), PA_CENTER),
        para(""),
        para(field("신청일", "", CH_BODY), PA_CENTER),
        para(text("신청인  ", CH_BODY) + field("기안자", "", CH_BODY) + text("  (인)", CH_BODY), PA_RIGHT),
        para(""),
        para(field("기관명", "기관명", CH_HEAD) + text(" 귀하", CH_HEAD), PA_CENTER),
    ]


def build_section(kind):
    sechead = open(os.path.join(BASE, "sechead.xml"), encoding="utf-8").read()
    secpr = open(os.path.join(BASE, "secpr.xml"), encoding="utf-8").read()
    body = {"form": lambda: body_form(secpr), "leave": lambda: body_leave(secpr), "notice": lambda: body_notice(secpr),
            "external": lambda: gongmun(secpr, True), "internal": lambda: gongmun(secpr, False)}[kind]()
    return sechead + "".join(body) + "</hs:sec>"


def content_hpf(title):
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>'
        '<opf:package xmlns:opf="http://www.idpf.org/2007/opf/" xmlns:dc="http://purl.org/dc/elements/1.1/" '
        f'version="" unique-identifier="" id=""><opf:metadata><opf:title>{escape(title)}</opf:title>'
        '<opf:language>ko</opf:language></opf:metadata><opf:manifest>'
        '<opf:item id="header" href="Contents/header.xml" media-type="application/xml"/>'
        '<opf:item id="section0" href="Contents/section0.xml" media-type="application/xml"/>'
        '<opf:item id="settings" href="settings.xml" media-type="application/xml"/>'
        '</opf:manifest><opf:spine><opf:itemref idref="header"/><opf:itemref idref="section0" linear="yes"/>'
        '</opf:spine></opf:package>'
    )


def write(kind, title, out):
    read = lambda p: open(os.path.join(BASE, p), "rb").read()
    container = read("META-INF/container.xml").decode("utf-8").replace(
        '<ocf:rootfile full-path="Preview/PrvText.txt" media-type="text/plain"/>', "")
    with zipfile.ZipFile(out, "w") as z:
        z.writestr(zipfile.ZipInfo("mimetype"), read("mimetype"), compress_type=zipfile.ZIP_STORED)
        z.writestr("version.xml", read("version.xml"), compress_type=zipfile.ZIP_STORED)
        for name, data in [
            ("Contents/header.xml", read("Contents/header-kopub.xml")),
            ("Contents/section0.xml", build_section(kind).encode("utf-8")),
            ("settings.xml", read("settings.xml")),
            ("META-INF/container.rdf", read("META-INF/container.rdf")),
            ("Contents/content.hpf", content_hpf(title).encode("utf-8")),
            ("META-INF/container.xml", container.encode("utf-8")),
            ("META-INF/manifest.xml", read("META-INF/manifest.xml")),
        ]:
            z.writestr(name, data, compress_type=zipfile.ZIP_DEFLATED)
    print("written", out)


if __name__ == "__main__":
    out_dir = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "public", "templates")
    os.makedirs(out_dir, exist_ok=True)
    for kind, title, name in [("external", "외부공문", "main-external"), ("internal", "내부기안", "main-internal"),
                              ("external", "외부공문", "sub-external"), ("internal", "내부기안", "sub-internal"),
                              ("leave", "휴가신청서", "leave"), ("notice", "업무협조", "notice"), ("form", "별도서식", "form")]:
        write(kind, title, os.path.join(out_dir, f"{name}.hwpx"))
