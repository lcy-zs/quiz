#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把 航天题目.xlsx 转成按展区拆分的小题库 js/questions.js

用法：
    python3 scripts/build_bank.py            # 读取 source/航天题目.xlsx
    python3 scripts/build_bank.py 某个文件.xlsx

改题 / 加题：改 xlsx（保持同样表头），再跑一次本脚本，然后 git push 即可。
"""
import sys
import json
import pathlib
import collections

import openpyxl

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC_DEFAULT = ROOT / "source" / "航天题目.xlsx"
OUT = ROOT / "js" / "questions.js"

# 每次抽题总数 & 每题分值（10 题 × 10 分 = 满分 100）
TEST_SIZE = 10
PER_SCORE = 10

# 每个展区必抽几题；剩下的名额（TEST_SIZE - 各展区配额之和）从全库随机抽。
QUOTA = {
    "序厅与航天史": 1,
    "运载火箭与发射": 1,
    "卫星小帮手": 1,
    "载人航天与空间站": 1,
    "嫦娥探月": 1,
    "深空探测": 1,
    "航天精神与未来": 1,
}

COL = {
    "id": "题目编号",
    "zone": "展区",
    "topic": "知识点",
    "type": "题型",
    "diff": "难度",
    "stage": "适用学段",
    "q": "题干",
    "opts": ["选项A", "选项B", "选项C", "选项D"],
    "ans": "正确答案",
    "ansText": "正确答案内容",
    "exp": "答案解析",
    "point": "答案落点（展项）",
}
LETTER = {"A": 0, "B": 1, "C": 2, "D": 3}


def cell(v):
    return "" if v is None else str(v).strip()


def parse(path):
    wb = openpyxl.load_workbook(path, data_only=True)
    ws = wb.active
    rows = list(ws.iter_rows(values_only=True))
    header = [cell(h) for h in rows[0]]
    idx = {name: i for i, name in enumerate(header)}

    bank = collections.OrderedDict()
    errors = []

    for r in rows[1:]:
        if not r or not cell(r[0]):
            continue
        g = lambda key: cell(r[idx[COL[key]]]) if COL[key] in idx else ""
        opts = [cell(r[idx[c]]) if c in idx else "" for c in COL["opts"]]
        # 去掉选项里的空位（判断题只有 A/B 两项）
        while opts and opts[-1] == "":
            opts.pop()
        ans_letter = g("ans").upper()
        if ans_letter not in LETTER or LETTER[ans_letter] >= len(opts):
            errors.append(f"{g('id')} 正确答案异常: {ans_letter!r} / 选项 {len(opts)} 个")
            continue

        item = {
            "id": g("id"),
            "type": g("type"),
            "diff": g("diff"),
            "stage": g("stage"),
            "topic": g("topic"),
            "q": g("q"),
            "opts": opts,
            "ans": LETTER[ans_letter],
            "exp": g("exp"),
            "point": g("point"),
        }
        if not item["q"] or len(opts) < 2:
            errors.append(f"{item['id']} 题干或选项缺失")
            continue
        bank.setdefault(g("zone") or "未分类", []).append(item)

    if errors:
        raise SystemExit("数据有问题，未生成：\n" + "\n".join(errors))
    return bank


def main():
    src = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else SRC_DEFAULT
    bank = parse(src)

    zones = list(bank.keys())
    counts = {z: len(v) for z, v in bank.items()}

    # 配额校验
    missing = [z for z in zones if z not in QUOTA]
    if missing:
        raise SystemExit(f"QUOTA 缺少这些展区的配额: {missing}")
    extra = [z for z in QUOTA if z not in bank]
    if extra:
        raise SystemExit(f"QUOTA 里有题库不存在的展区: {extra}")
    total_q = sum(QUOTA[z] for z in zones)
    if total_q > TEST_SIZE:
        raise SystemExit(f"各展区配额合计 {total_q} > 抽题总数 {TEST_SIZE}")
    for z in zones:
        if QUOTA[z] > counts[z]:
            raise SystemExit(f"{z} 只有 {counts[z]} 题，却要抽 {QUOTA[z]} 题")
    extra_q = TEST_SIZE - total_q
    if sum(counts.values()) < TEST_SIZE:
        raise SystemExit(f"题库共 {sum(counts.values())} 题，不够抽 {TEST_SIZE} 题")

    payload = {
        "meta": {
            "title": "航天科普答题",
            "testSize": TEST_SIZE,
            "perScore": PER_SCORE,
            "extra": extra_q,
            "source": src.name,
            "zones": [{"name": z, "count": counts[z], "quota": QUOTA[z]} for z in zones],
        },
        "bank": bank,
    }

    js = "// 自动生成，请勿手改；改题请编辑 source/航天题目.xlsx 后重跑 scripts/build_bank.py\n"
    js += "window.QUIZ_DATA = " + json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + ";\n"
    OUT.write_text(js, encoding="utf-8")

    print(f"已写入 {OUT}（{len(js.encode('utf-8'))/1024:.0f} KB）")
    print(f"总题数 {sum(counts.values())}，展区 {len(zones)} 个，每次抽 {TEST_SIZE} 题，每题 {PER_SCORE} 分")
    for z in zones:
        print(f"  {z:<10} 题库 {counts[z]:>3} 题  必抽 {QUOTA[z]} 题")
    print(f"  全库随机补抽   {extra_q} 题")
    diff = collections.Counter(q["diff"] for v in bank.values() for q in v)
    print("难度分布:", dict(diff))


if __name__ == "__main__":
    main()
