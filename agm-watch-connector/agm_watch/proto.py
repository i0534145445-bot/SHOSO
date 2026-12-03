"""Loads the protobuf schemas that were recovered from the AGM Nexus APK.

The schemas are shipped as a compiled FileDescriptorSet (agm_protos.desc), so
no `protoc` is needed on the user's PC - only the `protobuf` pip package.

Two schema families exist in the app:
  * "wear"    (no package)  -> used by the *Apricot* protocol (BLE GATT 16186f00)
  * "SA.*"    (package SA)  -> used by the *Berry* protocol (Bluetooth Classic SPP)
"""
from __future__ import annotations

import os
import sys

from google.protobuf import descriptor_pb2, descriptor_pool, text_format

try:  # protobuf >= 4.21
    from google.protobuf.message_factory import GetMessageClass as _get_cls
except ImportError:  # pragma: no cover - old protobuf
    from google.protobuf import message_factory as _mf

    _factory = _mf.MessageFactory()

    def _get_cls(desc):
        return _factory.GetPrototype(desc)


def _desc_path() -> str:
    # Works both from source and from a PyInstaller one-file exe.
    base = getattr(sys, "_MEIPASS", os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    return os.path.join(base, "agm_protos.desc")


def _build_pool() -> descriptor_pool.DescriptorPool:
    with open(_desc_path(), "rb") as fh:
        fds = descriptor_pb2.FileDescriptorSet.FromString(fh.read())
    pool = descriptor_pool.DescriptorPool()
    pending = list(fds.file)
    added: set[str] = set()
    while pending:
        progressed = False
        for f in list(pending):
            if all(d in added for d in f.dependency):
                pool.Add(f)
                added.add(f.name)
                pending.remove(f)
                progressed = True
        if not progressed:
            raise RuntimeError("Unresolvable proto deps: %s" % [f.name for f in pending])
    return pool


POOL = _build_pool()


def msg(full_name: str):
    """Return the generated message class for e.g. 'SA.SEWear' or 'SEWear'."""
    return _get_cls(POOL.FindMessageTypeByName(full_name))


# Apricot (BLE) top-level message
ApricotWear = msg("SEWear")
# Berry (SPP) top-level message
BerryWear = msg("SA.SEWear")


def to_text(m) -> str:
    try:
        return text_format.MessageToString(m, as_utf8=True).strip() or "<empty>"
    except Exception:  # pragma: no cover
        return str(m)


def parse_partial(cls, data: bytes):
    """Parse ignoring missing `required` fields (the watch sometimes omits them)."""
    m = cls()
    m.MergeFromString(data)  # does not enforce `required`
    return m


def serialize(m) -> bytes:
    return m.SerializePartialToString()
