"""Verify failure handling and immutable release bytes in disposable fixtures."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import release
import refresh_source


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(json.dumps(data).encode("utf-8"))


class ReleaseToolingTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="lighting-release-test-")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.manifest = self.root / "src/release.json"
        self.addCleanup(patch.stopall)
        patch.object(release, "ROOT", self.root).start()
        patch.object(release, "DEFAULT_MANIFEST", self.manifest).start()
        self.html = (
            '<script id="layout-document" type="application/json">'
            + release.encode_document("<p>Fixture\r\n</p>")
            + '</script>\n<script data-project-bundle data-project-module="layout/a.js">'
            'let a = 1;\r\n</script>\n'
        ).encode()
        self.artifact, self.source, self.metadata = self.make_version("4.31", self.manifest)
        write_json(self.root / "src/published-releases.json", {
            "4.31": {"artifact": self.metadata["artifact"], "sha256": release.sha256_bytes(self.html)},
        })
        self.bootstrap(self.manifest)

    def make_version(self, version, manifest):
        artifact = self.root / f"app/lighting-layout-v{version}-fixture.html"
        source = self.root / f"src/releases/v{version}"
        artifact.parent.mkdir(exist_ok=True)
        artifact.write_bytes(self.html)
        metadata = {
            "schemaVersion": 1, "version": version, "artifact": artifact.relative_to(self.root).as_posix(),
            "artifactSha256": release.sha256_bytes(self.html), "artifactBytes": len(self.html),
            "sourceDir": source.relative_to(self.root).as_posix(), "latestEntry": "app/latest.html",
            "rootEntry": "index.html", "requiredDocuments": ["layout"],
        }
        write_json(manifest, metadata)
        return artifact, source, metadata

    def bootstrap(self, manifest, force=False):
        return release.command_bootstrap(argparse.Namespace(manifest=str(manifest), force=force))

    def draft_edit(self):
        manifest = self.root / "src/release-v4.32.json"
        artifact, source, _ = self.make_version("4.32", manifest)
        self.bootstrap(manifest)
        (source / "modules/layout/a.js").write_bytes(b"let a = 2;\n")
        return artifact, source / "manifest.json", manifest

    def test_bootstrap_keeps_mixed_newlines_and_requires_force(self):
        self.assertEqual(release.build_source(self.source)[0], self.html)
        with self.assertRaises(release.ReleaseError):
            self.bootstrap(self.manifest)
        self.assertEqual(release.build_source(self.source)[0], self.html)

    def test_windows_git_preserves_mixed_line_endings_on_checkout(self):
        attrs = Path(__file__).resolve().parents[1] / ".gitattributes"
        (self.root / ".gitattributes").write_bytes(attrs.read_bytes())
        env = {**os.environ, "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull}

        def git(*args):
            return subprocess.check_output(["git", *args], cwd=self.root, env=env)

        git("init", "-q")
        git("config", "core.autocrlf", "true")
        git("config", "core.hooksPath", ".git/hooks")
        paths = [self.source / "modules/layout/a.js", self.artifact]
        relative = [path.relative_to(self.root).as_posix() for path in paths]
        original = [path.read_bytes() for path in paths]
        git("add", "--", ".gitattributes", *relative)
        self.assertEqual([git("show", ":" + name) for name in relative], original)
        git("-c", "user.name=Release Test", "-c", "user.email=release@example.invalid",
            "-c", "commit.gpgsign=false", "commit", "-qm", "mixed line endings")
        git("clone", "-q", "-c", "core.autocrlf=false", ".", "clone")
        self.assertEqual([(self.root / "clone" / name).read_bytes() for name in relative], original)

    def test_failed_validation_leaves_previous_source(self):
        sentinel = self.source / "local-edit"
        sentinel.write_bytes(b"keep me")
        write_json(self.manifest, {**self.metadata, "artifactSha256": "0" * 64})
        with self.assertRaises(release.ReleaseError):
            self.bootstrap(self.manifest, force=True)
        self.assertEqual(sentinel.read_bytes(), b"keep me")

    def test_bootstrap_restores_source_when_install_fails(self):
        sentinel = self.source / "local-edit"
        sentinel.write_bytes(b"keep me")
        replace = os.replace

        def fail_install(old, new):
            if Path(old).name == "new" and Path(new) == self.source:
                raise OSError("injected install failure")
            return replace(old, new)

        with patch("release.os.replace", side_effect=fail_install), self.assertRaises(OSError):
            self.bootstrap(self.manifest, force=True)
        self.assertEqual(sentinel.read_bytes(), b"keep me")

    def test_build_rejects_wrong_version_or_output_directory(self):
        for changes in ({"version": "4.32"}, {"artifact": "AGENTS.md"},
                        {"artifact": "app/nested/lighting-layout-v4.31-fixture.html"}):
            with self.subTest(changes=changes):
                write_json(self.manifest, {**self.metadata, **changes})
                args = argparse.Namespace(manifest=str(self.manifest), check=False, replace_unreleased=True)
                with self.assertRaises(release.ReleaseError):
                    release.command_build(args)
                self.assertEqual(self.artifact.read_bytes(), self.html)

    def test_refresh_rejects_overwriting_published_version(self):
        (self.source / "modules/layout/a.js").write_bytes(b"let a = 2;\n")
        paths = [self.artifact, self.manifest, self.source / "manifest.json"]
        original = [path.read_bytes() for path in paths]
        with self.assertRaises(release.ReleaseError):
            refresh_source.refresh(self.manifest, replace_unreleased=True)
        self.assertEqual([path.read_bytes() for path in paths], original)

    def test_draft_replace_requires_explicit_permission(self):
        artifact, _, manifest = self.draft_edit()
        with self.assertRaises(release.ReleaseError):
            refresh_source.refresh(manifest)
        self.assertEqual(artifact.read_bytes(), self.html)
        refresh_source.refresh(manifest, replace_unreleased=True)
        self.assertIn(b"let a = 2;", artifact.read_bytes())
        self.assertEqual(self.artifact.read_bytes(), self.html)

    def test_refresh_rolls_back_on_later_write_failure(self):
        paths = self.draft_edit()
        original = [path.read_bytes() for path in paths]
        replace = os.replace

        def fail_manifest(old, new):
            if Path(new) == paths[2] and Path(old).suffix == ".new":
                raise OSError("injected commit failure")
            return replace(old, new)

        with patch("release.os.replace", side_effect=fail_manifest), self.assertRaises(OSError):
            refresh_source.refresh(paths[2], replace_unreleased=True)
        self.assertEqual([path.read_bytes() for path in paths], original)


if __name__ == "__main__":
    unittest.main(verbosity=2)
