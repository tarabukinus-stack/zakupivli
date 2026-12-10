import json
import re
import shutil
import tempfile
import urllib.request
import zipfile
from datetime import timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from xml.etree import ElementTree as ET

REGISTER = ("https://data.gov.ua/dataset/03cc1239-3988-4451-aa0d-aadb77448714"
            "/resource/d40cc921-39bb-44fd-be06-dc02589f45c6/download/uo.zip")
DATA = Path("data")


def procurement_codes():
    manifest = json.loads((DATA / "tenders.json").read_text(encoding="utf-8"))
    records = manifest.get("records", [])
    codes = {"39625877"}
    for file in manifest.get("months", []):
        if not re.fullmatch(r"\d{4}-\d{2}", file):
            continue
        part = DATA / "months" / (file + ".json")
        records.extend(json.loads(part.read_text(encoding="utf-8")).get("records", []))
    for row in records:
        values = [row.get("buyerEdrpou", ""), *(w.get("edrpou", "") for w in row.get("winnerDetails", []))]
        codes.update(code for code in values if code and re.fullmatch(r"\d{8}", code) and len(set(code)) > 1)
    return codes


def normalize(value):
    return " ".join((value or "").split())


def public_names(node):
    return list(dict.fromkeys(name for item in node.findall("FOUNDERS/FOUNDER")
                              if (name := normalize(item.findtext("NAME") or item.text).split(";")[0].strip())))


def directors(node):
    names = []
    for item in node.findall("SIGNERS/SIGNER"):
        value = normalize(item.text)
        match = re.match(r"(.+?)\s+[–—-]\s+(?:керівник|директор)(?:\b|$)", value, re.IGNORECASE)
        if match:
            names.append(match.group(1))
    return list(dict.fromkeys(names))


def load_register(zip_path, wanted):
    companies = {}
    with zipfile.ZipFile(zip_path) as archive:
        member = next((name for name in archive.namelist() if name.lower().endswith(".xml")), None)
        if member is None:
            raise ValueError("Архів ЄДР не містить XML")
        with archive.open(member) as source:
            context = ET.iterparse(source, events=("start", "end"))
            _, root = next(context)
            for event, node in context:
                if event != "end" or node.tag != "SUBJECT" or node is root:
                    continue
                code = normalize(node.findtext("EDRPOU"))
                if code in wanted:
                    companies[code] = {
                        "name": normalize(node.findtext("NAME")),
                        "directors": directors(node),
                        "founders": public_names(node),
                    }
                root.remove(node)
                node.clear()
                if len(companies) == len(wanted):
                    break
    return companies


def main():
    wanted = procurement_codes()
    with tempfile.TemporaryDirectory() as temp:
        filename = Path(temp) / "uo.zip"
        request = urllib.request.Request(REGISTER, headers={"User-Agent": "Zakupivli public procurement monitor"})
        with urllib.request.urlopen(request, timeout=90) as response, filename.open("wb") as dst:
            modified = response.headers.get("Last-Modified")
            shutil.copyfileobj(response, dst, length=1024 * 1024)
        companies = load_register(filename, wanted)
    if not companies or "39625877" not in companies:
        raise ValueError("Не вдалося звірити дані тестового підприємства в ЄДР")
    version = parsedate_to_datetime(modified).astimezone(timezone.utc).isoformat() if modified else None
    output = {"sourceDate": version, "companies": companies}
    (DATA / "companies.json").write_text(json.dumps(output, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")
    print(f"ЄДР: знайдено {len(companies)} з {len(wanted)} кодів; керівники: "
          f"{sum(bool(c['directors']) for c in companies.values())}; засновники: "
          f"{sum(bool(c['founders']) for c in companies.values())}")


if __name__ == "__main__":
    main()
