/**
 * AST model for the QuCo Quantum Component DSL.
 */

export type ASTNodeType = 'SEQUENCE' | 'TENSOR' | 'REPEAT' | 'TARGET' | 'CALL' | 'ASSIGNMENT' | 'IDENT';

export interface ASTNode {
  type: ASTNodeType;
}

export interface SequenceNode extends ASTNode {
  type: 'SEQUENCE';
  children: ASTNode[];
}

export interface TensorNode extends ASTNode {
  type: 'TENSOR';
  children: ASTNode[];
}

export interface RangeArg {
  type: 'RANGE';
  start: any;
  end: any;
}

export interface TargetNode extends ASTNode {
  type: 'TARGET';
  body: ASTNode;
  qubits: any;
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

export function isRangeArg(value: any): value is RangeArg {
  return value !== null && typeof value === 'object' && value.type === 'RANGE';
}

export type GateParamKind =
  | 'qubits'
  | 'subqubits'
  | 'qubit_list'
  | 'qubit_index'
  | 'targets'
  | 'iterations'
  | 'angle'
  | 'controls'
  | 'controlled'
  | 'order'
  | 'number'
  | 'list'
  | 'string';

export interface GateParamSpec {
  name: string;
  kind: GateParamKind;
  defaultValue: string;
  label: string;
}
