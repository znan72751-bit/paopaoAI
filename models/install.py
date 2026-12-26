"""Fetch or restore the exact local models used by paopaoAI (Python 3.11+)."""
from pathlib import Path
import argparse, hashlib, json, os, shutil, tempfile, urllib.request, zipfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent / "local-ai"
CHUNK = 1536 * 1024**2
TAG = "models-1"
RELEASE = "https://github.com/znan72751-bit/paopaoAI/releases/download/" + TAG + "/"
MANIFEST = "models/manifests/registry.ollama.ai/library/qwen3.5/4b"

def files(anima=True):
    spec = json.loads((HERE / "qwen3.5-4b.json").read_bytes())
    for layer in [spec["config"], *spec["layers"]]:
        sha = layer["digest"].split(":")[1]
        path = "models/blobs/sha256-" + sha
        url = "https://registry.ollama.ai/v2/library/qwen3.5/blobs/sha256:" + sha
        yield path, sha, layer["size"], url
    if anima:
        for item in json.loads((HERE / "anima.json").read_bytes()):
            yield "comfy/models/" + item["path"], item["sha256"], item["size"], item["url"]

def parts(path, size):
    name = Path(path).name
    for index, start in enumerate(range(0, size, CHUNK)):
        yield f"{name}.{index+1:02d}.zip", min(CHUNK, size-start)

def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()

def fetch(url, stream, size):
    with urllib.request.urlopen(url, timeout=120) as response:
        if response.geturl().split(":")[0] != "https":
            raise ValueError("HTTPS required")
        copy(response, stream, size)

def copy(source, target, size):
    while size > 0:
        data = source.read(min(size, 4 * 1024**2))
        if not data:
            raise ValueError("Incomplete download")
        target.write(data)
        size -= len(data)
    if source.read(1):
        raise ValueError("Unexpected trailing data")

def restore(path, sha, size, url, args):
    dest = ROOT / path
    print(path, size, flush=True)
    if dest.exists():
        if dest.stat().st_size == size and digest(dest) == sha:
            return
        raise ValueError(f"Existing model differs. Back it up first: {dest}")
    if args.check:
        raise FileNotFoundError(dest)
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as temp:
        partial = Path(temp) / "model"
        with partial.open("xb") as output:
            if size < 1024**2:
                output.write((HERE / "metadata" / sha).read_bytes())
            elif args.offline or args.release:
                for name, n in parts(path,size):
                    if args.offline:
                        z = args.offline / name
                    else:
                        z = Path(temp) / name
                        with z.open("xb") as f:
                            fetch(RELEASE + name, f, n + ZIP_OVERHEAD[name])
                    with zipfile.ZipFile(z) as archive, archive.open("payload") as data:
                        copy(data,output,n)
                    if args.release:
                        z.unlink()
            else:
                fetch(url, output, size)
        if partial.stat().st_size != size or digest(partial) != sha:
            raise ValueError(f"SHA-256 mismatch: {path}")
        partial.rename(dest)

def ensure(path, data, check):
    dest = ROOT / path
    if dest.exists():
        if dest.read_bytes() != data:
            raise ValueError(f"Different configuration already exists: {dest}")
    elif check:
        raise FileNotFoundError(dest)
    else:
        dest.parent.mkdir(parents=True, exist_ok=True)
        with dest.open("xb") as f:
            f.write(data)

def main():
    global ROOT, ZIP_OVERHEAD
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT)
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--offline", type=Path, help="Directory with release ZIPs")
    group.add_argument("--release", action="store_true", help="Use GitHub release instead of upstream")
    group.add_argument("--check", action="store_true", help="Verify only, no downloads")
    parser.add_argument("--anima", action="store_true", help="Also install Anima after reviewing Anima-LICENSE.md")
    args = parser.parse_args()
    ROOT = args.root.resolve()
    if args.release:
        ZIP_OVERHEAD=json.loads((HERE / "release-sizes.json").read_bytes())
    print((HERE / "NOTICE.txt").read_text("utf8"))
    for entry in files(args.anima):
        restore(*entry, args)
    ensure(MANIFEST, (HERE/"qwen3.5-4b.json").read_bytes(), args.check)
    if args.anima:
        base = (ROOT / "comfy/models").as_posix()
        config = {"version":"0.41.0","modelRoot":base}
        paths = {"existing_models":{"base_path":base,"diffusion_models":"diffusion_models",
                 "text_encoders":"clip\ntext_encoders","vae":"vae"}}
        for name, data in [("config.json",config), ("models.yaml",paths)]:
            ensure("comfy/"+name, json.dumps(data,ensure_ascii=False,indent=2).encode(), args.check)
    print("Verified. Runtime folder:", ROOT)

if __name__ == "__main__":
    main()
