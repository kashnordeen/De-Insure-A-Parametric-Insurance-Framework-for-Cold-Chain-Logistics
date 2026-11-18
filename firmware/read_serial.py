"""Compatibility entry point for the bounded signed-telemetry monitor."""
import sys

if __package__:
    from .device_preflight import main
else:
    from device_preflight import main

if __name__ == "__main__":
    raise SystemExit(main(["--monitor", *sys.argv[1:]]))
