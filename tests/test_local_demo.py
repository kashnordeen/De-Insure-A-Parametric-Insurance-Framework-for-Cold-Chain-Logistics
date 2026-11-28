import tempfile
import unittest
from pathlib import Path
from local_demo import LocalDemoChain


class LocalDemoOwnershipTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.root = Path(self.folder.name)
        (self.root / 'contracts').mkdir()
        self.manifest = self.root / 'contracts/deployed_contract.local.json'

    def test_failed_start_never_deletes_an_external_new_manifest(self):
        chain = LocalDemoChain(self.root)
        chain.started = True
        self.manifest.write_bytes(b'external')
        chain.close()
        self.assertEqual(self.manifest.read_bytes(), b'external')

    def test_shutdown_restores_only_the_manifest_it_actually_published(self):
        self.manifest.write_bytes(b'original')
        chain = LocalDemoChain(self.root)
        chain.started = True
        chain.owned_manifest = b'owned'
        self.manifest.write_bytes(b'owned')
        chain.close()
        self.assertEqual(self.manifest.read_bytes(), b'original')

    def test_external_redeployment_during_demo_is_preserved(self):
        self.manifest.write_bytes(b'original')
        chain = LocalDemoChain(self.root)
        chain.started = True
        chain.owned_manifest = b'owned'
        self.manifest.write_bytes(b'new external deployment')
        chain.close()
        self.assertEqual(self.manifest.read_bytes(), b'new external deployment')
