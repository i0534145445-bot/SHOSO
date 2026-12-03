#!/usr/bin/env python3
"""Entry point:  python agm_connector.py [scan|bind|time|info|battery|find|notify|listen|menu]"""
from agm_watch.cli import run

if __name__ == "__main__":
    import sys
    run(sys.argv[1:])
