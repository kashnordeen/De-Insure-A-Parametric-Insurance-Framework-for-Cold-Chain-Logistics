"""Bounded time bootstrap for explicitly selected, trusted USB device operation."""
import math
import time


def clock_message(epoch=None):
    epoch = time.time() if epoch is None else epoch
    if type(epoch) not in (int, float) or not math.isfinite(epoch) or not 1700000000 <= epoch <= 4102444800:
        raise ValueError('Host clock must have a valid Unix timestamp before bootstrapping the device')
    return f'DEINSURE_TIME {int(epoch)}\n'.encode('ascii')


def bootstrap_clock(stream, epoch=None):
    command = clock_message(epoch)
    if stream.write(command) != len(command):
        raise OSError('USB clock bootstrap was not fully written')


def clocked_serial_chunks(stream, seconds=None):
    deadline = time.monotonic() + seconds if seconds is not None else float('inf')
    last_sync = -float('inf')
    while time.monotonic() < deadline:
        if time.monotonic() - last_sync >= 5:
            bootstrap_clock(stream)
            last_sync = time.monotonic()
        chunk = stream.read(256)
        if chunk:
            yield chunk
