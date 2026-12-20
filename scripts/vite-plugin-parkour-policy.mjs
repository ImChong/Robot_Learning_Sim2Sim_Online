/**
 * The upstream controller is shipped only as a bundle (one line is ~10 MB).
 * Apply the same checked edits in dev and build without modifying public/.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const asset = 'parkour/dist-desktop/assets/index-BLR_wER3.js';

export function patchParkourPolicy(source) {
  function replaceOnce(before, after) {
    const start = source.indexOf(before);
    if (start < 0 || start !== source.lastIndexOf(before)) {
      throw new Error('Parkour controller changed. Review the policy patch for ' + before.slice(0, 48));
    }
    source = source.replace(before, after);
  }

  replaceOnce('this.depthLatentQueue=[])}_updateCommandState',
    'this.depthLatentQueue=[],this.latestDepth=null,this.hasInferred=false)}_updateCommandState');
  replaceOnce('console.warn("Depth backbone not available, using zeros:",A)',
    'console.warn("Depth backbone not available:",A)');
  replaceOnce('F.data.length!==32?(console.warn("Depth backbone output length mismatch:",F.data.length),null):F.data',
    'F.data');
  replaceOnce(
    'const g=this._buildObservation(A,Q);let I=null;if(this.depthSession)try{I=await this._runDepthBackbone()}catch(Y){console.warn("Depth backbone inference failed:",Y)}I&&I.length===32?this.depthLatentQueue.push(Float32Array.from(I)):this.depthLatentQueue.push(null);',
    `if(!this.depthSession || !this.latestDepth?.data?.length) return;
    const queue=this.depthLatentQueue;
    const I=await this._runDepthBackbone();
    if(queue!==this.depthLatentQueue) return;
    if(I?.length!==32 || !I.every(Number.isFinite)) throw new Error("Invalid depth features");
    const g=this._buildObservation(A,Q);
    queue.push(Float32Array.from(I));`
  );
  replaceOnce('this.latestAction.set(i.data),this.prevActions.set(i.data);',
    `if(queue!==this.depthLatentQueue) return;
    if(!i.data.every(Number.isFinite)) throw new Error("Invalid policy output");
    this.latestAction.set(i.data),this.prevActions.set(i.data);`);
  replaceOnce('this.actionScale[Y]*this.latestAction[Y]}finally{this.inFlight=!1}',
    `this.actionScale[Y]*this.latestAction[Y];
    this.hasInferred=true;this.inferenceFailed=false;
    }catch(error){
      if(!this.inferenceFailed) console.error("Policy inference error:",error);
      this.inferenceFailed=true;
    }finally{this.inFlight=!1}`);
  return source;
}

export default function parkourPolicyPlugin() {
  return {
    name: 'parkour-depth-policy',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.url?.split('?')[0] !== server.config.base + asset) return next();
        try {
          const code = await readFile(join(server.config.publicDir, asset), 'utf8');
          const patched = patchParkourPolicy(code);
          res.setHeader('Content-Type', 'text/javascript');
          res.end(patched);
        } catch (err) {
          next(err);
        }
      });
    },
    async writeBundle({ dir }) {
      const file = join(dir, asset);
      const code = await readFile(file, 'utf8');
      await writeFile(file, patchParkourPolicy(code));
    }
  };
}
