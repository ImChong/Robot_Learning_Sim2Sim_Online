"""Prepare local-only G1 P0 assets from a pinned LearnSysLab source archive."""
import hashlib
import json
import shutil
import sys
import tarfile
import urllib.request
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
import torch

REV = "9c0213de26f92fa924fbf69497fc701f750b394c"
URL = f"https://codeload.github.com/learnsyslab/g1-mocap-free-box-locomanipulation/tar.gz/{REV}"
ARCHIVE_SHA256 = "7c7f3e0fc34c5885cd7aefe69713e1a33800a573b146d0cf6260f1c2ad4ee6c1"
ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / "artifacts/g1-p0"
SRC = WORK / "upstream"
OUT = WORK / "bundle"


def prepare_source():
    archive = WORK / "src.tar.gz"
    if not archive.exists():
        print(f"Downloading {URL}")
        with urllib.request.urlopen(URL, timeout=120) as res, archive.with_suffix(".part").open("wb") as dst:
            shutil.copyfileobj(res, dst)
        archive.with_suffix(".part").replace(archive)
    if hashlib.sha256(archive.read_bytes()).hexdigest() != ARCHIVE_SHA256:
        raise ValueError(f"Wrong archive checksum. Check {archive} before retrying.")
    with tarfile.open(archive) as tar:
        for entry in tar:
            name = entry.name.partition("/")[2]
            if not entry.isfile() or ".." in Path(name).parts:
                continue
            if name.startswith(("deploy/g1_box_deploy/", "deploy/policy/", "assets/mujoco/")):
                dest = SRC / name
            elif name in ("LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.md"):
                dest = OUT / name
            else:
                continue
            dest.parent.mkdir(exist_ok=True, parents=True)
            dest.write_bytes(tar.extractfile(entry).read())


class DepthActor(torch.nn.Module):
    """Export a single image tensor instead of TorchScript's List[Tensor]."""

    def __init__(self, actor):
        super().__init__()
        self.actor = actor

    def forward(self, obs, depth):
        return self.actor(obs, [depth])


@torch.no_grad()
def convert(name, size, vision=False):
    actor = torch.jit.load(str(SRC / f"deploy/policy/{name}.pt"), map_location="cpu").eval()
    model = torch.jit.script(DepthActor(actor).eval()) if vision else actor
    inputs = ["obs", "depth"] if vision else ["obs"]
    args = (torch.zeros(1, size),) + ((torch.ones(1, 1, 48, 64),) if vision else ())
    path = OUT / f"{name}.onnx"
    torch.onnx.export(torch.jit.freeze(model), args, str(path), opset_version=17, dynamo=False,
                      input_names=inputs, output_names=["action"])
    onnx.checker.check_model(str(path))
    session = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    worst = 0
    for _ in range(32):
        obs = torch.randn(1, size)
        depth = torch.rand(1, 1, 48, 64)
        expected = actor(obs, [depth]) if vision else actor(obs)
        feed = {"obs": obs.numpy()}
        if vision:
            feed["depth"] = depth.numpy()
        result = session.run(["action"], feed)[0]
        assert result.shape == (1, 29) and np.isfinite(result).all()
        diff = float(np.abs(result - expected.numpy()).max())
        assert diff < 1e-4, diff
        worst = max(worst, diff)
    print(f"{name}: 32 input pairs checked, max absolute error {worst:.3g}")
    return worst


def scene_files():
    prefix = "examples/scenes/g1_amp/assets"
    src = SRC / "assets/mujoco"
    files = {}
    for f in [*sorted(src.glob("*.xml")), *sorted((src / "meshes/g1").iterdir())]:
        rel = f.relative_to(src).as_posix()
        existing = ROOT / "public" / prefix / f.name
        if existing.is_file() and f.read_bytes() == existing.read_bytes():
            files[rel] = f"/{prefix}/{f.name}"
        else:
            (OUT / rel).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(f, OUT / rel)
            files[rel] = rel
    return files


def main():
    OUT.mkdir(exist_ok=True, parents=True)
    prepare_source()
    sys.path.insert(0, str(SRC / "deploy"))
    from g1_box_deploy import layout, locomotion, policy_io

    torch.manual_seed(188)
    torch.set_num_threads(1)
    errors = {"locomotion": convert("locomotion", 480), "policy": convert("policy", 154, True)}
    motion = policy_io.Motion(SRC / "deploy/policy/motion.npz")
    # The policy gets joint/torso references only. No per-frame box or root positions.
    order = layout.DDS_TO_ISAAC
    frames = np.hstack([motion.command, motion.anchor_quat_w, motion.pd_target[:, order]])
    assert frames.shape == (495, 91) and motion.fps == 50
    frames.astype("<f4").tofile(OUT / "frames.bin")
    cfg = {
        "revision": REV, "onnxErrors": errors, "files": scene_files(),
        "joints": layout.ISAAC_JOINT_ORDER,
        "root": [*motion.root_pos0, *motion.root_quat0],
        "box": [*motion.object_pos0, *motion.object_quat0],
        "standing": layout.DEFAULT_POS_ISAAC.tolist(),
        "walkKp": locomotion.LOCO_KP_DDS[order].tolist(),
        "walkKd": locomotion.LOCO_KD_DDS[order].tolist(),
        "boxKp": layout.KP_DDS[order].tolist(),
        "boxKd": layout.KD_DDS[order].tolist(),
        "scale": layout.ACTION_SCALE_DDS[order].tolist(),
    }
    (OUT / "config.json").write_text(json.dumps(cfg, indent=2, allow_nan=False))
    print(f"Ready in {OUT}")


if __name__ == "__main__":
    main()
