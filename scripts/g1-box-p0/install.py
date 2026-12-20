"""Package the verified local export as a self-hosted built-in demo."""
import json
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BUNDLE = ROOT / "artifacts/g1-p0/bundle"
SCENES = ROOT / "public/examples/scenes"
SCENE = SCENES / "g1_box"
CHECKPOINT = ROOT / "public/examples/checkpoints/g1/box"
BASE = "./examples/checkpoints/g1/box/"


def main():
    config = json.loads((BUNDLE / "config.json").read_text())
    CHECKPOINT.mkdir(exist_ok=True, parents=True)
    for file in ("policy.onnx", "locomotion.onnx", "frames.bin", "NOTICE", "LICENSE", "THIRD_PARTY_NOTICES.md"):
        shutil.copyfile(BUNDLE / file, CHECKPOINT / file)

    robot = "g1_29dof_dummyhands.xml"
    xml = (BUNDLE / robot).read_text().replace(' meshdir="meshes/g1"', '')
    (SCENE / "assets").mkdir(exist_ok=True, parents=True)
    for path, source in config.pop("files").items():
        if path == robot:
            continue
        if path.endswith(".xml"):
            shutil.copyfile(BUNDLE / path, SCENE / path)
            continue
        name = Path(path).name
        if source.startswith("/examples/scenes/g1_amp/assets/"):
            dest = "../g1_amp/assets/" + name
        else:
            dest = "assets/" + name
            if path.endswith(".obj"):
                (SCENE / dest).write_bytes((BUNDLE / path).read_bytes().rstrip(b"\r\n") + b"\n")
            else:
                shutil.copyfile(BUNDLE / path, SCENE / dest)
        xml = xml.replace(f'file="{name}"', f'file="{dest}"')
    notice = "<!-- Adapted from LearnSysLab for Sim2Sim Online. Only mesh paths changed. See ../../checkpoints/g1/box/NOTICE. -->"
    (SCENE / robot).write_text(notice + "\n" + "\n".join(line.rstrip() for line in xml.splitlines()) + "\n")
    subprocess.run([sys.executable, str(SCENES / "generate_index.py")], check=True)

    config.update({
        "runner": "g1_box",
        "onnx": {"path": BASE + "policy.onnx"},
        "locomotionPath": BASE + "locomotion.onnx",
        "referencePath": BASE + "frames.bin",
        "view": {"cameraPosition": [0.4, 1.67, 3.31], "target": [-0.26, 0.52, 0.25],
                 "followHeight": 0.54, "minDistance": 0.65, "maxPolarAngle": 1.51},
    })
    (CHECKPOINT / "config.json").write_text(json.dumps(config, indent=2, allow_nan=False) + "\n")


if __name__ == "__main__":
    main()
