"""Generate deterministic, synthetic two-page PDF fixtures and a CMOE-ready roster."""
import csv
import json
import random
import sys
from collections import Counter
from pathlib import Path

from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas


def main():
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=False)
    pdf_dir = out / "가상 PDF"
    pdf_dir.mkdir()
    pdfmetrics.registerFont(TTFont("TestKorean", sys.argv[2]))
    rng = random.Random(20261230)
    common_titles = ["경영기획팀", "운영지원팀", "회계관리팀"]
    tails = ["_2026_이후 신년 맞이 검사", "_2026_마지막 점검", "_2026_회계정리"]
    names = []
    for index, name in enumerate(["김도윤", "이서현", "박지원", "최민재", "정윤서", "강현우", "조예진", "윤지후"]):
        names.extend((name, title, True) for title in common_titles[:3 if index < 2 else 2])
    singles = [last + first + second for last in "고권남노문백서신안오유임장전한홍황" for first in "가나리세아채하" for second in "람온솔빛별"]
    names.extend((name, rng.choice(common_titles), False) for name in rng.sample(singles, 282))
    rng.shuffle(names)
    roster = []
    with (out / "명단.csv").open("w", newline="", encoding="utf-8-sig") as handle:
        writer = csv.writer(handle)
        writer.writerow(["이름", "직책", "매칭 이름", "이메일"])
        for number, (name, title, homonym) in enumerate(names, 1):
            identity = f"{name}({title})" if homonym else name
            address = f"qa-{number:03}@cmoe-test.invalid"
            writer.writerow([name, title, identity, address])
            selected = rng.sample(tails, rng.randrange(1, 4))
            entry = dict(name=name, title=title, identity=identity, email=address, files=[])
            for tail in selected:
                filename = identity + tail + ".pdf"
                doc = canvas.Canvas(str(pdf_dir / filename), pagesize=(595, 842), pageCompression=1, invariant=1)
                doc.setFont("TestKorean", 22)
                doc.drawString(55, 751, "CMOE 발송 시험용 가상 문서")
                doc.setFont("TestKorean", 13)
                doc.drawString(55, 709, tail.removeprefix("_2026_") + " / 2026")
                doc.drawString(55, 678, "가상 데이터 / 대상자 식별 정보는 2쪽에만 있습니다.")
                doc.drawString(55, 55, "1 / 2")
                doc.showPage()
                doc.setFont("TestKorean", 20)
                doc.drawString(55, 751, "대상자 확인")
                doc.setFont("TestKorean", 15)
                doc.drawString(55, 698, "성명: " + identity)
                doc.drawString(55, 666, "직책: " + title)
                doc.drawString(55, 55, "2 / 2")
                doc.save()
                entry["files"].append(filename)
            roster.append(entry)
    sizes = Counter(len(row["files"]) for row in roster)
    metadata = dict(tails=tails, roster=roster, total_files=sum(len(row["files"]) for row in roster), per_recipient=sizes)
    (out / "fixture.json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"recipients": len(roster), "files": metadata["total_files"], "per_recipient": sizes, "bytes": sum(f.stat().st_size for f in pdf_dir.glob("*.pdf"))}))


if __name__ == "__main__":
    main()
