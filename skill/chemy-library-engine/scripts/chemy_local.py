#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Chemy 本地离线版 Skill 零依赖命令行助手。

直接通过 stdio 拉起本机「本地独立 MCP」启动器（chemy-mcp.cmd / start-mcp.cmd），
不联网、不需要主程序正在运行、只依赖 Python 3 标准库。

启动器查找顺序：--cmd 参数 → 环境变量 CHEMY_MCP_CMD → 本脚本上级目录里的 chem-mcp.cmd /
local-mcp/start-mcp.cmd → 已安装桌面版 %LOCALAPPDATA%\\Programs\\ChemyLibrary\\chemy-mcp.cmd
→ 便携发行版 / 离线源码的默认路径。
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from pathlib import Path

DEFAULT_INSTALLED = Path(os.environ.get('LOCALAPPDATA', '')) / 'Programs' / 'ChemyLibrary' / 'chemy-mcp.cmd'
DEFAULT_PORTABLE = Path(r'D:\Chemy--main\release\03-本地Windows离线发行版\chemy-mcp.cmd')
DEFAULT_SOURCE = Path(r'D:\Chemy--main\release\02-离线本地版源码\local-mcp\start-mcp.cmd')
PROTOCOL_VERSION = '2025-03-26'


def err_envelope(tool: str, code: str, message: str) -> dict:
    return {'ok': False, 'tool': tool, 'error': {'code': code, 'message': message}}


def candidate_launchers():
    env = os.environ.get('CHEMY_MCP_CMD')
    if env:
        yield Path(env)
    here = Path(__file__).resolve()
    for parent in here.parents:
        for rel in ('chemy-mcp.cmd', os.path.join('local-mcp', 'start-mcp.cmd')):
            yield parent / rel
    yield DEFAULT_INSTALLED
    yield DEFAULT_PORTABLE
    yield DEFAULT_SOURCE


def resolve_launcher(explicit: str | None = None) -> Path:
    if explicit:
        p = Path(explicit).expanduser()
        if p.is_file():
            return p
        raise FileNotFoundError(f'指定的本地 MCP 启动器不存在: {p}')
    tried = []
    for cand in candidate_launchers():
        tried.append(str(cand))
        if cand.is_file():
            return cand
    raise FileNotFoundError('未找到本地 MCP 启动器（chemy-mcp.cmd）。已检查:\n  ' + '\n  '.join(tried))


def _write_line(proc: subprocess.Popen, obj: dict) -> None:
    proc.stdin.write((json.dumps(obj, ensure_ascii=False) + '\n').encode('utf-8'))
    proc.stdin.flush()


def _read_response(proc: subprocess.Popen, req_id: int, deadline: float) -> dict:
    while time.time() < deadline:
        line = proc.stdout.readline()
        if not line:
            err = proc.stderr.read().decode('utf-8', 'replace') if proc.stderr else ''
            raise RuntimeError('本地 MCP 进程提前退出: ' + err.strip()[:500])
        text = line.decode('utf-8', 'replace').strip()
        if not text:
            continue
        try:
            msg = json.loads(text)
        except json.JSONDecodeError:
            continue
        if msg.get('id') == req_id:
            return msg
    raise TimeoutError('等待本地 MCP 响应超时')


def call_local_mcp(tool: str, arguments: dict, launcher: Path, timeout: float = 120.0) -> dict:
    if launcher.suffix.lower() in ('.cmd', '.bat'):
        cmd = [os.environ.get('COMSPEC', 'cmd.exe'), '/d', '/s', '/c', str(launcher)]
        creationflags = getattr(subprocess, 'CREATE_NO_WINDOW', 0)
    else:
        cmd = [str(launcher)]
        creationflags = 0
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=creationflags)
    try:
        deadline = time.time() + timeout
        _write_line(proc, {'jsonrpc': '2.0', 'id': 1, 'method': 'initialize', 'params': {
            'protocolVersion': PROTOCOL_VERSION, 'capabilities': {}, 'clientInfo': {'name': 'chemy-local-skill', 'version': '1.0.0'}}})
        init = _read_response(proc, 1, deadline)
        if 'error' in init:
            return err_envelope(tool, 'MCP_INIT_ERROR', str(init['error']))
        _write_line(proc, {'jsonrpc': '2.0', 'method': 'notifications/initialized'})
        _write_line(proc, {'jsonrpc': '2.0', 'id': 2, 'method': 'tools/call', 'params': {'name': tool, 'arguments': arguments}})
        resp = _read_response(proc, 2, deadline)
        if 'error' in resp:
            return err_envelope(tool, 'MCP_ERROR', str(resp['error']))
        result = resp.get('result') or {}
        if isinstance(result.get('structuredContent'), dict):
            return result['structuredContent']
        content = result.get('content') or []
        if content and content[0].get('type') == 'text':
            try:
                return json.loads(content[0].get('text') or '{}')
            except json.JSONDecodeError:
                return err_envelope(tool, 'BAD_RESPONSE', str(content[0].get('text'))[:500])
        return err_envelope(tool, 'BAD_RESPONSE', '本地 MCP 返回为空')
    finally:
        try:
            proc.stdin.close()
        except Exception:
            pass
        try:
            proc.wait(timeout=3)
        except Exception:
            proc.kill()


def read_text_arg(value: str | None) -> str | None:
    if value is None:
        return None
    if value.startswith('@'):
        return Path(value[1:]).read_text(encoding='utf-8')
    return value


def split_csv(values):
    return [v.strip() for v in (values or []) if v and v.strip()]


def _filters(ns) -> dict:
    f = {}
    for key in ('source', 'topic', 'edition', 'paper'):
        v = getattr(ns, key, None)
        if v is not None:
            f[key] = v
    return f


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog='chemy_local.py', description='Chemy 本地离线版：通过本地独立 MCP 查题、组卷、导出。')
    p.add_argument('--cmd', help='本地 MCP 启动器路径（默认自动查找 chem-mcp.cmd）')
    sub = p.add_subparsers(dest='command', required=True)

    sp = sub.add_parser('status', help='题库总览（题量、来源、专题、知识点覆盖）')
    sp.add_argument('--source')

    sp = sub.add_parser('catalog', help='按「来源 → 卷名」浏览目录')
    sp.add_argument('--source'); sp.add_argument('--topic'); sp.add_argument('--include-papers', action='store_true')

    sp = sub.add_parser('resolve', help='解析知识点名称/同义词')
    sp.add_argument('query'); sp.add_argument('--source'); sp.add_argument('--topic')

    sp = sub.add_parser('concepts', help='列出/搜索规范知识点')
    sp.add_argument('--query'); sp.add_argument('--source'); sp.add_argument('--topic')
    sp.add_argument('--limit', type=int); sp.add_argument('--offset', type=int)

    sp = sub.add_parser('search', help='关键词/知识点混合检索')
    sp.add_argument('--query'); sp.add_argument('--concept'); sp.add_argument('--concept-id')
    sp.add_argument('--source'); sp.add_argument('--topic'); sp.add_argument('--edition'); sp.add_argument('--paper')
    sp.add_argument('--include-answers', action='store_true'); sp.add_argument('--min-strength', type=int)
    sp.add_argument('--min-confidence', type=float); sp.add_argument('--min-points', type=float); sp.add_argument('--max-points', type=float)
    sp.add_argument('--has-images', action='store_true'); sp.add_argument('--analyzed-only', action='store_true')
    sp.add_argument('--topic-numbers'); sp.add_argument('--exclude-ids'); sp.add_argument('--sort'); sp.add_argument('--limit', type=int); sp.add_argument('--offset', type=int)

    sp = sub.add_parser('read', help='读题（ID / UID / 专题:编号 / 39-1-1 等）')
    sp.add_argument('refs', nargs='+'); sp.add_argument('--view', choices=['summary', 'question', 'answer', 'full'], default='question')
    sp.add_argument('--format', choices=['markdown', 'text', 'html'], default='markdown'); sp.add_argument('--numbering', choices=['topic', 'original'])
    sp.add_argument('--no-images', action='store_true'); sp.add_argument('--no-knowledge', action='store_true')

    sp = sub.add_parser('read-paper', help='读取整套原卷')
    sp.add_argument('--edition', required=True); sp.add_argument('--paper', required=True); sp.add_argument('--source')
    sp.add_argument('--include-bodies', action='store_true'); sp.add_argument('--format', choices=['markdown', 'text', 'html']); sp.add_argument('--numbering', choices=['topic', 'original'])

    sp = sub.add_parser('candidates', help='构建候选池')
    sp.add_argument('--concept', action='append'); sp.add_argument('--concept-id', action='append'); sp.add_argument('--topic', action='append')
    sp.add_argument('--query'); sp.add_argument('--source'); sp.add_argument('--edition'); sp.add_argument('--paper')
    sp.add_argument('--min-strength', type=int); sp.add_argument('--min-confidence', type=float); sp.add_argument('--min-points', type=float); sp.add_argument('--max-points', type=float)
    sp.add_argument('--exclude-ids'); sp.add_argument('--limit', type=int)

    sp = sub.add_parser('select', help='选题（可复现 seed / 蓝图 / 均衡）')
    sp.add_argument('--concept', action='append'); sp.add_argument('--concept-id', action='append'); sp.add_argument('--topic', action='append')
    sp.add_argument('--query'); sp.add_argument('--count', type=int); sp.add_argument('--seed', type=int); sp.add_argument('--blueprint')
    sp.add_argument('--source'); sp.add_argument('--edition'); sp.add_argument('--paper')
    sp.add_argument('--min-strength', type=int); sp.add_argument('--min-confidence', type=float); sp.add_argument('--min-points', type=float); sp.add_argument('--max-points', type=float)
    sp.add_argument('--target-points', type=float); sp.add_argument('--balance-topics', action='store_true'); sp.add_argument('--balance-editions', action='store_true'); sp.add_argument('--exclude-ids')

    sp = sub.add_parser('replace', help='为当前试卷某题推荐替代题')
    sp.add_argument('--current', required=True, help='当前试卷题目 ID 逗号分隔'); sp.add_argument('--target', required=True, help='题号(1 起)或题目 ID')
    sp.add_argument('--direction', choices=['harder', 'easier', 'similar']); sp.add_argument('--limit', type=int)

    sp = sub.add_parser('validate', help='校验选题列表')
    sp.add_argument('ids', nargs='+')

    sp = sub.add_parser('compose', help='组装 chemy-paper-v1 试卷清单')
    sp.add_argument('ids', nargs='+'); sp.add_argument('--title'); sp.add_argument('--subtitle'); sp.add_argument('--preface')
    sp.add_argument('--lecture'); sp.add_argument('--lecture-title'); sp.add_argument('--ordering'); sp.add_argument('--paper-id'); sp.add_argument('--out')

    sp = sub.add_parser('export', help='导出 Markdown + JSON 到本机目录')
    sp.add_argument('ids', nargs='*'); sp.add_argument('--manifest'); sp.add_argument('--title'); sp.add_argument('--subtitle')
    sp.add_argument('--formats', default='json,markdown'); sp.add_argument('--out-dir'); sp.add_argument('--basename')

    sp = sub.add_parser('call', help='直接调用任意本地 MCP 工具（参数为 JSON）')
    sp.add_argument('tool'); sp.add_argument('--args', default='{}')

    sp = sub.add_parser('mcp-config', help='打印接入本地 MCP 的客户端配置示例')
    sp = sub.add_parser('list-tools', help='列出本地 MCP 工具名')
    return p


def main(argv: list[str] | None = None) -> int:
    ns = build_parser().parse_args(argv)
    cmd = ns.command
    try:
        if cmd == 'mcp-config':
            launcher = resolve_launcher(ns.cmd)
            cfg = {'mcpServers': {'chemy-local': {'command': 'cmd', 'args': ['/c', str(launcher)]}}}
            print(json.dumps(cfg, ensure_ascii=False, indent=2)); return 0
        if cmd == 'list-tools':
            tools = ['chemy_status', 'chemy_list_catalog', 'chemy_resolve_concept', 'chemy_list_concepts', 'chemy_search',
                     'chemy_read_questions', 'chemy_read_paper', 'chemy_candidates', 'chemy_select', 'chemy_replace',
                     'chemy_validate_selection', 'chemy_compose_paper', 'chemy_export_paper']
            print(json.dumps({'ok': True, 'tools': tools}, ensure_ascii=False, indent=2)); return 0
        launcher = resolve_launcher(ns.cmd)
        tool, args = {
            'status': 'chemy_status', 'catalog': 'chemy_list_catalog', 'resolve': 'chemy_resolve_concept',
            'concepts': 'chemy_list_concepts', 'search': 'chemy_search', 'read': 'chemy_read_questions',
            'read-paper': 'chemy_read_paper', 'candidates': 'chemy_candidates', 'select': 'chemy_select',
            'replace': 'chemy_replace', 'validate': 'chemy_validate_selection', 'compose': 'chemy_compose_paper',
            'export': 'chemy_export_paper',
        }.get(cmd, cmd), {}
        if cmd == 'status':
            args = {k: v for k, v in {'source': ns.source}.items() if v is not None}
        elif cmd == 'catalog':
            args = {k: v for k, v in {'source': ns.source, 'topic': ns.topic}.items() if v is not None}
            if ns.include_papers: args['includePapers'] = True
        elif cmd == 'resolve':
            args = {'query': ns.query, 'filters': {k: v for k, v in {'source': ns.source, 'topic': ns.topic}.items() if v is not None}}
            tool = 'chemy_resolve_concept'
        elif cmd == 'concepts':
            args = {k: v for k, v in {'query': ns.query, 'limit': ns.limit, 'offset': ns.offset}.items() if v is not None}
            flt = {k: v for k, v in {'source': ns.source, 'topic': ns.topic}.items() if v is not None}
            if flt: args['filters'] = flt
            tool = 'chemy_list_concepts'
        elif cmd == 'search':
            args = {'query': ns.query, 'concept': ns.concept, 'conceptId': ns.concept_id, 'source': ns.source, 'topic': ns.topic,
                    'edition': ns.edition, 'paper': ns.paper, 'includeAnswers': ns.include_answers, 'minStrength': ns.min_strength,
                    'minConfidence': ns.min_confidence, 'minPoints': ns.min_points, 'maxPoints': ns.max_points, 'hasImages': True if ns.has_images else None,
                    'analyzedOnly': True if ns.analyzed_only else None, 'topicNumbers': ns.topic_numbers, 'excludeIds': split_csv(ns.exclude_ids.split(',')) if ns.exclude_ids else None,
                    'sort': ns.sort, 'limit': ns.limit, 'offset': ns.offset}
            args = {k: v for k, v in args.items() if v is not None}
            tool = 'chemy_search'
        elif cmd == 'read':
            args = {'refs': ns.refs, 'view': ns.view, 'format': ns.format}
            if ns.numbering: args['numbering'] = ns.numbering
            if ns.no_images: args['includeImages'] = False
            if ns.no_knowledge: args['includeKnowledge'] = False
            tool = 'chemy_read_questions'
        elif cmd == 'read-paper':
            args = {'edition': ns.edition, 'paper': ns.paper, 'includeBodies': ns.include_bodies}
            for k, v in {'source': ns.source, 'format': ns.format, 'numbering': ns.numbering}.items():
                if v is not None: args[k] = v
            tool = 'chemy_read_paper'
        elif cmd == 'candidates':
            args = {'concepts': ns.concept, 'conceptIds': ns.concept_id, 'topics': ns.topic, 'query': ns.query, 'source': ns.source,
                    'edition': ns.edition, 'paper': ns.paper, 'minStrength': ns.min_strength, 'minConfidence': ns.min_confidence,
                    'minPoints': ns.min_points, 'maxPoints': ns.max_points, 'excludeIds': split_csv(ns.exclude_ids.split(',')) if ns.exclude_ids else None, 'limit': ns.limit}
            flt = {k: v for k, v in {'source': ns.source, 'edition': ns.edition, 'paper': ns.paper}.items() if v is not None}
            args = {k: v for k, v in args.items() if v is not None and k not in ('source', 'edition', 'paper')}
            if flt: args['filters'] = flt
            tool = 'chemy_candidates'
        elif cmd == 'select':
            args = {'concepts': ns.concept, 'conceptIds': ns.concept_id, 'topics': ns.topic, 'query': ns.query, 'count': ns.count, 'seed': ns.seed,
                    'minStrength': ns.min_strength, 'minConfidence': ns.min_confidence, 'minPoints': ns.min_points, 'maxPoints': ns.max_points,
                    'targetPoints': ns.target_points, 'balanceTopics': True if ns.balance_topics else None, 'balanceEditions': True if ns.balance_editions else None,
                    'excludeIds': split_csv(ns.exclude_ids.split(',')) if ns.exclude_ids else None}
            flt = {k: v for k, v in {'source': ns.source, 'edition': ns.edition, 'paper': ns.paper}.items() if v is not None}
            if flt: args['filters'] = flt
            if ns.blueprint: args['blueprint'] = json.loads(Path(ns.blueprint).read_text(encoding='utf-8'))
            args = {k: v for k, v in args.items() if v is not None}
            tool = 'chemy_select'
        elif cmd == 'replace':
            args = {'currentIds': split_csv(ns.current.split(',')), 'target': int(ns.target) if str(ns.target).isdigit() else ns.target,
                    'direction': ns.direction, 'limit': ns.limit}
            args = {k: v for k, v in args.items() if v is not None}
            tool = 'chemy_replace'
        elif cmd == 'validate':
            args = {'questionIds': ns.ids}; tool = 'chemy_validate_selection'
        elif cmd == 'compose':
            args = {'questionIds': ns.ids, 'title': ns.title, 'subtitle': ns.subtitle, 'preface': read_text_arg(ns.preface),
                    'lecture': read_text_arg(ns.lecture), 'lectureTitle': ns.lecture_title, 'ordering': ns.ordering, 'paperId': ns.paper_id}
            args = {k: v for k, v in args.items() if v is not None}
            tool = 'chemy_compose_paper'
        elif cmd == 'export':
            args = {'questionIds': ns.ids, 'title': ns.title, 'subtitle': ns.subtitle, 'formats': split_csv(ns.formats.split(',')),
                    'outputDir': ns.out_dir, 'basename': ns.basename}
            if ns.manifest:
                args['manifest'] = json.loads(Path(ns.manifest).read_text(encoding='utf-8'))
                if not ns.ids: args.pop('questionIds')
            args = {k: v for k, v in args.items() if v is not None and not (k == 'questionIds' and not v)}
            tool = 'chemy_export_paper'
        elif cmd == 'call':
            tool = ns.tool
            raw = ns.args
            args = json.loads(Path(raw[1:]).read_text(encoding='utf-8') if raw.startswith('@') else raw)
        else:
            raise ValueError('未知子命令: ' + cmd)

        envelope = call_local_mcp(tool, args, launcher)
        if cmd == 'compose' and ns.out and envelope.get('ok'):
            Path(ns.out).write_text(json.dumps(envelope.get('data'), ensure_ascii=False, indent=2), encoding='utf-8')
            envelope.setdefault('meta', {})['saved'] = str(Path(ns.out).resolve())
        print(json.dumps(envelope, ensure_ascii=False, indent=2))
        return 0 if envelope.get('ok') else 1
    except FileNotFoundError as exc:
        print(json.dumps(err_envelope(cmd, 'LAUNCHER_NOT_FOUND', str(exc)), ensure_ascii=False, indent=2)); return 1
    except Exception as exc:  # noqa: BLE001
        print(json.dumps(err_envelope(cmd, 'CLIENT_ERROR', f'{type(exc).__name__}: {exc}'), ensure_ascii=False, indent=2)); return 1


if __name__ == '__main__':
    sys.exit(main())
