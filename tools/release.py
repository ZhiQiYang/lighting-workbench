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
import ntpath
import os
import re
import shutil
import sys
import tempfile
from contextlib import contextmanager
from pathlib import Path, PurePosixPath, PureWindowsPath
from typing import Any, Iterable

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_MANIFEST = ROOT / "src" / "release.json"
VERSION_RE = re.compile(r"(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)", re.ASCII)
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


def is_windows_reserved(name: str) -> bool:
    if hasattr(ntpath, "isreserved"):
        return ntpath.isreserved(name)
    return PureWindowsPath(name).is_reserved()


def safe_repo_path(relative: str, *, base: Path | None = None) -> Path:
    base = ROOT if base is None else base
    pure = PurePosixPath(relative)
    if (pure.is_absolute() or not pure.parts or pure.as_posix() != relative
            or ".." in pure.parts
            or any(re.search(r'[\x00-\x1f<>:"\\|?*]', part) or part.endswith((".", " "))
                   or is_windows_reserved(part)
                   for part in pure.parts)):
        raise ReleaseError(f"不安全的儲存庫路徑：{relative!r}")
    candidate = base.joinpath(*pure.parts)
    if candidate.resolve() != candidate or not candidate.is_relative_to(ROOT):
        raise ReleaseError(f"不允許使用連結或儲存庫外的路徑：{relative!r}")
    return candidate


def check_artifact_path(version: str, path: str) -> Path:
    name = rf"app/lighting-layout-v{re.escape(version)}-[^/]+\.html"
    if not VERSION_RE.fullmatch(version) or not re.fullmatch(name, path):
        raise ReleaseError(f"v{version} 產物必須是 app/ 下同版本的單檔：{path!r}")
    return safe_repo_path(path)


def published_releases() -> dict[str, Any]:
    pins = load_json(safe_repo_path("src/published-releases.json"))
    if not pins:
        raise ReleaseError("已發布版本清單不可為空")
    for version, pin in pins.items():
        check_artifact_path(version, pin["artifact"])
        if not re.fullmatch(r"[0-9a-f]{64}", pin["sha256"]):
            raise ReleaseError(f"v{version} 的發布雜湊格式無效")
    return pins


def verify_published_artifacts() -> dict[str, Any]:
    pins = published_releases()
    for version, pin in pins.items():
        path = safe_repo_path(pin["artifact"])
        if not path.is_file() or sha256_bytes(path.read_bytes()) != pin["sha256"]:
            raise ReleaseError(f"已發布的 v{version} 遺失或已變更：{pin['artifact']}")
    return pins


def check_release_output(release: dict[str, Any], built: bytes, *, replace_unreleased: bool = False) -> Path:
    version = str(release["version"])
    path = check_artifact_path(version, release["artifact"])
    pins = verify_published_artifacts()
    if version in pins:
        pin = pins[version]
        if release["artifact"] != pin["artifact"] or sha256_bytes(built) != pin["sha256"]:
            raise ReleaseError(f"已發布的 v{version} 不可覆寫或改名，請建立新版本")
    elif path.exists() and path.read_bytes() != built and not replace_unreleased:
        raise ReleaseError(f"草稿已存在：{release['artifact']}。要覆寫請使用 --replace-unreleased")
    return path


def check_source_identity(release: dict[str, Any], source: dict[str, Any]) -> None:
    for key in ("version", "artifact"):
        if source.get(key) != release[key]:
            raise ReleaseError(f"source manifest 與 release manifest 的 {key} 不一致")


def check_release_bytes(release: dict[str, Any], built: bytes) -> None:
    if release["artifactSha256"] != sha256_bytes(built) or release["artifactBytes"] != len(built):
        raise ReleaseError("產物的 bytes 或 SHA-256 與發布清單不符")


@contextmanager
def release_write_lock():
    lock = ROOT / ".release-write.lock"
    try:
        handle = lock.open("x")
    except FileExistsError as exc:
        raise ReleaseError("另一個發布命令持有寫入鎖") from exc
    try:
        yield
    finally:
        handle.close()
        lock.unlink()


def json_bytes(value: dict[str, Any]) -> bytes:
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def replace_files(changes: dict[Path, bytes]) -> None:
    """Stage every write beside its target and restore earlier writes on failure."""
    staged: list[tuple[Path, Path, Path | None]] = []
    directories: list[Path] = []
    keep_backups = False
    try:
        for target, data in changes.items():
            current = target.read_bytes() if target.exists() else None
            if current == data:
                continue
            directory = Path(tempfile.mkdtemp(prefix=".release-", dir=target.parent))
            directories.append(directory)
            pending = directory / "pending.new"
            pending.write_bytes(data)
            backup = None
            if current is not None:
                backup = directory / "previous"
                backup.write_bytes(current)
            staged.append((target, pending, backup))
        for target, pending, backup in staged:
            os.replace(pending, target)
    except BaseException:
        rollback_errors = []
        for target, pending, backup in reversed(staged):
            if pending.exists():
                continue
            try:
                if backup is None:
                    target.unlink()
                else:
                    os.replace(backup, target)
            except OSError as exc:
                rollback_errors.append(f"{target}（備份 {backup}）：{exc}")
        if rollback_errors:
            keep_backups = True
            raise ReleaseError("發布回復失敗，請保留備份：" + " / ".join(rollback_errors))
        raise
    finally:
        if not keep_backups:
            for directory in directories:
                shutil.rmtree(directory)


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
    version = str(data["version"])
    check_artifact_path(version, data["artifact"])
    if not isinstance(data["requiredDocuments"], list) or not data["requiredDocuments"]:
        raise ReleaseError("requiredDocuments 必須是非空陣列")
    for key, expected in {
        "sourceDir": f"src/releases/v{version}",
        "latestEntry": "app/latest.html",
        "rootEntry": "index.html",
    }.items():
        if data[key] != expected:
            raise ReleaseError(f"{key} 必須是 {expected}")
        safe_repo_path(expected)
    if path != DEFAULT_MANIFEST and path != ROOT / f"src/release-v{version}.json":
        raise ReleaseError(f"發布清單必須位於 src/release.json 或 src/release-v{version}.json")
    if safe_repo_path(path.relative_to(ROOT).as_posix()) != path:
        raise ReleaseError("不安全的發布清單路徑")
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

    module_paths = [item["name"].casefold() for item in modules]
    if len(module_paths) != len(set(module_paths)):
        raise ReleaseError("內嵌模組檔名有大小寫衝突")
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


def build_source(
    source_dir: Path, manifest: dict[str, Any] | None = None
) -> tuple[bytes, dict[str, Any]]:
    if manifest is None:
        manifest = load_json(safe_repo_path("manifest.json", base=source_dir))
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
    check_source_identity(release, source_manifest)
    check_release_output(release, built, replace_unreleased=True)
    if release_path == DEFAULT_MANIFEST and release["version"] not in published_releases():
        raise ReleaseError("正式入口的版本必須先加入已發布版本清單")
    artifact = artifact_path.read_bytes()
    if built != artifact:
        raise ReleaseError(
            "模組來源重建結果與正式 artifact 不同；請先執行 python tools/release.py build"
        )
    actual_sha = sha256_bytes(artifact)
    check_release_bytes(release, artifact)
    if source_manifest.get("artifactSha256") != actual_sha:
        raise ReleaseError("source manifest 的 artifactSha256 與正式檔不一致")
    if source_manifest.get("artifactBytes") != len(artifact):
        raise ReleaseError("source manifest 的 artifactBytes 與正式檔不一致")

    artifact_name = artifact_path.name
    version = str(release["version"])
    html = artifact.decode("utf-8")
    embedded = collect_embedded_parts(html)
    document_names = {item["name"] for item in embedded if item["kind"] == "document"}
    required = set(map(str, release["requiredDocuments"]))
    if not required <= document_names:
        raise ReleaseError("正式檔缺少必要頁面：" + ", ".join(sorted(required - document_names)))
    assert_no_remote_runtime_resources(html, str(artifact_path.relative_to(ROOT)))
    for item in embedded:
        if item["kind"] == "document":
            assert_no_remote_runtime_resources(item["content"], item["name"])

    assert_launcher(latest_entry, artifact_name, version)
    root_target = str(latest_entry.relative_to(ROOT)).replace("\\", "/")
    assert_launcher(root_entry, root_target, version)

    return [
        f"模組來源可 byte-for-byte 重建 {artifact_path.relative_to(ROOT)}",
        f"artifact SHA-256 與 {len(artifact):,} bytes 固定值一致",
        f"{len(document_names)} 個頁面文件可由 tools/pack.py 規則無損往返",
        f"{len(source_manifest.get('modules', []))} 個 bundle 模組名稱唯一且雜湊一致",
        "靜態掃描未發現正式檔載入外部資源",
        f"固定入口 {root_entry.relative_to(ROOT)} → {latest_entry.relative_to(ROOT)} → {artifact_name}",
    ]


def command_bootstrap(args: argparse.Namespace) -> int:
    with release_write_lock():
        release = load_release_manifest(Path(args.manifest).absolute())
        artifact = safe_repo_path(release["artifact"])
        source = safe_repo_path(release["sourceDir"])
        if source.exists() and not source.is_dir():
            raise ReleaseError(f"來源路徑須是目錄：{release['sourceDir']}")
        if source.exists() and not args.force:
            raise ReleaseError(f"來源已存在：{release['sourceDir']}。重抽請明確使用 --force")
        original = artifact.read_bytes()
        check_release_bytes(release, original)
        check_release_output(release, original)
        source.parent.mkdir(parents=True, exist_ok=True)
        work = Path(tempfile.mkdtemp(prefix=f".{source.name}-bootstrap-", dir=source.parent))
        keep_backup = False
        backup = work / "previous"
        new = work / "new"
        try:
            generated = extract_source(artifact, new, release)
            built, _ = build_source(new)
            if built != original:
                raise ReleaseError("來源抽取結果無法逐位元重建原始產物")
            if source.exists():
                os.replace(source, backup)
            os.replace(new, source)
        except BaseException:
            if backup.exists():
                try:
                    if source.exists() and not new.exists():
                        os.replace(source, new)
                    os.replace(backup, source)
                except OSError as exc:
                    keep_backup = True
                    raise ReleaseError(f"無法還原原始來源，已保留備份於 {backup}：{exc}") from exc
            raise
        finally:
            if not keep_backup:
                shutil.rmtree(work)
    print(f"已建立 {release['sourceDir']}：{len(generated['documents'])} 個頁面、{len(generated['modules'])} 個模組")
    return 0


def command_build(args: argparse.Namespace) -> int:
    with release_write_lock():
        release = load_release_manifest(Path(args.manifest).absolute())
        source = safe_repo_path(release["sourceDir"])
        built, manifest = build_source(source)
        check_source_identity(release, manifest)
        check_release_bytes(release, built)
        check_release_bytes(manifest, built)
        artifact = check_release_output(release, built, replace_unreleased=args.replace_unreleased)
        if args.check:
            if artifact.read_bytes() != built:
                raise ReleaseError("正式 artifact 不是目前模組來源的可重現產物")
            print(f"PASS build --check：{release['artifact']} 無差異")
        else:
            replace_files({artifact: built})
            print(f"建置結果：{release['artifact']} ({len(built):,} bytes)")
    return 0


def command_verify(args: argparse.Namespace) -> int:
    checks = verify_release(Path(args.manifest).absolute())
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
    bootstrap.add_argument("--force", action="store_true", help="驗證後才替換現有來源")
    bootstrap.set_defaults(func=command_bootstrap)
    build = subparsers.add_parser("build", help="由正式模組來源重建單一 HTML")
    build.add_argument("--check", action="store_true", help="只比較，不寫入 artifact")
    build.add_argument("--replace-unreleased", action="store_true", help="允許替換未發布的草稿")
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
