import { EdGate } from '../EdCircuit';
import {
  ASTNode,
  AssignmentNode,
  CallNode,
  GateParamKind,
  GateParamSpec,
  IdentNode,
  isIdentNode,
  isRangeArg,
  RepeatNode,
  SequenceNode,
  TargetNode,
  TensorNode
} from './quantum-dsl.model';

/**
 * Reserved DSL variable that always represents the total number of qubits of the gate.
 * All other parameter names (sub-register sizes, target qubit wires, iterations, angles,
 * controls, etc.) can be chosen freely by the user and are inferred from AST / DB usage.
 */
export const RESERVED_QUBITS_VAR = 'n';

/**
 * Pure database- and AST-driven Quantum DSL engine for generic gate creation,
 * bi-directional DSL <-> Python sync, semantic parameter introspection, and
 * signature-driven code adaptation.
 *
 * Zero hardcoded gate definitions or alias tables: `n` is reserved for the number
 * of qubits, and every other variable written by the user inherits its semantic type
 * and default directly from how it is used in the AST / Python body and from the
 * DB sub-gates it is passed to.
 */
export class QuantumDslEngine {

  public extractFunctionName(code: string): string | null {
    if (!code) return null;
    const match = code.match(/^\s*def\s+([^\(\r\n]+?)\s*\(/m);
    if (!match || !match[1]) return null;
    const cleaned = match[1].trim().replace(/[^A-Za-z0-9_]/g, '_');
    if (!cleaned || /^\d/.test(cleaned)) {
      return 'get_' + cleaned;
    }
    return cleaned;
  }

  public toSafeFunctionName(gateName: string): string {
    const sanitized = (gateName || '').trim().replace(/[^a-zA-Z0-9_]/g, '_');
    if (!sanitized) return 'getGate';
    if (sanitized.startsWith('get')) return sanitized;
    return /^\d/.test(sanitized) ? `get_${sanitized}` : `get${sanitized}`;
  }

  public buildGateNameToFnMap(dbGates: EdGate[] = []): Map<string, string> {
    const map = new Map<string, string>();
    for (const g of dbGates) {
      if (!g?.name) continue;
      const fn = this.extractFunctionName(g.code || '') || this.toSafeFunctionName(g.name);
      const name = g.name.trim();
      map.set(name, fn);
      map.set(name.toLowerCase(), fn);
      map.set(fn, fn);
      map.set(fn.toLowerCase(), fn);
      if (fn.toLowerCase().startsWith('get') && fn.length > 3) {
        const stem = fn.substring(3).toLowerCase();
        if (!map.has(stem)) map.set(stem, fn);
      }
    }
    return map;
  }

  public buildFnToGateMap(dbGates: EdGate[] = []): Map<string, EdGate> {
    const map = new Map<string, EdGate>();
    for (const g of dbGates) {
      if (!g?.name || !g.code) continue;
      const fn = this.extractFunctionName(g.code);
      if (fn) {
        if (!map.has(fn)) map.set(fn, g);
        if (!map.has(fn.toLowerCase())) map.set(fn.toLowerCase(), g);
      }
    }
    return map;
  }

  public findDbGateByCallName(callName: string, dbGates: EdGate[] = []): EdGate | undefined {
    const raw = (callName || '').trim();
    if (!raw) return undefined;
    const lower = raw.toLowerCase();

    const direct = dbGates.find(g => g?.name?.trim() === raw || g?.name?.trim().toLowerCase() === lower);
    if (direct) return direct;

    return dbGates.find(g => {
      if (!g?.code) return false;
      const fn = this.extractFunctionName(g.code);
      if (!fn) return false;
      const fnLower = fn.toLowerCase();
      if (fnLower === lower) return true;
      return fnLower.startsWith('get') && fnLower.substring(3) === lower;
    });
  }

  private gateUsesMeasurement(gate?: EdGate): boolean {
    const code = gate?.code || '';
    return code.includes('.measure(') || code.includes('.to_instruction(');
  }

  private extractParamCount(code: string): number {
    const m = (code || '').match(/def\s+[^\(\r\n]+?\s*\(([^)]*)\)/);
    if (!m || !m[1].trim()) return 0;
    return m[1].split(/,(?![^\[]*\])/).map(p => p.trim()).filter(Boolean).length;
  }

  private defaultPythonValueForSpec(spec?: GateParamSpec, isArray?: boolean): string {
    if (spec) {
      const def = (spec.defaultValue || '').trim();
      if (def && def !== 'None') {
        return def.replace(/(?<![.\w])pi(?![\w])/g, 'math.pi');
      }
      switch (spec.kind) {
        case 'qubits': return '4';
        case 'subqubits': return '2';
        case 'qubit_list': return '[0, 1]';
        case 'qubit_index': return '0';
        case 'targets': return '[2]';
        case 'iterations': return '2';
        case 'angle': return 'math.pi';
        case 'controls': return '[0]';
        case 'controlled': return '1';
        case 'order': return "'+'";
        case 'list': return '[0]';
        case 'string': return "''";
        default: return '2';
      }
    }
    return isArray ? '[2]' : '2';
  }

  private splitTopLevelArgs(input: string): string[] {
    const result: string[] = [];
    let current = '';
    let parenDepth = 0;
    let bracketDepth = 0;
    let quote: string | null = null;

    for (let i = 0; i < input.length; i++) {
      const ch = input[i];
      if (quote) {
        current += ch;
        if (ch === quote && input[i - 1] !== '\\') {
          quote = null;
        }
        continue;
      }
      if (ch === '\'' || ch === '"') {
        quote = ch;
        current += ch;
      } else if (ch === '(') {
        parenDepth++;
        current += ch;
      } else if (ch === ')') {
        parenDepth = Math.max(0, parenDepth - 1);
        current += ch;
      } else if (ch === '[') {
        bracketDepth++;
        current += ch;
      } else if (ch === ']') {
        bracketDepth = Math.max(0, bracketDepth - 1);
        current += ch;
      } else if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
        if (current.trim()) result.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    if (current.trim()) result.push(current.trim());
    return result;
  }

  private parseAppendStatement(line: string): { calledFn: string; rawArgs: string[]; wireExpr: string } | null {
    const appendIdx = line.indexOf('.append(');
    if (appendIdx < 0) return null;
    const openIdx = appendIdx + '.append('.length - 1;
    let depth = 0;
    let closeIdx = -1;
    let quote: string | null = null;
    for (let i = openIdx; i < line.length; i++) {
      const ch = line[i];
      if (quote) {
        if (ch === quote && line[i - 1] !== '\\') quote = null;
        continue;
      }
      if (ch === '\'' || ch === '"') quote = ch;
      else if (ch === '(') depth++;
      else if (ch === ')') {
        depth--;
        if (depth === 0) {
          closeIdx = i;
          break;
        }
      }
    }
    if (closeIdx < 0) return null;

    const inner = line.substring(openIdx + 1, closeIdx);
    const appendArgs = this.splitTopLevelArgs(inner);
    if (appendArgs.length === 0) return null;

    const callExpr = appendArgs[0];
    const fnMatch = callExpr.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*\(([\s\S]*)\)$/);
    if (!fnMatch) return null;

    return {
      calledFn: fnMatch[1],
      rawArgs: this.splitTopLevelArgs(fnMatch[2]),
      wireExpr: (appendArgs[1] || '').trim()
    };
  }

  private simplifySum(a: string, b: string): string {
    const left = a.trim();
    const right = b.trim();
    if (!left || left === '0') return right || '0';
    if (!right || right === '0') return left;
    if (/^\d+$/.test(left) && /^\d+$/.test(right)) {
      return String(Number(left) + Number(right));
    }
    const leftSub = left.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*-\s*([A-Za-z0-9_]+)$/);
    if (leftSub && leftSub[2] === right) return leftSub[1];
    const rightSub = right.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*-\s*([A-Za-z0-9_]+)$/);
    if (rightSub && rightSub[2] === left) return rightSub[1];
    if (leftSub && /^\d+$/.test(leftSub[2]) && /^\d+$/.test(right)) {
      const diff = Number(right) - Number(leftSub[2]);
      if (diff === 0) return leftSub[1];
      return diff > 0 ? `${leftSub[1]} + ${diff}` : `${leftSub[1]} - ${-diff}`;
    }
    if (rightSub && /^\d+$/.test(rightSub[2]) && /^\d+$/.test(left)) {
      const diff = Number(left) - Number(rightSub[2]);
      if (diff === 0) return rightSub[1];
      return diff > 0 ? `${rightSub[1]} + ${diff}` : `${rightSub[1]} - ${-diff}`;
    }
    return `${left} + ${right}`;
  }

  private simplifyRangeLength(start: string, endExclusive: string): string {
    const s = start.trim();
    const e = endExclusive.trim();
    if (s === '0') return e;
    if (/^\d+$/.test(s) && /^\d+$/.test(e)) {
      return String(Math.max(1, Number(e) - Number(s)));
    }
    return `${e} - ${s}`;
  }

  /**
   * Generates a parameterized Qiskit Python function `def get<GateName>(...)` from a DSL AST.
   * Supports reserved total qubits `n`, arbitrary sub-register sizes (`H(m)`, `H(n - 1)`),
   * tensor products (`&` / `||`), explicit target qubit wires (`@ [0, 2]`, `@ [0..m-1]`, `@ [qs]`),
   * and repetition loops (`[ ... ]{k}`).
   */
  public generateGenericGatePythonCode(ast: ASTNode, gateName: string, dbGates: EdGate[] = []): string {
    const effectiveName = (gateName || '').trim()
      || (ast.type === 'ASSIGNMENT' ? (ast as AssignmentNode).identifier : 'CustomGate');
    const rawName = effectiveName.replace(/[^a-zA-Z0-9_]/g, '_') || 'CustomGate';
    if (rawName === RESERVED_QUBITS_VAR) {
      throw new Error(`'${RESERVED_QUBITS_VAR}' is reserved for the number of qubits and cannot be used as a gate name.`);
    }
    const fnName = this.toSafeFunctionName(rawName);
    const gateToFn = this.buildGateNameToFnMap(dbGates);

    const pythonLines: string[] = [];
    const orderedParams: string[] = [];
    const seenParams = new Set<string>();
    const paramDefaults = new Map<string, string>();
    const paramKinds = new Map<string, GateParamKind>();
    let minRequiredQubits = 1;
    let containsMeasurement = false;

    const registerVariable = (
      name: string,
      options?: { isArray?: boolean; inheritedSpec?: GateParamSpec; explicitDefault?: string; kind?: GateParamKind }
    ) => {
      if (!name || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return;
      if (!seenParams.has(name)) {
        seenParams.add(name);
        orderedParams.push(name);
      }
      if (options?.kind && !paramKinds.has(name)) {
        paramKinds.set(name, options.kind);
      } else if (options?.inheritedSpec && !paramKinds.has(name)) {
        paramKinds.set(name, options.inheritedSpec.kind);
      }
      if (options?.explicitDefault !== undefined && !paramDefaults.has(name)) {
        paramDefaults.set(name, options.explicitDefault);
      } else if (!paramDefaults.has(name) && (options?.inheritedSpec || options?.isArray || options?.kind)) {
        const derived = options?.inheritedSpec
          ? this.defaultPythonValueForSpec(options.inheritedSpec, options.isArray)
          : (options?.kind === 'qubit_list'
            ? '[0, 1]'
            : (options?.kind === 'qubit_index'
              ? '0'
              : (options?.kind === 'iterations' || options?.kind === 'subqubits'
                ? '2'
                : (options?.isArray ? '[2]' : '2'))));
        paramDefaults.set(name, derived);
      }
    };

    const registerExprVariables = (exprStr: string, defaultKind: GateParamKind = 'subqubits') => {
      const tokens = exprStr.match(/\b[A-Za-z_][A-Za-z0-9_]*\b/g) || [];
      for (const tok of tokens) {
        if (tok === RESERVED_QUBITS_VAR || tok === 'math' || tok === 'pi' || tok === 'len' || tok === 'range' || tok === 'True' || tok === 'False') {
          continue;
        }
        registerVariable(tok, {
          kind: defaultKind,
          explicitDefault: defaultKind === 'qubit_index' ? '0' : '2'
        });
      }
    };

    const formatArg = (arg: any, inheritedSpec?: GateParamSpec): string => {
      if (isIdentNode(arg)) {
        registerVariable(arg.name, { inheritedSpec });
        return arg.name;
      }
      if (Array.isArray(arg)) {
        if (arg.length === 1 && isIdentNode(arg[0])) {
          if (arg[0].name === RESERVED_QUBITS_VAR) {
            throw new Error(`'${RESERVED_QUBITS_VAR}' is reserved for the number of qubits and cannot be used as a list parameter '[${RESERVED_QUBITS_VAR}]'.`);
          }
          registerVariable(arg[0].name, { isArray: true, inheritedSpec });
          return arg[0].name;
        }
        return `[${arg.map(item => formatArg(item)).join(', ')}]`;
      }
      if (typeof arg === 'number') {
        if (arg === Math.PI) return 'math.pi';
        return String(arg);
      }
      if (typeof arg === 'boolean') {
        return arg ? 'True' : 'False';
      }
      if (typeof arg === 'string') {
        const trimmed = arg.trim();
        if (/^[a-zA-Z0-9_\s+\-*/().]+$/.test(trimmed) && /[+\-*/]/.test(trimmed) && trimmed !== '+' && trimmed !== '-') {
          registerExprVariables(trimmed, inheritedSpec?.kind === 'angle' ? 'angle' : 'subqubits');
          return trimmed;
        }
        return `'${arg}'`;
      }
      return String(arg);
    };

    const resolveTargetWires = (qubitsSpec: any): { wireExpr: string; countExpr: string } => {
      if (isRangeArg(qubitsSpec)) {
        const startStr = isIdentNode(qubitsSpec.start)
          ? (qubitsSpec.start.name === RESERVED_QUBITS_VAR
            ? RESERVED_QUBITS_VAR
            : (registerVariable(qubitsSpec.start.name, { kind: 'qubit_index', explicitDefault: '0' }), qubitsSpec.start.name))
          : formatArg(qubitsSpec.start);
        const endStr = isIdentNode(qubitsSpec.end)
          ? (qubitsSpec.end.name === RESERVED_QUBITS_VAR
            ? RESERVED_QUBITS_VAR
            : (registerVariable(qubitsSpec.end.name, { kind: 'qubit_index', explicitDefault: '1' }), qubitsSpec.end.name))
          : formatArg(qubitsSpec.end);
        const endExclusive = this.simplifySum(endStr, '1');
        const wireExpr = startStr === '0'
          ? `list(range(${endExclusive}))`
          : `list(range(${startStr}, ${endExclusive}))`;
        return { wireExpr, countExpr: this.simplifyRangeLength(startStr, endExclusive) };
      }

      if (Array.isArray(qubitsSpec)) {
        if (qubitsSpec.length === 1 && isIdentNode(qubitsSpec[0])) {
          const listVar = qubitsSpec[0].name;
          if (listVar === RESERVED_QUBITS_VAR) {
            throw new Error(`'${RESERVED_QUBITS_VAR}' is reserved for the number of qubits and cannot be used as a target qubit list '[${RESERVED_QUBITS_VAR}]'. Use '@ [${RESERVED_QUBITS_VAR} - 1]' for the last qubit.`);
          }
          registerVariable(listVar, { isArray: true, kind: 'qubit_list', explicitDefault: '[0, 1]' });
          return { wireExpr: listVar, countExpr: `len(${listVar})` };
        }
        const items = qubitsSpec.map(item => {
          if (isIdentNode(item)) {
            if (item.name === RESERVED_QUBITS_VAR) {
              throw new Error(`'${RESERVED_QUBITS_VAR}' is reserved for the number of qubits; qubit indices range from 0 to ${RESERVED_QUBITS_VAR} - 1.`);
            }
            registerVariable(item.name, { kind: 'qubit_index', explicitDefault: '0' });
            return item.name;
          }
          return formatArg(item);
        });
        return { wireExpr: `[${items.join(', ')}]`, countExpr: String(items.length) };
      }

      if (isIdentNode(qubitsSpec)) {
        if (qubitsSpec.name === RESERVED_QUBITS_VAR) {
          throw new Error(`'${RESERVED_QUBITS_VAR}' is reserved for the number of qubits; use '@ [${RESERVED_QUBITS_VAR} - 1]' for the last qubit index.`);
        }
        registerVariable(qubitsSpec.name, { kind: 'qubit_index', explicitDefault: '0' });
        return { wireExpr: `[${qubitsSpec.name}]`, countExpr: '1' };
      }

      const singleVal = formatArg(qubitsSpec);
      return { wireExpr: `[${singleVal}]`, countExpr: '1' };
    };

    const resolveFn = (name: string): string => {
      const raw = (name || '').trim();
      if (gateToFn.has(raw)) return gateToFn.get(raw)!;
      const lower = raw.toLowerCase();
      if (gateToFn.has(lower)) return gateToFn.get(lower)!;
      return this.toSafeFunctionName(raw);
    };

    const estimateNodeSpan = (node: ASTNode): string => {
      switch (node.type) {
        case 'CALL': {
          const call = node as CallNode;
          const args = call.args || [];
          if (args.length > 0 && args[0] !== undefined && args[0] !== null) {
            if (isIdentNode(args[0])) return args[0].name;
            if (typeof args[0] === 'number') return String(args[0]);
            if (typeof args[0] === 'string') return args[0].trim();
          }
          const dbGate = this.findDbGateByCallName(call.name, dbGates);
          return String(dbGate?.qubits && dbGate.qubits > 0 ? dbGate.qubits : 1);
        }
        case 'TARGET': {
          return resolveTargetWires((node as TargetNode).qubits).countExpr;
        }
        case 'REPEAT': {
          return estimateNodeSpan((node as RepeatNode).body);
        }
        case 'SEQUENCE': {
          const children = (node as SequenceNode).children;
          return children.length > 0 ? estimateNodeSpan(children[0]) : '1';
        }
        case 'TENSOR': {
          let total = '0';
          for (const child of (node as TensorNode).children) {
            total = this.simplifySum(total, estimateNodeSpan(child));
          }
          return total;
        }
        case 'ASSIGNMENT': {
          return estimateNodeSpan((node as AssignmentNode).expression);
        }
        default:
          return '1';
      }
    };

    const NATIVE_LIST_KINDS = new Set<GateParamKind>(['targets', 'controls', 'qubit_list', 'list']);
    const nonBroadcastableVars = new Set<string>([RESERVED_QUBITS_VAR]);
    const broadcastCandidateVars = new Set<string>();

    const collectExprIdentifiers = (exprStr: string): string[] => {
      const tokens = exprStr.match(/\b[A-Za-z_][A-Za-z0-9_]*\b/g) || [];
      return tokens.filter(
        tok => tok !== RESERVED_QUBITS_VAR && tok !== 'math' && tok !== 'pi'
          && tok !== 'len' && tok !== 'range' && tok !== 'True' && tok !== 'False'
      );
    };

    const analyzeBroadcastEligibility = (node: ASTNode): void => {
      switch (node.type) {
        case 'ASSIGNMENT':
          analyzeBroadcastEligibility((node as AssignmentNode).expression);
          break;
        case 'SEQUENCE':
          for (const ch of (node as SequenceNode).children) analyzeBroadcastEligibility(ch);
          break;
        case 'TENSOR':
          for (const ch of (node as TensorNode).children) analyzeBroadcastEligibility(ch);
          break;
        case 'TARGET': {
          const t = node as TargetNode;
          const qSpec = t.qubits;
          if (isRangeArg(qSpec)) {
            if (isIdentNode(qSpec.start)) nonBroadcastableVars.add(qSpec.start.name);
            if (isIdentNode(qSpec.end)) nonBroadcastableVars.add(qSpec.end.name);
          } else if (Array.isArray(qSpec)) {
            for (const item of qSpec) {
              if (isIdentNode(item)) nonBroadcastableVars.add(item.name);
            }
          } else if (isIdentNode(qSpec)) {
            nonBroadcastableVars.add(qSpec.name);
          }
          analyzeBroadcastEligibility(t.body);
          break;
        }
        case 'REPEAT': {
          const rep = node as RepeatNode;
          if (isIdentNode(rep.count)) nonBroadcastableVars.add(rep.count.name);
          analyzeBroadcastEligibility(rep.body);
          break;
        }
        case 'CALL': {
          const call = node as CallNode;
          const args = call.args || [];
          const dbGate = this.findDbGateByCallName(call.name, dbGates);
          const dbGateParams = dbGate ? this.extractGateParameters(dbGate, dbGates) : [];

          if (!dbGate && call.name.trim() === 'I') {
            if (args.length > 0 && args[0] !== undefined && args[0] !== null) {
              if (isIdentNode(args[0])) nonBroadcastableVars.add(args[0].name);
              else if (typeof args[0] === 'string') {
                for (const id of collectExprIdentifiers(args[0])) nonBroadcastableVars.add(id);
              }
            }
            break;
          }

          if (args.length > 0 && args[0] !== undefined && args[0] !== null) {
            const firstSpec = dbGateParams[0];
            if (!firstSpec || firstSpec.kind === 'qubits') {
              if (isIdentNode(args[0])) nonBroadcastableVars.add(args[0].name);
              else if (typeof args[0] === 'string') {
                for (const id of collectExprIdentifiers(args[0])) nonBroadcastableVars.add(id);
              }
            }
          }

          for (let k = 1; k < args.length; k++) {
            const rawArg = args[k];
            const targetSpec = dbGateParams[k];
            const isNativeListTarget = targetSpec ? NATIVE_LIST_KINDS.has(targetSpec.kind) : false;
            const isNonBroadcastKind = targetSpec
              ? (targetSpec.kind === 'order' || targetSpec.kind === 'qubits' || targetSpec.kind === 'subqubits' || targetSpec.kind === 'iterations')
              : false;

            const markVar = (vName: string) => {
              if (!vName || vName === RESERVED_QUBITS_VAR) return;
              if (isNativeListTarget || isNonBroadcastKind) {
                nonBroadcastableVars.add(vName);
              } else {
                broadcastCandidateVars.add(vName);
              }
            };

            if (targetSpec && targetSpec.kind === 'angle' && !isIdentNode(rawArg)) {
              markVar(targetSpec.name);
            } else if (isIdentNode(rawArg)) {
              markVar(rawArg.name);
            } else if (Array.isArray(rawArg) && rawArg.length === 1 && isIdentNode(rawArg[0])) {
              markVar(rawArg[0].name);
            } else if (typeof rawArg === 'string') {
              const trimmed = rawArg.trim();
              if (/^[a-zA-Z0-9_\s+\-*/().]+$/.test(trimmed) && /[+\-*/]/.test(trimmed) && trimmed !== '+' && trimmed !== '-') {
                for (const id of collectExprIdentifiers(trimmed)) markVar(id);
              }
            }
          }
          break;
        }
      }
    };

    analyzeBroadcastEligibility(ast);
    const broadcastVars = new Set<string>(
      Array.from(broadcastCandidateVars).filter(v => !nonBroadcastableVars.has(v))
    );

    const getUsedBroadcastVars = (node: ASTNode): string[] => {
      const found: string[] = [];
      const seen = new Set<string>();
      const addIfBroadcast = (name: string) => {
        if (broadcastVars.has(name) && !seen.has(name)) {
          seen.add(name);
          found.push(name);
        }
      };
      const walk = (n: ASTNode) => {
        switch (n.type) {
          case 'ASSIGNMENT': walk((n as AssignmentNode).expression); break;
          case 'SEQUENCE': for (const c of (n as SequenceNode).children) walk(c); break;
          case 'TENSOR': for (const c of (n as TensorNode).children) walk(c); break;
          case 'TARGET': walk((n as TargetNode).body); break;
          case 'REPEAT': walk((n as RepeatNode).body); break;
          case 'CALL': {
            const call = n as CallNode;
            const args = call.args || [];
            const dbGate = this.findDbGateByCallName(call.name, dbGates);
            const dbGateParams = dbGate ? this.extractGateParameters(dbGate, dbGates) : [];
            for (let k = 1; k < args.length; k++) {
              const rawArg = args[k];
              const targetSpec = dbGateParams[k];
              if (targetSpec && targetSpec.kind === 'angle' && !isIdentNode(rawArg)) {
                addIfBroadcast(targetSpec.name);
              } else if (isIdentNode(rawArg)) {
                addIfBroadcast(rawArg.name);
              } else if (Array.isArray(rawArg) && rawArg.length === 1 && isIdentNode(rawArg[0])) {
                addIfBroadcast(rawArg[0].name);
              } else if (typeof rawArg === 'string') {
                const trimmed = rawArg.trim();
                if (/^[a-zA-Z0-9_\s+\-*/().]+$/.test(trimmed) && /[+\-*/]/.test(trimmed) && trimmed !== '+' && trimmed !== '-') {
                  for (const id of collectExprIdentifiers(trimmed)) addIfBroadcast(id);
                }
              }
            }
            break;
          }
        }
      };
      walk(node);
      return found;
    };

    const substituteBoundVars = (expr: string, boundVars: Set<string>): string => {
      if (boundVars.size === 0 || !expr || /^['"].*['"]$/.test(expr.trim())) {
        return expr;
      }
      let out = expr;
      for (const v of boundVars) {
        out = out.replace(new RegExp(`\\b${v}\\b`, 'g'), `_${v}`);
      }
      return out;
    };

    type WireContext =
      | { mode: 'default' }
      | { mode: 'offset'; startExpr: string }
      | { mode: 'explicit'; wireExpr: string; countExpr: string };

    const traverse = (
      node: ASTNode,
      indent: string = '\t',
      wireCtx: WireContext = { mode: 'default' },
      boundVars: Set<string> = new Set<string>()
    ) => {
      switch (node.type) {
        case 'IDENT': {
          registerVariable((node as IdentNode).name);
          break;
        }
        case 'ASSIGNMENT': {
          traverse((node as AssignmentNode).expression, indent, wireCtx, boundVars);
          break;
        }
        case 'SEQUENCE': {
          const children = (node as SequenceNode).children;
          // Identify unbound broadcast vars spanning multiple children (e.g. Binary(n, m) · CZ(n) · Binary(n, m))
          const childVars = children.map(ch => getUsedBroadcastVars(ch).filter(v => !boundVars.has(v)));
          const varBounds = new Map<string, { start: number; end: number }>();
          for (let idx = 0; idx < children.length; idx++) {
            for (const v of childVars[idx]) {
              const existing = varBounds.get(v);
              if (!existing) {
                varBounds.set(v, { start: idx, end: idx });
              } else {
                existing.end = idx;
              }
            }
          }

          interface SpanGroup { start: number; end: number; vars: string[]; }
          const spanningGroups: SpanGroup[] = [];
          for (const [v, b] of varBounds.entries()) {
            if (b.start < b.end) {
              spanningGroups.push({ start: b.start, end: b.end, vars: [v] });
            }
          }
          spanningGroups.sort((a, b) => a.start - b.start || a.end - b.end);
          const mergedGroups: SpanGroup[] = [];
          for (const g of spanningGroups) {
            const last = mergedGroups[mergedGroups.length - 1];
            if (last && g.start <= last.end) {
              last.end = Math.max(last.end, g.end);
              for (const v of g.vars) {
                if (!last.vars.includes(v)) last.vars.push(v);
              }
            } else {
              mergedGroups.push({ start: g.start, end: g.end, vars: [...g.vars] });
            }
          }

          let idx = 0;
          while (idx < children.length) {
            const group = mergedGroups.find(g => g.start === idx);
            if (group) {
              let innerIndent = indent;
              const nextBound = new Set(boundVars);
              for (const v of group.vars) {
                pythonLines.push(`${innerIndent}for _${v} in (${v} if isinstance(${v}, (list, tuple)) else [${v}]):`);
                innerIndent += '\t';
                nextBound.add(v);
              }
              for (let j = group.start; j <= group.end; j++) {
                traverse(children[j], innerIndent, wireCtx, nextBound);
              }
              idx = group.end + 1;
            } else {
              traverse(children[idx], indent, wireCtx, boundVars);
              idx++;
            }
          }
          break;
        }
        case 'TENSOR': {
          const tensor = node as TensorNode;
          const childVars = tensor.children.map(ch => getUsedBroadcastVars(ch).filter(v => !boundVars.has(v)));
          const varCount = new Map<string, number>();
          for (const vs of childVars) {
            for (const v of vs) varCount.set(v, (varCount.get(v) || 0) + 1);
          }
          const sharedVars = Array.from(varCount.entries()).filter(([, c]) => c > 1).map(([v]) => v);
          let innerIndent = indent;
          const nextBound = new Set(boundVars);
          for (const v of sharedVars) {
            pythonLines.push(`${innerIndent}for _${v} in (${v} if isinstance(${v}, (list, tuple)) else [${v}]):`);
            innerIndent += '\t';
            nextBound.add(v);
          }
          let currentOffset = wireCtx.mode === 'offset' ? wireCtx.startExpr : '0';
          for (const child of tensor.children) {
            const childSpan = estimateNodeSpan(child);
            traverse(child, innerIndent, { mode: 'offset', startExpr: currentOffset }, nextBound);
            currentOffset = this.simplifySum(currentOffset, childSpan);
          }
          break;
        }
        case 'TARGET': {
          const target = node as TargetNode;
          const resolved = resolveTargetWires(target.qubits);
          traverse(target.body, indent, {
            mode: 'explicit',
            wireExpr: resolved.wireExpr,
            countExpr: resolved.countExpr
          }, boundVars);
          break;
        }
        case 'REPEAT': {
          const rep = node as RepeatNode;
          let countExpr: string;
          if (isIdentNode(rep.count)) {
            if (rep.count.name !== RESERVED_QUBITS_VAR) {
              registerVariable(rep.count.name, { kind: 'iterations', explicitDefault: '2' });
            }
            countExpr = rep.count.name;
          } else {
            countExpr = String(rep.count);
          }
          pythonLines.push(`${indent}for _ in range(${countExpr}):`);
          traverse(rep.body, indent + '\t', wireCtx, boundVars);
          break;
        }
        case 'CALL': {
          const call = node as CallNode;
          const args = call.args || [];
          const dbGate = this.findDbGateByCallName(call.name, dbGates);

          // Identity wire skip when `I(...)` is used in tensor expressions and no custom `I` gate exists in DB
          if (!dbGate && call.name.trim() === 'I') {
            if (args.length > 0 && args[0] !== undefined && args[0] !== null) {
              if (isIdentNode(args[0]) && args[0].name !== RESERVED_QUBITS_VAR) {
                registerVariable(args[0].name, { kind: 'subqubits', explicitDefault: '1' });
              } else if (typeof args[0] === 'string') {
                registerExprVariables(args[0], 'subqubits');
              }
            }
            break;
          }

          const targetFn = resolveFn(call.name);
          const isMeasureOp = this.gateUsesMeasurement(dbGate);
          if (isMeasureOp) {
            containsMeasurement = true;
          }
          if (dbGate?.qubits && dbGate.qubits > minRequiredQubits) {
            minRequiredQubits = dbGate.qubits;
          }

          const dbGateParams = dbGate ? this.extractGateParameters(dbGate, dbGates) : [];
          const firstParamSpec = dbGateParams[0];

          let qubitArg: string;
          if (args.length > 0 && args[0] !== undefined && args[0] !== null) {
            if (isIdentNode(args[0])) {
              if (args[0].name === RESERVED_QUBITS_VAR) {
                registerVariable(RESERVED_QUBITS_VAR, {
                  kind: 'qubits',
                  inheritedSpec: firstParamSpec
                });
              } else if (!firstParamSpec || firstParamSpec.kind === 'qubits') {
                // Any non-`n` variable in a sub-gate's qubit-count slot becomes a sub-register size parameter
                registerVariable(args[0].name, {
                  kind: 'subqubits',
                  explicitDefault: '2'
                });
              } else {
                registerVariable(args[0].name, { inheritedSpec: firstParamSpec });
              }
              qubitArg = args[0].name;
            } else {
              qubitArg = formatArg(args[0], firstParamSpec);
            }
          } else if (wireCtx.mode === 'explicit') {
            qubitArg = wireCtx.countExpr;
          } else if (wireCtx.mode === 'offset') {
            qubitArg = String(dbGate?.qubits && dbGate.qubits > 0 ? dbGate.qubits : 1);
          } else {
            registerVariable(RESERVED_QUBITS_VAR, { kind: 'qubits' });
            qubitArg = RESERVED_QUBITS_VAR;
          }

          let callArgs: string[] = [];
          if (args.length === 0) {
            const paramCount = dbGate?.code ? this.extractParamCount(dbGate.code) : 1;
            if (paramCount > 0) {
              callArgs = [qubitArg];
            }
          } else {
            callArgs = [qubitArg];
            for (let k = 1; k < args.length; k++) {
              const rawArg = args[k];
              const targetSpec = dbGateParams[k];

              // If the user passes a literal angle (e.g. pi or pi/2) into a sub-gate's angle parameter,
              // expose that parameter on the generated function with the literal as its default value.
              if (targetSpec && targetSpec.kind === 'angle' && !isIdentNode(rawArg)) {
                const angleExpr = formatArg(rawArg);
                registerVariable(targetSpec.name, { kind: 'angle', explicitDefault: angleExpr });
                callArgs.push(targetSpec.name);
              } else {
                callArgs.push(formatArg(rawArg, targetSpec));
              }
            }
          }

          let wireExpr: string;
          if (wireCtx.mode === 'explicit') {
            wireExpr = wireCtx.wireExpr;
          } else if (wireCtx.mode === 'offset') {
            if (wireCtx.startExpr === '0') {
              wireExpr = qubitArg === '1' ? '[0]' : `list(range(${qubitArg}))`;
            } else if (qubitArg === '1') {
              wireExpr = `[${wireCtx.startExpr}]`;
            } else {
              wireExpr = `list(range(${wireCtx.startExpr}, ${this.simplifySum(wireCtx.startExpr, qubitArg)}))`;
            }
          } else {
            wireExpr = qubitArg === '1' ? '[0]' : `list(range(${qubitArg}))`;
          }

          const localBroadcastVars = getUsedBroadcastVars(node).filter(v => !boundVars.has(v));
          let callIndent = indent;
          const activeBound = new Set(boundVars);
          for (const v of localBroadcastVars) {
            pythonLines.push(`${callIndent}for _${v} in (${v} if isinstance(${v}, (list, tuple)) else [${v}]):`);
            callIndent += '\t';
            activeBound.add(v);
          }

          const finalCallArgs = callArgs.map(a => substituteBoundVars(a, activeBound));
          if (isMeasureOp) {
            pythonLines.push(`${callIndent}U.append(${targetFn}(${finalCallArgs.join(', ')}), ${wireExpr}, ${wireExpr})`);
          } else {
            pythonLines.push(`${callIndent}U.append(${targetFn}(${finalCallArgs.join(', ')}), ${wireExpr})`);
          }
          break;
        }
      }
    };

    traverse(ast, '\t');

    const qubitVar = RESERVED_QUBITS_VAR;
    if (!seenParams.has(qubitVar)) {
      orderedParams.unshift(qubitVar);
      seenParams.add(qubitVar);
      paramKinds.set(qubitVar, 'qubits');
    }

    const hasControlParams = Array.from(paramKinds.values()).some(k => k === 'controls' || k === 'controlled');
    const hasTargetsOrIter = Array.from(paramKinds.values()).some(k => k === 'targets' || k === 'iterations');
    const defaultQubits = Math.max(minRequiredQubits, hasControlParams && !hasTargetsOrIter ? 2 : 4);
    paramDefaults.set(qubitVar, String(defaultQubits));

    // Ensure the circuit's qubit variable comes first, followed by all other user variables in exact written order
    const finalParamOrder = [qubitVar, ...orderedParams.filter(p => p !== qubitVar)];
    const paramList = finalParamOrder.map(p => `${p} = ${paramDefaults.get(p) ?? '2'}`);

    const circuitInit = containsMeasurement
      ? `\tU = QuantumCircuit(${qubitVar}, ${qubitVar}, name="${rawName}")\n`
      : `\tU = QuantumCircuit(${qubitVar}, name="${rawName}")\n`;
    const header = `def ${fnName}(${paramList.join(', ')}) : \n${circuitInit}`;
    const body = pythonLines.length > 0 ? pythonLines.join('\n') + '\n' : '\tpass\n';
    const footer = containsMeasurement ? `\treturn U.to_instruction()\n` : `\treturn U.to_gate()\n`;

    return header + body + footer;
  }

  /**
   * Decompiles Qiskit Python function code back into its equivalent Quantum DSL expression
   * using the dynamic reverse map built exclusively from database gates.
   */
  public decompileGenericGatePythonCode(
    pythonCode: string,
    dbGates: EdGate[] = []
  ): { expression: string; gateName: string } {
    if (!pythonCode || !pythonCode.trim()) {
      return { expression: '', gateName: '' };
    }

    let gateName = '';
    const nameMatch = pythonCode.match(/name\s*=\s*["']([^"']+)["']/);
    const defMatch = pythonCode.match(/^\s*def\s+([^\(\r\n]+?)\s*\(/m);

    if (nameMatch && nameMatch[1]) {
      gateName = nameMatch[1].trim();
    } else if (defMatch && defMatch[1]) {
      const rawFn = defMatch[1].trim();
      gateName = rawFn.startsWith('get') && rawFn.length > 3 ? rawFn.substring(3) : rawFn;
    }

    const rawLines = pythonCode.split(/\r?\n/);
    const bodyLines: string[] = [];
    let inFunction = false;

    for (const rawLine of rawLines) {
      const trimmed = rawLine.trim();
      if (!inFunction) {
        if (trimmed.startsWith('def ')) inFunction = true;
        continue;
      }
      if (trimmed.startsWith('return ')
        || ((trimmed.endsWith('.to_gate()') || trimmed.endsWith('.to_instruction()')) && !trimmed.includes('append'))) {
        break;
      }
      if (trimmed.startsWith('U = QuantumCircuit') || trimmed.startsWith('qc = QuantumCircuit')) {
        continue;
      }
      if (trimmed === 'pass' || !trimmed || trimmed.startsWith('# Custom operation:')) {
        continue;
      }
      bodyLines.push(rawLine);
    }

    const fnToGate = this.buildFnToGateMap(dbGates);
    const operations = this.parsePythonLinesToOperations(bodyLines, fnToGate, dbGates);
    const opsString = operations.join(' · ');
    const expression = gateName && opsString ? `${gateName} = ${opsString}` : opsString;

    return { expression, gateName };
  }

  /**
   * Adapts a database (or temporal) gate's Python code to placement parameters by iterating
   * over the gate's declared `def` signature directly.
   */
  public adaptGateCode(
    gateType: string,
    n: number,
    gateName: string,
    params: any,
    dbGates: EdGate[] = [],
    overrideCode?: string
  ): string {
    const safeN = Math.max(1, Number(n) || 1);
    const effectiveType = (gateType || gateName || '').trim();
    const effectiveName = (gateName || effectiveType || 'CustomGate').trim();
    const targetFn = this.toSafeFunctionName(effectiveName);

    let baseCode = (overrideCode || '').trim();
    if (!baseCode) {
      const found = dbGates.find(g => g?.name === effectiveType || g?.name === effectiveName)
        || dbGates.find(g => g?.name?.toLowerCase() === effectiveType.toLowerCase() || g?.name?.toLowerCase() === effectiveName.toLowerCase());
      baseCode = (found?.code || '').trim();
    }

    if (!baseCode) {
      const rawLabel = effectiveName.replace(/[^a-zA-Z0-9_]/g, '_') || 'CustomGate';
      return `def ${targetFn}(n = ${safeN}) : \n\tU = QuantumCircuit(n, name="${rawLabel}")\n\treturn U.to_gate()\n`;
    }

    let adapted = baseCode;
    const existingFn = this.extractFunctionName(adapted);
    if (existingFn && effectiveName !== effectiveType && existingFn !== targetFn) {
      adapted = adapted.replace(new RegExp(`^def\\s+${existingFn}\\b`, 'm'), `def ${targetFn}`);
    }

    const gateSpecs = this.extractGateParameters({ name: effectiveName, code: adapted } as EdGate, dbGates);
    const specByName = new Map(gateSpecs.map(s => [s.name, s]));

    const defMatch = adapted.match(/^(def\s+[A-Za-z0-9_]+\s*\()([^)]*)(\)\s*:)/m);
    if (defMatch) {
      const rawParts = defMatch[2].split(/,(?![^\[]*\])/).map(s => s.trim()).filter(Boolean);
      const valuesMap = (params && typeof params.values === 'object' && params.values) ? params.values : {};
      const customMap = (params && typeof params.customParams === 'object' && params.customParams) ? params.customParams : {};
      let hadAngleParamInDef = false;

      const updatedParts = rawParts.map(part => {
        const eqIdx = part.indexOf('=');
        const paramName = (eqIdx >= 0 ? part.substring(0, eqIdx) : part).trim();
        const currentDefault = eqIdx >= 0 ? part.substring(eqIdx + 1).trim() : '';
        if (!paramName) return part;

        const spec = specByName.get(paramName);
        const kind = spec?.kind;
        if (kind === 'qubits') {
          return `${paramName} = ${safeN}`;
        }
        if (!params) return part;
        if (kind === 'angle') {
          hadAngleParamInDef = true;
        }

        // Resolve by exact parameter name first, then semantic kind fallback for legacy callers
        let val: any = valuesMap[paramName] !== undefined
          ? valuesMap[paramName]
          : (customMap[paramName] !== undefined ? customMap[paramName] : params[paramName]);
        if (val === undefined && kind) {
          if (kind === 'targets') val = params.targets ?? params.values ?? params.value;
          else if (kind === 'iterations') val = params.iterations ?? params.k;
          else if (kind === 'controls') val = params.controls ?? params.control;
          else if (kind === 'controlled') val = params.controlled ?? params.target;
          else if (kind === 'angle') val = params.phase ?? params.alpha;
          else if (kind === 'order') val = params.order;
        }

        if (val === undefined || val === null || String(val).trim() === '') {
          return part;
        }

        if (kind === 'targets' || kind === 'controls' || kind === 'qubit_list' || kind === 'list' || currentDefault.startsWith('[')) {
          const items = Array.isArray(val)
            ? val.map(x => String(x).trim()).filter(Boolean)
            : String(val).replace(/^\[|\]$/g, '').split(',').map(x => x.trim()).filter(Boolean);
          const formattedItems = items.map(item => item.replace(/(?<![.\w])pi(?![\w])/g, 'math.pi'));
          return formattedItems.length > 0 ? `${paramName} = [${formattedItems.join(', ')}]` : part;
        }
        if (kind === 'order' || kind === 'string' || /^['"]/.test(currentDefault)) {
          const unquoted = String(val).trim().replace(/^['"]|['"]$/g, '');
          return `${paramName} = '${unquoted}'`;
        }
        if (kind === 'controlled' || kind === 'iterations' || kind === 'subqubits' || kind === 'qubit_index') {
          const num = Number(val);
          return !isNaN(num) ? `${paramName} = ${num}` : part;
        }
        // Any general variable (number, angle, etc.) that received multiple values -> format as Python list [v1, v2]
        if (Array.isArray(val)) {
          const formattedItems = val
            .map(x => String(x).trim())
            .filter(Boolean)
            .map(item => item.replace(/(?<![.\w])pi(?![\w])/g, 'math.pi'));
          return formattedItems.length > 0 ? `${paramName} = [${formattedItems.join(', ')}]` : part;
        }
        const rawStr = String(val).trim();
        if (rawStr.includes(',') || (rawStr.startsWith('[') && rawStr.endsWith(']'))) {
          const items = rawStr.replace(/^\[|\]$/g, '').split(',').map(x => x.trim()).filter(Boolean)
            .map(item => item.replace(/(?<![.\w])pi(?![\w])/g, 'math.pi'));
          return items.length > 0 ? `${paramName} = [${items.join(', ')}]` : part;
        }
        const formatted = rawStr.replace(/(?<![.\w])pi(?![\w])/g, 'math.pi');
        return `${paramName} = ${formatted}`;
      });

      adapted = adapted.replace(defMatch[0], `${defMatch[1]}${updatedParts.join(', ')}${defMatch[3]}`);

      // Adapt pre-existing DB gates that pass a literal math.pi into a sub-gate call without exposing an angle parameter in `def`
      if (params && !hadAngleParamInDef) {
        const angleSpec = gateSpecs.find(s => s.kind === 'angle');
        const rawPhase = (angleSpec ? (valuesMap[angleSpec.name] ?? params[angleSpec.name]) : undefined)
          ?? params.phase ?? params.alpha;
        if (rawPhase !== undefined && String(rawPhase).trim()) {
          const phaseExpr = String(rawPhase).trim().replace(/(?<![.\w])pi(?![\w])/g, 'math.pi');
          adapted = adapted.replace(
            /(\.\s*append\s*\(\s*get[A-Za-z0-9_]+\s*\(\s*[^,)]+\s*,\s*)math\.pi(?:\s*[/*+-]\s*[0-9.]+)?/g,
            `$1${phaseExpr}`
          );
        }
      }
    }

    return adapted;
  }

  /**
   * Introspects a gate's Python definition AND actual body usage (including sub-gate calls
   * resolved from `dbGates`) to return the exact ordered list of parameters the user must
   * configure when placing this gate on the grid — works for ANY variable names chosen by the user.
   */
  public extractGateParameters(gate: EdGate | undefined | null, dbGates: EdGate[] = []): GateParamSpec[] {
    if (!gate) return [];

    const code = (gate.code || '').trim();
    const specs: GateParamSpec[] = [];
    const seen = new Set<string>();

    // Step 1: Infer semantic kinds purely from how each parameter is USED in the function body
    const inferredKinds = new Map<string, GateParamKind>();
    const literalSubAngles: Array<{ name: string; defaultValue: string }> = [];
    if (code) {
      // 1a. QuantumCircuit(q, ...) -> `q` is the qubit count parameter
      const qcMatch = code.match(/QuantumCircuit\s*\(\s*([A-Za-z_][A-Za-z0-9_]*)\b/);
      if (qcMatch && qcMatch[1]) {
        inferredKinds.set(qcMatch[1], 'qubits');
      }

      // 1b. `for _ in range(var):` -> `var` is an iterations parameter
      const loopRegex = /for\s+[\w_]+\s+in\s+range\s*\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*\)\s*:/g;
      let loopMatch: RegExpExecArray | null;
      while ((loopMatch = loopRegex.exec(code)) !== null) {
        const loopVar = loopMatch[1];
        if (!inferredKinds.has(loopVar)) {
          inferredKinds.set(loopVar, 'iterations');
        }
      }

      // 1c. `U.append(subFn(arg0, arg1, ...), wireExpr)` -> inherit semantic kinds from `subGate` in DB AND wire target usage!
      // Map multi-value broadcast loop variables (`for _m in (m if isinstance(...))`) back to their parameter name `m`
      const broadcastAliasMap = new Map<string, string>();
      const bcastRegex = /for\s+(_[A-Za-z0-9_]+)\s+in\s+\(\s*([A-Za-z_][A-Za-z0-9_]*)\s+if\s+isinstance\s*\(/g;
      let bcastMatch: RegExpExecArray | null;
      while ((bcastMatch = bcastRegex.exec(code)) !== null) {
        broadcastAliasMap.set(bcastMatch[1], bcastMatch[2]);
      }

      const fnToGate = dbGates.length > 0 ? this.buildFnToGateMap(dbGates) : new Map<string, EdGate>();
      const bodyLines = code.split(/\r?\n/);
      for (const line of bodyLines) {
        const parsed = this.parseAppendStatement(line.trim());
        if (!parsed) continue;
        const { calledFn, rawArgs, wireExpr } = parsed;

        // Wire target introspection: `.append(..., qs)` -> qubit_list; `.append(..., [q])` -> qubit_index; `list(range(...m...))` -> subqubits
        if (wireExpr) {
          if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(wireExpr) && !inferredKinds.has(wireExpr)) {
            inferredKinds.set(wireExpr, 'qubit_list');
          } else {
            const singleBracket = wireExpr.match(/^\[\s*([A-Za-z_][A-Za-z0-9_]*)\s*\]$/);
            if (singleBracket && singleBracket[1] !== RESERVED_QUBITS_VAR && !inferredKinds.has(singleBracket[1])) {
              inferredKinds.set(singleBracket[1], 'qubit_index');
            } else {
              const rangeMatch = wireExpr.match(/^list\s*\(\s*range\s*\(([^)]+)\)\s*\)$/);
              if (rangeMatch) {
                const rangeIdents = rangeMatch[1].match(/\b[A-Za-z_][A-Za-z0-9_]*\b/g) || [];
                for (const id of rangeIdents) {
                  if (id !== RESERVED_QUBITS_VAR && !inferredKinds.has(id)) {
                    inferredKinds.set(id, 'subqubits');
                  }
                }
              }
            }
          }
        }

        const subGate = fnToGate.get(calledFn) || fnToGate.get(calledFn.toLowerCase());
        if (!subGate || subGate.name === gate.name) continue;
        const subParams = this.extractGateParameters(subGate, []);
        for (let idx = 0; idx < rawArgs.length && idx < subParams.length; idx++) {
          const rawArgToken = rawArgs[idx];
          const argToken = broadcastAliasMap.get(rawArgToken) || rawArgToken;
          const subParam = subParams[idx];
          if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(argToken) && !inferredKinds.has(argToken)) {
            const targetKind = (subParam.kind === 'qubits' && argToken !== RESERVED_QUBITS_VAR)
              ? 'subqubits'
              : subParam.kind;
            inferredKinds.set(argToken, targetKind);
          } else if (subParam.kind === 'angle' && /\bmath\.pi\b|\bpi\b/.test(rawArgToken)) {
            literalSubAngles.push({
              name: subParam.name,
              defaultValue: rawArgToken.replace(/\bmath\.pi\b/g, 'pi')
            });
          }
        }
      }

      // 1d. Direct Qiskit body primitives (for leaf basic gates in DB)
      const mcpMatch = code.match(/\.mcp\s*\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*,\s*([A-Za-z_][A-Za-z0-9_]*)\s*,\s*([A-Za-z_][A-Za-z0-9_]*)\s*\)/);
      if (mcpMatch) {
        if (!inferredKinds.has(mcpMatch[1])) inferredKinds.set(mcpMatch[1], 'angle');
        if (!inferredKinds.has(mcpMatch[2])) inferredKinds.set(mcpMatch[2], 'controls');
        if (!inferredKinds.has(mcpMatch[3])) inferredKinds.set(mcpMatch[3], 'controlled');
      }
      const rotMatch = code.match(/\.r[xyz]\s*\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*,/);
      if (rotMatch && !inferredKinds.has(rotMatch[1])) {
        inferredKinds.set(rotMatch[1], 'angle');
      }
    }

    const labelFor = (paramName: string, kind: GateParamKind): string => {
      switch (kind) {
        case 'qubits': return `Number of qubits (${paramName})`;
        case 'subqubits': return `Sub-register qubits (${paramName})`;
        case 'qubit_list': return `Target qubit wires [${paramName}]`;
        case 'qubit_index': return `Target qubit index (${paramName})`;
        case 'targets': return `Target marked value(s) [${paramName}]`;
        case 'iterations': return `Iterations (${paramName})`;
        case 'angle': return `Phase / Angle (${paramName})`;
        case 'controls': return `Control qubit(s) [${paramName}]`;
        case 'controlled': return `Controlled qubit (${paramName})`;
        case 'order': return `Measurement order (${paramName})`;
        case 'list': return `${paramName} (list)`;
        default: return paramName;
      }
    };

    const classify = (paramName: string, rawDefault: string): GateParamSpec => {
      const lower = paramName.toLowerCase();
      const cleanedDef = rawDefault.trim();
      const displayDef = cleanedDef.replace(/\bmath\.pi\b/g, 'pi');

      // Reserved keyword `n` is always the number of qubits
      let kind: GateParamKind | undefined = paramName === RESERVED_QUBITS_VAR
        ? 'qubits'
        : inferredKinds.get(paramName);

      // Priority 2: Default value syntax in `def`
      if (!kind) {
        if (cleanedDef === "'+'" || cleanedDef === "'-'" || cleanedDef === '"+"' || cleanedDef === '"-"') {
          kind = 'order';
        } else if (/\bmath\.pi\b|\bpi\b/.test(cleanedDef)) {
          kind = 'angle';
        }
      }

      // Priority 3: Standard mathematical/quantum naming conventions (leaf basic gates)
      if (!kind) {
        if (lower === 'n' || lower === 'qubits') kind = 'qubits';
        else if (lower === 'a' || lower === 'targets' || lower === 'values') kind = 'targets';
        else if (lower === 'k' || lower === 'iterations') kind = 'iterations';
        else if (lower === 'alpha' || lower === 'theta' || lower === 'phi' || lower === 'lam' || lower === 'lambda' || lower === 'angle' || lower === 'phase') kind = 'angle';
        else if (lower === 'control' || lower === 'controls') kind = 'controls';
        else if (lower === 'controlled' || lower === 'target') kind = 'controlled';
        else if (lower === 'order') kind = 'order';
        else if (cleanedDef.startsWith('[')) kind = 'list';
        else if (/^['"]/.test(cleanedDef)) kind = 'string';
        else kind = 'number';
      }

      return { name: paramName, kind, defaultValue: displayDef, label: labelFor(paramName, kind) };
    };

    // Step 2: Parse declared parameters from `def fnName(...)` in exact order
    const defMatch = code.match(/def\s+[^\(\r\n]+?\s*\(([^)]*)\)/);
    if (defMatch && defMatch[1] && defMatch[1].trim()) {
      const parts = defMatch[1].split(/,(?![^\[]*\])/).map(s => s.trim()).filter(Boolean);
      for (const part of parts) {
        const eqIdx = part.indexOf('=');
        const name = (eqIdx >= 0 ? part.substring(0, eqIdx) : part).trim();
        const defVal = eqIdx >= 0 ? part.substring(eqIdx + 1).trim() : '';
        if (!name || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || seen.has(name)) continue;
        seen.add(name);
        specs.push(classify(name, defVal));
      }
    }

    // Step 3: Expose literal angles (e.g. math.pi) passed directly into DB sub-gates so placing the gate remains configurable
    for (const ang of literalSubAngles) {
      if (!seen.has(ang.name)) {
        seen.add(ang.name);
        specs.push({ name: ang.name, kind: 'angle', defaultValue: ang.defaultValue, label: labelFor(ang.name, 'angle') });
      }
    }

    if (specs.length === 0 && (gate.isBasicGate || gate.isGeneric || gate.isDslGeneric)) {
      specs.push(classify('n', String(gate.qubits || 1)));
    }

    return specs;
  }

  private parsePythonLinesToOperations(lines: string[], fnToGate: Map<string, EdGate>, dbGates: EdGate[]): string[] {
    const ops: string[] = [];
    let i = 0;
    let activeTensorEnd: string | null = null;

    const leadingIndent = (line: string): number => {
      let indent = 0;
      for (const ch of line) {
        if (ch === ' ') indent += 1;
        else if (ch === '\t') indent += 4;
        else break;
      }
      return indent;
    };

    const parseContiguousSpan = (wireExpr: string): { start: string; end: string } | null => {
      const w = (wireExpr || '').trim();
      if (!w) return null;
      const r1 = w.match(/^list\s*\(\s*range\s*\(\s*([^,)]+)\s*\)\s*\)$/);
      if (r1) return { start: '0', end: r1[1].trim() };
      const r2 = w.match(/^list\s*\(\s*range\s*\(\s*([^,)]+)\s*,\s*([^,)]+)\s*\)\s*\)$/);
      if (r2) return { start: r2[1].trim(), end: r2[2].trim() };
      const single = w.match(/^\[\s*([^,\]]+)\s*\]$/);
      if (single) {
        const idx = single[1].trim();
        return { start: idx, end: this.simplifySum(idx, '1') };
      }
      return null;
    };

    const formatWireTargetSuffix = (wireExpr: string, firstArg: string): string => {
      const w = (wireExpr || '').trim();
      if (!w) return '';
      if (w === `list(range(${firstArg}))`) return '';
      if (w === '[0]' && firstArg === '1') return '';

      if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(w)) {
        return ` @ [${w}]`;
      }
      const r2 = w.match(/^list\s*\(\s*range\s*\(\s*([^,)]+)\s*,\s*([^,)]+)\s*\)\s*\)$/);
      if (r2) {
        const s = r2[1].trim();
        const e = r2[2].trim();
        const inclusiveEnd = /^\d+$/.test(e) ? String(Number(e) - 1) : `${e} - 1`;
        return ` @ [${s}..${inclusiveEnd}]`;
      }
      const r1 = w.match(/^list\s*\(\s*range\s*\(\s*([^,)]+)\s*\)\s*\)$/);
      if (r1) {
        const e = r1[1].trim();
        const inclusiveEnd = /^\d+$/.test(e) ? String(Number(e) - 1) : `${e} - 1`;
        return ` @ [0..${inclusiveEnd}]`;
      }
      if (w.startsWith('[') && w.endsWith(']')) {
        return ` @ ${w}`;
      }
      return '';
    };

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed || trimmed.startsWith('#')) {
        i++;
        continue;
      }

      // 1. Repetition loop: for _ in range(k):
      const repeatMatch = trimmed.match(/^for\s+[\w_]+\s+in\s+range\(([a-zA-Z0-9_]+)\)\s*:/);
      if (repeatMatch && !trimmed.includes('U.') && !trimmed.includes('qc.')) {
        activeTensorEnd = null;
        const count = repeatMatch[1];
        const currentIndent = leadingIndent(line);
        i++;
        const loopBodyLines: string[] = [];
        while (i < lines.length) {
          const nextLine = lines[i];
          if (!nextLine.trim()) {
            i++;
            continue;
          }
          if (leadingIndent(nextLine) <= currentIndent) break;
          loopBodyLines.push(nextLine);
          i++;
        }
        const innerOps = this.parsePythonLinesToOperations(loopBodyLines, fnToGate, dbGates);
        if (innerOps.length > 0) {
          ops.push(`[${innerOps.join(' · ')}]{${count}}`);
        }
        continue;
      }

      // 1b. Multi-value broadcast loop: for _m in (m if isinstance(m, (list, tuple)) else [m]):
      const broadcastMatch = trimmed.match(/^for\s+(_[A-Za-z0-9_]+)\s+in\s+\(\s*([A-Za-z_][A-Za-z0-9_]*)\s+if\s+isinstance\s*\(/);
      if (broadcastMatch && !trimmed.includes('U.') && !trimmed.includes('qc.')) {
        activeTensorEnd = null;
        const loopAlias = broadcastMatch[1];
        const origVar = broadcastMatch[2];
        const aliasRegex = new RegExp(`\\b${loopAlias}\\b`, 'g');
        const currentIndent = leadingIndent(line);
        i++;
        const loopBodyLines: string[] = [];
        while (i < lines.length) {
          const nextLine = lines[i];
          if (!nextLine.trim()) {
            i++;
            continue;
          }
          if (leadingIndent(nextLine) <= currentIndent) break;
          loopBodyLines.push(nextLine.replace(aliasRegex, origVar));
          i++;
        }
        const innerOps = this.parsePythonLinesToOperations(loopBodyLines, fnToGate, dbGates);
        for (const innerOp of innerOps) {
          ops.push(innerOp);
        }
        continue;
      }

      // 2. Modular append call: U.append(getFoo(...), wireExpr[, clbits])
      const parsedAppend = this.parseAppendStatement(trimmed);
      let calledFn: string | null = parsedAppend ? parsedAppend.calledFn : null;
      let rawArgs: string[] = parsedAppend ? parsedAppend.rawArgs : [];
      const wireExpr: string = parsedAppend ? parsedAppend.wireExpr : '';

      if (!calledFn) {
        const directMatch = trimmed.match(/(?:U|qc)\.(get[A-Za-z0-9_]*)\s*\((.*)\)/);
        if (directMatch) {
          calledFn = directMatch[1];
          rawArgs = this.splitTopLevelArgs(directMatch[2] || '');
        }
      }

      if (calledFn) {
        const matchedGate = fnToGate.get(calledFn) || fnToGate.get(calledFn.toLowerCase());
        if (matchedGate || calledFn.startsWith('get')) {
          const gateLabel = matchedGate?.name?.trim()
            || (calledFn.startsWith('get') && calledFn.length > 3 ? calledFn.substring(3) : calledFn);
          const targetParams = matchedGate ? this.extractGateParameters(matchedGate, dbGates) : [];

          let callDsl: string;
          const firstArg = rawArgs[0] || '';
          if (rawArgs.length === 0 || (rawArgs.length === 1 && /^len\([A-Za-z_][A-Za-z0-9_]*\)$/.test(firstArg))) {
            callDsl = `${gateLabel}()`;
          } else {
            const formattedArgs = rawArgs.map((arg, idx) => {
              const cleaned = arg.replace(/\bmath\.pi\b/g, 'pi');
              const pSpec = targetParams[idx];
              if (pSpec && (pSpec.kind === 'targets' || pSpec.kind === 'controls') && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(cleaned)) {
                return `[${cleaned}]`;
              }
              return cleaned;
            });
            callDsl = `${gateLabel}(${formattedArgs.join(', ')})`;
          }

          const span = parseContiguousSpan(wireExpr);
          if (span && activeTensorEnd !== null && span.start === activeTensorEnd && ops.length > 0) {
            // Contiguous partition continuing previous operation -> reconstruct tensor product `&`
            ops[ops.length - 1] = `${ops[ops.length - 1]} & ${callDsl}`;
            activeTensorEnd = span.end === RESERVED_QUBITS_VAR ? null : span.end;
          } else {
            const suffix = formatWireTargetSuffix(wireExpr, firstArg);
            ops.push(`${callDsl}${suffix}`);
            if (span && span.start === '0' && span.end !== RESERVED_QUBITS_VAR && !suffix) {
              activeTensorEnd = span.end;
            } else {
              activeTensorEnd = null;
            }
          }
          i++;
          continue;
        }
      }

      activeTensorEnd = null;
      i++;
    }

    return ops;
  }
}
