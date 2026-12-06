#!/usr/bin/env python3
"""Copy only compiled .bin files into a separate download directory."""
import argparse
import shutil
from pathlib import Path


def package_bins(source, destination):
    source, destination = Path(source).resolve(), Path(destination).resolve()
    if not source.is_dir():
        raise ValueError("Build output directory not found")
    if destination == source or destination.is_relative_to(source) or source.is_relative_to(destination):
        raise ValueError("Source and destination must be separate directories")
    if destination.exists() and any(destination.iterdir()):
        raise ValueError("Destination must be empty")
    files = sorted(p for p in source.rglob("*.bin") if p.is_file())
    if not files:
        raise ValueError("No BIN files found")
    for path in files:
        if path.is_symlink() or not path.resolve().is_relative_to(source):
            raise ValueError("BIN symlinks outside the build tree are not supported")
    destination.mkdir(parents=True, exist_ok=True)
    result = []
    for path in files:
        target = destination / path.relative_to(source)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(path, target)
        result.append(target)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    files = package_bins(args.source, args.destination)
    print(f"Packaged {len(files)} BIN files")


if __name__ == "__main__":
    main()
