"""Logged-in firmware query without storing credentials in a public repo.

1. The runner generates a one-time RSA key and commits ONLY the public key to .agm/pubkey-<run>.pem
2. The operator encrypts {"email","password"} with it (RSA-OAEP-SHA256) and commits .agm/creds-<run>.enc
3. The runner (the only holder of the private key, which dies with the job) decrypts, masks the values,
   logs in like the app and asks the official server for the firmware (tools/fetch_firmware.py).
"""
import base64
import json
import os
import subprocess
import sys
import time

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa

RUN = os.environ.get("GITHUB_RUN_ID", "local")
BRANCH = os.environ.get("GITHUB_REF_NAME", "")
ROOT = subprocess.check_output(["git", "rev-parse", "--show-toplevel"], text=True).strip()


def git(*a, check=True):
    return subprocess.run(["git", "-C", ROOT, *a], check=check, capture_output=True, text=True)


def main():
    dev = sys.argv[1] if len(sys.argv) > 1 else "50073"
    ver = sys.argv[2] if len(sys.argv) > 2 else "1.0.44"
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pem = key.public_key().public_bytes(serialization.Encoding.PEM,
                                        serialization.PublicFormat.SubjectPublicKeyInfo)
    pub_rel = f".agm/pubkey-{RUN}.pem"
    os.makedirs(os.path.join(ROOT, ".agm"), exist_ok=True)
    open(os.path.join(ROOT, pub_rel), "wb").write(pem)
    git("config", "user.name", "github-actions[bot]")
    git("config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com")
    git("add", pub_rel)
    git("commit", "-m", f"agm: one-time public key for run {RUN} [skip ci]")
    for _ in range(5):
        if git("push", "origin", f"HEAD:{BRANCH}", check=False).returncode == 0:
            break
        git("pull", "--rebase", "origin", BRANCH, check=False)
    print(f"public key published: {pub_rel}", flush=True)

    enc_rel = f".agm/creds-{RUN}.enc"
    deadline = time.time() + 20 * 60
    blob = None
    while time.time() < deadline:
        git("fetch", "-q", "origin", BRANCH, check=False)
        r = git("show", f"FETCH_HEAD:{enc_rel}", check=False)
        if r.returncode == 0 and r.stdout.strip():
            blob = r.stdout.strip()
            break
        time.sleep(10)
    if not blob:
        print("::warning title=agm-account::no credentials received in time")
        return 1
    creds = json.loads(key.decrypt(base64.b64decode(blob), padding.OAEP(
        mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None)))
    del key
    for v in (creds["email"], creds["password"]):
        print(f"::add-mask::{v}", flush=True)
    env = dict(os.environ, AGM_EMAIL=creds["email"], AGM_PASSWORD=creds["password"])
    here = os.path.dirname(os.path.abspath(__file__))
    rc = subprocess.call([sys.executable, os.path.join(here, "fetch_firmware.py"), dev, ver,
                          os.path.join(here, "..", "fw_out")], env=env)
    # clean up the handoff files (ciphertext is useless now: the private key is gone)
    git("fetch", "-q", "origin", BRANCH, check=False)
    git("reset", "-q", "--hard", "FETCH_HEAD", check=False)
    git("rm", "-q", "--ignore-unmatch", pub_rel, enc_rel, check=False)
    git("commit", "-m", f"agm: remove handoff files of run {RUN} [skip ci]", check=False)
    git("push", "origin", f"HEAD:{BRANCH}", check=False)
    return rc


if __name__ == "__main__":
    sys.exit(main())
