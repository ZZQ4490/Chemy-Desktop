# -*- coding: utf-8 -*-
"""Convert a full Chemy dist copy into the offline-local shell:
- no Firebase account / community features (scripts, styles, UI, dialogs)
- no online MCP / Skill guide dialogs or hero buttons
- keeps all question data, assets, downloads and local export/generation features unchanged.
"""
from __future__ import annotations
import re
import shutil
import sys
from pathlib import Path


def remove_regex(html: str, pattern: str, *, flags=re.S) -> tuple[str, int]:
    new, n = re.subn(pattern, '', html, count=1, flags=flags)
    return new, n


def make_offline(dist: Path) -> list[str]:
    notes: list[str] = []
    html_path = dist / 'index.html'
    html = html_path.read_text(encoding='utf-8')

    # drop external account scripts / styles
    for needle in (
        'account.css?v=acc-v1',
        'firebase-app-compat.js', 'firebase-auth-compat.js', 'firebase-firestore-compat.js',
        'account.js?v=acc-v2',
    ):
        lines = [ln for ln in html.splitlines() if needle not in ln]
        if len(lines) != len(html.splitlines()):
            notes.append(f'removed line containing {needle}')
        html = '\n'.join(lines) + ('\n' if html.endswith('\n') else '')

    blocks = [
        ('account button', r'[ \t]*<button type="button" class="account-btn" id="account-btn"[\s\S]*?</button>\n?'),
        ('community link', r'[ \t]*<a class="community-link" id="community-link"[\s\S]*?</a>\n?'),
        ('hero connect-mcp button', r'[ \t]*<button type="button" class="btn-mcp" id="connect-mcp-btn"[\s\S]*?</button>\n?'),
        ('hero install-skill button', r'[ \t]*<button type="button" class="btn-skill" id="install-skill-btn"[\s\S]*?</button>\n?'),
        ('my papers section', r'[ \t]*<!-- 2\. My Papers:[\s\S]*?</section>\n\n?'),
        ('export save panel', r'[ \t]*<div class="export-save-panel" id="export-save-panel">[\s\S]*?</div>\n'),
        ('mcp dialog', r'[ \t]*<!-- === CONNECT MCP DIALOG[\s\S]*?</dialog>\n\n?'),
        ('skill dialog', r'[ \t]*<!-- === INSTALL SKILL DIALOG === -->[\s\S]*?</dialog>\n\n?'),
        ('account dialog', r'[ \t]*<!-- === ACCOUNT DIALOG[\s\S]*?</dialog>\n\n?'),
        ('community dialog', r'[ \t]*<!-- === COMMUNITY DIALOG[\s\S]*?</dialog>\n\n?'),
    ]
    for name, pat in blocks:
        html, n = remove_regex(html, pat)
        notes.append(f'block {name}: removed={n}')
        if n != 1:
            raise SystemExit(f'ERROR: expected to remove one block for {name}, got {n}')

    # guide.css only served the removed MCP/Skill dialogs
    if 'guide-' not in html or not re.search(r'class="[^"]*\bguide-', html):
        html = html.replace('  <link rel="stylesheet" href="guide.css?v=guide-v2">\n', '')
        notes.append('guide.css link removed')

    # offline-specific copy
    html = html.replace(
        '、MCP 调用记录展示与多格式组卷导出', '与多格式组卷导出')
    html = html.replace(
        '并原生支持 MCP 与 Agent Skill 接入。',
        '并支持本地独立 MCP 接入（与主程序共用题库数据）。')
    html = html.replace(
        '每套 MCP 组卷配 <code>#</code> 开头 8 位纯数字卷子 ID',
        '每套组卷配 <code>#</code> 开头 8 位纯数字卷子 ID')
    html = html.replace(
        '在专题页点击「按题目 / 试卷选题」，或直接从上方 MCP 组卷卡片「一键载入选卷」，支持导出重编号 PDF、可编辑 Word 与直接打印。',
        '在专题页点击「按题目 / 试卷选题」或使用本地 MCP 组卷，支持导出重编号 PDF、可编辑 Word 与直接打印。')
    html_path.write_text(html, encoding='utf-8')

    # account-only / firebase files are removed separately (kept out of this script
    # so the transformation only edits text files in place).

    # sanity checks
    for must in ('id="directory-tree"', 'id="paper-select"', 'id="picker-paper"', 'id="search-paper"', 'id="export-start"'):
        assert must in html, f'missing {must} in offline index.html'
    for banned in ('account.js', 'firebase', 'account-btn', 'community-link', 'mcp-records-section', 'mcp-dialog', 'skill-dialog', 'export-save-panel'):
        assert banned not in html, f'unexpected {banned} remains in offline index.html'
    return notes


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('usage: make_offline_dist.py <dist-dir>')
    dist_dir = Path(sys.argv[1])
    for note in make_offline(dist_dir):
        print(note)
    print('offline shell written:', dist_dir)
