"""Start the local telemetry API and dashboard, checking each service first."""

import argparse
import os
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path


ROOT = Path(__file__).resolve().parent
PYTHON = ROOT / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
API_BASE_URL = f"http://127.0.0.1:{int(os.getenv('DEINSURE_API_PORT', '5001'))}"
API_URL = API_BASE_URL + "/health"
DASHBOARD_URL = "http://127.0.0.1:5173/"


def wait_for(url, process, seconds=20):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError(f"Service exited with code {process.returncode}: {url}")
        try:
            with urllib.request.urlopen(url, timeout=1) as response:
                if response.status == 200:
                    return
        except (OSError, urllib.error.URLError):
            time.sleep(0.3)
    raise RuntimeError(f"Service did not become ready: {url}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--serial-port", help="Use signed USB telemetry instead of AWS IoT")
    parser.add_argument("--demo-chain", action="store_true", help="Own a fresh local test chain and wallet-ready policy; restores the previous manifest on exit")
    args = parser.parse_args()
    python = str(PYTHON if PYTHON.is_file() else sys.executable)
    node = shutil.which("node")
    if not node:
        raise RuntimeError("Node.js is missing. Install it before starting the dashboard.")
    if not (ROOT / "dashboard" / "node_modules" / "vite").is_dir():
        raise RuntimeError("Dashboard packages are missing. Run npm install in dashboard/.")
    check = subprocess.run([python, "-B", "-c", "import torch, web3, paho.mqtt.client, cryptography"],
                           capture_output=True, text=True)
    if check.returncode:
        raise RuntimeError("Python packages are missing. Install ml/requirements.txt, web3, and cryptography into .venv.\n" + check.stderr)
    if args.serial_port:
        check = subprocess.run([python, "-B", "-c", "import serial"], capture_output=True, text=True)
        if check.returncode:
            raise RuntimeError("USB telemetry requires firmware/requirements.txt in the project environment")
    processes = []
    chain = None
    try:
        if args.demo_chain:
            from local_demo import LocalDemoChain
            chain = LocalDemoChain(ROOT)
            chain.start()
        api_command = [python, "-B", str(ROOT / "ml" / "oracle_aws.py")]
        if args.serial_port:
            api_command += ["--serial-port", args.serial_port]
        api_environment = {**os.environ, **({"EVM_RPC_URL": "http://127.0.0.1:8545"} if args.demo_chain else {})}
        if chain and 'DEINSURE_DB_PATH' not in os.environ:
            api_environment['DEINSURE_DB_PATH'] = str(chain.folder / 'telemetry.db')
        api = subprocess.Popen(api_command, cwd=ROOT, env=api_environment)
        processes.append(api)
        wait_for(API_URL, api)
        print(f"Telemetry API ready: {API_URL}", flush=True)
        dashboard = subprocess.Popen(
            [node, str(ROOT / "dashboard" / "node_modules" / "vite" / "bin" / "vite.js"),
             "--host", "127.0.0.1", "--port", "5173", "--strictPort"],
            cwd=ROOT / "dashboard", env={**os.environ, "VITE_API_BASE_URL": API_BASE_URL},
        )
        processes.append(dashboard)
        wait_for(DASHBOARD_URL, dashboard)
        print(f"Dashboard ready: {DASHBOARD_URL}", flush=True)
        if not args.no_browser:
            webbrowser.open(DASHBOARD_URL)
        while all(process.poll() is None for process in processes):
            time.sleep(0.5)
        raise RuntimeError("A local service stopped unexpectedly")
    finally:
        for process in reversed(processes):
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=5)
        if chain:
            chain.close()


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, OSError, subprocess.SubprocessError, KeyboardInterrupt) as error:
        if str(error):
            print(f"Startup stopped: {error}", file=sys.stderr)
        sys.exit(1 if not isinstance(error, KeyboardInterrupt) else 0)
