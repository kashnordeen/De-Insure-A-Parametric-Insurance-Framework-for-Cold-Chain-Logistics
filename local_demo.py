"""Own a temporary local test chain and restore the prior deployment on exit."""
import json
import os
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path


class LocalDemoChain:
    def __init__(self, root):
        self.root = Path(root)
        self.manifest = self.root / 'contracts/deployed_contract.local.json'
        self.original = self.manifest.read_bytes() if self.manifest.exists() else None
        self.process = None
        self.log = None
        self.started = False
        self.owned_manifest = None
        self.folder = None

    def start(self):
        with socket.socket() as probe:
            probe.settimeout(.5)
            result = probe.connect_ex(('127.0.0.1', 8545))
            if result == 0:
                raise RuntimeError('Port 8545 is occupied. Close that node yourself or omit --demo-chain; no existing service was changed.')
            if result in (13, 10013):
                raise RuntimeError('This environment cannot access the local chain port. Run the launcher from your normal terminal.')
        node = shutil.which('node')
        cli = self.root / 'contracts/node_modules/hardhat/internal/cli/cli.js'
        if not node or not cli.is_file():
            raise RuntimeError('Install contracts/ packages before using --demo-chain.')
        folder = self.root / '.local-appdata' / f'demo-chain-{time.time_ns()}'
        self.folder = folder
        folder.mkdir(parents=True)
        self.log = (folder / 'hardhat.log').open('w', encoding='utf-8')
        environment = {**os.environ, 'APPDATA': str(self.root / '.local-appdata'),
                       'LOCALAPPDATA': str(self.root / '.local-appdata'), 'HARDHAT_DISABLE_TELEMETRY_PROMPT': 'true',
                       'HARDHAT_NETWORK': 'localhost', 'DEINSURE_LOCAL_MANIFEST_OUTPUT': str(folder / 'deployment.json')}
        flags = subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0
        try:
            self.process = subprocess.Popen([node, str(cli), 'node', '--hostname', '127.0.0.1', '--port', '8545'],
                                            cwd=self.root / 'contracts', env={**environment, 'HARDHAT_NETWORK': 'hardhat'}, stdout=self.log,
                                            stderr=subprocess.STDOUT, creationflags=flags)
            self.started = True
            deadline = time.monotonic() + 30
            while True:
                if self.process.poll() is not None:
                    raise RuntimeError('The owned local test node stopped during startup.')
                try:
                    request = urllib.request.Request('http://127.0.0.1:8545',
                        data=b'{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}',
                        headers={'Content-Type': 'application/json'})
                    with urllib.request.urlopen(request, timeout=1) as response:
                        if int(json.load(response)['result'], 16) != 31337:
                            raise RuntimeError('Expected local chain 31337.')
                    break
                except OSError:
                    if time.monotonic() > deadline:
                        raise RuntimeError('Local chain startup timed out; inspect the private Hardhat log.')
                    time.sleep(.2)
            subprocess.run([node, str(cli), 'compile'],
                           cwd=self.root / 'contracts', env=environment, stdout=self.log,
                           stderr=subprocess.STDOUT, creationflags=flags, check=True, timeout=90)
            subprocess.run([node, '-r', 'hardhat/register', 'scripts/deploy.js'],
                           cwd=self.root / 'contracts', env=environment, stdout=self.log,
                           stderr=subprocess.STDOUT, creationflags=flags, check=True, timeout=90)
            content = (folder / 'deployment.json').read_bytes()
            current = self.manifest.read_bytes() if self.manifest.exists() else None
            if current != self.original:
                raise RuntimeError('The deployment manifest changed during startup; preserving the external change.')
            with tempfile.NamedTemporaryFile(dir=self.manifest.parent, prefix='.deinsure-manifest-', suffix='.tmp', delete=False) as stream:
                temporary = Path(stream.name)
                stream.write(content)
            try:
                os.replace(temporary, self.manifest)
                self.owned_manifest = content
            finally:
                temporary.unlink(missing_ok=True)
            print('Fresh local test policy deployed in Created state. Fund and activate it through the wallet UI.', flush=True)
        except BaseException:
            self.close()
            raise

    def close(self):
        if self.process and self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait(timeout=5)
        if self.log:
            self.log.close()
        if self.started:
            if self.owned_manifest is None:
                self.started = False
                return  # Startup never published an owned manifest; preserve every existing file.
            if self.owned_manifest is not None and (not self.manifest.exists() or self.manifest.read_bytes() != self.owned_manifest):
                print('The deployment manifest was changed outside this launcher; preserving that change.', flush=True)
                self.started = False
                return
            if self.original is None:
                self.manifest.unlink(missing_ok=True)
            else:
                self.manifest.write_bytes(self.original)
            self.started = False
