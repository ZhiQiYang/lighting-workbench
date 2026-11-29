#!/usr/bin/env python3
"""Build and verify the reproducible single-file lighting workbench release.

The checked-in modular source lives under ``src/releases/<version>/``. The
single HTML in ``app/`` is a deterministic build artifact. ``bootstrap`` is
only needed when importing a historical monolithic release for the first time.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import sys
from pathlib import Path, PurePosixPath
from typing import Any, Iterable

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_MANIFEST = ROOT / "src" / "release.json"
MARKER_PREFIX = "@@LIGHTING_WORKBENCH_SOURCE:"

DOCUMENT_RE = re.compile(
    r'(<script id="(?P<name>[a-z][a-z0-9-]*)-document" type="application/json">)'
    r'(?P<body>.*?)'
    r'(</script>)',
    re.S,
)
BUNDLE_RE = re.compile(
    r'(<script(?P<attrs>[^>]*\bdata-project-bundle\b[^>]*'
    r'\bdata-project-module="(?P<name>[^"]+)"[^>]*)>)'
    r'(?P<body>.*?)'
    r'(</script>)',
    re.S,
)
PROJECT_MODULES_RE = re.compile(
    r'(<script id="project-modules" type="application/json">)'
    r'(?P<body>.*?)'
    r'(</script>)',
    re.S,
)
REMOTE_RESOURCE_PATTERNS = (
    re.compile(
        r'<(?:script|img|iframe|source|audio|video|link)\b[^>]*\b'
        r'(?:src|href|poster)\s*=\s*["\']\s*(?:https?:)?//',
        re.I | re.S,
    ),
    re.compile(r'@import\s+(?:url\()?\s*["\']?\s*(?:https?:)?//', re.I),
    re.compile(r'url\(\s*["\']?\s*(?:https?:)?//', re.I),
    re.compile(
        r'\b(?:fetch|importScripts|Worker|SharedWorker)\s*\(\s*["\']https?://',
        re.I,
    ),
    re.compile(r'\bimport\s*\(\s*["\']https?://', re.I),
)


class ReleaseError(RuntimeError):
    """A deterministic release invariant was violated."""


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def read_text(path: Path) -> str:
    with path.open("r", encoding="utf-8", newline="") as handle:
        return handle.read()


def write_text(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as handle:
        handle.write(content)


def safe_repo_path(relative: str, *, base: Path = ROOT) -> Path:
    pure = PurePosixPath(relative)
    if pure.is_absolute() or not pure.parts or ".." in pure.parts:
        raise ReleaseError(f"不安全的儲存庫路徑：{relative!r}")
    return base.joinpath(*pure.parts)


def load_json(path: Path) -> dict[str, Any]:
    try:
        value = json.loads(read_text(path))
    except (OSError, json.JSONDecodeError) as exc:
        raise ReleaseError(f"無法讀取 JSON：{path}: {exc}") from exc
    if not isinstance(value, dict):
        raise ReleaseError(f"JSON 根節點必須是物件：{path}")
    return value


def load_release_manifest(path: Path = DEFAULT_MANIFEST) -> dict[str, Any]:
    data = load_json(path)
    required = {
        "schemaVersion",
        "version",
        "artifact",
        "artifactSha256",
        "artifactBytes",
        "sourceDir",
        "latestEntry",
        "rootEntry",
        "requiredDocuments",
    }
    missing = sorted(required - data.keys())
    if missing:
        raise ReleaseError("release manifest 缺少欄位：" + ", ".join(missing))
    if data["schemaVersion"] != 1:
        raise ReleaseError(f"不支援的 release manifest schema：{data['schemaVersion']!r}")
    if not re.fullmatch(r"\d+\.\d+", str(data["version"])):
        raise ReleaseError(f"版本格式必須是 major.minor：{data['version']!r}")
    if not isinstance(data["requiredDocuments"], list) or not data["requiredDocuments"]:
        raise ReleaseError("requiredDocuments 必須是非空陣列")
    for key in ("artifact", "sourceDir", "latestEntry", "rootEntry"):
        safe_repo_path(str(data[key]))
    return data


def encode_document(text: str) -> str:
    # Must remain byte-compatible with tools/pack.py.
    return json.dumps(text, ensure_ascii=False).replace("<", "\\u003c")


def marker(kind: str, name: str) -> str:
    return f"{MARKER_PREFIX}{kind}:{name}@@"


def normalize_module_name(name: str) -> str:
    pure = PurePosixPath(name)
    if pure.is_absolute() or not pure.parts or ".." in pure.parts:
        raise ReleaseError(f"不安全的模組名稱：{name!r}")
    normalized = pure.as_posix()
    if normalized != name.replace("\\", "/"):
        raise ReleaseError(f"模組名稱未正規化：{name!r}")
    return normalized


def collect_embedded_parts(html: str) -> list[dict[str, Any]]:
    parts: list[dict[str, Any]] = []
    seen_documents: set[str] = set()
    seen_modules: set[str] = set()

    for match in DOCUMENT_RE.finditer(html):
        name = match.group("name")
        if name in seen_documents:
            raise ReleaseError(f"重複的頁面文件：{name}")
        seen_documents.add(name)
        raw = match.group("body")
        try:
            content = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise ReleaseError(f"{name}-document 不是合法 JSON 字串：{exc}") from exc
        if not isinstance(content, str):
            raise ReleaseError(f"{name}-document 必須解碼成字串")
        if encode_document(content) != raw:
            raise ReleaseError(f"{name}-document 不是 tools/pack.py 的標準編碼")
        parts.append(
            {
                "kind": "document",
                "name": name,
                "start": match.start("body"),
                "end": match.end("body"),
                "content": content,
            }
        )

    for match in BUNDLE_RE.finditer(html):
        name = normalize_module_name(match.group("name"))
        if name in seen_modules:
            raise ReleaseError(f"重複的 bundle 模組：{name}")
        seen_modules.add(name)
        parts.append(
            {
                "kind": "module",
                "name": name,
                "start": match.start("body"),
                "end": match.end("body"),
                "content": match.group("body"),
            }
        )

    project_matches = list(PROJECT_MODULES_RE.finditer(html))
    if len(project_matches) > 1:
        raise ReleaseError("project-modules script 不可重複")
    if project_matches:
        match = project_matches[0]
        raw = match.group("body")
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise ReleaseError(f"project-modules 不是合法 JSON：{exc}") from exc
        if not isinstance(parsed, dict):
            raise ReleaseError("project-modules 必須是 JSON 物件")
        overlap = sorted(set(parsed) & seen_modules)
        if overlap:
            raise ReleaseError("模組同時存在 bundle 與 project-modules：" + ", ".join(overlap))
        parts.append(
            {
                "kind": "project-modules",
                "name": "project-modules",
                "start": match.start("body"),
                "end": match.end("body"),
                "content": raw,
            }
        )

    parts.sort(key=lambda item: item["start"])
    previous_end = -1
    for item in parts:
        if item["start"] < previous_end:
            raise ReleaseError("內嵌來源區塊互相重疊")
        previous_end = item["end"]
    return parts


def extract_source(
    artifact_path: Path,
    output_dir: Path,
    release: dict[str, Any],
) -> dict[str, Any]:
    html_bytes = artifact_path.read_bytes()
    try:
        html = html_bytes.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise ReleaseError(f"artifact 不是 UTF-8：{artifact_path}") from exc

    parts = collect_embedded_parts(html)
    documents = [item for item in parts if item["kind"] == "document"]
    modules = [item for item in parts if item["kind"] == "module"]
    if not documents:
        raise ReleaseError("artifact 內找不到任何頁面文件")
    if not modules:
        raise ReleaseError("artifact 內找不到任何 data-project-bundle 模組")

    required_documents = set(map(str, release["requiredDocuments"]))
    document_names = {item["name"] for item in documents}
    missing_documents = sorted(required_documents - document_names)
    if missing_documents:
        raise ReleaseError("artifact 缺少必要頁面：" + ", ".join(missing_documents))

    if output_dir.exists():
        shutil.rmtree(output_dir)
    output_dir.mkdir(parents=True)

    template_chunks: list[str] = []
    cursor = 0
    generated_documents: list[dict[str, Any]] = []
    generated_modules: list[dict[str, Any]] = []
    project_modules: dict[str, Any] | None = None

    for item in parts:
        template_chunks.append(html[cursor : item["start"]])
        token = marker(item["kind"], item["name"])
        if token in html:
            raise ReleaseError(f"artifact 原文已包含保留標記：{token}")
        template_chunks.append(token)
        cursor = item["end"]

        content = str(item["content"])
        if item["kind"] == "document":
            relative = f"views/{item['name']}.html"
            target = safe_repo_path(relative, base=output_dir)
            write_text(target, content)
            generated_documents.append(
                {
                    "name": item["name"],
                    "path": relative,
                    "sha256": sha256_bytes(content.encode("utf-8")),
                }
            )
        elif item["kind"] == "module":
            relative = f"modules/{item['name']}"
            target = safe_repo_path(relative, base=output_dir)
            write_text(target, content)
            generated_modules.append(
                {
                    "name": item["name"],
                    "path": relative,
                    "sha256": sha256_bytes(content.encode("utf-8")),
                }
            )
        else:
            relative = "project-modules.raw.json"
            target = output_dir / relative
            write_text(target, content)
            project_modules = {
                "path": relative,
                "sha256": sha256_bytes(content.encode("utf-8")),
            }

    template_chunks.append(html[cursor:])
    template = "".join(template_chunks)
    template_path = output_dir / "template.html"
    write_text(template_path, template)

    source_manifest: dict[str, Any] = {
        "schemaVersion": 1,
        "version": release["version"],
        "artifact": release["artifact"],
        "artifactBytes": len(html_bytes),
        "artifactSha256": sha256_bytes(html_bytes),
        "template": "template.html",
        "templateSha256": sha256_bytes(template.encode("utf-8")),
        "documents": sorted(generated_documents, key=lambda item: item["name"]),
        "modules": generated_modules,
        "projectModules": project_modules,
    }
    write_text(
        output_dir / "manifest.json",
        json.dumps(source_manifest, ensure_ascii=False, indent=2) + "\n",
    )
    return source_manifest


def verify_part_hash(base: Path, entry: dict[str, Any], description: str) -> str:
    path = safe_repo_path(str(entry["path"]), base=base)
    content = read_text(path)
    actual = sha256_bytes(content.encode("utf-8"))
    expected = str(entry["sha256"])
    if actual != expected:
        raise ReleaseError(
            f"{description} 雜湊不符：{entry['path']} expected={expected} actual={actual}"
        )
    return content


def build_source(source_dir: Path) -> tuple[bytes, dict[str, Any]]:
    manifest = load_json(source_dir / "manifest.json")
    if manifest.get("schemaVersion") != 1:
        raise ReleaseError("不支援的 source manifest schema")
    template_path = safe_repo_path(str(manifest["template"]), base=source_dir)
    template = read_text(template_path)
    actual_template_hash = sha256_bytes(template.encode("utf-8"))
    if actual_template_hash != manifest.get("templateSha256"):
        raise ReleaseError("template.html 雜湊不符")

    output = template
    for entry in manifest.get("documents", []):
        content = verify_part_hash(source_dir, entry, "頁面文件")
        token = marker("document", str(entry["name"]))
        if output.count(token) != 1:
            raise ReleaseError(f"template 中頁面標記數量不是 1：{token}")
        output = output.replace(token, encode_document(content), 1)

    seen_modules: set[str] = set()
    for entry in manifest.get("modules", []):
        name = normalize_module_name(str(entry["name"]))
        if name in seen_modules:
            raise ReleaseError(f"source manifest 有重複模組：{name}")
        seen_modules.add(name)
        content = verify_part_hash(source_dir, entry, "bundle 模組")
        token = marker("module", name)
        if output.count(token) != 1:
            raise ReleaseError(f"template 中模組標記數量不是 1：{token}")
        output = output.replace(token, content, 1)

    project_entry = manifest.get("projectModules")
    if project_entry:
        content = verify_part_hash(source_dir, project_entry, "project-modules")
        token = marker("project-modules", "project-modules")
        if output.count(token) != 1:
            raise ReleaseError(f"template 中 project-modules 標記數量不是 1：{token}")
        output = output.replace(token, content, 1)

    if MARKER_PREFIX in output:
        raise ReleaseError("build 完成後仍有未替換的來源標記")
    return output.encode("utf-8"), manifest


def assert_no_remote_runtime_resources(text: str, label: str) -> None:
    for pattern in REMOTE_RESOURCE_PATTERNS:
        match = pattern.search(text)
        if match:
            excerpt = text[max(0, match.start() - 60) : match.end() + 100].replace("\n", " ")
            raise ReleaseError(f"{label} 含外部執行期資源：{excerpt[:220]}")


def assert_launcher(path: Path, target: str, version: str) -> None:
    text = read_text(path)
    if f'data-release-target="{target}"' not in text:
        raise ReleaseError(f"{path.relative_to(ROOT)} 沒有指向 {target}")
    if f'data-release-version="{version}"' not in text:
        raise ReleaseError(f"{path.relative_to(ROOT)} 沒有標示 v{version}")
    if target not in text:
        raise ReleaseError(f"{path.relative_to(ROOT)} 內容缺少目標路徑 {target}")
    assert_no_remote_runtime_resources(text, str(path.relative_to(ROOT)))


def verify_release(release_path: Path = DEFAULT_MANIFEST) -> list[str]:
    release = load_release_manifest(release_path)
    artifact_path = safe_repo_path(str(release["artifact"]))
    source_dir = safe_repo_path(str(release["sourceDir"]))
    latest_entry = safe_repo_path(str(release["latestEntry"]))
    root_entry = safe_repo_path(str(release["rootEntry"]))

    built, source_manifest = build_source(source_dir)
    artifact = artifact_path.read_bytes()
    if built != artifact:
        raise ReleaseError(
            "模組來源重建結果與正式 artifact 不同；請先執行 python tools/release.py build"
        )
    actual_sha = sha256_bytes(artifact)
    if actual_sha != release["artifactSha256"]:
        raise ReleaseError(
            f"artifact SHA-256 不符：expected={release['artifactSha256']} actual={actual_sha}"
        )
    if len(artifact) != release["artifactBytes"]:
        raise ReleaseError(
            f"artifact bytes 不符：expected={release['artifactBytes']} actual={len(artifact)}"
        )
    if source_manifest.get("artifactSha256") != actual_sha:
        raise ReleaseError("source manifest 的 artifactSha256 與正式檔不一致")
    if source_manifest.get("artifactBytes") != len(artifact):
        raise ReleaseError("source manifest 的 artifactBytes 與正式檔不一致")

    artifact_name = artifact_path.name
    version = str(release["version"])
    if not re.search(rf"-v{re.escape(version)}(?:-|\.)", artifact_name):
        raise ReleaseError(f"artifact 檔名未包含版本 v{version}：{artifact_name}")

    html = artifact.decode("utf-8")
    embedded = collect_embedded_parts(html)
    document_names = {item["name"] for item in embedded if item["kind"] == "document"}
    required = set(map(str, release["requiredDocuments"]))
    if not required <= document_names:
        raise ReleaseError("正式檔缺少必要頁面：" + ", ".join(sorted(required - document_names)))
    assert_no_remote_runtime_resources(html, str(artifact_path.relative_to(ROOT)))

    assert_launcher(latest_entry, artifact_name, version)
    root_target = str(latest_entry.relative_to(ROOT)).replace("\\", "/")
    assert_launcher(root_entry, root_target, version)

    return [
        f"模組來源可 byte-for-byte 重建 {artifact_path.relative_to(ROOT)}",
        f"artifact SHA-256 與 {len(artifact):,} bytes 固定值一致",
        f"{len(document_names)} 個頁面文件可由 tools/pack.py 規則無損往返",
        f"{len(source_manifest.get('modules', []))} 個 bundle 模組名稱唯一且雜湊一致",
        "正式檔沒有外部執行期資源",
        f"固定入口 {root_entry.relative_to(ROOT)} → {latest_entry.relative_to(ROOT)} → {artifact_name}",
    ]


def command_bootstrap(args: argparse.Namespace) -> int:
    release_path = Path(args.manifest).resolve()
    release = load_release_manifest(release_path)
    artifact_path = safe_repo_path(str(release["artifact"]))
    source_dir = safe_repo_path(str(release["sourceDir"]))
    generated = extract_source(artifact_path, source_dir, release)
    if generated["artifactSha256"] != release["artifactSha256"]:
        raise ReleaseError("bootstrap 來源 SHA-256 與 release manifest 不同")
    if generated["artifactBytes"] != release["artifactBytes"]:
        raise ReleaseError("bootstrap 來源 bytes 與 release manifest 不同")
    print(
        f"已建立 {source_dir.relative_to(ROOT)}："
        f"{len(generated['documents'])} 個頁面、{len(generated['modules'])} 個模組"
    )
    return 0


def command_build(args: argparse.Namespace) -> int:
    release_path = Path(args.manifest).resolve()
    release = load_release_manifest(release_path)
    source_dir = safe_repo_path(str(release["sourceDir"]))
    artifact_path = safe_repo_path(str(release["artifact"]))
    built, _ = build_source(source_dir)
    if args.check:
        current = artifact_path.read_bytes()
        if current != built:
            raise ReleaseError("正式 artifact 不是目前模組來源的可重現產物")
        print(f"PASS build --check：{artifact_path.relative_to(ROOT)} 無差異")
        return 0
    artifact_path.parent.mkdir(parents=True, exist_ok=True)
    artifact_path.write_bytes(built)
    print(f"已重建 {artifact_path.relative_to(ROOT)} ({len(built):,} bytes)")
    return 0


def command_verify(args: argparse.Namespace) -> int:
    checks = verify_release(Path(args.manifest).resolve())
    for index, description in enumerate(checks, 1):
        print(f"PASS R{index} {description}")
    print(f"{len(checks)} 項通過，0 項未通過")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--manifest",
        default=str(DEFAULT_MANIFEST),
        help="release manifest（預設 src/release.json）",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)
    bootstrap = subparsers.add_parser("bootstrap", help="由既有單檔匯入正式模組來源")
    bootstrap.set_defaults(func=command_bootstrap)
    build = subparsers.add_parser("build", help="由正式模組來源重建單一 HTML")
    build.add_argument("--check", action="store_true", help="只比較，不寫入 artifact")
    build.set_defaults(func=command_build)
    verify = subparsers.add_parser("verify", help="驗證重建、版本、入口與離線完整性")
    verify.set_defaults(func=command_verify)
    return parser


def main(argv: Iterable[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(list(argv) if argv is not None else None)
    try:
        return int(args.func(args))
    except (ReleaseError, OSError, KeyError, TypeError, ValueError) as exc:
        print(f"FAIL release：{exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
