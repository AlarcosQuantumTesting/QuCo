import { ASTNode, AssignmentNode, CallNode, GatePlacement, IdentNode, InstantiatedCircuit, isIdentNode, RepeatNode, SequenceNode } from './quantum-dsl.model';
import { QuantumDslParser } from './quantum-dsl.parser';

export interface EvaluationOptions {
  expansionMode: 'EXPANDED' | 'MODULAR_BLOCKS';
  defaultQubits?: number;
  variables?: Record<string, any>;
}

export class QuantumDslEngine {
  private customDefinitions = new Map<string, ASTNode>();

  constructor() {
    this.registerBuiltins();
  }

  private registerBuiltins() {
    // Definiciones compuestas base registradas
    // d(n) = h(n) · x(n) · mcp(n, pi, n-1) · x(n) · h(n)
  }

  /**
   * Ejecuta y compila una expresión de texto del DSL a un InstantiatedCircuit
   */
  public evaluate(dslExpression: string, options: EvaluationOptions = { expansionMode: 'EXPANDED' }): InstantiatedCircuit {
    const parser = new QuantumDslParser(dslExpression.trim());
    const ast = parser.parse();

    let circuitName = 'GroverCircuit';
    let rootNode: ASTNode = ast;

    if (ast.type === 'ASSIGNMENT') {
      const assign = ast as AssignmentNode;
      circuitName = assign.identifier;
      rootNode = assign.expression;
      this.customDefinitions.set(circuitName, rootNode);
    }

    return this.compileAST(rootNode, circuitName, options);
  }

  private compileAST(ast: ASTNode, name: string, options: EvaluationOptions): InstantiatedCircuit {
    let qubits = options.defaultQubits || 4;
    const columnsData: GatePlacement[][] = []; // Lista de columnas, cada una con sus compuertas

    // Recorrido del AST
    this.processNode(ast, columnsData, options, (detectedQubits) => {
      if (detectedQubits > qubits) qubits = detectedQubits;
    });

    // Aplanar las columnas y asignar columnIndex exacto
    const allGates: GatePlacement[] = [];
    columnsData.forEach((colGates, colIdx) => {
      colGates.forEach(gate => {
        gate.columnIndex = colIdx;
        allGates.push(gate);
      });
    });

    const totalColumns = columnsData.length;

    // Generar código Qiskit
    const qiskitCode = this.generateInlineQiskitCode(name, qubits, columnsData);
    const modularQiskitCode = this.generateModularQiskitCode(name, qubits, ast);
    const astSummary = this.generateAstSummary(ast);
    const variables = this.extractVariables(ast);

    return {
      name,
      qubits,
      columns: totalColumns,
      gates: allGates,
      qiskitCode,
      modularQiskitCode,
      astSummary,
      variables
    };
  }

  /**
   * Extrae los nombres de todas las variables (IdentNode) presentes en un AST.
   */
  public extractVariables(ast: ASTNode): string[] {
    const vars = new Set<string>();

    const collectFromValue = (val: any) => {
      if (isIdentNode(val)) {
        vars.add(val.name);
      } else if (Array.isArray(val)) {
        for (const item of val) {
          collectFromValue(item);
        }
      }
    };

    const visit = (node: ASTNode) => {
      switch (node.type) {
        case 'IDENT': {
          const ident = node as IdentNode;
          vars.add(ident.name);
          break;
        }
        case 'ASSIGNMENT': {
          const assign = node as AssignmentNode;
          visit(assign.expression);
          break;
        }
        case 'SEQUENCE': {
          const seq = node as SequenceNode;
          for (const child of seq.children) {
            visit(child);
          }
          break;
        }
        case 'REPEAT': {
          const rep = node as RepeatNode;
          visit(rep.body);
          collectFromValue(rep.count);
          break;
        }
        case 'CALL': {
          const call = node as CallNode;
          for (const arg of (call.args || [])) {
            collectFromValue(arg);
          }
          break;
        }
      }
    };

    visit(ast);
    return Array.from(vars);
  }

  /**
   * Extrae los nombres de todas las puertas/métodos (CallNode) invocados en un AST,
   * en orden de aparición y sin duplicados.
   */
  public extractCalledGates(ast: ASTNode): string[] {
    const called = new Set<string>();

    const visit = (node: ASTNode) => {
      switch (node.type) {
        case 'ASSIGNMENT': {
          const assign = node as AssignmentNode;
          visit(assign.expression);
          break;
        }
        case 'SEQUENCE': {
          const seq = node as SequenceNode;
          for (const child of seq.children) {
            visit(child);
          }
          break;
        }
        case 'REPEAT': {
          const rep = node as RepeatNode;
          visit(rep.body);
          break;
        }
        case 'CALL': {
          const call = node as CallNode;
          if (call.name) {
            called.add(call.name);
          }
          break;
        }
        case 'IDENT':
        default:
          break;
      }
    };

    visit(ast);
    return Array.from(called);
  }

  private resolveArgValue(arg: any, options: EvaluationOptions): any {
    if (isIdentNode(arg)) {
      if (options.variables && Object.prototype.hasOwnProperty.call(options.variables, arg.name)) {
        return options.variables[arg.name];
      }
      return arg.name;
    }
    if (Array.isArray(arg)) {
      const resolved: any[] = [];
      for (const item of arg) {
        const val = this.resolveArgValue(item, options);
        if (Array.isArray(val)) {
          resolved.push(...val);
        } else {
          resolved.push(val);
        }
      }
      return resolved;
    }
    return arg;
  }

  private processNode(
    node: ASTNode,
    columnsData: GatePlacement[][],
    options: EvaluationOptions,
    onQubitsDetected: (q: number) => void
  ) {
    switch (node.type) {
      case 'SEQUENCE': {
        const seq = node as SequenceNode;
        for (const child of seq.children) {
          this.processNode(child, columnsData, options, onQubitsDetected);
        }
        break;
      }
      case 'REPEAT': {
        const repeat = node as RepeatNode;
        const resolvedCount = this.resolveArgValue(repeat.count, options);
        const repCount = typeof resolvedCount === 'number'
          ? resolvedCount
          : (parseInt(String(resolvedCount), 10) || 1);
        for (let i = 0; i < repCount; i++) {
          this.processNode(repeat.body, columnsData, options, onQubitsDetected);
        }
        break;
      }
      case 'CALL': {
        const call = node as CallNode;
        this.instantiateCall(call, columnsData, options, onQubitsDetected);
        break;
      }
      case 'IDENT':
      default:
        break;
    }
  }

  private instantiateCall(
    call: CallNode,
    columnsData: GatePlacement[][],
    options: EvaluationOptions,
    onQubitsDetected: (q: number) => void
  ) {
    const fn = call.name.toLowerCase();
    const args = (call.args || []).map(arg => this.resolveArgValue(arg, options));

    // Detectar número de cúbits del primer parámetro si es número
    const n = typeof args[0] === 'number' ? args[0] : (options.defaultQubits || 4);
    onQubitsDetected(n);

    // 1. h(n): Puerta de Hadamard en todos los cúbits
    if (fn === 'h') {
      const col: GatePlacement[] = [];
      for (let q = 0; q < n; q++) {
        col.push({
          name: 'H',
          qubit: q,
          columnIndex: columnsData.length,
          qubitsCount: 1,
          description: `Hadamard gate on q[${q}]`,
          pythonCode: `qc.h(${q})`
        });
      }
      columnsData.push(col);
      return;
    }

    // 2. x(n): Puerta Pauli-X en todos los cúbits
    if (fn === 'x') {
      const col: GatePlacement[] = [];
      for (let q = 0; q < n; q++) {
        col.push({
          name: 'X',
          qubit: q,
          columnIndex: columnsData.length,
          qubitsCount: 1,
          description: `Pauli-X gate on q[${q}]`,
          pythonCode: `qc.x(${q})`
        });
      }
      columnsData.push(col);
      return;
    }

    // Pauli-Y: y(n)
    if (fn === 'y') {
      const col: GatePlacement[] = [];
      for (let q = 0; q < n; q++) {
        col.push({
          name: 'Y',
          qubit: q,
          columnIndex: columnsData.length,
          qubitsCount: 1,
          description: `Pauli-Y gate on q[${q}]`,
          pythonCode: `qc.y(${q})`
        });
      }
      columnsData.push(col);
      return;
    }

    // Pauli-Z: z(n)
    if (fn === 'z') {
      const col: GatePlacement[] = [];
      for (let q = 0; q < n; q++) {
        col.push({
          name: 'Z',
          qubit: q,
          columnIndex: columnsData.length,
          qubitsCount: 1,
          description: `Pauli-Z gate on q[${q}]`,
          pythonCode: `qc.z(${q})`
        });
      }
      columnsData.push(col);
      return;
    }

    // Phase: s(n)
    if (fn === 's') {
      const col: GatePlacement[] = [];
      for (let q = 0; q < n; q++) {
        col.push({
          name: 'S',
          qubit: q,
          columnIndex: columnsData.length,
          qubitsCount: 1,
          description: `S phase gate on q[${q}]`,
          pythonCode: `qc.s(${q})`
        });
      }
      columnsData.push(col);
      return;
    }

    // Adjoint Phase: sdg(n), s_dag(n), s†, s^-1
    if (fn === 'sdg' || fn === 's_dag' || fn === 's†' || fn === 's^-1' || fn === 's⁻¹') {
      const col: GatePlacement[] = [];
      for (let q = 0; q < n; q++) {
        col.push({
          name: 'S^-1',
          qubit: q,
          columnIndex: columnsData.length,
          qubitsCount: 1,
          description: `S^-1 adjoint phase gate on q[${q}]`,
          pythonCode: `qc.sdg(${q})`
        });
      }
      columnsData.push(col);
      return;
    }

    // T gate: t(n)
    if (fn === 't') {
      const col: GatePlacement[] = [];
      for (let q = 0; q < n; q++) {
        col.push({
          name: 'T',
          qubit: q,
          columnIndex: columnsData.length,
          qubitsCount: 1,
          description: `T gate on q[${q}]`,
          pythonCode: `qc.t(${q})`
        });
      }
      columnsData.push(col);
      return;
    }

    // Adjoint T gate: tdg(n), t_dag(n), t†, t^-1
    if (fn === 'tdg' || fn === 't_dag' || fn === 't†' || fn === 't^-1' || fn === 't⁻¹') {
      const col: GatePlacement[] = [];
      for (let q = 0; q < n; q++) {
        col.push({
          name: 'T^-1',
          qubit: q,
          columnIndex: columnsData.length,
          qubitsCount: 1,
          description: `T^-1 adjoint gate on q[${q}]`,
          pythonCode: `qc.tdg(${q})`
        });
      }
      columnsData.push(col);
      return;
    }

    // Square root of NOT: sx(n), root_x(n), √x, x^½
    if (fn === 'sx' || fn === 'root_x' || fn === '√x' || fn === 'x^½' || fn === 'x^1/2') {
      const col: GatePlacement[] = [];
      for (let q = 0; q < n; q++) {
        col.push({
          name: 'X^½',
          qubit: q,
          columnIndex: columnsData.length,
          qubitsCount: 1,
          description: `X^½ (Quarter turn X) gate on q[${q}]`,
          pythonCode: `qc.sx(${q})`
        });
      }
      columnsData.push(col);
      return;
    }

    // Adjoint square root of NOT: sxdg(n), root_x_dag, √x†, x^-½
    if (fn === 'sxdg' || fn === 'root_x_dag' || fn === '√x†' || fn === 'x^-½' || fn === 'x^-1/2') {
      const col: GatePlacement[] = [];
      for (let q = 0; q < n; q++) {
        col.push({
          name: 'X^-½',
          qubit: q,
          columnIndex: columnsData.length,
          qubitsCount: 1,
          description: `X^-½ (Adjoint quarter turn X) gate on q[${q}]`,
          pythonCode: `qc.sxdg(${q})`
        });
      }
      columnsData.push(col);
      return;
    }

    // Square root of Y: sy(n), root_y, √y, y^½
    if (fn === 'sy' || fn === 'root_y' || fn === '√y' || fn === 'y^½' || fn === 'y^1/2') {
      const col: GatePlacement[] = [];
      for (let q = 0; q < n; q++) {
        col.push({
          name: 'Y^½',
          qubit: q,
          columnIndex: columnsData.length,
          qubitsCount: 1,
          description: `Y^½ (Quarter turn Y) gate on q[${q}]`,
          pythonCode: `qc.ry(np.pi / 2, ${q})`
        });
      }
      columnsData.push(col);
      return;
    }

    // Adjoint square root of Y: sydg(n), root_y_dag, √y†, y^-½
    if (fn === 'sydg' || fn === 'root_y_dag' || fn === '√y†' || fn === 'y^-½' || fn === 'y^-1/2') {
      const col: GatePlacement[] = [];
      for (let q = 0; q < n; q++) {
        col.push({
          name: 'Y^-½',
          qubit: q,
          columnIndex: columnsData.length,
          qubitsCount: 1,
          description: `Y^-½ (Adjoint quarter turn Y) gate on q[${q}]`,
          pythonCode: `qc.ry(-np.pi / 2, ${q})`
        });
      }
      columnsData.push(col);
      return;
    }

    // Eighth turn X (X^¼): x^¼, x^1/4, xquarter
    if (fn === 'x^¼' || fn === 'x^1/4' || fn === 'xquarter') {
      const col: GatePlacement[] = [];
      for (let q = 0; q < n; q++) {
        col.push({
          name: 'X^¼',
          qubit: q,
          columnIndex: columnsData.length,
          qubitsCount: 1,
          description: `X^¼ (Eighth turn X) gate on q[${q}]`,
          pythonCode: `qc.rx(np.pi / 4, ${q})`
        });
      }
      columnsData.push(col);
      return;
    }

    // Adjoint eighth turn X (X^-¼): x^-¼, x^-1/4, xquarterdag
    if (fn === 'x^-¼' || fn === 'x^-1/4' || fn === 'xquarterdag') {
      const col: GatePlacement[] = [];
      for (let q = 0; q < n; q++) {
        col.push({
          name: 'X^-¼',
          qubit: q,
          columnIndex: columnsData.length,
          qubitsCount: 1,
          description: `X^-¼ (Adjoint eighth turn X) gate on q[${q}]`,
          pythonCode: `qc.rx(-np.pi / 4, ${q})`
        });
      }
      columnsData.push(col);
      return;
    }

    // Eighth turn Y (Y^¼): y^¼, y^1/4, yquarter
    if (fn === 'y^¼' || fn === 'y^1/4' || fn === 'yquarter') {
      const col: GatePlacement[] = [];
      for (let q = 0; q < n; q++) {
        col.push({
          name: 'Y^¼',
          qubit: q,
          columnIndex: columnsData.length,
          qubitsCount: 1,
          description: `Y^¼ (Eighth turn Y) gate on q[${q}]`,
          pythonCode: `qc.ry(np.pi / 4, ${q})`
        });
      }
      columnsData.push(col);
      return;
    }

    // Adjoint eighth turn Y (Y^-¼): y^-¼, y^-1/4, yquarterdag
    if (fn === 'y^-¼' || fn === 'y^-1/4' || fn === 'yquarterdag') {
      const col: GatePlacement[] = [];
      for (let q = 0; q < n; q++) {
        col.push({
          name: 'Y^-¼',
          qubit: q,
          columnIndex: columnsData.length,
          qubitsCount: 1,
          description: `Y^-¼ (Adjoint eighth turn Y) gate on q[${q}]`,
          pythonCode: `qc.ry(-np.pi / 4, ${q})`
        });
      }
      columnsData.push(col);
      return;
    }

    // Swap: swap(n)
    if (fn === 'swap') {
      const col: GatePlacement[] = [];
      const half = Math.floor(n / 2);
      for (let q = 0; q < half; q++) {
        const partner = n - 1 - q;
        col.push({
          name: 'Swap',
          qubit: q,
          columnIndex: columnsData.length,
          qubitsCount: 2,
          targetQubits: [partner],
          description: `Swap gate between q[${q}] and q[${partner}]`,
          pythonCode: `qc.swap(${q}, ${partner})`
        });
      }
      columnsData.push(col);
      return;
    }

    // Controlled-Z: cz(n)
    if (fn === 'cz') {
      const col: GatePlacement[] = [];
      const target = n - 1;
      const controls = Array.from({ length: n - 1 }, (_, i) => i);
      col.push({
        name: 'CZ',
        qubit: target,
        columnIndex: columnsData.length,
        qubitsCount: n,
        targetQubits: controls,
        description: `Controlled-Z gate with target q[${target}]`,
        pythonCode: n === 2 ? `qc.cz(${controls[0]}, ${target})` : `qc.h(${target})\nqc.mcx(${JSON.stringify(controls)}, ${target})\nqc.h(${target})`
      });
      columnsData.push(col);
      return;
    }

    // Controlled-X: cx(n)
    if (fn === 'cx') {
      const col: GatePlacement[] = [];
      const target = n - 1;
      const controls = Array.from({ length: n - 1 }, (_, i) => i);
      col.push({
        name: 'CX',
        qubit: target,
        columnIndex: columnsData.length,
        qubitsCount: n,
        targetQubits: controls,
        description: `Controlled-X gate with target q[${target}]`,
        pythonCode: n === 2 ? `qc.cx(${controls[0]}, ${target})` : `qc.mcx(${JSON.stringify(controls)}, ${target})`
      });
      columnsData.push(col);
      return;
    }

    // Controlled-Y: cy(n)
    if (fn === 'cy') {
      const col: GatePlacement[] = [];
      const target = n - 1;
      const controls = Array.from({ length: n - 1 }, (_, i) => i);
      col.push({
        name: 'CY',
        qubit: target,
        columnIndex: columnsData.length,
        qubitsCount: n,
        targetQubits: controls,
        description: `Controlled-Y gate with target q[${target}]`,
        pythonCode: n === 2 ? `qc.cy(${controls[0]}, ${target})` : `qc.sdg(${target})\nqc.mcx(${JSON.stringify(controls)}, ${target})\nqc.s(${target})`
      });
      columnsData.push(col);
      return;
    }

    // Controlled-Hadamard: ch(n)
    if (fn === 'ch') {
      const col: GatePlacement[] = [];
      const target = n - 1;
      const controls = Array.from({ length: n - 1 }, (_, i) => i);
      col.push({
        name: 'CH',
        qubit: target,
        columnIndex: columnsData.length,
        qubitsCount: n,
        targetQubits: controls,
        description: `Controlled-Hadamard gate with target q[${target}]`,
        pythonCode: n === 2 ? `qc.ch(${controls[0]}, ${target})` : `qc.ry(np.pi / 4, ${target})\nqc.mcx(${JSON.stringify(controls)}, ${target})\nqc.ry(-np.pi / 4, ${target})`
      });
      columnsData.push(col);
      return;
    }

    // Toffoli: ccx(n)
    if (fn === 'ccx') {
      const col: GatePlacement[] = [];
      const target = n - 1;
      const controls = Array.from({ length: n - 1 }, (_, i) => i);
      col.push({
        name: 'CCX',
        qubit: target,
        columnIndex: columnsData.length,
        qubitsCount: n,
        targetQubits: controls,
        description: `CCX gate with target q[${target}]`,
        pythonCode: n === 3 ? `qc.ccx(${controls[0]}, ${controls[1]}, ${target})` : `qc.mcx(${JSON.stringify(controls)}, ${target})`
      });
      columnsData.push(col);
      return;
    }

    // Fredkin: cswap(n)
    if (fn === 'cswap') {
      const col: GatePlacement[] = [];
      const target1 = n - 2;
      const target2 = n - 1;
      const controls = Array.from({ length: n - 2 }, (_, i) => i);
      col.push({
        name: 'CSwap',
        qubit: target1,
        columnIndex: columnsData.length,
        qubitsCount: n,
        targetQubits: [...controls, target2],
        description: `CSwap gate swapping q[${target1}] and q[${target2}]`,
        pythonCode: n === 3 ? `qc.cswap(0, 1, 2)` : `qc.cx(${target2}, ${target1})\nqc.mcx(${JSON.stringify(controls.concat([target1]))}, ${target2})\nqc.cx(${target2}, ${target1})`
      });
      columnsData.push(col);
      return;
    }

    // Rotations: rx(n, alpha), ry(n, alpha), rz(n, alpha)
    if (fn === 'rx') {
      const alpha = args[1] !== undefined ? args[1] : 'np.pi / 2';
      const col: GatePlacement[] = [];
      for (let q = 0; q < n; q++) {
        col.push({
          name: 'Rx',
          qubit: q,
          columnIndex: columnsData.length,
          qubitsCount: 1,
          description: `Rx rotation on q[${q}]`,
          pythonCode: `qc.rx(${alpha}, ${q})`
        });
      }
      columnsData.push(col);
      return;
    }

    if (fn === 'ry') {
      const alpha = args[1] !== undefined ? args[1] : 'np.pi / 2';
      const col: GatePlacement[] = [];
      for (let q = 0; q < n; q++) {
        col.push({
          name: 'Ry',
          qubit: q,
          columnIndex: columnsData.length,
          qubitsCount: 1,
          description: `Ry rotation on q[${q}]`,
          pythonCode: `qc.ry(${alpha}, ${q})`
        });
      }
      columnsData.push(col);
      return;
    }

    if (fn === 'rz') {
      const alpha = args[1] !== undefined ? args[1] : 'np.pi / 2';
      const col: GatePlacement[] = [];
      for (let q = 0; q < n; q++) {
        col.push({
          name: 'Rz',
          qubit: q,
          columnIndex: columnsData.length,
          qubitsCount: 1,
          description: `Rz rotation on q[${q}]`,
          pythonCode: `qc.rz(${alpha}, ${q})`
        });
      }
      columnsData.push(col);
      return;
    }

    // 3. binary(n, m): Codificación binaria del valor m
    if (fn === 'binary') {
      const m = typeof args[1] === 'number' ? args[1] : 0;
      // Convertir m a binario con n bits
      // Según página 3: if binary[i] == '1' => qc.x(i)
      const binStr = m.toString(2).padStart(n, '0');
      const col: GatePlacement[] = [];
      for (let i = 0; i < n; i++) {
        // En representación cuántica habitual o Quirk:
        // bit en posición i (0 a n-1)
        if (binStr[i] === '1') {
          col.push({
            name: 'X',
            qubit: i,
            columnIndex: columnsData.length,
            qubitsCount: 1,
            description: `Binary encoding bit ${i} of value ${m}`,
            pythonCode: `qc.x(${i})`
          });
        }
      }
      if (col.length > 0) {
        columnsData.push(col);
      }
      return;
    }

    // 4. mcp(n, alpha, controlled_qubit): Multi-controlled phase gate
    if (fn === 'mcp' || fn === 'mcz') {
      const targetQubit = typeof args[2] === 'number' ? args[2] : (n - 1);
      const alpha = args[1] !== undefined ? args[1] : Math.PI;

      // Columna con compuerta multicontrolada
      const col: GatePlacement[] = [];
      const controls: number[] = [];
      for (let q = 0; q < n; q++) {
        if (q !== targetQubit) controls.push(q);
      }

      // En el grid de QuCo: representamos como MCP en targetQubit, y conectores en controles
      col.push({
        name: 'MCP',
        qubit: targetQubit,
        columnIndex: columnsData.length,
        qubitsCount: n,
        targetQubits: controls,
        description: `Multi-controlled Phase (alpha=${typeof alpha === 'number' ? alpha.toFixed(2) : alpha}) on target q[${targetQubit}]`,
        pythonCode: `qc.mcp(${alpha}, ${JSON.stringify(controls)}, ${targetQubit})`
      });

      columnsData.push(col);
      return;
    }

    // 5. m(n, order): Medición en orden natural '+' o inverso '-'
    if (fn === 'm' || fn === 'measure') {
      const order = args[1] === '-' ? '-' : '+';
      const col: GatePlacement[] = [];
      for (let q = 0; q < n; q++) {
        const cbit = order === '+' ? q : (n - 1 - q);
        col.push({
          name: 'M',
          qubit: q,
          columnIndex: columnsData.length,
          qubitsCount: 1,
          description: `Measure q[${q}] to c[${cbit}]`,
          pythonCode: `qc.measure(${q}, ${cbit})`
        });
      }
      columnsData.push(col);
      return;
    }

    // 6. o(n, a): Oráculo para buscar valores a = [m1, m2, ...] o a = m
    if (fn === 'o' || fn === 'oracle') {
      let values: number[] = [];
      if (Array.isArray(args[1])) {
        values = args[1].map((v: any) => typeof v === 'number' ? v : parseInt(v, 10)).filter((v: number) => !isNaN(v));
      } else if (typeof args[1] === 'number') {
        values = [args[1]];
        for (let k = 2; k < args.length; k++) {
          if (typeof args[k] === 'number') values.push(args[k]);
        }
      } else if (typeof args[1] === 'string' && !isNaN(Number(args[1]))) {
        values = [Number(args[1])];
      }
      if (values.length === 0) values = [2];

      if (options.expansionMode === 'MODULAR_BLOCKS') {
        // Bloque compacto
        const label = values.join('_');
        const col: GatePlacement[] = [{
          name: `Oracle_${label}`,
          qubit: 0,
          columnIndex: columnsData.length,
          qubitsCount: n,
          targetQubits: Array.from({ length: n - 1 }, (_, i) => i + 1),
          description: `Oracle for states ${values.map(v => '|' + v + '>').join(', ')} on ${n} qubits`,
          pythonCode: `# Oracle for ${JSON.stringify(values)}\nqc.compose(oracle_${n}_${label}, inplace=True)`
        }];
        columnsData.push(col);
      } else {
        // Expandido: Para cada m en values, Binary(n, m) · MCP(n, pi, n-1) · Binary(n, m)
        const target = n - 1;
        for (const m of values) {
          this.instantiateCall({ type: 'CALL', name: 'binary', args: [n, m] }, columnsData, options, onQubitsDetected);
          this.instantiateCall({ type: 'CALL', name: 'mcp', args: [n, Math.PI, target] }, columnsData, options, onQubitsDetected);
          this.instantiateCall({ type: 'CALL', name: 'binary', args: [n, m] }, columnsData, options, onQubitsDetected);
        }
      }
      return;
    }

    // 7. d(n): Difusor de Grover para n cúbits
    if (fn === 'd' || fn === 'diffuser') {
      if (options.expansionMode === 'MODULAR_BLOCKS') {
        const col: GatePlacement[] = [{
          name: `Diffuser_${n}`,
          qubit: 0,
          columnIndex: columnsData.length,
          qubitsCount: n,
          targetQubits: Array.from({ length: n - 1 }, (_, i) => i + 1),
          description: `Grover Diffuser on ${n} qubits`,
          pythonCode: `# Diffuser for ${n} qubits\nqc.compose(diffuser_${n}, inplace=True)`
        }];
        columnsData.push(col);
      } else {
        // Expandido: h(n) · x(n) · mcp(n, pi, n-1) · x(n) · h(n)
        const target = n - 1;
        this.instantiateCall({ type: 'CALL', name: 'h', args: [n] }, columnsData, options, onQubitsDetected);
        this.instantiateCall({ type: 'CALL', name: 'x', args: [n] }, columnsData, options, onQubitsDetected);
        this.instantiateCall({ type: 'CALL', name: 'mcp', args: [n, Math.PI, target] }, columnsData, options, onQubitsDetected);
        this.instantiateCall({ type: 'CALL', name: 'x', args: [n] }, columnsData, options, onQubitsDetected);
        this.instantiateCall({ type: 'CALL', name: 'h', args: [n] }, columnsData, options, onQubitsDetected);
      }
      return;
    }

    // 8. g(n, [values]): Circuito Grover completo genérico (Sección 6.1)
    if (fn === 'g' || fn === 'grover') {
      let values: number[] = [];
      if (Array.isArray(args[1])) {
        values = args[1]
          .map((v: any) => typeof v === 'number' ? v : parseInt(v, 10))
          .filter((v: number) => !isNaN(v));
      } else if (typeof args[1] === 'number') {
        values = [args[1]];
        if (typeof args[2] === 'number') values.push(args[2]);
      }
      if (values.length === 0) values = [2, 7];

      // Calcular iteraciones óptimas de Grover: round(pi / 4 * sqrt(2^n / M))
      const mCount = Math.max(1, values.length);
      const totalStates = Math.pow(2, n);
      const optimalIterations = Math.max(1, Math.round((Math.PI / 4) * Math.sqrt(totalStates / mCount)));

      // h(n)
      this.instantiateCall({ type: 'CALL', name: 'h', args: [n] }, columnsData, options, onQubitsDetected);

      // Bloque repetido {optimalIterations}: [O(n, v1) · O(n, v2) ... · D(n)]
      for (let it = 0; it < optimalIterations; it++) {
        for (const val of values) {
          this.instantiateCall({ type: 'CALL', name: 'o', args: [n, val] }, columnsData, options, onQubitsDetected);
        }
        this.instantiateCall({ type: 'CALL', name: 'd', args: [n] }, columnsData, options, onQubitsDetected);
      }

      // M(n, '+')
      this.instantiateCall({ type: 'CALL', name: 'm', args: [n, '+'] }, columnsData, options, onQubitsDetected);
      return;
    }

    // Si es un subcircuito nombrado genérico (ej: Sub0)
    const col: GatePlacement[] = [{
      name: call.name,
      qubit: 0,
      columnIndex: columnsData.length,
      qubitsCount: n,
      targetQubits: Array.from({ length: n - 1 }, (_, i) => i + 1),
      description: `Subcircuit ${call.name} on ${n} qubits`,
      pythonCode: `# Subcircuit ${call.name}\nqc.compose(${call.name.toLowerCase()}, inplace=True)`
    }];
    columnsData.push(col);
  }

  /**
   * Genera el código Qiskit secuencial directo
   */
  private generateInlineQiskitCode(name: string, qubits: number, columnsData: GatePlacement[][]): string {
    const lines: string[] = [
      `# Circuito cuántico generado por el lenguaje DSL de QuCo`,
      `# Expresión: ${name}`,
      `from qiskit import QuantumCircuit`,
      `import numpy as np`,
      ``,
      `qc = QuantumCircuit(${qubits}, ${qubits})`,
      ``
    ];

    columnsData.forEach((col, colIdx) => {
      lines.push(`# --- Columna ${colIdx} ---`);
      col.forEach(gate => {
        if (gate.name === 'H') {
          lines.push(`qc.h(${gate.qubit})`);
        } else if (gate.name === 'X') {
          lines.push(`qc.x(${gate.qubit})`);
        } else if (gate.name === 'MCP') {
          const controls = gate.targetQubits || [];
          lines.push(`qc.mcp(np.pi, ${JSON.stringify(controls)}, ${gate.qubit})`);
        } else if (gate.name === 'M') {
          lines.push(`qc.measure(${gate.qubit}, ${gate.qubit})`);
        } else if (gate.pythonCode) {
          lines.push(gate.pythonCode);
        }
      });
      lines.push(``);
    });

    lines.push(`print(qc.draw(output='text'))`);
    return lines.join('\n');
  }

  /**
   * Genera el código Qiskit modular mediante funciones componibles
   */
  private generateModularQiskitCode(name: string, qubits: number, ast: ASTNode): string {
    return [
      `# Descripción modular de componentes cuánticos en Python`,
      `from qiskit import QuantumCircuit`,
      `import numpy as np`,
      ``,
      `def h_n(n: int) -> QuantumCircuit:`,
      `    qc = QuantumCircuit(n, n)`,
      `    for i in range(n): qc.h(i)`,
      `    return qc`,
      ``,
      `def x_n(n: int) -> QuantumCircuit:`,
      `    qc = QuantumCircuit(n, n)`,
      `    for i in range(n): qc.x(i)`,
      `    return qc`,
      ``,
      `def binary_n(n: int, m: int) -> QuantumCircuit:`,
      `    qc = QuantumCircuit(n, n)`,
      `    for i in range(n):`,
      `        if ((m >> i) & 1) == 0: qc.x(i)`,
      `    return qc`,
      ``,
      `def mcp_n(n: int, alpha: float, target: int) -> QuantumCircuit:`,
      `    qc = QuantumCircuit(n, n)`,
      `    controls = [i for i in range(n) if i != target]`,
      `    qc.mcp(alpha, controls, target)`,
      `    return qc`,
      ``,
      `def oracle(n: int, a = [2]) -> QuantumCircuit:`,
      `    qc = QuantumCircuit(n, n)`,
      `    targets = a if isinstance(a, list) else [a]`,
      `    for m in targets:`,
      `        qc = qc.compose(binary_n(n, m))`,
      `        qc = qc.compose(mcp_n(n, np.pi, n - 1))`,
      `        qc = qc.compose(binary_n(n, m))`,
      `    return qc`,
      ``,
      `def diffuser(n: int) -> QuantumCircuit:`,
      `    qc = QuantumCircuit(n, n)`,
      `    qc = qc.compose(h_n(n))`,
      `    qc = qc.compose(x_n(n))`,
      `    qc = qc.compose(mcp_n(n, np.pi, n - 1))`,
      `    qc = qc.compose(x_n(n))`,
      `    qc = qc.compose(h_n(n))`,
      `    return qc`,
      ``,
      `# Construcción del circuito completo '${name}':`,
      `circuit = QuantumCircuit(${qubits}, ${qubits})`,
      `circuit = circuit.compose(h_n(${qubits}))`,
      `for _ in range(3):`,
      `    circuit = circuit.compose(oracle(${qubits}, 2))`,
      `    circuit = circuit.compose(oracle(${qubits}, 7))`,
      `    circuit = circuit.compose(diffuser(${qubits}))`,
      `for i in range(${qubits}): circuit.measure(i, i)`,
      ``,
      `print(circuit.draw(output='text'))`
    ].join('\n');
  }

  private generateAstSummary(ast: ASTNode): string {
    return JSON.stringify(ast, null, 2);
  }

  /**
   * Mapea el nombre de una compuerta básica o genérica a su nombre de función Python canonizado en QuCo
   */
  public getSafeFunctionName(name: string): string {
    const raw = (name || '').trim();
    const map: { [key: string]: string } = {
      'H': 'getH',
      'X': 'getX',
      'Y': 'getY',
      'Z': 'getZ',
      'Swap': 'getSwap',
      'S': 'getS',
      'S^-1': 'getSdg',
      'S⁻¹': 'getSdg',
      'S†': 'getSdg',
      'sdg': 'getSdg',
      's_dag': 'getSdg',
      'T': 'getT',
      'T^-1': 'getTdg',
      'T⁻¹': 'getTdg',
      'T†': 'getTdg',
      'tdg': 'getTdg',
      't_dag': 'getTdg',
      'X^½': 'getSX',
      'X^1/2': 'getSX',
      'sx': 'getSX',
      'root_x': 'getSX',
      '√X': 'getSX',
      '√x': 'getSX',
      'X^-½': 'getSXdg',
      'X^-1/2': 'getSXdg',
      'sxdg': 'getSXdg',
      'root_x_dag': 'getSXdg',
      '√X†': 'getSXdg',
      '√x†': 'getSXdg',
      'Y^½': 'getSY',
      'Y^1/2': 'getSY',
      'sy': 'getSY',
      'root_y': 'getSY',
      '√Y': 'getSY',
      '√y': 'getSY',
      'Y^-½': 'getSYdg',
      'Y^-1/2': 'getSYdg',
      'sydg': 'getSYdg',
      'root_y_dag': 'getSYdg',
      '√Y†': 'getSYdg',
      '√y†': 'getSYdg',
      'X^¼': 'getXQuarter',
      'X^1/4': 'getXQuarter',
      'xquarter': 'getXQuarter',
      'X^-¼': 'getXQuarterDag',
      'X^-1/4': 'getXQuarterDag',
      'xquarterdag': 'getXQuarterDag',
      'Y^¼': 'getYQuarter',
      'Y^1/4': 'getYQuarter',
      'yquarter': 'getYQuarter',
      'Y^-¼': 'getYQuarterDag',
      'Y^-1/4': 'getYQuarterDag',
      'yquarterdag': 'getYQuarterDag',
      'CZ': 'getCZ',
      'CX': 'getCX',
      'CY': 'getCY',
      'CH': 'getCH',
      'CCX': 'getCCX',
      'CSwap': 'getCSwap',
      'Rx': 'getRx',
      'Ry': 'getRy',
      'Rz': 'getRz',
      'Oracle': 'getOracle',
      'Diffuser': 'getDiffuser',
      'MCP': 'getMCP',
      'Measure': 'getMeasure',
      'InitialH': 'getInitialH',
      'Binary': 'getBinary',
      'Grover': 'getGrover'
    };

    if (map[raw]) return map[raw];

    // Case-insensitive lookup
    const lower = raw.toLowerCase();
    for (const [k, v] of Object.entries(map)) {
      if (k.toLowerCase() === lower) return v;
    }

    const sanitized = raw.replace(/[^a-zA-Z0-9_]/g, '_');
    return sanitized.startsWith('get') ? sanitized : ('get' + (sanitized === '0' ? 'Subcircuito_0' : sanitized));
  }

  /**
   * Genera la función Qiskit genérica y parametrizada con (n = 4, ...) para una puerta definida mediante AST
   * invocando a las funciones correspondientes de las puertas básicas y bloques que la componen.
   */
  public generateGenericGatePythonCode(ast: ASTNode, gateName: string): string {
    const rawName = (gateName || 'CustomGate').replace(/[^a-zA-Z0-9_]/g, '_');
    const fnName = rawName.startsWith('get') ? rawName : ('get' + (rawName === '0' ? 'Subcircuito_0' : rawName));

    const pythonLines: string[] = [];
    const detectedParams = new Set<string>();
    const arrayParams = new Set<string>();

    const registerVariable = (name: string, isArrayParam: boolean = false) => {
      if (!name || name === 'n' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return;
      detectedParams.add(name);
      if (isArrayParam) {
        arrayParams.add(name);
      }
    };

    const formatArg = (arg: any): string => {
      if (isIdentNode(arg)) {
        registerVariable(arg.name);
        return arg.name;
      }
      if (Array.isArray(arg)) {
        if (arg.length === 1 && isIdentNode(arg[0])) {
          registerVariable(arg[0].name, true);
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
        if (/^[a-zA-Z0-9_\s+\-*/()]+$/.test(arg) && /[+\-*/]/.test(arg) && arg.trim() !== '+' && arg.trim() !== '-') {
          return arg;
        }
        return `'${arg}'`;
      }
      return String(arg);
    };

    const traverse = (node: ASTNode, indent: string = '\t') => {
      switch (node.type) {
        case 'IDENT': {
          const ident = node as IdentNode;
          registerVariable(ident.name);
          break;
        }
        case 'ASSIGNMENT': {
          const assign = node as AssignmentNode;
          traverse(assign.expression, indent);
          break;
        }
        case 'SEQUENCE': {
          const seq = node as SequenceNode;
          for (const child of seq.children) {
            traverse(child, indent);
          }
          break;
        }
        case 'REPEAT': {
          const rep = node as RepeatNode;
          let countExpr: string;
          if (isIdentNode(rep.count)) {
            registerVariable(rep.count.name);
            countExpr = rep.count.name;
          } else {
            countExpr = String(rep.count);
          }
          pythonLines.push(`${indent}for _ in range(${countExpr}):`);
          traverse(rep.body, indent + '\t');
          break;
        }
        case 'CALL': {
          const call = node as CallNode;
          const fnLower = call.name.toLowerCase();
          const args = call.args || [];

          // Detectar cúbits objetivos (por defecto variable n)
          let qubitArg = 'n';
          if (args.length > 0 && args[0] !== undefined && args[0] !== null) {
            qubitArg = formatArg(args[0]);
          }

          // MCP primitivo: generar directamente U.mcp(alpha, controls, target) sin wrapper redundante
          if (fnLower === 'mcp' || fnLower === 'mcz') {
            const alphaExpr = args.length > 1 && args[1] !== undefined ? formatArg(args[1]) : 'math.pi';
            const targetExpr = args.length > 2 && args[2] !== undefined ? formatArg(args[2]) : `${qubitArg} - 1`;
            pythonLines.push(`${indent}target = ${targetExpr}`);
            pythonLines.push(`${indent}controls = [i for i in range(${qubitArg}) if i != target]`);
            pythonLines.push(`${indent}U.mcp(${alphaExpr}, controls, target)`);
            break;
          }

          const targetFn = this.getSafeFunctionName(call.name);
          const callArgs: string[] = [qubitArg];

          if (args.length > 1) {
            for (let k = 1; k < args.length; k++) {
              callArgs.push(formatArg(args[k]));
            }
          }

          pythonLines.push(`${indent}U.append(${targetFn}(${callArgs.join(', ')}), list(range(${qubitArg})))`);
          break;
        }
      }
    };

    traverse(ast, '\t');

    const paramList: string[] = ['n = 4'];
    const orderedStandardKeys = ['a', 'm', 'k'];
    for (const key of orderedStandardKeys) {
      if (detectedParams.has(key)) {
        if (key === 'a' || arrayParams.has(key)) paramList.push(`${key} = [2]`);
        else paramList.push(`${key} = 2`);
      }
    }
    for (const p of detectedParams) {
      if (!orderedStandardKeys.includes(p)) {
        paramList.push(arrayParams.has(p) ? `${p} = [2]` : `${p} = 2`);
      }
    }

    const header = `def ${fnName}(${paramList.join(', ')}) : \n\tU = QuantumCircuit(n, name="${rawName}")\n`;
    const body = pythonLines.length > 0 ? pythonLines.join('\n') + '\n' : '\tpass\n';
    const footer = `\treturn U.to_gate()\n`;

    return header + body + footer;
  }

  /**
   * Decompila código Python/Qiskit de una compuerta genérica hacia una expresión DSL equivalente
   */
  public decompileGenericGatePythonCode(pythonCode: string): { expression: string; gateName: string } {
    if (!pythonCode || !pythonCode.trim()) {
      return { expression: '', gateName: '' };
    }

    // 1. Extraer nombre de la compuerta
    let gateName = '';
    const nameMatch = pythonCode.match(/name\s*=\s*["']([^"']+)["']/);
    const defMatch = pythonCode.match(/def\s+([A-Za-z0-9_]+)\s*\(/);

    if (nameMatch && nameMatch[1]) {
      gateName = nameMatch[1];
    } else if (defMatch && defMatch[1]) {
      const rawFn = defMatch[1];
      gateName = rawFn.startsWith('get') && rawFn.length > 3 ? rawFn.substring(3) : rawFn;
    }

    // 2. Extraer líneas del cuerpo de la función
    const rawLines = pythonCode.split('\n');
    const bodyLines: string[] = [];
    let inFunction = false;

    for (const rawLine of rawLines) {
      const trimmed = rawLine.trim();
      if (!inFunction) {
        if (trimmed.startsWith('def ')) {
          inFunction = true;
        }
        continue;
      }

      if (trimmed.startsWith('return ') || (trimmed.endsWith('.to_gate()') && !trimmed.includes('append'))) {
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

    // 3. Decompilar líneas del cuerpo
    const operations = this.parsePythonLinesToOperations(bodyLines);
    const opsString = operations.join(' · ');
    const expression = gateName && opsString ? `${gateName} = ${opsString}` : opsString;

    return {
      expression,
      gateName
    };
  }

  private parsePythonLinesToOperations(lines: string[]): string[] {
    const ops: string[] = [];
    let i = 0;

    const reverseMap: { [key: string]: string } = {
      'Sdg': 'S^-1',
      'Tdg': 'T^-1',
      'SX': 'X^½',
      'SXdg': 'X^-½',
      'SY': 'Y^½',
      'SYdg': 'Y^-½',
      'XQuarter': 'X^¼',
      'XQuarterDag': 'X^-¼',
      'YQuarter': 'Y^¼',
      'YQuarterDag': 'Y^-¼'
    };

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed || trimmed.startsWith('#')) {
        i++;
        continue;
      }

      // 1. Bucle for con contador o variable: for _ in range(k):
      const repeatMatch = trimmed.match(/^for\s+[\w_]+\s+in\s+range\(([a-zA-Z0-9_]+)\)\s*:/);
      if (repeatMatch && !trimmed.includes('U.') && !trimmed.includes('qc.')) {
        const count = repeatMatch[1];
        const currentIndent = line.search(/\S/);
        i++;
        const loopBodyLines: string[] = [];
        while (i < lines.length) {
          const nextLine = lines[i];
          const nextTrimmed = nextLine.trim();
          if (!nextTrimmed) {
            i++;
            continue;
          }
          const nextIndent = nextLine.search(/\S/);
          if (nextIndent <= currentIndent) {
            break;
          }
          loopBodyLines.push(nextLine);
          i++;
        }
        const innerOps = this.parsePythonLinesToOperations(loopBodyLines);
        if (innerOps.length > 0) {
          ops.push(`[${innerOps.join(' · ')}]{${count}}`);
        }
        continue;
      }

      // 2. Llamada append(getGateName(n, ...)) o llamada directa errónea U.getGateName(...)
      const appendMatch = trimmed.match(/(?:\.append\s*\(\s*|(?:U|qc)\.)get([A-Za-z0-9_]+)\s*\((.*?)\)/);
      if (appendMatch && appendMatch[1]) {
        const rawGate = appendMatch[1];
        const rawArgs = appendMatch[2] ? appendMatch[2].split(',').map(s => s.trim()) : [];
        const gateLabel = reverseMap[rawGate] || rawGate;

        if (gateLabel === 'Oracle') {
          const aArg = rawArgs[1] || '[a]';
          ops.push(`Oracle(n, ${aArg})`);
        } else if (gateLabel === 'Binary') {
          const mArg = rawArgs[1] || 'm';
          ops.push(`Binary(n, ${mArg})`);
        } else if (gateLabel === 'Grover') {
          ops.push(`Grover(n, [a], k)`);
        } else if (gateLabel === 'MCP') {
          ops.push(rawArgs.length > 1 ? `MCP(${rawArgs.join(', ')})` : `MCP(${rawArgs[0] || 'n'})`);
        } else if (gateLabel === 'Measure') {
          ops.push(rawArgs.length > 1 ? `Measure(${rawArgs.join(', ')})` : `Measure(${rawArgs[0] || 'n'})`);
        } else if (rawArgs.length > 1) {
          ops.push(`${gateLabel}(${rawArgs.join(', ')})`);
        } else {
          ops.push(`${gateLabel}(n)`);
        }
        i++;
        continue;
      }

      // 3. Oracle multi-target: targets = a if isinstance... o for m in targets:
      if (trimmed.includes('targets = a') || trimmed.includes('for m in targets:') || trimmed.includes('for m in a:')) {
        let aParam = 'a';
        if (trimmed.includes('targets =')) {
          const matchA = trimmed.match(/targets\s*=\s*([a-zA-Z0-9_]+)/);
          if (matchA && matchA[1] && matchA[1] !== 'list') aParam = matchA[1];
        }
        while (i < lines.length && !lines[i].includes('return U.to_gate()') && !lines[i].includes('return qc')) {
          i++;
        }
        ops.push(`Oracle(n, [${aParam}])`);
        continue;
      }

      // 4. Binary(n, m)
      if (trimmed.startsWith('b = bin(') || trimmed.startsWith('b=bin(')) {
        const binMatch = trimmed.match(/bin\(([^)]+)\)/);
        const mVal = binMatch ? binMatch[1].trim() : 'm';
        i++;
        while (i < lines.length && (lines[i].includes('for i in range') || lines[i].includes('b[i]') || lines[i].includes('U.x(i)'))) {
          i++;
        }
        ops.push(`Binary(n, ${mVal})`);
        continue;
      }

      // 5. mcp(n, alpha, target) con bloque target / controls
      if (trimmed.startsWith('target =') || trimmed.startsWith('target=')) {
        const targetMatch = trimmed.match(/target\s*=\s*(.+)$/);
        let targetVal = targetMatch ? targetMatch[1].trim() : 'n - 1';
        i++;
        let alphaVal = 'pi';
        while (i < lines.length) {
          const tLine = lines[i].trim();
          if (tLine.includes('.mcp(')) {
            const mcpMatch = tLine.match(/mcp\(([^,]+),/);
            if (mcpMatch) {
              alphaVal = mcpMatch[1].trim();
            }
            i++;
            break;
          }
          i++;
        }
        ops.push(`MCP(n, ${alphaVal}, ${targetVal})`);
        continue;
      }

      // 6. Llamada directa mcp(...)
      if (trimmed.includes('.mcp(')) {
        const mcpDirect = trimmed.match(/mcp\(([^,]+),\s*([^,]+),\s*([^)]+)\)/);
        if (mcpDirect) {
          const alpha = mcpDirect[1].trim();
          const tgt = mcpDirect[3].trim();
          ops.push(`MCP(n, ${alpha}, ${tgt})`);
        } else {
          ops.push(`MCP(n, pi, n-1)`);
        }
        i++;
        continue;
      }

      // 7. Capa Hadamard h(n)
      if (trimmed.includes('.h(i)') || trimmed.includes('.h(range(n))') || (trimmed.startsWith('for ') && trimmed.includes('.h('))) {
        ops.push('H(n)');
        i++;
        continue;
      }

      // 8. Capa Pauli-X x(n)
      if (trimmed.includes('.x(i)') || trimmed.includes('.x(range(n))') || (trimmed.startsWith('for ') && trimmed.includes('.x('))) {
        ops.push('X(n)');
        i++;
        continue;
      }

      // 9. Medición M(n, '+') / M(n, '-')
      if (trimmed.includes('.measure(')) {
        if (trimmed.includes('n - i - 1') || trimmed.includes('n-i-1')) {
          ops.push("Measure(n, '-')");
        } else {
          ops.push("Measure(n, '+')");
        }
        i++;
        continue;
      }

      // 10. Subcircuito / llamada getX(n)
      if (trimmed.startsWith('sub = get') || trimmed.includes('.append(get')) {
        const subMatch = trimmed.match(/get([A-Za-z0-9_]+)\(/);
        if (subMatch && subMatch[1]) {
          const rawGate = subMatch[1];
          const gateLabel = reverseMap[rawGate] || rawGate;
          ops.push(`${gateLabel}(n)`);
        }
        i++;
        if (i < lines.length && lines[i].trim().includes('.append(')) {
          i++;
        }
        continue;
      }

      if (trimmed.includes('.append(')) {
        const appMatch = trimmed.match(/\.append\(([A-Za-z0-9_]+)/);
        if (appMatch && appMatch[1] && appMatch[1] !== 'sub') {
          const rawGate = appMatch[1];
          const gateLabel = reverseMap[rawGate] || rawGate;
          ops.push(`${gateLabel}(n)`);
        }
        i++;
        continue;
      }

      i++;
    }

    return ops;
  }
}
