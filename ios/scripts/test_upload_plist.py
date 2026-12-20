"""Offline checks for the local upload project's build phase."""
from pathlib import Path
import plistlib
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


class UploadPlistTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.source = Path(directory.name) / "template.plist"
        self.source.write_bytes(plistlib.dumps({"CFBundleDisplayName": "Jar Upload Test"}))
        self.output = self.source.with_name("derived.plist")

    def build(self, **settings):
        env = dict(CONFIGURATION="Debug", PRODUCT_BUNDLE_IDENTIFIER="app.thoughtjar.uploadtest",
                   SWIFT_ACTIVE_COMPILATION_CONDITIONS="DEBUG LOCAL_UPLOAD")
        env.update(settings)
        return subprocess.run([sys.executable, Path(__file__).with_name("upload-test-plist.py"),
                               self.source, self.output], env=env, capture_output=True)

    def test_private_https_only(self):
        for host in ["192.168.1.20:8443", "10.1.2.3", "172.16.1.1:443", "172.31.1.2"]:
            origin = "https://" + host
            result = self.build(UPLOAD_TEST_ORIGIN=origin)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(plistlib.loads(self.output.read_bytes()),
                             {"CFBundleDisplayName": "Jar Upload Test", "UploadTestOrigin": origin})
        self.assertNotIn("UploadTestOrigin", plistlib.loads(self.source.read_bytes()))

    def test_missing_or_wrong_origin(self):
        self.assertNotEqual(self.build().returncode, 0)
        for origin in ["", "https://thoughtjar.app", "http://10.0.0.1", "https://127.0.0.1",
                       "https://172.32.1.1", "https://192.168.1.999", "https://192.168.1.2.invalid",
                       "https://user@10.0.0.1", "https://10.0.0.1/path", "https://10.0.0.1?x",
                       "https://10.0.0.1#x", "https://10.0.0.1:65536", "https://10.0.0.1:0"]:
            with self.subTest(origin=origin):
                self.assertNotEqual(self.build(UPLOAD_TEST_ORIGIN=origin).returncode, 0)
                self.assertFalse(self.output.exists())

    def test_wrong_target(self):
        for settings in [{"CONFIGURATION": "Release"}, {"PRODUCT_BUNDLE_IDENTIFIER": "app.thoughtjar.ios"},
                         {"SWIFT_ACTIVE_COMPILATION_CONDITIONS": "DEBUG"},
                         {"SWIFT_ACTIVE_COMPILATION_CONDITIONS": "DEBUG LOCAL_UPLOAD LOCAL_PIP"}]:
            result = self.build(UPLOAD_TEST_ORIGIN="https://10.1.2.3", **settings)
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse(self.output.exists())


if __name__ == "__main__":
    unittest.main()
