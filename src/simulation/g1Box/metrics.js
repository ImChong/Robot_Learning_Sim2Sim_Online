// Measurements only. None of the contact or object state is an actor input.
// Fixed destination in the reference motion's MuJoCo world frame (metres).
export const DROP_ZONE = { x: -1, y: -0.8, radius: 0.25 };
const distance = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);

export class CarryMetrics {
  constructor(sim) {
    this.sim = sim;
    this.lift = this.peak = this.carry = this.travel = 0;
    this.bothTicks = this.settledTicks = 0;
    this.grasp = null;
    this.rest = null;
    this.start = sim.data.qpos.slice(sim.boxAdr, sim.boxAdr + 3);
  }

  update() {
    const { data, boxAdr, boxGeom, rootAdr, hand, floorGeom } = this.sim;
    const pos = data.qpos;
    if (!pos.every(Number.isFinite)) throw new Error('Non-finite MuJoCo state');
    const box = pos.subarray(boxAdr, boxAdr + 7);
    const root = pos.subarray(rootAdr, rootAdr + 7);
    let left = false, right = false, floor = false;
    const contacts = data.contact;
    for (let i = 0; i < data.ncon; ++i) {
      const c = contacts.get(i);
      const g = c.geom1 === boxGeom ? c.geom2 : c.geom2 === boxGeom ? c.geom1 : -1;
      floor ||= g === floorGeom;
      left ||= hand.get(g) === 'left';
      right ||= hand.get(g) === 'right';
      c.delete();
    }
    contacts.delete();
    this.left = left;
    this.right = right;
    this.floor = floor;
    this.lift = Math.max(0, box[2] - this.start[2]);
    this.peak = Math.max(this.lift, this.peak);
    if (!floor && left && right && this.lift > 0.1) {
      this.bothTicks++;
      this.grasp ??= { box: box.slice(0, 2), root: root.slice(0, 2) };
      const d = distance(box, this.grasp.box);
      if (d > this.carry) {
        this.carry = d;
        this.travel = distance(root, this.grasp.root);
      }
    }
    if (floor) this.grasp = null;
    this.offset = distance(box, this.start);
    this.toGoal = Math.hypot(box[0] - DROP_ZONE.x, box[1] - DROP_ZONE.y);
    this.height = root[2];
    this.upright = 1 - 2*(box[4]**2 + box[5]**2) > 0.98;
    this.standing = this.height > 0.70 && 1 - 2*(root[4]**2 + root[5]**2) > 0.9;
    if (floor && !left && !right && this.standing && this.upright && this.carry > 0 && this.toGoal <= DROP_ZONE.radius) {
      if (!this.rest || distance(box, this.rest) > 0.01) {
        this.rest = box.slice(0, 2);
        this.settledTicks = 0;
      }
      this.settledTicks++;
    } else {
      this.rest = null;
      this.settledTicks = 0;
    }
  }

  result() {
    const { stats, depthFrames, tick, duration } = this.sim;
    return {
      passed: !this.sim.failed && tick === duration && stats.box === 495 && stats.walk === 199 && depthFrames === 443 && this.bothTicks >= 50 &&
        this.peak > 0.3 && this.carry > 1 && this.travel > 1 && this.offset > 1 && this.settledTicks >= 50,
      peakLift: this.peak, heldBoxXY: this.carry, heldRobotXY: this.travel,
      finalBoxXY: this.offset, distanceToGoal: this.toGoal, finalPelvisZ: this.height, standing: this.standing,
      boxUpright: this.upright, bothHandsSeconds: this.bothTicks / 50,
      settledSeconds: this.settledTicks / 50, depthFrames, ...stats
    };
  }
}
