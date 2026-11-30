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

    this.outputStackLength = Math.max(1, Math.floor(Number(policyConfig.outputStackLength) || 1));
    this.outputStackLayout = policyConfig.outputStackLayout === 'channel_major' ? 'channel_major' : 'frame_major';
    this.outputChunkMode = ['use_first', 'use_last', 'execute_chunk'].includes(policyConfig.outputChunkMode)
      ? policyConfig.outputChunkMode
      : 'use_first';
    this.expectedOutputLength = this.numActions * this.outputStackLength;
    this._chunkBuffer = new Float32Array(this.expectedOutputLength);
    this._chunkStepIndex = this.outputStackLength;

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
    this._chunkBuffer.fill(0);
    this._chunkStepIndex = this.outputStackLength;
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
      let frameIdx = 0;
      const canReuseChunk = (
        this.outputStackLength > 1
        && this.outputChunkMode === 'execute_chunk'
        && this._chunkStepIndex < this.outputStackLength
      );

      if (canReuseChunk) {
        frameIdx = this._chunkStepIndex;
        this._chunkStepIndex += 1;
      } else {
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

        if (!actionData || actionData.length !== this.expectedOutputLength) {
          throw new Error(
            `Policy output "${outputName}" length ${actionData?.length ?? 0} does not match expected ${this.expectedOutputLength} (${this.numActions} joints × ${this.outputStackLength} stack)`
          );
        }

        this._chunkBuffer.set(actionData);
        if (this.outputStackLength <= 1 || this.outputChunkMode === 'use_first') {
          frameIdx = 0;
          this._chunkStepIndex = this.outputStackLength;
        } else if (this.outputChunkMode === 'use_last') {
          frameIdx = this.outputStackLength - 1;
          this._chunkStepIndex = this.outputStackLength;
        } else {
          frameIdx = 0;
          this._chunkStepIndex = 1;
        }
      }

      const clip = this.actionClip;
      for (let i = 0; i < this.numActions; i++) {
        const bufIdx = this.outputStackLayout === 'channel_major'
          ? (i * this.outputStackLength + frameIdx)
          : (frameIdx * this.numActions + i);
        const val = Number(this._chunkBuffer[bufIdx]);
        this.lastRawAction[i] = val;
        if (!Number.isFinite(val)) {
          throw new Error(`Policy "${this.policyConfig.name}" produced non-finite action at index ${bufIdx}`);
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
