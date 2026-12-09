import { Injectable } from '@angular/core';
import { EdGate } from '../EdCircuit';
import { QuantumDslEngine } from './quantum-dsl.engine';
import { GateParamSpec } from './quantum-dsl.model';
import { QuantumDslParser } from './quantum-dsl.parser';

export interface DslGateTemplate {
  id: string;
  group: 'empty' | 'user' | 'starter';
  name: string;
  gateName: string;
  description: string;
  expression: string;
}

/**
 * Frontend Quantum DSL service for real-time DSL <-> Python compilation/decompilation
 * and dynamic template/token generation driven exclusively by database gates.
 * Final circuit Qiskit code generation is handled exclusively by the tp3 backend.
 */
@Injectable({
  providedIn: 'root'
})
export class QuantumDslService {
  private readonly engine = new QuantumDslEngine();

  /**
   * Compiles a DSL expression into a parameterized Qiskit Python function,
   * resolving gate function names dynamically from the gates loaded from DB.
   */
  public generateGenericGateCode(expression: string, gateName: string, dbGates: EdGate[] = []): string {
    const trimmed = (expression || '').trim();
    if (!trimmed) return '';
    const parser = new QuantumDslParser(trimmed);
    const ast = parser.parse();
    return this.engine.generateGenericGatePythonCode(ast, gateName, dbGates);
  }

  /**
   * Decompiles Python/Qiskit generic gate code into its equivalent DSL expression,
   * using the DB gates to map Python function names back to canonical gate names.
   */
  public decompilePythonToDsl(pythonCode: string, dbGates: EdGate[] = []): { expression: string; gateName: string } {
    return this.engine.decompileGenericGatePythonCode(pythonCode, dbGates);
  }

  /**
   * Adapts a database (or temporal) gate's code to specific placement parameters.
   */
  public adaptGateCode(
    gateType: string,
    n: number,
    gateName: string,
    params: any,
    dbGates: EdGate[] = [],
    overrideCode?: string
  ): string {
    return this.engine.adaptGateCode(gateType, n, gateName, params, dbGates, overrideCode);
  }

  /**
   * Builds grouped template presets for the Create Generic Gate modal:
   * 1. "Start from scratch (Empty)" (default)
   * 2. User / DB generic gates that have a valid, non-self-recursive DSL expression
   *    (preferring the exact `dslExpression` authored by the user, with Python decompilation fallback)
   * 3. Relevant quantum starter patterns — only included when every referenced Basic Gate exists in DB.
   */
  public buildTemplatesFromGates(genericGates: EdGate[] = [], allDbGates: EdGate[] = []): DslGateTemplate[] {
    const templates: DslGateTemplate[] = [
      {
        id: 'custom',
        group: 'empty',
        name: 'Start from scratch (Empty)',
        gateName: '',
        description: '',
        expression: ''
      }
    ];

    const availableNames = new Set(
      (allDbGates || [])
        .map(g => (g?.name || '').trim().toLowerCase())
        .filter(Boolean)
    );
    const hasAllGates = (required: string[]): boolean =>
      required.every(req => availableNames.has(req.toLowerCase()));

    // 1. User / DB generic gates with reusable DSL expressions
    for (const gate of genericGates) {
      const name = (gate?.name || '').trim();
      if (!name || name === '0') continue;

      const authored = (gate.dslExpression || '').trim();
      const rawExpr = authored || (this.decompilePythonToDsl(gate.code || '', allDbGates).expression || '').trim();
      if (!rawExpr) continue;

      const eqIdx = rawExpr.indexOf('=');
      const rhs = (eqIdx >= 0 ? rawExpr.slice(eqIdx + 1) : rawExpr).trim();
      if (!rhs) continue;

      // Never offer a broken self-recursive template like `Oracle = Oracle(n, [a])`
      const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const selfCallRegex = new RegExp(`(^|[^A-Za-z0-9_])${escapedName}\\s*\\(`, 'i');
      if (selfCallRegex.test(rhs)) continue;

      const suggestedName = `${name}_Copy`;
      const cloneExpr = `${suggestedName} = ${rhs}`;

      try {
        new QuantumDslParser(cloneExpr).parse();
      } catch {
        continue;
      }

      const shortRhs = rhs.length > 48 ? `${rhs.slice(0, 45)}…` : rhs;
      templates.push({
        id: `user_${name.toLowerCase()}`,
        group: 'user',
        name: `${name}  (${shortRhs})`,
        gateName: suggestedName,
        description: gate.description || `Based on ${name}`,
        expression: cloneExpr
      });
    }

    // 2. Relevant quantum starter patterns (strictly gated on DB basic gate availability)
    const starterCandidates: Array<{
      id: string;
      requiredGates: string[];
      label: string;
      gateName: string;
      description: string;
      rhs: string;
    }> = [
      {
        id: 'starter_superposition',
        requiredGates: ['H', 'M'],
        label: 'Superposition + Measure  (H(n) · M(n))',
        gateName: 'Superposition',
        description: 'Prepares uniform superposition across n qubits and measures',
        rhs: 'H(n) · M(n)'
      },
      {
        id: 'starter_ansatz',
        requiredGates: ['H', 'Ry', 'CX'],
        label: 'Variational Layer / Ansatz  ([H(n) · Ry(n, theta) · CX(n)]{k})',
        gateName: 'Ansatz',
        description: 'Parameterized variational circuit repeated k times',
        rhs: '[H(n) · Ry(n, theta) · CX(n)]{k}'
      },
      {
        id: 'starter_split_ancilla',
        requiredGates: ['H', 'X', 'M'],
        label: 'Split Register + Ancilla  (H(n - 1) ⊗ X(1) · H(n) · M(n - 1))',
        gateName: 'AncillaPrep',
        description: 'Applies H on n-1 qubits and X on the ancilla qubit in parallel',
        rhs: 'H(n - 1) ⊗ X(1) · H(n) · M(n - 1)'
      },
      {
        id: 'starter_phase_kickback',
        requiredGates: ['H', 'MCP'],
        label: 'Multi-Controlled Phase Block  (H(n) · MCP(...) · H(n))',
        gateName: 'PhaseBlock',
        description: 'Sandwiches a multi-controlled phase gate between Hadamard layers',
        rhs: 'H(n) · MCP(n, pi, [controls], controlled) · H(n)'
      }
    ];

    for (const s of starterCandidates) {
      if (!hasAllGates(s.requiredGates)) continue;
      const expr = `${s.gateName} = ${s.rhs}`;
      try {
        new QuantumDslParser(expr).parse();
      } catch {
        continue;
      }
      templates.push({
        id: s.id,
        group: 'starter',
        name: s.label,
        gateName: s.gateName,
        description: s.description,
        expression: expr
      });
    }

    return templates;
  }

  /**
   * Returns the ordered list of configurable parameters declared by the gate's Python definition.
   */
  public extractGateParameters(gate: EdGate | undefined | null, dbGates: EdGate[] = []): GateParamSpec[] {
    return this.engine.extractGateParameters(gate, dbGates);
  }

  /**
   * Builds the DSL call token for any gate dynamically from its Python signature
   * (zero hardcoded gate names).
   */
  public getDefaultCallToken(gate: EdGate, dbGates: EdGate[] = []): string {
    const name = (gate?.name || '').trim();
    if (!name) return '';

    const params = this.engine
      .extractGateParameters(gate, dbGates)
      .filter(p => p.kind !== 'order')
      .map(p => (p.kind === 'targets' || p.kind === 'controls' || p.kind === 'qubit_list') ? `[${p.name}]` : p.name);

    return `${name}(${params.join(', ')})`;
  }
}
