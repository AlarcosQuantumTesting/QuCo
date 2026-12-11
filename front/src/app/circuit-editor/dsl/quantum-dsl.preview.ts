import { EdGate } from '../EdCircuit';
import { QuantumDslEngine, RESERVED_QUBITS_VAR } from './quantum-dsl.engine';
import {
  ASTNode,
  AssignmentNode,
  CallNode,
  isIdentNode,
  isRangeArg,
  RepeatNode,
  SequenceNode,
  TargetNode,
  TensorNode
} from './quantum-dsl.model';
import { QuantumDslParser } from './quantum-dsl.parser';

export type PreviewGateKind =
  | 'single'      // Single-qubit tile drawn on each active wire (H, X, Y, Z, S, T, Rx, ID...)
  | 'block'       // Multi-qubit spanning block (Oracle, Diffuser, custom composite gates)
  | 'controlled'  // Control dot(s) connected to a target (CX, CCX, CZ, MCP, CUZ)
  | 'swap'        // SWAP / CSWAP with × markers
  | 'measure';    // Quirk-style measurement meter gauge

export type PreviewGateTone =
  | 'hadamard'    // Teal (H)
  | 'pauli'       // Sky blue (X, Y, Z)
  | 'phase'       // Violet (S, T, SX, roots, phase)
  | 'rotation'    // Amber (Rx, Ry, Rz, parameterized angle)
  | 'control'     // Indigo (CX, CZ, MCP, CUZ, SWAP)
  | 'identity'    // Neutral slate (ID / I)
  | 'measure'     // Dark emerald / slate meter
  | 'block';      // Rich teal-blue composite block

export interface PreviewGateOp {
  id: string;
  col: number;
  kind: PreviewGateKind;
  tone: PreviewGateTone;
  label: string;
  subtitle?: string;
  wires: number[];          // Sorted unique qubit indices within 0..qubits-1
  controls?: number[];      // For controlled / swap gates
  targetWires?: number[];   // For controlled gates (e.g. [controlled] or [q0, q1] for swap)
  targetStyle?: 'x' | 'z' | 'phase' | 'box';
  measuresWires?: boolean;  // True if this gate (basic M or composite generic gate) measures qubits
  tooltip: string;
}

export interface PreviewLoopBox {
  id: string;
  startCol: number;
  endCol: number;
  minWire: number;
  maxWire: number;
  countLabel: string;
  depth: number;
}

export interface CircuitPreviewModel {
  qubits: number;
  columns: number;
  ops: PreviewGateOp[];
  loops: PreviewLoopBox[];
  measuredFromCol: Record<number, number>; // wire -> first column where measured (for classical double-wire)
  paramSummary: string[];                  // e.g. ["n = 4", "m = 2", "k", "[a]"]
  isEmpty: boolean;
  error?: string;
}

interface PreviewWireCtx {
  mode: 'default' | 'offset' | 'explicit';
  offset?: number;
  explicitWires?: number[];
}

/**
 * Pure, DB- and AST-driven builder that converts either a DSL expression or Qiskit Python
 * function code into a visual Quirk-style circuit preview model for a sample qubit count `n`.
 * Zero hardcoded gate lookup tables: visual roles and colors are derived from DB gate code
 * and AST structure.
 */
export class QuantumDslPreviewBuilder {
  private readonly engine = new QuantumDslEngine();

  public buildPreview(
    expression: string,
    pythonCode: string,
    previewQubits: number,
    dbGates: EdGate[] = []
  ): CircuitPreviewModel {
    const n = Math.max(1, Math.min(8, Math.round(previewQubits || 4)));
    const trimmedExpr = (expression || '').trim();
    const trimmedCode = (pythonCode || '').trim();

    if (!trimmedExpr && !trimmedCode) {
      return this.emptyModel(n);
    }

    // Path 1: Compile directly from DSL expression AST (richest structural fidelity)
    if (trimmedExpr) {
      try {
        const ast = new QuantumDslParser(trimmedExpr).parse();
        return this.buildFromAst(ast, n, dbGates);
      } catch (err: any) {
        return {
          ...this.emptyModel(n),
          error: err?.message || 'Syntax error in DSL expression'
        };
      }
    }

    // Path 2: User is editing Python directly -> try decompiling to DSL first, else parse Qiskit primitives
    const decomp = this.engine.decompileGenericGatePythonCode(trimmedCode, dbGates);
    if (decomp?.expression) {
      try {
        const ast = new QuantumDslParser(decomp.expression).parse();
        return this.buildFromAst(ast, n, dbGates);
      } catch {
        // Fall through to direct Qiskit primitive scanner
      }
    }

    return this.buildFromRawPython(trimmedCode, n, dbGates);
  }

  private emptyModel(qubits: number): CircuitPreviewModel {
    return {
      qubits,
      columns: 0,
      ops: [],
      loops: [],
      measuredFromCol: {},
      paramSummary: [`${RESERVED_QUBITS_VAR} = ${qubits}`],
      isEmpty: true
    };
  }

  private buildFromAst(ast: ASTNode, n: number, dbGates: EdGate[]): CircuitPreviewModel {
    const ops: PreviewGateOp[] = [];
    const loops: PreviewLoopBox[] = [];
    const measuredFromCol: Record<number, number> = {};
    const paramBadges = new Map<string, string>();
    paramBadges.set(RESERVED_QUBITS_VAR, `${RESERVED_QUBITS_VAR} = ${n}`);

    const defaultSubQubits = Math.max(1, Math.min(n - 1, Math.floor(n / 2) || 1));
    let opCounter = 0;
    let loopCounter = 0;

    const evalIntExpr = (raw: any, fallback: number): number => {
      if (typeof raw === 'number' && !isNaN(raw)) return Math.round(raw);
      if (isIdentNode(raw)) {
        if (raw.name === RESERVED_QUBITS_VAR) return n;
        if (!paramBadges.has(raw.name)) {
          paramBadges.set(raw.name, `${raw.name} = ${defaultSubQubits}`);
        }
        return defaultSubQubits;
      }
      if (typeof raw === 'string') {
        const expr = raw.trim();
        if (!expr) return fallback;
        // Substitute `n` and any unknown identifiers with sample values safely (arithmetic only)
        const substituted = expr.replace(/\b[A-Za-z_][A-Za-z0-9_]*\b/g, tok => {
          if (tok === RESERVED_QUBITS_VAR) return String(n);
          if (tok === 'pi' || tok === 'math') return '3';
          if (!paramBadges.has(tok)) {
            paramBadges.set(tok, `${tok} = ${defaultSubQubits}`);
          }
          return String(defaultSubQubits);
        });
        const val = this.evalSafeArithmetic(substituted);
        if (val !== null) {
          return Math.round(val);
        }
      }
      return fallback;
    };

    const clampWire = (w: number): number => Math.max(0, Math.min(n - 1, w));

    const rangeWires = (start: number, count: number): number[] => {
      const safeStart = Math.max(0, start);
      const safeCount = Math.max(1, count);
      const list: number[] = [];
      for (let i = 0; i < safeCount && safeStart + i < n; i++) {
        list.push(safeStart + i);
      }
      return list.length > 0 ? list : [Math.min(n - 1, safeStart)];
    };

    const resolveTargetWires = (spec: any): number[] => {
      if (isRangeArg(spec)) {
        const s = clampWire(evalIntExpr(spec.start, 0));
        const e = clampWire(evalIntExpr(spec.end, Math.max(0, defaultSubQubits - 1)));
        const lo = Math.min(s, e);
        const hi = Math.max(s, e);
        const res: number[] = [];
        for (let q = lo; q <= hi; q++) res.push(q);
        return res;
      }
      if (Array.isArray(spec)) {
        if (spec.length === 1 && isIdentNode(spec[0])) {
          const name = spec[0].name;
          const sample = n >= 3 ? [0, 2] : (n >= 2 ? [0, 1] : [0]);
          if (!paramBadges.has(name)) {
            paramBadges.set(name, `[${name}] = [${sample.join(', ')}]`);
          }
          return sample;
        }
        const items = spec.map(item => {
          if (isIdentNode(item) && item.name !== RESERVED_QUBITS_VAR) {
            if (!paramBadges.has(item.name)) paramBadges.set(item.name, `${item.name} = 0`);
            return 0;
          }
          return clampWire(evalIntExpr(item, 0));
        });
        const unique = Array.from(new Set(items)).sort((a, b) => a - b);
        return unique.length > 0 ? unique : [0];
      }
      if (isIdentNode(spec)) {
        if (spec.name !== RESERVED_QUBITS_VAR && !paramBadges.has(spec.name)) {
          paramBadges.set(spec.name, `${spec.name} = 0`);
        }
        return [0];
      }
      return [clampWire(evalIntExpr(spec, 0))];
    };

    const estimateSpan = (node: ASTNode): number => {
      switch (node.type) {
        case 'CALL': {
          const call = node as CallNode;
          const args = call.args || [];
          if (args.length > 0 && args[0] !== undefined && args[0] !== null) {
            return Math.max(1, evalIntExpr(args[0], 1));
          }
          const dbGate = this.engine.findDbGateByCallName(call.name, dbGates);
          return Math.max(1, dbGate?.qubits || 1);
        }
        case 'TARGET':
          return Math.max(1, resolveTargetWires((node as TargetNode).qubits).length);
        case 'REPEAT':
          return estimateSpan((node as RepeatNode).body);
        case 'SEQUENCE': {
          const kids = (node as SequenceNode).children;
          return kids.length > 0 ? estimateSpan(kids[0]) : 1;
        }
        case 'TENSOR':
          return (node as TensorNode).children.reduce((acc, c) => acc + estimateSpan(c), 0);
        case 'ASSIGNMENT':
          return estimateSpan((node as AssignmentNode).expression);
        default:
          return 1;
      }
    };

    const formatArgLabel = (raw: any): string => {
      if (isIdentNode(raw)) return raw.name;
      if (Array.isArray(raw)) {
        if (raw.length === 1 && isIdentNode(raw[0])) return `[${raw[0].name}]`;
        return `[${raw.map(formatArgLabel).join(',')}]`;
      }
      if (typeof raw === 'number') {
        if (raw === Math.PI) return 'π';
        return String(raw);
      }
      if (typeof raw === 'string') {
        return raw.replace(/\bmath\.pi\b|\bpi\b/gi, 'π').replace(/\s+/g, '');
      }
      return String(raw);
    };

    const recordArgBadges = (call: CallNode, dbGate: EdGate | undefined) => {
      const specs = dbGate ? this.engine.extractGateParameters(dbGate, dbGates) : [];
      const args = call.args || [];
      for (let i = 1; i < args.length; i++) {
        const raw = args[i];
        const spec = specs[i];
        if (isIdentNode(raw) && raw.name !== RESERVED_QUBITS_VAR && !paramBadges.has(raw.name)) {
          paramBadges.set(raw.name, raw.name);
        } else if (Array.isArray(raw) && raw.length === 1 && isIdentNode(raw[0])) {
          const varName = raw[0].name;
          if (!paramBadges.has(varName)) {
            paramBadges.set(varName, `[${varName}]`);
          }
        } else if (spec?.kind === 'angle' && !paramBadges.has(spec.name)) {
          paramBadges.set(spec.name, `${spec.name} = ${formatArgLabel(raw)}`);
        }
      }
    };

    const emitCall = (call: CallNode, col: number, wireCtx: PreviewWireCtx): number => {
      const dbGate = this.engine.findDbGateByCallName(call.name, dbGates);
      const args = call.args || [];

      // Identity wire skip `I(...)` when not in DB
      if (!dbGate && call.name.trim() === 'I') {
        return col;
      }

      recordArgBadges(call, dbGate);

      let wires: number[];
      if (wireCtx.mode === 'explicit' && wireCtx.explicitWires && wireCtx.explicitWires.length > 0) {
        wires = [...wireCtx.explicitWires].sort((a, b) => a - b);
      } else {
        const span = args.length > 0 && args[0] !== undefined && args[0] !== null
          ? Math.max(1, evalIntExpr(args[0], n))
          : (wireCtx.mode === 'offset' ? Math.max(1, dbGate?.qubits || 1) : n);
        const startOffset = wireCtx.mode === 'offset' ? (wireCtx.offset || 0) : 0;
        wires = rangeWires(startOffset, span);
      }

      const emittedOps = this.buildOpsForCall(call, dbGate, col, wires, n, dbGates, () => `op-${opCounter++}`, evalIntExpr, formatArgLabel);
      let maxColUsed = col;
      for (const op of emittedOps) {
        ops.push(op);
        if (op.col > maxColUsed) maxColUsed = op.col;
        if (op.kind === 'measure' || op.measuresWires) {
          for (const w of op.wires) {
            if (measuredFromCol[w] === undefined || op.col < measuredFromCol[w]) {
              measuredFromCol[w] = op.col;
            }
          }
        }
      }

      return emittedOps.length > 0 ? maxColUsed + 1 : col;
    };

    const walk = (node: ASTNode, startCol: number, wireCtx: PreviewWireCtx, loopDepth: number): number => {
      switch (node.type) {
        case 'ASSIGNMENT':
          return walk((node as AssignmentNode).expression, startCol, wireCtx, loopDepth);

        case 'SEQUENCE': {
          let curCol = startCol;
          for (const child of (node as SequenceNode).children) {
            curCol = walk(child, curCol, wireCtx, loopDepth);
          }
          return curCol;
        }

        case 'TENSOR': {
          const tensor = node as TensorNode;
          let offset = wireCtx.mode === 'offset' ? (wireCtx.offset || 0) : 0;
          let maxEndCol = startCol;
          for (const child of tensor.children) {
            const span = estimateSpan(child);
            const endCol = walk(child, startCol, { mode: 'offset', offset }, loopDepth);
            if (endCol > maxEndCol) maxEndCol = endCol;
            offset += span;
          }
          return maxEndCol;
        }

        case 'TARGET': {
          const target = node as TargetNode;
          const explicitWires = resolveTargetWires(target.qubits);
          return walk(target.body, startCol, { mode: 'explicit', explicitWires }, loopDepth);
        }

        case 'REPEAT': {
          const rep = node as RepeatNode;
          const countLabel = isIdentNode(rep.count) ? rep.count.name : String(rep.count);
          if (isIdentNode(rep.count) && rep.count.name !== RESERVED_QUBITS_VAR && !paramBadges.has(rep.count.name)) {
            paramBadges.set(rep.count.name, rep.count.name);
          }
          const opsBefore = ops.length;
          const endCol = walk(rep.body, startCol, wireCtx, loopDepth + 1);
          if (endCol > startCol && ops.length > opsBefore) {
            const innerOps = ops.slice(opsBefore);
            const allWires = innerOps.flatMap(o => o.wires);
            const minWire = allWires.length > 0 ? Math.min(...allWires) : 0;
            const maxWire = allWires.length > 0 ? Math.max(...allWires) : n - 1;
            loops.push({
              id: `loop-${loopCounter++}`,
              startCol,
              endCol: endCol - 1,
              minWire,
              maxWire,
              countLabel: `× ${countLabel}`,
              depth: loopDepth
            });
          }
          return endCol;
        }

        case 'CALL':
          return emitCall(node as CallNode, startCol, wireCtx);

        default:
          return startCol;
      }
    };

    const totalCols = walk(ast, 0, { mode: 'default' }, 0);

    return {
      qubits: n,
      columns: totalCols,
      ops,
      loops,
      measuredFromCol,
      paramSummary: Array.from(paramBadges.values()),
      isEmpty: ops.length === 0
    };
  }

  /**
   * Determines whether a DB gate is an atomic Basic Gate (drawn with Quirk primitive
   * notation: single-qubit tiles, ●-⊕ controls, × swaps, or meter icons) vs. a Generic /
   * Composite / Custom gate (ALWAYS drawn as a named spanning block).
   */
  private isAtomicBasicGate(dbGate?: EdGate): boolean {
    if (!dbGate) return false;
    const gateType = (dbGate.type || '').trim().toLowerCase();
    if (gateType === 'generic' || gateType === 'custom') {
      return false;
    }
    if (dbGate.isBasicGate === true || gateType === 'genericbasic') {
      const basicCode = (dbGate.code || '').toLowerCase();
      if (basicCode.includes('qiskit.circuit.library') && !basicCode.includes('.control(')) {
        return false;
      }
      return true;
    }

    // Fallback for gates without an explicit DB `type` flag: composite gates calling sub-gates
    // or combining multiple distinct Qiskit primitives are always rendered as named blocks.
    const code = (dbGate.code || '').toLowerCase();
    if (/\.append\s*\(\s*get[a-z0-9_]+\s*\(/i.test(code)) {
      return false;
    }
    const primitives = code.match(/\.(h|x|y|z|s|sdg|t|tdg|sx|sxdg|rx|ry|rz|p|u|id|cx|cy|cz|ch|ccx|mcx|mcp|mcrz|swap|cswap|measure)\s*\(/g) || [];
    const uniquePrimitives = new Set(primitives.map(p => p.replace(/[.\s(]/g, '')));
    return uniquePrimitives.size === 1;
  }

  /**
   * Pure, CSP-safe recursive-descent arithmetic evaluator (`+`, `-`, `*`, `/`, unary `+/-`, parentheses).
   * Zero `eval` / `new Function` usage.
   */
  private evalSafeArithmetic(expr: string): number | null {
    const src = (expr || '').trim();
    if (!src || !/^[\d\s+\-*/().]+$/.test(src)) return null;

    let pos = 0;
    const skipWs = () => {
      while (pos < src.length && /\s/.test(src[pos])) pos++;
    };

    const parseAddSub = (): number | null => {
      let left = parseMulDiv();
      if (left === null) return null;
      while (true) {
        skipWs();
        const op = src[pos];
        if (op !== '+' && op !== '-') break;
        pos++;
        const right = parseMulDiv();
        if (right === null) return null;
        left = op === '+' ? left + right : left - right;
      }
      return left;
    };

    const parseMulDiv = (): number | null => {
      let left = parseUnary();
      if (left === null) return null;
      while (true) {
        skipWs();
        const op = src[pos];
        if (op !== '*' && op !== '/') break;
        pos++;
        const right = parseUnary();
        if (right === null) return null;
        if (op === '/') {
          if (right === 0) return null;
          left = left / right;
        } else {
          left = left * right;
        }
      }
      return left;
    };

    const parseUnary = (): number | null => {
      skipWs();
      if (src[pos] === '+') {
        pos++;
        return parseUnary();
      }
      if (src[pos] === '-') {
        pos++;
        const v = parseUnary();
        return v === null ? null : -v;
      }
      return parsePrimary();
    };

    const parsePrimary = (): number | null => {
      skipWs();
      if (src[pos] === '(') {
        pos++;
        const inner = parseAddSub();
        skipWs();
        if (inner === null || src[pos] !== ')') return null;
        pos++;
        return inner;
      }
      const start = pos;
      let hasDot = false;
      while (pos < src.length) {
        const ch = src[pos];
        if (ch >= '0' && ch <= '9') {
          pos++;
        } else if (ch === '.' && !hasDot) {
          hasDot = true;
          pos++;
        } else {
          break;
        }
      }
      if (pos === start) return null;
      const num = Number(src.slice(start, pos));
      return isFinite(num) ? num : null;
    };

    const result = parseAddSub();
    skipWs();
    if (result === null || pos !== src.length || !isFinite(result)) return null;
    return result;
  }

  /**
   * Evaluates a simple Python wire-index expression inside a basic gate's body
   * (e.g. `0`, `1`, `n - 1`, `n - 2`, `i`, `i + 1`, `n // 2`) against the active
   * sub-register wires `localWires` and optional loop variable `(loopVar, loopVal)`.
   */
  private evalBodyWire(
    expr: string,
    localWires: number[],
    loopVar?: string,
    loopVal?: number
  ): number | null {
    const m = localWires.length;
    if (m === 0) return null;
    const cleaned = (expr || '').trim().replace(/\/\//g, '/');
    if (!cleaned) return null;

    const substituted = cleaned.replace(/\b[A-Za-z_][A-Za-z0-9_]*\b/g, tok => {
      if (tok === RESERVED_QUBITS_VAR || tok === 'qubits') return String(m);
      if (loopVar && tok === loopVar && loopVal !== undefined) return String(loopVal);
      return tok;
    });
    const val = this.evalSafeArithmetic(substituted);
    if (val === null) return null;
    const idx = Math.floor(val);
    const normalized = idx < 0 ? m + idx : idx;
    if (normalized < 0 || normalized >= m) return null;
    return localWires[normalized];
  }

  /**
   * Detects a simple `for <v> in range(...)` loop inside a basic gate's Python body and
   * returns the list of loop iteration values (e.g. `range(n - 1)` -> `[0, 1, 2]`).
   */
  private detectBodyLoopRange(
    code: string,
    localWires: number[]
  ): { loopVar: string; values: number[] } | null {
    const m = localWires.length;
    const match = code.match(/for\s+([A-Za-z_][A-Za-z0-9_]*)\s+in\s+range\s*\(\s*([^)]+)\s*\)\s*:/);
    if (!match) return null;
    const loopVar = match[1];
    const rangeArgs = match[2].split(',').map(s => s.trim()).filter(Boolean);

    const evalBound = (raw: string): number | null => {
      const sub = raw.replace(/\/\//g, '/').replace(/\b[A-Za-z_][A-Za-z0-9_]*\b/g, tok =>
        (tok === RESERVED_QUBITS_VAR || tok === 'qubits') ? String(m) : tok
      );
      const v = this.evalSafeArithmetic(sub);
      return v !== null ? Math.floor(v) : null;
    };

    let start = 0;
    let stop: number | null = null;
    let step = 1;
    if (rangeArgs.length === 1) {
      stop = evalBound(rangeArgs[0]);
    } else if (rangeArgs.length >= 2) {
      start = evalBound(rangeArgs[0]) ?? 0;
      stop = evalBound(rangeArgs[1]);
      if (rangeArgs.length >= 3) step = evalBound(rangeArgs[2]) ?? 1;
    }
    if (stop === null || step === 0) return null;

    const values: number[] = [];
    if (step > 0) {
      for (let v = start; v < stop && values.length < 16; v += step) values.push(v);
    } else {
      for (let v = start; v > stop && values.length < 16; v += step) values.push(v);
    }
    return values.length > 0 ? { loopVar, values } : null;
  }

  private buildOpsForCall(
    call: CallNode,
    dbGate: EdGate | undefined,
    col: number,
    wires: number[],
    totalQubits: number,
    dbGates: EdGate[],
    nextId: () => string,
    evalIntExpr: (raw: any, fallback: number) => number,
    formatArgLabel: (raw: any) => string
  ): PreviewGateOp[] {
    const label = dbGate?.name?.trim() || call.name.trim();
    const code = (dbGate?.code || '').toLowerCase();
    const args = call.args || [];
    const specs = dbGate ? this.engine.extractGateParameters(dbGate, dbGates) : [];
    const isBasic = this.isAtomicBasicGate(dbGate);
    const hasMeasurement = code.includes('.measure(') || code.includes('.to_instruction(');

    // 0. ANY Generic Gate, User Concrete Gate, or composite/unknown gate ALWAYS renders as a named block
    if (!isBasic) {
      const extraArgs = args.slice(1).map(formatArgLabel).join(', ');
      return [{
        id: nextId(),
        col,
        kind: 'block',
        tone: 'block',
        label,
        subtitle: extraArgs || (wires.length < totalQubits ? `${wires.length}q` : undefined),
        wires,
        measuresWires: hasMeasurement,
        tooltip: `${label}(${args.map(formatArgLabel).join(', ') || wires.length}) on q${wires.join(', q')}`
      }];
    }

    // 1. Atomic Measurement Basic Gate (`M`)
    if (hasMeasurement) {
      const orderArg = args[1] !== undefined ? String(args[1]).replace(/['"]/g, '').trim() : '+';
      return [{
        id: nextId(),
        col,
        kind: 'measure',
        tone: 'measure',
        label: 'M',
        subtitle: orderArg === '-' ? 'rev' : undefined,
        wires,
        measuresWires: true,
        tooltip: `${label} on q${wires.join(', q')}${orderArg === '-' ? ' (reverse order)' : ''}`
      }];
    }

    const bodyLoop = this.detectBodyLoopRange(code, wires);

    // 2. Generic Qiskit `<Op>Gate().control(...)` (e.g. HGate().control(n-1), YGate().control(n-1), ZGate().control(n-1), SwapGate().control(n-2))
    const ctrlGateMatch = code.match(/\b([a-z]+)gate\s*\(\s*\)\s*\.control\s*\(/i);
    if (ctrlGateMatch && wires.length >= 2) {
      const baseOp = ctrlGateMatch[1].toLowerCase();
      if (baseOp === 'swap') {
        if (wires.length < 3) {
          return [{
            id: nextId(),
            col,
            kind: 'block',
            tone: 'block',
            label,
            subtitle: 'min 3q',
            wires: [...wires],
            tooltip: `${label} requires at least 3 qubits (currently showing ${wires.length})`
          }];
        }
        const ctrls = wires.slice(0, wires.length - 2);
        const t1 = wires[wires.length - 2];
        const t2 = wires[wires.length - 1];
        return [{
          id: nextId(),
          col,
          kind: 'swap',
          tone: 'control',
          label,
          wires: [...wires],
          controls: ctrls,
          targetWires: [t1, t2],
          tooltip: `${label}: controls [q${ctrls.join(', q')}], swap q${t1} ↔ q${t2}`
        }];
      }
      const ctrls = wires.slice(0, wires.length - 1);
      const target = wires[wires.length - 1];
      const targetStyle: 'x' | 'z' | 'box' = baseOp === 'x' ? 'x' : (baseOp === 'z' ? 'z' : 'box');
      return [{
        id: nextId(),
        col,
        kind: 'controlled',
        tone: 'control',
        label: baseOp.toUpperCase(),
        wires: [...wires],
        controls: ctrls,
        targetWires: [target],
        targetStyle,
        tooltip: `${label}: controls [q${ctrls.join(', q')}] → target q${target}`
      }];
    }

    // 2b. Atomic SWAP / CSWAP Basic Gate (reads actual wire expressions & loops from DB code)
    const cswapMatch = code.match(/\.cswap\s*\(\s*([^,]+)\s*,\s*([^,]+)\s*,\s*([^)]+)\s*\)/);
    if (cswapMatch && wires.length >= 3) {
      const iterations = bodyLoop ? bodyLoop.values : [undefined];
      const emitted: PreviewGateOp[] = [];
      let curCol = col;
      for (const iterVal of iterations) {
        const c = this.evalBodyWire(cswapMatch[1], wires, bodyLoop?.loopVar, iterVal) ?? wires[0];
        const t1 = this.evalBodyWire(cswapMatch[2], wires, bodyLoop?.loopVar, iterVal) ?? wires[1];
        const t2 = this.evalBodyWire(cswapMatch[3], wires, bodyLoop?.loopVar, iterVal) ?? wires[wires.length - 1];
        const uniqueWires = Array.from(new Set([c, t1, t2])).sort((a, b) => a - b);
        if (uniqueWires.length >= 3) {
          emitted.push({
            id: nextId(),
            col: curCol++,
            kind: 'swap',
            tone: 'control',
            label,
            wires: uniqueWires,
            controls: [c],
            targetWires: [t1, t2],
            tooltip: `${label}: control q${c}, swap q${t1} ↔ q${t2}`
          });
        }
      }
      if (emitted.length > 0) return emitted;
    }

    const swapMatch = code.match(/\.swap\s*\(\s*([^,]+)\s*,\s*([^)]+)\s*\)/);
    if (swapMatch && wires.length >= 2) {
      const iterations = bodyLoop ? bodyLoop.values : [undefined];
      const emitted: PreviewGateOp[] = [];
      let curCol = col;
      for (const iterVal of iterations) {
        const q1 = this.evalBodyWire(swapMatch[1], wires, bodyLoop?.loopVar, iterVal) ?? wires[0];
        const q2 = this.evalBodyWire(swapMatch[2], wires, bodyLoop?.loopVar, iterVal) ?? wires[wires.length - 1];
        if (q1 !== q2) {
          emitted.push({
            id: nextId(),
            col: curCol++,
            kind: 'swap',
            tone: 'control',
            label,
            wires: [q1, q2].sort((a, b) => a - b),
            targetWires: [q1, q2],
            tooltip: `${label}: swap q${q1} ↔ q${q2}`
          });
        }
      }
      if (emitted.length > 0) return emitted;
    }

    // 3. Atomic Controlled / Multi-controlled Basic Gate (CX, CY, CZ, CH, CCX, MCX, MCP, CRY, CRX, CRZ, CP)
    const hasControlSpecs = specs.some(s => s.kind === 'controls') && specs.some(s => s.kind === 'controlled');
    const isPrimitiveControlled = /\.(cx|cy|cz|ch|ccx|mcx|mcp|mcrz|cry|crx|crz|cp)\s*\(/.test(code);
    if ((hasControlSpecs || isPrimitiveControlled) && wires.length >= 2) {
      // 3a. Loop-based 2- or 3-qubit controlled ladder in DB code (e.g. `for i in range(n - 1): U.cx(i, i + 1)`)
      const ccxMatch = code.match(/\.ccx\s*\(\s*([^,]+)\s*,\s*([^,]+)\s*,\s*([^)]+)\s*\)/);
      const twoCtrlMatch = code.match(/\.(cx|cy|cz|ch)\s*\(\s*([^,]+)\s*,\s*([^)]+)\s*\)/);
      if (!hasControlSpecs && bodyLoop && (ccxMatch || twoCtrlMatch)) {
        const emitted: PreviewGateOp[] = [];
        let curCol = col;
        for (const iterVal of bodyLoop.values) {
          if (ccxMatch) {
            const c1 = this.evalBodyWire(ccxMatch[1], wires, bodyLoop.loopVar, iterVal);
            const c2 = this.evalBodyWire(ccxMatch[2], wires, bodyLoop.loopVar, iterVal);
            const t = this.evalBodyWire(ccxMatch[3], wires, bodyLoop.loopVar, iterVal);
            if (c1 !== null && c2 !== null && t !== null && c1 !== t && c2 !== t && c1 !== c2) {
              const ctrls = [c1, c2].sort((a, b) => a - b);
              emitted.push({
                id: nextId(),
                col: curCol++,
                kind: 'controlled',
                tone: 'control',
                label: 'X',
                wires: [...ctrls, t].sort((a, b) => a - b),
                controls: ctrls,
                targetWires: [t],
                targetStyle: 'x',
                tooltip: `${label}: controls [q${ctrls.join(', q')}] → target q${t}`
              });
            }
          } else if (twoCtrlMatch) {
            const opKind = twoCtrlMatch[1];
            const c = this.evalBodyWire(twoCtrlMatch[2], wires, bodyLoop.loopVar, iterVal);
            const t = this.evalBodyWire(twoCtrlMatch[3], wires, bodyLoop.loopVar, iterVal);
            if (c !== null && t !== null && c !== t) {
              const { targetStyle, targetBoxLabel } = this.resolveControlledTargetVisual(label, code, opKind, false);
              emitted.push({
                id: nextId(),
                col: curCol++,
                kind: 'controlled',
                tone: 'control',
                label: targetBoxLabel,
                wires: [c, t].sort((a, b) => a - b),
                controls: [c],
                targetWires: [t],
                targetStyle,
                tooltip: `${label}: control q${c} → target q${t}`
              });
            }
          }
        }
        if (emitted.length > 0) return emitted;
      }

      let controls: number[] = [];
      let controlled = wires[wires.length - 1];
      let phaseLabel: string | undefined;

      const ctrlSpecIdx = specs.findIndex(s => s.kind === 'controls');
      const targetSpecIdx = specs.findIndex(s => s.kind === 'controlled');
      const angleSpecIdx = specs.findIndex(s => s.kind === 'angle');

      if (angleSpecIdx >= 0) {
        const rawAngle = args[angleSpecIdx];
        phaseLabel = rawAngle !== undefined
          ? formatArgLabel(rawAngle)
          : (specs[angleSpecIdx].defaultValue || 'π').replace(/\bpi\b/gi, 'π');
      }

      if (targetSpecIdx >= 0 && args[targetSpecIdx] !== undefined && !isIdentNode(args[targetSpecIdx])) {
        const idx = evalIntExpr(args[targetSpecIdx], wires.length - 1);
        controlled = wires[Math.max(0, Math.min(wires.length - 1, idx))];
      } else if (targetSpecIdx >= 0 && specs[targetSpecIdx].defaultValue && !isNaN(Number(specs[targetSpecIdx].defaultValue))) {
        const idx = Number(specs[targetSpecIdx].defaultValue);
        controlled = wires[Math.max(0, Math.min(wires.length - 1, idx))];
      }

      if (ctrlSpecIdx >= 0 && args[ctrlSpecIdx] !== undefined) {
        const rawCtrl = args[ctrlSpecIdx];
        if (Array.isArray(rawCtrl) && !(rawCtrl.length === 1 && isIdentNode(rawCtrl[0]))) {
          controls = rawCtrl
            .map(c => wires[Math.max(0, Math.min(wires.length - 1, evalIntExpr(c, 0)))])
            .filter(w => w !== controlled);
        }
      }
      if (controls.length === 0 && ctrlSpecIdx >= 0 && specs[ctrlSpecIdx].defaultValue) {
        const parsed = specs[ctrlSpecIdx].defaultValue
          .replace(/[\[\]]/g, '')
          .split(',')
          .map(x => parseInt(x.trim(), 10))
          .filter(x => !isNaN(x));
        controls = parsed
          .map(c => wires[Math.max(0, Math.min(wires.length - 1, c))])
          .filter(w => w !== controlled);
      }
      if (controls.length === 0) {
        if (ccxMatch && wires.length >= 3) {
          const c1 = this.evalBodyWire(ccxMatch[1], wires) ?? wires[0];
          const c2 = this.evalBodyWire(ccxMatch[2], wires) ?? wires[1];
          const t = this.evalBodyWire(ccxMatch[3], wires) ?? wires[wires.length - 1];
          controls = [c1, c2];
          controlled = t;
        } else if (twoCtrlMatch) {
          const c = this.evalBodyWire(twoCtrlMatch[2], wires) ?? wires[0];
          const t = this.evalBodyWire(twoCtrlMatch[3], wires) ?? wires[wires.length - 1];
          controls = [c];
          controlled = t;
        } else if (code.includes('.mcp(') || code.includes('.mcx(') || code.includes('.control(')) {
          controls = wires.filter(w => w !== controlled);
        } else {
          controls = [wires[0]];
          controlled = wires[wires.length - 1];
        }
      }

      controls = Array.from(new Set(controls)).filter(w => w !== controlled).sort((a, b) => a - b);
      if (controls.length === 0) {
        controls = [wires[0] === controlled ? wires[wires.length - 1] : wires[0]];
      }

      const { targetStyle, targetBoxLabel } = this.resolveControlledTargetVisual(label, code, undefined, hasControlSpecs, phaseLabel);

      const activeWires = Array.from(new Set([...controls, controlled])).sort((a, b) => a - b);
      return [{
        id: nextId(),
        col,
        kind: 'controlled',
        tone: 'control',
        label: targetBoxLabel,
        subtitle: phaseLabel,
        wires: activeWires,
        controls,
        targetWires: [controlled],
        targetStyle,
        tooltip: `${label}: controls [q${controls.join(', q')}] → target q${controlled}${phaseLabel ? `, phase ${phaseLabel}` : ''}`
      }];
    }

    // 4. Single-qubit layer gate (DB gate is 1-qubit basic gate without nested `.append(get...)` composite sub-calls)
    const isCompositeCall = /\.append\s*\(\s*get[a-z0-9_]+\s*\(/i.test(code);
    const isSingleQubitPrimitive = Boolean(dbGate) && !isCompositeCall && (
      (dbGate!.qubits === 1) || /\.(h|x|y|z|s|sdg|t|tdg|sx|sxdg|rx|ry|rz|p|u|id)\s*\(/.test(code)
    );

    if (isSingleQubitPrimitive || wires.length === 1) {
      const tone = this.inferSingleGateTone(label, code);
      const angleArg = args.length > 1 ? formatArgLabel(args[1]) : undefined;
      const hasAngleParam = specs.some(s => s.kind === 'angle');
      const subtitle = angleArg || (hasAngleParam ? (specs.find(s => s.kind === 'angle')?.name || 'θ') : undefined);
      return [{
        id: nextId(),
        col,
        kind: 'single',
        tone,
        label,
        subtitle,
        wires,
        tooltip: `${label}(${wires.length}) on q${wires.join(', q')}`
      }];
    }

    // 5. Fallback named block
    const extraArgs = args.slice(1).map(formatArgLabel).join(', ');
    return [{
      id: nextId(),
      col,
      kind: 'block',
      tone: 'block',
      label,
      subtitle: extraArgs || (wires.length < totalQubits ? `${wires.length}q` : undefined),
      wires,
      tooltip: `${label}(${args.map(formatArgLabel).join(', ') || wires.length}) on q${wires.join(', q')}`
    }];
  }

  private resolveControlledTargetVisual(
    label: string,
    lowerCode: string,
    opKind?: string,
    hasControlSpecs: boolean = false,
    phaseLabel?: string
  ): { targetStyle: 'x' | 'z' | 'phase' | 'box'; targetBoxLabel: string } {
    const labelUpper = label.toUpperCase();
    const singleCtrlSuffix = /^C([A-Z])$/.test(labelUpper) ? labelUpper[1] : null;
    const usesCx = opKind ? opKind === 'cx' : /\.(cx|ccx|mcx)\s*\(/.test(lowerCode);

    if (singleCtrlSuffix && singleCtrlSuffix !== 'X' && usesCx) {
      return {
        targetStyle: singleCtrlSuffix === 'Z' ? 'z' : 'box',
        targetBoxLabel: singleCtrlSuffix
      };
    }
    if (!opKind && (lowerCode.includes('.mcp(') || lowerCode.includes('.cp(') || hasControlSpecs)) {
      return { targetStyle: 'phase', targetBoxLabel: phaseLabel ? `P(${phaseLabel})` : 'P' };
    }
    if (opKind === 'cry' || (!opKind && lowerCode.includes('.cry('))) {
      return { targetStyle: 'box', targetBoxLabel: 'Ry' };
    }
    if (opKind === 'crx' || (!opKind && lowerCode.includes('.crx('))) {
      return { targetStyle: 'box', targetBoxLabel: 'Rx' };
    }
    if (opKind === 'crz' || (!opKind && lowerCode.includes('.crz('))) {
      return { targetStyle: 'box', targetBoxLabel: 'Rz' };
    }
    if (opKind === 'ch' || (!opKind && lowerCode.includes('.ch('))) {
      return { targetStyle: 'box', targetBoxLabel: 'H' };
    }
    if (opKind === 'cy' || (!opKind && lowerCode.includes('.cy('))) {
      return { targetStyle: 'box', targetBoxLabel: 'Y' };
    }
    if (opKind === 'cz' || (!opKind && lowerCode.includes('.cz('))) {
      return { targetStyle: 'z', targetBoxLabel: 'Z' };
    }
    if (usesCx) {
      return { targetStyle: 'x', targetBoxLabel: 'X' };
    }
    return { targetStyle: 'box', targetBoxLabel: singleCtrlSuffix || label };
  }

  private inferSingleGateTone(label: string, lowerCode: string): PreviewGateTone {
    if (lowerCode.includes('.id(')) return 'identity';
    if (/\.(rx|ry|rz|p|u)\s*\(/.test(lowerCode) || /\btheta\b/.test(lowerCode)) return 'rotation';
    if (lowerCode.includes('.h(')) return 'hadamard';
    if (/\.(s|sdg|t|tdg|sx|sxdg)\s*\(/.test(lowerCode) || /[½¼]/.test(label)) return 'phase';
    if (/\.(x|y|z)\s*\(/.test(lowerCode)) return 'pauli';
    return 'hadamard';
  }

  /**
   * Lightweight fallback preview when the user writes direct Qiskit primitive calls in Tab 2
   * (e.g., `U.h(0)`, `U.cx(0, 1)`, `U.mcp(math.pi, [0, 1], 2)`, `for i in range(n): U.h(i)`).
   */
  private buildFromRawPython(code: string, n: number, dbGates: EdGate[]): CircuitPreviewModel {
    const ops: PreviewGateOp[] = [];
    const measuredFromCol: Record<number, number> = {};
    const lines = code.split(/\r?\n/);
    let col = 0;
    let opIdx = 0;

    const allWires = Array.from({ length: n }, (_, i) => i);
    const parseWireIdx = (tok: string): number => this.evalBodyWire(tok, allWires) ?? 0;

    let inForRangeN = false;
    let forIndent = 0;
    const indentOf = (s: string) => s.replace(/\t/g, '    ').match(/^ */)?.[0].length || 0;

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('def ') || trimmed.startsWith('return ') || trimmed.includes('QuantumCircuit(')) {
        continue;
      }

      const ind = indentOf(rawLine);
      if (inForRangeN && ind <= forIndent) {
        inForRangeN = false;
      }

      if (/^for\s+\w+\s+in\s+range\s*\(\s*n\s*\)\s*:/.test(trimmed)) {
        inForRangeN = true;
        forIndent = ind;
        continue;
      }

      // Single-qubit primitive: U.h(i) / U.x(0) / U.rx(theta, i)
      const singleMatch = trimmed.match(/^(?:U|qc)\.(h|x|y|z|s|sdg|t|tdg|sx|sxdg|id)\s*\(\s*([^)]+)\s*\)/i);
      if (singleMatch) {
        const gName = singleMatch[1].toUpperCase();
        const wires = inForRangeN ? allWires : [parseWireIdx(singleMatch[2])];
        ops.push({
          id: `py-${opIdx++}`,
          col: col++,
          kind: 'single',
          tone: this.inferSingleGateTone(gName, `.${singleMatch[1].toLowerCase()}(`),
          label: gName,
          wires,
          tooltip: `${gName} on q${wires.join(', q')}`
        });
        continue;
      }

      const rotMatch = trimmed.match(/^(?:U|qc)\.(rx|ry|rz)\s*\(\s*([^,]+)\s*,\s*([^)]+)\s*\)/i);
      if (rotMatch) {
        const gName = rotMatch[1][0].toUpperCase() + rotMatch[1][1].toLowerCase();
        const angle = rotMatch[2].trim().replace(/\bmath\.pi\b|\bpi\b/gi, 'π');
        const wires = inForRangeN ? allWires : [parseWireIdx(rotMatch[3])];
        ops.push({
          id: `py-${opIdx++}`,
          col: col++,
          kind: 'single',
          tone: 'rotation',
          label: gName,
          subtitle: angle,
          wires,
          tooltip: `${gName}(${angle}) on q${wires.join(', q')}`
        });
        continue;
      }

      // CX / CZ / CY / CH
      const ctrlMatch = trimmed.match(/^(?:U|qc)\.(cx|cy|cz|ch)\s*\(\s*([^,]+)\s*,\s*([^)]+)\s*\)/i);
      if (ctrlMatch && n >= 2) {
        const opName = ctrlMatch[1].toLowerCase();
        const c = parseWireIdx(ctrlMatch[2]);
        const t = parseWireIdx(ctrlMatch[3]);
        const targetStyle = opName === 'cx' ? 'x' : (opName === 'cz' ? 'z' : 'box');
        ops.push({
          id: `py-${opIdx++}`,
          col: col++,
          kind: 'controlled',
          tone: 'control',
          label: opName === 'ch' ? 'H' : (opName === 'cy' ? 'Y' : 'Z'),
          wires: [c, t].sort((a, b) => a - b),
          controls: [c],
          targetWires: [t],
          targetStyle,
          tooltip: `${opName.toUpperCase()}: q${c} → q${t}`
        });
        continue;
      }

      // MCP
      const mcpMatch = trimmed.match(/^(?:U|qc)\.mcp\s*\(\s*([^,]+)\s*,\s*([^,]+)\s*,\s*([^)]+)\s*\)/i);
      if (mcpMatch && n >= 2) {
        const angle = mcpMatch[1].trim().replace(/\bmath\.pi\b|\bpi\b/gi, 'π');
        const t = parseWireIdx(mcpMatch[3]);
        const ctrls = mcpMatch[2].replace(/[\[\]]/g, '').split(',').map(s => parseInt(s.trim(), 10)).filter(x => !isNaN(x) && x < n && x !== t);
        const safeCtrls = ctrls.length > 0 ? ctrls : [t === 0 ? 1 : 0];
        ops.push({
          id: `py-${opIdx++}`,
          col: col++,
          kind: 'controlled',
          tone: 'control',
          label: `P(${angle})`,
          subtitle: angle,
          wires: Array.from(new Set([...safeCtrls, t])).sort((a, b) => a - b),
          controls: safeCtrls,
          targetWires: [t],
          targetStyle: 'phase',
          tooltip: `MCP(${angle}): controls [q${safeCtrls.join(', q')}] → q${t}`
        });
        continue;
      }

      // Measure
      const measMatch = trimmed.match(/^(?:U|qc)\.measure\s*\(\s*([^,)]+)/);
      if (measMatch) {
        const firstArg = measMatch[1].trim();
        const wires = (inForRangeN || firstArg.includes('range(')) ? allWires : [parseWireIdx(firstArg)];
        const mCol = col++;
        ops.push({
          id: `py-${opIdx++}`,
          col: mCol,
          kind: 'measure',
          tone: 'measure',
          label: 'M',
          wires,
          tooltip: `Measure q${wires.join(', q')}`
        });
        for (const w of wires) {
          if (measuredFromCol[w] === undefined) measuredFromCol[w] = mCol;
        }
      }
    }

    const extracted = this.engine.extractGateParameters({ name: 'Preview', code } as EdGate, dbGates);
    const paramSummary = extracted.length > 0
      ? extracted.map(p => p.kind === 'qubits' ? `${p.name} = ${n}` : p.name)
      : [`${RESERVED_QUBITS_VAR} = ${n}`];

    return {
      qubits: n,
      columns: col,
      ops,
      loops: [],
      measuredFromCol,
      paramSummary,
      isEmpty: ops.length === 0
    };
  }
}
