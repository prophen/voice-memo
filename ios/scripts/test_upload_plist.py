"""Offline checks for the local upload project's build phase."""
from pathlib import Path
import plistlib
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


class UploadPlistTests(unittest.TestCase):
    @staticmethod
    def certificate(ca):
        config = f"""[req]
prompt=no
distinguished_name=dn
x509_extensions=extensions
[dn]
CN=Synthetic
[extensions]
basicConstraints=critical,CA:{ca}
"""
        return subprocess.run(["/usr/bin/openssl", "req", "-config", "/dev/stdin", "-x509",
                               "-newkey", "rsa:2048", "-nodes", "-keyout", "/dev/null", "-days", "1"],
                              input=config.encode(), capture_output=True, check=True).stdout

    @classmethod
    def setUpClass(cls):
        cls.pem = cls.certificate("TRUE")
        cls.der = subprocess.check_output(["/usr/bin/openssl", "x509", "-outform", "DER"], input=cls.pem)

    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.source = Path(directory.name) / "template.plist"
        self.source.write_bytes(plistlib.dumps({"CFBundleDisplayName": "Jar Upload Test"}))
        self.output = self.source.with_name("derived.plist")
        self.ca = self.source.with_name("public authority.pem")
        self.ca.write_bytes(self.pem)

    def build(self, **settings):
        env = dict(CONFIGURATION="Debug", PRODUCT_BUNDLE_IDENTIFIER="app.thoughtjar.uploadtest",
                   UPLOAD_TEST_CA_FILE=str(self.ca),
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
                             {"CFBundleDisplayName": "Jar Upload Test", "UploadTestOrigin": origin,
                              "UploadTestCA": self.der})
        self.assertNotIn("UploadTestOrigin", plistlib.loads(self.source.read_bytes()))

    def test_single_public_ca_only(self):
        origin = "https://192.168.1.20:8443"
        self.assertNotEqual(self.build(UPLOAD_TEST_ORIGIN=origin, UPLOAD_TEST_CA_FILE="").returncode, 0)
        self.ca.unlink()
        self.assertNotEqual(self.build(UPLOAD_TEST_ORIGIN=origin).returncode, 0)
        for invalid in [b"", b"invalid", self.certificate("FALSE"), self.pem * 2,
                        self.pem + b"-----BEGIN PRIVATE KEY-----", self.der + b"junk"]:
            self.ca.write_bytes(invalid)
            self.assertNotEqual(self.build(UPLOAD_TEST_ORIGIN=origin).returncode, 0)
            self.assertFalse(self.output.exists())
        self.ca.write_bytes(self.der)
        self.assertEqual(self.build(UPLOAD_TEST_ORIGIN=origin).returncode, 0)
        self.assertEqual(plistlib.loads(self.output.read_bytes())["UploadTestCA"], self.der)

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
