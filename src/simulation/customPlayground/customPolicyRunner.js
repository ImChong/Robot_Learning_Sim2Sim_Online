import * as ort from 'onnxruntime-web/wasm';
import { CustomObsAssembler } from './customObsEngine.js';

export class CustomPolicyRunner {
  constructor(policyConfig, onnxInfo, options = {}) {
    this.policyConfig = policyConfig;
    this.onnxInfo = onnxInfo;
    this.assembler = new CustomObsAssembler(policyConfig);
    this.numActions = this.assembler.numActions;

    this.inputTensorName = policyConfig.inputTensorName || onnxInfo?.primaryInputName || 'obs';
    this.outputTensorName = policyConfig.outputTensorName || onnxInfo?.primaryOutputName || 'actions';

    const inputInfo = onnxInfo?.inputs?.find((i) => i.name === this.inputTensorName) ?? onnxInfo?.inputs?.[0];
    this.inputRank = Array.isArray(inputInfo?.shape) && inputInfo.shape.length === 1 ? 1 : 2;

    this.actionClip = typeof policyConfig.actionClip === 'number' && Number.isFinite(policyConfig.actionClip)
      ? Math.abs(policyConfig.actionClip)
      : 10.0;

    this.defaultJointPos = new Float32Array(
      policyConfig.jointMappings.map((j) => Number(j.defaultPos) || 0)
    );
    this.actionScale = new Float32Array(
      policyConfig.jointMappings.map((j) => (Number.isFinite(Number(j.actionScale)) ? Number(j.actionScale) : 1.0))
    );
    this.actionOffset = new Float32Array(
      policyConfig.jointMappings.map((j) => Number(j.actionOffset) || 0)
    );

    this.session = options.session ?? null;
    this._ownedSession = false;
    this._inputTensor = null;
    this._inputTensorDim = 0;

    this.lastRawAction = new Float32Array(this.numActions);
    this.lastClippedAction = new Float32Array(this.numActions);
    this.targetJointPos = new Float32Array(this.numActions);
    this.stepCount = 0;
    this.isInferencing = false;
  }

  async init(onnxBytes, sessionCache = null, cacheKey = null) {
    if (!this.session) {
      if (sessionCache && cacheKey && sessionCache.has(cacheKey)) {
        this.session = sessionCache.get(cacheKey);
        this._ownedSession = false;
      } else {
        if (!onnxBytes) {
          throw new Error(`Missing ONNX bytes for policy "${this.policyConfig.name}"`);
        }
        const session = await ort.InferenceSession.create(onnxBytes.slice().buffer, {
          executionProviders: ['wasm'],
          graphOptimizationLevel: 'all'
        });
        this.session = session;
        if (sessionCache && cacheKey) {
          sessionCache.set(cacheKey, session);
          this._ownedSession = false;
        } else {
          this._ownedSession = true;
        }
      }
    }
    this.reset();
  }

  async release() {
    while (this.isInferencing) {
      await new Promise((r) => setTimeout(r, 10));
    }
    if (this._ownedSession && this.session && typeof this.session.release === 'function') {
      try {
        await this.session.release();
      } catch (err) {
        console.warn('CustomPolicyRunner session release warning:', err);
      }
    }
    this.session = null;
  }

  reset(state = null, options = {}) {
    this.lastRawAction.fill(0);
    this.lastClippedAction.fill(0);
    if (options.keepLastAction && options.previousActions) {
      for (let i = 0; i < Math.min(this.numActions, options.previousActions.length); i++) {
        this.lastClippedAction[i] = options.previousActions[i];
      }
      this.assembler.lastActions.set(this.lastClippedAction);
    }
    this.targetJointPos.set(this.defaultJointPos);
    this.assembler.reset(state, options);
    this._inputTensor = null;
    this._inputTensorDim = 0;
  }

  triggerPhase() {
    this.assembler.triggerPhase();
  }

  _getOrCreateTensor(obsVector) {
    const dim = obsVector.length;
    if (!this._inputTensor || this._inputTensorDim !== dim) {
      const dims = this.inputRank === 1 ? [dim] : [1, dim];
      this._inputTensor = new ort.Tensor('float32', obsVector, dims);
      this._inputTensorDim = dim;
    }
    return this._inputTensor;
  }

  async step(state, controlDt = 0.02) {
    if (this.isInferencing || !this.session) {
      return null;
    }
    this.isInferencing = true;
    try {
      const obsVector = this.assembler.compute(state);
      const tensor = this._getOrCreateTensor(obsVector);

      const inputName = this.session.inputNames.includes(this.inputTensorName)
        ? this.inputTensorName
        : this.session.inputNames[0];
      const outputName = this.session.outputNames.includes(this.outputTensorName)
        ? this.outputTensorName
        : this.session.outputNames[0];

      const outputs = await this.session.run({ [inputName]: tensor });
      const actionTensor = outputs[outputName];
      const actionData = actionTensor?.data;

      if (!actionData || actionData.length !== this.numActions) {
        throw new Error(
          `Policy output "${outputName}" length ${actionData?.length ?? 0} does not match mapped joint count ${this.numActions}`
        );
      }

      this.lastRawAction.set(actionData);
      const clip = this.actionClip;
      for (let i = 0; i < this.numActions; i++) {
        const val = Number(actionData[i]);
        if (!Number.isFinite(val)) {
          throw new Error(`Policy "${this.policyConfig.name}" produced non-finite action at index ${i}`);
        }
        const clipped = clip > 0 ? Math.max(-clip, Math.min(clip, val)) : val;
        this.lastClippedAction[i] = clipped;
        this.targetJointPos[i] = this.defaultJointPos[i] + this.actionScale[i] * clipped + this.actionOffset[i];
      }

      this.assembler.recordAction(this.lastClippedAction);
      this.assembler.advancePhase(controlDt);
      this.stepCount += 1;
      return this.targetJointPos;
    } finally {
      this.isInferencing = false;
    }
  }
}
