#!/usr/bin/env python3
"""Build a draft from modular source edits and refresh its local pins."""
from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Any

import release as release_tool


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


def refresh(manifest_path: Path, *, replace_unreleased: bool = False) -> None:
    with release_tool.release_write_lock():
        release = release_tool.load_release_manifest(manifest_path)
        source_dir = release_tool.safe_repo_path(release["sourceDir"])
        source_manifest_path = release_tool.safe_repo_path("manifest.json", base=source_dir)
        source_manifest = release_tool.load_json(source_manifest_path)
        release_tool.check_source_identity(release, source_manifest)

        refresh_hashes(source_dir, source_manifest)
        built, _ = release_tool.build_source(source_dir, source_manifest)
        artifact = release_tool.check_release_output(release, built, replace_unreleased=replace_unreleased)
        pins = {"artifactBytes": len(built), "artifactSha256": release_tool.sha256_bytes(built)}
        source_manifest.update(pins)
        release.update(pins)
        release_tool.replace_files({
            artifact: built,
            source_manifest_path: release_tool.json_bytes(source_manifest),
            manifest_path: release_tool.json_bytes(release),
        })
    print(f"建置結果：{release['artifact']} ({len(built):,} bytes, SHA-256 {pins['artifactSha256']})")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--manifest",
        default=str(release_tool.DEFAULT_MANIFEST),
        help="release manifest（預設 src/release.json）",
    )
    parser.add_argument("--replace-unreleased", action="store_true", help="允許替換未發布的草稿")
    args = parser.parse_args()
    try:
        refresh(Path(args.manifest).absolute(), replace_unreleased=args.replace_unreleased)
        return 0
    except (release_tool.ReleaseError, OSError, KeyError, TypeError, ValueError) as exc:
        print(f"FAIL source refresh：{exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
