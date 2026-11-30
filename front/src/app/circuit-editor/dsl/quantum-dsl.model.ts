/**
 * Modelo de componentes cuánticos y AST para el lenguaje Quantum DSL.
 * Especificación de componentes y puertas genéricas cuánticas.
 */

export type ASTNodeType = 'SEQUENCE' | 'REPEAT' | 'CALL' | 'ASSIGNMENT' | 'IDENT';

export interface ASTNode {
  type: ASTNodeType;
}

export interface SequenceNode extends ASTNode {
  type: 'SEQUENCE';
  children: ASTNode[];
}

export interface RepeatNode extends ASTNode {
  type: 'REPEAT';
  body: ASTNode;
  count: number | IdentNode;
}

export interface CallNode extends ASTNode {
  type: 'CALL';
  name: string;
  args: any[];
}

export interface AssignmentNode extends ASTNode {
  type: 'ASSIGNMENT';
  identifier: string;
  expression: ASTNode;
}

export interface IdentNode extends ASTNode {
  type: 'IDENT';
  name: string;
}

export function isIdentNode(value: any): value is IdentNode {
  return value !== null && typeof value === 'object' && value.type === 'IDENT' && typeof value.name === 'string';
}

/**
 * Representación de una puerta atómica en una columna concreta
 */
export interface GatePlacement {
  name: string;
  qubit: number;
  columnIndex: number;
  qubitsCount?: number;
  targetQubits?: number[];
  parentQubit?: number;
  description?: string;
  pythonCode?: string;
}

/**
 * Resultado de instanciar un componente o circuito completo
 */
export interface InstantiatedCircuit {
  name: string;
  qubits: number;
  columns: number;
  gates: GatePlacement[];
  qiskitCode: string;
  modularQiskitCode?: string;
  astSummary: string;
  variables?: string[];
}

/**
 * Interfaz para la descripción de un componente cuántico
 */
export interface ComponentDescription {
  type: 'PRIMITIVE_CODE' | 'COMPOSITE_DSL';
  source: string;
  instantiate(n: number, ...args: any[]): InstantiatedCircuit;
}
