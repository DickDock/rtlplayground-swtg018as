"""Build html/oui.txt with python3 tools/build_oui.py oui.csv.
Source is IEEE MA-L https://standards-oui.ieee.org/oui/oui.csv
Only common vendors fit in one uint16_t-sized compressed web resource.
"""
import csv
import gzip
import re
import sys
from collections import defaultdict
from pathlib import Path

brands = {
    "Apple": "apple,", "华为": "huawei ", "小米": "xiaomi ", "中兴": "zte ",
    "TP-Link": "tp-link|tp link", "锐捷": "ruijie |fujian ruijie",
    "H3C": "(new )?h3c ", "群晖": "synology", "威联通": "qnap",
    "ASUS": "asustek", "Ubiquiti": "ubiquiti", "Intel": "intel corporate",
    "Dell": "dell ", "Lenovo": "lenovo", "Samsung": "samsung electronics",
    "Cisco": "cisco systems", "Raspberry Pi": "raspberry pi", "乐鑫": "espressif",
    "Realtek": "realtek ", "MikroTik": "mikrotik|routerboard",
    "VMware": "vmware", "Microsoft": "microsoft", "Google": "google ",
    "OPPO": "guangdong oppo|oppo ", "vivo": "vivo mobile", "NETGEAR": "netgear",
    "D-Link": "d-link", "海康威视": "hangzhou hikvision", "大华": "zhejiang dahua",
    "Amazon": "amazon technologies", "水星": "shenzhen mercury communication",
    "腾达": "shenzhen tenda", "Buffalo": "buffalo ", "Sony": "sony ",
}

def build(source):
    groups = defaultdict(set)
    with open(source, encoding='utf-8-sig', newline='') as data:
        for row in csv.DictReader(data):
            prefix = row['Assignment']
            if not re.fullmatch('[0-9A-F]{6}', prefix):
                continue
            for brand, pattern in brands.items():
                if re.match(pattern, row['Organization Name'].strip(), re.I):
                    groups[brand].add(prefix)
                    break
    text = ''.join(k + ' ' + ''.join(sorted(groups[k])) + '\n' for k in sorted(groups))
    if not groups or len(gzip.compress(text.encode())) > 60000:
        raise ValueError('check input and firmware size budget')
    Path('html/oui.txt').write_text(text, encoding='utf-8')
    print(len(groups), 'brands,', sum(map(len, groups.values())), 'prefixes')

if __name__ == '__main__':
    build(sys.argv[1])
