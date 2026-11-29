#!/usr/bin/env python3
"""Adopt checked-in modular source edits and refresh the current release pins."""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

import release as release_tool


def write_json(path: Path, value: dict[str, Any]) -> None:
    release_tool.write_text(path, json.dumps(value, ensure_ascii=False, indent=2) + "\n")


def refresh_hashes(source_dir: Path, manifest: dict[str, Any]) -> None:
    template = release_tool.read_text(
        release_tool.safe_repo_path(str(manifest["template"]), base=source_dir)
    )
    manifest["templateSha256"] = release_tool.sha256_bytes(template.encode("utf-8"))

    for collection_name in ("documents", "modules"):
        collection = manifest.get(collection_name)
        if not isinstance(collection, list):
            raise release_tool.ReleaseError(
                f"source manifest 的 {collection_name} 必須是陣列"
            )
        for entry in collection:
            if not isinstance(entry, dict):
                raise release_tool.ReleaseError(
                    f"source manifest 的 {collection_name} 項目必須是物件"
                )
            path = release_tool.safe_repo_path(str(entry["path"]), base=source_dir)
            content = release_tool.read_text(path)
            entry["sha256"] = release_tool.sha256_bytes(content.encode("utf-8"))

    project_entry = manifest.get("projectModules")
    if project_entry:
        if not isinstance(project_entry, dict):
            raise release_tool.ReleaseError(
                "source manifest 的 projectModules 必須是物件或 null"
            )
        path = release_tool.safe_repo_path(str(project_entry["path"]), base=source_dir)
        content = release_tool.read_text(path)
        project_entry["sha256"] = release_tool.sha256_bytes(content.encode("utf-8"))


def refresh(manifest_path: Path) -> None:
    release = release_tool.load_release_manifest(manifest_path)
    source_dir = release_tool.safe_repo_path(str(release["sourceDir"]))
    source_manifest_path = source_dir / "manifest.json"
    source_manifest = release_tool.load_json(source_manifest_path)

    if str(source_manifest.get("version")) != str(release["version"]):
        raise release_tool.ReleaseError(
            "source manifest 與 release manifest 的版本不同"
        )
    if str(source_manifest.get("artifact")) != str(release["artifact"]):
        raise release_tool.ReleaseError(
            "source manifest 與 release manifest 的 artifact 路徑不同"
        )

    refresh_hashes(source_dir, source_manifest)
    write_json(source_manifest_path, source_manifest)
    built, source_manifest = release_tool.build_source(source_dir)

    artifact_path = release_tool.safe_repo_path(str(release["artifact"]))
    artifact_path.parent.mkdir(parents=True, exist_ok=True)
    artifact_path.write_bytes(built)
    artifact_sha = release_tool.sha256_bytes(built)

    source_manifest["artifactBytes"] = len(built)
    source_manifest["artifactSha256"] = artifact_sha
    write_json(source_manifest_path, source_manifest)

    release["artifactBytes"] = len(built)
    release["artifactSha256"] = artifact_sha
    write_json(manifest_path, release)

    print(
        f"已採納模組來源變更並重建 {artifact_path.relative_to(release_tool.ROOT)} "
        f"({len(built):,} bytes, SHA-256 {artifact_sha})"
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--manifest",
        default=str(release_tool.DEFAULT_MANIFEST),
        help="release manifest（預設 src/release.json）",
    )
    args = parser.parse_args()
    try:
        refresh(Path(args.manifest).resolve())
        return 0
    except (release_tool.ReleaseError, OSError, KeyError, TypeError, ValueError) as exc:
        print(f"FAIL source refresh：{exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
