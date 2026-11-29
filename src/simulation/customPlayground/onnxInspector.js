import { parseOnnxArchitecture } from '../onnxArchitecture.js';

const ONNX_ELEM_TYPE_MAP = {
  0: 'undefined',
  1: 'float32',
  2: 'uint8',
  3: 'int8',
  4: 'uint16',
  5: 'int16',
  6: 'int32',
  7: 'int64',
  8: 'string',
  9: 'bool',
  10: 'float16',
  11: 'float64',
  12: 'uint32',
  13: 'uint64',
  16: 'bfloat16'
};

function readVarint(buf, pos) {
  let val = 0;
  let shift = 0;
  while (pos < buf.length) {
    const byte = buf[pos++];
    val += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) {
      return [val, pos];
    }
    shift += 7;
    if (shift > 49) {
      return readVarintBig(buf, pos - 1 - Math.floor(shift / 7));
    }
  }
  return [val, pos];
}

function readVarintBig(buf, pos) {
  let val = 0n;
  let shift = 0n;
  while (pos < buf.length) {
    const byte = buf[pos++];
    val |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return [Number(val), pos];
    }
    shift += 7n;
  }
  return [Number(val), pos];
}

function readString(buf, start, end) {
  return new TextDecoder('utf-8').decode(buf.subarray(start, end));
}

function decodeMessage(buf, start, end, handlers) {
  let pos = start;
  while (pos < end) {
    const [tag, p1] = readVarint(buf, pos);
    pos = p1;
    const fieldNum = tag >>> 3;
    const wireType = tag & 7;
    const handler = handlers[fieldNum];
    if (wireType === 0) {
      const [v, p2] = readVarint(buf, pos);
      pos = p2;
      if (handler) handler(v, 'varint');
    } else if (wireType === 1) {
      if (handler) handler(buf.subarray(pos, pos + 8), '64bit');
      pos += 8;
    } else if (wireType === 2) {
      const [len, p2] = readVarint(buf, pos);
      const e2 = Math.min(end, p2 + len);
      if (handler) handler(buf, 'bytes', p2, e2);
      pos = e2;
    } else if (wireType === 5) {
      if (handler) handler(buf.subarray(pos, pos + 4), '32bit');
      pos += 4;
    } else {
      throw new Error(`Unsupported protobuf wireType ${wireType}`);
    }
  }
}

function decodeValueInfoProto(buf, start, end) {
  let name = '';
  let elemTypeCode = 0;
  const shape = [];
  let hasShape = false;

  decodeMessage(buf, start, end, {
    1: (b, k, s, e) => {
      name = readString(b, s, e);
    },
    2: (b, k, s, e) => {
      // TypeProto: tensor_type = 1
      decodeMessage(b, s, e, {
        1: (bb, kk, ss, ee) => {
          // TypeProto.Tensor: elem_type = 1, shape = 2
          decodeMessage(bb, ss, ee, {
            1: (v) => {
              elemTypeCode = v;
            },
            2: (bbb, kkk, sss, eee) => {
              hasShape = true;
              decodeMessage(bbb, sss, eee, {
                1: (db, dk, ds, de) => {
                  // TensorShapeProto.Dimension: dim_value = 1, dim_param = 2
                  let dimVal = null;
                  let dimParam = null;
                  decodeMessage(db, ds, de, {
                    1: (v) => { dimVal = v; },
                    2: (sb, sk, ss2, se2) => { dimParam = readString(sb, ss2, se2); }
                  });
                  if (dimVal !== null) {
                    shape.push(dimVal);
                  } else if (dimParam !== null) {
                    shape.push(dimParam);
                  } else {
                    shape.push('?');
                  }
                }
              });
            }
          });
        }
      });
    }
  });

  const dtype = ONNX_ELEM_TYPE_MAP[elemTypeCode] ?? `type_${elemTypeCode}`;
  let featureDim = null;
  if (hasShape && shape.length > 0) {
    if (shape.length === 1 && typeof shape[0] === 'number' && shape[0] > 0) {
      featureDim = shape[0];
    } else if (shape.length >= 2) {
      const trailing = shape.slice(1);
      if (trailing.every((d) => typeof d === 'number' && d > 0)) {
        featureDim = trailing.reduce((acc, d) => acc * d, 1);
      }
    }
  }

  return {
    name,
    dtype,
    elemTypeCode,
    shape: hasShape ? shape : [],
    featureDim,
    hasDynamicBatch: shape.length >= 2 && typeof shape[0] !== 'number'
  };
}

export function isFloatDtype(dtype) {
  return dtype === 'float32' || dtype === 'float16' || dtype === 'float64' || dtype === 'bfloat16';
}

export function formatTensorShape(shape) {
  if (!Array.isArray(shape) || shape.length === 0) {
    return 'scalar / unknown';
  }
  return `[${shape.join(', ')}]`;
}

/**
 * Inspect an ONNX ModelProto byte buffer and extract inputs, outputs, opset,
 * metadata props, and MLP architecture summary.
 * @param {Uint8Array | ArrayBuffer} inputBytes
 */
export function inspectOnnxBytes(inputBytes) {
  const buf = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
  if (buf.byteLength === 0) {
    throw new Error('ONNX file is empty');
  }

  let irVersion = null;
  let producerName = '';
  let modelVersion = null;
  const opsets = [];
  const metadataProps = Object.create(null);
  const initializerNames = new Set();
  const rawInputs = [];
  const rawOutputs = [];

  decodeMessage(buf, 0, buf.length, {
    1: (v) => { irVersion = v; },
    2: (b, k, s, e) => { producerName = readString(b, s, e); },
    5: (v) => { modelVersion = v; },
    8: (b, k, s, e) => {
      let domain = '';
      let version = 0;
      decodeMessage(b, s, e, {
        1: (sb, sk, ss, ee) => { domain = readString(sb, ss, ee); },
        2: (v) => { version = v; }
      });
      opsets.push({ domain: domain || 'ai.onnx', version });
    },
    14: (b, k, s, e) => {
      let key = '';
      let val = '';
      decodeMessage(b, s, e, {
        1: (sb, sk, ss, ee) => { key = readString(sb, ss, ee); },
        2: (sb, sk, ss, ee) => { val = readString(sb, ss, ee); }
      });
      if (key) {
        metadataProps[key] = val;
      }
    },
    7: (b, k, s, e) => {
      // GraphProto
      decodeMessage(b, s, e, {
        5: (tb, tk, ts, te) => {
          // TensorProto.name = 8
          let name = '';
          decodeMessage(tb, ts, te, {
            8: (sb, sk, ss, ee) => { name = readString(sb, ss, ee); }
          });
          if (name) {
            initializerNames.add(name);
          }
        },
        11: (vb, vk, vs, ve) => {
          rawInputs.push(decodeValueInfoProto(vb, vs, ve));
        },
        12: (vb, vk, vs, ve) => {
          rawOutputs.push(decodeValueInfoProto(vb, vs, ve));
        }
      });
    }
  });

  // GraphProto.input can include initializers in older opsets; filter them out.
  const inputs = rawInputs.filter((inp) => inp.name && !initializerNames.has(inp.name));
  const outputs = rawOutputs.filter((out) => Boolean(out.name));

  if (inputs.length === 0 && outputs.length === 0) {
    throw new Error('Invalid ONNX graph: no inputs or outputs found');
  }

  const architecture = parseOnnxArchitecture(buf);
  const primaryInput = inputs.find((inp) => isFloatDtype(inp.dtype)) ?? inputs[0] ?? null;
  const primaryOutput = outputs.find((out) => isFloatDtype(out.dtype)) ?? outputs[0] ?? null;

  return {
    byteLength: buf.byteLength,
    irVersion,
    producerName,
    modelVersion,
    opsets,
    metadataProps,
    inputs,
    outputs,
    primaryInputName: primaryInput?.name ?? null,
    primaryOutputName: primaryOutput?.name ?? null,
    expectedObsDim: primaryInput?.featureDim ?? architecture?.input?.dim ?? null,
    expectedActionDim: primaryOutput?.featureDim ?? architecture?.output?.dim ?? null,
    architecture
  };
}
